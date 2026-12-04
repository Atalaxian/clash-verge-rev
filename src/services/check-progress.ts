import { classifyDelay } from '@/utils/delay'

import type { TrafficProbe } from './bindings'
import delayManager from './delay'
import trafficManager from './traffic'

export type CheckPhase = 'delay' | 'traffic'

export interface CheckProgress {
  group: string
  phase: CheckPhase
  /// Nodes the ping stage covers; 0 when the check mode runs probes only.
  total: number
  done: number
  alive: number
  timeout: number
  /// Nodes whose ping failed outright; the field reads them as Error, not Timeout.
  error: number
  /// Nodes the throughput stage covers; 0 before its reachable list is known, and while
  /// the check mode runs pings only.
  trafficTotal: number
  trafficDone: number
  trafficAlive: number
  trafficShaped: number
  trafficBlocked: number
  /// Set by a stop press; stays true while the batch drains.
  cancelled: boolean
}

type Listener = () => void

/// The stages of one check share a single status line.
class CheckProgressTracker {
  private progress: CheckProgress | null = null
  private listeners = new Set<Listener>()
  // A stage counts a node once and only a node it asked for: a measurement from outside the
  // batch (the home card auto check, a worker of a stopped run) must not add a phantom node.
  private pingNames = new Set<string>()
  private probeNames = new Set<string>()
  private pingCounted = new Set<string>()
  private probeCounted = new Set<string>()

  subscribe = (listener: Listener) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /// Returns the same object until the next settled measurement, so store reads stay cheap.
  getProgress = (): CheckProgress | null => this.progress

  /// True while a run owns the measurements; single-node checks stay out of its way.
  isRunning = () => this.progress !== null

  private notify() {
    this.listeners.forEach((listener) => listener())
  }

  /// A run covers the stages its check mode runs; an empty stage means that stage is skipped.
  start(group: string, delayNames: string[], trafficNames: string[]) {
    this.progress = {
      group,
      phase: delayNames.length > 0 ? 'delay' : 'traffic',
      total: delayNames.length,
      done: 0,
      alive: 0,
      timeout: 0,
      error: 0,
      trafficTotal: trafficNames.length,
      trafficDone: 0,
      trafficAlive: 0,
      trafficShaped: 0,
      trafficBlocked: 0,
      cancelled: false,
    }
    this.pingNames = new Set(delayNames)
    this.probeNames = new Set(trafficNames)
    this.pingCounted = new Set()
    this.probeCounted = new Set()
    this.notify()
  }

  reportDelay(name: string, delay: number, timeout: number) {
    const progress = this.progress
    if (!progress || progress.phase !== 'delay') return
    if (!this.pingNames.has(name) || this.pingCounted.has(name)) return

    const state = classifyDelay(delay, timeout)
    if (state === 'testing' || state === 'untested') return

    this.pingCounted.add(name)
    this.progress = {
      ...progress,
      done: progress.done + 1,
      alive: progress.alive + (state === 'measured' ? 1 : 0),
      timeout: progress.timeout + (state === 'timeout' ? 1 : 0),
      error: progress.error + (state === 'error' ? 1 : 0),
    }
    this.notify()
  }

  /// The probe stage takes the node list the run settled on: pings answered in
  /// delay/both modes, every node in speed mode.
  startTraffic(names: string[]) {
    const progress = this.progress
    if (!progress) return

    this.probeNames = new Set(names)
    this.probeCounted = new Set()
    this.progress = {
      ...progress,
      phase: 'traffic',
      trafficTotal: names.length,
      trafficDone: 0,
      trafficAlive: 0,
      trafficShaped: 0,
      trafficBlocked: 0,
    }
    this.notify()
  }

  reportTraffic = (name: string, probe: TrafficProbe) => {
    const progress = this.progress
    if (!progress || progress.phase !== 'traffic') return
    if (!this.probeNames.has(name) || this.probeCounted.has(name)) return

    this.probeCounted.add(name)
    this.progress = {
      ...progress,
      trafficDone: progress.trafficDone + 1,
      trafficAlive: progress.trafficAlive + (probe.verdict === 'alive' ? 1 : 0),
      trafficShaped:
        progress.trafficShaped + (probe.verdict === 'shaped' ? 1 : 0),
      trafficBlocked:
        progress.trafficBlocked + (probe.verdict === 'blocked' ? 1 : 0),
    }
    this.notify()
  }

  /// A stop press flags the run and drops the work in flight: queued nodes never start, a
  /// ping waits for no answer, a probe gives up its download. A second press cannot start
  /// another run on top of the one being stopped.
  cancel() {
    const progress = this.progress
    if (!progress || progress.cancelled) return

    this.progress = { ...progress, cancelled: true }
    delayManager.stop()
    trafficManager.stop()
    this.notify()
  }

  isCancelled = () => this.progress?.cancelled === true

  finish() {
    this.progress = null
    this.pingNames = new Set()
    this.probeNames = new Set()
    this.pingCounted = new Set()
    this.probeCounted = new Set()
    this.notify()
  }
}

export default new CheckProgressTracker()
