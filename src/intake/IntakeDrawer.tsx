import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, FileUp, X } from 'lucide-react'
import type { IntakeInitialMode, IntakeResult } from './types'

const resultLabels = { text: '已保存 · 文字', feed: '已接入 · RSS', webpage: '已保存 · 网页', file: '已保存 · 文件', chatgpt: '已同步 · ChatGPT' }

function resultLabel(result: IntakeResult) {
  if (result.kind === 'chatgpt') return resultLabels.chatgpt
  if (result.analysisStatus === 'pending') return '已保存 · 正在分析'
  if (result.analysisStatus === 'waiting_for_parser') return '已保存 · 等待解析'
  return resultLabels[result.kind]
}

export function IntakeDrawer({ onClose, onSubmit, onUpload }: {
  onClose: () => void
  onSubmit: (value: string, mode: IntakeInitialMode) => Promise<IntakeResult>
  onUpload: (file: File) => Promise<IntakeResult>
}) {
  const [value, setValue] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [mode, setMode] = useState<IntakeInitialMode>('latest-20')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<IntakeResult | null>(null)
  const [error, setError] = useState<{ message: string; code: string } | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  useEffect(() => { input.current?.focus() }, [])

  const submit = async () => {
    if (busy || (!file && !value.trim())) return
    setBusy(true)
    setError(null)
    try {
      setResult(file ? await onUpload(file) : await onSubmit(value.trim(), mode))
    } catch (reason) {
      setError({
        message: reason instanceof Error ? reason.message : '暂时无法接入',
        code: typeof reason === 'object' && reason && 'code' in reason ? String(reason.code) : 'REQUEST_FAILED',
      })
    } finally {
      setBusy(false)
    }
  }

  return <div className="drawer-layer intake-layer">
    <button className="drawer-backdrop" aria-label="关闭接入信息" onClick={onClose} />
    <aside className="drawer intake-drawer" role="dialog" aria-modal="true" aria-label="接入信息">
      <div className="drawer__header"><div><span className="eyebrow">INTAKE</span><h2>接入信息</h2></div><button className="icon-button" aria-label="关闭" onClick={onClose}><X size={20} /></button></div>
      {result ? <div className="intake-result"><Check size={21} /><strong>{resultLabel(result)}</strong><span>{result.kind === 'chatgpt' ? `${result.conversationCount} 个对话 · 新增 ${result.newSegments} 段` : result.title}</span><button onClick={onClose}>完成</button></div> : <>
        <label className="intake-input"><span>网址或文字</span><textarea ref={input} aria-label="网址或文字" value={value} disabled={Boolean(file)} onChange={(event) => setValue(event.target.value)} placeholder="粘贴网址或文字" /></label>
        <label className="intake-file"><FileUp size={17} /><span>{file?.name ?? '上传文件'}</span><input aria-label="上传文件" type="file" accept=".pdf,.docx,.png,.jpg,.jpeg,.webp,.txt,.md,.markdown,.json,.zip,audio/*" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
        <details className="intake-range"><summary>导入范围</summary><label><input type="radio" name="intake-mode" checked={mode === 'latest-20'} onChange={() => setMode('latest-20')} />最近 20 条</label><label><input type="radio" name="intake-mode" checked={mode === 'from-now'} onChange={() => setMode('from-now')} />从现在开始</label></details>
        {error && <div className="intake-error"><span role="alert">{error.message}</span><details><summary>技术信息</summary><code>{error.code}</code></details></div>}
        <button className="analyze-button intake-submit" disabled={busy || (!file && !value.trim())} onClick={() => { void submit() }}>{busy ? '正在识别…' : <>接入<ArrowRight size={17} /></>}</button>
      </>}
    </aside>
  </div>
}
