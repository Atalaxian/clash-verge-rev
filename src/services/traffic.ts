import i18n from 'i18next'

import { debugLog } from '@/utils/debug'
import {
  BLOCKED_SPEED_MBPS,
  SPEED_MODERATE_MBPS,
  SPEED_STRONG_MBPS,
} from '@/utils/proxy-quality'

import type { TrafficProbe } from './bindings'
import { cmdStopTrafficCheck, cmdTestTraffic } from './cmds'
import trafficUrlSetting from './traffic-url'

/// Results belong to the node, not to the group that probed it: the same node reached
/// through GLOBAL or any Rule group carries one verdict, so views stay coherent. Cache
/// and listeners are keyed by the node name alone.

export interface TrafficUpdate {
  /// `null` while the probe is in flight.
  probe: TrafficProbe | null
  updatedAt: number
}

class TrafficManager {
  private cache = new Map<string, TrafficUpdate>()
  private listenerMap = new Map<string, Set<(update: TrafficUpdate) => void>>()

  // Bumped by a stop press: a probe already sent lands in a generation nobody reads, so
  // the sample it streamed up to that point never publishes a verdict.
  private generation = 0

  private pendingUpdates = new Map<string, TrafficUpdate[]>()
  private flushScheduled = false

  // A list sorted by throughput reorders as probes settle, so it watches the group its
  // run belongs to instead of subscribing to every node in it.
  private groupListeners = new Map<string, Set<() => void>>()
  private groupSettles = new Map<string, number>()
  // Consumers compare snapshot identity; rebuilt only when a probe of any group settles.
  private groupSetSnapshots = new Map<string, ReadonlyMap<string, number>>()

  addGroupListener(group: string, listener: () => void): () => void {
    const listeners = this.groupListeners.get(group) ?? new Set()
    listeners.add(listener)
    this.groupListeners.set(group, listeners)

    return () => {
      const current = this.groupListeners.get(group)
      if (!current) return
      current.delete(listener)
      if (current.size === 0) this.groupListeners.delete(group)
    }
  }

  /// Compare this identity to notice that a probe of the group settled.
  groupSettleVersion(group: string): number {
    return this.groupSettles.get(group) ?? 0
  }

  /** Cached versions for `useSyncExternalStore` identity comparisons. */
  groupsSettleVersions(groupKey: string): ReadonlyMap<string, number> {
    const cached = this.groupSetSnapshots.get(groupKey)
    if (cached) return cached

    const versions = new Map(
      (JSON.parse(groupKey) as string[]).map((name) => [
        name,
        this.groupSettleVersion(name),
      ]),
    )
    this.groupSetSnapshots.set(groupKey, versions)
    return versions
  }

