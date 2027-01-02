<p align="center">
  <img src="docs/assets/zhiliao.svg" width="100%" alt="知了 Zhiliao · 收集信息，留住值得回看的内容。">
</p>

# 知了 · 桌面版

知了是一款个人信息助手。通过叠印卡片浏览标题、摘要与信源，点开来源核对原文，再把值得留存的内容保存到主题知识库。

[桌面使用指南](desktop/README.md) · [信源配置](desktop/README.md#连接本机信源) · [开发手册](docs/fullstack-learning-guide.md) · [Web 版源码](https://github.com/qi00531/zhiliao/tree/main)

## 启动桌面客户端

使用 Node.js 22.12+ 和 npm，在项目根目录运行以下命令。

```bash
npm ci
npm run desktop
```

Electron 在本机启动 Fastify 和 PGlite，无需单独启动 Docker 或 PostgreSQL。首次运行使用空资料库，收到真实内容后自动隐藏示例。Windows 打包可使用 `npm run desktop:win`，输出目录为 `release/`。

- **紧急与稍后**　微信和 GitHub 中标记为行动的消息进入紧急栏，其他内容进入稍后。空栏自动隐藏。
- **随览**　将鼠标移至右侧或点击随览，可回看已点过「知道了」的 RSS 条目。
- **知知**　点击右下角的小蝉或按 `Ctrl / ⌘ + K` 接入信息。鼠标移至顶部可打开导航，在设置中开启目标与任务链。

桌面端的信源配置与 Web 版独立。GitHub 中继尚未接入桌面端，三信源样本验证按需运行。详见[桌面端数据与功能](desktop/README.md#数据与功能)。

## Web 服务开发

以下命令用于运行本分支的独立 Web 服务。仅使用桌面客户端时可以跳过。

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

如果本机访问 Vercel 或模型服务需要 HTTP(S) 代理，Node 22+ 需显式启用环境代理，例如 `NODE_USE_ENV_PROXY=1 npm run server:start`（或 `server:dev`）；否则 Node `fetch` 不会自动读取 `HTTPS_PROXY`。

也可以使用 `npm run dev:all` 同时启动两个进程。

> 当前阶段没有应用级登录。只能在本机使用，或部署在具有可信身份验证的访问层之后；不要直接暴露到公网。

## 统一接入

- 顶部“导入新信息”、右下角“快速接入”和 `Ctrl/Command + K` 打开同一个接入面板。
- 已可接入文字、公开网址、文字版 PDF、DOCX、TXT 与 Markdown。图片和音频仍需补齐保存及解析流程。
- 直接 Feed 或网页声明的 Feed 会成为持续监控的 RSS 信源。
- 普通可读网页只保存一次快照，不会被描述为已经持续监控。
- 受限网站会显示明确限制；知了不会绕过登录、验证码、付费墙或访问控制。
- TXT、Markdown、文字版 PDF 和 DOCX 会提取正文；扫描版 PDF 无文字时会报错。当前页面允许选择图片和音频，但服务端解析阶段会失败，尚不能把它们当作可用接入能力。
- 可提取文字的内容会先保存原文与证据，再进入后台分析。分析结果只形成知识建议；用户点击“保存相关知识”后才进入知识库。

## 收藏与喜欢监控（实验性）

- 浏览器扩展项目位于 `D:\抓取数据`；用户正常打开收藏、喜欢或关注页面时，扩展读取页面已经收到的响应。
- 在 `.env` 设置至少 16 位的 `COLLECTION_INGEST_KEY`，重启知了后，在扩展弹窗填写相同密钥并开启“同步到知了”。
- 扩展只向 `127.0.0.1` 或 `localhost` 发送标准化作品；Cookie、认证头、请求签名、完整查询参数和原始响应不会发送。
- 相同平台作品重复出现时只更新时间和内容，不会重复入库；一次同步的数据可供所有目标分析。
- 当前抖音已有作品响应样本；收藏页、小红书和 B站连接器需要用用户实际页面验证，未验证前均视为实验性。
- 完整同步可能在用户已打开的页面内受控加载更多内容；不会绕过登录，或在用户没有访问页面时模拟浏览。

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

## GitHub 信息链路

- 本地服务通过 `GITHUB_RELAY_URL` 与 `GITHUB_RELAY_CLIENT_TOKEN` 主动领取 Relay 任务；Vercel 部署的 `GITHUB_RELAY_URL` 必须包含 `/api/github` 前缀。`GITHUB_CURRENT_LOGIN` 用于判断指派、Review、作者与参与关系。
- 只保存标准化后的必要字段与不可变信息快照，不保存 Relay 的原始加密载荷；一个 Delivery 只入库一次。
- 同一仓库对象在最后一个事件后静默 5 分钟关闭批次；首次领取冻结最近 30 分钟、最多 50 条上下文。
- 模型只生成 `action` 或 `notice`，每张卡片必须引用当前批次的真实 GitHub 事件；无来源、伪造来源或凭空日期/责任人的结果不会入库。
- 设置页“GitHub”默认只显示连接状态、授权仓库数、管理授权仓库和断开连接；最近 Webhook、任务状态和错误码只在异常时折叠在“连接详情”。
- Relay 生产地址为 `https://zhiliao-github-relay.vercel.app`，托管数据库为 Neon；普通 Push、公共仓库发现、自动评论/修改 Issue/合并 PR 不在本轮范围。

## 微信公众号信息链路

- API 和标题相关性分析随正常的 `npm run server:start`（或 `server:dev`）运行；本机微信数据库采集是独立进程，使用 `npm run wechat:official-account:poll`。
- 在设置中选择公众号后只从当前时点建立基线，不导入历史文章。新文章会完整进入“来源”档案；主界面只展示与当前活跃目标明确相关的标题级“需要知道”结果。
- 只持久化标题、公众号、发布时间、接收时间和规范化文章链接，以及对应的信息库元数据快照。不保存正文、图片、封面、原始 XML、加密数据库、WAL 内容或解密密钥。
- 本地数据库能识别的是出现过公众号消息表的候选账号，不保证等同于微信当前“已关注公众号”列表；新发现账号不会自动选中。
- 当前不解析正文、图片、文件、转发卡片，也不包含外部公众号采集器。模型只接收目标标题与文章标题元数据，不读取正文。
- 轮询频率目前为 10–30 秒、默认 15 秒；是否真正使用 WAL 增量解密仍需以本机运行记录为准，完整快照回退不影响元数据正确性，但可能更慢。

## 验证

```bash
npm run lint
npm test
npm run build
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/zhiliao_test npm test -- server/rss/rss-flow.test.ts
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/zhiliao_test npm test -- server/github
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/zhiliao_test npm test -- server/wechat/official-account/flow.test.ts
```

数据库集成测试使用专用 `zhiliao_test` 数据库和独立 workspace，只删除测试自己创建的数据。GitHub 本地流程测试还会使用独立 workspace 清理 `github_*` 与关联的 `information_*` 行。

## 当前页面

- “现在”：展示真实 RSS 更新、已导入 ChatGPT 对话中的近期行动候选、授权群微信中聚合出的“行动/需要知道”卡片、与当前目标明确相关的公众号标题级结果，以及 GitHub Issue/PR/Release/CI 聚合结果；点击卡片可查看实际来源。
- “保存相关知识”：只在真实分析完成且判断为可复用时出现；点击后才持久化。
- “知识库”：从 PostgreSQL 读取确认过的主题，展示摘要、要点、来源及手动建立的主题关联。
- “设置”：集中管理 RSS 抓取频率、暂停和重试；微信显示本地群聊同步状态，并提供精简的公众号状态、选择和完整文章来源档案；GitHub 显示连接状态、授权仓库数、管理授权仓库和断开连接，异常时才展开“连接详情”。
- “接入信息”：顶部入口、右下角或 `Ctrl/Command + K` 接入文字、链接和文件。

海报行动、模拟消息、模拟知识和模拟问答已移除。空库首页的示例内容有明确标记。

微信的真实 WAL 增量尚未完成端到端验证。已通过隔离 PostgreSQL 验证授权群消息入库、去重及只读 API；未配置经审查的本地解密 helper 时，`npm run wechat:once` 会明确失败，页面不会显示伪造的微信消息。

连续文本消息在静默 60 秒后聚合为“行动/需要知道”卡片；每张卡片至少引用一条当前批次消息，点击“查看来源”按时间显示实际入库的原文。首次领取任务时冻结最近 30 分钟、合计最多 50 条的上下文，重试不改变输入边界；模型结果只是派生数据，失败不会删除原始消息。该链路已通过隔离 PostgreSQL 全流程测试，真实授权群验收待执行。图片、文件与 OCR 不在本轮范围，仍保持 `needs_parser`。

已有用户提供的解密数据库时，将 `WECHAT_PLAIN_DB` 设为该 SQLite 文件的绝对路径，运行 `npm run wechat:plain-once`。若库中已有与授权群同名的已核实视图，可自动找到消息表；否则提供解密的 `contact.db` 路径作为 `WECHAT_PLAIN_CONTACT_DB`，或显式设置已核实的 `WECHAT_AUTHORIZED_TABLE=Msg_<md5(群 username)>`。多个映射不一致时会拒绝同步。

首次只建立基线；外部途径持续更新同一路径的明文快照后，运行 `npm run wechat:plain-poll` 按 `WECHAT_POLL_INTERVAL_MS` 轮询。该模式不获取密钥，也不会自动更新明文文件；外部导出未更新时不会发现微信新消息。设置页会显示“明文快照已接入”，并提示更新依赖外部快照。
