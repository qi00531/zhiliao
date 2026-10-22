# Unified Information Intake Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the RSS-only and mock quick-capture flows with one working intake entry that recognizes text, Feed URLs, ordinary webpages, and supported files, while returning concise and truthful states instead of a generic 502.

**Architecture:** Add an `intake` boundary above the existing RSS service. It classifies input deterministically, discovers feeds from HTML when possible, stores text/web/file snapshots in generic information-store tables, and delegates actual Feed ingestion to the proven RSS service. The React app uses one drawer and one `/api/intake` client while RSS scheduling and settings remain unchanged behind the boundary.

**Tech Stack:** React 19, TypeScript, Fastify 5, PostgreSQL, Zod, Vitest, Testing Library, existing RSS parser/fetcher, `@fastify/multipart` for bounded uploads.

---

## File structure

- Create `server/intake/types.ts`: stable request/result/error contracts.
- Create `server/intake/classify.ts`: deterministic text/URL/file classification.
- Create `server/intake/discover-feed.ts`: safe HTML `<link rel="alternate">` discovery.
- Create `server/intake/fetch-web.ts`: bounded public webpage fetch using the existing URL policy.
- Create `server/intake/repository.ts`: generic Source → Document → Snapshot → Evidence persistence.
- Create `server/intake/service.ts`: ordered intake strategy and RSS delegation.
- Create `server/routes/intake.ts`: JSON and multipart HTTP boundary with error mapping.
- Create `server/db/migrations/004_information_store.sql`: generic information-store schema.
- Create `src/intake/types.ts`, `src/intake/api.ts`, `src/intake/IntakeDrawer.tsx`: shared frontend entry.
- Modify `server/app.ts`, `server/index.ts`: register and compose intake dependencies.
- Modify `src/App.tsx`, `src/styles.css`: route all existing entry points to one quiet drawer.
- Modify `README.md`: explain supported inputs and honest limitations.

### Task 1: Define and migrate the generic information store

**Files:**
- Create: `server/db/migrations/004_information_store.sql`
- Modify: `server/db/schema.test.ts`

- [ ] **Step 1: Write the failing schema assertions**

Add assertions to `server/db/schema.test.ts` that read migration `004` and require the generic tables and uniqueness boundary:

```ts
const informationStore = await readFile(join(migrationsDir, '004_information_store.sql'), 'utf8')
expect(informationStore).toContain('create table information_sources')
expect(informationStore).toContain('create table information_documents')
expect(informationStore).toContain('create table information_snapshots')
expect(informationStore).toContain('create table information_evidence')
expect(informationStore).toContain('unique (workspace_id, canonical_key)')
expect(informationStore).toContain('content_sha256')
```

- [ ] **Step 2: Run the schema test and verify failure**

Run: `npm test -- server/db/schema.test.ts`  
Expected: FAIL because `004_information_store.sql` does not exist.

- [ ] **Step 3: Add the migration**

Create the four tables with this exact responsibility:

```sql
create table information_sources (
  id uuid primary key default gen_random_uuid(),
  workspace_id text not null default 'default',
  kind text not null check (kind in ('text', 'webpage', 'file')),
  canonical_key text not null,
  title text not null,
  original_url text,
  created_at timestamptz not null default now(),
  unique (workspace_id, canonical_key)
);

create table information_documents (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references information_sources(id) on delete cascade,
  stable_key text not null,
  title text not null,
  mime_type text not null,
  created_at timestamptz not null default now(),
  unique (source_id, stable_key)
);

create table information_snapshots (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references information_documents(id) on delete cascade,
  content_text text not null default '',
  content_bytes bytea,
  content_sha256 text not null,
  captured_at timestamptz not null default now(),
  unique (document_id, content_sha256)
);

create table information_evidence (
  id uuid primary key default gen_random_uuid(),
  snapshot_id uuid not null references information_snapshots(id) on delete cascade,
  source_url text,
  locator text not null,
  excerpt text not null default '',
  captured_at timestamptz not null default now()
);
```

- [ ] **Step 4: Run schema checks**

Run: `npm test -- server/db/schema.test.ts && npm run db:migrate`  
Expected: tests PASS and migration `004_information_store.sql` is applied once.

- [ ] **Step 5: Commit**

```bash
git add server/db/migrations/004_information_store.sql server/db/schema.test.ts
git commit -m "feat: add generic information store schema"
```

### Task 2: Add deterministic intake contracts and classification

