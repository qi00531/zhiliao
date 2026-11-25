# GitHub App 连接器 MVP 设计

## 目标

为知了接入用户明确授权仓库中的 Issue、PR、Review、评论、Release 与 CI 变化。连接器可靠保存原始事件，再按仓库对象和时间窗口整理为用户当前需要采取的行动或需要知道的变化，并保留可打开的 GitHub 来源。

第一版使用 Vercel 提供公网授权回调和 Webhook 入口，但 GitHub 协议、事件状态机、PostgreSQL 存储和测试保持平台无关。未来迁移到自部署 Node/Fastify 服务时只替换部署适配层和基础设施配置。

## 本轮范围

### 包含

- GitHub App 安装、用户识别及授权仓库确认。
- Webhook 事件：`issues`、`issue_comment`、`pull_request`、`pull_request_review`、`pull_request_review_comment`、`release`、`workflow_run`、`installation`、`installation_repositories`。
- Vercel 薄连接器、托管 PostgreSQL 任务箱和本地知了领取流程。
- 私有事件载荷加密暂存、7 天过期、成功领取后提前删除。
- GitHub 原始对象进入现有信息仓。
- 按 Issue、PR 或 Release 聚合，模型输出 `action`、`notice` 或忽略。
- 当前 Web 端展示卡片、来源和简化后的连接状态。

### 不包含

- 普通 `push` 事件和逐提交信息流。
- 公共热门仓库发现与推荐。
- 自动评论、修改 Issue、合并 PR 或重新运行工作流。
- 图片、附件和大型二进制文件解析。
- 把整个知了服务迁移到 Vercel。
- 桌面端打包；本轮只保证接口可被未来桌面端复用。

## 总体架构

```text
GitHub App
  │ OAuth/安装回调 + Webhook
  ▼
公网连接器核心
  ├─ GitHub 授权确认
  ├─ Webhook 验签与事件过滤
  ├─ Delivery ID 去重
  └─ 加密写入 PostgreSQL 任务箱
       │
       ▼ 主动领取
本地知了服务
  ├─ GitHub API 补全
  ├─ 原始信息仓
  ├─ 对象批次与模型分析
  └─ 行动 / 需要知道 / 来源
       │
       ├─ 当前 Web 客户端
       └─ 未来桌面与移动客户端
```

Vercel Function 只负责把 HTTP 请求转换为平台无关连接器输入，再把连接器输出转换为 HTTP 响应。核心代码不得依赖 Vercel KV、Blob、Queues、`waitUntil()` 或 Cron 才能成立。

第一版使用标准 Node.js/TypeScript、PostgreSQL 和环境变量。后续自部署时使用同一连接器核心挂到 Fastify/Node 容器，迁移数据库及 Secret，并切换稳定子域名的 DNS。

## GitHub App 权限

只申请读取能力：

- Metadata: read
- Issues: read
- Pull requests: read
- Contents: read
- Actions: read

用户在 GitHub 安装页明确选择允许访问的仓库。知了不得读取安装范围之外的私有仓库，不申请写权限，不代表用户执行任何 GitHub 操作。

GitHub App Private Key、Client Secret、Webhook Secret 和载荷加密密钥只保存在公网连接器的 Secret 环境变量中，不进入浏览器、桌面客户端、日志或数据库。

## 安装与用户绑定

1. 用户在知了点击“连接 GitHub”。
2. 知了创建一次性、短期有效且绑定当前用户的 `state`。
3. 浏览器进入 GitHub App 安装和授权页面，由用户选择仓库。
4. GitHub 回调公网连接器。
5. 连接器交换并验证用户授权结果，再查询该用户可访问的 App installation。
6. 回调参数中的 `installation_id` 只作候选，不得直接信任；必须确认 installation 与当前 GitHub 用户的关系。
7. 保存用户、installation、授权仓库及权限版本。
8. Web 端显示连接成功；未来桌面端可通过稳定回调页再使用 deep link 或短轮询返回客户端。

安装删除、暂停、权限变化和仓库增删通过对应 Webhook 更新连接状态。撤销授权后停止新读取，但不删除此前在合法授权期间进入用户信息仓的历史证据。

## Webhook 安全处理

处理顺序不可改变：

