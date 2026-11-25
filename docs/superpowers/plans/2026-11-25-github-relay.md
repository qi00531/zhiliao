# GitHub Relay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deploy a portable, read-only GitHub App relay that verifies and durably leases encrypted webhook events to an authorized Zhiliao client.

**Architecture:** A platform-neutral TypeScript core owns GitHub signature verification, installation binding, event filtering, encryption, deduplication, and PostgreSQL leasing. Thin Vercel and Fastify adapters translate HTTP requests into the same core request contract. Critical state lives only in PostgreSQL; no Vercel-specific queue, storage, cron, or background primitive is required.

**Tech Stack:** TypeScript, Node.js crypto/Web APIs, PostgreSQL, Zod, Vitest, Vercel Functions, Fastify test adapter.

---

## Scope and file map

Create a standalone relay under `github-relay/` so it can later be deployed independently from the local Zhiliao server:

- `github-relay/config.ts`: environment parsing with no secret values in errors.
- `github-relay/types.ts`: platform-neutral request/response and event contracts.
- `github-relay/crypto.ts`: webhook verification, AES-256-GCM payload encryption, client-token hashing.
- `github-relay/db/migrations/001_github_relay.sql`: installations, authorized repositories, delivery records, encrypted tasks, install sessions.
- `github-relay/repository.ts`: dedupe, installation binding, encrypted task writes, leasing, acknowledgement, expiry.
- `github-relay/github-api.ts`: GitHub OAuth/App API client behind an injected request function.
- `github-relay/core.ts`: route-independent handlers.
- `github-relay/adapters/vercel.ts`: Web `Request`/`Response` adapter.
- `github-relay/adapters/fastify.ts`: self-hosting adapter used by contract tests.
- `api/github/[...path].ts`: Vercel entrypoint only.
- `scripts/github-relay-migrate.ts`: relay database migration command.
- `vercel.json`: route and function settings, with no secrets.

The first deployment is single-workspace but the schema and APIs carry `workspace_id`. Provision one high-entropy `GITHUB_RELAY_CLIENT_TOKEN` in both the relay and the local Zhiliao environment; the relay stores only its SHA-256 hash. Multi-user account management is not part of this MVP.

## Task 1: Relay contracts, configuration, and schema

**Files:**
- Create: `github-relay/types.ts`
- Create: `github-relay/config.ts`
- Create: `github-relay/config.test.ts`
- Create: `github-relay/db/migrations/001_github_relay.sql`
- Create: `github-relay/migrations.test.ts`
- Create: `scripts/github-relay-migrate.ts`
- Modify: `package.json`

- [ ] **Step 1: Write failing configuration tests**

Create `github-relay/config.test.ts`:

```ts
// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readGithubRelayConfig } from './config'

const valid = {
  GITHUB_RELAY_DATABASE_URL: 'postgres://relay',
  GITHUB_APP_ID: '123',
  GITHUB_APP_CLIENT_ID: 'Iv1.test',
  GITHUB_APP_CLIENT_SECRET: 'client-secret',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN PRIVATE KEY-----\ntest\n-----END PRIVATE KEY-----',
  GITHUB_WEBHOOK_SECRET: 'w'.repeat(32),
  GITHUB_PAYLOAD_KEY: Buffer.alloc(32, 7).toString('base64'),
  GITHUB_RELAY_CLIENT_TOKEN: 'c'.repeat(32),
  GITHUB_RELAY_PUBLIC_URL: 'https://github-connector.example.com',
}

describe('readGithubRelayConfig', () => {
  it('parses a complete portable relay configuration', () => {
    expect(readGithubRelayConfig(valid)).toMatchObject({ appId: 123, publicUrl: valid.GITHUB_RELAY_PUBLIC_URL })
  })
  it('rejects a payload key that is not exactly 32 bytes', () => {
    expect(() => readGithubRelayConfig({ ...valid, GITHUB_PAYLOAD_KEY: Buffer.alloc(31).toString('base64') })).toThrow('GITHUB_PAYLOAD_KEY')
  })
  it('does not expose secret values in errors', () => {
    expect(() => readGithubRelayConfig({ ...valid, GITHUB_WEBHOOK_SECRET: '' })).toThrowError(expect.not.stringContaining('client-secret'))
  })
})
```

