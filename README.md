# 沧充停助手（最小可行性版本）

基于 uni-app（Vue 3 + Vite）的 H5 端 AI 助手，对接《前后端对接说明文档》中的会话、流式消息、定位请求与路线导航接口。初版只维护一个当前会话，不含会话列表页。

## 功能范围

- 创建并持久化 `session_id`，刷新页面后通过历史接口恢复消息与内容块，活动运行从快照游标续订 SSE
- 发送普通文字消息，`fetch` 流式读取 SSE（支持 Bearer 头、分帧、心跳、UTF-8 分片、`Last-Event-ID` 断线续传与退避重连）
- 按 `(run.id, block.id)` 维护内容块：文字增量追加、完整块替换不重复
- 展示工具进度与上下文压缩过程；`run.finished` 结束加载；失败 / 取消 / 中断时保留已有内容
- 运行中「停止」调用取消接口（仅断开 SSE 不会取消后端运行）
- 终态提示样式：失败 / 超时 / 中断用浅红底块（`#FFECE8`）+「重试」按钮；取消是用户主动行为、不按异常处理，在回复卡片内显示为小灰点 + 灰字的一行，文案「已取消本次回答」（只改 `MessageItem.vue` 的 `endTip`，`chatStore.runStatusLabel` 仍返回「已取消」供进度行共用）；卡片本身照常铺底，不再做 bare 去底处理
- 定位链路（`services/userLocation.js` 单例，采集实现由 `utils/amap.js` 注入）：进站点先查本地缓存，只在这台设备本地完全没有位置记录（第一次使用，或浏览器数据被清）时才弹一张自绘引导卡片 `LocationPromptDialog.vue` 征求同意（浏览器原生授权框只在系统权限为 `prompt` 时出现且不可唤起，这一步可见的申请只能由应用自己做）；用户点「使用我的位置」后才真正采集。本会话首轮消息自动携带该 `location`，之后是否要新定位交后端按 `capturedAt` 判断
- 位置存储分两层：**结果持久在 `localStorage['cct_user_location']`**（后端自己记着上次坐标，前端只留当次会话会造成「页面说未采集、后端照样回答我在哪」的信息错位），**授权意愿在 `sessionStorage['cct_user_location_consent']`**（`prompted` / `declined`，只活当次浏览会话，误点一次「取消」不永久生效）；复用窗口：精确定位 5 分钟、IP 城市级 10 分钟——未超窗重开网站直接静默复用，超窗只静默重采一次，两种情况都不弹层
- 顶栏定位胶囊（`ChatMobile.vue` / `ChatDesktop.vue` 内的 `.loc-tag`）：文案统一为「获取定位」（PC 与手机端同文案，不再加「定位·」前缀），采集进行中显示「定位中…」；定位状态改由颜色区分（`online` 精确 / `coarse` 城市级 / `offline` 未授权或失败 / `idle` 未采集），点击不直接重采而是弹同一张引导卡（重定位模式），确认后才走 `maximumAge=0` 的强制重采；采集失败时引导层不关闭，在层内给出开启定位权限的指引；引导层主按钮采集在途同样进 loading（文案「定位中…」+ 转圈）
- `location_request` 卡片：用户主动点击后先强制重采（浏览器定位 → 高德 IP 定位），仍拿不到才随下一条普通消息提交沧州市区默认坐标（`LocationRequestCard.vue` 的 `defaultLocation`，仅随该条消息提交、不写回缓存）
- `map_navigation` 卡片：加载高德 JS SDK 做驾车规划并沿道路绘制，显示前端本次规划的距离与耗时（标注预估）；坐标系非 GCJ-02 时先真实转换
- 导航卡片指标区：起终点行右侧的 `.metrics` 无背景色、无内边距，靠 `align-self: flex-end` 贴行右下；内部上下两行且右缘对齐——上行预估时间（24rpx）带「预估」小字、下行公里数（32rpx 加粗）
- 同一会话上一轮未结束时禁止重复提交；会话 404 时自动清理并新建
- 配色：聊天区背景 `#FFFFFF`（与 `App.vue` 的 page/body、`pages.json` globalStyle 三处一致）；用户气泡 `#0265FE` + 白字，助手回复卡片 `#F7F7F7` + 黑字（卡片内的表头/代码块用白色、#ECEDEF 拉开亮度）；主蓝还用于发送/停止按钮与定位卡片的提交按钮（均为纯色，不用渐变）
- 输入区：白色圆角容器包住输入框（紧凑尺寸：胶囊 `min-height 80rpx` + `padding 16/20/16/26rpx`（content-box，实际高约 116rpx）、圆形按钮 `60rpx`，但输入字号仍为 `28rpx` 不随容器缩小），右侧为蓝底白箭头的圆形发送按钮（`Top` 上箭头），运行中变白方块的停止按钮（底色与发送一致，仍为 `#0265FE`）
- 输入区布局：`.input-bar` 绝对定位锚在页面底部（`bottom: 0` + `padding-bottom: 48rpx + 安全区`，胶囊因此不贴屏幕底边）、自身无背景也不占 flex 高度（消息流铺到屏幕底、可从胶囊下方滚过），`pointer-events` 只给 `.input-shell`；`.message-list`/`.welcome` 预留 `220rpx + 安全区` 的 padding-bottom，保证最后一条能滚到胶囊上方不被遮挡；`.chat-scroll` 设 `position:relative; z-index:0` 自成一个层叠上下文，拦住高德地图容器/标记内部的高 z-index 透出到胶囊之上；胶囊用两层 y 偏移为小正值的投影（轻、贴：主投影 `0 5rpx 10rpx/.17` + 接触阴影 `0 1rpx 4rpx/.13`，总扩散约 8px），下沿重于上沿但上侧仍分到部分阴影
- 定位类图标用 Element Plus 的 `<el-icon><LocationFilled /></el-icon>`（欢迎卡片、定位卡片内为品牌红 `#F53F3F`；用户气泡内为白色）；`main.js` 只全局注册 `ElIcon` 并引入 `element-plus/es/components/icon/style/css`，不引全量样式
- 助手品牌标识（欢迎态大图标、消息头像）统一用 `components/common/AgentMark.vue`，设计源文件为 `src/icon/大模型.svg`：内联渲染 + `fill="currentColor"`，颜色和尺寸由使用处样式决定（当前均为蓝底白图标）；顶栏无图标，只有居中标题文字
- PC 端适配（视口 ≥ 1024px，断点在 `pages/chat/index.vue` 的 `DESKTOP_QUERY`）：手机端 / PC 端各一套模板（`ChatMobile.vue` / `ChatDesktop.vue`），共用同一份会话逻辑；PC 端竖向滚动交予浏览器整页滚动，顶栏通栏固定（发起新会话贴视口左上角、连接状态贴视口右上角，不显示标题），内容列限宽 750px 居中、两侧留白，输入胶囊固定在视口底部并与内容列同宽

