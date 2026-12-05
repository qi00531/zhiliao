# WeChat Official Account Structure Research Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Safely prove where current WeChat stores official-account article notifications, how the encrypted DB/WAL changes after a real notification, and whether the metadata required by the approved product design can be extracted without retaining private content.

**Architecture:** Add a research-only path beside the production group-chat reader. It discovers `biz_message_*.db`, copies each DB with its WAL into private temporary directories, reuses the existing reviewed Windows helper to decrypt those copies, generates a values-free structural profile, and deletes every plaintext copy before returning. A before/after comparison identifies changed tables and candidate columns; this phase stops after documenting a supported/blocked contract and does not ingest articles.

**Tech Stack:** TypeScript, Node.js `fs/promises`, `node:sqlite`, Vitest, existing WeChat snapshot/WAL/decryption helper, JSON structural reports.

---

## Scope and stop condition

This plan implements only the mandatory research checkpoint in `docs/superpowers/specs/2026-12-05-wechat-official-account-local-monitoring-design.md`.

It must not create production article tables, polling workers, APIs, UI, AI jobs, or information-store records. Those require a second implementation plan after the real structure is known.

Stop after Task 5 and report one of these exact outcomes:

- `supported`: the real notification exposes a stable account identity, one stable identity per article, title, trustworthy time semantics, and an `https://mp.weixin.qq.com/` URL, including every child article in a multi-article push;
- `partially_supported`: the location and change are proven, but one or more required metadata fields cannot yet be mapped safely;
- `blocked`: the notification is absent from the researched databases, decryption cannot be made stable, or values-free evidence cannot distinguish the relevant records.

Do not proceed to production implementation under `partially_supported` or `blocked`.

## File map

- Modify `server/wechat/snapshot.ts`: discover official-account database shards separately from ordinary message shards.
- Modify `server/wechat/snapshot.test.ts`: prove strict shard selection and account isolation.
- Create `server/wechat/official-account-profile.ts`: read-only, values-free SQLite structure and column-signal profiler.
- Create `server/wechat/official-account-profile.test.ts`: prove reports contain structure and aggregate signals but no source values.
- Create `server/wechat/official-account-research.ts`: orchestrate snapshot, decrypt, validate, profile, cleanup, and report comparison.
- Create `server/wechat/official-account-research.test.ts`: prove cleanup, failure closure, and deterministic before/after comparison.
- Create `server/wechat/official-account-research-cli.ts`: one-shot local command using existing WeChat environment configuration.
- Modify `package.json`: expose `wechat:official-account:research`.
- Modify `server/wechat/windows/README.md`: document the research command and privacy boundary.
- Modify `docs/product-decisions.md`: record only sanitized real evidence and the supported/partial/blocked conclusion.

### Task 1: Discover official-account database shards without changing group-chat selection

**Files:**
- Modify: `server/wechat/snapshot.ts`
- Modify: `server/wechat/snapshot.test.ts`

- [ ] **Step 1: Write the failing shard-resolution tests**

Extend the existing `describe('WeChat account resolution', ...)` block in `server/wechat/snapshot.test.ts`:

```ts
import {
  AmbiguousWechatAccountError,
  SnapshotUnstableError,
  copyWechatSnapshot,
  defaultSnapshotIo,
  removeWechatSnapshot,
  resolveWechatAccountDirectory,
  resolveWechatDatabaseSet,
  resolveWechatOfficialAccountDatabaseSet,
} from './snapshot'

it('selects only numbered biz_message shards for official-account research', async () => {
  const root = tempDir()
  const messageDir = join(root, 'db_storage', 'message')
  mkdirSync(messageDir, { recursive: true })
  for (const name of [
    'biz_message_10.db',
    'biz_message_2.db',
    'biz_message_fts.db',
    'message_0.db',
    'message_resource.db',
  ]) writeFileSync(join(messageDir, name), 'x')

  const set = await resolveWechatOfficialAccountDatabaseSet(root)

  expect(set.bizMessages.map((path) => path.split('/').pop()))
    .toEqual(['biz_message_2.db', 'biz_message_10.db'])
})

it('fails closed when no official-account shard exists', async () => {
  const root = tempDir()
  mkdirSync(join(root, 'db_storage', 'message'), { recursive: true })
  writeFileSync(join(root, 'db_storage', 'message', 'message_0.db'), 'x')

  await expect(resolveWechatOfficialAccountDatabaseSet(root))
    .rejects.toThrow('No biz_message_<n>.db')
})
```

