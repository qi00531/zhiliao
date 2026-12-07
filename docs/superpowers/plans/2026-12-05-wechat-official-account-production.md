# WeChat Official Account Local Monitoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a production local connector that lets users select locally recognized WeChat official accounts, baselines at selection time, continuously stores every later article notification as source metadata, and shows only goal-relevant title-level insights on the main screen.

**Architecture:** A new `server/wechat/official-account/` module shares only the existing read-only snapshot and Windows helper boundaries with group-chat sync. It decodes `biz_message_*.db` records into normalized account/article candidates, persists selection, cursors, articles and information snapshots atomically, then runs a separate title-only relevance worker. API and UI expose compact connection status, account selection, complete article history and traceable insights; group-chat sync remains independently recoverable.

**Tech Stack:** TypeScript, Node.js `node:sqlite` and Zstandard, PostgreSQL, Fastify, Zod, OpenAI-compatible chat completions, React/Vite, Vitest/Testing Library.

---

## Confirmed storage contract

The implementation must use the contract verified on 2026-12-05, not infer a different one:

- databases: `db_storage/message/biz_message_<n>.db`;
- account map: `Name2Id.user_name`, table `Msg_<md5(user_name)>`;
- relevant notification type: `local_type = 21474836529`;
- payload: decimal byte CSV in `message_content` → bytes → Zstandard → XML;
- article nodes: `mmreader/category/item`, one notification may contain 1–8 items;
- fields: `title`, `url`, `pub_time`; notification row provides `server_id`, `local_id`, `create_time`;
- account display name: existing contact DB mapping by stable username;
- article ID: `__biz + mid + idx` from a validated `mp.weixin.qq.com` URL;
- URL handling: accept HTTP or HTTPS only after exact-host validation, emit HTTPS, retain identity/check parameters and remove tracking parameters such as `scene` and `xtrack`.

## File map

- `server/wechat/official-account/types.ts`: normalized account, notification, article and cursor contracts.
- `server/wechat/official-account/url.ts`: strict URL validation, canonicalization and stable article ID.
- `server/wechat/official-account/parser.ts`: SQLite mapping and decimal-CSV/Zstd/XML parsing.
- `server/wechat/official-account/snapshot.ts`: official-account DB discovery, copying, decrypting and cleanup.
- `server/wechat/official-account/repository.ts`: account selection, baseline/cursor, article transaction, history and insight persistence.
- `server/wechat/official-account/sync.ts`: baseline and subsequent incremental scan orchestration.
- `server/wechat/official-account/poller.ts`: 10–30 second non-overlapping loop and safe lifecycle.
- `server/wechat/official-account/analyzer.ts`: title-only goal relevance and grounded aggregation.
- `server/wechat/official-account/worker.ts`: recoverable title-analysis worker.
- `server/db/migrations/022_wechat_official_accounts.sql`: connector schema.
- `server/routes/wechat-official-accounts.ts`: status, accounts, selection, articles and insights API.
- `server/app.ts`, `server/index.ts`, `server/wechat/config.ts`, `package.json`: dependency wiring and local poll command.
- `src/wechat-official/*`: API, hook, settings/selection, source history and insight cards.
- `src/App.tsx`, `src/styles.css`: minimal integration with existing settings, source drawer and main feed.
- `docs/product-decisions.md`, `README.md`: operational and validation evidence.

### Task 1: Freeze URL and payload parsing with anonymous real-shape fixtures

**Files:**
- Create: `server/wechat/official-account/types.ts`
- Create: `server/wechat/official-account/url.ts`
- Create: `server/wechat/official-account/url.test.ts`
- Create: `server/wechat/official-account/parser.ts`
- Create: `server/wechat/official-account/parser.test.ts`

- [ ] **Step 1: Define the normalized contracts**

Create `types.ts`:

