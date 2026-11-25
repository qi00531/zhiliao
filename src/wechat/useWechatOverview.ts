import { useCallback, useEffect, useRef, useState } from 'react'
import { wechatApi, type WechatOverview } from './api'

export interface WechatOverviewState {
  overview: WechatOverview | null
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
}

export function useWechatOverview(options: {
  load?: (signal?: AbortSignal) => Promise<WechatOverview>
  intervalMs?: number
} = {}): WechatOverviewState {
  const load = options.load ?? wechatApi.overview
  const intervalMs = options.intervalMs ?? 7000
  const [overview, setOverview] = useState<WechatOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(false)
  const controller = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    controller.current?.abort()
    const nextController = new AbortController()
    controller.current = nextController
    try {
      const next = await load(nextController.signal)
      if (!mounted.current || nextController.signal.aborted) return
      setOverview(next)
      setError(null)
    } catch {
      if (!mounted.current || nextController.signal.aborted) return
      setError('微信同步服务未连接')
    } finally {
      if (mounted.current && !nextController.signal.aborted) setLoading(false)
    }
  }, [load])

  useEffect(() => {
    mounted.current = true
    void refresh()
    let timer: number | null = null
    const stopTimer = () => {
      if (timer !== null) window.clearInterval(timer)
      timer = null
    }
    const startTimer = () => {
      stopTimer()
      if (document.visibilityState === 'visible') {
        timer = window.setInterval(() => { void refresh() }, intervalMs)
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refresh()
        startTimer()
      } else stopTimer()
    }
    const onFocus = () => { void refresh() }
    startTimer()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)
    return () => {
      mounted.current = false
      stopTimer()
      controller.current?.abort()
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
    }
  }, [intervalMs, refresh])

  return { overview, loading, error, refresh }
}
