# 知了桌面版

## 启动便携版

- Windows x64 解压 `Zhiliao-win32-x64.zip`，双击目录里的 `Zhiliao.exe`。程序未签名。
- Linux x64 解压 `Zhiliao-linux-x64.tar.gz`，在图形桌面打开目录中的 `Zhiliao`。

请保留完整的应用目录。首次启动时窗口显示“正在打开本地资料库”，数据库初始化完成后自动进入首页。再次启动会聚焦已有窗口。关闭最后一个窗口后，应用会停止后台任务并关闭数据库。

## 数据与功能

- Electron 加载本地界面。页面的 /api/ 请求直接交给进程内的 Fastify，数据库使用 PGlite，Windows 通过随机命名管道连接，Linux 通过私有 Unix 套接字连接。无需手动启动 Vite、Docker 或外部 PostgreSQL。
- Windows 资料目录为 `%APPDATA%\Zhiliao`。Linux 资料目录为 `$XDG_CONFIG_HOME/Zhiliao`，默认是 `~/.config/Zhiliao`。退出应用后复制整个资料目录即可备份。更新程序时保留该目录。源码启动与打包版使用同一份资料。
- 首次运行使用空库，沿用网页端的空首页示例。不会导入原有数据库、项目 .env 或浏览器数据。桌面端使用现有 SQL 迁移，升级前建议备份。
- 本地目标等数据可以离线保存。网页抓取和 RSS 更新需要联网。GitHub 中继尚未接入桌面版。网页端仍可按原流程运行。
- 自动启动指打开应用时启动服务，不会注册开机自启。

## 连接本机信源

用“信源 → 查看连接状态”（Ctrl+,）检查各项配置。选择“信源 → 导入配置文件”可以导入本机 .env。导入会替换全部信源设置，关闭并重新打开应用后生效。设置通过 Electron safeStorage 加密到资料目录的 sources.bin，无法使用系统密钥存储时不会明文保存。数据库本身没有额外加密，请保护好资料目录。备份还原到其他系统账户时可能需要重新导入配置。

- AI 读取 AI_BASE_URL、AI_MODEL、AI_API_KEY。导入后默认停用。点击“信源 → 启用 AI”并重启后，待分析内容会发送到配置的服务商，可能产生费用。停用时保留待处理任务。
- 收藏与关注使用原有 COLLECTION_INGEST_KEY，至少 16 个字符。配置后仅在本机 127.0.0.1:8787 接收带 x-zhiliao-key 的扩展请求，支持 POST /api/collections/ingest、GET 和 POST /api/following/accounts、POST /api/following/posts、GET /api/following/updates。端口占用时桌面版仍可查看历史，状态菜单会提示冲突。监听端口不代表浏览器扩展已经推送内容。
- 微信群读取 WECHAT_AUTHORIZED_GROUP、WECHAT_PLAIN_DB 和 WECHAT_PLAIN_CONTACT_DB，公众号读取 WECHAT_PLAIN_BIZ_DB 和同一联系人快照。使用绝对路径，分别指向已授权的明文消息、联系人及公众号消息 SQLite 快照。只读取已授权群和已选择公众号的消息。启动时读取一次，之后每 30 秒检查文件大小及修改时间。应用不负责生成快照。使用 WSL 路径时，该路径必须可访问。读取失败时检查文件及群映射，资料库中的历史记录仍可用。

## 一次性迁移历史数据

仅对隔离且没有写入的 PostgreSQL 副本运行。容器需能通过 postgres 用户访问 zhiliao 数据库，支持迁移到 022 至 024 的源库，旧版会在导入后升级到 024。先退出桌面应用，指定一个没有 database 子目录的新资料目录。命令在仓库根目录运行。

```sh
node desktop/migrate.mjs "$DB_COPY_CONTAINER" "$NEW_PROFILE"
```

脚本以只读模式查询源库，在临时目录按外键顺序导入并核对各表行数，完成后才发布到新目录。已存在 database 时直接拒绝。不会合并多个库，也不会复制密钥。单张表序列化后上限为 128 MiB。

## 从源码运行

在分支根目录安装依赖并启动。