```ts
export interface OfficialAccountCandidate {
  accountId: string
  displayName: string
  hasMessageTable: boolean
}

export interface OfficialAccountArticle {
  articleId: string
  accountId: string
  notificationId: string
  position: number
  title: string
  sourceUrl: string
  publishedAt: Date
  receivedAt: Date
  sourceTable: string
  sourceLocalId: number
}

export interface OfficialAccountCursor {
  receivedAtSeconds: number
  localId: number
}

export interface OfficialAccountNotification {
  accountId: string
  notificationId: string
  receivedAt: Date
  sourceTable: string
  sourceLocalId: number
  articles: OfficialAccountArticle[]
}
```

- [ ] **Step 2: Write failing URL tests**

Cover:

```ts
expect(normalizeOfficialArticleUrl('http://mp.weixin.qq.com/s?__biz=B&mid=10&idx=2&sn=S&scene=1&xtrack=2'))
  .toEqual({
    articleId: 'B:10:2',
    url: 'https://mp.weixin.qq.com/s?__biz=B&mid=10&idx=2&sn=S',
    checksum: null,
  })
expect(() => normalizeOfficialArticleUrl('https://mp.weixin.qq.com.evil.test/s?__biz=B&mid=10&idx=1'))
  .toThrow('invalid_official_article_host')
expect(() => normalizeOfficialArticleUrl('https://mp.weixin.qq.com/s?mid=10&idx=1'))
  .toThrow('missing_official_article_identity')
```

Also cover credentials, fragments, duplicate identity parameters, non-HTTP protocols, `chksm`, parameter-order independence and URL-encoded values.

- [ ] **Step 3: Run URL tests and verify RED**

Run: `npm test -- server/wechat/official-account/url.test.ts`

Expected: FAIL because the URL module does not exist.

- [ ] **Step 4: Implement strict canonicalization**

Export:

```ts
export function normalizeOfficialArticleUrl(raw: string): {
  articleId: string
  url: string
  checksum: string | null
}
```

Require exact hostname `mp.weixin.qq.com`, pathname `/s`, no credentials, and exactly one non-empty `__biz`, `mid`, `idx`. Force `https:`, remove the fragment and all parameters except `__biz`, `mid`, `idx`, `sn`, `chksm`, then sort parameters in that order. Use decoded identity values joined with `:` as `articleId`.

- [ ] **Step 5: Write failing parser tests with generated decimal-Zstd XML**

Build an inline fixture with two `<item>` nodes and convert it with:

```ts
const payload = [...zstdCompressSync(Buffer.from(xml))].join(',')
```

Assert `decodeOfficialAccountPayload(payload)` returns two articles in source order, maps `pub_time` to `Date`, normalizes both URLs, and never returns cover, digest, author or raw XML. Add cases for malformed CSV, out-of-range bytes, invalid Zstd, missing title, invalid time, unsupported host and one invalid child among valid siblings. The whole notification must be rejected if any child cannot be safely identified; do not silently drop a child and claim completeness.

- [ ] **Step 6: Run parser tests and verify RED**

Run: `npm test -- server/wechat/official-account/parser.test.ts`

Expected: FAIL because the parser module does not exist.

- [ ] **Step 7: Implement the minimal parser**

Use `fast-xml-parser` with attributes ignored and values kept as strings. Reject payloads over 4 MiB after decompression, arrays over 20 items, titles over 500 characters, invalid timestamps, duplicate positions and unsupported URLs. Export:

```ts
export function decodeOfficialAccountPayload(input: {
  accountId: string
  notificationId: string
  receivedAtSeconds: number
  sourceTable: string
  sourceLocalId: number
  messageContent: unknown
}): OfficialAccountNotification
```

- [ ] **Step 8: Run parser tests and commit**

Run:

```bash
npm test -- server/wechat/official-account/url.test.ts server/wechat/official-account/parser.test.ts
git add server/wechat/official-account
git commit -m "feat: parse WeChat official account articles"
```

### Task 2: Add isolated official-account snapshot and reader support

