import { X } from 'lucide-react'
import type { GithubStatus as GithubStatusValue } from '../github/api'
import { GithubStatus } from '../github/GithubStatus'
import type { RssSourceDto } from '../rss/types'
import { RssSourcesSettings } from '../rss/RssSourcesSettings'
import type { WechatOverview } from '../wechat/api'
import { WechatSyncStatus } from '../wechat/WechatSyncStatus'
import type { OfficialAccount } from '../wechat-official/types'
import { OfficialAccountSettings } from '../wechat-official/OfficialAccountSettings'
import type { SourceConnectionId } from './types'
import type { CollectionItem } from '../collections/api'
import { CollectionSources } from '../collections/CollectionSources'

const names: Record<SourceConnectionId, string> = {
  rss: 'RSS',
  github: 'GitHub',
  'wechat-groups': '微信群聊',
  'wechat-official': '微信公众号',
  chatgpt: 'ChatGPT',
  collections: '收藏与喜欢',
}

export function SourceManagementDrawer({
  sourceId, onClose, rssSources, onRssUpdate, onRssRun,
  githubStatus, githubLoading, githubError, onGithubConnect, onGithubDisconnect, loadGithubDetails,
  wechat, wechatLoading, wechatError, officialAccounts, onOfficialSelect,
  collectionItems, collectionsLoading, collectionsError,
}: {
  sourceId: SourceConnectionId | null
  onClose: () => void
  rssSources: RssSourceDto[]
  onRssUpdate: (id: string, changes: Partial<Pick<RssSourceDto, 'status' | 'frequency'>>) => Promise<unknown>
  onRssRun: (id: string) => Promise<unknown>
  githubStatus: GithubStatusValue | null
  githubLoading: boolean
  githubError: string | null
  onGithubConnect: () => void
  onGithubDisconnect: () => void
  loadGithubDetails: () => Promise<GithubStatusValue>
  wechat: WechatOverview | null
  wechatLoading: boolean
  wechatError: string | null
  officialAccounts: OfficialAccount[]
  onOfficialSelect: (id: string, selected: boolean) => Promise<void>
  collectionItems: CollectionItem[]
  collectionsLoading: boolean
  collectionsError: string | null
}) {
  if (!sourceId || sourceId === 'chatgpt') return null
  const name = names[sourceId]
  return <div className="drawer-layer">
    <button className="drawer-backdrop" aria-label={`关闭管理 ${name}`} onClick={onClose} />
    <aside className="drawer source-management-drawer" role="dialog" aria-modal="true" aria-label={`管理 ${name}`}>
      <div className="drawer__header">
        <div><span className="eyebrow">SOURCE</span><h2>{name}</h2></div>
        <button className="icon-button" aria-label="关闭" onClick={onClose}><X size={20} /></button>
      </div>
      {sourceId === 'rss' && <RssSourcesSettings showHeading={false} sources={rssSources} onUpdate={onRssUpdate} onRun={onRssRun} />}
      {sourceId === 'github' && <GithubStatus
        status={githubStatus}
        loading={githubLoading}
        error={githubError}
        onConnect={onGithubConnect}
        onDisconnect={onGithubDisconnect}
        loadDetails={loadGithubDetails}
      />}
      {sourceId === 'wechat-groups' && <WechatSyncStatus overview={wechat} loading={wechatLoading} error={wechatError} />}
      {sourceId === 'wechat-official' && <OfficialAccountSettings accounts={officialAccounts} onSelect={onOfficialSelect} />}
      {sourceId === 'collections' && <CollectionSources items={collectionItems} loading={collectionsLoading} error={collectionsError} />}
    </aside>
  </div>
}