```sh
npm ci
npm run desktop
```

构建当前平台的应用目录，输出到 release 下。

```sh
npm run desktop:pack
```

在 Linux 或 Windows 下构建 Windows x64 应用目录。分发时压缩整个 `release/Zhiliao-win32-x64`，避免单独复制可执行文件。

```sh
npm run desktop:win
```

在图形环境下运行独立冒烟测试。测试使用临时资料目录，启动两次 Electron，通过实际页面 API 创建目标并验证重启后仍能读取。测试也检查页面渲染、文件访问限制和 Node 隔离。

```sh
npm run desktop:smoke
```

在临时库测试收藏接口鉴权、去重、重启持久化和 AI 配置开关。

```sh
npm run desktop:sources
```

## 三信源最小验收集

本轮只验证公开 UP 主的视频动态、已选公众号的文章通知、RSS 带图条目各一条。固定完整样本只适合做回归，不代表无图、缺字段、私密动态或全部账号。模型读取标题和简介，不读取视频字幕、公众号全文或付费正文。

### 固定回放

样本目录默认是 `release/board-check`，也可通过 `BOARD_DATASET_DIR` 指向独立备份。它包含 dataset.json、三份 .image 图片数据和可离线打开的 index.html。真实样本、模型输出、个人资料库和密钥不纳入源码或安装包。新检出仓库需要先还原本机样本目录，或完成下面的首次采集和分析。

在桌面分支根目录执行以下命令。回放使用新的临时 PGlite，不调用模型，不写日常使用的资料库。重复导入每条记录，校验快照身份、任务次数、重启后 API 返回值，并用同一个 React 组件渲染验收页。

```sh
npm run board:verify
```

需要在真实窗口检查原始远程图片时执行以下命令。需要图形环境和网络，若图片加载失败会报错。只想在隔离窗口里查看这三条内容时可执行 `npm run board:preview`。

```sh
npm run build
npm run board:verify -- --window
```

### 重新采集与分析

1. 关闭桌面版，将资料目录复制到独立的临时位置，设置 BOARD_PROFILE_COPY 为副本目录。设置 WECHAT_PLAIN_BIZ_DB 为已授权的公众号消息 SQLite 明文快照路径。只从副本读取最近选择且已建立基线的公众号。当前读取基线后首批最多 1000 条记录，不负责更新快照。
2. BILIBILI_MID 和 RSS_URL 可覆盖默认公开样例。采集命令需要公开动态 API 和 Feed 可访问。指定 BOARD_SPACE_RESPONSE 或 BOARD_FEED_RESPONSE 可以显式使用先前获取的原始 JSON 或 XML 文件。遇到平台拒绝时不会静默切换为旧数据。
3. `npm run board:collect` 选择每类第一条带标题、封面地址和简介的记录，写入 `release/board-input.json`。检查文件后再调用外部模型。
4. 设置 DEEPSEEK_API_KEY 和 AI_MODEL。使用新的 BOARD_DATASET_DIR 保存新批次，避免覆盖固定基准。以下命令使用 DeepSeek API，实际下载图片并对每条样本发出一次分析请求。只发送标题和简介。失败直接报错，按日志核对实际请求数。

```sh
npm run board:verify -- --live
```

### 数据对应关系

| 类型 | 来源标识和去重依据 | 分析输入 | 图片来源 |
| --- | --- | --- | --- |
| B 站视频动态 | UP 主 MID 和 BV 号 | 视频标题、简介 | 视频封面 |
| 微信公众号 | 已选账号和文章标识 __biz、mid、idx | 文章标题、通知导语 | 通知中的封面字段 |
| RSS | 订阅地址和条目标识，优先 GUID | 标题、条目摘要 | 媒体节点、图片附件或正文图 |

同一来源内的同一条目映射到一个文档。标题或简介变化会产生新快照并分析，封面变化只更新展示信息。跨来源的相似事件尚未聚合。GET /api/board/items 从当前快照读取摘要和标签。通用收藏、旧 RSS 列表和公众号批量见解仍保留原有入口。三信源验收命令按需运行，不会自动为个人资料库订阅示例账号或分析历史记录。