**Files:**
- Modify: `server/wechat/snapshot.ts`
- Modify: `server/wechat/snapshot.test.ts`
- Create: `server/wechat/official-account/snapshot.ts`
- Create: `server/wechat/official-account/snapshot.test.ts`
- Create: `server/wechat/official-account/reader.ts`
- Create: `server/wechat/official-account/reader.test.ts`

- [ ] **Step 1: Write failing discovery tests**

Assert only numbered `biz_message_<n>.db` files are selected in numeric order; exclude `biz_message_fts.db`, ordinary `message_0.db` and resource DBs; fail closed if none exist.

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- server/wechat/snapshot.test.ts server/wechat/official-account/snapshot.test.ts`

Expected: FAIL because official-account database resolution is missing.

- [ ] **Step 3: Implement snapshot preparation**

Add `resolveWechatOfficialAccountDatabaseSet(accountDirectory): { contact: string; bizMessages: string[] }`. Implement:

```ts
export async function prepareOfficialAccountSnapshot(options: {
  accountDirectory: string
  decryptor: WechatDecryptor
}): Promise<{
  contactDatabasePath: string
  bizDatabasePaths: string[]
  decryptMode: 'full' | 'incremental'
  walFrames: number
  walCommitted: number
  cleanup(): Promise<void>
}>
```

Copy each DB with sidecars using `copyWechatSnapshot`, decrypt through the existing helper, validate every output with `quick_check`, and delete every encrypted/plain directory on failure or `cleanup`. Do not change `pollWechatOnce` or the group-chat database set.

- [ ] **Step 4: Write failing reader tests**

Create SQLite fixtures containing `Name2Id`, `Msg_<md5(username)>`, supported and unsupported message types, multiple accounts, duplicate server IDs and cursors. Assert:

- account discovery returns stable IDs plus contact display names;
- only `is_session=1` rows with an existing message table are selectable;
- `server_id` is cast to text before JavaScript conversion;
- reads are ordered by `create_time, local_id`;
- a five-minute overlap includes late rows but stable article IDs deduplicate later;
- unsupported message types are counted, not parsed.

- [ ] **Step 5: Implement reader APIs**

Export:

```ts
export function listOfficialAccounts(contactDb: string, bizDbs: string[]): OfficialAccountCandidate[]
export function readOfficialNotifications(options: {
  bizDbs: string[]
  accountIds: string[]
  cursors: Map<string, OfficialAccountCursor>
  lookbackSeconds: number
  limit: number
}): { notifications: OfficialAccountNotification[]; nextCursors: Map<string, OfficialAccountCursor>; skipped: number }
```

Use `messageTableName(accountId)` and only parse `local_type=21474836529`. Cursor calculations operate on notification rows, not child articles.

- [ ] **Step 6: Verify and commit**

```bash
npm test -- server/wechat/snapshot.test.ts server/wechat/official-account
git add server/wechat/snapshot.ts server/wechat/snapshot.test.ts server/wechat/official-account
git commit -m "feat: read WeChat official account databases"
```

### Task 3: Persist account selection, baselines, articles and title batches

**Files:**
- Create: `server/db/migrations/022_wechat_official_accounts.sql`
- Modify: `server/wechat/migrations.test.ts`
- Create: `server/wechat/official-account/repository.ts`
- Create: `server/wechat/official-account/repository.test.ts`
- Modify: `server/information/repository.ts`
- Modify: `server/information/repository.test.ts`

- [ ] **Step 1: Write migration assertions**

Require these tables and constraints:

```text
wechat_official_accounts
  unique(workspace_id, account_id), selected, display_name,
  baseline_time, baseline_local_id, selected_at, updated_at
wechat_official_sync_state
  primary key(workspace_id, account_id), cursor_time, cursor_local_id,
  last_polled_at, last_error
wechat_official_articles
  unique(workspace_id, account_id, article_id), snapshot_id unique,
  notification_id, position, title, source_url, published_at,
  received_at, source_table, source_local_id
