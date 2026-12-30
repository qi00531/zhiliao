<p align="center">
  <img src="docs/assets/zhiliao.svg" width="100%" alt="知了 Zhiliao · 收集信息，留住值得回看的内容。">
</p>

<p align="center">
  <a href="#快速开始">快速开始</a>　·　<a href="#从订阅到原文">使用流程</a>　·　<a href="#工程设计">工程设计</a>　·　<a href="#开发与验证">开发与验证</a>
</p>

<p align="center">
  <a href="#快速开始">快速开始</a>　·　<a href="#从订阅到原文">使用流程</a>　·　<a href="#工程设计">工程设计</a>　·　<a href="#开发与验证">开发与验证</a>　·　<a href="docs/fullstack-learning-guide.md">全栈学习手册</a>
</p>

# 知了 · 个人信息助手

知了是一款在本地运行的个人信息助手。订阅你关心的博客和周刊，在「现在」查看更新。想快速判断一篇文章是否值得读，可以展开 AI 摘要。想核对细节，可以直接回到原文。

**原文先入库，分析在后台完成。** 即使没有配置模型，你也能持续接收 RSS 更新、查阅来源和管理订阅。

> 本页对应 GitHub 上的 Web 版。RSS 采集、证据保存和可选的 AI 分析已接入后端。知识库问答、自动研究和行动卡片仍为本地交互演示。

## 快速开始

准备 Node.js 22.12+、npm 和带 Compose 的 Docker。以下命令在仓库根目录执行，适用于 Bash 或 WSL。

```bash
npm ci
test -f .env || cp .env.example .env
npm run dev:setup
```

启动脚本读取 `.env`，检查 PostgreSQL 连接。默认数据库不可达时，脚本会启动 Compose 中的 `db` 服务，随后执行迁移，启动 API、后台任务和 Web 页面。

打开[本地工作台](http://127.0.0.1:5173)，从「导入新信息」选择 RSS，输入你常读的 Feed 地址，例如 `https://github.blog/feed/`。首次成功导入后，在「现在」查看标记为「首次导入」的条目。这一步无需 API Key。

> [!IMPORTANT]
> 当前版本没有应用级登录。请仅在本机使用，或置于可信的身份验证层之后。不要将服务直接暴露到公网。

## 从订阅到原文

假设你在跟踪一份每周更新的技术博客。你想看到新文章，也想保留几个月后仍能查证的技术结论。

| 你做的事 | 知了如何处理 |
| --- | --- |
| **接入博客** | 支持直接输入 RSS、Atom 或 JSON Feed 地址。 |
| **选择起点** | 默认以最近 20 条建立基线，首页展示最新 3 条并标记「首次导入」。选择「从现在开始」可隐藏历史条目。 |
| **浏览更新** | 「现在」展示新增内容。摘要默认折叠，点开来源可以核对原文片段和定位信息。 |
| **管理订阅** | 在「设置」调整频率、暂停抓取、查看失败原因或手动重试。 |

### 探索交互演示

在「现在」打开「完成黑客松海报」，展开行动要求，点击引用查看原文。完成行动后，试试「保存相关知识」，再到知识库查看同一主题下的多个来源。

按 <kbd>Ctrl</kbd> + <kbd>K</kbd> 或 <kbd>⌘</kbd> + <kbd>K</kbd> 可打开快速接入面板。演示中的本地音频只在浏览器内播放，语音按钮不会申请麦克风权限。

### 可选的 AI 分析

参照[配置模板](.env.example)，在 `.env` 中取消以下三项的注释，填入兼容 OpenAI 接口的服务配置，然后重新启动应用。

| 配置项 | 用途 |
| --- | --- |
| `AI_BASE_URL` | 模型服务地址 |
| `AI_API_KEY` | 服务端调用凭据 |
| `AI_MODEL` | 服务提供方支持的模型标识 |

启用后，后台会将RSS 条目的标题和摘要发送给配置的模型服务。请先确认这些内容适合发送给该服务。未配置时，[分析状态接口](http://127.0.0.1:8787/api/ai/status) 返回 `not_configured`。

## 工程设计

```mermaid
flowchart LR
    A[订阅源] --> B[定时抓取]
    B --> C[增量去重]
    C --> D[(PostgreSQL)]
    D --> E[原文与证据]
    D --> F[后台 Worker]
    F --> G[摘要与相关性]
    G --> H[阅读界面]
    E --> H
```

**React + TypeScript** 负责阅读与交互，**Fastify** 提供 API，**PostgreSQL** 保存订阅、条目、原文证据和分析任务。开发环境由 Vite 将 `/api` 请求转发到 `127.0.0.1:8787`。

### 如何处理重复抓取和内容变更？

以 RSS 为例，重复抓取、正文修订和网络失败需要分别处理。下面按数据流给出阅读源码的顺序。

| 环节 | 工程约束 | 代码入口 |
| --- | --- | --- |
| 接入 | 校验公网地址和每次重定向，限制抓取时间与响应大小，RSS 默认上限 2 MiB | [地址校验](server/rss/url-policy.ts) · [抓取器](server/rss/fetch-feed.ts) |
| 增量同步 | 结合稳定 ID、规范化链接和内容指纹识别重复条目。成功写入后才更新 ETag 与 Last-Modified | [指纹](server/rss/fingerprint.ts) · [入库](server/rss/ingest.ts) |
| 证据保存 | 记录订阅条目、来源与抓取状态，保留可供核对的内容 | [RSS 仓储](server/rss/repository.ts) |
| 异步分析 | Worker 领取任务，校验模型输出并记录失败状态。模型不可用时仍保留已采集的内容 | [Worker](server/ai/worker.ts) · [模型适配器](server/ai/openai-compatible.ts) |

去重范围是订阅条目。多个网站报道同一件事时，知了仍会保留各自的来源。

## 开发与验证

<details>
<summary><strong>手动启动数据库、API 与前端</strong></summary>

安装依赖并准备好 `.env` 后，在终端一执行以下命令。等数据库显示 healthy 后再执行迁移。

```bash
docker compose up -d --wait db
set -a
source .env
set +a
npm run db:migrate
npm run server:dev
```

在终端二启动前端。

```bash
npm run dev
```

也可以在完成迁移的终端中用 `npm run dev:all` 同时启动前后端。

</details>

<details>
<summary><strong>代码检查、构建与 RSS 数据库集成测试</strong></summary>

```bash
npm run lint
npm test
npm run build
```

未设置 `TEST_DATABASE_URL` 时，[RSS 流程测试](server/rss/rss-flow.test.ts) 会跳过数据库用例。使用默认 Compose 环境时，首次测试前创建独立测试库。

```bash
docker compose exec db createdb -U postgres zhiliao_test
```

之后可直接运行以下命令。请勿将测试连接指向日常使用的资料库。

```bash
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/zhiliao_test npm test -- server/rss/rss-flow.test.ts
```

</details>

<details>
<summary><strong>本地数据与备份</strong></summary>

默认 PostgreSQL 17 数据保存在 `zhiliao-postgres` 卷。Compose 通常会添加项目名前缀，备份前请核对实际挂载。

```bash
docker compose volumes
```

请将本地数据库、聊天记录、模型密钥和备份留在版本控制之外。不要在未备份的情况下执行 `docker compose down -v`。

</details>

---

**继续阅读**　[订阅调度](server/rss/scheduler.ts) · [数据库迁移](server/db/migrations/) · [前端入口](src/App.tsx) · [服务端入口](server/index.ts)
