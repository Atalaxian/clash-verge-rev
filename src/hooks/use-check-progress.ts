import { useSyncExternalStore } from 'react'

import checkProgress, { type CheckProgress } from '@/services/check-progress'

export function useCheckProgress(): CheckProgress | null {
  return useSyncExternalStore(
    checkProgress.subscribe,
    checkProgress.getProgress,
  )
}

/// A boolean snapshot, so a component that only cares whether a run is active re-renders
/// when it starts and stops rather than on every settled measurement.
export function useIsCheckRunning(): boolean {
  return useSyncExternalStore(
    checkProgress.subscribe,
    () => checkProgress.getProgress() !== null,
  )
}
