import { useEffect, useState } from 'react'
import { ExternalLink, FileText, Globe2, Image, Inbox, Menu, Plus, Settings, X } from 'lucide-react'
import type { EvidenceViewModel, SourceKind, WatchFrequency } from './domain/types'
import { IntakeDrawer } from './intake/IntakeDrawer'
import { intakeApi } from './intake/api'
import { KnowledgeView } from './knowledge/KnowledgeView'
import type { KnowledgeSource } from './knowledge/types'
import { useKnowledge } from './knowledge/useKnowledge'
import { RssItems } from './rss/RssItems'
import { RssSourcesSettings } from './rss/RssSourcesSettings'
import { rssApi } from './rss/api'
import type { RssItemDto, RssSourceDto } from './rss/types'
import { useRss } from './rss/useRss'

type View = 'now' | 'knowledge' | 'settings'
const sourceIcons = { pdf: FileText, image: Image, url: Globe2, text: Menu }

function sourceKind(kind: string): SourceKind {
  if (kind === 'webpage' || kind === 'rss') return 'url'
  if (kind === 'file') return 'text'
  return kind === 'image' || kind === 'pdf' || kind === 'url' ? kind : 'text'
}

function EvidenceDrawer({ evidence, onClose }: { evidence: EvidenceViewModel; onClose: () => void }) {
  const Icon = sourceIcons[evidence.kind]
  return <div className="drawer-layer"><button className="drawer-backdrop" aria-label="关闭来源" onClick={onClose} />
    <aside className="drawer evidence-drawer" role="dialog" aria-modal="true" aria-label="来源">
      <div className="drawer__header"><div><span className="eyebrow">SOURCE</span><h2>{evidence.title}</h2></div><button className="icon-button" aria-label="关闭" onClick={onClose}><X size={20} /></button></div>
      <div className={`evidence-preview evidence-preview--${evidence.kind}`}><Icon size={25} /><span>{evidence.preview}</span><div className="evidence-highlight">{evidence.excerpt}</div></div>
      <div className="evidence-locator"><span>定位</span><strong>{evidence.locator}</strong></div>
      <div className="source-viewer-actions"><button className="open-source" disabled={!evidence.url} onClick={() => evidence.url && window.open(evidence.url, '_blank', 'noopener,noreferrer')}>打开原始来源<ExternalLink size={15} /></button></div>
    </aside>
  </div>
}

function SettingsView({ frequency, onFrequency, rssSources, onRssUpdate, onRssRun }: {
  frequency: WatchFrequency
  onFrequency: (value: WatchFrequency) => void
  rssSources: RssSourceDto[]
  onRssUpdate: (id: string, changes: Partial<Pick<RssSourceDto, 'status' | 'frequency'>>) => Promise<unknown>
  onRssRun: (id: string) => Promise<unknown>
}) {
  return <section className="settings-page"><span className="eyebrow">PREFERENCES</span><h1>设置</h1>
    <div className="settings-group"><h2>变化关注</h2><label><span><strong>默认检查频率</strong><small>新关注内容默认使用这个频率</small></span>
      <select aria-label="默认检查频率" value={frequency} onChange={(event) => onFrequency(event.target.value as WatchFrequency)}>
        <option value="adaptive">自适应</option><option value="immediate">尽快</option><option value="daily">每天</option><option value="weekly">每周</option><option value="manual">仅手动</option>
      </select></label></div>
    <RssSourcesSettings sources={rssSources} onUpdate={onRssUpdate} onRun={onRssRun} />
  </section>
}

