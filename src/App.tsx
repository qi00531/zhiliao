import { useBoardItems } from './board/useBoardItems'
import { BoardItems } from './board/BoardItems'
import { useEffect, useState } from 'react'
import { ArrowRight, ExternalLink, FileText, Globe2, Image, Inbox, Menu, Plus, Settings, X } from 'lucide-react'
import type { EvidenceViewModel, SourceKind, WatchFrequency } from './domain/types'
import { IntakeDrawer } from './intake/IntakeDrawer'
import { intakeApi } from './intake/api'
import { KnowledgeView } from './knowledge/KnowledgeView'
import type { KnowledgeSource } from './knowledge/types'
import { useKnowledge } from './knowledge/useKnowledge'
import { Reading } from './board/Reading'
import companion from './assets/zhizhi.svg'
import { GoalBar, type Goal } from './goals/GoalBar'
import { goalsApi } from './goals/api'
import { GoalChain } from './goals/GoalChain'
import { RecentTasks } from './chatgpt/RecentTasks'
import { chatgptTasksApi } from './chatgpt/api'
import type { RecentChatTask } from './chatgpt/types'
import { RssItems } from './rss/RssItems'
import { rssApi } from './rss/api'
import type { RssItemDto, RssSourceDto } from './rss/types'
import { useRss } from './rss/useRss'
import { wechatApi, type WechatInsight, type WechatOverview } from './wechat/api'
import { WechatMessages } from './wechat/WechatMessages'
import { useWechatOverview } from './wechat/useWechatOverview'
import { githubApi, type GithubInsight, type GithubStatus as GithubStatusValue } from './github/api'
import { GithubInsights } from './github/GithubInsights'
import { useGithubOverview } from './github/useGithubOverview'
import { useOfficialAccounts } from './wechat-official/useOfficialAccounts'
import { OfficialAccountInsights } from './wechat-official/OfficialAccountInsights'
import { SourceConnections } from './sources/SourceConnections'
import { mapSourceConnections } from './sources/mapConnections'
import { SourceManagementDrawer } from './sources/SourceManagementDrawer'
import type { SourceConnectionId } from './sources/types'
import { officialAccountApi } from './wechat-official/api'
import type { OfficialAccount, OfficialAccountStatus, OfficialInsight } from './wechat-official/types'
import { useCollections } from './collections/useCollections'
import type { CollectionItem, CollectionStatus } from './collections/api'
import { HomepageSamples } from './home/HomepageSamples'

type View = 'now' | 'knowledge' | 'settings'
const sourceIcons = { pdf: FileText, image: Image, url: Globe2, text: Menu }

function sourceKind(kind: string): SourceKind {
  if (kind === 'webpage' || kind === 'rss') return 'url'
  if (kind === 'file') return 'text'
  return kind === 'image' || kind === 'pdf' || kind === 'url' ? kind : 'text'
}

function EvidenceDrawer({ evidence, onClose, onRelated }: { evidence: EvidenceViewModel; onClose: () => void; onRelated?: (snapshotId: string) => void }) {
  const Icon = sourceIcons[evidence.kind]
  return <div className="drawer-layer"><button className="drawer-backdrop" aria-label="关闭来源" onClick={onClose} />
    <aside className="drawer evidence-drawer" role="dialog" aria-modal="true" aria-label="来源">
      <div className="drawer__header"><div><span className="eyebrow">SOURCE</span><h2>{evidence.title}</h2></div><button className="icon-button" aria-label="关闭" onClick={onClose}><X size={20} /></button></div>
      <div className={`evidence-preview evidence-preview--${evidence.kind}`}><Icon size={25} /><span>{evidence.preview}</span><div className={`evidence-highlight${evidence.locator.startsWith('微信 · ') ? ' wechat-source-thread' : ''}`}>{evidence.excerpt}</div></div>
      <div className="evidence-locator"><span>定位</span><strong>{evidence.locator}</strong></div>
      {!!evidence.related?.length && <div className="evidence-related"><span>同主题文档</span>{evidence.related.map((item) => <button key={item.snapshotId} onClick={() => onRelated?.(item.snapshotId)}>{item.title}<ArrowRight size={13} /></button>)}</div>}
      <div className="source-viewer-actions"><button className="open-source" disabled={!evidence.url} onClick={() => evidence.url && window.open(evidence.url, '_blank', 'noopener,noreferrer')}>打开原始来源<ExternalLink size={15} /></button></div>
      {!!evidence.links?.length && <div className="github-source-links">{evidence.links.map((link) => <button key={`${link.label}-${link.url}`} className="open-source" onClick={() => window.open(link.url, '_blank', 'noopener,noreferrer')}>打开 {evidence.linkPrefix ?? 'GitHub'} · {link.label}<ExternalLink size={15} /></button>)}</div>}
    </aside>
  </div>
}

