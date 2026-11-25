import { useState } from 'react'

export interface Goal { id: string; title: string; status: string }

export function GoalBar({ goals, current, onSelect, onCreate }: { goals: Goal[]; current: Goal | null; onSelect: (id: string) => void; onCreate: (title: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState('')
  const [saving, setSaving] = useState(false)
  const save = async () => {
    const value = title.trim()
    if (!value || saving) return
    setSaving(true)
    try { await onCreate(value); setTitle(''); setEditing(false) } catch { /* Parent displays the error. */ } finally { setSaving(false) }
  }
  return <section className="goal-bar" aria-label="当前目标">
    <span className="eyebrow">当前目标</span>
    {editing ? <form onSubmit={(event) => { event.preventDefault(); void save() }}>
      <input autoFocus aria-label="目标内容" maxLength={200} placeholder="写下你想完成的事" value={title} onChange={(event) => setTitle(event.target.value)} />
      <button disabled={!title.trim() || saving} type="submit">保存</button><button type="button" onClick={() => setEditing(false)}>取消</button>
    </form> : <div className="goal-bar__current">{goals.length > 1 ? <select aria-label="选择目标" value={current?.id || ''} onChange={(event) => onSelect(event.target.value)}>{goals.filter((goal) => goal.status === 'active').map((goal) => <option key={goal.id} value={goal.id}>{goal.title}</option>)}</select> : <strong>{current?.title || '还没有目标'}</strong>}<button onClick={() => setEditing(true)}>{current ? '添加目标' : '设置目标'}</button></div>}
  </section>
}
