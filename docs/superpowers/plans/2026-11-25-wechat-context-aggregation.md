# WeChat Context Aggregation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn consecutive text messages from an authorized WeChat group into source-grounded action or notice cards after a 60-second quiet window.

**Architecture:** Keep every raw WeChat message in the existing information snapshot model. In the same ingestion transaction, attach newly stored text messages to one open per-group context batch and extend its quiet deadline. A separate database-backed worker claims closed batches, loads up to 50 messages from the preceding 30 minutes, calls a dedicated OpenAI-compatible structured analyzer, validates every cited snapshot ID, and persists derived insight cards plus their source relations.

**Tech Stack:** TypeScript, Node.js, Fastify, PostgreSQL, Zod, OpenAI-compatible Chat Completions, React, Vitest, Testing Library.

---

## Scope boundary and file map

This plan implements text aggregation only. It deliberately does not locate, upload, OCR, or parse WeChat images and files. The media follow-up is recorded at the end so it can be executed as a separate production slice after text aggregation is proven.

New backend units:

- `server/db/migrations/018_wechat_context_batches.sql`: durable batches, batch-message membership, insights, and insight-source relations.
- `server/wechat/context-types.ts`: analyzer input/output and worker-facing types.
- `server/wechat/context-repository.ts`: transactional batch extension, atomic claims, context loading, completion, failure, reads, and retry recovery.
- `server/wechat/context-analyzer.ts`: OpenAI-compatible request and strict source-ID validation.
- `server/wechat/context-worker.ts`: one-job-at-a-time lifecycle and retry/error handling.
- `server/wechat/context-repository.test.ts`, `context-analyzer.test.ts`, `context-worker.test.ts`: focused unit tests.
- `server/wechat/context-flow.test.ts`: database-backed integration test from message ingestion to API output.

Modified backend units:

- `server/wechat/store.ts`: after saving each text snapshot, extend the open batch in the same transaction; expose insight read methods.
- `server/wechat/store.test.ts`: prove batching participates in commit/rollback.
- `server/routes/wechat.ts`: return insight cards and multi-message evidence.
- `server/routes/wechat.test.ts`: route contract and 404 tests.
- `server/index.ts`: construct and start the context worker with the existing AI configuration.
- `server/app.ts`: own the context worker lifecycle.
- `server/wechat/migrations.test.ts`: migration safety assertions.

Modified frontend units:

- `src/wechat/api.ts`: replace raw message overview DTOs with insight and source DTOs.
- `src/wechat/WechatMessages.tsx`: render action/notice cards and request aggregated sources.
- `src/wechat/WechatMessages.test.tsx`: card semantics and source action.
- `src/App.tsx`: open a multi-message evidence view.
- `src/App.test.tsx`: overview refresh and source drawer integration.
- `src/styles.css`: minimal action/notice and source-thread styles.

## Task 1: Add durable context aggregation tables

**Files:**
- Create: `server/db/migrations/018_wechat_context_batches.sql`
- Modify: `server/wechat/migrations.test.ts`

- [ ] **Step 1: Write the failing migration assertions**

Append this test to `server/wechat/migrations.test.ts`:

```ts
it('stores context batches, grounded insights and source relations', async () => {
  const sql = await readFile(join(migrations, '018_wechat_context_batches.sql'), 'utf8')
  expect(sql).toContain('create table wechat_context_batches')
  expect(sql).toContain('create table wechat_context_batch_messages')
  expect(sql).toContain('create table wechat_insights')
  expect(sql).toContain('create table wechat_insight_sources')
  expect(sql).toContain("check (kind in ('action', 'notice'))")
  expect(sql).toContain('unique (workspace_id, batch_id, normalized_key)')
  expect(sql).toContain('references information_snapshots(id)')
  expect(sql).not.toMatch(/api_key|cipher_key|password/i)
})
```

- [ ] **Step 2: Run the test and verify RED**

Run: `npm test -- server/wechat/migrations.test.ts`

Expected: FAIL with `ENOENT` for `018_wechat_context_batches.sql`.

- [ ] **Step 3: Create the migration**

Create `server/db/migrations/018_wechat_context_batches.sql` with these exact constraints:

```sql
create table wechat_context_batches (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  session_id text not null,
  first_message_at timestamptz not null,
  last_message_at timestamptz not null,
  quiet_until timestamptz not null,
  status text not null default 'open'
    check (status in ('open','processing','completed','empty','retryable','failed','not_configured')),
  attempt_count integer not null default 0,
  model text,
  last_error_code text,
  last_error_message text,
  claimed_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index wechat_context_one_open_batch_idx
  on wechat_context_batches (workspace_id, session_id) where status = 'open';
create index wechat_context_claim_idx
  on wechat_context_batches (status, quiet_until, created_at);

create table wechat_context_batch_messages (
  workspace_id text not null default 'default',
  batch_id uuid not null references wechat_context_batches(id) on delete cascade,
  snapshot_id uuid not null references information_snapshots(id) on delete cascade,
  role text not null default 'current' check (role in ('current','context')),
  position integer not null,
  primary key (workspace_id, batch_id, snapshot_id)
);

create table wechat_insights (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  batch_id uuid not null references wechat_context_batches(id) on delete cascade,
  session_id text not null,
  kind text not null check (kind in ('action', 'notice')),
  title text not null check (char_length(title) between 1 and 120),
  detail text not null check (char_length(detail) between 1 and 1000),
  normalized_key text not null,
  state text not null default 'unread' check (state in ('unread','acknowledged','completed')),
  model text not null,
  created_at timestamptz not null default now(),
  unique (workspace_id, batch_id, normalized_key)
);

create table wechat_insight_sources (
  workspace_id text not null default 'default',
  insight_id uuid not null references wechat_insights(id) on delete cascade,
  snapshot_id uuid not null references information_snapshots(id) on delete restrict,
  position integer not null,
  primary key (workspace_id, insight_id, snapshot_id)
);
```

- [ ] **Step 4: Run migration tests and apply migrations**

Run: `npm test -- server/wechat/migrations.test.ts && npm run db:migrate`

Expected: tests PASS; migration `018_wechat_context_batches.sql` applies once without error.

- [ ] **Step 5: Commit**

```bash
git add server/db/migrations/018_wechat_context_batches.sql server/wechat/migrations.test.ts
git commit -m "feat: add WeChat context aggregation schema"
```

## Task 2: Define context analyzer contracts

**Files:**
- Create: `server/wechat/context-types.ts`
- Create: `server/wechat/context-types.test.ts`

- [ ] **Step 1: Write the failing type/parser tests**

Create `server/wechat/context-types.test.ts`:

```ts
// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { validateWechatContextResult } from './context-types'

const currentId = '11111111-1111-4111-8111-111111111111'
const contextId = '22222222-2222-4222-8222-222222222222'
const missingId = '33333333-3333-4333-8333-333333333333'
const inputIds = new Set([currentId, contextId])

describe('validateWechatContextResult', () => {
  it('accepts multiple grounded items', () => {
    expect(validateWechatContextResult({ items: [
      { kind: 'action', title: '周五前提交材料', detail: '提交最终材料', sourceMessageIds: [currentId, contextId] },
      { kind: 'notice', title: '会议改到三点', detail: '会议时间已调整', sourceMessageIds: [currentId] },
    ] }, inputIds, new Set([currentId]))).toHaveLength(2)
  })

  it('drops forged and history-only items', () => {
    const result = validateWechatContextResult({ items: [
      { kind: 'notice', title: '伪造', detail: '不存在', sourceMessageIds: [missingId] },
      { kind: 'notice', title: '旧消息', detail: '没有新依据', sourceMessageIds: [contextId] },
    ] }, inputIds, new Set([currentId]))
    expect(result).toEqual([])
  })
})
```

- [ ] **Step 2: Run the test and verify RED**

Run: `npm test -- server/wechat/context-types.test.ts`

Expected: FAIL because `context-types.ts` does not exist.

- [ ] **Step 3: Implement the contracts and validator**

Create `server/wechat/context-types.ts`:

```ts
import { createHash } from 'node:crypto'
import { z } from 'zod'

export interface WechatContextMessage {
  snapshotId: string
  sentAt: Date
  senderId: string
  text: string
  role: 'current' | 'context'
}

export interface WechatContextInput {
  batchId: string
  group: string
  messages: WechatContextMessage[]
}

export interface WechatInsightCandidate {
  kind: 'action' | 'notice'
  title: string
  detail: string
  sourceMessageIds: string[]
  normalizedKey: string
}

export interface WechatContextAnalysis {
  items: WechatInsightCandidate[]
  model: string
  rejected: number
}

export interface WechatContextAnalyzer {
  analyze(input: WechatContextInput): Promise<WechatContextAnalysis>
}

const itemSchema = z.object({
  kind: z.enum(['action', 'notice']),
  title: z.string().trim().min(1).max(120),
  detail: z.string().trim().min(1).max(1000),
  sourceMessageIds: z.array(z.string().uuid()).min(1).max(20),
})
const outputSchema = z.object({ items: z.array(itemSchema).max(12) })

export function validateWechatContextResult(raw: unknown, inputIds: Set<string>, currentIds: Set<string>) {
  const parsed = outputSchema.parse(raw)
  return parsed.items.flatMap((item): WechatInsightCandidate[] => {
    const sourceMessageIds = [...new Set(item.sourceMessageIds)]
    if (sourceMessageIds.some((id) => !inputIds.has(id))) return []
    if (!sourceMessageIds.some((id) => currentIds.has(id))) return []
    const normalized = `${item.kind}\n${item.title.trim()}\n${item.detail.trim()}`.toLowerCase()
    return [{ ...item, sourceMessageIds,
      normalizedKey: createHash('sha256').update(normalized).digest('hex') }]
  })
}
```

- [ ] **Step 4: Run the tests and verify GREEN**

Run: `npm test -- server/wechat/context-types.test.ts`

Expected: 2 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add server/wechat/context-types.ts server/wechat/context-types.test.ts
git commit -m "feat: define grounded WeChat insight contracts"
```

## Task 3: Form and claim quiet-window batches

**Files:**
- Create: `server/wechat/context-repository.ts`
- Create: `server/wechat/context-repository.test.ts`
- Modify: `server/wechat/store.ts`
- Modify: `server/wechat/store.test.ts`

- [ ] **Step 1: Write repository tests for extending and claiming batches**

Create `server/wechat/context-repository.test.ts` with a query-recording client and these assertions:

```ts
it('extends one open batch to 60 seconds after the latest message', async () => {
  const client = fakeClient([
    { rows: [{ id: '11111111-1111-4111-8111-111111111111' }] },
    { rows: [] },
  ])
  const repository = new WechatContextRepository(fakePool(client), 'default')
  await repository.addCurrentMessage(client as never, {
    sessionId: 'group@chatroom', snapshotId: '22222222-2222-4222-8222-222222222222',
    sentAt: new Date('2026-11-25T10:00:00Z'),
  })
  expect(client.calls[0].sql).toContain("interval '60 seconds'")
  expect(client.calls[1].params).toContain('22222222-2222-4222-8222-222222222222')
})

it('claims only expired open or retryable batches with skip locked', async () => {
  const client = fakeClient([{ rows: [{ id: 'batch-1', session_id: 'group@chatroom' }] }])
  const repository = new WechatContextRepository(fakePool(client), 'default')
  await repository.claimNext(new Date('2026-11-25T10:01:01Z'))
  expect(client.calls[1].sql).toContain('for update skip locked')
  expect(client.calls[1].sql).toContain('quiet_until <= $2')
})
```

The helper must return queued results in order and record `{ sql, params }`; keep it local to the test file.

- [ ] **Step 2: Run repository tests and verify RED**

Run: `npm test -- server/wechat/context-repository.test.ts`

Expected: FAIL because `WechatContextRepository` is missing.

- [ ] **Step 3: Implement transactional batch extension and atomic claim**

Create `server/wechat/context-repository.ts` with this public surface:

```ts
export class WechatContextRepository {
  constructor(readonly pool: Pool, readonly workspaceId = 'default') {}

  async addCurrentMessage(client: PoolClient, input: {
    sessionId: string; snapshotId: string; sentAt: Date
  }): Promise<void> { /* insert-or-update open batch; insert membership */ }