wechat_official_batches
wechat_official_batch_articles
wechat_official_insights
wechat_official_insight_sources
wechat_official_poll_runs
```

Batch statuses are `open|processing|completed|retryable|not_configured|failed`; one open batch exists per workspace; insight kind is `notice` only.

- [ ] **Step 2: Run migration test and verify RED**

Run: `npm test -- server/wechat/migrations.test.ts`

Expected: FAIL because migration 022 is absent.

- [ ] **Step 3: Write the migration and repository contract tests**

Repository tests must prove:

- discovery upserts names but never auto-selects;
- selecting an account and its current cursor occurs in one transaction;
- deselect preserves articles and resets no historical data;
- reselect establishes a new baseline;
- article insert, information snapshot, seen identity and cursor advance are atomic;
- duplicate `articleId` does not create a second article/snapshot/batch membership;
- one notification with two articles stores both positions;
- AI failure cannot roll back article storage;
- list history returns every stored article, selected or later deselected.

- [ ] **Step 4: Add a transaction-safe metadata snapshot**

Add a thin `saveSnapshotInTransaction(..., { enqueueAnalysis: false })` call using:

```ts
{
  kind: 'wechat',
  canonicalKey: `wechat-official:${accountId}`,
  stableKey: `article:${articleId}`,
  title,
  mimeType: 'application/vnd.zhiliao.wechat-official-article+json',
  contentText: JSON.stringify({ account: displayName, title, publishedAt, sourceUrl }),
  contentBytes: null,
  contentSha256: sha256(JSON.stringify({ accountId, articleId, title, publishedAt, sourceUrl })),
  sourceUrl,
  locator: `微信公众号 · ${displayName}`,
  excerpt: title,
}
```

The JSON contains metadata only, never raw XML, cover, payload or keys.

- [ ] **Step 5: Implement repository methods**

Provide `upsertDiscoveredAccounts`, `listAccounts`, `setSelected`, `getSelectedWithCursors`, `ingestNotifications`, `recordPoll`, `latestStatus`, `listArticles`, `claimBatch`, `loadBatchInput`, `completeBatch`, `markBatchFailure`, `recoverStaleBatches`, `listInsights`, and `getInsight`.

Use a 60-second quiet window and freeze at most 50 current articles. Include up to 30 minutes of prior titles as context, but insight sources must reference at least one current article.

- [ ] **Step 6: Verify with PostgreSQL and commit**

```bash
TEST_DATABASE_URL="$DATABASE_URL" npm test -- server/wechat/migrations.test.ts server/wechat/official-account/repository.test.ts server/information/repository.test.ts
git add server/db/migrations/022_wechat_official_accounts.sql server/wechat/migrations.test.ts server/wechat/official-account/repository.ts server/wechat/official-account/repository.test.ts server/information/repository.ts server/information/repository.test.ts
git commit -m "feat: persist WeChat official account updates"
```

### Task 4: Implement baseline and continuous synchronization

**Files:**
- Create: `server/wechat/official-account/sync.ts`
- Create: `server/wechat/official-account/sync.test.ts`
- Create: `server/wechat/official-account/poller.ts`
- Create: `server/wechat/official-account/poller.test.ts`
- Modify: `server/wechat/config.ts`
- Modify: `server/wechat/config.test.ts`
- Create: `server/wechat/official-account/cli.ts`
- Modify: `package.json`

- [ ] **Step 1: Write failing sync tests**

Cover first discovery with no selected accounts, selection-time baseline, one later two-article notification, duplicate poll, restart, late row inside overlap, row before baseline, deselect/reselect, parser rejection, snapshot failure, DB transaction failure and independent group-chat operation.

Assert cursor advances only after all valid child articles commit. A malformed child makes the notification retryable and leaves the cursor unchanged.

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- server/wechat/official-account/sync.test.ts`

Expected: FAIL because sync does not exist.

- [ ] **Step 3: Implement one poll**

Export:

