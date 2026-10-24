# Unified Analysis and Knowledge Persistence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Store text, webpage, and RSS content as common snapshots, analyze those snapshots asynchronously, and persist user-confirmed knowledge topics with traceable sources.

**Architecture:** `information_snapshots` remains the immutable fact boundary. A common analysis repository and worker operate only on snapshot IDs; intake and RSS both create those snapshots and enqueue idempotent jobs. AI produces validated suggestions, while a separate confirmation service writes or merges durable knowledge topics.

**Tech Stack:** TypeScript, Fastify, PostgreSQL, React, Zod, Vitest, Testing Library

---

## File map

- `server/db/migrations/005_unified_analysis.sql`: analysis queues, results, RSS snapshot link, knowledge topics and source relations.
- `server/analysis/types.ts`: provider-neutral analysis contracts and statuses.
- `server/analysis/repository.ts`: atomic task claims, result persistence, retries, and status reads.
- `server/analysis/worker.ts`: provider-independent background processing.
- `server/analysis/openai-compatible.ts`: minimal structured OpenAI-compatible request and output validation.
- `server/information/repository.ts`: common snapshot creation and RSS snapshot projection.
- `server/knowledge/repository.ts`: topic queries and confirmed topic/source writes.
- `server/knowledge/service.ts`: confirmation and safe topic merge rules.
- `server/routes/analysis.ts`: snapshot status and retry endpoints.
- `server/routes/knowledge.ts`: topic list/detail and confirm endpoints.
- `src/knowledge/*`: API, hook, list and topic detail backed by server data.
- `src/intake/IntakeDrawer.tsx`: honest post-intake analysis status.
- Existing `server/ai/*` stays operational until the common path is complete, then is removed in the final migration task.

### Task 1: Add the unified persistence schema

**Files:**
- Create: `server/db/migrations/005_unified_analysis.sql`
- Modify: `server/db/schema.test.ts`

- [ ] **Step 1: Write the failing schema test**

Add assertions to `server/db/schema.test.ts`:

```ts
const unified = await readFile(join(migrationsDir, '005_unified_analysis.sql'), 'utf8')
expect(unified).toContain('create table content_analysis_jobs')
expect(unified).toContain('create table content_analyses')
expect(unified).toContain('create table knowledge_topics')
expect(unified).toContain('create table knowledge_topic_sources')
expect(unified).toContain('create table knowledge_topic_relations')
expect(unified).toContain('snapshot_id uuid references information_snapshots')
```

- [ ] **Step 2: Run the test and verify RED**

Run: `npm test -- server/db/schema.test.ts`

Expected: FAIL because `005_unified_analysis.sql` does not exist.

- [ ] **Step 3: Create the migration**

Create `server/db/migrations/005_unified_analysis.sql` with these constraints:

```sql
alter table information_sources drop constraint if exists information_sources_kind_check;
alter table information_sources add constraint information_sources_kind_check
  check (kind in ('text', 'webpage', 'file', 'rss'));

alter table rss_items add column if not exists snapshot_id uuid references information_snapshots(id);
create unique index if not exists rss_items_snapshot_id_unique on rss_items(snapshot_id) where snapshot_id is not null;

create table content_analysis_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  snapshot_id uuid not null references information_snapshots(id) on delete cascade,
  analysis_version integer not null default 1,
  status text not null default 'pending' check (status in ('pending','processing','completed','failed','not_configured','waiting_for_parser')),
  attempt_count integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  last_error_code text,
  last_error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (snapshot_id, analysis_version)
);

create table content_analyses (
  snapshot_id uuid primary key references information_snapshots(id) on delete cascade,
  analysis_version integer not null,
  summary text not null,
  categories jsonb not null default '[]'::jsonb,
  reusable boolean not null,
  topic_suggestion text,
  relation_reason text not null default '',
  evidence_refs jsonb not null default '[]'::jsonb,
  model text not null,
  completed_at timestamptz not null default now()
);

create table knowledge_topics (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null,
  title text not null,
  summary text not null,
  primary_category text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id, title)
);

create table knowledge_topic_sources (
  topic_id uuid not null references knowledge_topics(id) on delete cascade,
  snapshot_id uuid not null references information_snapshots(id) on delete cascade,
  relation_reason text not null default '',
  created_at timestamptz not null default now(),
  primary key (topic_id, snapshot_id)
);

create table knowledge_topic_relations (
  from_topic_id uuid not null references knowledge_topics(id) on delete cascade,
  to_topic_id uuid not null references knowledge_topics(id) on delete cascade,
  kind text not null check (kind in ('supports','supplements','conflicts','updates','applies_to')),
  created_at timestamptz not null default now(),
  primary key (from_topic_id, to_topic_id, kind),
  check (from_topic_id <> to_topic_id)
);
```

