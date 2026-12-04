import { useCallback, useEffect, useReducer } from 'react'

import checkProgress from '@/services/check-progress'
import trafficManager, { type TrafficUpdate } from '@/services/traffic'
import type { ResolvedProxyMember } from '@/types/proxy-view'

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

  const checkTraffic = useCallback(() => {
    if (!enabled || unresolved || checkProgress.isRunning()) return
    void trafficManager.checkTraffic(name, groupName)
  }, [enabled, groupName, name, unresolved])

  return { trafficState, checkTraffic }
}