- [ ] **Step 2: Write failing migration assertions**

Create `github-relay/migrations.test.ts` and assert the SQL contains tables `github_relay_clients`, `github_install_sessions`, `github_installations`, `github_authorized_repositories`, `github_deliveries`, and `github_relay_tasks`; a unique `delivery_id`; statuses `pending, leased, acknowledged, retryable, failed, expired`; `encrypted_payload`, `iv`, and `auth_tag`; and no plaintext payload column.

- [ ] **Step 3: Run tests and verify RED**

Run: `npm test -- github-relay/config.test.ts github-relay/migrations.test.ts`

Expected: FAIL because the modules and migration do not exist.

- [ ] **Step 4: Define portable contracts**

Create `github-relay/types.ts`:

```ts
export interface RelayRequest {
  method: string
  path: string
  headers: Record<string, string | undefined>
  rawBody: Uint8Array
  query: URLSearchParams
}

export interface RelayResponse {
  status: number
  headers?: Record<string, string>
  body?: unknown
}

export type SupportedGithubEvent =
  | 'issues' | 'issue_comment' | 'pull_request' | 'pull_request_review'
  | 'pull_request_review_comment' | 'release' | 'workflow_run'
  | 'installation' | 'installation_repositories'

export interface GithubRelayTask {
  taskId: string
  deliveryId: string
  event: SupportedGithubEvent
  action: string
  installationId: string
  repositoryId: string | null
  occurredAt: string
  payload: unknown
  leaseId: string
  leaseUntil: string
}
```

- [ ] **Step 5: Implement config and migration**

Use Zod to require all variables from the test, decode `GITHUB_PAYLOAD_KEY`, and return secrets as `Uint8Array` or strings without logging. The migration must scope every row by `workspace_id`, store only `client_token_hash`, use foreign keys from repositories/deliveries/tasks to installations where applicable, set task expiry to `created_at + interval '7 days'`, and create indexes for pending/lease/expiry claims.

Add scripts:

```json
{
  "github-relay:migrate": "node --env-file=.env --import tsx scripts/github-relay-migrate.ts",
  "github-relay:test": "vitest run github-relay"
}
```

The migration runner must use its own `github_relay_schema_migrations` table and advisory lock so it can target a hosted relay database independently of the local app database.

- [ ] **Step 6: Run tests and verify GREEN**

Run: `npm test -- github-relay/config.test.ts github-relay/migrations.test.ts`

Expected: all tests PASS.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json github-relay/types.ts github-relay/config.ts github-relay/config.test.ts github-relay/db/migrations/001_github_relay.sql github-relay/migrations.test.ts scripts/github-relay-migrate.ts
git commit -m "feat: define portable GitHub relay schema"
```

## Task 2: Cryptographic boundaries

**Files:**
- Create: `github-relay/crypto.ts`
- Create: `github-relay/crypto.test.ts`

- [ ] **Step 1: Write failing crypto tests**

Cover the official HMAC fixture, one-byte payload tampering, missing/malformed signatures, AES-GCM round trip, authentication-tag tampering, and deterministic token hashing:

```ts
it('verifies GitHub sha256 signatures with the raw bytes', () => {
  expect(verifyGithubSignature(
    new TextEncoder().encode('Hello, World!'),
    "It's a Secret to Everybody",
    'sha256=757107ea0eb2509fc211221cce984b8a37570b6d7586c22c46f4379c8b043e17',
  )).toBe(true)
})

it('encrypts and authenticates a payload', () => {
  const sealed = encryptPayload(new TextEncoder().encode('{"private":true}'), Buffer.alloc(32, 3))
  expect(decryptPayload(sealed, Buffer.alloc(32, 3))).toEqual(new TextEncoder().encode('{"private":true}'))
})
```

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- github-relay/crypto.test.ts`