- [ ] **Step 4: Run schema checks**

Run: `npm test -- server/db/schema.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/db/migrations/005_unified_analysis.sql server/db/schema.test.ts
git commit -m "feat: add unified analysis and knowledge schema"
```

### Task 2: Create the common information snapshot boundary

**Files:**
- Create: `server/information/repository.ts`
- Create: `server/information/repository.test.ts`
- Modify: `server/intake/repository.ts`

- [ ] **Step 1: Write failing repository tests**

Cover two behaviors with a mocked transaction client:

```ts
it('returns the immutable snapshot and creates one pending job', async () => {
  const result = await repository.saveSnapshot(input)
  expect(result).toMatchObject({ snapshotId: 'snapshot-1', created: true })
  expect(query).toHaveBeenCalledWith(expect.stringContaining('insert into content_analysis_jobs'), ['default', 'snapshot-1'])
})

it('marks a binary-only file as waiting for parser', async () => {
  await repository.enqueueSnapshot('snapshot-2', false)
  expect(query).toHaveBeenCalledWith(expect.stringContaining("'waiting_for_parser'"), ['default', 'snapshot-2'])
})
```

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- server/information/repository.test.ts`

Expected: FAIL because the common repository does not exist.

- [ ] **Step 3: Implement the focused repository**

Define the public contract in `server/information/repository.ts`:

```ts
export interface StoredSnapshot {
  sourceId: string
  documentId: string
  snapshotId: string
  created: boolean
}

export class InformationRepository {
  constructor(readonly pool: Pool, readonly workspaceId = 'default') {}
  saveSnapshot(input: SnapshotInput): Promise<StoredSnapshot>
  enqueueSnapshot(snapshotId: string, analyzable: boolean, target?: Queryable): Promise<void>
  saveRssSnapshot(target: Queryable, input: RssSnapshotInput): Promise<StoredSnapshot>
}
```

Move the current source/document/snapshot/evidence transaction from `IntakeRepository` into `InformationRepository`. After a newly created snapshot is known, call `enqueueSnapshot(snapshotId, Boolean(input.contentText.trim()), client)`. Use `on conflict (snapshot_id, analysis_version) do nothing` so duplicate imports do not create duplicate jobs. Keep `IntakeRepository` as a thin compatibility export or update its callers in the same step.

Move `SnapshotInput` into this file and allow `kind: 'text' | 'webpage' | 'file' | 'rss'`; update intake imports to use the common type rather than importing from the old repository.

- [ ] **Step 4: Run focused and intake tests**

Run: `npm test -- server/information/repository.test.ts server/intake/repository.test.ts server/intake/service.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/information server/intake/repository.ts server/intake/repository.test.ts
git commit -m "feat: enqueue analysis from information snapshots"
```

### Task 3: Define and validate the low-entropy AI contract

**Files:**
- Create: `server/analysis/types.ts`
- Create: `server/analysis/openai-compatible.ts`
- Create: `server/analysis/openai-compatible.test.ts`

- [ ] **Step 1: Write failing analyzer tests**

```ts
it('accepts a concise grounded suggestion', async () => {
  const analyzer = createOpenAiCompatibleAnalyzer(config, async () => response(JSON.stringify({
    summary: '内容说明了信息变化检测的稳定做法。',
    categories: ['信息管理'],
    reusable: true,
    topicSuggestion: '信息变化检测',
    relationReason: '补充了去重与证据保留方法',
    evidenceRefs: [{ start: 0, end: 12 }],
  })))
  await expect(analyzer.analyze(input)).resolves.toMatchObject({ reusable: true, model: 'test-model' })
})

it.each([
  { summary: 'x'.repeat(121) },
  { categories: Array.from({ length: 6 }, (_, index) => String(index)) },
  { evidenceRefs: [{ start: -1, end: 4 }] },
])('rejects invalid or attention-heavy output', async (invalid) => {
  const analyzer = createOpenAiCompatibleAnalyzer(config, async () => response(JSON.stringify({ ...valid, ...invalid })))
  await expect(analyzer.analyze(input)).rejects.toMatchObject({ code: 'INVALID_MODEL_OUTPUT' })
})
```

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- server/analysis/openai-compatible.test.ts`