- [ ] **Step 2: Run the tests and verify RED**

Run:

```bash
npm test -- server/wechat/snapshot.test.ts
```

Expected: TypeScript/Vitest fails because `resolveWechatOfficialAccountDatabaseSet` is not exported.

- [ ] **Step 3: Implement strict natural-order shard discovery**

Add this focused type and function to `server/wechat/snapshot.ts`, leaving `WechatDatabaseSet` and `resolveWechatDatabaseSet` unchanged:

```ts
export interface WechatOfficialAccountDatabaseSet {
  bizMessages: string[]
}

function numberedShard(name: string) {
  const match = /^biz_message_(\d+)\.db$/.exec(name)
  return match ? Number.parseInt(match[1], 10) : null
}

export async function resolveWechatOfficialAccountDatabaseSet(
  accountDirectory: string,
): Promise<WechatOfficialAccountDatabaseSet> {
  const account = await resolveWechatDatabasePath(accountDirectory)
  const messageDir = join(account, 'db_storage', 'message')
  const entries = await readdir(messageDir)
  const bizMessages = entries
    .map((name) => ({ name, shard: numberedShard(name) }))
    .filter((entry): entry is { name: string; shard: number } => entry.shard !== null)
    .sort((left, right) => left.shard - right.shard)
    .map((entry) => join(messageDir, entry.name))
  if (bizMessages.length === 0) throw new Error(`No biz_message_<n>.db under ${messageDir}`)
  return { bizMessages }
}
```

- [ ] **Step 4: Run the focused test and verify GREEN**

Run:

```bash
npm test -- server/wechat/snapshot.test.ts
```

Expected: all snapshot tests pass; the existing ordinary-message test still proves that `resolveWechatDatabaseSet` excludes `biz_message_*.db`.

- [ ] **Step 5: Commit the isolated resolver**

```bash
git add server/wechat/snapshot.ts server/wechat/snapshot.test.ts
git commit -m "feat: discover WeChat official account databases"
```

### Task 2: Build a values-free SQLite structure profiler

**Files:**
- Create: `server/wechat/official-account-profile.ts`
- Create: `server/wechat/official-account-profile.test.ts`

- [ ] **Step 1: Write the failing privacy and signal tests**

Create `server/wechat/official-account-profile.test.ts`:

```ts
// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { profileOfficialAccountDatabase } from './official-account-profile'

const directories: string[] = []

function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'zhiliao-official-profile-'))
  directories.push(directory)
  const path = join(directory, 'biz_message_0.db')
  const db = new DatabaseSync(path)
  db.exec(`
    create table feeds(
      local_id integer primary key,
      account_id text not null,
      payload text,
      created_at integer
    );
    create index feeds_account on feeds(account_id);
  `)
  db.prepare('insert into feeds values (?,?,?,?)').run(
    7,
    'private-account-id',
    '<item><title>private-title</title><url>https://mp.weixin.qq.com/s?secret=1</url></item>',
    1_765_000_000,
  )
  db.close()
  return path
}

afterEach(() => {
  while (directories.length) rmSync(directories.pop()!, { recursive: true, force: true })
})

describe('profileOfficialAccountDatabase', () => {
  it('reports structure and aggregate signals without returning values', () => {
    const report = profileOfficialAccountDatabase(fixture(), 'biz_message_0')
    expect(report).toMatchObject({
      database: 'biz_message_0',
      quickCheck: 'ok',
      tables: [{
        name: 'feeds',
        rowCount: 1,
        columns: expect.arrayContaining([
          expect.objectContaining({ name: 'payload', declaredType: 'TEXT', mpUrlRows: 1 }),
          expect.objectContaining({ name: 'created_at', integerRows: 1 }),
        ]),
        indexes: ['feeds_account'],
      }],
    })
    const serialized = JSON.stringify(report)
    expect(serialized).not.toContain('private-account-id')
    expect(serialized).not.toContain('private-title')
    expect(serialized).not.toContain('secret=1')
  })

  it('rejects a database that fails quick_check', () => {
    const path = fixture()
    writeFileSync(path, Buffer.from('not a sqlite database'))
    expect(() => profileOfficialAccountDatabase(path, 'biz_message_0')).toThrow()
  })
})
```