function SettingsView({ frequency, onFrequency, rssSources, wechat, wechatLoading, wechatError, officialStatus, officialAccounts, officialError, onOfficialSelect, onRssUpdate, onRssRun, githubStatus, githubStatusLoading, githubStatusError, onGithubConnect, onGithubDisconnect, loadGithubDetails, collectionsStatus, collectionItems, collectionsLoading, collectionsError, busySource, onToggleSource }: {
  frequency: WatchFrequency
  onFrequency: (value: WatchFrequency) => void
  rssSources: RssSourceDto[]
  wechat: WechatOverview | null
  wechatLoading: boolean
  wechatError: string | null
  officialStatus: OfficialAccountStatus | null
  officialAccounts: OfficialAccount[]
  officialError: string | null
  onOfficialSelect: (id: string, selected: boolean) => Promise<void>
  onRssUpdate: (id: string, changes: Partial<Pick<RssSourceDto, 'status' | 'frequency'>>) => Promise<unknown>
  onRssRun: (id: string) => Promise<unknown>
  githubStatus: GithubStatusValue | null
  githubStatusLoading: boolean
  githubStatusError: string | null
  onGithubConnect: () => void
  onGithubDisconnect: () => void
  loadGithubDetails: () => Promise<GithubStatusValue>
  collectionsStatus: CollectionStatus | null
  collectionItems: CollectionItem[]
  collectionsLoading: boolean
  collectionsError: string | null
  busySource: SourceConnectionId | null
  onToggleSource: (id: SourceConnectionId, enabled: boolean) => void
}) {
  const [managedSource, setManagedSource] = useState<SourceConnectionId | null>(null)
  const sources = mapSourceConnections({
    rssSources,
    github: githubStatus,
    githubError: githubStatusError,
    wechat,
    wechatError,
    official: officialStatus,
    officialError,
    chatgpt: { configured: false },
    collections: { configured: Boolean(collectionsStatus?.configured) && !collectionsError },
  })
  return <section className="settings-page"><span className="eyebrow">PREFERENCES</span><h1>设置</h1>
    <div className="settings-group"><h2>变化关注</h2><label><span><strong>默认检查频率</strong><small>新关注内容默认使用这个频率</small></span>
      <select aria-label="默认检查频率" value={frequency} onChange={(event) => onFrequency(event.target.value as WatchFrequency)}>
        <option value="adaptive">自适应</option><option value="immediate">尽快</option><option value="daily">每天</option><option value="weekly">每周</option><option value="manual">仅手动</option>
      </select></label></div>
    <SourceConnections sources={sources} busyId={busySource} onToggle={onToggleSource} onManage={setManagedSource} />
    <SourceManagementDrawer
      sourceId={managedSource}
      onClose={() => setManagedSource(null)}
      rssSources={rssSources}
      onRssUpdate={onRssUpdate}
      onRssRun={onRssRun}
      githubStatus={githubStatus}
      githubLoading={githubStatusLoading}
      githubError={githubStatusError}
      onGithubConnect={onGithubConnect}
      onGithubDisconnect={onGithubDisconnect}
      loadGithubDetails={loadGithubDetails}
      wechat={wechat}
      wechatLoading={wechatLoading}
      wechatError={wechatError}
      officialAccounts={officialAccounts}
      onOfficialSelect={onOfficialSelect}
      collectionItems={collectionItems}
      collectionsLoading={collectionsLoading}
      collectionsError={collectionsError}
    />
  </section>
}

