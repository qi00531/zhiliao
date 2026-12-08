# Unified Source Connections Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the scattered settings sections with one compact source-connection list for RSS, GitHub, WeChat groups, WeChat official accounts, ChatGPT, and collections/likes.

**Architecture:** Add a pure mapping layer that converts existing platform state into one `SourceConnection` view model, then render it through a platform-agnostic row/list. Keep platform-specific configuration inside a single controlled management drawer. Only render a working switch when an existing API can truly stop collection; never persist fake pause state in browser storage.

**Tech Stack:** React, TypeScript, Vitest, Testing Library, existing REST clients and CSS.

---

## File structure

- Create `src/sources/types.ts`: shared connection IDs, statuses, view model and action types.
- Create `src/sources/mapConnections.ts`: pure status mappings for all six sources.
- Create `src/sources/mapConnections.test.ts`: mapping and ordering contracts.
- Create `src/sources/SourceConnectionRow.tsx`: one accessible compact row.
- Create `src/sources/SourceConnections.tsx`: ordered list and action dispatch.
- Create `src/sources/SourceConnections.test.tsx`: rendering and interaction contracts.
- Create `src/sources/SourceManagementDrawer.tsx`: controlled platform-specific management drawer.
- Create `src/sources/SourceManagementDrawer.test.tsx`: manager routing and historical-content boundary.
- Modify `src/wechat-official/OfficialAccountSettings.tsx`: extract the existing manager body from its old summary row.
- Modify `src/wechat-official/OfficialAccountSettings.test.tsx`: test the controlled manager instead of the removed summary row.
- Modify `src/App.tsx`: derive unified source state, implement real RSS bulk pause/resume, and replace scattered settings sections.
- Modify `src/App.test.tsx`: integration, failure rollback and absence of old verbose status copy.
- Modify `src/styles.css`: compact editorial list, switches, statuses and responsive drawer layout.

No server file is changed in this plan.

### Task 1: Define and verify the unified source state model

**Files:**
- Create: `src/sources/types.ts`
- Create: `src/sources/mapConnections.ts`
- Create: `src/sources/mapConnections.test.ts`

- [ ] **Step 1: Write failing mapping tests**

Create `src/sources/mapConnections.test.ts` with explicit fixtures for every platform:

```ts
import { describe, expect, it } from 'vitest'
import { mapSourceConnections } from './mapConnections'

const base = {
  rssSources: [],
  github: null,
  githubError: null,
  wechat: null,
  wechatError: null,
  official: null,
  officialError: null,
  chatgpt: { configured: false },
  collections: { configured: false },
}

describe('mapSourceConnections', () => {
  it('always returns the six sources in product order', () => {
    expect(mapSourceConnections(base).map((source) => source.id)).toEqual([
      'rss', 'github', 'wechat-groups', 'wechat-official', 'chatgpt', 'collections',
    ])
  })

  it('maps RSS to running, paused, attention or disconnected', () => {
    expect(mapSourceConnections(base)[0].status).toBe('disconnected')
    expect(mapSourceConnections({ ...base, rssSources: [
      { id: '1', title: 'A', url: 'https://a.test/feed', status: 'active', frequency: 'adaptive' },
    ] })[0]).toMatchObject({ status: 'running', canToggle: true })
    expect(mapSourceConnections({ ...base, rssSources: [
      { id: '1', title: 'A', url: 'https://a.test/feed', status: 'paused', frequency: 'adaptive' },
    ] })[0].status).toBe('paused')
    expect(mapSourceConnections({ ...base, rssSources: [
      { id: '1', title: 'A', url: 'https://a.test/feed', status: 'error', frequency: 'adaptive' },
    ] })[0].status).toBe('attention')
  })

  it('does not offer fake toggles where no pause API exists', () => {
    const values = mapSourceConnections({
      ...base,
      github: { status: 'connected', repositoryCount: 1, managementUrl: null },
      wechat: { status: 'connected', lastRun: null, analysis: null, insights: [] },
      official: { status: 'connected', selectedCount: 1, lastSuccessAt: null, frequency: 'immediate' },
      chatgpt: { configured: true }, collections: { configured: true },
    })
    expect(values.filter((value) => value.id !== 'rss').every((value) => !value.canToggle)).toBe(true)
  })

  it('marks only collections and likes as experimental', () => {
    expect(mapSourceConnections(base).filter((source) => source.experimental).map((source) => source.id))
      .toEqual(['collections'])
  })
})
```