- [ ] **Step 2: Run the test and verify RED**

Run:

```bash
npm test -- server/wechat/official-account-profile.test.ts
```

Expected: FAIL because `official-account-profile.ts` does not exist.

- [ ] **Step 3: Implement the report contract and safe aggregate queries**

Create `server/wechat/official-account-profile.ts` with these exported contracts:

```ts
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

export interface OfficialAccountColumnProfile {
  name: string
  declaredType: string
  notNull: boolean
  primaryKey: boolean
  nonNullRows: number
  textRows: number
  integerRows: number
  blobRows: number
  mpUrlRows: number
  xmlLikeRows: number
  jsonLikeRows: number
  minInteger: number | null
  maxInteger: number | null
  maxBytes: number
}

export interface OfficialAccountTableProfile {
  name: string
  rowCount: number
  schemaHash: string
  columns: OfficialAccountColumnProfile[]
  indexes: string[]
}

export interface OfficialAccountDatabaseProfile {
  database: string
  quickCheck: 'ok'
  tables: OfficialAccountTableProfile[]
}
```

Implement `profileOfficialAccountDatabase(path, label)` using `new DatabaseSync(path, { readOnly: true })`. Only inspect user tables returned by:

```sql
select name, coalesce(sql, '') as sql
from sqlite_master
where type='table' and name not like 'sqlite_%'
order by name
```

For every table, quote identifiers by doubling `"`, then compute counts with aggregate SQL. The text signals must be counts only:

```sql
sum(case when typeof("column")='text' then 1 else 0 end)
sum(case when typeof("column")='text' and instr("column", 'mp.weixin.qq.com') > 0 then 1 else 0 end)
sum(case when typeof("column")='text' and ltrim("column") like '<%' then 1 else 0 end)
sum(case when typeof("column")='text' and (ltrim("column") like '{%' or ltrim("column") like '[%') then 1 else 0 end)
```

Hash normalized `sqlite_master.sql` with SHA-256 for `schemaHash`; never return the SQL string itself. Return only column names, declared types, constraints, index names, counts, integer bounds, and maximum byte lengths. Always close the database in `finally`. Throw `official_account_quick_check_failed` unless `pragma quick_check` is exactly `ok`.

- [ ] **Step 4: Run the profiler tests and verify GREEN**

Run:

```bash
npm test -- server/wechat/official-account-profile.test.ts
```

Expected: 2 tests pass, and the serialized report contains none of the inserted private values.

- [ ] **Step 5: Commit the profiler**

```bash
git add server/wechat/official-account-profile.ts server/wechat/official-account-profile.test.ts
git commit -m "feat: profile WeChat databases without content"
```

### Task 3: Orchestrate private snapshot, decryption, profiling, cleanup, and comparison

**Files:**
- Create: `server/wechat/official-account-research.ts`
- Create: `server/wechat/official-account-research.test.ts`

- [ ] **Step 1: Write failing orchestration tests**

Create `server/wechat/official-account-research.test.ts` with a temporary account fixture containing `db_storage/message/biz_message_0.db`. Use a fake `WechatDecryptor` that copies each input database to its output path and returns `{ ok: true, status: 'ok', pages: 1, walFrames: 0, walCommitted: 0, mode: 'full' }`.

Cover these exact cases:

```ts
it('profiles every shard and removes encrypted and plaintext temp directories')
it('removes every temp directory when decryption fails')
it('reports added rows and changed column signals without source values')
it('rejects comparisons whose database labels do not match')
```

