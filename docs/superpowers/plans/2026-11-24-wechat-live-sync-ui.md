# 微信实时同步前端闭环 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让现有首页和设置页自动展示微信同步状态与新消息，并在后端不可用时明确报错而不是静默显示空状态。

**Architecture:** 新增 `useWechatOverview` 集中管理请求、错误、页面可见性和 7 秒刷新；新增纯展示状态组件，把 loading/error/plain snapshot/encrypted WAL 映射成准确文案。`App` 只消费 hook，不改 Fastify、数据库、helper 或轮询逻辑；后端旧顶层 status 暂时兼容，真实状态以前端的请求结果和 `lastRun` 为准。

**Tech Stack:** React、TypeScript、Vitest、Testing Library、现有 Fastify API。

---

### Task 1: 微信 overview 自动刷新 hook

**Files:**
- Create: `src/wechat/useWechatOverview.ts`
- Create: `src/wechat/useWechatOverview.test.tsx`
- Modify: `src/wechat/api.ts`

- [ ] **Step 1: 写首次成功、失败保留旧数据和定时刷新的失败测试**

测试 API 依赖注入，期望接口：

```ts
const { result, unmount } = renderHook(() => useWechatOverview({
  load: api.overview,
  intervalMs: 7000,
}))

expect(result.current).toMatchObject({ overview: null, loading: true, error: null })
```

覆盖：首次成功；首次失败产生 error；已有数据后的失败保留 overview；可见时 7 秒刷新。

- [ ] **Step 2: 运行测试确认因 hook 不存在而失败**

Run: `npm test -- src/wechat/useWechatOverview.test.tsx`

- [ ] **Step 3: 实现最小 hook**

返回：

```ts
interface WechatOverviewState {
  overview: WechatOverview | null
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
}
```

使用 `AbortController`；失败时设置“微信同步服务未连接”，但不清空旧 overview。

- [ ] **Step 4: 增加 visibility/focus 和卸载清理测试**

页面隐藏时清除 interval；恢复可见或 focus 时立即刷新；卸载后 abort 并移除监听器。

- [ ] **Step 5: 运行测试至通过**

Run: `npm test -- src/wechat/useWechatOverview.test.tsx`

### Task 2: 同步状态展示组件

**Files:**
- Create: `src/wechat/WechatSyncStatus.tsx`
- Create: `src/wechat/WechatSyncStatus.test.tsx`
- Modify: `src/wechat/api.ts`

- [ ] **Step 1: 写互斥状态的失败测试**

覆盖：正在连接；API 失败；无运行记录；plain snapshot；encrypted WAL 成功；最近运行失败。

```tsx
render(<WechatSyncStatus overview={overview} loading={false} error={null} />)
expect(screen.getByText('微信本地同步已连接')).toBeVisible()
```

- [ ] **Step 2: 运行测试确认组件不存在**

Run: `npm test -- src/wechat/WechatSyncStatus.test.tsx`

- [ ] **Step 3: 实现纯展示组件**

优先级：error → loading without data → no lastRun → failed → plain snapshot → encrypted WAL connected。若 API 尚无 decrypt mode，不伪造 incremental 文案。

- [ ] **Step 4: 运行测试至通过**

Run: `npm test -- src/wechat/WechatSyncStatus.test.tsx`

### Task 3: 接入 App 与自动出现新消息

**Files:**
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`
- Modify: `src/styles.css`

- [ ] **Step 1: 修改现有微信测试形成 RED**

- encrypted WAL 期望“微信本地同步已连接”，不再期望“本地同步待验证”。
- API 失败后设置页显示“微信同步服务未连接”。
- 使用 fake timers：首次 overview 为空，7 秒刷新后返回新消息，首页自动出现卡片。
- 刷新返回相同 `snapshotId` 时只显示一张卡片。

- [ ] **Step 2: 运行 App 测试确认失败**

Run: `npm test -- src/App.test.tsx`

- [ ] **Step 3: App 改用 hook 和状态组件**

删除 `wechat` 本地 state 和原有 focus-only effect；调用：

```ts
const { overview: wechat, loading: wechatLoading, error: wechatError } = useWechatOverview()
```

`SettingsView` 接收 loading/error，并渲染 `WechatSyncStatus`。首页空状态在 `wechatError` 时显示“微信同步服务未连接”，但保留其他来源和旧微信卡片。

- [ ] **Step 4: 为断线提示增加克制样式**

复用现有设置和空状态排版，只增加状态色与小型说明；不创建大警告横幅。

- [ ] **Step 5: 运行前端相关测试和构建**

Run:

```bash
npm test -- src/wechat/*.test.tsx src/App.test.tsx
npm run build
git diff --check
```

### Task 4: 运行时验收

**Files:**
- No production file changes expected.

- [ ] **Step 1: 用完整开发命令启动**

Run: `npm run dev:all`

Expected: Vite `5173` 与 Fastify `8787` 同时监听。

- [ ] **Step 2: 核对真实 overview**

`/api/wechat/overview` 返回 200，设置页显示“微信本地同步已连接”，首页显示已入库测试消息。

- [ ] **Step 3: 核对断线状态**

停止 Fastify 后等待一次刷新，设置页显示“微信同步服务未连接”；恢复后 focus 或下一周期自动恢复。

- [ ] **Step 4: 最终验证**

Run:

```bash
npm test -- src/wechat/*.test.tsx src/App.test.tsx
npm run build
git diff --check
```
