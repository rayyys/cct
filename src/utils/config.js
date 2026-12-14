/**
 * 环境配置统一读取口
 * ---------------------------------------------------------------------------
 * Vite 只对 `import.meta.env.VITE_XXX` 这种完整字面量做构建期静态替换，
 * 因此这里不能运行时拼接变量名。
 *
 * 密钥管理：真实 token / 高德密钥只放在 .env.local（被 .gitignore 覆盖），
 * 仓库内仅保留 .env.example 空占位，源码里不出现任何明文密钥。
 */

/** 去掉结尾斜杠，文档约定所有接口路径均不带结尾斜杠 */
function trimSlash(url) {
  return String(url || '').replace(/\/+$/, '')
}

/** 后端地址，如 https://api.example.com/api；开发期默认 /api 走 vite 代理 */
export const API_BASE = trimSlash(import.meta.env.VITE_API_BASE) || '/api'

/** 固定 token（群里提供），所有请求以 Bearer 形式放在 Authorization 头 */
export const API_TOKEN = import.meta.env.VITE_API_TOKEN || ''

/** 高德地图 JS API key（JS API 类型，不是 Web服务类型） */
export const AMAP_JS_API_KEY = import.meta.env.VITE_AMAP_JS_API_KEY || ''

/** 高德 JS API 安全密钥（配合 JS API key 使用，正式环境应改为服务端代理） */
export const AMAP_JS_SECURITY_CODE = import.meta.env.VITE_AMAP_JS_SECURITY_CODE || ''
