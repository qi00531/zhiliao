import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import App from './App'

const topic = { id: 'topic-1', title: '信息变化检测', summary: '稳定正文与内容哈希用于识别真正变化。', primaryCategory: '信息管理', sourceCount: 1 }

function server(items: unknown[] = [], initialTopics: unknown[] = [], chatTasks: unknown[] = [], wechatInsights: unknown[] = [], wechatRun: unknown = null, wechatSources: unknown[] = [], githubInsights: unknown[] = [], githubDetail: unknown = null, rssSources: Array<Record<string, unknown> & { id: string }> = [], failingRssIds: string[] = []) {
  let topics = [...initialTopics]
  let sources = [...rssSources]
  const patchBodies: Array<[string, Record<string, unknown>]> = []
  const request = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url === '/api/rss/sources' && (!init?.method || init.method === 'GET')) return Response.json({ sources })
    if (url.startsWith('/api/rss/sources/') && init?.method === 'PATCH') {
      const id = decodeURIComponent(url.split('/').pop() ?? '')
      const changes = JSON.parse(String(init.body)) as Record<string, unknown>
      patchBodies.push([id, changes])
      if (failingRssIds.includes(id)) {
        return Response.json({ error: { code: 'RSS_UPDATE_FAILED' } }, { status: 500 })
      }
      sources = sources.map((source) => source.id === id ? { ...source, ...changes } : source)
      return Response.json(sources.find((source) => source.id === id))
    }
    if (url === '/api/rss/items') return Response.json({ items })
    if (url === '/api/wechat/official-accounts/status') return Response.json({ status: 'connected', selectedCount: 1, lastSuccessAt: null, frequency: 'immediate' })
    if (url === '/api/wechat/official-accounts') return Response.json({ accounts: [] })
    if (url === '/api/wechat/official-accounts/insights') return Response.json({ insights: [] })
    if (url.startsWith('/api/wechat/official-accounts/articles')) return Response.json({ articles: [], nextCursor: null })
    if (url === '/api/goals' && (!init?.method || init.method === 'GET')) return Response.json({ goals: [] })
    if (url === '/api/goals' && init?.method === 'POST') return Response.json({ id: 'goal-1', title: JSON.parse(String(init.body)).title, status: 'active' }, { status: 201 })
    if (url === '/api/knowledge/topics' && (!init?.method || init.method === 'GET')) return Response.json({ topics })
    if (url === '/api/knowledge/chat-suggestions') return Response.json({ suggestions: [] })
    if (url === '/api/chatgpt/tasks') return Response.json({ tasks: chatTasks })
    if (url === '/api/collections/status') return Response.json({ configured: true, sourceCount: 2, itemCount: 1 })
    if (url === '/api/collections/items?limit=100') return Response.json({ items: [{
      id: 'collection-1', platform: 'xiaohongshu', title: '恢复的收藏内容', creatorName: '作者',
      sourceUrl: 'https://www.xiaohongshu.com/explore/1', kinds: ['favorites'],
    }] })
    if (url === '/api/wechat/overview') return Response.json({ status: 'awaiting_real_sync_verification', lastRun: wechatRun, analysis: null, insights: wechatInsights })
    if (url === '/api/wechat/insights/i1') return Response.json({ id: 'i1', kind: 'action', title: '提交材料', detail: '整理后的要点', group: '测试授权群', sources: wechatSources })
    if (url === '/api/github/overview') return Response.json({ insights: githubInsights })
    if (url === '/api/github/status' || url.startsWith('/api/github/status?')) {
      return Response.json({ status: 'connected', repositoryCount: 1, managementUrl: 'https://github.com/settings/installations' })
    }
    if (url === '/api/github/insights/g1') {
      return githubDetail
        ? Response.json(githubDetail)
        : Response.json({ error: { code: 'INSIGHT_NOT_FOUND' } }, { status: 404 })
    }
    if (url === '/api/github/connect') return Response.json({ authorizeUrl: 'https://github.com/apps/zhiliao-github-relay-dev/installations/new?state=x' })
    if (url === '/api/github/disconnect') return Response.json({ disconnected: true })
    if (url === '/api/knowledge/topics/topic-1') return Response.json({ ...topic, sources: [] })
    if (url === '/api/knowledge/confirm') { topics = [topic]; return Response.json({ ...topic, sources: [] }, { status: 201 }) }
    return Response.json({ error: { code: 'NOT_FOUND', message: '不存在' } }, { status: 404 })
  })
  vi.stubGlobal('fetch', request)
  return Object.assign(request, { patchBodies })
}

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear() })

