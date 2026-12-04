/// The reference a throughput probe downloads. One value for the whole app: results belong
/// to the node, so every group and both modes measure against the same reference. An empty
/// value means the default reference.
const STORAGE_KEY = 'proxy-traffic-url'

export const DEFAULT_TRAFFIC_URL = 'https://www.youtube.com/watch?v=L_tqK4eqelA'

type Listener = () => void

class TrafficUrlSetting {
  private url: string | undefined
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

  get = (): string => {
    if (this.url === undefined) {
      this.url = localStorage.getItem(STORAGE_KEY) || DEFAULT_TRAFFIC_URL
    }
    return this.url
  }

  set = (url: string) => {
    const next = url.trim() || DEFAULT_TRAFFIC_URL
    if (this.get() === next) return

    this.url = next
    try {
      if (next === DEFAULT_TRAFFIC_URL) localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // The in-memory value still drives this session.
    }
    this.notify()
  }
}

export default new TrafficUrlSetting()