Expected: FAIL because the unified analyzer is missing.

- [ ] **Step 3: Implement types and strict validation**

Use this contract:

```ts
export interface SnapshotAnalysisInput { snapshotId: string; title: string; contentText: string }
export interface SnapshotAnalysisResult {
  summary: string
  categories: string[]
  reusable: boolean
  topicSuggestion: string | null
  relationReason: string
  evidenceRefs: Array<{ start: number; end: number }>
  model: string
}
export interface SnapshotAnalyzer { analyze(input: SnapshotAnalysisInput): Promise<SnapshotAnalysisResult> }
```

The Zod result schema must cap summary at 120 Chinese characters, categories at 3 entries of 20 characters, topic suggestion at 40 characters, relation reason at 80 characters, and evidence offsets within the submitted content. The system prompt must explicitly prohibit advice, extrapolation and facts absent from the source.

- [ ] **Step 4: Run analyzer tests**

Run: `npm test -- server/analysis/openai-compatible.test.ts`

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/analysis/types.ts server/analysis/openai-compatible.ts server/analysis/openai-compatible.test.ts
git commit -m "feat: define grounded snapshot analysis contract"
```

### Task 4: Add the generic analysis repository and worker

**Files:**
- Create: `server/analysis/repository.ts`
- Create: `server/analysis/repository.test.ts`
- Create: `server/analysis/worker.ts`
- Create: `server/analysis/worker.test.ts`

- [ ] **Step 1: Write failing queue tests**

Test that `claimNext()` selects one due job with `for update ... skip locked`, joins through snapshot and document, and changes it to `processing`. Test that `markCompleted()` writes `content_analyses` and marks the job complete in one transaction. Test retry delay and the three-attempt ceiling.

```ts
expect(query.mock.calls[1][0]).toContain('for update of j skip locked limit 1')
expect(job).toMatchObject({ snapshotId: 'snapshot-1', contentText: '正文' })
await repository.markFailure('job-1', 'AI_RATE_LIMITED', '模型请求受限', true)
expect(query).toHaveBeenCalledWith(expect.stringContaining('attempt_count < 3'), expect.any(Array))
```

- [ ] **Step 2: Write failing worker tests**

```ts
it('stores a validated result', async () => {
  await worker.runOnce()
  expect(analyzer.analyze).toHaveBeenCalledWith(expect.objectContaining({ snapshotId: 'snapshot-1' }))
  expect(repository.markCompleted).toHaveBeenCalledWith('job-1', result)
})

it('keeps an unconfigured task recoverable', async () => {
  await createAnalysisWorker({ repository, analyzer: null, intervalMs: 1000 }).runOnce()
  expect(repository.markNotConfigured).toHaveBeenCalledWith('job-1')
})
```

- [ ] **Step 3: Run tests and verify RED**

Run: `npm test -- server/analysis/repository.test.ts server/analysis/worker.test.ts`

Expected: FAIL because repository and worker are missing.

- [ ] **Step 4: Implement queue and worker**

Expose only:

```ts
claimNext(): Promise<AnalysisJob | null>
markCompleted(jobId: string, result: SnapshotAnalysisResult): Promise<void>
markFailure(jobId: string, code: string, message: string, retryable: boolean): Promise<void>
markNotConfigured(jobId: string): Promise<void>
requeueSnapshot(snapshotId: string): Promise<boolean>
getSnapshotAnalysis(snapshotId: string): Promise<SnapshotAnalysisView | null>
```

The worker must retain the existing single-run guard and timer lifecycle. It must never include API keys, request bodies or raw provider errors in persisted errors.

- [ ] **Step 5: Run focused tests**

Run: `npm test -- server/analysis/repository.test.ts server/analysis/worker.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/analysis/repository.ts server/analysis/repository.test.ts server/analysis/worker.ts server/analysis/worker.test.ts
git commit -m "feat: process unified snapshot analysis jobs"
```

### Task 5: Project RSS items into common snapshots

**Files:**
- Modify: `server/rss/repository.ts`
- Modify: `server/rss/ingest.ts`
- Modify: `server/rss/ingest.test.ts`
- Modify: `server/rss/rss-flow.test.ts`

- [ ] **Step 1: Write failing RSS projection tests**

Add database-backed assertions after initial insert and revision:

```ts
const snapshots = await pool!.query(`select s.content_text, j.status
  from rss_items i join information_snapshots s on s.id=i.snapshot_id
  join content_analysis_jobs j on j.snapshot_id=s.id
  where i.source_id=$1 order by s.captured_at`, [source.id])
