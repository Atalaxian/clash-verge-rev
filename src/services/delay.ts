import {
  delayProxyByName,
  healthcheckNodeInProvider,
  type ProxyDelay,
} from 'tauri-plugin-mihomo-api'

import {
  memberDetails,
  providerNameOf,
  type InteractableProxyMember,
  type ResolvedProxyMember,
} from '@/types/proxy-view'
import { debugLog } from '@/utils/debug'
import { classifyDelay, DEFAULT_DELAY_TIMEOUT } from '@/utils/delay'
import { isValidUrl } from '@/utils/network'
import { DELAY_MODERATE_MS, DELAY_STRONG_MS } from '@/utils/proxy-quality'

export type DelaySnapshot = {
  of: (member: ResolvedProxyMember) => number
}

const hashKey = (name: string, group: string) => `${group ?? ''}::${name}`

export interface DelayUpdate {
  delay: number
  elapsed?: number
  updatedAt: number
}

/// One batch's stop channel: resolved by a stop press, awaited by every ping it runs.
interface BatchStop {
  aborted: boolean
  promise: Promise<void>
  resolve: () => void
}

class DelayManager {
  private cache = new Map<string, DelayUpdate>()
  /// The last answer per node, whichever group measured it: a Timeout produced by a local
  /// race is never written into the core's history, so without this the same node reads as
  /// Timeout in the tested group and as untested everywhere else.
  private nodeAnswers = new Map<string, DelayUpdate>()
  private urlMap = new Map<string, string>()

  private listenerMap = new Map<string, (update: DelayUpdate) => void>()
  /// Which rendered rows watch a node, across every group: a settled answer has to reach
  /// the rows of the other groups too, because the node answers once.
  private nodeListenerKeys = new Map<string, Set<string>>()

  private groupListenerMap = new Map<string, Set<() => void>>()
  // Consumers compare snapshot identity; replace it only when the group settles.
  private groupSnapshots = new Map<string, DelaySnapshot>()
  private groupSetSnapshots = new Map<
    string,
    ReadonlyMap<string, DelaySnapshot>
  >()
  // Suppress sort notifications until every measurement in a group batch settles.
  private activeBatches = new Map<string, number>()
  // The batch driver watches settles only while its own batch is active.
  private batchObserver: ((name: string, delay: number) => void) | undefined
  // A stop press resolves this: a ping in flight gives up instead of waiting out the core's
  // answer or its own timeout, and `aborted` skips the retry and the settle floor.
  private batchStop: BatchStop | null = null

  private pendingItemUpdates = new Map<string, DelayUpdate[]>()
  private pendingGroupUpdates = new Set<string>()
  private itemFlushScheduled = false
  private groupFlushScheduled = false

  private scheduleOnNextFrame(run: () => void): void {
    if (typeof window !== 'undefined') {
      if (typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(run)
        return
      }
      if (typeof window.setTimeout === 'function') {
        window.setTimeout(run, 0)
        return
      }
    }

    Promise.resolve().then(run)
  }

  private scheduleItemFlush() {
    if (this.itemFlushScheduled) return
    this.itemFlushScheduled = true

    this.scheduleOnNextFrame(() => {
      this.itemFlushScheduled = false
      const updates = this.pendingItemUpdates
      this.pendingItemUpdates = new Map()

      updates.forEach((queue, key) => {
        const listener = this.listenerMap.get(key)
        if (!listener) return

        queue.forEach((update) => {
          try {
            listener(update)
          } catch (error) {
            console.error(
              `[DelayManager] 通知节点延迟监听器失败: ${key}`,
              error,
            )
          }
        })
      })
    })
  }

