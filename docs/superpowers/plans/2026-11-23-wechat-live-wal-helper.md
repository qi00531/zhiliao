# 微信实时 WAL 本机 Helper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 每轮只读取得微信 4.x 数据库密钥，优先应用同一 WAL 代的新提交帧，并在 checkpoint/reset 时安全回退完整快照，使授权群新消息可靠进入知了。

**Architecture:** Windows 私有 Python helper 独占密钥、SQLCipher 解密和持久明文基线；Node.js 只负责账号授权、调用协议、SQLite 验证与消息入库。helper 以 WAL 代和累计校验和判断能否增量，任何不连续都完整回退，且只在临时副本验证通过后原子替换基线。

**Tech Stack:** Python 3.14、PyCryptodomex、Windows `ReadProcessMemory`、TypeScript、Node.js、SQLite、PostgreSQL、Vitest、Python `unittest`。

---

## 文件结构

- Create: `server/wechat/incremental.ts` — 不含密钥的 WAL 增量状态、同代判定和回退原因。
- Create: `server/wechat/incremental.test.ts` — WAL 同代追加、reset、checkpoint 和状态损坏测试。
- Modify: `server/wechat/decrypt.ts` — helper v2 参数、严格输出协议和私有状态目录。
- Modify: `server/wechat/decrypt.test.ts` — v2 调用及敏感输出拒绝测试。
- Modify: `server/wechat/config.ts` — `WECHAT_STATE_DIR` 配置。
- Modify: `server/wechat/config.test.ts` — 状态目录配置测试。
- Modify: `server/wechat/pipeline.ts` — 让 helper 管理完整/增量快照，成功后读取已验证明文结果。
- Modify: `server/wechat/pipeline.test.ts` — 增量成功、完整回退和失败不推进测试。
- Create locally only: `local-private/wechat-helper/key_helper.py` — Config.Cipher 提取、解密、WAL 增量和原子基线。
- Create locally only: `local-private/wechat-helper/test_key_helper.py` — 合成内存、SQLCipher 和 WAL 测试。
- Create locally only: `local-private/wechat-helper/key-helper.ps1` — 现有 Node 协议的稳定入口。
- Modify: `server/wechat/windows/README.md` — 安装、协议、安全边界和恢复说明。
- Modify: `docs/product-decisions.md` — 真实端到端结果；只记录元数据。

`local-private/` 必须保持未跟踪，helper 与状态目录不得进入提交。

### Task 1: 定义增量状态与回退判定

**Files:**
- Create: `server/wechat/incremental.ts`
- Create: `server/wechat/incremental.test.ts`

- [ ] **Step 1: 写同代追加的失败测试**

```ts
it('continues only when the database stamp and WAL generation are unchanged', () => {
  const previous = state({ committedFrames: 12, checksum0: 10, checksum1: 20 })
  const current = observation({ committedFrames: 15, prefixChecksum0: 10, prefixChecksum1: 20 })
  expect(decideWechatIncrement(previous, current)).toEqual({ mode: 'incremental', fromFrame: 12 })
})
```

- [ ] **Step 2: 运行测试并确认因模块不存在而失败**

Run: `npm test -- server/wechat/incremental.test.ts`

Expected: FAIL，提示无法导入 `./incremental`。

- [ ] **Step 3: 实现最小状态类型与同代判定**

