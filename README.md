# 知了

面向信息过载场景的个人信息秘书。当前提供统一信息接入、RSS 增量抓取、不可变快照、后台分析和用户确认后的主题知识沉淀。

## 本地运行

需要 Node.js 20+、npm 和 Docker。复制环境变量并启动 PostgreSQL：

```bash
cp .env.example .env
docker compose up -d db
set -a && . ./.env && set +a
npm install
npm run db:migrate
```

分别启动 API/Worker 和 Web：

```bash
npm run server:dev
npm run dev
```

也可以用一个命令完成数据库启动、迁移、API、Worker 和 Web 启动：

```bash
npm run dev:setup
```

配置真实分析时，在 `.env` 中取消 `AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL` 注释并填写 OpenAI 兼容服务。启用后，用户授权接入的文字、网页正文和 RSS 标题与摘要会发送到该服务。未配置时，采集与快照保存继续工作，`/api/ai/status` 返回 `not_configured`。

浏览器打开 `http://127.0.0.1:5173`。服务端默认只监听 `127.0.0.1:8787`，Vite 将 `/api` 代理到服务端。

也可以使用 `npm run dev:all` 同时启动两个进程。

> 当前阶段没有应用级登录。只能在本机使用，或部署在具有可信身份验证的访问层之后；不要直接暴露到公网。

## 统一接入

- 顶部“导入新信息”、右下角“快速接入”和 `Ctrl/Command + K` 打开同一个接入面板。
- 支持文字、公开网址、PDF、图片、文本、Markdown 与音频文件。
- 直接 Feed 或网页声明的 Feed 会成为持续监控的 RSS 信源。
- 普通可读网页只保存一次快照，不会被描述为已经持续监控。
- 受限网站会显示明确限制；知了不会绕过登录、验证码、付费墙或访问控制。
- 文件当前先安全保存快照；PDF、图片和音频的进一步内容解析属于后续连接器能力。
- 文字、网页和 RSS 会先保存原文与证据，再进入后台分析。PDF、图片和音频当前只保存，等待解析能力。分析结果只形成知识建议；用户点击“保存相关知识”后才进入知识库。

## RSS 行为

- 可输入 RSS、Atom、JSON Feed 或包含 Feed 声明的普通网页地址。
- 默认保存最近 20 条作为基线，首页只显示最新 3 条并标记“首次导入”。
- 可选择“从现在开始”，此时历史内容不进入首页。
- 后续内容按稳定 ID、规范化链接和内容指纹去重。
- ETag 与 Last-Modified 只在成功事务后更新；失败不会被解释为“没有更新”。
- 摘要、历史、抓取状态和技术字段默认折叠。
- 频率、暂停、失败详情和手动重试集中在设置中。
- 抓取使用公网 URL 校验、重定向逐跳检查、超时和 2 MiB 默认大小上限。

PostgreSQL 数据保存在 Docker 卷 `zhiliao-postgres`（Compose 会添加项目名前缀）。备份前先确认实际卷名：

```bash
docker compose volumes
```

## 验证

```bash
npm run lint
npm test
npm run build
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/zhiliao_test npm test -- server/rss/rss-flow.test.ts
```

数据库集成测试使用专用 `zhiliao_test` 数据库和独立 workspace，只删除测试自己创建的数据。

## 当前页面

- “现在”：只展示真实 RSS 更新；摘要默认折叠，来源进入统一查看器。
- “保存相关知识”：只在真实分析完成且判断为可复用时出现；点击后才持久化。
- “知识库”：从 PostgreSQL 读取确认过的主题，一份摘要聚合多个来源。
- “设置”：集中管理 RSS 抓取频率、暂停和重试。
- “接入信息”：顶部入口、右下角或 `Ctrl/Command + K` 接入文字、链接和文件。

海报行动、模拟消息、模拟知识和模拟问答已移除。页面不会用本地假数据代替尚未完成的后端能力。