  private scheduleGroupFlush() {
    if (this.groupFlushScheduled) return
    this.groupFlushScheduled = true

    this.scheduleOnNextFrame(() => {
      this.groupFlushScheduled = false
      const groups = this.pendingGroupUpdates
      this.pendingGroupUpdates = new Set()

      groups.forEach((group) => {
        const listeners = this.groupListenerMap.get(group)
        if (!listeners) return
        // Copied before iterating: a listener is free to unsubscribe as it runs.
        for (const listener of [...listeners]) {
          try {
            listener()
          } catch (error) {
            console.error(
              `[DelayManager] 通知分组延迟监听器失败: ${group}`,
              error,
            )
          }
        }
      })
    })
  }

  private queueGroupNotification(group: string) {
    if ((this.activeBatches.get(group) ?? 0) > 0) return
    // Invalidate the set wrapper while retaining unaffected per-group identities.
    this.groupSnapshots.delete(group)
    this.groupSetSnapshots.clear()
    this.pendingGroupUpdates.add(group)
    this.scheduleGroupFlush()
  }

  /// A settled measurement also settles the other visible groups, whose sorts read the same
  /// nodes. While any batch runs they are left alone: their lists would re-sort per node.
  private queueCrossGroupNotifications(group: string) {
    for (const count of this.activeBatches.values()) {
      if (count > 0) return
    }
    this.groupListenerMap.forEach((_, other) => {
      if (other !== group) this.queueGroupNotification(other)
    })
  }

  /** Cached set snapshot for `useSyncExternalStore` identity comparisons. */
  groupsDelays(groupKey: string): ReadonlyMap<string, DelaySnapshot> {
    const cached = this.groupSetSnapshots.get(groupKey)
    if (cached) return cached

    const names: string[] = JSON.parse(groupKey)
    const snapshots = new Map(
      names.map((name) => [name, this.groupDelays(name)]),
    )
    this.groupSetSnapshots.set(groupKey, snapshots)
    return snapshots
  }

  /** Cached group snapshot whose identity changes only when that group settles. */
  groupDelays(group: string): DelaySnapshot {
    const existing = this.groupSnapshots.get(group)
    if (existing) return existing

    const snapshot: DelaySnapshot = {
      of: (member) => this.getDelayFix(member, group),
    }
    this.groupSnapshots.set(group, snapshot)
    return snapshot
  }

  /// Reports every settled write of an active batch by name, so the observer can tell a
  /// node it owns from one measured elsewhere while the batch was running.
  setBatchObserver(
    observer: ((name: string, delay: number) => void) | undefined,
  ) {
    this.batchObserver = observer
  }

  setUrl(group: string, url: string) {
    if (!isValidUrl(url)) {
      debugLog(`[DelayManager] 拒绝无效测试URL，组: ${group}, URL: ${url}`)
      this.urlMap.delete(group)
      return
    }
    debugLog(`[DelayManager] 设置测试URL，组: ${group}, URL: ${url}`)
    this.urlMap.set(group, url)
  }

  getUrl(group: string) {
    const url = this.urlMap.get(group)
    debugLog(
      `[DelayManager] 获取测试URL，组: ${group}, URL: ${url || '未设置'}`,
    )
    return url || 'http://cp.cloudflare.com/generate_204'
  }

  setListener(
    name: string,
    group: string,
    listener: (update: DelayUpdate) => void,
  ) {
    const key = hashKey(name, group)
    this.listenerMap.set(key, listener)
    const keys = this.nodeListenerKeys.get(name) ?? new Set()
    keys.add(key)
    this.nodeListenerKeys.set(name, keys)
  }

  removeListener(name: string, group: string) {
    const key = hashKey(name, group)
    this.listenerMap.delete(key)
    const keys = this.nodeListenerKeys.get(name)
    if (!keys) return
    keys.delete(key)
    if (keys.size === 0) this.nodeListenerKeys.delete(name)
  }

  /** Multiple views may subscribe independently; notifications occur only after settle. */
  addGroupListener(group: string, listener: () => void): () => void {
    const listeners = this.groupListenerMap.get(group) ?? new Set()
    listeners.add(listener)
    this.groupListenerMap.set(group, listeners)

    return () => {
      const current = this.groupListenerMap.get(group)
      if (!current) return
      current.delete(listener)
      if (current.size === 0) this.groupListenerMap.delete(group)
    }
  }