```ts
export interface FileStamp {
  size: number
  mtimeMs: number
  headerHex: string
}

export interface WalGeneration {
  magic: number
  version: number
  pageSize: number
  checkpointSequence: number
  salt1: number
  salt2: number
}

export interface WechatIncrementState {
  database: FileStamp
  wal: WalGeneration
  committedFrames: number
  checksum0: number
  checksum1: number
}

export interface WechatIncrementObservation {
  database: FileStamp
  wal: WalGeneration
  committedFrames: number
  prefixChecksum0: number
  prefixChecksum1: number
  baselineExists: boolean
}

export type IncrementDecision =
  | { mode: 'incremental'; fromFrame: number }
  | { mode: 'full'; reason: 'no_state' | 'database_changed' | 'wal_reset' | 'wal_replaced' | 'checksum_mismatch' | 'baseline_missing' }

function sameDatabaseStamp(left: FileStamp, right: FileStamp) {
  return left.size === right.size && left.mtimeMs === right.mtimeMs && left.headerHex === right.headerHex
}

function sameWalGeneration(left: WalGeneration, right: WalGeneration) {
  return left.magic === right.magic
    && left.version === right.version
    && left.pageSize === right.pageSize
    && left.checkpointSequence === right.checkpointSequence
    && left.salt1 === right.salt1
    && left.salt2 === right.salt2
}

export function decideWechatIncrement(previous: WechatIncrementState | null, current: WechatIncrementObservation): IncrementDecision {
  if (!previous) return { mode: 'full', reason: 'no_state' }
  if (!current.baselineExists) return { mode: 'full', reason: 'baseline_missing' }
  if (!sameDatabaseStamp(previous.database, current.database)) return { mode: 'full', reason: 'database_changed' }
  if (!sameWalGeneration(previous.wal, current.wal)) return { mode: 'full', reason: 'wal_replaced' }
  if (current.committedFrames < previous.committedFrames) return { mode: 'full', reason: 'wal_reset' }
  if (current.prefixChecksum0 !== previous.checksum0 || current.prefixChecksum1 !== previous.checksum1) {
    return { mode: 'full', reason: 'checksum_mismatch' }
  }
  return { mode: 'incremental', fromFrame: previous.committedFrames }
}
```

- [ ] **Step 4: 增加 reset、checkpoint、checksum 和缺失基线测试**

每个测试只改变一个字段，并断言具体 `reason`；不得用 WAL 文件大小作为代际判据。

- [ ] **Step 5: 运行测试至通过并提交**

Run: `npm test -- server/wechat/incremental.test.ts server/wechat/wal.test.ts`

Commit: `git add server/wechat/incremental.ts server/wechat/incremental.test.ts && git commit -m "feat: classify WeChat WAL incremental state"`

### Task 2: 扩展 helper v2 协议

**Files:**
- Modify: `server/wechat/decrypt.ts`
- Modify: `server/wechat/decrypt.test.ts`
- Modify: `server/wechat/config.ts`
- Modify: `server/wechat/config.test.ts`

- [ ] **Step 1: 写失败测试，要求显式私有状态目录**

```ts
it('passes a private state directory without exposing it in output', async () => {
  const calls: string[][] = []
  const decryptor = new WindowsKeyHelperDecryptor({
    helperPath: '/private/key-helper.ps1',
    stateDirectory: '/private/state',
    exec: async (_command, args) => {
      calls.push(args)
      return { stdout: 'RESULT|message_0|ok|10|4|2|incremental\n' }
    },
  })
  await decryptor.decrypt([{ name: 'message_0', databasePath: '/input/message_0.db', outputPath: '/out/message_0.db' }])
  expect(calls[0]).toContain('-StateDirectory')
})
```

- [ ] **Step 2: 运行测试并确认构造参数缺失导致失败**

Run: `npm test -- server/wechat/decrypt.test.ts server/wechat/config.test.ts`

- [ ] **Step 3: 增加 `WECHAT_STATE_DIR` 和 helper v2 参数**

默认不猜路径：未配置时 `wechat:once` 必须失败关闭。调用形态：

```text
powershell.exe ... -File <helper> -Jobs <jobs> -StateDirectory <private-dir> -ProtocolVersion 2
```

helper 结果扩展为：

```text
RESULT|<name>|ok|<pages>|<walFrames>|<walCommitted>|<full|incremental>
```

Node 只接受 `RESULT`、`STATS`；出现其他 stdout 行、重复 job、未知 job、非整数计数或敏感格式 `x'<hex>'` 时，本轮失败。

- [ ] **Step 4: 写并通过严格协议测试**