**Files:**
- Create: `server/intake/types.ts`
- Create: `server/intake/classify.ts`
- Create: `server/intake/classify.test.ts`

- [ ] **Step 1: Write classification tests**

Cover trimmed URLs, ordinary text, supported files, rejected empty input, and rejected file types:

```ts
expect(classifyTextInput(' https://example.com/news ')).toEqual({ kind: 'url', value: 'https://example.com/news' })
expect(classifyTextInput('会议结论：下周发布')).toEqual({ kind: 'text', value: '会议结论：下周发布' })
expect(() => classifyTextInput('   ')).toThrowError(expect.objectContaining({ code: 'EMPTY_INPUT' }))
expect(classifyFile({ name: 'brief.pdf', mimeType: 'application/pdf', size: 20 })).toEqual({ kind: 'file', fileKind: 'document' })
expect(() => classifyFile({ name: 'run.exe', mimeType: 'application/octet-stream', size: 20 })).toThrowError(expect.objectContaining({ code: 'UNSUPPORTED_FILE' }))
```

- [ ] **Step 2: Run the tests and verify failure**

Run: `npm test -- server/intake/classify.test.ts`  
Expected: FAIL because the module does not exist.

- [ ] **Step 3: Implement stable contracts and classifiers**

Define:

```ts
export type IntakeKind = 'text' | 'feed' | 'webpage' | 'file'
export type IntakeStatus = 'connected' | 'saved' | 'authorization_required' | 'temporarily_unavailable' | 'possibly_incomplete'
export interface IntakeResult {
  id: string
  kind: IntakeKind
  status: IntakeStatus
  title: string
  message: string
  sourceId?: string
}

export class IntakeError extends Error {
  constructor(
    public readonly code: 'EMPTY_INPUT' | 'INVALID_URL' | 'UNSUPPORTED_FILE' | 'FILE_TOO_LARGE' | 'ACCESS_RESTRICTED' | 'FETCH_TIMEOUT' | 'UPSTREAM_REJECTED' | 'UNSUPPORTED_CONTENT',
    message: string,
    public readonly statusCode: 400 | 413 | 422 | 424 | 503,
  ) { super(message); this.name = 'IntakeError' }
}
```

`classifyTextInput` uses `new URL()` only when the trimmed value starts with `http://` or `https://`; otherwise it returns text. `classifyFile` accepts PDF, PNG, JPEG, WebP, plain text, Markdown and common audio MIME types, and rejects files over 10 MiB.

- [ ] **Step 4: Run the unit test**

Run: `npm test -- server/intake/classify.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/intake/types.ts server/intake/classify.ts server/intake/classify.test.ts
git commit -m "feat: classify unified intake inputs"
```

### Task 3: Resolve direct feeds and HTML feed discovery safely

**Files:**
- Create: `server/intake/discover-feed.ts`
- Create: `server/intake/discover-feed.test.ts`
- Create: `server/intake/fetch-web.ts`
- Create: `server/intake/fetch-web.test.ts`
- Modify: `server/rss/fetch-feed.ts`
- Modify: `server/rss/fetch-feed.test.ts`

- [ ] **Step 1: Write failing discovery and fetch tests**

Use fixed local `Response` fixtures and injected request functions. Require:

```ts
expect(discoverFeedUrl('<link rel="alternate" type="application/rss+xml" href="/feed.xml">', 'https://example.com/news'))
  .toBe('https://example.com/feed.xml')
expect(discoverFeedUrl('<a href="/feed.xml">Feed</a>', 'https://example.com')).toBeNull()
```

Also assert that webpage fetching accepts `text/html`, caps the response at 2 MiB, preserves the final checked public URL, reports `FETCH_TIMEOUT`, and that the shared bounded reader cancels oversized bodies.

- [ ] **Step 2: Run the focused tests and verify failure**

Run: `npm test -- server/intake/discover-feed.test.ts server/intake/fetch-web.test.ts server/rss/fetch-feed.test.ts`  
Expected: FAIL because discovery/web modules and the exported bounded reader do not exist.

- [ ] **Step 3: Implement discovery and reuse bounded reads**

Export `readBounded` from `server/rss/fetch-feed.ts`. Implement `discoverFeedUrl(html, pageUrl)` without a browser DOM: scan only `<link>` tags, parse quoted attributes, require `rel` to include `alternate`, and require type to be one of RSS, Atom, XML, or JSON Feed MIME types. Resolve `href` with `new URL(href, pageUrl)`.