describe('知了真实数据界面', () => {
  it('shows labelled samples when all real streams are empty', async () => {
    server()
    render(<App />)
    expect(await screen.findByRole('region', { name: '示例内容' })).toBeVisible()
  })

  it('hides samples when a real task exists', async () => {
    server([], [], [{
      id: 'task-1', title: '真实任务', status: 'suggested', conversationTitle: '真实对话',
      sourceUrl: null, locator: 'ChatGPT · 真实对话', excerpt: '真实任务原文',
      createdAt: '2026-12-09T09:00:00.000Z',
    }])
    render(<App />)

    expect(await screen.findByText('真实任务')).toBeVisible()
    expect(screen.queryByRole('region', { name: '示例内容' })).not.toBeInTheDocument()
  })

  it('shows a source error instead of samples when loading fails', async () => {
    const fallback = server()
    vi.stubGlobal('fetch', vi.fn((input: string | URL | Request, init?: RequestInit) =>
      String(input) === '/api/github/overview'
        ? Promise.reject(new Error('offline'))
        : fallback(input, init)))
    render(<App />)

    expect(await screen.findByText('GitHub 服务未连接')).toBeVisible()
    expect(screen.queryByRole('region', { name: '示例内容' })).not.toBeInTheDocument()
  })

  it('opens the same intake drawer from both global entries', async () => {
    server()
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '导入新信息' }))
    expect(screen.getByRole('dialog', { name: '接入信息' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: '关闭' }))
    await user.click(screen.getByRole('button', { name: '快速接入' }))
    expect(screen.getByRole('dialog', { name: '接入信息' })).toBeVisible()
  })

  it('lets the user create a goal from the homepage', async () => {
    const request = server()
    const user = userEvent.setup()
    render(<App />)
    expect(screen.queryByRole('button', { name: '设置目标' })).toBeNull()
    await user.click(screen.getByRole('button', { name: '设置' }))
    await user.click(screen.getByRole('checkbox', { name: '显示目标与任务链' }))
    await user.click(screen.getByRole('button', { name: '看板' }))
    await user.click(screen.getByRole('button', { name: '设置目标' }))
    await user.type(screen.getByRole('textbox', { name: '目标内容' }), '准备春招')
    await user.click(screen.getByRole('button', { name: '保存' }))
    expect(await screen.findByText('准备春招')).toBeVisible()
    expect(request).toHaveBeenCalledWith('/api/goals', expect.objectContaining({ method: 'POST' }))
  })

  it('loads persisted knowledge from the server', async () => {
    server([], [topic])
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '知识库' }))
    expect(await screen.findByText('信息变化检测')).toBeVisible()
    await user.click(screen.getByText('信息变化检测'))
    expect(await screen.findByText('稳定正文与内容哈希用于识别真正变化。')).toBeVisible()
  })

  it('confirms analyzed RSS content before it appears in knowledge', async () => {
    const item = {
      id: 'item-1', sourceId: 'source-1', snapshotId: 'snapshot-1', sourceTitle: 'Example', title: '真实更新',
      url: 'https://example.com/1', summaryText: '原始摘要', publishedAt: '2026-10-26T00:00:00Z',
      firstSeenAt: '2026-10-26T00:00:00Z', initialImport: false,
      analysis: { status: 'completed', summary: '稳定正文与内容哈希用于识别真正变化。', reusable: true, topicSuggestion: '信息变化检测' },
    }
    const request = server([item])
    const user = userEvent.setup()
    render(<App />)
    const card = await screen.findByTestId('rss-item')
    await user.click(within(card).getByRole('button', { name: '查看详情' }))
    await user.click(within(card).getByRole('button', { name: '保存相关知识' }))
    expect(request).toHaveBeenCalledWith('/api/knowledge/confirm', expect.objectContaining({ method: 'POST' }))
    expect(screen.getByRole('status')).toHaveTextContent('已保存到知识库')
    await user.click(screen.getByRole('button', { name: '知识库' }))
    expect(await screen.findByText('信息变化检测')).toBeVisible()
  })

  it('moves acknowledged information into 随览', async () => {
    server([{ id: 'item-known', sourceId: 'source-1', sourceTitle: 'Example', title: '已读更新', url: 'https://example.com/known', summaryText: '具体内容', publishedAt: null, firstSeenAt: '2026-10-29T00:00:00Z', initialImport: false }])
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: '知道了' }))
    await user.click(screen.getByRole('button', { name: '随览' }))
    expect(within(screen.getByRole('dialog', { name: '随览' })).getByText('已读更新')).toBeVisible()
    expect(screen.queryByRole('button', { name: '知道了' })).not.toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('zhiliao-known-items') || '[]')).toHaveLength(1)
  })

  it('shows a recent ChatGPT task with a source without exposing a long summary', async () => {
    server([], [], [{ id: 'task-1', title: '整理简历', status: 'suggested', conversationTitle: '春招准备',
      sourceUrl: 'https://chatgpt.com/c/example', locator: '消息 2–3', excerpt: '请整理简历', createdAt: '2026-10-29T00:00:00Z' }])
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByText('整理简历')).toBeVisible()
    expect(screen.queryByText('暂时没有新信息')).not.toBeInTheDocument()
    await user.click(within(screen.getByTestId('chatgpt-task')).getByRole('button', { name: '查看来源' }))
    expect(screen.getByRole('dialog', { name: '来源' })).toHaveTextContent('请整理简历')
  })

  it('shows authorized WeChat insights with the same source drawer and honest status', async () => {
    const sources = [
      { snapshotId: 's1', senderId: 'u1', sentAt: '2026-11-20T00:00:00Z', text: '先说明背景', locator: 'wechat://test/1' },
      { snapshotId: 's2', senderId: 'u2', sentAt: '2026-11-20T00:01:00Z', text: '最终版发到群文件', locator: 'wechat://test/2' },
    ]
    const request = server([], [], [], [{ id: 'i1', kind: 'action', title: '提交材料', detail: '整理后的要点', group: '测试授权群', createdAt: '2026-11-20T00:00:00Z', sourceCount: 2 }], { status: 'idle', source_mode: 'encrypted_wal', finished_at: '2026-11-24T00:00:00Z', error: null }, sources)
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByText('提交材料')).toBeVisible()
    expect(screen.queryByText('先说明背景')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '查看来源 · 2 条' }))
    const drawer = screen.getByRole('dialog', { name: '来源' })
    expect(drawer).toHaveTextContent('提交材料')
    expect(drawer).toHaveTextContent('整理后的要点')
    const text = drawer.textContent ?? ''
    expect(text.indexOf('先说明背景')).toBeGreaterThan(-1)
    expect(text.indexOf('先说明背景')).toBeLessThan(text.indexOf('最终版发到群文件'))
    expect(request).toHaveBeenCalledWith('/api/wechat/insights/i1')
    await user.click(screen.getByRole('button', { name: '关闭' }))
    await user.click(screen.getByRole('button', { name: '设置' }))
    const wechatRow = screen.getByTestId('source-connection-wechat-groups')
    expect(within(wechatRow).getByText('运行中')).toBeVisible()
    await user.click(within(wechatRow).getByRole('button', { name: '管理 微信群聊' }))
    expect(await screen.findByText('微信本地同步已连接')).toBeVisible()
  })

  it('labels an imported plaintext snapshot without claiming live WeChat monitoring', async () => {
    server([], [], [], [], { status: 'baselined', source_mode: 'plain_snapshot', finished_at: '2026-11-23T00:00:00Z', error: null })
    const user = userEvent.setup()
    render(<App />)
    await user.click(screen.getByRole('button', { name: '设置' }))
    await user.click(within(screen.getByTestId('source-connection-wechat-groups')).getByRole('button', { name: '管理 微信群聊' }))
    expect(await screen.findByText('微信明文快照已接入')).toBeVisible()
    expect(screen.getByText('新消息依赖外部更新快照')).toBeVisible()
  })

  it('shows an explicit error when the WeChat backend is unavailable', async () => {
    const fallback = server()
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) === '/api/wechat/overview') throw new Error('offline')
      return fallback(input, init)
    }))
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: '设置' }))

    const wechatRow = screen.getByTestId('source-connection-wechat-groups')
    expect(await within(wechatRow).findByText('需要处理')).toBeVisible()
    await user.click(within(wechatRow).getByRole('button', { name: '管理 微信群聊' }))
    expect(await screen.findByText('微信同步服务未连接')).toBeVisible()
    expect(screen.getByText('请同时启动知了前端与后端服务')).toBeVisible()
  })

  it('shows a newly synced WeChat insight on the next refresh without duplicates', async () => {
    vi.useFakeTimers()
    const fallback = server()
    const insight = { id: 'i-auto', kind: 'notice', title: '自动出现的微信洞察', detail: '整理后的内容', group: '测试授权群', createdAt: '2026-11-24T00:00:00Z', sourceCount: 1 }
    let overviewCalls = 0
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) === '/api/wechat/overview') {
        overviewCalls += 1
        return Response.json({ status: 'connected', lastRun: { status: 'idle', source_mode: 'encrypted_wal', finished_at: '2026-11-24T00:00:00Z', error: null }, analysis: null, insights: overviewCalls === 1 ? [] : [insight] })
      }
      return fallback(input, init)
    }))
    render(<App />)
    await act(async () => { await Promise.resolve() })
    expect(screen.queryByText('自动出现的微信洞察')).not.toBeInTheDocument()

    await act(async () => { await vi.advanceTimersByTimeAsync(7000) })
    expect(screen.getAllByText('自动出现的微信洞察')).toHaveLength(1)

    await act(async () => { await vi.advanceTimersByTimeAsync(7000) })
    expect(screen.getAllByText('自动出现的微信洞察')).toHaveLength(1)
    vi.useRealTimers()
  })

  it('shows GitHub insights, ordered sources, and simplified connection settings', async () => {
    const insight = {
      id: 'g1', kind: 'action', title: '处理构建失败', detail: 'Issue 已指派给你',
      repository: 'octocat/test-repo', objectType: 'issue', objectId: '1001', number: 7,
      objectTitle: 'Fix the build', state: 'unread', sourceCount: 2, createdAt: '2026-11-25T10:00:00.000Z',
    }
    const sources = [
      {
        eventId: 'e1', eventType: 'issues', action: 'opened', actor: 'alice',
        occurredAt: '2026-11-25T09:00:00.000Z', body: '原始问题',
        sourceUrl: 'https://github.com/octocat/test-repo/issues/7', title: 'Fix the build',
        number: 7, objectType: 'issue',
      },
      {
        eventId: 'e2', eventType: 'issues', action: 'assigned', actor: 'alice',
        occurredAt: '2026-11-25T09:59:00.000Z', body: '构建失败，已指派给你',
        sourceUrl: 'https://github.com/octocat/test-repo/issues/7', title: 'Fix the build',
        number: 7, objectType: 'issue',
      },
    ]
    const request = server([], [], [], [], null, [], [insight], { ...insight, sources })
    const user = userEvent.setup()
    render(<App />)

    expect(await screen.findByText('处理构建失败')).toBeVisible()
    const card = screen.getByTestId('github-insight')
    expect(within(card).getByText('octocat/test-repo · #7')).toBeVisible()
    expect(within(card).getByText('Fix the build')).toBeVisible()

    await user.click(within(card).getByRole('button', { name: '查看来源 · 2 条' }))
    const drawer = screen.getByRole('dialog', { name: '来源' })
    const text = drawer.textContent ?? ''
    expect(text.indexOf('原始问题')).toBeGreaterThan(-1)
    expect(text.indexOf('原始问题')).toBeLessThan(text.indexOf('构建失败，已指派给你'))
    expect(within(drawer).getAllByRole('button', { name: /打开 GitHub/ })).toHaveLength(2)
    expect(request.mock.calls.some(([input]) => String(input) === '/api/github/insights/g1')).toBe(true)

    await user.click(screen.getByRole('button', { name: '关闭' }))
    await user.click(screen.getByRole('button', { name: '设置' }))
    const githubRow = screen.getByTestId('source-connection-github')
    expect(within(githubRow).getByText('运行中')).toBeVisible()
    await user.click(within(githubRow).getByRole('button', { name: '管理 GitHub' }))
    expect(await screen.findByText('GitHub 已连接')).toBeVisible()
    expect(screen.getByText('已授权仓库 1')).toBeVisible()
    expect(screen.getByRole('link', { name: '管理授权仓库' })).toBeVisible()
    expect(screen.getByRole('button', { name: '断开连接' })).toBeVisible()
    expect(screen.queryByText('最近 Webhook')).not.toBeInTheDocument()
  })

  it('shows six source connections with only concise states and actions', async () => {
    server()
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: '设置' }))
    expect(screen.getAllByTestId('source-connection')).toHaveLength(6)
    for (const name of ['RSS', 'GitHub', '微信群聊', '微信公众号', 'ChatGPT', '收藏与喜欢']) {
      expect(screen.getByText(name)).toBeVisible()
    }

    const list = screen.getByRole('region', { name: '信源连接' })
    expect(within(list).queryByText(/最近更新|最近运行|已授权仓库|个公众号|尽快|WAL|游标/)).not.toBeInTheDocument()
    expect(screen.getAllByText('实验性')).toHaveLength(1)
    expect(within(screen.getByTestId('source-connection-collections')).getByText('实验性')).toBeVisible()
    expect(within(screen.getByTestId('source-connection-collections')).getByText('运行中')).toBeVisible()
    expect(screen.getAllByRole('switch')).toHaveLength(6)
    expect(screen.getAllByRole('switch').every((control) => control.hasAttribute('disabled'))).toBe(true)
    await user.click(within(screen.getByTestId('source-connection-collections')).getByRole('button', { name: '管理 收藏与喜欢' }))
    expect(await screen.findByText('恢复的收藏内容')).toBeVisible()
  })

  it('pauses every RSS feed through the real bulk switch', async () => {
    const feeds = [
      { id: 'feed-a', title: 'Feed A', url: 'https://a.test/feed', status: 'active', frequency: 'adaptive' },
      { id: 'feed-b', title: 'Feed B', url: 'https://b.test/feed', status: 'active', frequency: 'adaptive' },
    ]
    const request = server([], [], [], [], null, [], [], null, feeds)
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: '设置' }))
    const toggle = await screen.findByRole('switch', { name: '暂停 RSS' })
    expect(screen.getAllByRole('switch')).toHaveLength(6)
    expect(screen.getAllByRole('switch').filter((control) => !control.hasAttribute('disabled'))).toEqual([toggle])
    await user.click(toggle)

    expect(request.patchBodies).toEqual([
      ['feed-a', { status: 'paused' }],
      ['feed-b', { status: 'paused' }],
    ])
    await waitFor(() => expect(screen.getByTestId('source-connection-rss')).toHaveTextContent('已暂停'))
  })

  it('reloads server truth and reports a failure when an RSS pause rejects', async () => {
    const feeds = [
      { id: 'feed-a', title: 'Feed A', url: 'https://a.test/feed', status: 'active', frequency: 'adaptive' },
      { id: 'feed-b', title: 'Feed B', url: 'https://b.test/feed', status: 'active', frequency: 'adaptive' },
    ]
    const fallback = server([], [], [], [], null, [], [], null, feeds, ['feed-b'])
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: '设置' }))
    await user.click(await screen.findByRole('switch', { name: '暂停 RSS' }))

    expect(fallback.patchBodies).toEqual([
      ['feed-a', { status: 'paused' }],
      ['feed-b', { status: 'paused' }],
    ])
    expect(await screen.findByText('暂时无法更新 RSS')).toBeVisible()
    const reloads = fallback.mock.calls.filter(([input, init]) =>
      String(input) === '/api/rss/sources' && (!init?.method || init.method === 'GET'))
    expect(reloads.length).toBeGreaterThanOrEqual(2)
    await waitFor(() => expect(screen.getByTestId('source-connection-rss')).toHaveTextContent('运行中'))
  })

  it('opens and closes a source manager without leaving the overview', async () => {
    server()
    const user = userEvent.setup()
    render(<App />)

    await user.click(screen.getByRole('button', { name: '设置' }))
    await user.click(within(screen.getByTestId('source-connection-github')).getByRole('button', { name: '管理 GitHub' }))
    expect(screen.getByRole('dialog', { name: '管理 GitHub' })).toBeVisible()

    await user.click(screen.getByRole('button', { name: '关闭' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getAllByTestId('source-connection')).toHaveLength(6)
  })
})

// jsdom does not implement the modal dialog methods.
HTMLDialogElement.prototype.showModal ??= function () { this.open = true }
HTMLDialogElement.prototype.close ??= function () { this.open = false }