```ts
export async function syncOfficialAccountsOnce(options: {
  prepare(): Promise<PreparedOfficialAccountSnapshot>
  repository: OfficialAccountRepository
  now?: () => Date
  lookbackSeconds?: number
  limit?: number
}): Promise<OfficialAccountSyncOutcome>
```

Always refresh discovered accounts. If none are selected, return `awaiting_selection` without importing history. For selected accounts, use stored selection baselines/cursors, read notifications, persist articles and cursor atomically, record safe counts, and always call `cleanup` in `finally`.

- [ ] **Step 4: Implement a non-overlapping poller and config**

Add `WECHAT_OFFICIAL_POLL_INTERVAL_MS`, integer 10,000–30,000, default 15,000. The loop schedules from completion, never overlaps, handles abort, and records safe error codes. Add:

```json
"wechat:official-account:once": "node --env-file=.env --import tsx server/wechat/official-account/cli.ts",
"wechat:official-account:poll": "node --env-file=.env --import tsx server/wechat/official-account/cli.ts --loop"
```

CLI logs status, counts, delay and decrypt mode only; never account names, titles, URLs, paths or payloads.

- [ ] **Step 5: Verify and commit**

```bash
npm test -- server/wechat/official-account/sync.test.ts server/wechat/official-account/poller.test.ts server/wechat/config.test.ts
git add server/wechat/official-account server/wechat/config.ts server/wechat/config.test.ts package.json
git commit -m "feat: sync selected WeChat official accounts"
```

### Task 5: Add grounded title-only goal relevance analysis

**Files:**
- Create: `server/wechat/official-account/analyzer.ts`
- Create: `server/wechat/official-account/analyzer.test.ts`
- Create: `server/wechat/official-account/worker.ts`
- Create: `server/wechat/official-account/worker.test.ts`
- Modify: `server/goals/repository.ts`
- Modify: `server/goals/repository.test.ts`

- [ ] **Step 1: Expose active goal titles**

Add `listActiveGoalTitles(): Promise<Array<{ id: string; title: string }>>`, scoped by workspace and status `active`. Test no cross-workspace leakage.

- [ ] **Step 2: Write analyzer RED tests**

The model contract is:

```json
{"items":[{"title":"...","detail":"...","sourceArticleIds":["UUID"]}]}
```

Test zero items for no active goals, irrelevant titles and uncertain matches. Reject fabricated article IDs, context-only sources, dates/names not present in input, more than 8 insights, title over 120 and detail over 500. Every accepted item must cite a current article. Do not allow `action`; title-only analysis creates `notice` insights.

- [ ] **Step 3: Implement analyzer**

The system prompt must explicitly state:

- input contains titles and source metadata only, not article body;
- select only clear relationships to an active goal;
- aggregate multiple current titles only when the common relationship is explicit;
- uncertainty returns an empty item list;
- do not infer facts, recommendations, deadlines or article conclusions from titles.

Map AI 401/403/402/429/5xx/timeouts using existing safe `AnalysisError` codes.

- [ ] **Step 4: Implement recoverable worker**

Use repository atomic claims. `not_configured` retries after 60 seconds without losing articles; transient errors use repository retry state; stale processing claims recover after 10 minutes; success persists insights and exact source memberships in one transaction.

- [ ] **Step 5: Verify and commit**

```bash
npm test -- server/wechat/official-account/analyzer.test.ts server/wechat/official-account/worker.test.ts server/goals/repository.test.ts
git add server/wechat/official-account server/goals/repository.ts server/goals/repository.test.ts
git commit -m "feat: analyze official account titles against goals"
```

### Task 6: Expose compact API contracts and application lifecycle

**Files:**
- Create: `server/routes/wechat-official-accounts.ts`
- Create: `server/routes/wechat-official-accounts.test.ts`
- Modify: `server/app.ts`
- Modify: `server/index.ts`
- Modify: `server/app.test.ts` if present; otherwise extend the closest existing lifecycle test and record that path in the commit.