Implement `createWebFetcher` with the existing `assertPublicHttpUrl`, manual redirect checks at every hop, `AbortSignal.timeout`, an HTML-oriented Accept header, the shared bounded reader, and typed `IntakeError` conversion. Return:

```ts
{ url, body, contentType, status, etag, lastModified }
```

- [ ] **Step 4: Run focused tests**

Run: `npm test -- server/intake/discover-feed.test.ts server/intake/fetch-web.test.ts server/rss/fetch-feed.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/intake/discover-feed.ts server/intake/discover-feed.test.ts server/intake/fetch-web.ts server/intake/fetch-web.test.ts server/rss/fetch-feed.ts server/rss/fetch-feed.test.ts
git commit -m "feat: discover feeds from public webpages"
```

### Task 4: Persist text, webpage, and file snapshots

**Files:**
- Create: `server/intake/repository.ts`
- Create: `server/intake/repository.test.ts`

- [ ] **Step 1: Write repository integration tests**

Against the dedicated test database, verify `saveSnapshot`:

```ts
const first = await repository.saveSnapshot({
  kind: 'text', canonicalKey: 'sha256:abc', stableKey: 'body', title: '一条文字',
  mimeType: 'text/plain', contentText: '会议结论', contentBytes: null,
  contentSha256: 'abc', sourceUrl: null, locator: '全文', excerpt: '会议结论',
})
const second = await repository.saveSnapshot({ /* identical values */ })
expect(second.snapshotId).toBe(first.snapshotId)
```

Add cases proving two changed webpage hashes create two snapshots under one document, and evidence is linked to the correct snapshot.

- [ ] **Step 2: Run and verify failure**

Run: `npm test -- server/intake/repository.test.ts`  
Expected: FAIL because `IntakeRepository` does not exist.

- [ ] **Step 3: Implement transactional upsert**

`saveSnapshot` must:

1. Upsert `information_sources` by `(workspace_id, canonical_key)` without overwriting the original URL.
2. Upsert `information_documents` by `(source_id, stable_key)`.
3. Insert or reuse a snapshot by `(document_id, content_sha256)`.
4. Insert evidence only when that snapshot has no equivalent `(source_url, locator)` evidence.
5. Return `{ sourceId, documentId, snapshotId, created }`.

Use parameterized SQL only and wrap all four operations in one transaction.

- [ ] **Step 4: Run repository tests**

Run: `npm test -- server/intake/repository.test.ts`  
Expected: PASS with the test database configured; otherwise the suite reports its existing explicit database prerequisite.

- [ ] **Step 5: Commit**

```bash
git add server/intake/repository.ts server/intake/repository.test.ts
git commit -m "feat: persist intake snapshots and evidence"
```

### Task 5: Implement the ordered intake service

**Files:**
- Create: `server/intake/service.ts`
- Create: `server/intake/service.test.ts`

- [ ] **Step 1: Write orchestration tests**

Inject repository, webpage fetcher, feed parser probe, and existing RSS connector. Cover these ordered outcomes:

```ts
it('stores plain text without any network call')
it('delegates a direct RSS response to connectFeed')
it('discovers an HTML alternate feed and delegates that URL')
it('stores a readable HTML page when no feed is declared')
it('returns a concise restricted status for upstream 401 or 403')
it('stores supported file bytes as a one-time snapshot')
```

Assert that a Reuters-like 401 becomes `ACCESS_RESTRICTED` with message `该网站限制直接读取` rather than `FETCH_FAILED` or an HTTP 502.

- [ ] **Step 2: Run and verify failure**

Run: `npm test -- server/intake/service.test.ts`  
Expected: FAIL because `createIntakeService` does not exist.

- [ ] **Step 3: Implement the minimal strategy chain**

Expose:

```ts
intakeText(value: string, initialMode: 'latest-20' | 'from-now'): Promise<IntakeResult>
intakeFile(file: { name: string; mimeType: string; bytes: Buffer }): Promise<IntakeResult>
```

For URLs, fetch once as a generic resource. If the body parses as RSS/Atom/JSON Feed, call `connectFeed(originalUrl, initialMode)`. If HTML declares a Feed, call `connectFeed(discoveredUrl, initialMode)`. Otherwise strip script/style/tags, normalize whitespace, cap stored text at 100,000 characters, and save a webpage snapshot. Return `saved` with `kind: 'webpage'`; do not imply ongoing monitoring. For text and files, hash the original content with the existing SHA-256 helper and save once.