Expected: FAIL because `crypto.ts` is missing.

- [ ] **Step 3: Implement crypto helpers**

Export:

```ts
verifyGithubSignature(rawBody: Uint8Array, secret: string, signature: string | undefined): boolean
encryptPayload(rawBody: Uint8Array, key: Uint8Array): { ciphertext: Buffer; iv: Buffer; authTag: Buffer }
decryptPayload(input: { ciphertext: Uint8Array; iv: Uint8Array; authTag: Uint8Array }, key: Uint8Array): Uint8Array
hashClientToken(token: string): string
```

Use Node `createHmac`, `timingSafeEqual`, `randomBytes(12)`, and `aes-256-gcm`. Reject signatures of different lengths before calling `timingSafeEqual`. Never return or log keys.

- [ ] **Step 4: Run tests and commit**

Run: `npm test -- github-relay/crypto.test.ts`

Expected: all tests PASS.

```bash
git add github-relay/crypto.ts github-relay/crypto.test.ts
git commit -m "feat: secure GitHub relay payloads"
```

## Task 3: Durable delivery and leasing repository

**Files:**
- Create: `github-relay/repository.ts`
- Create: `github-relay/repository.test.ts`

- [ ] **Step 1: Write failing repository tests**

Use a query-recording fake for unit tests and a `TEST_GITHUB_RELAY_DATABASE_URL` integration block when available. Prove:

```ts
it('stores one encrypted task per delivery', async () => {
  expect(await repository.acceptDelivery(input)).toEqual({ accepted: true })
  expect(await repository.acceptDelivery(input)).toEqual({ accepted: false })
})

it('leases pending tasks atomically with skip locked', async () => {
  const tasks = await repository.leaseTasks('default', 'client-hash', 20, now)
  expect(tasks).toHaveLength(1)
  expect(lastClaimSql).toContain('for update skip locked')
})

it('acknowledges only the matching active lease and clears ciphertext', async () => {
  await repository.acknowledge('default', taskId, leaseId, now)
  expect(taskRow.encrypted_payload).toBeNull()
  expect(taskRow.status).toBe('acknowledged')
})
```