- [ ] **Step 2: Run the test and verify RED**

Run:

```bash
npm test -- src/sources/mapConnections.test.ts
```

Expected: FAIL because `src/sources/mapConnections.ts` does not exist.

- [ ] **Step 3: Add the shared types**

Create `src/sources/types.ts`:

```ts
export type SourceConnectionId =
  | 'rss'
  | 'github'
  | 'wechat-groups'
  | 'wechat-official'
  | 'chatgpt'
  | 'collections'

export type SourceConnectionStatus =
  | 'running'
  | 'paused'
  | 'disconnected'
  | 'attention'
  | 'connecting'

export interface SourceConnection {
  id: SourceConnectionId
  name: string
  status: SourceConnectionStatus
  experimental: boolean
  canToggle: boolean
  canManage: boolean
}
```

- [ ] **Step 4: Implement pure status mapping**

Create `src/sources/mapConnections.ts`. Export `mapSourceConnections(input)` and use this exact priority:

```ts
const rssStatus = rssSources.length === 0 ? 'disconnected'
  : rssSources.every((source) => source.status === 'paused') ? 'paused'
    : rssSources.some((source) => source.status === 'error') ? 'attention'
      : 'running'

const githubStatus = githubError ? 'attention'
  : !github ? 'connecting'
    : github.status === 'connected' ? 'running'
      : github.status === 'reconnect_required' ? 'attention' : 'disconnected'

const wechatStatus = wechatError ? 'attention'
  : !wechat ? 'connecting'
    : wechat.lastRun?.status === 'failed' ? 'attention'
      : wechat.lastRun ? 'running' : 'disconnected'

const officialStatus = officialError ? 'attention'
  : !official ? 'connecting'
    : official.status === 'needs_attention' ? 'attention'
      : official.status === 'connected' ? 'running' : 'disconnected'
```

Return six fixed rows. Set `canToggle: true` only for RSS. Set `canManage: true` for RSS, GitHub, WeChat groups and WeChat official accounts. ChatGPT and collections use `running` only when their supplied `{ configured }` flag is true; otherwise use `disconnected`.

- [ ] **Step 5: Run mapping tests and TypeScript build**

Run:

```bash
npm test -- src/sources/mapConnections.test.ts
npm run build
```

Expected: mapping tests PASS and build PASS.

- [ ] **Step 6: Commit**

```bash
git add src/sources/types.ts src/sources/mapConnections.ts src/sources/mapConnections.test.ts
git commit -m "feat: model unified source connections"
```

### Task 2: Build the compact accessible source list

**Files:**
- Create: `src/sources/SourceConnectionRow.tsx`
- Create: `src/sources/SourceConnections.tsx`
- Create: `src/sources/SourceConnections.test.tsx`
- Modify: `src/styles.css`

- [ ] **Step 1: Write failing component tests**

Create `src/sources/SourceConnections.test.tsx`:

```tsx
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SourceConnections } from './SourceConnections'
import type { SourceConnection } from './types'

const sources: SourceConnection[] = [
  { id: 'rss', name: 'RSS', status: 'running', experimental: false, canToggle: true, canManage: true },
  { id: 'github', name: 'GitHub', status: 'running', experimental: false, canToggle: false, canManage: true },
  { id: 'wechat-groups', name: '微信群聊', status: 'attention', experimental: false, canToggle: false, canManage: true },
  { id: 'wechat-official', name: '微信公众号', status: 'paused', experimental: false, canToggle: false, canManage: true },
  { id: 'chatgpt', name: 'ChatGPT', status: 'disconnected', experimental: false, canToggle: false, canManage: false },
  { id: 'collections', name: '收藏与喜欢', status: 'disconnected', experimental: true, canToggle: false, canManage: false },
]

describe('SourceConnections', () => {
  it('shows only names, concise statuses and available actions', () => {
    render(<SourceConnections sources={sources} busyId={null} onToggle={vi.fn()} onManage={vi.fn()} />)
    expect(screen.getAllByTestId('source-connection')).toHaveLength(6)
    expect(screen.getByText('运行中')).toBeVisible()
    expect(screen.getByText('已暂停')).toBeVisible()
    expect(screen.getByText('需要处理')).toBeVisible()
    expect(screen.getAllByText('未连接')).toHaveLength(2)
    expect(screen.queryByText(/最近|已授权|个公众号|尽快|WAL|游标/)).not.toBeInTheDocument()
  })

  it('renders a real switch only when canToggle is true', async () => {
    const onToggle = vi.fn()
    render(<SourceConnections sources={sources} busyId={null} onToggle={onToggle} onManage={vi.fn()} />)
    const rss = screen.getByTestId('source-connection-rss')
    await userEvent.click(within(rss).getByRole('switch', { name: '暂停 RSS' }))
    expect(onToggle).toHaveBeenCalledWith('rss', false)
    expect(screen.getAllByRole('switch')).toHaveLength(1)
  })

  it('routes management and marks only the experimental source', async () => {
    const onManage = vi.fn()
    render(<SourceConnections sources={sources} busyId={null} onToggle={vi.fn()} onManage={onManage} />)
    await userEvent.click(within(screen.getByTestId('source-connection-github')).getByRole('button', { name: '管理 GitHub' }))
    expect(onManage).toHaveBeenCalledWith('github')
    expect(screen.getAllByText('实验性')).toHaveLength(1)
  })
})
```

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- src/sources/SourceConnections.test.tsx`

Expected: FAIL because the components do not exist.

- [ ] **Step 3: Implement the row**

Create `SourceConnectionRow.tsx` with a `<div data-testid="source-connection-${source.id}">`, visible source name, optional `实验性` badge, and one status label using:

```ts
const statusLabels = {
  running: '运行中', paused: '已暂停', disconnected: '未连接',
  attention: '需要处理', connecting: '连接中',
}
```

When `canToggle` is true, render a button with `role="switch"`, `aria-checked={status === 'running'}`, and accessible name `暂停 ${name}` or `开启 ${name}`. Disable it while `busy`. When `canManage` is true, render `管理` with accessible name `管理 ${name}`. Do not render empty placeholders for unavailable actions.

- [ ] **Step 4: Implement the list**

Create `SourceConnections.tsx`:

```tsx
export function SourceConnections({ sources, busyId, onToggle, onManage }: {
  sources: SourceConnection[]
  busyId: SourceConnectionId | null
  onToggle: (id: SourceConnectionId, enabled: boolean) => void
  onManage: (id: SourceConnectionId) => void
}) {
  return <section className="settings-group source-connections" aria-labelledby="source-connections-title">
    <h2 id="source-connections-title">信源连接</h2>
    <div className="source-connection-list">
      {sources.map((source) => <SourceConnectionRow
        key={source.id} source={source} busy={busyId === source.id}
        onToggle={onToggle} onManage={onManage}
      />)}
    </div>
  </section>
}
```

- [ ] **Step 5: Add restrained settings styles**

Append styles to `src/styles.css` using the existing paper/editorial palette. Use a four-column desktop grid `minmax(0,1fr) auto auto auto`; switch to `minmax(0,1fr) auto` on narrow screens with actions wrapping beneath the name. Status uses text and a small dot, not colored pills. The switch must retain a visible focus ring and a 36×20 px hit shape. Do not add cards, gradients, source descriptions or last-updated text.

- [ ] **Step 6: Run tests and commit**

```bash
npm test -- src/sources/SourceConnections.test.tsx
npx eslint src/sources/SourceConnectionRow.tsx src/sources/SourceConnections.tsx src/sources/SourceConnections.test.tsx
git add src/sources/SourceConnectionRow.tsx src/sources/SourceConnections.tsx src/sources/SourceConnections.test.tsx src/styles.css
git commit -m "feat: add compact source connection list"
```

Expected: tests and targeted lint PASS.

### Task 3: Move platform details behind one management drawer

**Files:**
- Create: `src/sources/SourceManagementDrawer.tsx`
- Create: `src/sources/SourceManagementDrawer.test.tsx`
- Modify: `src/wechat-official/OfficialAccountSettings.tsx`
- Modify: `src/wechat-official/OfficialAccountSettings.test.tsx`
- Modify: `src/rss/RssSourcesSettings.tsx`

- [ ] **Step 1: Write failing drawer routing tests**

Create `src/sources/SourceManagementDrawer.test.tsx`. Render the controlled drawer once for each supported manager and assert:

```tsx
expect(screen.getByRole('dialog', { name: '管理 RSS' })).toBeVisible()
expect(screen.getByText('Feed A')).toBeVisible()