  setDelay(
    name: string,
    group: string,
    delay: number,
    meta?: { elapsed?: number },
  ): DelayUpdate {
    const key = hashKey(name, group)
    debugLog(
      `[DelayManager] 设置延迟，代理: ${name}, 组: ${group}, 延迟: ${delay}`,
    )
    const update: DelayUpdate = {
      delay,
      elapsed: meta?.elapsed,
      updatedAt: Date.now(),
    }

    this.cache.set(key, update)
    this.nodeAnswers.set(name, update)

    // The same answer stands in the groups that render this node but did not measure it:
    // their rows and sorts would otherwise keep an older reading of the same node.
    const watched = this.nodeListenerKeys.get(name)
    if (watched) {
      for (const otherKey of watched) {
        if (otherKey === key) continue
        const previous = this.cache.get(otherKey)
        if (previous && previous.updatedAt >= update.updatedAt) continue
        this.cache.set(otherKey, update)
        const queued = this.pendingItemUpdates.get(otherKey)
        if (queued) {
          queued.push(update)
        } else {
          this.pendingItemUpdates.set(otherKey, [update])
        }
      }
    }

    if ((this.activeBatches.get(group) ?? 0) > 0) {
      this.batchObserver?.(name, delay)
    }

    const queue = this.pendingItemUpdates.get(key)
    if (queue) {
      queue.push(update)
    } else {
      this.pendingItemUpdates.set(key, [update])
    }
    this.scheduleItemFlush()

    return update
  }

  getDelayUpdate(name: string, group: string) {
    const key = hashKey(name, group)
    // A measurement lives until a run replaces it: the core cannot restate it, and
    // dropping it would silently empty the field and unrank the node in a sort.
    return this.cache.get(key)
  }

  /// The reading that stands for this node here: the group's own answer, unless another
  /// group measured the same node more recently.
  getAnswer(name: string, group: string): DelayUpdate | undefined {
    const own = this.getDelayUpdate(name, group)
    const shared = this.nodeAnswers.get(name)
    if (!own) return shared
    if (!shared || shared.updatedAt <= own.updatedAt) return own
    return shared
  }

  getDelay(name: string, group: string) {
    const update = this.getDelayUpdate(name, group)
    return update ? update.delay : -1
  }

  getDelayFix(member: ResolvedProxyMember, group: string) {
    if (member.kind === 'unresolved') return -1
    const details = memberDetails(member)
    const name = member.ref.name
    const answer = this.getAnswer(name, group)
    const last = details?.history?.[details.history.length - 1]
    // Whichever answer is newer stands: the core writes its own tests into the history, so
    // a history record after our run restates what this session's ping no longer reflects.
    // An answer includes the empty one a run starts from, so a cleared field stays cleared.
    if (answer) {
      const recordedAt = last ? Date.parse(last.time) : 0
      if (!last || !Number.isFinite(recordedAt) || answer.updatedAt > recordedAt)
        return answer.delay
      return last.delay || -1
    }
    return last ? last.delay || -1 : -1
  }

  async unifiedDelayCheck(
    name: string,
    url: string,
    timeout: number,
    providerName?: string,
  ) {
    if (providerName)
      return healthcheckNodeInProvider(providerName, name, url, timeout)
    return delayProxyByName(name, url, timeout)
  }

  /// A run starts from an empty board: a value cached from an earlier run is not this
  /// run's answer, so the fields selected for the check must not keep showing it. The
  /// cleared entry stays cached rather than being deleted, or the core's history would
  /// refill the field the moment the row remounts.
  reset(names: string[], group: string) {
    const cleared: DelayUpdate = { delay: -1, updatedAt: Date.now() }
    names.forEach((name) => {
      const key = hashKey(name, group)
      this.cache.set(key, cleared)
      this.nodeAnswers.delete(name)

      const queue = this.pendingItemUpdates.get(key)
      if (queue) {
        queue.push(cleared)
      } else {
        this.pendingItemUpdates.set(key, [cleared])
      }
    })
    this.scheduleItemFlush()
  }