Also cover expired leases returning to `pending`, tasks older than 7 days becoming `expired`, repository authorization removal, and safe error truncation.

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- github-relay/repository.test.ts`

Expected: FAIL because `GithubRelayRepository` is missing.

- [ ] **Step 3: Implement repository methods**

Provide:

```ts
registerClient(workspaceId: string, tokenHash: string): Promise<void>
createInstallSession(workspaceId: string, stateHash: string, expiresAt: Date): Promise<void>
consumeInstallSession(stateHash: string, now: Date): Promise<{ workspaceId: string } | null>
upsertInstallation(input: InstallationInput): Promise<void>
replaceAuthorizedRepositories(workspaceId: string, installationId: string, repositories: RepositoryInput[]): Promise<void>
isAuthorized(workspaceId: string, installationId: string, repositoryId: string | null): Promise<boolean>
acceptDelivery(input: EncryptedDeliveryInput): Promise<{ accepted: boolean }>
leaseTasks(workspaceId: string, tokenHash: string, limit: number, now: Date): Promise<EncryptedLeasedTask[]>
acknowledge(workspaceId: string, tokenHash: string, taskId: string, leaseId: string, now: Date): Promise<boolean>
release(workspaceId: string, tokenHash: string, taskId: string, leaseId: string, code: string, retryable: boolean): Promise<boolean>
expire(now: Date): Promise<number>
```

All claim/ack/release operations must be transactions. Maximum lease batch is 50, lease duration is 5 minutes, failed attempts stop retrying after 5, and expired/acknowledged tasks clear ciphertext, IV, and auth tag while retaining delivery metadata.

- [ ] **Step 4: Run tests and commit**

Run: `npm test -- github-relay/repository.test.ts`

Expected: unit tests PASS; database tests PASS when `TEST_GITHUB_RELAY_DATABASE_URL` is configured and explicitly skip otherwise.

```bash
git add github-relay/repository.ts github-relay/repository.test.ts
git commit -m "feat: add durable GitHub relay leasing"
```

## Task 4: GitHub API and installation binding

**Files:**
- Create: `github-relay/github-api.ts`
- Create: `github-relay/github-api.test.ts`
- Create: `github-relay/install.ts`
- Create: `github-relay/install.test.ts`

- [ ] **Step 1: Write failing GitHub API tests**

Using an injected `fetch`, test OAuth code exchange, authenticated user lookup, accessible installation lookup, installation-token creation, and repository listing. Assert 401/403/429/5xx become safe typed errors without response bodies or credentials.

- [ ] **Step 2: Write failing install-flow tests**

Test that `startInstall` creates a 15-minute random state tied to the authenticated relay client and returns the GitHub authorization URL. Test that callback rejects missing, expired, replayed, or mismatched state and never trusts `installation_id` until `listUserInstallations()` proves association with the OAuth user.

- [ ] **Step 3: Run tests and verify RED**

Run: `npm test -- github-relay/github-api.test.ts github-relay/install.test.ts`

Expected: FAIL because the modules are missing.

- [ ] **Step 4: Implement the narrow API client and install service**

Define `GithubApi` methods matching the tests and `GithubInstallService`:

```ts
start(workspaceId: string): Promise<{ authorizeUrl: string }>
complete(input: { code: string; state: string; installationId?: string }): Promise<{ workspaceId: string; installationId: string; repositories: number }>
handleInstallationEvent(payload: unknown): Promise<void>
handleRepositorySelectionEvent(payload: unknown): Promise<void>
```

Generate GitHub App JWTs only inside `github-api.ts`; use RS256, maximum 10-minute lifetime, and a 60-second backdated `iat`. Installation access tokens never enter the database or client response.

- [ ] **Step 5: Run tests and commit**

Run: `npm test -- github-relay/github-api.test.ts github-relay/install.test.ts`

Expected: all tests PASS.

```bash
git add github-relay/github-api.ts github-relay/github-api.test.ts github-relay/install.ts github-relay/install.test.ts
git commit -m "feat: bind GitHub installations to relay clients"
```

## Task 5: Platform-neutral relay core

**Files:**
- Create: `github-relay/core.ts`
- Create: `github-relay/core.test.ts`

- [ ] **Step 1: Write failing webhook handler tests**

Test valid and invalid signatures, unsupported events, missing delivery IDs, unauthorized repositories, duplicate deliveries, installation/repository-selection control events, and one accepted Issue delivery. Assert the accepted path stores encrypted raw bytes before returning `202` and does not call an AI service.

- [ ] **Step 2: Write failing lease API tests**

Test `POST /v1/tasks/lease`, `/v1/tasks/:id/ack`, and `/v1/tasks/:id/release` with missing, invalid, and valid bearer tokens; body limits; maximum batch size; decryption only after client authentication; and lease mismatch returning 409.

- [ ] **Step 3: Run tests and verify RED**

Run: `npm test -- github-relay/core.test.ts`

Expected: FAIL because `createGithubRelayCore` is missing.

- [ ] **Step 4: Implement route-independent handlers**

Export:

```ts
export function createGithubRelayCore(deps: RelayDependencies) {
  return { handle(request: RelayRequest): Promise<RelayResponse> }
}
```

Routes:

```text
POST /v1/install/start
GET  /v1/install/callback
POST /v1/webhook
GET  /v1/status
POST /v1/tasks/lease
POST /v1/tasks/:taskId/ack
POST /v1/tasks/:taskId/release
POST /v1/disconnect
```

Limit webhook bodies to 10 MiB and lease/ack bodies to 64 KiB. Parse JSON only after signature verification for Webhooks. Return public error codes, never upstream bodies or secret configuration.

- [ ] **Step 5: Run tests and commit**

Run: `npm test -- github-relay/core.test.ts`

Expected: all core tests PASS.

```bash
git add github-relay/core.ts github-relay/core.test.ts
git commit -m "feat: implement GitHub relay HTTP core"
```

## Task 6: Vercel and Fastify portability adapters

**Files:**
- Create: `github-relay/adapters/vercel.ts`
- Create: `github-relay/adapters/fastify.ts`
- Create: `github-relay/adapters/contract.test.ts`
- Create: `api/github/[...path].ts`
- Create: `vercel.json`

- [ ] **Step 1: Write a shared adapter contract test**

Run the same cases against both adapters: exact raw bytes reach the core; duplicate headers normalize deterministically; query parameters survive; JSON response/status/headers match; a 10 MiB+ request is rejected before core invocation.

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- github-relay/adapters/contract.test.ts`