1. 读取原始请求字节，不先做 JSON 重编码。
2. 使用 `X-Hub-Signature-256` 和 Webhook Secret 计算 HMAC-SHA256，并用常量时间比较。
3. 读取 `X-GitHub-Delivery`、`X-GitHub-Event` 和 payload `action`。
4. 检查事件是否在允许列表中。
5. 检查 installation、repository 和当前授权状态。
6. 用 Delivery ID 建立唯一去重记录。
7. 使用独立数据加密密钥加密原始载荷。
8. 在 PostgreSQL 事务中写入任务后返回 2XX。

Webhook 请求中不得调用大模型或执行长时间 GitHub API 补全。不支持、未授权或签名无效的事件不得进入任务箱；重复的合法 Delivery 返回成功但不重复建任务。

## 云端任务箱

每个任务至少保存：

- delivery ID、事件类型和 action
- installation ID、repository ID
- GitHub 事件发生时间和连接器接收时间
- 加密后的原始载荷
- `pending | leased | acknowledged | retryable | failed | expired`
- 领取租约 ID、租约截止时间和尝试次数
- 创建时间、确认时间及最长 7 天过期时间
- 不含密钥、Token 或私有正文的安全错误代码

本地知了以用户身份主动领取任务：

1. 连接器在事务中把任务标记为 `leased`，返回有限批量及租约 ID。
2. 连接器在认证通过后于服务端内存中解密载荷，通过 HTTPS 返回给本地知了；本地验证 schema，必要时请求连接器代为使用 GitHub Installation Token 补全详情。载荷加密密钥和 Installation Token 不下发到客户端。
3. 原始 GitHub 内容和来源在本地事务中进入信息仓。
4. 本地事务成功后确认任务。
5. 连接器将任务标记为 `acknowledged`，立即清除加密原始载荷，但保留不含正文的 Delivery 去重记录。

本地写入失败时不确认；租约过期后任务重新变为可领取。任务超过 7 天仍未被领取时标记 `expired` 并删除原始载荷，连接状态明确记录可能漏取，不能显示成“没有更新”。

## GitHub 信息模型

连接器只负责稳定采集和标准化，不直接决定内容是否重要。标准事件至少包含：

- installation、repository、GitHub 对象类型和稳定对象 ID
- Issue/PR/Release 编号、标题和当前状态
- event type、action、actor 和发生时间
- 关联评论、Review 或 Workflow Run 的稳定 ID
- GitHub HTML URL
- 原始正文或补全后的必要文本
- Delivery ID 和原始事件版本

本地信息仓继续作为事实层。每个 GitHub 对象形成稳定 document；正文、评论和状态变化形成不可变 snapshot/evidence。模型输出只作为派生结果，不能覆盖原始 GitHub 内容。

## 聚合规则

- Issue 按 `repository + issue ID` 聚合。
- PR、Review、评论和关联 Workflow Run 按 `repository + PR ID` 聚合；无法可靠关联 PR 的 Workflow Run 单独成为对象。
- Release 按 `repository + release ID` 聚合。
- 同一对象最后一个新事件后静默 5 分钟关闭当前批次。
- 后续再次发生重要变化时创建新批次，并提供该对象最近已知状态作为上下文。
- 同一个 Delivery、对象事件 ID 或已保存快照不得重复产生卡片。

模型输出：

- `action`：明确需要当前用户处理。
- `notice`：值得用户知道但不要求立即行动的变化。
- 空结果：机器人噪声、重复状态或无关活动。

每个结果必须引用实际输入的一个或多个 GitHub 事件 ID。不存在的来源、无来源结果或输入中未明确表达的责任人、截止时间和事实不得入库。

## “与我有关”的第一版判断

只有下列情况可以形成行动：

- Issue 指派给当前用户。
- PR 请求当前用户 Review。
- 当前用户创建或明确参与的 Issue/PR 出现阻塞变化。
- 当前用户负责的 PR 对应 CI 失败。

其他授权仓库变化只能成为“需要知道”或被忽略。Release 发布通常是 notice。机器人事件默认降低优先级，但如果它明确报告当前用户负责对象的 CI 失败，可以成为行动来源。

## API 与客户端边界

公网连接器提供窄接口：

- 开始 GitHub 安装授权。
- 处理安装/OAuth 回调。
- 接收 GitHub Webhook。
- 查询连接状态及授权仓库摘要。
- 本地知了领取、续租和确认任务。
- 用户断开 GitHub 连接。

