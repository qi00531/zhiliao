# GitHub Local Ingestion and Aggregation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lease authorized GitHub events from the relay, persist them in Zhiliao's information store, aggregate object activity, and show grounded action or notice cards.

**Architecture:** A local relay client and recoverable poll worker ingest immutable GitHub events before acknowledging cloud tasks. Repository-object batches close after five quiet minutes and a dedicated analyzer emits only source-grounded action/notice items. Existing Fastify APIs, React overview polling, evidence drawer, and information-store boundaries are reused.

**Tech Stack:** TypeScript, Fastify, PostgreSQL, OpenAI-compatible Chat Completions, React, Vitest, Testing Library.

---

## Prerequisite

Complete and accept `docs/superpowers/plans/2026-11-25-github-relay.md`. This plan assumes the relay contract routes and `GithubRelayTask` schema are stable. Do not bypass the relay with a GitHub personal access token.

## File map

- `server/github/config.ts`: local relay URL/token and interval configuration.
- `server/github/relay-client.ts`: lease, ack, release, status, install-start requests.
- `server/github/types.ts`: normalized GitHub events and insight contracts.
- `server/github/normalize.ts`: strict per-event normalization and URL allowlisting.
- `server/github/repository.ts`: event dedupe, object state, batch membership, insights, source reads.
- `server/github/ingest-worker.ts`: lease → local transaction → ack lifecycle.
- `server/github/analyzer.ts`: structured grounded model adapter.
- `server/github/context-worker.ts`: five-minute batch analyzer.
- `server/routes/github.ts`: connection, overview, source, and install routes.
- `server/db/migrations/019_github_information_kind.sql`: add `github` information kind.
- `server/db/migrations/020_github_local.sql`: local events, objects, batches, insights, sources.
- `src/github/*`: API, polling hook, status, and insight cards.

## Task 1: Local relay configuration and client

**Files:**
- Create: `server/github/config.ts`
- Create: `server/github/config.test.ts`
- Create: `server/github/relay-client.ts`
- Create: `server/github/relay-client.test.ts`
- Modify: `server/config.ts`
- Modify: `server/config.test.ts`

- [ ] **Step 1: Write failing config tests**

Require `GITHUB_RELAY_URL` and `GITHUB_RELAY_CLIENT_TOKEN` together; default poll interval to 15 seconds; require HTTPS except localhost in test/development; never include token values in errors.

- [ ] **Step 2: Write failing relay client tests**

With injected fetch, cover `startInstall`, `status`, `lease(limit)`, `ack(taskId, leaseId)`, and `release(taskId, leaseId, code, retryable)`. Assert bearer authorization exists, responses are size bounded, 401 maps to `GITHUB_RELAY_AUTH_FAILED`, 429 to retryable rate limit, and invalid JSON is rejected.

- [ ] **Step 3: Run and verify RED**

Run: `npm test -- server/github/config.test.ts server/github/relay-client.test.ts`

Expected: FAIL because the modules are missing.

- [ ] **Step 4: Implement config and client**

Expose:

```ts
export interface GithubRelayClient {
  startInstall(): Promise<{ authorizeUrl: string }>
  status(): Promise<GithubConnectionStatus>
  lease(limit: number): Promise<GithubRelayTask[]>
  ack(taskId: string, leaseId: string): Promise<void>
  release(taskId: string, leaseId: string, error: { code: string; retryable: boolean }): Promise<void>
}
```

Use request timeouts, `accept: application/json`, and a maximum lease of 20. Do not log response bodies or the bearer token.

- [ ] **Step 5: Run tests and commit**

Run: `npm test -- server/github/config.test.ts server/github/relay-client.test.ts`

Expected: all tests PASS.

```bash
git add server/github/config.ts server/github/config.test.ts server/github/relay-client.ts server/github/relay-client.test.ts server/config.ts server/config.test.ts
git commit -m "feat: add local GitHub relay client"
```

## Task 2: Normalize supported GitHub events

**Files:**
- Create: `server/github/types.ts`
- Create: `server/github/normalize.ts`
- Create: `server/github/normalize.test.ts`

- [ ] **Step 1: Add sanitized JSON fixtures**

Create inline fixtures for each supported event: Issue assigned, Issue comment, PR review requested, PR Review submitted, PR review comment, Release published, Workflow Run completed, installation removed, and repository selection changed. Use `github.com` URLs and stable numeric IDs.

- [ ] **Step 2: Write failing normalization assertions**

Each normalized event must contain:

```ts
interface NormalizedGithubEvent {
  deliveryId: string
  eventType: string
  action: string
  installationId: string
  repositoryId: string
  repository: string
  objectType: 'issue' | 'pull_request' | 'release' | 'workflow_run' | 'installation'
  objectId: string
  number: number | null
  title: string
  body: string
  actor: string
  occurredAt: Date
  sourceUrl: string
  currentUserRelation: 'assignee' | 'reviewer' | 'author' | 'participant' | 'none'
}
```

Reject unknown actions, missing stable IDs, non-HTTPS URLs, URLs outside the configured GitHub host, and payloads over per-field limits. Installation control events return a separate control union and never become information snapshots.

- [ ] **Step 3: Run and verify RED**

Run: `npm test -- server/github/normalize.test.ts`

Expected: FAIL because the normalizer is missing.

- [ ] **Step 4: Implement strict event schemas**

Use separate Zod schemas per event/action; do not use broad `z.any()` payload traversal. Workflow runs that cannot be associated with a PR use `objectType='workflow_run'` and their own stable ID. Preserve only necessary text, not the complete relay payload.

- [ ] **Step 5: Run tests and commit**

Run: `npm test -- server/github/normalize.test.ts`

Expected: all supported fixtures PASS and invalid fixtures fail closed.

```bash
git add server/github/types.ts server/github/normalize.ts server/github/normalize.test.ts
git commit -m "feat: normalize authorized GitHub events"
```

## Task 3: Persist events, information snapshots, and quiet-window batches

**Files:**
- Create: `server/db/migrations/019_github_information_kind.sql`
- Create: `server/db/migrations/020_github_local.sql`
- Create: `server/github/migrations.test.ts`
- Create: `server/github/repository.ts`
- Create: `server/github/repository.test.ts`
- Modify: `server/information/repository.ts`

- [ ] **Step 1: Write failing migration tests**

Assert migration 019 adds `github`; migration 020 creates `github_events`, `github_objects`, `github_context_batches`, `github_context_batch_events`, `github_insights`, and `github_insight_sources`; Delivery ID is unique per workspace; one open batch exists per object; insight kinds are `action|notice`; all sources reference saved events/snapshots.

- [ ] **Step 2: Write failing repository transaction tests**

Prove one call to `ingestEvent` saves the normalized event, information source/document/snapshot/evidence, current object state, open batch membership, and delivery dedupe in one transaction. A repeated Delivery returns the existing event without extending the batch. Any snapshot or batch error rolls back all writes.

- [ ] **Step 3: Run and verify RED**

Run: `npm test -- server/github/migrations.test.ts server/github/repository.test.ts`

Expected: FAIL because migrations and repository are missing.

- [ ] **Step 4: Implement snapshot mapping**

Extend `SnapshotInput['kind']` with `github`. Use:

```ts
canonicalKey: `github:${repositoryId}`
stableKey: `github:${repositoryId}:${objectType}:${objectId}:${deliveryId}`
title: `GitHub · ${repository} · ${title}`
locator: `github://${repositoryId}/${objectType}/${objectId}/${deliveryId}`
sourceUrl: normalized.sourceUrl
```

Store a deterministic text representation containing event type/action, object title, actor, relation, body, and occurred time. Do not enqueue the generic knowledge analyzer for GitHub event snapshots; add an `enqueueAnalysis?: boolean` option to `InformationRepository.saveSnapshotInTransaction` defaulting to true and pass false here.

- [ ] **Step 5: Implement repository methods**

Provide `ingestEvent`, `claimBatch`, `loadBatchInput`, `completeBatch`, `markBatchFailure`, `recoverStaleBatches`, `listInsights`, `getInsight`, and `latestStatus`. A batch quiet deadline is `latest event occurred_at + interval '5 minutes'`; first claim freezes up to 50 events, including the previous 30 minutes of the same object as context.

- [ ] **Step 6: Run tests and commit**

Run: `npm test -- server/github/migrations.test.ts server/github/repository.test.ts server/information/repository.test.ts`

Expected: all tests PASS.

```bash
git add server/db/migrations/019_github_information_kind.sql server/db/migrations/020_github_local.sql server/github/migrations.test.ts server/github/repository.ts server/github/repository.test.ts server/information/repository.ts server/information/repository.test.ts
git commit -m "feat: persist GitHub events and batches"
```

## Task 4: Lease-to-ingest worker with acknowledgement safety

**Files:**
- Create: `server/github/ingest-worker.ts`
- Create: `server/github/ingest-worker.test.ts`
- Create: `server/app-lifecycle.test.ts`
- Modify: `server/app.ts`
- Modify: `server/index.ts`

- [ ] **Step 1: Write failing worker tests**

Cover: empty lease; two valid events ingested then acked; normalization failure released non-retryable; local DB failure released retryable and not acked; duplicate local Delivery safely acked; relay timeout does not affect local data; overlapping `runOnce` calls collapse into one.

- [ ] **Step 2: Run and verify RED**

Run: `npm test -- server/github/ingest-worker.test.ts`

Expected: FAIL because the worker is missing.

- [ ] **Step 3: Implement lifecycle**

Expose `{ runOnce, start, stop }`. For each leased task:

```ts
try {
  const normalized = normalizeGithubTask(task, currentGithubLogin)
  if (normalized.kind === 'control') await repository.applyControl(normalized)
  else await repository.ingestEvent(normalized)
  await relay.ack(task.taskId, task.leaseId)
} catch (error) {
  await relay.release(task.taskId, task.leaseId, safeGithubError(error))
}
```

Local transaction completion must precede acknowledgement. Start at the configured interval only when relay config exists. Wire lifecycle in `server/app.ts` and construction in `server/index.ts` without coupling it to the WeChat poller.

- [ ] **Step 4: Run tests and commit**

Run: `npm test -- server/github/ingest-worker.test.ts server/app-lifecycle.test.ts`

Expected: worker and lifecycle tests PASS. The lifecycle fixture supplies the smallest RSS repository/service dependencies accepted by `buildApp`, starts the app with injected fake GitHub workers, and asserts both `start()` on ready and `stop()` on close.

```bash
git add server/github/ingest-worker.ts server/github/ingest-worker.test.ts server/app.ts server/app-lifecycle.test.ts server/index.ts
git commit -m "feat: ingest leased GitHub events safely"
```

## Task 5: Grounded GitHub context analyzer and worker

**Files:**
- Create: `server/github/analyzer.ts`
- Create: `server/github/analyzer.test.ts`
- Create: `server/github/context-worker.ts`
- Create: `server/github/context-worker.test.ts`
- Modify: `server/app.ts`
- Modify: `server/index.ts`

- [ ] **Step 1: Write failing analyzer tests**

Test zero/multiple results, forged event IDs, context-only sources, invalid kind, invented deadline/assignee fixture, 401, 402, 429, timeout, and invalid JSON. Require every accepted item to cite at least one current-batch event.

- [ ] **Step 2: Implement analyzer contract**

Input messages include stable event ID, current/context role, repository, object, actor, current-user relation, occurred time, title/body, and URL. Output:

```ts
interface GithubInsightCandidate {
  kind: 'action' | 'notice'
  title: string
  detail: string
  sourceEventIds: string[]
  normalizedKey: string
}
```

The system prompt permits `action` only for assignee, requested reviewer, author/participant blocker, or responsible PR CI failure. Release is normally notice. Reject sources absent from input and any result with no current event.

- [ ] **Step 3: Write and implement worker tests**

Follow the WeChat context worker lifecycle: atomic claim, load frozen input, analyze, complete, safe failure, retry maximum, stale-claim recovery, no overlap, and `not_configured` when AI is absent.

- [ ] **Step 4: Run tests and wire lifecycle**

Run: `npm test -- server/github/analyzer.test.ts server/github/context-worker.test.ts`

Expected: all tests PASS. Add the worker to app ready/close hooks and instantiate it with existing AI config.

- [ ] **Step 5: Commit**

```bash
git add server/github/analyzer.ts server/github/analyzer.test.ts server/github/context-worker.ts server/github/context-worker.test.ts server/app.ts server/index.ts
git commit -m "feat: aggregate grounded GitHub insights"
```

## Task 6: GitHub API routes and minimal status

**Files:**
- Create: `server/routes/github.ts`
- Create: `server/routes/github.test.ts`
- Modify: `server/app.ts`
- Modify: `server/index.ts`

- [ ] **Step 1: Write failing route tests**

Cover:

```text
POST /api/github/connect
GET  /api/github/status
GET  /api/github/overview
GET  /api/github/insights/:id
POST /api/github/disconnect
```

`connect` returns an allowed `https://github.com/...` URL. Status returns only `connected|reconnect_required|not_connected`, repository count, management URL, and optional user-action message by default. Overview returns insights. Source detail returns ordered events and GitHub URLs. Missing insight is 404.

- [ ] **Step 2: Run and verify RED**

Run: `npm test -- server/routes/github.test.ts`

Expected: FAIL because routes are missing.

- [ ] **Step 3: Implement routes**

Keep operational fields behind `GET /api/github/status?details=1`; do not include relay token, delivery payload, GitHub tokens, or private errors. Validate every outbound management/source URL against `https://github.com` or the configured GitHub Enterprise host before returning it.

