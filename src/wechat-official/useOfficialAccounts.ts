import { useCallback, useEffect, useRef, useState } from 'react'
import { officialAccountApi } from './api'
import type { OfficialAccount, OfficialAccountStatus, OfficialInsight } from './types'

export function useOfficialAccounts(options: { intervalMs?: number; load?: typeof officialAccountApi.status } = {}) {
  const intervalMs = options.intervalMs ?? 15_000
  const loadStatus = options.load ?? officialAccountApi.status
  const [status, setStatus] = useState<OfficialAccountStatus | null>(null)
  const [accounts, setAccounts] = useState<OfficialAccount[]>([])
  const [insights, setInsights] = useState<OfficialInsight[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(false); const controller = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    controller.current?.abort(); const next = new AbortController(); controller.current = next
    try {
      const [nextStatus, nextAccounts, nextInsights] = await Promise.all([
        loadStatus(next.signal), officialAccountApi.accounts(next.signal), officialAccountApi.insights(next.signal),
      ])
      if (!mounted.current || next.signal.aborted) return
      setStatus(nextStatus); setAccounts(nextAccounts); setInsights(nextInsights); setError(null)
    } catch {
      if (mounted.current && !next.signal.aborted) setError('公众号同步暂时不可用')
    } finally { if (mounted.current && !next.signal.aborted) setLoading(false) }
  }, [loadStatus])

  useEffect(() => {
    mounted.current = true; const initial = window.setTimeout(() => { void refresh() }, 0); let timer: number | null = null
    const stop = () => { if (timer !== null) window.clearInterval(timer); timer = null }
    const start = () => { stop(); if (document.visibilityState === 'visible') timer = window.setInterval(() => { void refresh() }, intervalMs) }
    const visibility = () => { if (document.visibilityState === 'visible') { void refresh(); start() } else stop() }
    const focus = () => { void refresh() }
    start(); document.addEventListener('visibilitychange', visibility); window.addEventListener('focus', focus)
    return () => { mounted.current = false; window.clearTimeout(initial); stop(); controller.current?.abort(); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('focus', focus) }
  }, [intervalMs, refresh])

  const setSelected = async (id: string, selected: boolean) => {
    await officialAccountApi.select(id, selected)
    setAccounts((current) => current.map((account) => account.id === id ? { ...account, selected } : account))
    setStatus((current) => current ? { ...current, selectedCount: Math.max(0, current.selectedCount + (selected ? 1 : -1)) } : current)
  }
  return { status, accounts, insights, loading, error, refresh, setSelected }
}