export default function App() {
  const [showGoals, setShowGoals] = useState(() => {
    try { return localStorage.getItem('zhiliao-show-goals') === 'true' } catch { return false }
  })
  const [view, setView] = useState<View>('now')
  const [frequency, setFrequency] = useState<WatchFrequency>('adaptive')
  const [intakeOpen, setIntakeOpen] = useState(false)
  const [evidence, setEvidence] = useState<EvidenceViewModel | null>(null)
  const [notice, setNotice] = useState('')
  const boardItems = useBoardItems()
  const [recentTasks, setRecentTasks] = useState<RecentChatTask[]>([])
  const [goals, setGoals] = useState<Goal[]>([])
  const [selectedGoalId, setSelectedGoalId] = useState(() => { try { return localStorage.getItem('zhiliao-selected-goal') || '' } catch { return '' } })
  const [knownItems, setKnownItems] = useState<RssItemDto[]>(() => {
    try { const saved = JSON.parse(localStorage.getItem('zhiliao-known-items') || '[]'); return Array.isArray(saved) ? saved : [] }
    catch { return [] }
  })
  const { sources: rssSources, items: rssItems, error: rssError, load: loadRss, updateSource, runSource } = useRss()
  const { topics, chatSuggestions, selected, load: loadKnowledge, select: selectKnowledge, confirm: confirmKnowledge, linkTopics } = useKnowledge()
  const { overview: wechat, loading: wechatLoading, error: wechatError } = useWechatOverview()
  const { insights: githubInsights, error: githubError } = useGithubOverview()
  const official = useOfficialAccounts()
  const collections = useCollections()
  const [githubStatus, setGithubStatus] = useState<GithubStatusValue | null>(null)
  const [githubStatusLoading, setGithubStatusLoading] = useState(true)
  const [githubStatusError, setGithubStatusError] = useState<string | null>(null)
  const [busySource, setBusySource] = useState<SourceConnectionId | null>(null)

  useEffect(() => {
    void loadRss(); void loadKnowledge(); void goalsApi.list().then(setGoals).catch(() => {})
    const refreshTasks = () => { void chatgptTasksApi.list().then(setRecentTasks).catch(() => {}) }
    refreshTasks()
    window.addEventListener('focus', refreshTasks)
    return () => { window.removeEventListener('focus', refreshTasks) }
  }, [loadRss, loadKnowledge])
  useEffect(() => {
    const openQuick = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); document.querySelector<HTMLDialogElement>('.reading-drawer[open]')?.close(); setIntakeOpen(true) }
    }
    window.addEventListener('keydown', openQuick)
    return () => window.removeEventListener('keydown', openQuick)
  }, [])

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const next = await githubApi.status()
        if (active) { setGithubStatus(next); setGithubStatusError(null) }
      } catch {
        if (active) setGithubStatusError('GitHub 连接状态不可用')
      } finally {
        if (active) setGithubStatusLoading(false)
      }
    }
    void load()
    const timer = window.setInterval(() => { void load() }, 15_000)
    const onFocus = () => { void load() }
    window.addEventListener('focus', onFocus)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  const flash = (text: string) => { setNotice(text); window.setTimeout(() => setNotice(''), 2200) }
  const toggleSource = async (id: SourceConnectionId, enabled: boolean) => {
    if (id !== 'rss') return
    setBusySource(id)
    try {
      await Promise.all(rssSources.map((source) => updateSource(source.id, {
        status: enabled ? 'active' : 'paused',
      })))
    } catch {
      await loadRss()
      flash('暂时无法更新 RSS')
    } finally {
      setBusySource(null)
    }
  }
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
    related: selected?.sources.filter((item) => item.snapshotId !== source.snapshotId).map((item) => ({ snapshotId: item.snapshotId, title: item.title })),
  })
  const openWechatInsight = async (insight: WechatInsight) => {
    try {
      const detail = await wechatApi.insight(insight.id)
      const excerpt = detail.sources.map((source) =>
        `${new Date(source.sentAt).toLocaleString('zh-CN')} · ${source.senderId || '群成员'}\n${source.text}`
      ).join('\n\n')
      setEvidence({
        title: detail.title, kind: 'text', preview: detail.detail, excerpt,
        locator: `微信 · ${detail.group} · ${detail.sources.length} 条消息`, url: null,
      })
    } catch { flash('来源暂时无法读取') }
  }
  const openGithubInsight = async (insight: GithubInsight) => {
    try {
      const detail = await githubApi.insight(insight.id)
      const excerpt = detail.sources.map((source) =>
        `${new Date(source.occurredAt).toLocaleString('zh-CN')} · ${source.actor} · ${source.eventType}/${source.action}\n${source.body}`
      ).join('\n\n')
      setEvidence({
        title: detail.title, kind: 'url', preview: detail.detail, excerpt,
        locator: `GitHub · ${detail.repository}${detail.number === null ? '' : ` #${detail.number}`} · ${detail.sources.length} 个事件`,
        url: null,
        links: detail.sources.map((source, index) => ({
          label: `${index + 1}. ${source.eventType}/${source.action}`,
          url: source.sourceUrl,
        })),
      })
    } catch { flash('来源暂时无法读取') }
  }
  const openOfficialInsight = async (insight: OfficialInsight) => {
    try {
      const detail = await officialAccountApi.insight(insight.id)
      setEvidence({
        title: detail.title, kind: 'url', preview: detail.detail,
        excerpt: detail.sources.map((source) => `${new Date(source.published_at || source.received_at).toLocaleString('zh-CN')} · ${source.account_name}\n${source.title}`).join('\n\n'),
        locator: `微信公众号 · ${detail.sources.length} 篇文章`, url: null, linkPrefix: '公众号',
        links: detail.sources.map((source, index) => ({ label: `${index + 1}. ${source.title}`, url: source.source_url })),
      })
    } catch { flash('来源暂时无法读取') }
  }
  const connectGithub = async () => {
    try {
      const { authorizeUrl } = await githubApi.connect()
      window.open(authorizeUrl, '_blank', 'noopener,noreferrer')
    } catch { flash('暂时无法连接 GitHub') }
  }
  const disconnectGithub = async () => {
    try {
      await githubApi.disconnect()
      setGithubStatus((current) => ({
        status: 'reconnect_required',
        repositoryCount: 0,
        managementUrl: current?.managementUrl ?? null,
      }))
      flash('已断开 GitHub 连接')
    } catch { flash('暂时无法断开 GitHub') }
  }
  const saveKnowledge = async (item: RssItemDto) => {
    if (!item.snapshotId) return
    try { await confirmKnowledge(item.snapshotId); flash('已保存到知识库') }
    catch (reason) { flash(reason instanceof Error ? reason.message : '暂时无法保存') }
  }
  const updateRecentTask = async (id: string, action: 'confirm' | 'ignore') => {
    try {
      await chatgptTasksApi.update(id, action)
      setRecentTasks((current) => current.flatMap((task) => task.id !== id ? [task] : action === 'confirm' ? [{ ...task, status: 'accepted' as const }] : []))
      flash(action === 'confirm' ? '已加入近期任务' : '已忽略')
    } catch { flash('暂时无法更新任务') }
  }
  const acknowledge = (item: RssItemDto) => setKnownItems((current) => {
    const next = [item, ...current.filter((known) => known.id !== item.id)]
    try { localStorage.setItem('zhiliao-known-items', JSON.stringify(next)) } catch { /* Storage may be unavailable. */ }
    return next
  })
  const visibleRssItems = rssItems.filter((item) => !knownItems.some((known) => known.id === item.id))
  const realItemCount = boardItems.length + visibleRssItems.length + recentTasks.length + (wechat?.insights.length ?? 0) + githubInsights.length + official.insights.length
  const sourceError = rssError || wechatError || githubError || official.error
  const showSamples = realItemCount === 0 && !sourceError && !knownItems.length
  const currentGoal = goals.find((goal) => goal.id === selectedGoalId && goal.status === 'active') ?? goals.find((goal) => goal.status === 'active') ?? null
  const selectGoal = (id: string) => { setSelectedGoalId(id); try { localStorage.setItem('zhiliao-selected-goal', id) } catch { /* Storage may be unavailable. */ } }
  const createGoal = async (title: string) => {
    try { const goal = await goalsApi.create(title); setGoals((current) => [goal, ...current]); selectGoal(goal.id); flash('目标已保存') }
    catch (reason) { flash(reason instanceof Error ? reason.message : '暂时无法保存目标'); throw reason }
  }

  const groups = wechat?.insights ?? []
  const hasAction = groups.some(i => i.kind === 'action') || githubInsights.some(i => i.kind === 'action')
  const hasLater = boardItems.length || visibleRssItems.length || official.insights.length || recentTasks.length ||
    groups.some(i => i.kind !== 'action') || githubInsights.some(i => i.kind !== 'action')
  const insights = (action: boolean) => <>
    <WechatMessages insights={groups.filter(i => (i.kind === 'action') === action)} onSource={openWechatInsight} />
    <GithubInsights insights={githubInsights.filter(i => (i.kind === 'action') === action)} onSource={openGithubInsight} />
  </>
  return <div className={view === 'now' ? 'app-shell reading' : 'app-shell'}><div className="nav-zone"><header className="topbar">
    <button className="brand brand-button" onClick={() => setView('now')}>知了<span>。</span></button>
    <nav className="main-nav" aria-label="主导航"><button className={view === 'now' ? 'active' : ''} onClick={() => setView('now')}>看板</button><button className={view === 'knowledge' ? 'active' : ''} onClick={() => { setView('knowledge'); void selectKnowledge(null); void loadKnowledge() }}>知识库</button></nav>
    <div className="topbar__actions"><button className="quiet-button settings-button" aria-label="设置" onClick={() => setView('settings')}><Settings size={17} /></button><button className="import-button" aria-label="导入新信息" onClick={() => setIntakeOpen(true)}><Inbox size={17} /><span>导入新信息</span></button></div>
  </header></div><main id="top">
    {view === 'now' && <>
      {showGoals && <><GoalBar goals={goals} current={currentGoal} onSelect={selectGoal} onCreate={createGoal} /><GoalChain goal={currentGoal} /></>}
      <div role={showSamples ? 'region' : undefined} aria-label={showSamples ? '示例内容' : undefined}>
      {showSamples && <p className="reading-empty">示例内容 · 收到真实信息后自动隐藏</p>}
      <Reading urgent={showSamples ? <HomepageSamples urgent /> : hasAction && insights(true)}
        later={showSamples ? <HomepageSamples urgent={false} /> : !!hasLater && <>
        <BoardItems items={boardItems} />
        <RecentTasks tasks={recentTasks} onUpdate={(id, action) => { void updateRecentTask(id, action) }}
          onSource={task => setEvidence({ title: task.conversationTitle, kind: 'text', preview: task.title, excerpt: task.excerpt, locator: task.locator, url: task.sourceUrl })} />
        {insights(false)}
        <OfficialAccountInsights insights={official.insights} onSource={openOfficialInsight} />
        <RssItems items={visibleRssItems} onEvidence={openRssEvidence} onSaveKnowledge={saveKnowledge} onAcknowledge={acknowledge} />
      </>} browse={close => knownItems.length
        ? <RssItems items={knownItems} onEvidence={item => { close(); void openRssEvidence(item) }} onSaveKnowledge={saveKnowledge} />
        : <p>在 RSS 更新上点击「知道了」，可在这里回看。</p>} />
      </div>
      {!realItemCount && !sourceError && !!knownItems.length && <p className="reading-empty">暂无新消息</p>}
      {!realItemCount && sourceError && <div className="empty-briefing empty-briefing--warning"><strong>{sourceError}</strong><span>请检查信源连接。</span></div>}
    </>}
    {view === 'knowledge' && <KnowledgeView topics={topics} chatSuggestions={chatSuggestions} selected={selected} onSelect={(id) => { void selectKnowledge(id) }} onEvidence={openKnowledgeEvidence} onLink={(id, relatedId) => { void linkTopics(id, relatedId).catch((reason) => flash(reason instanceof Error ? reason.message : '暂时无法关联')) }} onConfirmChat={(snapshotId) => { void confirmKnowledge(snapshotId).then(() => flash('已保存到知识库')).catch((reason) => flash(reason instanceof Error ? reason.message : '暂时无法保存')) }} />}
    {view === 'settings' && <label className="reading-toggle"><input type="checkbox" checked={showGoals} onChange={event => {
      const enabled = event.target.checked
      setShowGoals(enabled)
      try { localStorage.setItem('zhiliao-show-goals', String(enabled)) } catch { flash('本次设置仅在当前窗口生效') }
    }} />显示目标与任务链</label>}
    {view === 'settings' && <SettingsView frequency={frequency} onFrequency={setFrequency} rssSources={rssSources} wechat={wechat} wechatLoading={wechatLoading} wechatError={wechatError} onRssUpdate={updateSource} onRssRun={runSource}
      officialStatus={official.status} officialAccounts={official.accounts} officialError={official.error} onOfficialSelect={official.setSelected}
      githubStatus={githubStatus}
      githubStatusLoading={githubStatusLoading}
      githubStatusError={githubStatusError}
      onGithubConnect={() => { void connectGithub() }}
      onGithubDisconnect={() => { void disconnectGithub() }}
      loadGithubDetails={() => githubApi.status(true)}
      collectionsStatus={collections.status}
      collectionItems={collections.items}
      collectionsLoading={collections.loading}
      collectionsError={collections.error}
      busySource={busySource}
      onToggleSource={(id, enabled) => { void toggleSource(id, enabled) }}
    />}
  </main>
  <button className="reading-pet" title="快速接入 (Ctrl + K)" aria-label="快速接入" onClick={() => setIntakeOpen(true)}><img src={companion} alt="" /><Plus size={18} /></button>
  {intakeOpen && <IntakeDrawer onClose={() => { setIntakeOpen(false); void loadRss() }} onSubmit={intakeApi.submit} onUpload={intakeApi.upload} />}
  {evidence && <EvidenceDrawer evidence={evidence} onClose={() => setEvidence(null)} onRelated={(snapshotId) => { const source = selected?.sources.find((item) => item.snapshotId === snapshotId); if (source) openKnowledgeEvidence(source) }} />}
  <div className={`toast ${notice ? 'toast--visible' : ''}`} role="status">{notice}</div>
  </div>
}