expect(snapshots.rows).toHaveLength(4)
expect(snapshots.rows[0]).toMatchObject({ status: 'pending' })
```

For an updated RSS item, assert a new snapshot is linked and the old snapshot remains unchanged.

- [ ] **Step 2: Run tests and verify RED**

Run: `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/zhiliao_test npm test -- server/rss/ingest.test.ts`

Expected: FAIL because RSS items have no standard snapshot.

- [ ] **Step 3: Inject `InformationRepository` into RSS ingestion**

Extend the service dependency:

```ts
interface Dependencies {
  repository: RssRepository
  fetchFeed: FeedFetcher
  information: Pick<InformationRepository, 'saveRssSnapshot'>
}
```

Within the existing RSS transaction, save a source/document/snapshot/evidence projection using stable keys `rss-source:${sourceId}` and `rss-item:${externalId}`. Set `rss_items.snapshot_id` to the returned snapshot. Use title plus summary as `contentText`; do not fetch article bodies in this task.

- [ ] **Step 4: Remove RSS-specific job creation only after projection passes**

Delete writes to `rss_item_analysis` from `insertItem()` and `updateItem()`. Do not drop the old table yet; keeping it makes rollback and comparison possible until Task 9.

- [ ] **Step 5: Run RSS and intake tests**

Run: `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/zhiliao_test npm test -- server/rss/ingest.test.ts server/rss/rss-flow.test.ts server/intake/service.test.ts`

Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add server/rss/repository.ts server/rss/ingest.ts server/rss/ingest.test.ts server/rss/rss-flow.test.ts
git commit -m "feat: analyze RSS through common snapshots"
```

### Task 6: Expose analysis status without blocking intake

**Files:**
- Create: `server/routes/analysis.ts`
- Create: `server/routes/analysis.test.ts`
- Modify: `server/routes/intake.ts`
- Modify: `server/routes/intake.test.ts`
- Modify: `server/app.ts`
- Modify: `server/index.ts`
- Modify: `src/intake/types.ts`
- Modify: `src/intake/IntakeDrawer.tsx`
- Modify: `src/intake/IntakeDrawer.test.tsx`

- [ ] **Step 1: Write failing route tests**

```ts
expect((await app.inject({ method: 'GET', url: '/api/analysis/snapshot-1' })).json()).toEqual({
  snapshotId: 'snapshot-1', status: 'pending', analysis: null,
})
expect((await app.inject({ method: 'POST', url: '/api/analysis/snapshot-1/retry' })).statusCode).toBe(202)
```

Assert intake still returns `201` when the analyzer is absent and includes `analysisStatus: 'pending'` for text/web or `waiting_for_parser` for binary files.

- [ ] **Step 2: Run route tests and verify RED**

Run: `npm test -- server/routes/analysis.test.ts server/routes/intake.test.ts`

Expected: FAIL because common analysis routes/status are missing.

- [ ] **Step 3: Implement routes and application wiring**

Register:

```ts
GET  /api/analysis/:snapshotId
POST /api/analysis/:snapshotId/retry
```

Construct `InformationRepository`, `AnalysisRepository`, unified analyzer and unified worker once in `server/index.ts`. Start and stop the worker through existing app lifecycle hooks. Intake response status comes from the created job, not from a synchronous AI call.

- [ ] **Step 4: Write failing drawer status tests**

```ts
expect(await screen.findByText('已保存 · 正在分析')).toBeVisible()
expect(await screen.findByText('已保存 · 等待解析')).toBeVisible()
```

- [ ] **Step 5: Implement concise intake feedback**

Add `analysisStatus` to `IntakeResult`. Keep the current success view, changing only the short result label. Do not add model names, queues or retry counts to the main drawer.

- [ ] **Step 6: Run focused tests**