- [ ] **Step 1: Write route contract tests**

Implement and test:

```text
GET  /api/wechat/official-accounts/status
GET  /api/wechat/official-accounts
PUT  /api/wechat/official-accounts/:accountId/selection  { selected: boolean }
GET  /api/wechat/official-accounts/articles?accountId=&cursor=&limit=
GET  /api/wechat/official-accounts/insights
GET  /api/wechat/official-accounts/insights/:id
```

Status exposes only `not_started|awaiting_selection|connected|needs_attention`, selected count, last success and frequency label `immediate`. Account list exposes stable ID, display name and selected state. Article history exposes metadata and normalized URL. Insight detail exposes exact article sources. Invalid IDs are 400, missing insight is 404, limit is 1–100.

- [ ] **Step 2: Prove secret/path exclusion**

Serialize every response and assert it contains no helper path, DB path, cursor internals, raw XML, payload, key, WAL bytes or private error stack. Detailed diagnostics are not added in this plan.

- [ ] **Step 3: Wire lifecycle**

Construct official-account repository, goal provider, analyzer and worker in `server/index.ts`. Start/stop only the title worker inside Fastify lifecycle. Keep the DB poller as the explicit local `wechat:official-account:poll` process, matching the current group-chat deployment boundary. A公众号 failure must not stop `wechatContextWorker` or GitHub workers.

- [ ] **Step 4: Verify and commit**

```bash
npm test -- server/routes/wechat-official-accounts.test.ts server/app.test.ts
npm run build
git add server/routes/wechat-official-accounts.ts server/routes/wechat-official-accounts.test.ts server/app.ts server/index.ts
git commit -m "feat: expose WeChat official account APIs"
```

If `server/app.test.ts` does not exist, do not create a meaningless placeholder; use the actual lifecycle test path and change the command accordingly.

### Task 7: Build account selection, complete source history and relevant insight UI