expect(screen.getByRole('dialog', { name: '管理 GitHub' })).toBeVisible()
expect(screen.getByText('GitHub 已连接')).toBeVisible()

expect(screen.getByRole('dialog', { name: '管理 微信群聊' })).toBeVisible()
expect(screen.queryByText(/WAL|游标|路径/)).not.toBeInTheDocument()

expect(screen.getByRole('dialog', { name: '管理 微信公众号' })).toBeVisible()
expect(screen.getByText('从现在开始记录新文章，不导入历史内容。取消选择后，已有来源记录仍会保留。')).toBeVisible()
```

Also click the backdrop and close button and assert `onClose` is called. Do not add a drawer test for ChatGPT or collections because `canManage` is false until a real setup flow exists.

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- src/sources/SourceManagementDrawer.test.tsx`

Expected: FAIL because the drawer does not exist.

- [ ] **Step 3: Extract the official-account manager body**

Change `OfficialAccountSettings` into a controlled content component:

```tsx
export function OfficialAccountSettings({ accounts, onSelect }: {
  accounts: OfficialAccount[]
  onSelect: (id: string, selected: boolean) => Promise<void>
})
```

Remove its old compact status row, internal `open` state, backdrop and outer `<aside>`. Keep search, checkboxes, baseline copy, account filter, full article history and safe link behavior. The unified drawer owns opening and closing.

- [ ] **Step 4: Make RSS settings embeddable**

Change `RssSourcesSettings` to accept `showHeading?: boolean` with default `true`. Render its current `<h2>RSS 信源</h2>` only when `showHeading` is true. Do not change its real per-feed pause, resume, frequency or retry behavior.

- [ ] **Step 5: Implement the controlled drawer**

Create `SourceManagementDrawer.tsx` with props containing `sourceId`, `onClose`, and the existing RSS, GitHub, WeChat and official-account dependencies. Render one shared backdrop, `<aside role="dialog" aria-label={\`管理 ${name}\`}>`, header and close button. Route body content as follows:

- `rss`: `<RssSourcesSettings showHeading={false} ... />`
- `github`: existing `<GithubStatus ... />`
- `wechat-groups`: existing `<WechatSyncStatus ... />`
- `wechat-official`: extracted `<OfficialAccountSettings ... />`

For unsupported IDs return `null`. Keep GitHub disconnect inside its manager because it is authorization removal, not the total-list pause switch.

- [ ] **Step 6: Update focused tests and verify**

```bash
npm test -- src/sources/SourceManagementDrawer.test.tsx src/wechat-official/OfficialAccountSettings.test.tsx src/rss/RssSourcesSettings.test.tsx src/github/GithubStatus.test.tsx src/wechat/WechatSyncStatus.test.tsx
npm run build
```

Expected: all listed tests PASS and build PASS.

- [ ] **Step 7: Commit**

```bash
git add src/sources/SourceManagementDrawer.tsx src/sources/SourceManagementDrawer.test.tsx src/wechat-official/OfficialAccountSettings.tsx src/wechat-official/OfficialAccountSettings.test.tsx src/rss/RssSourcesSettings.tsx
git commit -m "refactor: move source details into management drawer"
```