The successful test must assert that every path observed by the fake decryptor no longer exists after `researchOfficialAccountStructure` resolves. The failure test must make the fake decryptor throw `new Error('fixture decrypt failed')` and assert the same cleanup.

The comparison fixture must produce this shape:

```ts
expect(compareOfficialAccountProfiles(before, after)).toEqual({
  databases: [{
    database: 'biz_message_0',
    tables: [{
      table: 'feeds',
      beforeRows: 1,
      afterRows: 2,
      addedRows: 1,
      changedColumns: expect.arrayContaining(['payload', 'created_at']),
    }],
  }],
})
```

- [ ] **Step 2: Run the test and verify RED**

Run:

```bash
npm test -- server/wechat/official-account-research.test.ts
```

Expected: FAIL because the research module does not exist.

- [ ] **Step 3: Implement the one-shot research operation**

Create `server/wechat/official-account-research.ts` exporting:

```ts
export interface OfficialAccountResearchReport {
  generatedAt: string
  decrypt: Array<{
    database: string
    pages: number
    walFrames: number
    walCommitted: number
    mode: 'full' | 'incremental'
  }>
  profiles: OfficialAccountDatabaseProfile[]
}

export async function researchOfficialAccountStructure(options: {
  accountDirectory: string
  decryptor: WechatDecryptor
  now?: () => Date
}): Promise<OfficialAccountResearchReport>

export function compareOfficialAccountProfiles(
  before: OfficialAccountResearchReport,
  after: OfficialAccountResearchReport,
): OfficialAccountResearchDiff
```

Implementation rules:

1. Resolve shards with `resolveWechatOfficialAccountDatabaseSet`.
2. Snapshot every shard using `copyWechatSnapshot({ databasePath, targetName: `biz_message_${index}` })`.
3. Create one private plaintext directory with `mkdtemp`, then `chmod(..., 0o700)`.
4. Call the existing `WechatDecryptor` directly with one named job per shard.
5. Require one successful result per job and validate each output with `validateDecryptedDatabase`.
6. Profile each plaintext output with `profileOfficialAccountDatabase`.
7. Return only the safe report contract above.
8. In a single `finally`, recursively remove all snapshot directories and the plaintext directory, regardless of which stage failed.

`compareOfficialAccountProfiles` must require identical database labels, compare tables by name, and mark a column changed when any aggregate count, integer bound, or maximum byte length changed. It must not accept or return raw cell values.

- [ ] **Step 4: Run the focused research tests and verify GREEN**

Run:

```bash
npm test -- server/wechat/official-account-research.test.ts
```

Expected: all four tests pass, including cleanup on failure.

- [ ] **Step 5: Run the complete WeChat unit suite**

Run:

```bash
npm test -- server/wechat
```

Expected: all WeChat tests pass; no PostgreSQL test is represented as passed if its configured test database is absent.

- [ ] **Step 6: Commit orchestration and comparison**

```bash
git add server/wechat/official-account-research.ts server/wechat/official-account-research.test.ts
git commit -m "feat: research WeChat official account storage"
```

### Task 4: Add a safe local research command and operator documentation

**Files:**
- Create: `server/wechat/official-account-research-cli.ts`
- Modify: `package.json`
- Modify: `server/wechat/windows/README.md`
- Test: `server/wechat/official-account-research.test.ts`

- [ ] **Step 1: Add a failing test for serialized output privacy**

Export a pure `serializeOfficialAccountResearch(report)` function from the research module and add a test asserting:

```ts
const output = serializeOfficialAccountResearch(report)
expect(() => JSON.parse(output)).not.toThrow()
expect(output).not.toContain('private-title')
expect(output).not.toContain('secret=1')
expect(output).not.toContain('WECHAT_KEY_HELPER')
expect(output).toContain('schemaHash')
```

The serializer may include field names such as `mpUrlRows`; it must not include cell values, paths, environment variables, helper arguments, or query parameters.

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```bash
npm test -- server/wechat/official-account-research.test.ts
```

Expected: FAIL because `serializeOfficialAccountResearch` is not exported.

