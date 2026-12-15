# 沧充停助手（最小可行性版本）

基于 uni-app（Vue 3 + Vite）的 H5 端 AI 助手，对接《前后端对接说明文档》中的会话、流式消息、定位请求与路线导航接口。初版只维护一个当前会话，不含会话列表页。

## 功能范围

- 创建并持久化 `session_id`，刷新页面后通过历史接口恢复消息与内容块，活动运行从快照游标续订 SSE
- 发送普通文字消息，`fetch` 流式读取 SSE（支持 Bearer 头、分帧、心跳、UTF-8 分片、`Last-Event-ID` 断线续传与退避重连）
- 按 `(run.id, block.id)` 维护内容块：文字增量追加、完整块替换不重复
- 展示工具进度与上下文压缩过程；`run.finished` 结束加载；失败 / 取消 / 中断时保留已有内容
- 运行中「停止」调用取消接口（仅断开 SSE 不会取消后端运行）
- `location_request` 卡片：用户主动点击后通过高德定位获取 GCJ-02 坐标，随下一条消息提交 `location`
- `map_navigation` 卡片：加载高德 JS SDK 做驾车规划并沿道路绘制，显示前端本次规划的距离与耗时（标注预估）；坐标系非 GCJ-02 时先真实转换
- 同一会话上一轮未结束时禁止重复提交；会话 404 时自动清理并新建
- 定位类图标用 Element Plus 的 `<el-icon><LocationFilled /></el-icon>`（品牌红 `#F53F3F`）；`main.js` 只全局注册 `ElIcon` 并引入 `element-plus/es/components/icon/style/css`，不引全量样式
- 助手品牌标识（顶栏 logo、欢迎态大图标、消息头像）统一用 `components/common/AgentMark.vue`，设计源文件为 `src/icon/大模型.svg`：内联渲染 + `fill="currentColor"`，颜色和尺寸由使用处样式决定（当前均为蓝底白图标）

## 快速开始

```powershell
Copy-Item .env.example .env.local   # 填入 token / 代理地址 / 高德 key
npm install
npm run dev:h5                      # http://localhost:5173
```

`.env.local` 字段说明见 [.env.example](.env.example)。开发期请求 `/api` 由 Vite 代理转发到 `VITE_PROXY_TARGET`，规避跨域白名单；部署时把 `VITE_API_BASE` 指向后端真实地址。

## 其他命令

```powershell
npm run test        # 单元测试：SSE 解析器、聊天状态机、坐标转换
npm run build:h5    # 生产构建，产物在 dist/build/h5
node scripts/smoke.mjs <API_BASE> <token> [消息]   # 可选：对真实后端跑一遍端到端协议冒烟
```

## 目录结构

```
src/
  pages/chat/index.vue            单会话聊天页
  components/chat/
    MessageItem.vue               消息容器（用户气泡 / 助手内容块 / 过程提示 / 终态提示）
    MarkdownBlock.vue             Markdown 渲染（禁用内联 HTML）
    LocationRequestCard.vue       定位请求卡片
    NavigationMapCard.vue         路线导航卡片（高德 SDK）
  composables/useChatSession.js   会话编排：初始化、历史恢复、提交、SSE 订阅、取消
  services/
    api.js                        接口层（Bearer 鉴权、统一错误）
    chatStore.js                  纯状态机：事件应用、历史重建（可单测）
  utils/
    sseParser.js                  SSE 分帧解析（可单测）
    amap.js                       高德 SDK 懒加载、定位、驾车规划
    coordTransform.js             WGS-84 → GCJ-02
    config.js                     环境变量读取口
tests/                            node --test 单元测试
scripts/smoke.mjs                 端到端协议冒烟脚本
```

## 已知边界

- 地图与定位依赖浏览器能力，仅 H5 端可用；非 HTTPS 环境下浏览器可能拒绝精确定位，高德会降级为 IP 粗定位并在提交时提示
- Element Plus 仅用于图标（`el-icon` + `@element-plus/icons-vue`），属纯 DOM 组件，只适用于 H5 端；若后续需要更多组件，建议改 `unplugin-vue-components` 按需引入而不是根入口导入
- 高德安全密钥目前通过 `.env.local` 注入前端，仅用于联调；正式环境应改为服务端代理
- 未实现历史分页按钮（一次读取最近 100 轮）、会话列表与手动压缩入口
