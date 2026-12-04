export type ProxyCheckMode = 'delay' | 'speed' | 'delay-speed'

const STORAGE_KEY = 'proxy-check-mode'
const MODES: ProxyCheckMode[] = ['delay', 'speed', 'delay-speed']

type Listener = () => void

/// One mode for the whole app, not per group: verdicts belong to the node, so a batch
/// started from the Rule view has to carry the same mode into the Global view and back.
class CheckModeSetting {
  private mode: ProxyCheckMode | undefined
  private listeners = new Set<Listener>()

  private notify() {
    this.listeners.forEach((listener) => listener())
  }

  subscribe = (listener: Listener) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  get = (): ProxyCheckMode => {
    if (this.mode === undefined) {
      const stored = localStorage.getItem(STORAGE_KEY)
      this.mode = MODES.includes(stored as ProxyCheckMode)
        ? (stored as ProxyCheckMode)
        : 'delay'
    }
    return this.mode
  }

  set = (mode: ProxyCheckMode) => {
    if (this.get() === mode) return

    this.mode = mode
    try {
      localStorage.setItem(STORAGE_KEY, mode)
    } catch {
      // The in-memory value still drives this session.
    }
    this.notify()
  }

  /// The control steps through the modes rather than opening a menu.
  next = () => {
    this.set(MODES[(MODES.indexOf(this.get()) + 1) % MODES.length])
  }
}

export default new CheckModeSetting()