  async claimNext(now = new Date()): Promise<{ batchId: string; sessionId: string } | null> {
    /* begin; select eligible row for update skip locked; update processing,
       claimed_at and attempt_count; commit; rollback on error */
  }
}
```

Use one CTE in `addCurrentMessage` so concurrent messages converge on the partial unique index:

```sql
with selected as (
  select id from wechat_context_batches
  where workspace_id=$1 and session_id=$2 and status='open'
  for update
), created as (
  insert into wechat_context_batches
    (workspace_id,session_id,first_message_at,last_message_at,quiet_until)
  select $1,$2,$4,$4,$4 + interval '60 seconds'
  where not exists (select 1 from selected)
  returning id
), batch as (
  select id from selected union all select id from created
), extended as (
  update wechat_context_batches b set
    last_message_at=greatest(b.last_message_at,$4),
    quiet_until=greatest(b.last_message_at,$4) + interval '60 seconds',
    updated_at=now()
  from batch where b.id=batch.id returning b.id
)
select id from extended
```

Insert membership with `position` computed from the current maximum. If the partial unique index reports a race, reselect the winning open batch and insert there.

- [ ] **Step 4: Integrate batch extension into message ingestion**

In `server/wechat/store.ts`, construct one `WechatContextRepository` and, immediately after the snapshot update succeeds, call:

```ts
await this.context.addCurrentMessage(client, {
  sessionId: input.session.sessionId,
  snapshotId: stored.snapshotId,
  sentAt: message.sentAt,
})
```

Update `server/wechat/store.test.ts` so the successful-ingest test expects an insert into `wechat_context_batch_messages`, the duplicate test expects only one membership, and the rollback test confirms no commit when batching throws.

- [ ] **Step 5: Run focused tests and verify GREEN**

Run: `npm test -- server/wechat/context-repository.test.ts server/wechat/store.test.ts`

Expected: all tests PASS; store tests prove snapshot, batch membership, and cursor are one transaction.

- [ ] **Step 6: Commit**

```bash
git add server/wechat/context-repository.ts server/wechat/context-repository.test.ts server/wechat/store.ts server/wechat/store.test.ts
git commit -m "feat: batch consecutive WeChat messages"
```

## Task 4: Load rolling context and persist grounded results

**Files:**
- Modify: `server/wechat/context-repository.ts`
- Modify: `server/wechat/context-repository.test.ts`

- [ ] **Step 1: Add failing tests for context boundaries and completion**

Add tests that assert:

```ts
it('loads current messages plus prior 30-minute context up to 50 total', async () => {
  const input = await repository.loadInput('batch-1')
  expect(input.messages).toHaveLength(50)
  expect(input.messages[0].sentAt <= input.messages[49].sentAt).toBe(true)
  expect(input.messages.filter((message) => message.role === 'current')).toHaveLength(3)
  expect(lastSql()).toContain("interval '30 minutes'")
  expect(lastSql()).toContain('limit 50')
})

it('stores each result and its ordered source snapshots atomically', async () => {
  await repository.complete('batch-1', {
    model: 'fixture-model', rejected: 0,
    items: [{ kind: 'action', title: '提交材料', detail: '周五前提交',
      sourceMessageIds: ['11111111-1111-4111-8111-111111111111'], normalizedKey: 'key-a' }],
  })
  expect(sqlCalls()).toContainEqual(expect.stringContaining('insert into wechat_insights'))
  expect(sqlCalls()).toContainEqual(expect.stringContaining('insert into wechat_insight_sources'))
  expect(sqlCalls()).toContainEqual(expect.stringContaining("status='completed'"))
})

it('marks an empty valid result without creating insight rows', async () => {
  await repository.complete('batch-1', { model: 'fixture-model', rejected: 0, items: [] })
  expect(sqlCalls()).not.toContainEqual(expect.stringContaining('insert into wechat_insights'))
  expect(sqlCalls()).toContainEqual(expect.stringContaining("status='empty'"))
})
```

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- server/wechat/context-repository.test.ts`

Expected: FAIL because `loadInput` and `complete` do not exist.

- [ ] **Step 3: Implement the context query**

Add:

```ts
async loadInput(batchId: string): Promise<WechatContextInput | null>
```

When a batch is claimed for the first time, insert its historical context membership into `wechat_context_batch_messages` with `role='context'`: select messages from `first_message_at - interval '30 minutes'` to just before the first current message, newest first, using only the remaining capacity up to 50 total. Retries must reuse those frozen membership rows instead of querying a moving window. `loadInput` joins `wechat_seen_messages`, `information_snapshots`, the authorized session, and the frozen membership, then sorts all messages ascending before returning.

- [ ] **Step 4: Implement atomic completion and failure transitions**

Add these methods:

```ts
async complete(batchId: string, result: WechatContextAnalysis): Promise<void>
async markNotConfigured(batchId: string): Promise<void>
async markFailure(batchId: string, code: string, message: string, retryable: boolean): Promise<void>
async recoverStaleClaims(now = new Date()): Promise<number>
```

`complete` inserts each insight with `on conflict do nothing`, resolves the inserted or existing insight ID, inserts ordered sources, and finally marks the batch `completed` or `empty`. `markFailure` truncates the safe message to 500 characters and uses `retryable` only while `attempt_count < 3`; otherwise it marks `failed`. `recoverStaleClaims` changes claims older than 10 minutes from `processing` to `retryable`.

- [ ] **Step 5: Run repository tests and verify GREEN**

Run: `npm test -- server/wechat/context-repository.test.ts`

Expected: all boundary, completion, empty, retry, and stale-claim tests PASS.

- [ ] **Step 6: Commit**

```bash
git add server/wechat/context-repository.ts server/wechat/context-repository.test.ts
git commit -m "feat: persist grounded WeChat insights"
```

## Task 5: Add the OpenAI-compatible context analyzer

**Files:**
- Create: `server/wechat/context-analyzer.ts`
- Create: `server/wechat/context-analyzer.test.ts`

- [ ] **Step 1: Write failing adapter tests**

Create tests using an injected `request` function. Cover valid multiple items, empty items, forged source IDs, history-only sources, HTTP 401, HTTP 429, timeout, and invalid JSON. The main success assertion is:

```ts
const result = await analyzer.analyze({
  batchId: 'batch-1', group: '测试群', messages: [
    { snapshotId: currentId, sentAt: new Date('2026-11-25T10:00:00Z'), senderId: 'u1', text: '周五前交材料', role: 'current' },
    { snapshotId: contextId, sentAt: new Date('2026-11-25T09:55:00Z'), senderId: 'u2', text: '材料发到群里', role: 'context' },
  ],
})
expect(result.items[0]).toMatchObject({ kind: 'action', sourceMessageIds: [currentId, contextId] })
expect(result.model).toBe('fixture-model')
```

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- server/wechat/context-analyzer.test.ts`

Expected: FAIL because `createWechatContextAnalyzer` is missing.

- [ ] **Step 3: Implement the adapter**

Create `server/wechat/context-analyzer.ts` exporting:

```ts
export function createWechatContextAnalyzer(
  config: { baseUrl: string; apiKey: string; model: string; timeoutMs: number },
  request: typeof fetch = fetch,
): WechatContextAnalyzer
```

Send one Chat Completions request with `response_format: { type: 'json_object' }`. The system prompt must state:

```text
只整理输入消息明确表达的内容。current 是本次新增消息，context 只用于理解。
输出零到多个 action 或 notice。闲聊返回空 items。
不得补充建议、责任人、日期、事实或因果。
每项必须引用 sourceMessageIds，且至少一个来源是 current。
只返回 JSON：{"items":[{"kind":"action|notice","title":"...","detail":"...","sourceMessageIds":["..."]}]}。
```

Serialize every message as `{ id, sentAt, senderId, role, text }`. Parse code-fenced JSON defensively, run `validateWechatContextResult`, and return `rejected = raw item count - accepted item count`. Reuse `AnalysisError` and the exact HTTP/error mapping from `server/analysis/openai-compatible.ts`; never include the API key or upstream body in errors.

- [ ] **Step 4: Run adapter tests and verify GREEN**

Run: `npm test -- server/wechat/context-analyzer.test.ts`

Expected: all success, grounding, HTTP, timeout, and invalid-output tests PASS.

- [ ] **Step 5: Commit**

```bash
git add server/wechat/context-analyzer.ts server/wechat/context-analyzer.test.ts
git commit -m "feat: analyze WeChat message context"
```

## Task 6: Run context analysis as a recoverable worker

**Files:**
- Create: `server/wechat/context-worker.ts`
- Create: `server/wechat/context-worker.test.ts`
- Modify: `server/app.ts`
- Modify: `server/index.ts`

- [ ] **Step 1: Write failing worker lifecycle tests**

Test these cases with mocked repository/analyzer methods: no job, unconfigured analyzer, valid empty output, valid populated output, known retryable error, unknown error, and no overlapping `runOnce` calls.

```ts
it('claims, loads, analyzes and completes one batch', async () => {
  repository.claimNext.mockResolvedValue({ batchId: 'batch-1', sessionId: 'group' })
  repository.loadInput.mockResolvedValue(input)
  analyzer.analyze.mockResolvedValue(result)
  await worker.runOnce()
  expect(analyzer.analyze).toHaveBeenCalledWith(input)
  expect(repository.complete).toHaveBeenCalledWith('batch-1', result)
})
```

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- server/wechat/context-worker.test.ts`