  /// Drops the batch in flight: nodes still queued never start, and a ping in flight settles
  /// as untested at once instead of waiting for the core.
  stop() {
    const stop = this.batchStop
    if (!stop) return
    stop.aborted = true
    stop.resolve()
  }

  /** A single test may notify immediately; a batch defers notification until it settles. */
  async checkDelay(
    member: InteractableProxyMember,
    group: string,
    timeout: number,
  ): Promise<DelayUpdate> {
    // Entry points own the pending mark; measureDelay only writes results.
    this.setDelay(member.ref.name, group, -2)
    const update = await this.measureDelay(member, group, timeout)
    this.queueGroupNotification(group)
    this.queueCrossGroupNotifications(group)
    return update
  }

  private async measureDelay(
    member: InteractableProxyMember,
    group: string,
    timeout: number,
    onRetry?: () => void,
    stop?: BatchStop,
  ): Promise<DelayUpdate> {
    const name = member.ref.name
    const providerName =
      member.kind === 'node' ? providerNameOf(member.node) : undefined
    const apiName =
      member.kind === 'node' && member.node.source.kind === 'provider'
        ? member.node.source.proxyName
        : name
    debugLog(
      `[DelayManager] 开始测试延迟，代理: ${name}, 组: ${group}, 超时: ${timeout}ms`,
    )

    const startTime = Date.now()

    try {
      const url = this.getUrl(group)
      debugLog(`[DelayManager] 调用API测试延迟，代理: ${name}, URL: ${url}`)

      const attempt = () =>
        Promise.race([
          this.unifiedDelayCheck(apiName, url, timeout, providerName),
          new Promise<ProxyDelay>((resolve) => {
            setTimeout(() => resolve({ delay: 0 }), timeout)
          }),
          // A stopped batch settles its in-flight node at once instead of waiting for the
          // core, which may take the whole timeout to answer.
          ...(stop
            ? [stop.promise.then<ProxyDelay>(() => ({ delay: -1 }))]
            : []),
        ])

      let result = await attempt()
      if (stop?.aborted) return this.setDelay(name, group, -1)
      // Retried once before anything is published, so a transient failure never surfaces.
      if (classifyDelay(result.delay, timeout) === 'timeout') {
        onRetry?.()
        result = await attempt()
        if (stop?.aborted) return this.setDelay(name, group, -1)
      }

      const elapsedTime = Date.now() - startTime
      if (!stop?.aborted && elapsedTime < 500) {
        await new Promise((resolve) => setTimeout(resolve, 500 - elapsedTime))
      }

      if (stop?.aborted) return this.setDelay(name, group, -1)

      const delay = result.delay
      const elapsed = elapsedTime
      debugLog(`[DelayManager] 延迟测试完成，代理: ${name}, 结果: ${delay}ms`)

      return this.setDelay(name, group, delay, { elapsed })
    } catch (error) {
      if (stop?.aborted) return this.setDelay(name, group, -1)
      await new Promise((resolve) => setTimeout(resolve, 500))
      console.error(`[DelayManager] 延迟测试出错，代理: ${name}`, error)
      const delay = 1e6 // error
      const elapsed = Date.now() - startTime

      return this.setDelay(name, group, delay, { elapsed })
    }
  }

