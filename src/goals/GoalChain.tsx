import { useEffect, useState } from 'react'
import { goalsApi, type TaskChain } from './api'
import type { Goal } from './GoalBar'

export function GoalChain({ goal }: { goal: Goal | null }) {
  const [chains, setChains] = useState<TaskChain[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    if (!goal) { setChains([]); return }
    let active = true
    void goalsApi.chains(goal.id).then((next) => { if (active) setChains(next) }).catch(() => { if (active) setMessage('暂时无法读取任务链') })
    return () => { active = false }
  }, [goal?.id])
  if (!goal) return null
  const chain = chains.find((item) => item.status === 'active') ?? chains.find((item) => item.status === 'suggested') ?? chains[0]
  const current = chain?.steps.find((step) => step.status === 'current') ?? chain?.steps[0]
  const currentSource = current?.sources.find((source) => source.itemId === chain?.currentItemId) ?? current?.sources[0]
  const update = async (action: () => Promise<TaskChain>) => {
    setBusy(true); setMessage('')
    try { const next = await action(); setChains((existing) => [next, ...existing.filter((item) => item.id !== next.id)]) }
    catch (error) { setMessage(error instanceof Error ? error.message : '暂时无法更新任务链') }
    finally { setBusy(false) }
  }
  const generate = async () => {
    setBusy(true); setMessage('正在分析收藏与喜欢的内容…')
    try {
      const result = await goalsApi.generate(goal.id)
      if (result.chain) { setChains((existing) => [result.chain!, ...existing]); setMessage(`已检查 ${result.scanned} 条内容，找到 ${result.matched} 条相关来源`) }
      else setMessage(`已检查 ${result.scanned} 条内容，没有足够依据生成任务链`)
    } catch (error) { setMessage(error instanceof Error ? error.message : '暂时无法生成任务链') }
    finally { setBusy(false) }
  }
  return <section className="goal-chain" aria-label="目标任务链">
    <div className="goal-chain__top"><span className="eyebrow">任务链</span><button disabled={busy} onClick={() => { void generate() }}>{busy ? '分析中…' : chain ? '重新分析' : '从收藏和喜欢生成'}</button></div>
    {message && <p className="goal-chain__message" role="status">{message}</p>}
    {chain?.status === 'suggested' && <><div className="goal-chain__current"><span>待确认</span><strong>{current?.title}</strong>
      <button disabled={busy} onClick={() => { void update(() => goalsApi.confirm(chain.id)) }}>确认任务链</button></div>
      <details className="goal-chain__details"><summary>查看任务链 · {chain.steps.length} 步</summary><ol>{chain.steps.map((step) => <li key={step.id}>
        <div><strong>{step.title}</strong></div>
        <div className="goal-chain__sources">{step.sources.map((source) => <a key={source.itemId} href={source.sourceUrl} target="_blank" rel="noreferrer">{source.title}</a>)}</div>
      </li>)}</ol></details></>}
    {chain?.status === 'active' && <><div className="goal-chain__todo" role="group" aria-label="当前待办">
      {currentSource && <><label><input type="checkbox" aria-label={`完成：${currentSource.title}`} checked={currentSource.completed} disabled={busy || currentSource.completed} onChange={() => { void update(() => goalsApi.completeCurrent(chain.id, currentSource.itemId)) }} /></label>
        <a className={`goal-chain__todo-title${currentSource.completed ? ' is-completed' : ''}`} href={currentSource.sourceUrl} target="_blank" rel="noreferrer">{currentSource.title}</a>
        {currentSource.completed && <button disabled={busy} onClick={() => { void update(() => goalsApi.next(chain.id)) }}>下一条</button>}</>}
    </div><details className="goal-chain__details"><summary>任务链 · {chain.steps.length} 步</summary><ol>{chain.steps.map((step) => <li key={step.id}>
      <div><strong>{step.title}</strong>{step.status !== 'current' && <button disabled={busy} onClick={() => { void update(() => goalsApi.replaceCurrent(chain.id, step.id)) }}>设为当前</button>}</div>
      <div className="goal-chain__sources">{step.sources.map((source) => <a key={source.itemId} href={source.sourceUrl} target="_blank" rel="noreferrer">{source.completed ? '✓ ' : ''}{source.title}</a>)}</div>
    </li>)}</ol></details></>}
    {chain?.status === 'completed' && <p className="goal-chain__message">任务链已完成</p>}
  </section>
}