Run: `npm test -- server/routes/analysis.test.ts server/routes/intake.test.ts src/intake/IntakeDrawer.test.tsx`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add server/routes/analysis.ts server/routes/analysis.test.ts server/routes/intake.ts server/routes/intake.test.ts server/app.ts server/index.ts src/intake
git commit -m "feat: expose background analysis state"
```

### Task 7: Persist user-confirmed knowledge topics

**Files:**
- Create: `server/knowledge/types.ts`
- Create: `server/knowledge/repository.ts`
- Create: `server/knowledge/repository.test.ts`
- Create: `server/knowledge/service.ts`
- Create: `server/knowledge/service.test.ts`
- Create: `server/routes/knowledge.ts`
- Create: `server/routes/knowledge.test.ts`
- Modify: `server/app.ts`
- Modify: `server/index.ts`

- [ ] **Step 1: Write failing knowledge service tests**

```ts
it('does not persist a suggestion before confirmation', async () => {
  await service.getSuggestion('snapshot-1')
  expect(repository.upsertConfirmedTopic).not.toHaveBeenCalled()
})

it('merges a confirmed snapshot into the suggested topic idempotently', async () => {
  const first = await service.confirm({ snapshotId: 'snapshot-1' })
  const second = await service.confirm({ snapshotId: 'snapshot-1' })
  expect(second.id).toBe(first.id)
  expect(repository.countTopicSources(first.id)).resolves.toBe(1)
})
```

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- server/knowledge/service.test.ts server/knowledge/repository.test.ts`

Expected: FAIL because the knowledge layer is missing.

- [ ] **Step 3: Implement repository and service**

Expose:

```ts
listTopics(): Promise<KnowledgeTopicSummary[]>
getTopic(id: string): Promise<KnowledgeTopicDetail | null>
getSuggestion(snapshotId: string): Promise<KnowledgeSuggestion | null>
confirm(input: { snapshotId: string; topicId?: string }): Promise<KnowledgeTopicDetail>
```

`confirm()` must require a completed analysis with `reusable=true`. If `topicId` is supplied, verify it belongs to the same workspace. Otherwise use the suggested title with the unique `(workspace_id,title)` constraint. Insert the topic/source relation with `on conflict do nothing`. Update one topic summary only from confirmed source analyses; never copy full source text.

- [ ] **Step 4: Write failing route tests**

```ts
expect((await app.inject({ method: 'GET', url: '/api/knowledge/topics' })).json()).toEqual({ topics })
expect((await app.inject({ method: 'POST', url: '/api/knowledge/confirm', payload: { snapshotId: 'snapshot-1' } })).statusCode).toBe(201)
expect((await app.inject({ method: 'POST', url: '/api/knowledge/confirm', payload: { snapshotId: 'unreviewed' } })).statusCode).toBe(409)
```

- [ ] **Step 5: Implement and register routes**

Register:

```ts
GET  /api/knowledge/topics
GET  /api/knowledge/topics/:id
GET  /api/knowledge/suggestions/:snapshotId
POST /api/knowledge/confirm
```

Return `404` for missing snapshots/topics and `409 ANALYSIS_NOT_READY` when confirmation is premature.

- [ ] **Step 6: Run knowledge tests**

Run: `npm test -- server/knowledge server/routes/knowledge.test.ts`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add server/knowledge server/routes/knowledge.ts server/routes/knowledge.test.ts server/app.ts server/index.ts
git commit -m "feat: persist confirmed knowledge topics"
```

### Task 8: Replace the demo knowledge write/read path

**Files:**
- Create: `src/knowledge/types.ts`
- Create: `src/knowledge/api.ts`
- Create: `src/knowledge/api.test.ts`
- Create: `src/knowledge/useKnowledge.ts`
- Create: `src/knowledge/KnowledgeView.tsx`
- Create: `src/knowledge/KnowledgeView.test.tsx`
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`
- Modify: `src/styles.css`

- [ ] **Step 1: Write failing API tests**

```ts
await api.listTopics()
expect(request).toHaveBeenCalledWith('/api/knowledge/topics')
await api.confirm('snapshot-1')
expect(request).toHaveBeenCalledWith('/api/knowledge/confirm', expect.objectContaining({ method: 'POST' }))
```

- [ ] **Step 2: Run API tests and verify RED**

Run: `npm test -- src/knowledge/api.test.ts`

Expected: FAIL because the client module is missing.

- [ ] **Step 3: Implement typed client and hook**

Define `KnowledgeTopicSummary`, `KnowledgeTopicDetail` and `KnowledgeSource`. The hook exposes `load()`, `select(id)`, `confirm(snapshotId, topicId?)`, `topics`, `selected`, `loading`, and a short `error` string.

- [ ] **Step 4: Write failing component tests**

