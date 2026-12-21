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

仅对隔离且没有写入的 PostgreSQL 副本运行。容器需能通过 postgres 用户访问 zhiliao 数据库，迁移版本须与此分支完全匹配。先退出桌面应用，指定一个没有 database 子目录的新资料目录。命令在仓库根目录运行。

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
