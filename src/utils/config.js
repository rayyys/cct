/**
 * 环境配置统一读取口
 * ---------------------------------------------------------------------------
 * Vite 只对 `import.meta.env.VITE_XXX` 这种完整字面量做构建期静态替换，
 * 因此这里不能运行时拼接变量名。
 *
 * 密钥管理：真实 token / 高德密钥只放在 .env.local（被 .gitignore 覆盖），
 * 仓库内仅保留 .env.example 空占位，源码里不出现任何明文密钥。
 *
 * 后端地址有两种等价写法，语义差异见 utils/apiBase.js：
 *   VITE_API_ORIGIN  协议 + 主机 + 端口，不含 /api（与对接文档 {API_BASE}、密钥信息.txt Base_url 一致）
 *   VITE_API_BASE    与接口路径直接拼接的前缀，含 /api（同源部署时用 /api 即可）
 * 两者都留空时按同源 /api 处理。
 */
import { resolveApiBase, isMixedContent } from './apiBase.js'

/** 后端地址，如 https://api.example.com/api；开发期默认 /api 走 vite 代理 */
export const API_BASE = resolveApiBase({
  origin: import.meta.env.VITE_API_ORIGIN,
  base: import.meta.env.VITE_API_BASE
})

// 只在开发期提示：HTTPS 页面调 HTTP 后端会被浏览器按混合内容拦截，正式环境要让后端上 HTTPS 或走同源反代
if (import.meta.env.DEV && typeof location !== 'undefined' && isMixedContent(API_BASE, location.protocol)) {
  console.warn('[cct] 页面是 HTTPS 但后端地址是 HTTP，请求会被混合内容策略拦截：', API_BASE)
}

/** 固定 token（群里提供），所有请求以 Bearer 形式放在 Authorization 头 */
export const API_TOKEN = import.meta.env.VITE_API_TOKEN || ''

/** 高德地图 JS API key（JS API 类型，不是 Web服务类型） */
export const AMAP_JS_API_KEY = import.meta.env.VITE_AMAP_JS_API_KEY || ''

/** 高德 JS API 安全密钥（配合 JS API key 使用，正式环境应改为服务端代理） */
export const AMAP_JS_SECURITY_CODE = import.meta.env.VITE_AMAP_JS_SECURITY_CODE || ''

/**
 * 高德 Web 服务 key（用于 restapi.amap.com 的 IP 定位等接口）
 * 初版直接下发到前端，正式环境应改为服务端代理；参考 .env.example 注释。
 */
export const AMAP_WEB_SERVICE_KEY = import.meta.env.VITE_AMAP_WEB_SERVICE_KEY || ''
