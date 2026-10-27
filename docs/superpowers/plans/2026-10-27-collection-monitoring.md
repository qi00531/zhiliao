# Collection Monitoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Receive authorized collection, liked-work, and followed-creator updates from the browser extension, persist them once, and turn goal-relevant items into user-confirmed task chains.

**Architecture:** The extension remains a read-only browser-session connector and sends normalized batches to a localhost-only endpoint. Zhiliao stores collection items independently from goals, then a separate goal-matching service creates suggestions and task chains without duplicating source content.

**Tech Stack:** Chrome Manifest V3 JavaScript, Fastify, PostgreSQL, TypeScript, React, Vitest/node:test.

---

### Task 1: Collection storage contract

**Files:**
- Create: `server/db/migrations/006_collection_monitoring.sql`
- Create: `server/collections/types.ts`
- Create: `server/collections/repository.ts`
- Test: `server/collections/repository.test.ts`

- [ ] Write database tests for idempotent source and item upserts.
- [ ] Run the focused test and verify it fails before the migration exists.
- [ ] Add collection sources, items, goals, matches, task chains, steps and activity events tables.
- [ ] Implement workspace-scoped repository methods and rerun the test.
- [ ] Commit the storage contract.

### Task 2: Secure extension ingestion API

**Files:**
- Create: `server/collections/service.ts`
- Create: `server/routes/collections.ts`
- Test: `server/routes/collections.test.ts`
- Modify: `server/app.ts`
- Modify: `server/index.ts`
- Modify: `server/config.ts`

- [ ] Write route tests for a valid batch, invalid platform, oversized batch and incorrect installation key.
- [ ] Run the route test and verify failure.
- [ ] Implement localhost-oriented keyed ingestion, field limits and idempotent storage.
- [ ] Register the dependency and rerun focused tests.
- [ ] Commit the ingestion API.

### Task 3: Goal matching and task-chain confirmation

**Files:**
- Create: `server/goals/service.ts`
- Create: `server/routes/goals.ts`
- Test: `server/goals/service.test.ts`
- Test: `server/routes/goals.test.ts`
- Modify: `server/app.ts`
- Modify: `server/index.ts`

- [ ] Write tests showing one item can be evaluated against multiple goals without duplication.
- [ ] Write tests proving a suggested chain is not active before confirmation.
- [ ] Implement goals, deterministic unconfigured state, suggestion persistence, confirmation and current-step replacement.
- [ ] Rerun focused tests and commit.

### Task 4: Minimal action board

**Files:**
- Create: `src/actions/types.ts`
- Create: `src/actions/api.ts`
- Create: `src/actions/ActionBoard.tsx`
- Test: `src/actions/ActionBoard.test.tsx`
- Modify: `src/App.tsx`
- Modify: `src/styles.css`

- [ ] Test future goal/current task/source rendering and past completed-task/knowledge rendering.
- [ ] Implement day/week/month views over the same action data.
- [ ] Keep chain and sources folded and allow current-step replacement.
- [ ] Run component tests and commit.

### Task 5: Extend the browser connector

**Files in `/mnt/d/抓取数据`:**
- Modify: `src/entity-parser.js`
- Create: `src/collection-context.js`
- Create: `src/zhiliao-client.js`
- Modify: `src/background.js`
- Modify: `src/content-collector.js`
- Modify: `manifest.json`
- Modify: `popup/popup-v2.html`
- Modify: `popup/popup-v2.js`
- Test: `tests/collection-context.test.js`
- Test: `tests/zhiliao-client.test.js`

- [ ] Test platform and collection-kind detection without retaining sensitive query values.
- [ ] Test normalized batches for Douyin, Xiaohongshu and Bilibili fixtures.
- [ ] Test that uploads omit headers, cookies, tokens and raw query strings.
- [ ] Add local endpoint/key settings and explicit enable switch.
- [ ] Send deduplicated batches to localhost and retain failed batches locally.
- [ ] Run `npm test` and `npm run check` in the extension project.

### Task 6: End-to-end verification and documentation

**Files:**
- Modify: `README.md`
- Modify: `docs/product-decisions.md`
- Test: `server/collections/collection-flow.test.ts`

- [ ] Add a database-backed extension-batch to confirmed-task-chain flow test.
- [ ] Document installation key, connector limits and truthful platform support states.
- [ ] Run tests, lint, TypeScript build, production build and database flow tests.
- [ ] Record which platforms have real captured-response verification and which remain experimental.

