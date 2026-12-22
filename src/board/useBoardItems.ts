import { useEffect, useState } from 'react'
import type { BoardEntry } from './types'

export function useBoardItems() {
  const [items, setItems] = useState<BoardEntry[]>([])
  useEffect(() => {
    const controller = new AbortController()
    async function refresh() {
      try {
        const result = await fetch('/api/board/items', { signal: controller.signal })
        if (!result.ok) return
        const data = await result.json()
        if (Array.isArray(data.items) && !controller.signal.aborted) setItems(data.items)
      } catch { /* Keep the previous list while offline. */ }
    }
    void refresh()
    window.addEventListener('focus', refresh)
    return () => { controller.abort(); window.removeEventListener('focus', refresh) }
  }, [])
  return items
}