- [ ] **Step 4: Run tests and commit**

Run: `npm test -- server/routes/github.test.ts`

Expected: all route tests PASS.

```bash
git add server/routes/github.ts server/routes/github.test.ts server/app.ts server/index.ts
git commit -m "feat: expose GitHub insights and connection status"
```

## Task 7: Web cards, sources, and simplified settings

**Files:**
- Create: `src/github/api.ts`
- Create: `src/github/useGithubOverview.ts`
- Create: `src/github/useGithubOverview.test.tsx`
- Create: `src/github/GithubInsights.tsx`
- Create: `src/github/GithubInsights.test.tsx`
- Create: `src/github/GithubStatus.tsx`
- Create: `src/github/GithubStatus.test.tsx`
- Modify: `src/App.tsx`
- Modify: `src/App.test.tsx`
- Modify: `src/styles.css`

- [ ] **Step 1: Write failing hook tests**

Mirror the proven visibility-aware overview pattern: initial load, 15-second refresh, pause hidden, refresh on focus, preserve last success after error, abort on unmount.

- [ ] **Step 2: Write failing component tests**

Render action and notice cards with repository, object number/title, detail, and source count. Test that status shows only connection state, repository count, manage, and disconnect; detailed webhook/queue fields are absent until an error expands “连接详情”.

- [ ] **Step 3: Run and verify RED**

Run: `npm test -- src/github/*.test.tsx src/App.test.tsx`

Expected: FAIL because GitHub frontend modules are missing.

- [ ] **Step 4: Implement API, hook, and components**

Reuse current `signal--action`, `signal--new`, evidence drawer, polling error preservation, and source-opening patterns. Do not add a GitHub event timeline. `connect` opens the returned GitHub URL in a new browser tab. Source drawer renders chronological event excerpts and one “打开 GitHub” link per source.

- [ ] **Step 5: Integrate App and styles**

Add GitHub insight count to NOW, render cards beside existing sources, and add one GitHub row in settings. Add only scoped `.github-*` selectors and reuse typography/colors/spacing.

- [ ] **Step 6: Run tests and build**

Run: `npm test -- src/github/*.test.tsx src/App.test.tsx && npm run build`

Expected: frontend tests PASS and build succeeds.

- [ ] **Step 7: Commit**

```bash
git add src/github src/App.tsx src/App.test.tsx src/styles.css
git commit -m "feat: show GitHub actions and notices"
```

## Task 8: Full local flow and real GitHub acceptance

**Files:**
- Create: `server/github/github-flow.test.ts`
- Modify: `README.md`
- Modify: `.env.example`
- Modify: `docs/product-decisions.md`

- [ ] **Step 1: Write a database-backed full-flow test**

Lease fixture relay tasks for Issue assignment, PR review request, CI failure, and Release; run ingest; assert tasks ack only after local commit; advance time five minutes; run analyzer fixture; assert action/notice cards and exact source event IDs; run both workers again and assert no duplicates.

- [ ] **Step 2: Run automated verification**

Run:

```bash
npm test -- server/github/*.test.ts server/routes/github.test.ts src/github/*.test.tsx src/App.test.tsx
npm test
npm run build
git diff --check
```

Expected: focused and full suites PASS, build succeeds, diff check is empty.

- [ ] **Step 3: Perform real test-repository acceptance**

With the Vercel relay accepted:

1. Connect GitHub from settings and authorize only one test repository.
2. Create and assign an Issue to the authenticated user.
3. Create a PR and request the authenticated user as reviewer.
4. Complete one CI run.
5. Publish a test Release.
6. Verify grounded cards and GitHub links after the five-minute quiet window.
7. Stop the local server, create another Issue event, restart within seven days, and verify it is recovered.
8. Redeliver one Webhook and verify no duplicate card.
9. Remove repository authorization and verify subsequent events are not ingested.

- [ ] **Step 4: Document evidence and limits**

Record exact automated evidence, relay deployment, real event IDs without private bodies, detection/aggregation delays, offline recovery, redelivery dedupe, and repository removal. Keep `push`, public discovery, GitHub writes, and desktop packaging explicitly unimplemented.

- [ ] **Step 5: Commit**

```bash
git add server/github/github-flow.test.ts README.md .env.example docs/product-decisions.md
git commit -m "test: verify GitHub information flow"
```

## Completion boundary

This plan is complete only when both automated suites and the real test-repository flow pass. Vercel relay success alone does not prove local information aggregation; local fixture success does not prove GitHub App authorization or Webhook delivery. Report those layers separately.