## 快速开始

```powershell
Copy-Item .env.example .env.local   # 填入 token / 代理地址 / 高德 key
npm install
npm run dev:h5                      # http://localhost:5173（base 取自 manifest 的 h5.router.base）
```

`.env.local` 字段说明见 [.env.example](.env.example)。开发期 `VITE_API_BASE` 那个前缀由 Vite 代理转发到 `VITE_PROXY_TARGET`；子路径部署时该前缀必须落在子路径里（如 `/cct/api`），代理阶段会自动还原成后端的 `/api`，因此本地与 nginx 部署行为一致，同时规避跨域白名单。

> ⚠️ **变量语义不同**：对接文档里的 `{API_BASE}` 和密钥文件里的 `Base_url` 都是「协议+主机+端口」，**不含** `/api`（接口写作 `{API_BASE}/api/sessions`）；而本项目的 `API_BASE` 直接参与拼接（`${API_BASE}/sessions`），**必须含** `/api`。为消除歧义，新增了 `VITE_API_ORIGIN`（语义与文档完全一致，代码自动补 `/api`）。两种填法都能得到正确结果，规则见 [src/utils/apiBase.js](src/utils/apiBase.js)，构建时会在终端打印解析结果。

## 部署（H5 静态产物）

`npm run build:h5` 产出纯静态文件，**Vite 的 `server.proxy` 在生产构建里不存在**，必须自行解决 API 前缀的去向。三种方案：

| 方案 | `h5.router.base` | `VITE_API_BASE` | 适用 |
| --- | --- | --- | --- |
| 根路径独立站点 | `/` | `/api` | 独占一个端口（如 `:8080`）或独占域名；安全组需放行该端口 |
| **子路径共用站点（当前采用）** | `/cct/` | `/cct/api` | 与同服务器其他项目共用 80，避开 `default_server` 冲突 |
| 前端直连后端 | 同上两种之一 | 改用 `VITE_API_ORIGIN` | 不想配反代；必须把页面来源报给后端加 CORS 白名单，否则预检 403 |