**Files:**
- Create: `src/wechat-official/types.ts`
- Create: `src/wechat-official/api.ts`
- Create: `src/wechat-official/useOfficialAccounts.ts`
- Create: `src/wechat-official/useOfficialAccounts.test.tsx`
- Create: `src/wechat-official/OfficialAccountSettings.tsx`
- Create: `src/wechat-official/OfficialAccountSettings.test.tsx`
- Create: `src/wechat-official/OfficialAccountSources.tsx`
- Create: `src/wechat-official/OfficialAccountSources.test.tsx`
- Create: `src/wechat-official/OfficialAccountInsights.tsx`
- Create: `src/wechat-official/OfficialAccountInsights.test.tsx`
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`
- Modify: `src/styles.css`

- [ ] **Step 1: Write hook and settings RED tests**

Prove status refreshes every 15 seconds only while visible, refetches on focus, aborts on unmount, and keeps the last successful state during a transient failure. Settings shows only status, selected count, recent success, “尽快” and “管理公众号”. It must not show paths, WAL frames, cursor or technical errors.

- [ ] **Step 2: Build the management interaction**

The management panel supports search, checkbox selection and this copy on first selection: `从现在开始记录新文章，不导入历史内容。` Newly discovered accounts remain unselected. Deselection copy states that existing source history remains.

- [ ] **Step 3: Write source history tests**

Every stored article appears even when irrelevant to goals. Support account filtering, cursor pagination, publication/receipt time label, and opening only normalized HTTPS `mp.weixin.qq.com` links. An empty list says `还没有收到所选公众号的新文章`, not that sync succeeded when status is in error.

- [ ] **Step 4: Write insight tests**

Main cards show only API insights, label them `需要知道`, and open a source drawer listing every cited article title, account, time and original link. Do not render all公众号 articles in the main feed.

- [ ] **Step 5: Implement and integrate**

Add the compact公众号 section beneath existing 微信 status in settings. Add a `来源` entry/panel for full history without restructuring unrelated navigation. Add insight cards to the current signal list and count. Reuse existing typography, buttons, drawer and error patterns; do not expose the internal two-process deployment model.

- [ ] **Step 6: Verify and commit**

```bash
npm test -- src/wechat-official src/App.test.tsx
npm run build
git add src/wechat-official src/App.tsx src/App.test.tsx src/styles.css
git commit -m "feat: manage WeChat official account sources"
```

### Task 8: Run automated database flow and security regression

**Files:**
- Create: `server/wechat/official-account/flow.test.ts`
- Modify: `README.md`

- [ ] **Step 1: Add a PostgreSQL flow test**

Prove:

```text
discover 2 accounts
→ select 1 and baseline
→ ingest one later 2-article notification
→ both metadata snapshots persist
→ unselected account persists no articles
→ title batch freezes
→ model stub emits one relevant notice citing both articles
→ insight detail returns both normalized source links
→ rerun/restart creates no duplicates
→ deselect preserves history
```

- [ ] **Step 2: Run the complete automated gate**

```bash
TEST_DATABASE_URL="$DATABASE_URL" npm test -- server/wechat/official-account server/routes/wechat-official-accounts.test.ts src/wechat-official src/App.test.tsx
npm test -- server/wechat
npm run build
git diff --check
```

Expected: all configured tests pass; database tests must be reported as skipped, not passed, when `TEST_DATABASE_URL` is absent.

- [ ] **Step 3: Document operation and boundaries**

README must state that API/AI runs with the normal server, while local DB collection uses `npm run wechat:official-account:poll`; only metadata is stored; candidate accounts are not guaranteed to equal the current official follow list;正文、图片、转发卡片 and external collectors remain out of scope.

- [ ] **Step 4: Commit**

```bash
git add server/wechat/official-account/flow.test.ts README.md
git commit -m "test: verify official account metadata flow"
```

### Task 9: Perform real selected-account end-to-end acceptance

**Files:**
- Modify: `docs/product-decisions.md`

- [ ] **Step 1: Apply migrations and start processes**

```bash
node --env-file=.env --import tsx server/db/migrate.ts
npm run server:start
npm run wechat:official-account:poll
```

Use separate terminals for the two long-running processes. Never print helper or database paths.

- [ ] **Step 2: Establish product baseline**

Open settings, verify locally recognized accounts appear, select one test account, and record that no historical articles were imported. Confirm an unselected account remains unselected.

- [ ] **Step 3: Wait for one real multi-article push**

After desktop WeChat receives a selected-account push, verify within 30 seconds:

- every child article appears once in source history;
- account, title, publication time, order and normalized HTTPS link match the notification;
- the unselected account contributes nothing;
- no正文, cover or raw payload is stored.

If the real push is single-article, accept the live latency result but retain the already verified two-article storage evidence and automated multi-article test; do not claim a live multi-article UI test.

- [ ] **Step 4: Verify recovery and relevance**

Poll twice and restart the poller: no duplicates. Stop the poller, receive another selected-account update, restart and confirm backfill. With one clearly matching active goal, verify a grounded title-level notice may appear; irrelevant or uncertain articles remain only in source history. AI failure must not hide source articles.

- [ ] **Step 5: Verify WAL/checkpoint behavior honestly**

Record whether the helper reports `incremental` with committed WAL frames. If it continues to report full mode or zero committed frames while still detecting DB changes, mark fast WAL-only operation unverified; do not block metadata correctness, but do not claim the performance optimization is complete.

- [ ] **Step 6: Record evidence and run final gate**

Append separate sections for automated, local runtime and real-account evidence to `docs/product-decisions.md`, including measured delay and any unverified WAL optimization.

```bash
npm test
npm run build
git diff --check
git status --short
```

Only stage files from this plan. Preserve the pre-existing unrelated untracked documents.

- [ ] **Step 7: Commit the real acceptance record**

```bash
git add docs/product-decisions.md
git commit -m "docs: verify live official account monitoring"
```
