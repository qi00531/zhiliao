import { Stamp } from '../board/Stamp'
import { useState } from 'react'
import { ChevronDown, Link2 } from 'lucide-react'
import type { RssItemDto } from './types'

const itemTime = (item: RssItemDto) => new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(item.publishedAt ?? item.firstSeenAt))

export function RssItem({ item, onEvidence, onSaveKnowledge, onAcknowledge }: { item: RssItemDto; onEvidence: (item: RssItemDto) => void; onSaveKnowledge?: (item: RssItemDto) => Promise<void>; onAcknowledge?: (item: RssItemDto) => void }) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const canSave = item.snapshotId && item.analysis?.status === 'completed' && item.analysis.reusable
  const save = async () => {
    if (!onSaveKnowledge || !canSave || saving) return
    setSaving(true)
    try { await onSaveKnowledge(item) } finally { setSaving(false) }
  }
  return <article aria-label={item.initialImport ? '首次导入' : '新信息'} className="reading-card signal--new rss-item" data-testid="rss-item">
    <Stamp source="rss" image={item.imageUrl} />
    <div className="reading-copy">
      <div className="reading-origin"><span>RSS · </span><span>{item.sourceTitle}</span></div>
      <h2>{item.title}</h2>
      {!open && <p>{item.analysis?.summary || item.summaryText}</p>}
      <div className="signal__actions">
        {onAcknowledge && <button className="text-action text-action--primary" onClick={() => onAcknowledge(item)}>知道了</button>}
        {(item.summaryText || item.analysis?.summary) && <button className="text-action" aria-expanded={open} aria-label="查看详情" onClick={() => setOpen(!open)}>查看详情<ChevronDown className={open ? 'is-open' : ''} size={14} /></button>}
        <button className="text-action text-action--evidence" aria-label={`查看来源：${item.title}`} onClick={() => onEvidence(item)}><Link2 size={14} />查看来源</button>
      </div>
      {open && <div className="rss-item__detail">
        <small>{item.initialImport ? "首次导入 · " : ""}{itemTime(item)}</small><p className="rss-item__summary">{item.analysis?.summary ?? item.summaryText}</p>
        {canSave && <button className="knowledge-save" disabled={saving} onClick={() => { void save() }}>{saving ? '正在保存…' : '保存相关知识'}</button>}
      </div>}
    </div>
  </article>
}