```ts
expect(await screen.findByText('信息变化检测')).toBeVisible()
await user.click(screen.getByText('信息变化检测'))
expect(await screen.findByText('2 个来源')).toBeVisible()
expect(screen.queryByText('技术错误')).not.toBeInTheDocument()
```

Add an App test proving “保存相关知识” calls the confirmation API and survives a remount by loading the persisted topic from the API fixture.

- [ ] **Step 5: Extract and implement `KnowledgeView`**

Move the current large `KnowledgeView` out of `src/App.tsx`. Preserve the existing single-column visual hierarchy: category, topic, one summary, folded sources/history/relations. Replace `initialKnowledge` state and `createKnowledgeItem()` writes with the hook. Keep demo fallback data out of the production path.

- [ ] **Step 6: Run frontend tests**

Run: `npm test -- src/knowledge src/App.test.tsx`

Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/knowledge src/App.tsx src/App.test.tsx src/styles.css
git commit -m "feat: read and confirm persistent knowledge"
```

### Task 9: Retire the RSS-only analyzer and verify the complete flow

**Files:**
- Delete: `server/ai/repository.ts`
- Delete: `server/ai/worker.ts`
- Delete: `server/ai/openai-compatible.ts`
- Delete: superseded tests under `server/ai/`
- Modify: `server/routes/ai.ts`
- Modify: `server/routes/ai.test.ts`
- Modify: `server/rss/repository.ts`
- Modify: `server/rss/rss-flow.test.ts`
- Modify: `README.md`
- Modify: `docs/product-decisions.md`

- [ ] **Step 1: Update the end-to-end database test first**

Change `server/rss/rss-flow.test.ts` to prove:

```ts
// RSS item creates a common snapshot and job.
// Unified worker completes its analysis.
// No knowledge topic exists before confirmation.
// POST /api/knowledge/confirm creates one topic with clickable evidence.
// Repeating confirmation does not duplicate the topic source.
```

- [ ] **Step 2: Run the flow test and verify RED**

Run: `TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/zhiliao_test npm test -- server/rss/rss-flow.test.ts`

Expected: FAIL while old RSS-only analysis references remain.

- [ ] **Step 3: Remove superseded code and preserve public compatibility**

Keep `GET /api/ai/status` as a compatibility endpoint reporting the unified worker configuration. Redirect `POST /api/rss/items/:id/analyze` internally by resolving the RSS item's `snapshot_id` and calling `requeueSnapshot()`. Remove all runtime reads/writes to `rss_item_analysis`; do not drop the table in this release so existing installations remain rollback-safe.

- [ ] **Step 4: Update documentation**

README must state exactly:

```text
文字、网页和 RSS 会先保存原文与证据，再进入后台分析。PDF、图片和音频当前只保存，等待解析能力。分析结果只形成知识建议；用户点击“保存相关知识”后才进入知识库。
```

Append a concise decision row recording that RSS now uses the common snapshot analysis path.

- [ ] **Step 5: Run the complete automated verification**

Run:

```bash
npm test
npm run lint
./node_modules/.bin/tsc -p tsconfig.app.json --noEmit --composite false
./node_modules/.bin/tsc -p tsconfig.node.json --noEmit --composite false
npm run build
git diff --check
```

Expected: all commands exit 0; database suites may be skipped only when `TEST_DATABASE_URL` is absent, so also run the next step with PostgreSQL.

- [ ] **Step 6: Run the real database acceptance flow**

Run:

```bash
docker compose up -d db
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/zhiliao npm run db:migrate
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/zhiliao_test npm test -- server/db/schema.test.ts server/rss/rss-flow.test.ts
```

Expected: migration and both suites PASS.

- [ ] **Step 7: Perform the browser acceptance check**

Run `npm run dev:setup`, open `http://127.0.0.1:5173`, and verify:

1. Paste plain text: the drawer immediately says saved and analyzing.
2. Paste a public webpage: its snapshot and source can be reopened.
3. Upload an image: it says saved and waiting for parsing; no AI request is made.
4. Open a completed analysis: a concise knowledge suggestion appears.
5. Before confirmation, the knowledge topic is absent.
6. Click “保存相关知识”: the topic appears once and remains after refresh.
7. Open its source: the shared evidence viewer reaches the original snapshot.

- [ ] **Step 8: Commit**

```bash
git add server src README.md docs/product-decisions.md
git commit -m "feat: complete unified analysis and knowledge flow"
```
