/**
 * 后端地址归一化（纯函数，可单测）
 * ---------------------------------------------------------------------------
 * 语义冲突（本文存在的原因）：
 *   - 《前后端对接说明文档》的 `{API_BASE}`  = 协议 + 主机 + 端口，**不含** /api，
 *     接口写成 `{API_BASE}/api/sessions`；
 *   - 密钥文件的 `Base_url`                  = `203.0.113.10:8000` 这种形式，连协议都没有；
 *   - 本项目的 `API_BASE`（services/api.js 拼 `${API_BASE}${path}`）**必须含** /api。
 * 直接把前两种值原样填进环境变量，所有请求会少一层 /api 变成 404，
 * 因此这里统一归一化：不管填哪种形式，都落到同一个正确结果。
 */

/** 后端统一的路径前缀（对接文档第 3 节所有接口都在 /api 下） */
export const API_PREFIX = '/api'

/** 去掉首尾空白与路径末尾斜杠（文档约定接口路径不带结尾斜杠），但不能吃掉协议里的 `//` */
export function trimSlash(url) {
  let out = String(url || '').trim()
  while (out.endsWith('/') && !out.endsWith('://')) out = out.slice(0, -1)
  return out
}

/** 是否已带协议头（必须出现 `://`，否则 `localhost:8000` 会被 URL 误解析成协议） */
function hasScheme(value) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
}

/** 给裸 host[:port] 补上 http://，对应密钥信息.txt 里不带协议的 Base_url 写法 */
function withScheme(value) {
  return hasScheme(value) ? value : `http://${value}`
}

/** 保证路径以 /api 结尾；已带自定义前缀（如 /gateway/api）时不重复追加 */
function withApiPrefix(value) {
  let url
  try {
    url = new URL(value)
  } catch (e) {
    // 填得无法解析时原样返回，让错误暴露在请求里而不是被悄悄改掉
    return trimSlash(value)
  }
  // 没有主机名（如只填了 http://）说明配置本身就是坏的，不要拼出 http://http/api 这种假地址
  if (!url.host) return trimSlash(value)
  const path = trimSlash(url.pathname)
  url.pathname = path.endsWith(API_PREFIX) ? path : `${path}${API_PREFIX}`
  return trimSlash(url.toString())
}

/**
 * @param {{origin?: string, base?: string}} env origin 为对接文档 {API_BASE} 语义（不含 /api）
 * @returns {string} 可直接与接口路径拼接的 API_BASE
 */
export function resolveApiBase({ origin, base } = {}) {
  // VITE_API_ORIGIN 优先：语义与对接文档、密钥信息.txt 完全一致，不用纠结 /api 该不该写
  const rawOrigin = trimSlash(origin)
  if (rawOrigin) return withApiPrefix(withScheme(rawOrigin))

  const rawBase = trimSlash(base)
  if (!rawBase) return API_PREFIX
  // 相对路径形式（/api、/gateway/api）原样交给同源代理，不做任何加工
  if (rawBase.startsWith('/')) return rawBase
  return withApiPrefix(withScheme(rawBase))
}

/** 是否为直连后端的绝对地址（同源相对路径返回 false） */
export function isAbsoluteApiBase(value) {
  return !!value && !value.startsWith('/')
}

/**
 * 由 API_BASE 推导 Vite 开发代理规则，让 dev 与 nginx 部署行为一致：
 * 部署在子路径（如 /cct/api）时，本地开发也用 /cct/api，代理时剔掉子路径前缀还原成后端的 /api。
 * @param {string} apiBase resolveApiBase 的结果
 * @param {string} [backendPrefix] 后端真实前缀，对接文档固定为 /api
 * @returns {{key: string, rewrite?: (path: string) => string} | null} 绝对地址无需代理，返回 null
 */
export function createProxyRule(apiBase, backendPrefix = API_PREFIX) {
  if (isAbsoluteApiBase(apiBase)) return null
  const key = apiBase || API_PREFIX
  if (key === backendPrefix) return { key }
  // 用 slice 而不是正则替换，避开路径里 / 和 . 的转义问题
  return { key, rewrite: path => `${backendPrefix}${path.slice(key.length)}` }
}

/**
 * 子路径部署时校验 API 前缀是否落在同一子路径下。
 * 共用一个 server 块时，`/api` 会被同服务器上其他项目的 location 抢走，症状是接口返回别人的 404/HTML。
 * @returns {string|null} 返回给用户的修正建议，无冲突返回 null
 */
export function checkSubpathConsistency(apiBase, manifestBase) {
  if (isAbsoluteApiBase(apiBase)) return null
  const dir = trimSlash(String(manifestBase || '/'))
  if (!dir) return null
  if (apiBase === dir || apiBase.startsWith(`${dir}/`)) return null
  return `${dir}/api`
}

/**
 * 页面协议与后端协议是否冲突（HTTPS 页面调 HTTP 后端会被按混合内容拦截，
 * 对接文档第 9 节也要求 HTTPS 页面调用 HTTPS 后端）
 */
export function isMixedContent(apiBase, pageProtocol) {
  if (!isAbsoluteApiBase(apiBase)) return false
  if (String(pageProtocol || '').toLowerCase() !== 'https:') return false
  return /^http:\/\//i.test(apiBase)
}

/** 人类可读摘要，供 vite 构建/启动日志打印，部署时一眼看出填成了哪种形式 */
export function describeApiBase(apiBase) {
  if (!isAbsoluteApiBase(apiBase)) {
    return `${apiBase || API_PREFIX}｜同源，由 Vite 开发代理或部署网关转发（网关需反代该前缀并关闭 SSE 缓冲）`
  }
  let label = apiBase
  try {
    const url = new URL(apiBase)
    label = `${url.origin}${trimSlash(url.pathname)}`
  } catch (e) {
    // 保持原值输出即可
  }
  return `${label}｜直连后端，需把页面来源（协议+域名+端口）报给后端加 CORS 白名单`
}
