# 微信实时同步前端闭环设计

## 目标

让用户在现有首页和设置页准确看到微信本地同步的真实状态与新消息，不需要手动刷新页面或切换窗口焦点。后端不可用时必须显示连接错误，不能静默表现为“没有消息”。

本轮只完成现有页面的最小可用闭环，不增加独立微信管理页，也不在前端配置账号、群或 helper。

## 当前问题

现有代码已经包含：

- `GET /api/wechat/overview`；
- 首页微信消息卡片；
- 设置页微信状态区域；
- 微信消息来源抽屉。

但实际体验没有变化，原因有三层：

1. 检查时只有 Vite 前端运行，Fastify 后端未启动，Vite `/api` 代理返回 404。
2. `wechatApi.overview()` 的错误被 `.catch(() => {})` 静默吞掉，页面把“接口失败”和“没有消息”混为一类。
3. overview 只在首次挂载和窗口重新获得焦点时读取，后台轮询入库后页面不会自动刷新。
4. 设置页仍将真实加密 WAL 同步显示为“本地同步待验证”。
5. 后端 overview 的顶层状态仍是旧的 `awaiting_real_sync_verification`。

## 交互设计

### 首页

- 页面加载时立即请求微信 overview。
- 页面可见时每 7 秒刷新一次，与当前本地轮询默认间隔一致。
- 标签页隐藏时停止定时刷新；重新可见或窗口获得焦点时立即刷新。
- 新消息入库后，在“现在值得你注意”中自动出现现有微信消息卡片。
- 卡片仍显示“微信”、授权群名称和消息时间；点击“查看来源”打开现有证据抽屉。
- 同一 `snapshotId` 只渲染一张卡片；刷新不会制造视觉重复。

### 设置页

微信状态显示为以下互斥状态：

| 条件 | 标题 | 说明 |
|---|---|---|
| 请求中且没有旧数据 | 正在连接微信本地同步 | 正在读取本机连接状态 |
| API 失败 | 微信同步服务未连接 | 请同时启动知了前端与后端服务 |
| 没有运行记录 | 微信本地同步尚未运行 | 启动本机同步后会显示最近状态 |
| 最近运行失败 | 微信本地同步失败 | 显示脱敏错误或最近失败状态 |
| `source_mode=plain_snapshot` | 微信明文快照已接入 | 新消息依赖外部更新快照 |
| `source_mode=encrypted_wal` 且成功 | 微信本地同步已连接 | 显示最近状态、更新时间与 full/incremental 模式 |

`full` 表示安全完整回退，不显示为错误；`incremental` 表示正常 WAL 增量。

### 后端未运行

首页不伪造“暂时没有新信息”。若其他来源也为空，在空状态下增加“微信同步服务未连接”的轻量提示。设置页提供明确诊断文字，不自动启动进程，也不在浏览器中暴露本机路径。

## 数据模型

`GET /api/wechat/overview` 返回：

```ts
interface WechatOverview {
  status: 'not_started' | 'connected' | 'failed'
  lastRun: {
    status: string
    finished_at: string | null
    error: string | null
    source_mode: 'encrypted_wal' | 'plain_snapshot'
    decrypt_mode?: 'full' | 'incremental'
    detection_delay_ms?: number | null
  } | null
  messages: WechatMessage[]
}
```

后端状态由最近运行记录推导：没有记录为 `not_started`，失败为 `failed`，其余为 `connected`。错误字段继续只返回脱敏内容。

当前 `wechat_poll_runs` 尚未持久化 `decrypt_mode`。本轮前端允许该字段缺失；页面显示最近运行状态，待后续迁移加入后再显示 full/incremental。不得用 `source_mode=encrypted_wal` 冒充 `incremental`。

## 状态管理

新增专用 `useWechatOverview` hook，负责：

- `overview`：最近一次成功响应；
- `loading`：首次加载状态；
- `error`：最近请求错误；
- `refresh()`：立即刷新；
- 页面可见时的 7 秒定时器；
- focus 和 `visibilitychange` 刷新；
- 组件卸载时清理定时器和监听器；
- 使用 `AbortController` 取消卸载后的请求。

请求失败时保留最近一次成功数据，同时设置 error，使短暂断线不会让已有消息从页面消失。

## 启动边界

开发环境必须使用：

```bash
npm run dev:all
```

该命令同时运行 Vite 和 Fastify。前端不能自行启动后端；文档和错误状态负责告诉用户当前缺少哪个服务。

## 测试

### API 与 hook

- 首次加载成功。
- 首次加载失败时返回 error，不伪装空 overview。
- 7 秒后再次刷新。
- 页面隐藏时不刷新，恢复可见时立即刷新。
- 短暂失败时保留旧消息并显示错误。
- 卸载后取消请求和定时器。

### UI

- encrypted WAL 成功显示“微信本地同步已连接”。
- plain snapshot 显示外部快照限制。
- API 失败显示“微信同步服务未连接”。
- 新消息刷新后自动出现，重复 snapshotId 不重复渲染。
- 来源按钮继续打开对应消息证据。

### 后端

- 无运行记录返回 `not_started`。
- 成功记录返回 `connected`。
- 失败记录返回 `failed`。

## 验收

1. 用 `npm run dev:all` 启动服务。
2. 浏览器访问首页，设置页显示“微信本地同步已连接”。
3. 在授权测试群发送新消息，不刷新页面。
4. 消息入库后的下一次前端刷新周期内，首页自动出现卡片。
5. 停止后端，设置页在下一次刷新后显示“微信同步服务未连接”，已有消息不消失。
6. 恢复后端，页面重新获得焦点或下一次刷新时自动恢复连接状态。

## 不在本轮范围

- 独立微信管理页。
- 浏览器内选择微信账号或授权群。
- 浏览器启动、安装或升级本机 helper。
- 修改轮询间隔的 UI。
- 将未授权群消息展示到前端。
