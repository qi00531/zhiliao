import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Clock3, Feather, X, Zap } from 'lucide-react'

export function Reading({ urgent, later, browse }: { urgent: ReactNode; later: ReactNode; browse: (close: () => void) => ReactNode }) {
  const [drawer, setDrawer] = useState<HTMLDialogElement | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const cancel = () => window.clearTimeout(timer.current)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const open = () => {
    cancel()
    if (!document.querySelector('[aria-modal="true"],dialog[open]')) drawer?.showModal()
  }
  return <>
    <div className="reading-grid">
      {urgent && <section aria-label="紧急"><h1><Zap />紧急</h1>{urgent}</section>}
      {later && <section aria-label="稍后"><h1><Clock3 />稍后</h1>{later}</section>}
    </div>
    <button className="reading-edge" aria-haspopup="dialog" onClick={open}
      onPointerEnter={e => { if (e.pointerType === 'mouse') timer.current = window.setTimeout(open, 350) }}
      onPointerLeave={cancel}><Feather size={16} />随览</button>
    <dialog className="reading-drawer" aria-label="随览" ref={setDrawer}
      onClick={e => { if (e.clientX < e.currentTarget.getBoundingClientRect().left) drawer?.close() }}>
      <button className="reading-close" aria-label="关闭随览" onClick={() => drawer?.close()}><X size={18} /></button>
      <h2>随览</h2>
      {browse(() => drawer?.close())}
    </dialog>
  </>
}