Expected: FAIL because both adapters are missing.

- [ ] **Step 3: Implement adapters**

The Vercel adapter exports a Web `Request` handler. The Fastify adapter registers one wildcard route with raw-body access and calls the same core. Neither adapter may import repository, GitHub API, crypto, or business modules directly.

`api/github/[...path].ts` constructs config, pool, repository, GitHub API, install service, and core once at module scope, then delegates each request. Set only a bounded function duration in `vercel.json`; do not configure cron, queue, KV, or Blob.

- [ ] **Step 4: Run tests and build**

Run: `npm test -- github-relay/adapters/contract.test.ts && npm run build`

Expected: adapter contract tests PASS and the existing app build remains green.

- [ ] **Step 5: Commit**

```bash
git add github-relay/adapters api/github vercel.json
git commit -m "feat: deploy portable GitHub relay adapters"
```

## Task 7: Relay end-to-end verification and deployment guide

**Files:**
- Create: `github-relay/relay-flow.test.ts`
- Create: `docs/github-relay-deployment.md`
- Modify: `.env.example`
- Modify: `docs/product-decisions.md`

- [ ] **Step 1: Write a database-backed relay flow test**

With `TEST_GITHUB_RELAY_DATABASE_URL`, migrate a disposable schema, register a client and installation, submit a signed Issue Webhook twice, lease once, decrypt once, acknowledge, lease again, and assert the second lease is empty and ciphertext has been cleared. Advance the injected clock eight days for an unacknowledged task and assert expiry removes ciphertext.

- [ ] **Step 2: Run and verify the flow test**

Run: `npm test -- github-relay/relay-flow.test.ts`

Expected: PASS with a test database; explicit SKIP without one.

- [ ] **Step 3: Document exact Vercel test deployment**

Document: provision hosted PostgreSQL; generate secrets with `openssl rand`; register a development GitHub App; set callback `${PUBLIC_URL}/api/github/v1/install/callback`; set Webhook URL `${PUBLIC_URL}/api/github/v1/webhook`; select only specified events and read permissions; apply relay migrations; deploy; start installation through the authenticated local client rather than manually trusting an installation ID.

Document migration away from Vercel: deploy Fastify adapter, migrate the relay DB, copy secrets, route the stable connector domain to the new server, temporarily keep old deployment read-only, verify leasing and Webhooks, then retire it.

- [ ] **Step 4: Run full relay verification**

Run:

```bash
npm test -- github-relay
npm run build
git diff --check
```

Expected: relay tests PASS, build succeeds, and diff check emits no output.

- [ ] **Step 5: Commit**

```bash
git add github-relay/relay-flow.test.ts docs/github-relay-deployment.md .env.example docs/product-decisions.md
git commit -m "test: verify GitHub relay lifecycle"
```

## Relay acceptance checkpoint

Stop after this plan. Before implementing local ingestion, verify on Vercel with one test repository:

1. Complete GitHub App installation and repository selection.
2. Deliver one real Issue event.
3. Confirm the event is encrypted at rest and leaseable by the configured client.
4. Redeliver the same GitHub delivery and confirm no duplicate task.
5. Acknowledge the lease and confirm encrypted payload deletion.
6. Confirm the Fastify adapter passes the same contract suite.

Do not claim the GitHub information chain is complete at this checkpoint; only the portable relay has been proven.