Expected: FAIL because `createWechatContextWorker` is missing.

- [ ] **Step 3: Implement worker lifecycle**

Create `server/wechat/context-worker.ts` with the same `{ runOnce, start, stop }` interface as the existing analysis worker. On startup call `recoverStaleClaims`, then poll every 5 seconds. `runOnce` must:

```ts
const claim = await repository.claimNext()
if (!claim) return
if (!analyzer) return repository.markNotConfigured(claim.batchId)
const input = await repository.loadInput(claim.batchId)
if (!input) return repository.markFailure(claim.batchId, 'BATCH_INPUT_MISSING', '批次消息不可读取', false)
try {
  await repository.complete(claim.batchId, await analyzer.analyze(input))
} catch (error) {
  const safe = toSafeAnalysisError(error)
  await repository.markFailure(claim.batchId, safe.code, safe.message, safe.retryable)
}
```

- [ ] **Step 4: Wire the worker into application lifecycle**

In `server/app.ts`, add `wechatContextWorker?: Lifecycle`, start it in `onReady`, and stop it in `onClose` beside `analysisWorker`.

In `server/index.ts`, construct one shared `WechatContextRepository`, pass it into `PostgresWechatStore`, create `createWechatContextAnalyzer(config.ai)` when configured, create the worker, pass the worker to `buildApp`, and pass the same repository to the WeChat routes. Do not start the encrypted WAL poller inside the API process in this task; it remains a separately supervised process.

- [ ] **Step 5: Run worker and app tests**

Run: `npm test -- server/wechat/context-worker.test.ts server/app.test.ts`

Expected: worker tests PASS and existing app lifecycle tests remain green.

- [ ] **Step 6: Commit**

```bash
git add server/wechat/context-worker.ts server/wechat/context-worker.test.ts server/app.ts server/index.ts
git commit -m "feat: run WeChat context analysis worker"
```

## Task 7: Expose insight cards and their source threads

**Files:**
- Modify: `server/wechat/context-repository.ts`
- Modify: `server/wechat/context-repository.test.ts`
- Modify: `server/routes/wechat.ts`
- Create: `server/routes/wechat.test.ts`

- [ ] **Step 1: Write failing read and route tests**

Add repository tests for newest-first insight listing and source ordering. Create route tests with a fake store:

```ts
it('returns aggregated insights in the overview', async () => {
  const response = await app.inject({ method: 'GET', url: '/api/wechat/overview' })
  expect(response.statusCode).toBe(200)
  expect(response.json().insights[0]).toMatchObject({ kind: 'action', title: '提交材料', sourceCount: 2 })
  expect(response.json().messages).toBeUndefined()
})

it('returns the ordered source thread for one insight', async () => {
  const response = await app.inject({ method: 'GET', url: '/api/wechat/insights/insight-1' })
  expect(response.json().sources.map((source: { text: string }) => source.text)).toEqual(['先说明背景', '周五前提交'])
})
```

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- server/wechat/context-repository.test.ts server/routes/wechat.test.ts`

Expected: FAIL because insight read methods and routes are missing.

- [ ] **Step 3: Implement repository reads**

Add:

```ts
async listInsights(limit = 20): Promise<Array<{
  id: string; kind: 'action' | 'notice'; title: string; detail: string;
  group: string; createdAt: Date; sourceCount: number
}>>

