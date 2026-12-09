# Homepage Sample and Runtime Recovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore access to the existing data and show clearly labelled frontend-only sample cards when the homepage has no real insights.

**Architecture:** Add one focused `HomepageSamples` presentation component. `App` computes a single real-item count and only renders samples when that count is zero and no source request has failed; runtime recovery starts the existing database, API, frontend, and collectors without mutating stored data.

**Tech Stack:** React 19, TypeScript, Vitest, Testing Library, Vite, Fastify, PostgreSQL, Docker.

---

### Task 1: Empty-home sample cards

**Files:**
- Create: `src/home/HomepageSamples.tsx`
- Create: `src/home/HomepageSamples.test.tsx`
- Modify: `src/styles.css`

- [ ] **Step 1: Write the failing component test**

Create a test that renders `HomepageSamples`, expects the region name `示例内容`, and asserts the three headings `周五前提交项目最终版`, `核心依赖发布了兼容性更新`, and `Agent 产品如何处理多信源上下文` are visible. Assert that the component contains no links or source buttons.

- [ ] **Step 2: Run the component test and verify RED**

Run: `npm test -- src/home/HomepageSamples.test.tsx`

Expected: FAIL because `./HomepageSamples` does not exist.

- [ ] **Step 3: Implement the minimal component**

Create a static, frontend-only component with:

```tsx
export function HomepageSamples() {
  return <section className="homepage-samples" aria-label="示例内容">
    <header><span>示例内容</span><small>真实信息到达后自动隐藏</small></header>
    <article className="signal signal--action"><span className="signal__rail">01</span><div><span className="signal__kind">行动 · 微信群聊</span><h2>周五前提交项目最终版</h2><p>材料仍放在群文件，提交前确认最新版本。</p></div></article>
    <article className="signal signal--changed"><span className="signal__rail">02</span><div><span className="signal__kind">需要知道 · GitHub</span><h2>核心依赖发布了兼容性更新</h2><p>新版本修复了数据同步中的重复事件问题。</p></div></article>
    <article className="signal signal--new"><span className="signal__rail">03</span><div><span className="signal__kind">文章 · 微信公众号</span><h2>Agent 产品如何处理多信源上下文</h2><p>来自示例公众号 · 今天 09:30</p></div></article>
  </section>
}
```

Reuse the existing signal visual hierarchy, but do not render buttons, links, or callbacks that imply a real source.

- [ ] **Step 4: Add scoped responsive styles and verify GREEN**

Add only `.homepage-samples`, `.homepage-samples__header`, and `.homepage-samples__note` rules needed to distinguish the block as a demo while preserving existing card layout.

Run: `npm test -- src/home/HomepageSamples.test.tsx`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/home/HomepageSamples.tsx src/home/HomepageSamples.test.tsx src/styles.css
git commit -m "feat: add homepage sample cards"
```

### Task 2: Show samples only for a healthy real-data empty state

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`

- [ ] **Step 1: Write failing application tests**

Replace the old quiet-empty-state assertion with three explicit behaviors:

```tsx
it('shows labelled samples when all real streams are empty', async () => {
  server()
  render(<App />)
  expect(await screen.findByRole('region', { name: '示例内容' })).toBeVisible()
})

it('hides samples when a real insight exists', async () => {
  server([], [], [{
    id: 'task-1', title: '真实任务', status: 'suggested', conversationTitle: '真实对话',
    sourceUrl: null, locator: 'ChatGPT · 真实对话', excerpt: '真实任务原文',
    createdAt: '2026-12-09T09:00:00.000Z',
  }])
  render(<App />)
  expect(await screen.findByText('真实任务')).toBeVisible()
  expect(screen.queryByRole('region', { name: '示例内容' })).not.toBeInTheDocument()
})

it('shows the source error instead of samples when loading fails', async () => {
  const fallback = server()
  vi.stubGlobal('fetch', vi.fn((input, init) => String(input) === '/api/github/overview'
    ? Promise.reject(new Error('offline'))
    : fallback(input, init)))
  render(<App />)
  expect(await screen.findByText('GitHub 服务未连接')).toBeVisible()
  expect(screen.queryByRole('region', { name: '示例内容' })).not.toBeInTheDocument()
})
```

- [ ] **Step 2: Run the application tests and verify RED**

Run: `npm test -- src/App.test.tsx`

Expected: the sample-region assertions fail because `App` still renders `暂时没有新信息`.

- [ ] **Step 3: Implement the single display condition**

In `App.tsx`, import `HomepageSamples`, calculate:

```tsx
const realItemCount = visibleRssItems.length + recentTasks.length
  + (wechat?.insights.length ?? 0) + githubInsights.length + official.insights.length
const sourceError = rssError || wechatError || githubError || official.error
const showSamples = realItemCount === 0 && !sourceError
```

Use `realItemCount` in the `NOW` counter. Render `<HomepageSamples />` when `showSamples`; render the existing warning empty state only when `sourceError` is present. Do not include collection-library items because they are sources, not current synthesized insights.

- [ ] **Step 4: Run tests and verify GREEN**

Run: `npm test -- src/home/HomepageSamples.test.tsx src/App.test.tsx`

Expected: both files pass.

- [ ] **Step 5: Commit**

```bash
git add src/App.tsx src/App.test.tsx
git commit -m "feat: show samples for an empty homepage"
```

### Task 3: Regression and real runtime recovery

**Files:**
- No production files expected.

- [ ] **Step 1: Run static and automated verification**

Run:

```bash
npx eslint src/home src/App.tsx src/App.test.tsx
npm run build
npm test
git diff --check
```

Expected: zero exits; database-only tests may skip when `TEST_DATABASE_URL` is absent.

- [ ] **Step 2: Verify stored data before starting services**

Start the existing `unified-analysis-knowledge-db-1` container if needed, then query counts. Expected minimum evidence: collection sources and items are nonzero and the existing goal remains present. Do not start `zhiliao-db-1` or create a new volume.

- [ ] **Step 3: Replace the wrong runtime processes**

Stop only the zhiliao Vite/API processes whose `/proc/<pid>/cwd` points to the wrong checkout. Start from `/home/qisen/my-project/zhiliao/.worktrees/collection-monitoring`:

```bash
NODE_USE_ENV_PROXY=1 npm run server:start
npm run dev -- --host 127.0.0.1
npm run wechat:poll
npm run wechat:official-account:poll
```

- [ ] **Step 4: Verify live endpoints and browser behavior**

Check `/health`, `/api/collections/status`, `/api/collections/items?limit=3`, `/api/github/status`, `/api/wechat/overview`, and `/api/wechat/official-accounts/status`. Expected: HTTP 200; collections return real stored content. Open `http://127.0.0.1:5173`, verify samples appear only when the real homepage stream is empty and settings still expose restored collection content.

- [ ] **Step 5: Record honest handoff**

Report the commit IDs, actual test counts, endpoint evidence, and whether browser visual verification was completed. Keep the three pre-existing untracked documentation files untouched.
