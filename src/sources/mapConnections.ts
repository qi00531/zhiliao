import type { GithubStatus } from '../github/api'
import type { RssSourceDto } from '../rss/types'
import type { WechatOverview } from '../wechat/api'
import type { OfficialAccountStatus } from '../wechat-official/types'
import type { SourceConnection, SourceConnectionStatus } from './types'

export interface SourceConnectionInput {
  rssSources: RssSourceDto[]
  github: GithubStatus | null
  githubError: string | null
  wechat: WechatOverview | null
  wechatError: string | null
  official: OfficialAccountStatus | null
  officialError: string | null
  chatgpt: { configured: boolean }
  collections: { configured: boolean }
}

export function mapSourceConnections(input: SourceConnectionInput): SourceConnection[] {
  const {
    rssSources, github, githubError, wechat, wechatError,
    official, officialError, chatgpt, collections,
  } = input

  const rssStatus: SourceConnectionStatus = rssSources.length === 0 ? 'disconnected'
    : rssSources.every((source) => source.status === 'paused') ? 'paused'
      : rssSources.some((source) => source.status === 'error') ? 'attention'
        : 'running'

  const githubStatus: SourceConnectionStatus = githubError ? 'attention'
    : !github ? 'connecting'
      : github.status === 'connected' ? 'running'
        : github.status === 'reconnect_required' ? 'attention' : 'disconnected'

  const wechatStatus: SourceConnectionStatus = wechatError ? 'attention'
    : !wechat ? 'connecting'
      : wechat.lastRun?.status === 'failed' ? 'attention'
        : wechat.lastRun ? 'running' : 'disconnected'

  const officialStatus: SourceConnectionStatus = officialError ? 'attention'
    : !official ? 'connecting'
      : official.status === 'needs_attention' ? 'attention'
        : official.status === 'connected' ? 'running' : 'disconnected'

  return [
    { id: 'rss', name: 'RSS', status: rssStatus, experimental: false, canToggle: rssSources.length > 0, canManage: true },
    { id: 'github', name: 'GitHub', status: githubStatus, experimental: false, canToggle: false, canManage: true },
    { id: 'wechat-groups', name: '微信群聊', status: wechatStatus, experimental: false, canToggle: false, canManage: true },
    { id: 'wechat-official', name: '微信公众号', status: officialStatus, experimental: false, canToggle: false, canManage: true },
    { id: 'chatgpt', name: 'ChatGPT', status: chatgpt.configured ? 'running' : 'disconnected', experimental: false, canToggle: false, canManage: false },
    { id: 'collections', name: '收藏与喜欢', status: collections.configured ? 'running' : 'disconnected', experimental: true, canToggle: false, canManage: false },
  ]
}