async getInsight(id: string): Promise<{
  id: string; kind: 'action' | 'notice'; title: string; detail: string; group: string;
  sources: Array<{ snapshotId: string; senderId: string; sentAt: Date; text: string; locator: string }>
} | null>
```

Both queries must scope by `workspace_id`; `getInsight` orders sources by `wechat_seen_messages.sent_at`, then `local_id`.

- [ ] **Step 4: Replace raw-message overview routes**

Change `GET /api/wechat/overview` to return `{ status, lastRun, analysis, insights }`, where `analysis` contains the latest batch status/error without secrets. Replace `/api/wechat/messages/:snapshotId` with `GET /api/wechat/insights/:id`. Return `INSIGHT_NOT_FOUND` with HTTP 404 for missing IDs.

- [ ] **Step 5: Run route tests and verify GREEN**

Run: `npm test -- server/wechat/context-repository.test.ts server/routes/wechat.test.ts`

Expected: all repository read and route contract tests PASS.

- [ ] **Step 6: Commit**

```bash
git add server/wechat/context-repository.ts server/wechat/context-repository.test.ts server/routes/wechat.ts server/routes/wechat.test.ts
git commit -m "feat: expose grounded WeChat insights"
```

## Task 8: Render action and notice cards with multi-message sources

**Files:**
- Modify: `src/wechat/api.ts`
- Modify: `src/wechat/WechatMessages.tsx`
- Create: `src/wechat/WechatMessages.test.tsx`
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`
- Modify: `src/styles.css`

- [ ] **Step 1: Write failing component tests**

Create `src/wechat/WechatMessages.test.tsx`:

```tsx
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { WechatMessages } from './WechatMessages'

it('renders action and notice semantics and opens sources', () => {
  const onSource = vi.fn()
  const insights = [
    { id: 'i1', kind: 'action' as const, title: '周五前提交材料', detail: '发送最终版本', group: '测试群', createdAt: '2026-11-25T10:00:00Z', sourceCount: 2 },
    { id: 'i2', kind: 'notice' as const, title: '会议改到三点', detail: '时间已经调整', group: '测试群', createdAt: '2026-11-25T10:00:00Z', sourceCount: 1 },
  ]
  render(<WechatMessages insights={insights} onSource={onSource} />)
  expect(screen.getByText('行动')).toBeVisible()
  expect(screen.getByText('需要知道')).toBeVisible()
  fireEvent.click(screen.getAllByText(/查看来源/)[0])
  expect(onSource).toHaveBeenCalledWith(insights[0])
})
```

- [ ] **Step 2: Run component tests and verify RED**

Run: `npm test -- src/wechat/WechatMessages.test.tsx src/App.test.tsx`

Expected: FAIL because the current component accepts raw `messages`.

- [ ] **Step 3: Update frontend DTOs and API methods**

In `src/wechat/api.ts`, define `WechatInsight`, `WechatInsightSource`, and change overview to `insights: WechatInsight[]`. Replace `message(snapshotId)` with:

```ts
async insight(id: string): Promise<{
  id: string
  kind: 'action' | 'notice'
  title: string
  detail: string
  group: string
  sources: WechatInsightSource[]
}> {
  const response = await fetch(`/api/wechat/insights/${encodeURIComponent(id)}`)
  if (!response.ok) throw new Error('来源暂时无法读取')
  return response.json()
}
```

- [ ] **Step 4: Render aggregated cards and source thread**

Update `WechatMessages` to accept `insights`. Use `signal--action` for action and `signal--new` for notice. Display `行动` or `需要知道`, title, detail, group, and `查看来源 · N 条`.

In `App.tsx`, rename `openWechatEvidence` to `openWechatInsight`. Fetch `wechatApi.insight(id)` and build one evidence drawer excerpt containing ordered source blocks:

```ts
const excerpt = detail.sources.map((source) =>
  `${new Date(source.sentAt).toLocaleString('zh-CN')} · ${source.senderId || '群成员'}\n${source.text}`
).join('\n\n')
```

Use `detail.title` as the drawer title, `detail.detail` as preview, and `微信 · 群名 · N 条消息` as locator. Keep the existing drawer; do not introduce a second modal system.

- [ ] **Step 5: Update App fixtures and polling assertions**

Replace all `messages` fixtures with `insights`. Keep the existing 7-second overview refresh test, but assert one new insight card appears once and is not duplicated. Add a test that clicking `查看来源 · 2 条` fetches `/api/wechat/insights/i1` and displays both original message texts in chronological order.

- [ ] **Step 6: Add minimal styles**

Add only these focused selectors to `src/styles.css`: `.wechat-message--action`, `.wechat-message--notice`, `.wechat-message__detail`, and `.wechat-source-thread`. Reuse current typography, rails, colors, buttons, spacing, and responsive rules.

- [ ] **Step 7: Run frontend tests and build**

