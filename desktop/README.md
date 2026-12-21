# 知了桌面版

## 启动便携版

- Windows x64 解压 `Zhiliao-win32-x64.zip`，双击目录里的 `Zhiliao.exe`。程序未签名。
- Linux x64 解压 `Zhiliao-linux-x64.tar.gz`，在图形桌面打开目录中的 `Zhiliao`。

请保留完整的应用目录。首次启动时窗口显示“正在打开本地资料库”，数据库初始化完成后自动进入首页。再次启动会聚焦已有窗口。关闭最后一个窗口后，应用会停止后台任务并关闭数据库。

## 数据与功能

- Electron 加载本地界面。页面的 /api/ 请求直接交给进程内的 Fastify，数据库使用 PGlite，Windows 通过随机命名管道连接，Linux 通过私有 Unix 套接字连接。无需启动 Vite、Docker、外部 PostgreSQL 或 8787 服务。
- Windows 资料目录为 `%APPDATA%\Zhiliao`。Linux 资料目录为 `$XDG_CONFIG_HOME/Zhiliao`，默认是 `~/.config/Zhiliao`。退出应用后复制整个资料目录即可备份。更新程序时保留该目录。源码启动与打包版使用同一份资料。
- 首次运行使用空库，沿用网页端的空首页示例。不会导入原有数据库、项目 .env 或浏览器数据。桌面端使用现有 SQL 迁移，升级前建议备份。
- 本地目标等数据可以离线保存。网页抓取和 RSS 更新需要联网。此版本未配置 AI、GitHub 中继，也未接入外部微信采集进程或收藏扩展。网页端仍可按原流程运行。
- 自动启动指打开应用时启动服务，不会注册开机自启。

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
