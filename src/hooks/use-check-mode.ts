import { useSyncExternalStore } from 'react'

import type { ProxyCheckMode } from '@/services/check-mode'
import checkMode from '@/services/check-mode'

/// The app-wide check mode, shared by every group and by both head layouts.
export function useCheckMode(): [ProxyCheckMode, () => void] {
  const mode = useSyncExternalStore(checkMode.subscribe, checkMode.get)
  return [mode, checkMode.next]
}