Run: `npm test -- src/wechat/*.test.tsx src/App.test.tsx && npm run build`

Expected: all WeChat/App tests PASS and the production build succeeds.

- [ ] **Step 8: Commit**

```bash
git add src/wechat/api.ts src/wechat/WechatMessages.tsx src/wechat/WechatMessages.test.tsx src/App.tsx src/App.test.tsx src/styles.css
git commit -m "feat: show aggregated WeChat actions and notices"
```

## Task 9: Prove the end-to-end text aggregation flow

**Files:**
- Create: `server/wechat/context-flow.test.ts`
- Modify: `docs/product-decisions.md`
- Modify: `README.md`

- [ ] **Step 1: Write the failing database-backed flow test**

Create a test that migrates a disposable test database, authorizes a synthetic group, ingests three text messages within 45 seconds, advances the injected clock beyond 60 seconds, runs one context worker cycle with a fixture analyzer, and reads the result through Fastify injection. Assert:

```ts
expect(overview.insights).toHaveLength(2)
expect(overview.insights.map((item) => item.kind)).toEqual(['action', 'notice'])
expect(actionSource.sources.map((source) => source.text)).toEqual([
  '材料还是发到群文件',
  '那我周五之前提交最终版',
])
```

Also run the same worker cycle twice and assert the insight count remains two.

- [ ] **Step 2: Run the test and verify RED for any missing integration**

Run: `npm test -- server/wechat/context-flow.test.ts`

Expected: the first run may expose missing wiring; keep changes limited to the files from Tasks 3–7 and record the exact failure before editing.

- [ ] **Step 3: Complete only the missing integration seams**

Ensure the test uses the real `PostgresWechatStore`, `WechatContextRepository`, context worker, and WeChat routes; only the model call is a fixture. Do not mock repository SQL in this test. If the environment has no test database, make the suite skip with the same explicit environment convention used by existing PostgreSQL integration tests rather than silently passing.

- [ ] **Step 4: Run the full verification suite**

Run:

```bash
npm test -- server/wechat/*.test.ts server/routes/wechat.test.ts src/wechat/*.test.tsx src/App.test.tsx
npm run build
git diff --check
```

Expected: all selected tests PASS, build succeeds, and `git diff --check` emits no output.

- [ ] **Step 5: Perform real authorized-group acceptance**

Start the API/worker and the existing separately supervised `wechat:poll`. In `知了同步测试群-20261124`, send these as separate messages within 60 seconds:

```text
材料还是发到群文件
那我周五之前提交最终版
另外，明天的会改到下午三点
```

Wait until 60 seconds after the last message, then verify:

1. The API exposes one action and one notice, not three raw cards.
2. The action cites the first two messages.
3. The notice cites the third message.
4. The frontend source drawer displays the exact original messages.
5. Reopening/restarting does not duplicate either card.

- [ ] **Step 6: Document verified behavior and honest limits**

Add a dated decision entry stating what automated and real checks passed. Explicitly retain these limits: text messages only; model output is derived; `wechat:poll` must be supervised separately; images/files remain `needs_parser`; no claim of cross-machine portability.

- [ ] **Step 7: Commit**

```bash
git add server/wechat/context-flow.test.ts docs/product-decisions.md README.md
git commit -m "test: verify WeChat context aggregation flow"
```

## Follow-up plan: images and files (not executed in this implementation)

This follow-up must start with its own design review against real WeChat media records and cache layout. Execute it in three independently testable slices:

1. **Attachment locator and status:** add stable media metadata and `pending_download | available | missing | unsupported | parsed | failed`; correlate authorized-group messages with local cache paths; hash available bytes; never search or copy unrelated conversations.
2. **Image understanding:** prefer original image, explicitly mark thumbnail fallback, run OCR first and optional vision interpretation second, save both as derived evidence tied to the original message, and feed the resulting analyzable content into the existing context batch interface.
3. **Document parsing:** support PDF, Word, Excel, PowerPoint, and text through bounded parsers; retain page/sheet/slide locators; chunk oversized content; cite both the WeChat message and exact document segment; leave encrypted or unsupported files as visible metadata without invented content.

Each slice requires real-file fixtures, size/time limits, privacy tests, missing-cache behavior, deduplication by content hash, and one authorized-group end-to-end acceptance before being called supported.