- [ ] **Step 3: Implement the serializer and CLI**

Implement the serializer as stable pretty JSON over the safe report only. Create `server/wechat/official-account-research-cli.ts`:

```ts
import { readWechatConfig, resolveConfiguredAccount } from './config'
import { WindowsKeyHelperDecryptor } from './decrypt'
import {
  researchOfficialAccountStructure,
  serializeOfficialAccountResearch,
} from './official-account-research'

async function main() {
  const config = readWechatConfig(process.env)
  if (!config.keyHelperPath) throw new Error('WECHAT_KEY_HELPER is required')
  if (!config.stateDirectory) throw new Error('WECHAT_STATE_DIR is required')
  const accountDirectory = await resolveConfiguredAccount(config)
  const decryptor = new WindowsKeyHelperDecryptor({
    helperPath: config.keyHelperPath,
    stateDirectory: config.stateDirectory,
  })
  const report = await researchOfficialAccountStructure({ accountDirectory, decryptor })
  process.stdout.write(`${serializeOfficialAccountResearch(report)}\n`)
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : 'unknown'
  process.stderr.write(`${JSON.stringify({ status: 'failed', error: message.slice(0, 200) })}\n`)
  process.exitCode = 1
})
```

Add this script to `package.json`:

```json
"wechat:official-account:research": "node --env-file=.env --import tsx server/wechat/official-account-research-cli.ts"
```

- [ ] **Step 4: Document exact safe usage**

Append a section to `server/wechat/windows/README.md` explaining:

```markdown
## 公众号结构研究命令

`npm run wechat:official-account:research` 只输出表名、字段名、声明类型、索引名、行数、长度和内容类型命中计数。它不输出字段值、文章标题、文章链接、数据库路径、helper 参数或密钥。

每次运行都会重新创建加密快照和临时明文副本；命令完成或失败后均删除这些目录。该命令只用于冻结当前微信版本的真实存储契约，不会写入知了信息库，也不会启动持续轮询。
```

- [ ] **Step 5: Run unit, build, and diff checks**

Run:

```bash
npm test -- server/wechat/official-account-profile.test.ts server/wechat/official-account-research.test.ts server/wechat/snapshot.test.ts
npm run build
git diff --check
```

Expected: all selected tests pass, TypeScript/Vite build passes, and `git diff --check` prints nothing.

- [ ] **Step 6: Commit the research command**

```bash
git add package.json server/wechat/official-account-research-cli.ts server/wechat/official-account-research.ts server/wechat/official-account-research.test.ts server/wechat/windows/README.md
git commit -m "feat: add safe WeChat official account research command"
```

### Task 5: Run the real before/after checkpoint and record the decision

**Files:**
- Modify: `docs/product-decisions.md`
- Do not commit: `/tmp/zhiliao-official-before.json`
- Do not commit: `/tmp/zhiliao-official-after.json`

- [ ] **Step 1: Verify the environment without exposing secrets**

Run:

```bash
node --env-file=.env -e "for (const key of ['WECHAT_KEY_HELPER','WECHAT_STATE_DIR']) { if (!process.env[key]) throw new Error(key + ' missing') }; console.log('wechat research environment ready')"
```

Expected: `wechat research environment ready`. Do not print environment values.

- [ ] **Step 2: Capture the sanitized baseline report**

Run:

```bash
npm run wechat:official-account:research > /tmp/zhiliao-official-before.json
node -e "const r=require('/tmp/zhiliao-official-before.json'); console.log({databases:r.profiles.length,tables:r.profiles.reduce((n,d)=>n+d.tables.length,0)})"
```

Expected: at least one database and one table, with no article title or URL printed.

- [ ] **Step 3: Pause for one controlled real notification**

Ask the user to choose one already visible official account and wait for, or trigger through a normal platform action, one non-sensitive article notification. Record the notification arrival time locally. Do not ask for a password, Cookie, QR-code export, private article, or source database.

If no controlled notification can be produced, stop with `partially_supported`; do not substitute an old record and claim incremental validation.

- [ ] **Step 4: Capture the sanitized after report and compare it**

Run:

```bash
npm run wechat:official-account:research > /tmp/zhiliao-official-after.json
node --env-file=.env --import tsx -e "import {readFileSync} from 'node:fs'; import {compareOfficialAccountProfiles} from './server/wechat/official-account-research.ts'; const before=JSON.parse(readFileSync('/tmp/zhiliao-official-before.json','utf8')); const after=JSON.parse(readFileSync('/tmp/zhiliao-official-after.json','utf8')); console.log(JSON.stringify(compareOfficialAccountProfiles(before,after),null,2))"
```

Expected: at least one changed table with a positive `addedRows` or changed aggregate column signals. If there is no change, repeat once after confirming the notification is visible in desktop WeChat; after a second no-change result, stop with `blocked` and record that `biz_message_*.db` was not proven as the notification store.

- [ ] **Step 5: Inspect only the changed rows locally and freeze the contract**

Use the temporary plaintext copy only inside a modified local research run; do not redirect raw query results to a file, test snapshot, terminal transcript, issue, commit, or model prompt. Confirm locally:

- which table gains or changes a row;
- which column contains the stable account identity;
- whether account display name is in the same DB or requires an existing contact/session mapping;
- which field or nested payload member identifies each article;
- which field contains the title;
- whether the article URL is a direct `https://mp.weixin.qq.com/` URL and which query components are stable;
- whether the time is publication time or receipt time;
- how a multi-article push represents child articles and their order.

Record only schema paths such as `table.column` or `table.payload.member`, types, nullability, cardinality, hashes, counts, and time semantics. Do not record actual titles, account names, IDs, URLs, or payloads.

- [ ] **Step 6: Run a multi-article verification or report the precise limitation**

If the controlled push contains multiple articles, verify every child directly. Otherwise inspect an existing multi-article row locally only to determine structure, without importing it or recording values. If neither is available, use `partially_supported`; do not claim multi-article completeness.

- [ ] **Step 7: Append the sanitized decision record**

Add a dated entry to `docs/product-decisions.md` with:

- WeChat desktop version;
- names of researched DB files, without user-specific absolute paths;
- `quick_check` result, page count, WAL frame counts, and full/incremental mode;
- changed table and column paths without values;
- proven identity, URL, and time semantics;
- multi-article result;
- detection delay measured from desktop arrival to the second report;
- outcome exactly `supported`, `partially_supported`, or `blocked`;
- explicit statement that no production ingestion, API, UI, or AI flow was run.

- [ ] **Step 8: Delete temporary reports**

Run:

```bash
rm /tmp/zhiliao-official-before.json /tmp/zhiliao-official-after.json
```

Expected: both sanitized temporary reports are removed. The research command itself must already have removed all plaintext database copies.

- [ ] **Step 9: Verify and commit only the decision record**

Run:

```bash
npm test -- server/wechat
npm run build
git diff --check
git status --short
```

Expected: WeChat tests and build pass, diff check is empty, and no database, WAL, SHM, JSON report, key material, or unrelated pre-existing untracked file is staged.

Commit:

```bash
git add docs/product-decisions.md
git commit -m "docs: record WeChat official account storage research"
```

### Task 6: Stop and prepare the production-plan handoff

**Files:**
- Read: `docs/product-decisions.md`
- Read: `docs/superpowers/specs/2026-12-05-wechat-official-account-local-monitoring-design.md`
- Do not modify production code in this task.

- [ ] **Step 1: Check the recorded outcome**

If the outcome is `supported`, prepare a second plan covering production parser fixtures, authorization/baseline migrations, incremental repository, information-store ingestion, title-level relevance analysis, APIs, UI, and real end-to-end acceptance using the frozen field contract.

If the outcome is `partially_supported` or `blocked`, report the exact missing proof and stop. Do not write an implementation plan that guesses the missing schema.

- [ ] **Step 2: Report evidence categories separately**

The handoff must distinguish:

- automated verification of the research utilities;
- real DB decryption and `quick_check` evidence;
- real before/after notification evidence;
- unperformed production ingestion and UI work.

Do not describe this research plan as completing公众号同步.
