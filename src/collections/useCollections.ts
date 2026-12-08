import { useCallback, useEffect, useRef, useState } from 'react'
import { collectionsApi, type CollectionItem, type CollectionStatus } from './api'

export function useCollections() {
  const [status, setStatus] = useState<CollectionStatus | null>(null)
  const [items, setItems] = useState<CollectionItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const controller = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    controller.current?.abort()
    const next = new AbortController()
    controller.current = next
    try {
      const [nextStatus, nextItems] = await Promise.all([
        collectionsApi.status(next.signal), collectionsApi.items(next.signal),
      ])
      if (next.signal.aborted) return
      setStatus(nextStatus); setItems(nextItems); setError(null)
    } catch {
      if (!next.signal.aborted) setError('收藏内容暂时不可用')
    } finally { if (!next.signal.aborted) setLoading(false) }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh() }, 0)
    const onFocus = () => { void refresh() }
    window.addEventListener('focus', onFocus)
    return () => { window.clearTimeout(timer); controller.current?.abort(); window.removeEventListener('focus', onFocus) }
  }, [refresh])

  return { status, items, loading, error, refresh }
}