### Task 4: Integrate the unified list and real RSS bulk control

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`
- Modify: `src/styles.css`

- [ ] **Step 1: Extend the App server fixture**

In `src/App.test.tsx`, extend the fake server with explicit responses for the existing source-status calls. Keep existing test defaults stable. Add a fixture with two RSS feeds and record `PATCH /api/rss/sources/:id` bodies so bulk operations can be asserted.

- [ ] **Step 2: Write failing integration tests**

Add tests that navigate to settings and prove:

```tsx
expect(screen.getAllByTestId('source-connection')).toHaveLength(6)
expect(screen.getByText('RSS')).toBeVisible()
expect(screen.getByText('GitHub')).toBeVisible()
expect(screen.getByText('微信群聊')).toBeVisible()
expect(screen.getByText('微信公众号')).toBeVisible()
expect(screen.getByText('ChatGPT')).toBeVisible()
expect(screen.getByText('收藏与喜欢')).toBeVisible()
expect(screen.queryByText(/最近更新|最近运行|已授权仓库|个公众号|尽快/)).not.toBeInTheDocument()
```

Add a real RSS switch test:

```tsx
await user.click(screen.getByRole('switch', { name: '暂停 RSS' }))
expect(patchBodies).toEqual([
  ['feed-a', { status: 'paused' }],
  ['feed-b', { status: 'paused' }],
])
expect(screen.getByTestId('source-connection-rss')).toHaveTextContent('已暂停')
```

Add a failure test where the second PATCH rejects. Assert the row returns to `运行中` and the toast says `暂时无法更新 RSS`.

- [ ] **Step 3: Replace the old settings layout**

In `SettingsView`, remove the standalone GitHub block, WeChat block and bottom-level RSS block. Keep default frequency, then render exactly one `SourceConnections` and at most one `SourceManagementDrawer`.

Store only UI-transient state:

```ts
const [managedSource, setManagedSource] = useState<SourceConnectionId | null>(null)
const [busySource, setBusySource] = useState<SourceConnectionId | null>(null)
```

Do not store source enabled/disabled state in `localStorage`.

- [ ] **Step 4: Derive the six rows from real state**

Call `mapSourceConnections` with current `rssSources`, `githubStatus`, `wechat`, and official-account state. Pass ChatGPT and collections as `{ configured: false }` in this frontend-only plan because there is no trustworthy connection-status endpoint. This renders them as `未连接` without a fake switch.

- [ ] **Step 5: Implement real RSS bulk pause/resume**

For source ID `rss` only:

```ts
const toggleSource = async (id: SourceConnectionId, enabled: boolean) => {
  if (id !== 'rss') return
  setBusySource(id)
  const previous = rssSources
  try {
    await Promise.all(previous.map((source) => updateSource(source.id, {
      status: enabled ? 'active' : 'paused',
    })))
  } catch {
    await loadRss()
    flash('暂时无法更新 RSS')
  } finally {
    setBusySource(null)
  }
}
```

Because `useRss.updateSource` updates each item only after its request succeeds, `loadRss()` is mandatory in the failure path to restore a server-authoritative state after partial success.

- [ ] **Step 6: Route management actions**

Open the shared drawer for RSS, GitHub, WeChat groups and WeChat official accounts. Keep existing callbacks for GitHub connect/disconnect, RSS per-feed controls and official-account selection. Verify closing a manager returns to the unchanged source overview.

- [ ] **Step 7: Finish responsive styling**

Remove styles used only by the deleted standalone setting summaries when no component references them. Ensure the list stays one visual group, status text does not wrap awkwardly, switches remain keyboard visible, and management actions remain reachable below 700 px.

- [ ] **Step 8: Run integration verification**

```bash
npm test -- src/sources src/rss/RssSourcesSettings.test.tsx src/github/GithubStatus.test.tsx src/wechat/WechatSyncStatus.test.tsx src/wechat-official src/App.test.tsx
npx eslint src/sources src/App.tsx src/wechat-official/OfficialAccountSettings.tsx src/rss/RssSourcesSettings.tsx
npm run build
git diff --check
```

Expected: all selected tests PASS, targeted lint PASS, production build PASS, and `git diff --check` has no output.

- [ ] **Step 9: Commit**

```bash
git add src/App.tsx src/App.test.tsx src/styles.css
git commit -m "feat: unify source connection settings"
```

### Task 5: Final regression and honest handoff

**Files:**
- Modify: `docs/product-decisions.md`

- [ ] **Step 1: Run the complete frontend and repository gate**

```bash
npm test
npm run build
git diff --check
git status --short
```

Expected: configured tests PASS; database-dependent tests may report skipped when `TEST_DATABASE_URL` is absent. The three pre-existing unrelated untracked documents must remain unstaged.

- [ ] **Step 2: Record the delivered boundary**

Append a dated section to `docs/product-decisions.md` stating:

- settings now lists six continuous source types in one compact group;
- the main rows show only name, concise state and available actions;
- RSS bulk pause/resume and official-account per-account selection use real APIs;
- GitHub disconnect remains authorization removal inside management, not pause;
- WeChat groups, ChatGPT and collections/likes have no fake pause switch until a real backend control exists;
- historical content remains visible after a source is paused or deselected;
- frontend automated/build evidence and any unverified browser visual check are reported separately.

- [ ] **Step 3: Commit the decision record**

```bash
git add docs/product-decisions.md
git commit -m "docs: record unified source settings boundary"
```

- [ ] **Step 4: Report completion without overstating backend capability**

Report the exact tests run, build result and commits. Explicitly list the source types that still need backend pause APIs. Do not say all six sources can truly stop until those endpoints exist.