> ⚠️ **`base` 与真实部署路径不一致会直接白屏**：资源引用会指向 `/cct/assets/xxx.js` 而服务器上实际在 `/assets/xxx.js`（或反过来），控制台表现为几条 `404 (Not Found)` 而 `index.html` 本身能加载。改 `base` 后必须重新 `npm run build:h5` 并重新上传产物。

子路径部署时 `h5.router.base` 与 `VITE_API_BASE` 必须同步，否则 `/api` 会被同 server 里其他项目的 `location /api/` 接走（症状：接口返回另一个项目的 404 或 HTML）。构建时 [vite.config.js](vite.config.js) 会读 manifest 校验并打印告警。

> 为什么 base 必须写在 `manifest.json` 而不是 `vite.config.js`：uni-app 的 `createWebHashHistory(routerBase)` 只从 manifest 取 `h5.router.base`（见 `uni-h5` 的 `initHistory`），只改 vite `base` 会让资源前缀与路由 base 不一致，生成的链接会跳离子路径。

子路径部署的 nginx 要点（接在已有 server 块里，**不要新建带 `default_server` 的块**，一个端口只能有一个）：

```nginx
    # 前端产物：把 dist 的内容放到 /var/www/cct
    location /cct/ {
        alias /var/www/cct/;               # 结尾斜杠必须有
        index index.html;
        try_files $uri $uri/ /cct/index.html;
    }

    # index.html 永不缓存，避免发版后浏览器拿旧包
    location = /cct/index.html {
        alias /var/www/cct/index.html;
        add_header Cache-Control "no-cache, no-store, must-revalidate" always;
    }

    # API + SSE 反代（对接文档第 9 节：网关需关闭 SSE 缓冲并保持足够长读取超时）
    location /cct/api/ {
        proxy_pass http://<后端地址>/api/;   # 保留 /api 前缀，不要学其他项目剔掉

        proxy_http_version 1.1;
        proxy_set_header Connection '';     # 清掉 close，否则长连接复用不了
        proxy_buffering off;                # ★ 不加则流式回复会憋住不出
        proxy_read_timeout 3600s;           # ★ 默认的几十秒对 SSE 太短
        proxy_send_timeout 3600s;

        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Authorization / Last-Event-ID 默认透传，不用显式写
    }
```

> nginx 的 `add_header` 不向上继承：子 `location` 里只要写了任意 `add_header`，server 级的安全头就全部失效。需要时在子块里重声明。

部署自检顺序（先定层，再改配置）：

0. 同服务器上已有一个能从**外网**打开的项目在用 80 端口 → 安全组入方向对 80 是好的，不要怀疑被篡改，直接走子路径；
1. 在**服务器本机** `curl -i http://127.0.0.1/cct/` → 验证 nginx 配置本身（这步不过跟安全组无关）；
2. 在**服务器本机** `curl -i -X POST http://<后端地址>/api/sessions -H "Authorization: Bearer <token>" -H "Content-Type: application/json" -d '{}'` → 验证后端允许这台机访问。后端有来源 IP 白名单时这步会超时，需把服务器出口 IP 报给后端；
3. 外网机器 `Test-NetConnection <公网IP> -Port <端口>` 不通 → 依次查服务监听地址（要 `0.0.0.0`）、服务器自身 `firewalld`/`ufw`、安全组入方向、实例是否真有公网 IP；
4. TCP 通但页面白屏 → 静态资源路径或 `alias`/`root` 指错（子路径部署忘了改 `h5.router.base` 也是这个症状）；
5. 页面正常但发消息报错 → 看状态码：404 多为本节的 `/api` 语义或子路径不一致，403 是 CORS 白名单，超时/断流是 SSE 缓冲没关；
6. 地图和定位不可用 → 高德 JS API Key 绑定了域名白名单，新域名/IP 要去高德开放平台添加；非 HTTPS 环境浏览器还会拒绝精确定位。

**不要把开发服务器当公网服务跑**：vite dev server 无鉴权、会暴露源码映射，且 SSE 代理链路脆弱。公网入口应该是 nginx 托管静态产物。

另需注意：`VITE_API_TOKEN` 是构建期写进 JS 产物的固定 token，公网开放后 F12 可直接取得。内网联调可接受，对外开放前至少在 nginx 上挡一层（Basic Auth 或 IP 白名单），中期应改为服务端注入。

## 其他命令

