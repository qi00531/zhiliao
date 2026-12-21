# 知了桌面版

当前验证平台为 Linux x64，需要图形桌面。解压后保留整个 Zhiliao-linux-x64 目录，双击其中的 Zhiliao 即可启动。首次启动会初始化数据库，请等几秒。再次启动会聚焦已有窗口。关闭最后一个窗口后，Linux 版会停止后台任务并关闭数据库。

## 数据与功能

- Electron 加载本地界面。页面的 /api/ 请求直接交给进程内的 Fastify，数据库使用 PGlite 和私有 Unix 套接字。无需启动 Vite、Docker、外部 PostgreSQL 或 8787 服务。
- Linux 资料目录为 `$XDG_CONFIG_HOME/Zhiliao`，默认是 `~/.config/Zhiliao`。退出应用后复制整个资料目录即可备份。更新程序时保留该目录。源码启动与打包版使用同一份资料。
- 首次运行使用空库，沿用网页端的空首页示例。不会导入原有数据库、项目 .env 或浏览器数据。桌面端使用现有 SQL 迁移，升级前建议备份。
- 本地目标等数据可以离线保存。网页抓取和 RSS 更新需要联网。此版本未配置 AI、GitHub 中继，也未接入外部微信采集进程或收藏扩展。网页端仍可按原流程运行。
- 当前使用 Unix 套接字，Windows 版尚需适配。自动启动指打开应用时启动服务，不会注册开机自启。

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

在图形环境下运行独立冒烟测试。测试使用临时资料目录，启动两次 Electron，通过实际页面 API 创建目标并验证重启后仍能读取。测试也检查页面渲染、文件访问限制和 Node 隔离。

```sh
npm run desktop:smoke
```