浏览器不得获得 GitHub App Private Key、Installation Token 或载荷加密密钥。当前 Web 端和未来桌面端只调用知了业务 API，不直接处理 GitHub App 认证细节。

## 前端体验

首页展示聚合结果，不展示 Webhook 事件流水。卡片包含：

- 行动或“需要知道”
- 仓库名
- Issue/PR/Release 编号与标题
- 一段可独立理解的整理结果
- 来源数量和“查看来源”

来源抽屉按发生时间展示实际事件、作者、原文片段和 GitHub 链接。

设置页测试阶段可以提供诊断数据，但默认产品界面只常驻：

- GitHub：已连接 / 需要重新连接
- 已授权仓库数量
- 管理授权仓库
- 断开连接

最近 Webhook 时间、领取时间、任务数量和错误码不常驻。同步异常时只显示用户能采取行动的简短提示；详细诊断折叠在“连接详情”中。

## 失败与恢复

- 重复投递：Delivery ID 去重并返回成功。
- 乱序投递：以 GitHub 事件时间和对象状态排序，不把接收顺序当成事实顺序。
- 本地离线：任务保留最长 7 天。
- 租约消费者崩溃：租约超时后重新领取。
- GitHub API 限流：保留任务并延迟补全，不把缺少正文当作无价值。
- 安装撤销或仓库移除：停止对应仓库的新读取。
- 模型失败：原始 GitHub 信息继续可读，聚合任务有限重试。
- 云端任务过期：标记可能漏取并删除原始载荷。

## 可迁移性约束

- GitHub 连接器核心不导入 Vercel SDK。
- PostgreSQL repository 通过窄接口注入。
- HTTP 入口只把平台请求转换为 `{ headers, rawBody }`。
- 关键任务不依赖 `waitUntil()`。
- 不使用 Vercel 专属存储、队列或身份作为事实来源。
- Vercel 与 Fastify 适配器必须通过同一套连接器契约测试。
- 优先使用稳定自有子域名；迁移时切换 DNS 和 Secret，不改变客户端业务协议。

## 验证

### 自动化

- 正确、错误和缺失的 Webhook 签名。
- Delivery ID 去重及重投幂等。
- 不支持事件和未授权仓库拒绝。
- 加密存储、成功确认删除原始载荷和 7 天过期。
- 领取、续租、租约超时和失败重试。
- Issue/PR/Release 对象聚合与 5 分钟静默窗口。
- 当前用户相关行动判断。
- 模型伪造来源与无来源结果拒绝。
- Vercel 和 Fastify 适配器运行同一核心契约。
- GitHub API 限流、授权撤销和事件乱序。

### 真实验收

使用测试仓库：

1. 安装 GitHub App 并只授权该仓库。
2. 创建并指派一个 Issue。
3. 创建 PR 并请求 Review。
4. 触发一次 CI 成功或失败。
5. 发布一个测试 Release。
6. 验证知了生成来源正确的行动和 notice。
7. 本地服务离线期间产生事件，再上线验证任务未丢失。
8. 重投同一 Webhook，确认信息和卡片不重复。
9. 移除仓库授权，确认停止新读取。

## MVP 成功标准

- GitHub App 只读取用户明确选择的仓库。
- Vercel Webhook 能快速、安全、幂等地把事件写入任务箱。
- 本地知了离线后在 7 天内恢复仍能领取事件。
- Issue、PR、Release 和 CI 变化能形成有实际来源的行动或 notice。
- 用户无需理解 Webhook、队列或 Worker 即可连接和排障。
- 连接器核心可以在普通 Node/Fastify 环境运行，不依赖 Vercel 专属能力。
- 普通 Push、公共仓库推荐和写入 GitHub 的能力没有混入本轮。

## 后续阶段

### 公共仓库发现

使用 GitHub 公开 Search API，根据用户目标、Topics、语言、README、近期更新和定期保存的 Star/Fork/Issue/PR 增量生成候选。它是独立的公共发现连接器，不要求把 GitHub App 安装到候选仓库，也不与本轮授权事件任务箱混用。

### 桌面端

桌面端复用同一知了业务 API和公网连接器。授权通过系统浏览器完成，回调页通过 deep link 或短轮询返回桌面端。GitHub App 私钥和 Webhook Secret 始终留在公网连接器，桌面端不携带服务端凭证。