覆盖未知行、密钥样式、绝对路径、重复结果、遗漏结果和 `ERROR|<code>`；错误信息只保留白名单错误码。

- [ ] **Step 5: 运行测试并提交**

Run: `npm test -- server/wechat/decrypt.test.ts server/wechat/config.test.ts`

Commit: `git add server/wechat/decrypt.ts server/wechat/decrypt.test.ts server/wechat/config.ts server/wechat/config.test.ts && git commit -m "feat: add private state to WeChat helper protocol"`

### Task 3: 用 TDD 构建本机私有 helper

**Files:**
- Create locally only: `local-private/wechat-helper/key_helper.py`
- Create locally only: `local-private/wechat-helper/test_key_helper.py`
- Create locally only: `local-private/wechat-helper/key-helper.ps1`

- [ ] **Step 1: 建立本地 Python 测试入口并确认 RED**

先写测试导入以下公开函数：

```py
from key_helper import (
    candidates_from_config_blob,
    decrypt_page,
    decide_increment,
    parse_committed_wal,
    run_jobs,
)
```

Run: `py.exe -m unittest local-private/wechat-helper/test_key_helper.py -v`

Expected: ERROR，`ModuleNotFoundError: key_helper`。

- [ ] **Step 2: 实现并测试 Config.Cipher 纯函数**

使用固定 32 字节 XOR mask 和合成 blob；测试必须证明正确 key/salt 候选可恢复，随机 blob 返回空列表。不得在断言失败消息中打印候选值。

- [ ] **Step 3: 实现并测试单页 SQLCipher 4 解密**

用测试密钥生成一页 AES-CBC/HMAC-SHA512 夹具，断言第一页恢复 `SQLite format 3\0`，错误 key 返回 `key_not_found`，不打印 key。

- [ ] **Step 4: 实现并测试 WAL 完整性与增量决策**

合成 WAL 覆盖：同代新增提交帧、未提交尾帧、重复页、checksum 断链、salt 变化、truncate 和 commit 缩小逻辑页数。增量只返回上次 commit 之后、当前最后 commit 之前的帧。

- [ ] **Step 5: 实现 Windows Config.Cipher 扫描器**

从参考提交只移植以下最小能力：`VirtualQueryEx`、`ReadProcessMemory`、配置名引用、`+0x28` 配置指针、`+0x88` blob 与 HMAC 验证。删除 JSON 保存、CLI 密钥展示、全库导出和媒体功能。

- [ ] **Step 6: 实现原子明文基线**

完整模式解密 DB 并应用最后 commit；增量模式复制上一版明文基线，只应用新增提交帧。`quick_check` 通过后用 `os.replace()` 原子替换状态；任何异常删除临时副本并保留上一版。

- [ ] **Step 7: 实现 PowerShell 薄入口**

入口只校验 `-Jobs`、`-StateDirectory`、`-ProtocolVersion 2`，调用同目录 Python；不展开或回显 jobs，不打印异常堆栈。

- [ ] **Step 8: 运行本地测试与敏感输出扫描**

Run:

```bash
py.exe -m unittest local-private/wechat-helper/test_key_helper.py -v
rg -n "wx4_keys|print\(.*key|json\.dump.*key" local-private/wechat-helper
git status --short -- local-private
```

Expected: 测试通过；敏感输出扫描无命中；`local-private` 不出现在 Git 状态中。

### Task 4: 让轮询器使用 helper 的增量/完整结果

**Files:**
- Modify: `server/wechat/pipeline.ts`
- Create or Modify: `server/wechat/pipeline.test.ts`
- Modify: `server/wechat/decrypt.ts`

- [ ] **Step 1: 写失败测试：连续两轮第二轮为 incremental**

测试 decryptor 第一次返回 `full`，第二次返回 `incremental`；断言两轮都通过 SQLite 验证，消息游标只在 store 成功后推进。

- [ ] **Step 2: 写失败测试：helper 回退 full 时仍可继续**

模拟 WAL reset，helper 返回 `full`；断言不是错误，且不会把历史消息重新当新增消息。

