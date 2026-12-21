# 知了桌面版

桌面端使用 Electron 加载本地构建的 React 页面。只将 /api/ 请求转发给本机 127.0.0.1:8787，外部网页交给系统浏览器。网页开发命令保持原样。

在仓库根目录安装依赖。

```sh
npm ci
```

如果已有知了后端监听 8787，可直接启动客户端。否则按项目 README 配置 PostgreSQL 和根目录 .env 中的 DATABASE_URL，并在第一个终端启动后端。服务启动会执行数据库迁移。

```sh
npm run server:start
```

在第二个终端启动桌面窗口。

```sh
npm run desktop
```

## 打包与验证

运行以下命令生成当前系统的应用目录，输出在 release 下。分发时保留整个目录。应用不包含后端、数据库或 .env。

```sh
npm run desktop:pack
```

独立冒烟测试需要图形环境和空闲的 8787 端口。它使用临时 HTTP 服务验证页面渲染、GET 和 POST、文件访问限制以及渲染进程的 Node 隔离。

```sh
npm run desktop:smoke
```
