import { useCallback, useEffect, useReducer } from 'react'

import { useVerge } from '@/hooks/use-verge'
import checkProgress from '@/services/check-progress'
import delayManager from '@/services/delay'
import trafficManager, { type TrafficUpdate } from '@/services/traffic'
import type { ResolvedProxyMember } from '@/types/proxy-view'
import { classifyDelay } from '@/utils/delay'

const identity = (
  previous: TrafficUpdate,
  next: TrafficUpdate,
): TrafficUpdate =>
  previous.probe === next.probe && previous.updatedAt === next.updatedAt
    ? previous
    : next

const INITIAL_TRAFFIC: TrafficUpdate = { probe: null, updatedAt: 0 }

export interface UseProxyTrafficState {
  trafficState: TrafficUpdate
  /// Probes this node alone; ignored while a group run owns the measurements.
  checkTraffic: () => void
}

export function useProxyTrafficState(
  member: ResolvedProxyMember,
  enabled: boolean,
  groupName: string,
): UseProxyTrafficState {
  const name = member.ref.name
  const unresolved = member.kind === 'unresolved'
  const [trafficState, setTrafficState] = useReducer(identity, INITIAL_TRAFFIC)

  // Verdicts are node scoped and cached, so rows only watch the manager while the
  // mode shows the field; a run started elsewhere still lands here.
  useEffect(() => {
    if (!enabled || unresolved) return
    const unsubscribe = trafficManager.addListener(name, setTrafficState)
    setTrafficState(trafficManager.getTraffic(name) ?? INITIAL_TRAFFIC)
    return unsubscribe
  }, [enabled, name, unresolved])

  const { verge } = useVerge()
  const timeout = verge?.default_latency_timeout || 10000

  const checkTraffic = useCallback(() => {
    // One probe at a time: a press while another sample streams would queue behind it in
    // the backend and cut nothing short, so it is a no-op rather than a waiting field.
    if (
      !enabled ||
      unresolved ||
      checkProgress.isRunning() ||
      trafficManager.isMeasuring()
    )
      return
    // A node whose ping failed has nothing to measure: the probe would only restate the
    // failure as a Blocked rate. An untested node is still worth probing.
    const state = classifyDelay(
      delayManager.getDelayFix(member, groupName),
      timeout,
    )
    if (state === 'timeout' || state === 'error') return
    void trafficManager.checkTraffic(name, groupName)
  }, [enabled, groupName, member, name, timeout, unresolved])

  return { trafficState, checkTraffic }
}