- [ ] **Step 3: 重构快照职责**

Node 不再每轮预先完整复制所有 DB。它将明确账号下的源 DB 路径传给 helper；helper 负责只读 stamp、同代 WAL 增量读取和必要时完整稳定复制。输出明文仍写入 Node 创建的本轮私有目录，供现有 `decryptDatabaseSet` 和 `quick_check` 使用。

- [ ] **Step 4: 测试失败关闭与清理**

覆盖 helper 超时、key 未找到、quick_check 失败和 store 事务失败；断言文件状态、消息游标和 seen 状态均不推进，临时输出被删除。

- [ ] **Step 5: 运行微信单元测试并提交**

Run: `npm test -- server/wechat/incremental.test.ts server/wechat/wal.test.ts server/wechat/snapshot.test.ts server/wechat/decrypt.test.ts server/wechat/pipeline.test.ts server/wechat/reader.test.ts server/wechat/sync.test.ts server/wechat/store.test.ts`

Commit: `git add server/wechat && git commit -m "feat: poll WeChat through incremental WAL helper"`

### Task 5: 配置本机并完成真实基线

**Files:**
- Modify locally only: `.env`
- Modify: `server/wechat/windows/README.md`

- [ ] **Step 1: 安装并核验本机依赖**

Run: `py.exe -c "from Cryptodome.Cipher import AES; print('cryptodomex-ok')"`

若缺失，仅安装 `pycryptodomex` 到当前用户 Python 环境，并记录版本；不执行第三方项目 CLI。

- [ ] **Step 2: 配置私有路径**

在 `.env` 设置现有账号目录、授权群、`WECHAT_KEY_HELPER` 和 `WECHAT_STATE_DIR`。两处私有路径均位于 `local-private`，不得打印 `.env` 全文。

- [ ] **Step 3: 建立真实基线**

Run: `npm run wechat:once`

Expected: `status=baseline` 或 `idle`，三个数据库 `quick_check=ok`，只输出页数、WAL 帧数、模式和脱敏状态；不导入历史消息。

- [ ] **Step 4: 重跑验证增量空轮询**

再次运行 `npm run wechat:once`；Expected: helper mode 为 `incremental` 或无新增提交帧的 idle，不重复扫描单个数据库、不重复入库。

- [ ] **Step 5: 更新部署说明并提交**

README 记录 helper 来源提交、安装方式、协议、状态恢复和“删除状态目录会触发完整基线”的行为，不记录真实路径或账号。

Commit: `git add server/wechat/windows/README.md && git commit -m "docs: document private WeChat helper deployment"`

### Task 6: 授权群真实新消息验收

**Files:**
- Modify: `docs/product-decisions.md`

- [ ] **Step 1: 启动轮询后再请用户发送唯一测试文本**

Run: `npm run wechat:poll`

只在首轮基线成功后通知用户发送消息，避免把已有历史误当新增。

- [ ] **Step 2: 验证下一轮只入库一条**

记录产生时间、发现时间、helper 模式、WAL 新提交帧数和入库数量；正文只用于确认唯一测试消息，不写入日志或文档。

- [ ] **Step 3: 验证幂等和重启**

再轮询两次并重启轮询器，均不得重复入库。

- [ ] **Step 4: 验证完整回退**

等待自然 checkpoint/reset；不得对微信源库执行 checkpoint。发生后确认 helper 自动 `full` 回退，再发第二条唯一测试消息并验证一次入库。

- [ ] **Step 5: 完整验证**

Run:

```bash
npm test -- server/wechat/*.test.ts
npm run build
git diff --check
find . -name 'wx4_keys.json' -o -name '*decrypted*.db'
```

Expected: 测试和构建通过；仓库内没有密钥文件或新增明文数据库。

- [ ] **Step 6: 写入脱敏验证记录并提交**

只记录微信版本、full/incremental 模式、页/帧数量、检测延迟、幂等结果和回退结果。

Commit: `git add docs/product-decisions.md && git commit -m "docs: record live WeChat WAL verification"`