export default function App() {
  const [view, setView] = useState<View>('now')
  const [frequency, setFrequency] = useState<WatchFrequency>('adaptive')
  const [intakeOpen, setIntakeOpen] = useState(false)
  const [evidence, setEvidence] = useState<EvidenceViewModel | null>(null)
  const [notice, setNotice] = useState('')
  const { sources: rssSources, items: rssItems, load: loadRss, updateSource, runSource } = useRss()
  const { topics, selected, load: loadKnowledge, select: selectKnowledge, confirm: confirmKnowledge } = useKnowledge()

  useEffect(() => { void loadRss(); void loadKnowledge() }, [loadRss, loadKnowledge])
  useEffect(() => {
    const openQuick = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setIntakeOpen(true) }
    }
    window.addEventListener('keydown', openQuick)
    return () => window.removeEventListener('keydown', openQuick)
  }, [])

  const flash = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(''), 2200) }
  const openRssEvidence = async (item: RssItemDto) => {
    const detail = await rssApi.getItem(item.id).catch(() => null)
    const source = detail?.evidence[0]
    setEvidence({
      title: item.sourceTitle, kind: 'url', preview: item.title,
      excerpt: source?.excerpt ?? item.summaryText,
      locator: source ? `抓取于 ${new Date(source.capturedAt).toLocaleString('zh-CN')}` : 'RSS',
      url: source?.url ?? item.url,
    })
  }
  const openKnowledgeEvidence = (source: KnowledgeSource) => setEvidence({
    title: source.title, kind: sourceKind(source.kind), preview: source.relationReason || source.locator,
    excerpt: source.excerpt, locator: source.locator, url: source.sourceUrl,
  })
  const saveKnowledge = async (item: RssItemDto) => {
    if (!item.snapshotId) return
    try { await confirmKnowledge(item.snapshotId); flash('已保存到知识库') }
    catch (reason) { flash(reason instanceof Error ? reason.message : '暂时无法保存') }
  }

  return <div className="app-shell"><header className="topbar">
    <button className="brand brand-button" onClick={() => setView('now')}>知了<span>。</span></button>
    <nav className="main-nav" aria-label="主导航"><button className={view === 'now' ? 'active' : ''} onClick={() => setView('now')}>现在</button><button className={view === 'knowledge' ? 'active' : ''} onClick={() => { setView('knowledge'); void selectKnowledge(null); void loadKnowledge() }}>知识库</button></nav>
    <div className="topbar__actions"><button className="quiet-button settings-button" aria-label="设置" onClick={() => setView('settings')}><Settings size={17} /></button><button className="import-button" aria-label="导入新信息" onClick={() => setIntakeOpen(true)}><Inbox size={17} /><span>导入新信息</span></button></div>
  </header><main id="top">
    {view === 'now' && <section className="briefing briefing--real"><div className="section-heading"><div><span className="eyebrow">NOW · {rssItems.length}</span><h1>现在值得你注意</h1></div></div>
      <div className="signal-list">{rssItems.length > 0 ? <RssItems items={rssItems} onEvidence={(item) => { void openRssEvidence(item) }} onSaveKnowledge={saveKnowledge} /> : <div className="empty-briefing"><strong>暂时没有新信息</strong><span>接入信源后，重要更新会出现在这里。</span></div>}</div>
    </section>}
    {view === 'knowledge' && <KnowledgeView topics={topics} selected={selected} onSelect={(id) => { void selectKnowledge(id) }} onEvidence={openKnowledgeEvidence} />}
    {view === 'settings' && <SettingsView frequency={frequency} onFrequency={setFrequency} rssSources={rssSources} onRssUpdate={updateSource} onRssRun={runSource} />}
  </main>
  <button className="quick-capture-trigger" aria-label="快速接入" onClick={() => setIntakeOpen(true)}><Plus size={18} /><span>快速接入</span><kbd>⌘ K</kbd></button>
  {intakeOpen && <IntakeDrawer onClose={() => { setIntakeOpen(false); void loadRss() }} onSubmit={intakeApi.submit} onUpload={intakeApi.upload} />}
  {evidence && <EvidenceDrawer evidence={evidence} onClose={() => setEvidence(null)} />}
  <div className={`toast ${notice ? 'toast--visible' : ''}`} role="status">{notice}</div>
  </div>
}