When delegating a Feed after the probe, accept one repeated fetch in this slice; avoiding that request is a later internal optimization and does not change the contract.

- [ ] **Step 4: Run service tests**

Run: `npm test -- server/intake/service.test.ts`  
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/intake/service.ts server/intake/service.test.ts
git commit -m "feat: orchestrate unified information intake"
```

### Task 6: Expose one API with truthful status codes

**Files:**
- Create: `server/routes/intake.ts`
- Create: `server/routes/intake.test.ts`
- Modify: `server/app.ts`
- Modify: `server/index.ts`
- Modify: `server/config.ts`
- Modify: `server/config.test.ts`
- Modify: `package.json`
- Modify: `package-lock.json`

- [ ] **Step 1: Install and configure bounded multipart handling**

Run: `npm install @fastify/multipart`  
Expected: package and lockfile include `@fastify/multipart`.

- [ ] **Step 2: Write failing route tests**

Test `POST /api/intake` JSON `{ value, initialMode }` and `POST /api/intake/file` multipart. Require 201 for `connected`/`saved`, 400 for invalid input, 413 for large files, 422 for unsupported content, 424 for restricted upstream access, and 503 for timeout.

Include this regression:

```ts
service.intakeText.mockRejectedValueOnce(new IntakeError('ACCESS_RESTRICTED', '该网站限制直接读取', 424))
const response = await app.inject({ method: 'POST', url: '/api/intake', payload: { value: 'https://www.reuters.com/' } })
expect(response.statusCode).toBe(424)
expect(response.json()).toEqual({ error: { code: 'ACCESS_RESTRICTED', message: '该网站限制直接读取' } })
```

- [ ] **Step 3: Run route tests and verify failure**

Run: `npm test -- server/routes/intake.test.ts`  
Expected: FAIL because the routes are not registered.

- [ ] **Step 4: Register the routes and dependencies**

Add `INTAKE_MAX_FILE_BYTES` to config with a 10 MiB default. Register multipart with that file-size limit. `registerIntakeRoutes` validates JSON with Zod, streams one uploaded file into a bounded buffer, rejects extra files, and serializes only `{ code, message }` from `IntakeError`.

Extend `buildApp` dependencies with optional `intake`; register routes only when supplied so existing RSS unit tests remain narrow. In `server/index.ts`, construct `IntakeRepository`, `createWebFetcher`, and `createIntakeService`, then pass them to `buildApp`.

Update the global error handler so known RSS errors also map explicitly: invalid/private URL → 400, duplicate source → 409, timeout → 503, upstream rejection → 424, oversized content → 413, unsupported Feed → 422, and unknown internal errors → 500. Do not expose stack traces.

- [ ] **Step 5: Run server tests**

Run: `npm test -- server/routes/intake.test.ts server/routes/rss.test.ts server/config.test.ts`  
Expected: PASS, including the Reuters regression without a 502.

- [ ] **Step 6: Commit**

```bash
git add package.json package-lock.json server/app.ts server/index.ts server/config.ts server/config.test.ts server/routes/intake.ts server/routes/intake.test.ts
git commit -m "feat: expose unified intake API"
```

### Task 7: Replace separate UI flows with one intake drawer

**Files:**
- Create: `src/intake/types.ts`
- Create: `src/intake/api.ts`
- Create: `src/intake/api.test.ts`
- Create: `src/intake/IntakeDrawer.tsx`
- Create: `src/intake/IntakeDrawer.test.tsx`
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`
- Delete: `src/rss/RssSourceDrawer.tsx`
- Delete: `src/rss/RssSourceDrawer.test.tsx`

- [ ] **Step 1: Write API client tests**

Require `createIntakeApi` to send text/URL JSON to `/api/intake`, files as `FormData` to `/api/intake/file`, preserve `initialMode`, and turn structured errors into `IntakeApiError` without replacing their concise message.

- [ ] **Step 2: Run API tests and verify failure**

Run: `npm test -- src/intake/api.test.ts`  
Expected: FAIL because the client does not exist.

- [ ] **Step 3: Implement the typed client**

Mirror `IntakeResult` and error codes from the server. Export:

```ts
intakeApi.submit(value, initialMode)
intakeApi.upload(file)
```

Do not manually set `content-type` for multipart requests.

- [ ] **Step 4: Write drawer interaction tests**

Require one dialog named `接入信息` to:

- accept a pasted URL or text;
- accept PDF, image, text, Markdown, and audio files;
- keep “导入范围” folded with “最近 20 条 / 从现在开始” for discovered Feeds;
- show only `已接入 · RSS`, `已保存 · 网页`, `已保存 · 文字`, or `已保存 · 文件` on success;
- show `该网站限制直接读取` and a folded technical code on restricted access;
- prevent double submit while busy.

In `src/App.test.tsx`, click both `导入新信息` and `快速接入`, and press `{Control>}k{/Control}`; assert each opens the same dialog and never shows an RSS selection button.

- [ ] **Step 5: Run UI tests and verify failure**

Run: `npm test -- src/intake/IntakeDrawer.test.tsx src/App.test.tsx`  
Expected: FAIL while the old `ImportDrawer`, `QuickCapture`, and `RssSourceDrawer` remain.

- [ ] **Step 6: Implement the shared drawer and wire every entry**

`IntakeDrawer` contains one textarea, one visually quiet file control, one primary button, and a folded `<details>` block for import range. If a file is chosen, show its name and replace it when another is chosen. The drawer calls either `submit` or `upload`, never both.

In `App.tsx`, replace `importOpen`, `quickOpen`, and `rssOpen` with one `intakeOpen` state. Keep the existing top button label and quick-trigger label, but route both and the existing keyboard listener to `setIntakeOpen(true)`. Remove RSS from the old source-type row by removing that row together with the old import drawers; do not change RSS settings or RSS homepage rendering.

- [ ] **Step 7: Run UI tests**

Run: `npm test -- src/intake/api.test.ts src/intake/IntakeDrawer.test.tsx src/App.test.tsx`  
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/App.tsx src/App.test.tsx src/intake src/rss/RssSourceDrawer.tsx src/rss/RssSourceDrawer.test.tsx
git commit -m "feat: unify information intake entry points"
```

### Task 8: Apply the low-attention presentation and documentation

**Files:**
- Modify: `src/styles.css`
- Modify: `README.md`
- Modify: `docs/product-decisions.md`

- [ ] **Step 1: Add a concise visual contract test**

In `src/intake/IntakeDrawer.test.tsx`, assert the initial dialog has exactly one primary action, that action is disabled before input, its technical details are closed, and no explanatory paragraph is visible before an error or result.

- [ ] **Step 2: Run and verify the contract against current styling markup**

Run: `npm test -- src/intake/IntakeDrawer.test.tsx`  
Expected: FAIL until the drawer exposes one `.intake-submit` action and closed details.

- [ ] **Step 3: Finish the presentation and docs**

Add focused `intake-*` styles that reuse the existing drawer width, type scale, color tokens, focus rings, and mobile breakpoint. Keep body text at least 15px on desktop, touch targets at least 40px, no animated decoration, and `prefers-reduced-motion` compatibility.

Update README with these exact behavioral statements:

- The same intake panel opens from both visible entries and `Ctrl/Command + K`.
- Text, public URLs, PDF, images, text/Markdown, and audio can be submitted.
- Direct Feed and HTML Feed discovery create monitored RSS sources.
- An ordinary readable page is saved once and is not described as monitored.
- Restricted websites return an explicit limitation; the app does not bypass access controls.
- File parsing beyond safe snapshot storage remains a later connector capability.

Append one row to `docs/product-decisions.md`: “首轮统一接入不承诺所有文件可理解；先可靠保存快照并显示真实能力。”

- [ ] **Step 4: Run complete verification**

Run: `npm run lint && npm test && npm run build`  
Expected: lint exits 0, all Vitest suites pass, and Vite production build completes.

- [ ] **Step 5: Perform the runtime smoke check**

Run `npm run dev:setup`, open `http://127.0.0.1:5173`, and verify:

1. Both visible entry buttons and `Ctrl/Command + K` open the same drawer.
2. Plain text reports `已保存 · 文字`.
3. A known Feed reports `已接入 · RSS` and appears in settings.
4. A normal public page reports `已保存 · 网页`.
5. `https://www.reuters.com/` reports a restriction or temporary unavailability, never a raw 502.
6. A PDF upload reports `已保存 · 文件` and shows only its filename before submission.

Expected: all six behaviors match; record any environment-specific upstream result without weakening the error contract.

- [ ] **Step 6: Commit**

```bash
git add src/styles.css src/intake/IntakeDrawer.test.tsx README.md docs/product-decisions.md
git commit -m "docs: describe unified intake behavior"
```