  async checkListDelay(
    proxies: InteractableProxyMember[],
    group: string,
    timeout: number,
    concurrency = 36,
    isCancelled?: () => boolean,
  ) {
    debugLog(
      `[DelayManager] 批量测试延迟开始，组: ${group}, 数量: ${proxies.length}, 并发数: ${concurrency}`,
    )
    const names = proxies.map((member) => member.ref.name)
    this.activeBatches.set(group, (this.activeBatches.get(group) ?? 0) + 1)
    let resolveStop: () => void = () => {}
    const stop: BatchStop = {
      aborted: false,
      promise: new Promise<void>((resolve) => {
        resolveStop = resolve
      }),
      resolve: () => resolveStop(),
    }
    this.batchStop = stop
    // The queue is not marked: only a node a worker is actually measuring shows the
    // pending state, so the dots track the nodes in flight rather than the whole list.

    let index = 0
    let detached = 0
    const startTime = Date.now()

    const help = async (): Promise<void> => {
      const currMember = proxies[index++]
      if (!currMember) return
      const currName = currMember.ref.name
      if (isCancelled?.()) return
      // A retry frees its slot so dead nodes do not halve the throughput.
      let next: Promise<void> | undefined

      try {
        // Stagger requests so a batch does not hit the core at once.
        if (index > 1 && !stop.aborted) {
          await new Promise((resolve) =>
            setTimeout(resolve, Math.random() * 200),
          )
        }

        // Marked here, after the stagger, so the dots start with the measurement.
        this.setDelay(currName, group, -2)

        // Do not reorder a list around the pointer while batch results are arriving.
        await this.measureDelay(
          currMember,
          group,
          timeout,
          () => {
            // Bounds a batch to twice its concurrency.
            if (detached >= actualConcurrency) return
            detached++
            next = help()
          },
          stop,
        )
      } catch (error) {
        console.error(
          `[DelayManager] 批量测试单个代理出错，代理: ${currName}`,
          error,
        )
        this.setDelay(currName, group, 1e6)
      }

      if (next) detached--
      return next ?? help()
    }

    const actualConcurrency = Math.min(concurrency, names.length, 10)
    debugLog(`[DelayManager] 实际并发数: ${actualConcurrency}`)

    const promiseList: Promise<void>[] = []
    for (let i = 0; i < actualConcurrency; i++) {
      promiseList.push(help())
    }

    try {
      await Promise.all(promiseList)
    } finally {
      if (this.batchStop === stop) this.batchStop = null
      // Members a stopped batch never reached must not keep claiming a running test.
      if (isCancelled?.()) {
        names.forEach((name) => {
          if (this.getDelayUpdate(name, group)?.delay === -2)
            this.setDelay(name, group, -1)
        })
      }

      // Always release the batch and notify; otherwise failures leave stale sort state.
      const remaining = (this.activeBatches.get(group) ?? 1) - 1
      if (remaining > 0) {
        this.activeBatches.set(group, remaining)
      } else {
        this.activeBatches.delete(group)
        this.queueGroupNotification(group)
        this.queueCrossGroupNotifications(group)
      }
    }
    const totalTime = Date.now() - startTime
    debugLog(
      `[DelayManager] 批量测试延迟完成，组: ${group}, 总耗时: ${totalTime}ms`,
    )
  }

  formatDelay(delay: number, timeout = DEFAULT_DELAY_TIMEOUT) {
    switch (classifyDelay(delay, timeout)) {
      case 'untested':
        return '-'
      case 'testing':
        return 'testing'
      case 'timeout':
        return 'Timeout'
      case 'error':
        return 'Error'
      case 'measured':
        return `${delay}`
    }
  }

  formatDelayColor(delay: number, timeout = DEFAULT_DELAY_TIMEOUT) {
    switch (classifyDelay(delay, timeout)) {
      case 'untested':
      case 'testing':
        return ''
      case 'timeout':
      case 'error':
        return 'error.main'
      case 'measured':
        // Colour and signal bars intentionally use different grading thresholds.
        if (delay >= DELAY_STRONG_MS) return 'warning.main'
        if (delay >= DELAY_MODERATE_MS) return 'primary.main'
        return 'success.main'
    }
  }
}

export default new DelayManager()
