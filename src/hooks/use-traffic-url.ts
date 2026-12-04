import { useSyncExternalStore } from 'react'

import trafficUrl from '@/services/traffic-url'

/// The app-wide throughput reference, shared by every group and by both modes.
export function useTrafficUrl(): [string, (url: string) => void] {
  const url = useSyncExternalStore(trafficUrl.subscribe, trafficUrl.get)
  return [url, trafficUrl.set]
}
