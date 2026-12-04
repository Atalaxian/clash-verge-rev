/// The core's built-in endpoints. They answer a ping because the core always carries them,
/// not because a node behind them is reachable, so a check must not count one as a live
/// server in the status line.
export const PRESET_PROXY_NAMES = [
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
  'COMPATIBLE',
]

export const isPresetProxyName = (name: string): boolean =>
  PRESET_PROXY_NAMES.includes(name)
