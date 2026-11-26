# GitHub Relay 部署与验收

本文件说明如何把 `github-relay/` 部署为只读 GitHub App 连接器。代码本身不包含任何真实凭证；以下步骤中的值全部由部署者生成或从 GitHub 获取。

## 1. 前置资源

- 一个托管 PostgreSQL 数据库（Neon、Supabase、RDS 等均可）。关键状态只放在 PostgreSQL；不要使用 Vercel KV、Blob、Queues、Cron 或 `waitUntil()` 保存任务。
- 一个 Vercel 项目，根目录为本仓库。
- 一个稳定的公网域名（Vercel 默认域名可用，但迁移时建议自有子域名）。
- 一个 GitHub App（开发阶段先安装到单个测试仓库）。

## 2. 生成 Secret

在本地生成，不回显到共享终端历史：

```bash
# 32 字节载荷加密密钥（base64 解码后必须正好 32 字节）
openssl rand -base64 32

# Webhook Secret 与 Relay Client Token（十六进制，长度 >= 32）
openssl rand -hex 32
openssl rand -hex 32
```

GitHub App Private Key 从 GitHub App 设置页下载。不要把上述任一值提交到 Git、写进数据库正文、测试快照或日志。

## 3. GitHub App 配置

创建 GitHub App 时填写：

| 项目 | 值 |
|---|---|
| Homepage URL | 任意项目主页 |
| Callback URL | `${PUBLIC_URL}/api/github/v1/install/callback` |
| Webhook URL | `${PUBLIC_URL}/api/github/v1/webhook` |
| Webhook secret | 第 2 步生成的 `GITHUB_WEBHOOK_SECRET` |

Repository permissions 只勾选：

- Metadata: read
- Issues: read
- Pull requests: read
- Contents: read
- Actions: read

订阅事件只勾选：

- `issues`
- `issue_comment`
- `pull_request`
- `pull_request_review`
- `pull_request_review_comment`
- `release`
- `workflow_run`
- `installation`
- `installation_repositories`

不要申请任何写权限，也不要勾选 `push`。

## 4. 环境变量

在 Vercel Project Settings → Environment Variables 中配置以下名称（值只存在于服务端）：

```text
GITHUB_RELAY_DATABASE_URL
GITHUB_RELAY_DATABASE_URL_UNPOOLED   # 迁移优先使用直连；未设置时回退到 pooled URL
GITHUB_APP_ID
GITHUB_APP_CLIENT_ID
GITHUB_APP_CLIENT_SECRET
GITHUB_APP_SLUG              # 用于 /apps/<slug>/installations/new 安装入口
GITHUB_APP_PRIVATE_KEY
GITHUB_WEBHOOK_SECRET
GITHUB_PAYLOAD_KEY
GITHUB_RELAY_CLIENT_TOKEN
GITHUB_RELAY_PUBLIC_URL
GITHUB_RELAY_WORKSPACE_ID   # 可选，默认 default
```

- `GITHUB_APP_PRIVATE_KEY` 支持真实换行或 `\n` 转义。
- `GITHUB_RELAY_PUBLIC_URL` 必须是 HTTPS（本地契约测试允许 localhost HTTP）。
- `GITHUB_RELAY_CLIENT_TOKEN` 同时配置到本地知了环境，Relay 数据库只保存它的 SHA-256。

## 5. 应用迁移

迁移使用独立的 `github_relay_schema_migrations` 表和 advisory lock，不触碰本地知了数据库：

```bash
GITHUB_RELAY_DATABASE_URL='postgres://…' npm run github-relay:migrate
```

迁移会创建 `github_relay_clients`、`github_install_sessions`、`github_installations`、`github_authorized_repositories`、`github_deliveries`、`github_relay_tasks`。任务表只保存 `encrypted_payload`、`iv`、`auth_tag`，没有明文载荷列。

## 6. 部署

```bash
vercel link
vercel --prod
```

`vercel.json` 只设置函数最大执行时间、`sin1` 区域和 `/api/github/:path*` → `/api/github` 的 rewrite，没有 cron、queue、KV 或 Blob 配置。`api/github.ts` 导出 Vercel 的 Web `fetch` 签名，只是薄入口：构造同一套平台无关 core，再交给 Web `Request`/`Response` 适配器。rewrite 注入的 `path` 查询参数由适配器还原为原业务路径，因此 GitHub 仍使用 `/api/github/v1/...`。

确认 `/api/github/v1/webhook` 未签名请求返回 401，且响应中不包含任何凭证。

## 7. 开始安装（不要手动信任 installation_id）

本地知了使用 Bearer Token 调用：

```bash
curl -X POST "${PUBLIC_URL}/api/github/v1/install/start" \
  -H "authorization: Bearer ${GITHUB_RELAY_CLIENT_TOKEN}"
```

返回的 `authorizeUrl` 交给用户在浏览器打开，并只授权测试仓库。回调里的 `installation_id` 只是候选值；Relay 会用 OAuth 用户 Token 调用 `/user/installations` 证明该 installation 属于当前用户后才保存。

## 8. Vercel 真实验收清单

1. 安装 GitHub App 并只选择测试仓库。
2. 在测试仓库创建并指派一个 Issue。
3. 在 GitHub App → Advanced → Recent Deliveries 确认 Webhook 返回 2xx。
4. 用客户端领取一次任务，确认返回的载荷可解密为标准 GitHub 事件。
5. 重投同一 Delivery，确认响应为 `DUPLICATE` 且没有第二条任务。
6. 确认任务确认后 `encrypted_payload`、`iv`、`auth_tag` 已清空，`github_deliveries` 仍保留去重元数据。
7. 断开本地连接后，确认新的 Webhook 不再入队。
8. 让一个任务保持未确认超过 7 天（或使用测试时钟），确认其状态变为 `expired` 且密文清空。

不要在验收记录中粘贴真实载荷正文、Installation Token、Private Key 或 Secret。

## 9. 从 Vercel 迁移到 Fastify

连接器核心不导入 Vercel SDK。自部署时：

1. 在普通 Node/Fastify 服务中注册 `registerGithubRelayFastify`，挂载同一个 core。
2. 把 `GITHUB_RELAY_DATABASE_URL` 指向迁移后的托管 PostgreSQL，先运行 `github-relay:migrate`。
3. 复制全部 Secret 到新服务，不改变客户端业务协议。
4. 把稳定连接器域名切到新服务；旧 Vercel 部署暂时保持只读。
5. 验证 Webhook 验签、领取、确认、重投去重和 7 天过期。
6. 确认新服务稳定后下线旧部署。

Vercel 与 Fastify 适配器运行同一套 `github-relay/adapters/contract.test.ts`。
