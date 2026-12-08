import { useCallback, useMemo, useSyncExternalStore } from 'react'

import trafficManager from '@/services/traffic'

/**
 * Settle versions for a set of groups, so a list sorted by throughput rebuilds when a
 * probe of one of them lands while the others keep their cached rows.
 */
export const useGroupsTrafficVersions = (
  groups: readonly string[],
): ReadonlyMap<string, number> => {
  // Group membership must remain unambiguous when names contain spaces.
  const groupKey = useMemo(() => JSON.stringify(groups), [groups])

  const subscribe = useCallback(
    (onSettle: () => void) => {
      const names: string[] = JSON.parse(groupKey)
      const unsubscribes = names.map((name) =>
        trafficManager.addGroupListener(name, onSettle),
      )
      return () => {
        for (const unsubscribe of unsubscribes) unsubscribe()
      }
    },
    [groupKey],
  )

  const read = useCallback(
    () => trafficManager.groupsSettleVersions(groupKey),
    [groupKey],
  )

  return useSyncExternalStore(subscribe, read, read)
}