```powershell
npm run test        # 单元测试：SSE 解析器、聊天状态机、坐标转换
npm run build:h5    # 单入口 /cct/ 的生产构建（uni build --outDir dist），产物落在 dist/（index.html + assets/）
npm run build:b     # B 端：base 切 /cct_b/ → 构建到 dist_b/ → base 复位
npm run build:c     # C 端：同上，产出 dist_c/
npm run build:all   # 两端连着打（改了共享代码时用这个，别只打一端）
node scripts/smoke.mjs <API_BASE> <token> [消息]   # 可选：对真实后端跑一遍端到端协议冒烟
```

> ⚠️ 双端构建的三个注意事项：
>
> 1. `dist_b/` 与 `dist_c/` 是两个独立目录，`build:b` 不会顺带重打 C 端。改到共享代码（`src/utils`、`src/services`、`src/composables`、两套聊天模板）必须两端都重打并分别上传，否则线上两端行为不一致。
> 2. 不要并行跑 `build:b` 与 `build:c`：两者都会改写同一个 `src/manifest.json` 的 `h5.router.base`，必须串行（`build:all` 已保证顺序）。
> 3. 三个命令内部用 `&&` 串联，`uni build` 中途失败时末尾的 `set-base.mjs reset` 不会执行，manifest 会残留 `/cct_b/` 或 `/cct_c/`；此时手动 `node scripts/set-base.mjs reset` 复位（自查：`git diff src/manifest.json` 应为空）。

## 目录结构

```
src/
  pages/chat/index.vue            单会话聊天页外壳（会话逻辑 + 按视口宽度切换两套模板）
  components/chat/
    ChatMobile.vue                手机端模板（< 1024px，消息区 scroll-view 内部滚动）
    ChatDesktop.vue               PC 端模板（>= 1024px，浏览器整页滚动 + 内容列限宽居中）
    MessageItem.vue               消息容器（用户气泡 / 助手内容块 / 过程提示 / 终态提示）
    MarkdownBlock.vue             Markdown 渲染（禁用内联 HTML）
    LocationRequestCard.vue       定位请求卡片（后端下发 location_request 时）
    LocationPromptDialog.vue      自绘定位授权引导层（仅本地无位置记录时首次申请 + 点胶囊重定位）
    NavigationMapCard.vue         路线导航卡片（高德 SDK）
  components/common/
    AgentMark.vue                 品牌标识（内联 svg，颜色由 currentColor 决定）
  composables/useChatSession.js   会话编排：初始化、历史恢复、提交、SSE 订阅、取消
  services/
    api.js                        接口层（Bearer 鉴权、统一错误）
    chatStore.js                  纯状态机：事件应用、历史重建（可单测）
    userLocation.js               位置缓存与授权意愿状态机（纯函数工厂，可单测）
  utils/
    sseParser.js                  SSE 分帧解析（可单测）
    amap.js                       高德 SDK 懒加载、驾车规划、定位采集（浏览器定位 → IP 兜底）
    mapLauncher.js                跳转高德外部路线规划页（URI API）
    coordTransform.js             WGS-84 → GCJ-02
    apiBase.js                    后端地址归一化（兼容文档 {API_BASE} 与本项目含 /api 的两种写法）
    config.js                     环境变量读取口
tests/                            node --test 单元测试
scripts/smoke.mjs                 端到端协议冒烟脚本
```

## 已知边界

- 定位依赖浏览器能力，仅 H5 端可用，且要求安全上下文（HTTPS 或 localhost）：`locateByBrowser` 检测到 `isSecureContext === false` 会直接 reject、立刻回落高德 IP 定位（城市级），不白等一个 timeout；HTTP + IP 部署时两条链路都可能拿不到结果，此时才由定位卡片提交沧州市区默认坐标（`LocationRequestCard.vue` 的 `defaultLocation`）
- 自绘引导层不模仿浏览器原生授权框（样式与文案都是应用自己的），它只能保证「用户看得到一次明确的位置申请」；系统权限为 `granted` / `denied` 时原生框不会出现，前端没有 API 能撤销站点权限
- 地图依赖高德 JS API Key，Key 绑定了域名/IP 白名单，新入口要去高德开放平台补登记
- Element Plus 仅用于图标（`el-icon` + `@element-plus/icons-vue`），属纯 DOM 组件，只适用于 H5 端；若后续需要更多组件，建议改 `unplugin-vue-components` 按需引入而不是根入口导入
- 高德安全密钥目前通过 `.env.local` 注入前端，仅用于联调；正式环境应改为服务端代理
- 未实现历史分页按钮（一次读取最近 100 轮）、会话列表与手动压缩入口