  private notifyGroup(group: string) {
    this.groupSettles.set(group, this.groupSettleVersion(group) + 1)
    this.groupSetSnapshots.clear()
    const listeners = this.groupListeners.get(group)
    if (!listeners) return
    // Copied before iterating: a listener is free to unsubscribe as it runs.
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (error) {
        console.error(
          `[TrafficManager] 通知分组探测监听器失败: ${group}`,
          error,
        )
      }
    }
  }

  private scheduleFlush() {
    if (this.flushScheduled) return
    this.flushScheduled = true

    window.requestAnimationFrame(() => {
      this.flushScheduled = false
      const updates = this.pendingUpdates
      this.pendingUpdates = new Map()

      updates.forEach((queue, key) => {
        const listeners = this.listenerMap.get(key)
        if (!listeners) return

        queue.forEach((update) => {
          listeners.forEach((listener) => {
            try {
              listener(update)
            } catch (error) {
              console.error(
                `[TrafficManager] 通知节点探测监听器失败: ${key}`,
                error,
              )
            }
          })
        })
      })
    })
  }

  /// The same node can render in several groups at once, so views subscribe independently.
  addListener(name: string, listener: (update: TrafficUpdate) => void) {
    const listeners = this.listenerMap.get(name) ?? new Set()
    listeners.add(listener)
    this.listenerMap.set(name, listeners)

    return () => {
      const current = this.listenerMap.get(name)
      if (!current) return
      current.delete(listener)
      if (current.size === 0) this.listenerMap.delete(name)
    }
  }

  private setProbe(name: string, probe: TrafficProbe | null): TrafficUpdate {
    const update: TrafficUpdate = { probe, updatedAt: Date.now() }

    this.cache.set(name, update)

    const queue = this.pendingUpdates.get(name)
    if (queue) {
      queue.push(update)
    } else {
      this.pendingUpdates.set(name, [update])
    }
    this.scheduleFlush()

    return update
  }

  getTraffic(name: string) {
    // A probe's verdict lives until a run replaces it: nothing else can restate it, and
    // dropping it would empty the field and collapse the speed ordering.
    return this.cache.get(name)
  }

  /// True while a probe streams its sample. The backend runs probes one at a time, so a
  /// press here would only queue behind the measurement it is not part of.
  isMeasuring() {
    return [...this.cache.values()].some((update) => !update.probe)
  }

  async checkTraffic(name: string, group: string): Promise<TrafficUpdate> {
    debugLog(`[TrafficManager] 开始吞吐探测，代理: ${name}, 组: ${group}`)
    const generation = this.generation
    this.setProbe(name, null)

    try {
      const probe = await cmdTestTraffic(group, name, trafficUrlSetting.get())
      if (generation !== this.generation) return { probe: null, updatedAt: 0 }
      debugLog(
        `[TrafficManager] 探测完成，代理: ${name}, 结果: ${probe.verdict}, ${probe.mbps} Mb/s`,
      )
      const update = this.setProbe(name, probe)
      this.notifyGroup(group)
      return update
    } catch (error) {
      if (generation !== this.generation) return { probe: null, updatedAt: 0 }
      console.error(`[TrafficManager] 探测出错，代理: ${name}`, error)
      const update = this.setProbe(name, {
        verdict: 'blocked',
        bytes: 0,
        elapsed_ms: 0,
        mbps: 0,
        mb: 0,
        seconds: 0,
        detail: String(error),
        direct_route: false,
      })
      this.notifyGroup(group)
      return update
    }
  }

  /// Drops the probes in flight: their rows clear at once, the backend gives up the
  /// download it is streaming, and whatever it still returns is ignored.
  stop() {
    this.generation++
    const running: string[] = []
    this.cache.forEach((update, name) => {
      if (!update.probe) running.push(name)
    })
    if (running.length > 0) this.reset(running)
    void cmdStopTrafficCheck()
  }

  /// A run starts from an empty board: a stale verdict must not read as this run's answer.
  reset(names: string[]) {
    const cleared: TrafficUpdate = { probe: null, updatedAt: 0 }
    names.forEach((name) => {
      this.cache.delete(name)

      const queue = this.pendingUpdates.get(name)
      if (queue) {
        queue.push(cleared)
      } else {
        this.pendingUpdates.set(name, [cleared])
      }
    })
    this.scheduleFlush()
  }

  /// Each probe temporarily owns the core routing, so the backend runs them one at a time.
  async checkListTraffic(
    names: string[],
    group: string,
    onSettled?: (name: string, probe: TrafficProbe) => void,
    isCancelled?: () => boolean,
  ) {
    debugLog(
      `[TrafficManager] 批量探测开始，组: ${group}, 数量: ${names.length}`,
    )
    const startTime = Date.now()

    for (const name of names) {
      // The probe in flight settles normally; only the queue stops.
      if (isCancelled?.()) break
      const update = await this.checkTraffic(name, group)
      if (update.probe) onSettled?.(name, update.probe)
    }

    debugLog(
      `[TrafficManager] 批量探测完成，组: ${group}, 总耗时: ${Date.now() - startTime}ms`,
    )
  }

  formatTraffic(probe: TrafficProbe) {
    if (isBlocked(probe)) return 'Blocked'
    return `${(probe.mbps ?? 0).toFixed(2)} Mb/s`
  }

  formatTrafficColor(probe: TrafficProbe) {
    if (isBlocked(probe)) return 'error.main'
    if ((probe.mbps ?? 0) <= SPEED_STRONG_MBPS) return 'warning.main'
    if ((probe.mbps ?? 0) <= SPEED_MODERATE_MBPS) return 'primary.main'
    return 'success.main'
  }
}

/// Sort sentinels, lower than any measured rate: blocked above untested.
export const UNTESTED_SPEED = -2
export const BLOCKED_SPEED = -1

/// A rate at which nothing usable arrived is the same failure as a connection that answered
/// nothing, so both read as Blocked and rank together.
export const isBlocked = (probe: TrafficProbe) =>
  probe.verdict === 'blocked' || (probe.mbps ?? 0) <= BLOCKED_SPEED_MBPS

/// Sorting value, higher is better: measured throughput, then a blocked node, then untested.
export function speedSortValue(probe: TrafficProbe | null | undefined): number {
  if (!probe) return UNTESTED_SPEED
  if (isBlocked(probe)) return BLOCKED_SPEED
  return probe.mbps ?? 0
}

/// The backend reports the HTTP client's own failure text, which reads like a library
/// internal and says nothing about the node. A kind this sentence can name replaces that
/// text; an unknown detail is shown as it is, because it is all the answer we get.
const detailNotice = (detail: string): string | null => {
  if (/error decoding response body|connection closed/i.test(detail)) {
    return i18n.t(($) => $.proxies.page.tooltips.trafficErrorBody)
  }
  if (/timed out/i.test(detail)) {
    return i18n.t(($) => $.proxies.page.tooltips.trafficErrorTimeout)
  }
  if (/connection refused|failed to connect|dns|proxy/i.test(detail)) {
    return i18n.t(($) => $.proxies.page.tooltips.trafficErrorConnect)
  }
  return null
}

/// The rate is what arrived divided by the time it took: the probe stops at the end of the
/// reference file or at the ten second window, so a printed number is that part, not a
/// fixed download.
export function trafficTooltip(
  update: TrafficUpdate | undefined,
  formula: (values: { mbps: string; mb: string; sec: string }) => string,
  sampleNotice: string,
) {
  const probe = update?.probe
  if (!probe) return ''

  const lines = [
    formula({
      mbps: (probe.mbps ?? 0).toFixed(2),
      mb: (probe.mb ?? 0).toFixed(2),
      sec: (probe.seconds ?? 0).toFixed(2),
    }),
    sampleNotice,
  ]
  if (probe.detail) {
    const notice = detailNotice(probe.detail)
    lines.push(notice ?? probe.detail)
  }

  return lines.join('\n')
}

export default new TrafficManager()
