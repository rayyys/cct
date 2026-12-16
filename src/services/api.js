/**
 * 后端接口层（对接文档第 3、6 节接口，第 9 节鉴权与统一错误格式）
 * 文档第 8 节的调试接口（会话列表 / 手动压缩）初版不调用
 * ---------------------------------------------------------------------------
 * - 所有接口带 Authorization: Bearer <token>，跨域请求 credentials: "omit"
 * - 普通成功直接返回业务对象；失败抛出 ApiError（以 error.code 为依据，不匹配 message 原文）
 * - SSE 用 fetch 流式读取（浏览器原生 EventSource 不能设置 Bearer 请求头）
 */
import { API_BASE, API_TOKEN } from '../utils/config.js'

export class ApiError extends Error {
  /**
   * @param {string} code 错误码，网关/预检等无 JSON 时为 'http_error'
   * @param {string} message
   * @param {number} status HTTP 状态码；网络层失败为 0
   */
  constructor(code, message, status) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

/** 是否是断网 / 请求未送达（拿不到 HTTP 状态） */
export function isNetworkError(err) {
  return err instanceof ApiError && err.status === 0
}

function buildHeaders(extra) {
  const headers = { Authorization: `Bearer ${API_TOKEN}` }
  return Object.assign(headers, extra || {})
}

async function parseError(res) {
  let code = 'http_error'
  let message = `HTTP ${res.status}`
  try {
    const body = await res.json()
    if (body && body.error) {
      code = body.error.code || code
      message = body.error.message || message
    }
  } catch (e) {
    // 跨域预检、网关或路由错误未必有 JSON 响应，保留 HTTP 状态提示
  }
  return new ApiError(code, message, res.status)
}

/**
 * JSON 请求
 * @param {string} path 以 / 开头，相对 API_BASE
 * @param {{method?: string, body?: object}} options
 */
export async function request(path, options = {}) {
  const method = options.method || 'GET'
  let res
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: buildHeaders(options.body !== undefined ? { 'Content-Type': 'application/json' } : null),
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: 'omit'
    })
  } catch (e) {
    throw new ApiError('network_error', '网络连接失败', 0)
  }
  if (!res.ok) throw await parseError(res)
  return res.json()
}

/** 3.1 创建当前会话（201） */
export function createSession() {
  return request('/sessions', { method: 'POST', body: {} })
}

/** 3.2 查询当前会话（200 / 404） */
export function getSession(sessionId) {
  return request(`/sessions/${encodeURIComponent(sessionId)}`)
}

/** 3.3 提交消息（202，返回运行对象） */
export function postMessage(sessionId, payload) {
  return request(`/sessions/${encodeURIComponent(sessionId)}/messages`, { method: 'POST', body: payload })
}

/** 3.5 查询运行详情 */
export function getRun(runId) {
  return request(`/runs/${encodeURIComponent(runId)}`)
}

/** 3.6 取消运行（202，异步，返回当前运行对象） */
export function cancelRun(runId) {
  return request(`/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST', body: {} })
}

/** 6 查询历史（limit 1～100） */
export function getHistory(sessionId, limit = 100, before = null) {
  let path = `/sessions/${encodeURIComponent(sessionId)}/history?limit=${limit}`
  if (before) path += `&before=${encodeURIComponent(before)}`
  return request(path)
}

/**
 * 3.4 订阅 SSE：返回原始 Response，由调用方读取流
 * @param {string} runId
 * @param {number} lastEventId 事件游标，非负整数
 * @param {AbortSignal} signal
 */
export async function openRunEvents(runId, lastEventId, signal) {
  let res
  try {
    res = await fetch(`${API_BASE}/runs/${encodeURIComponent(runId)}/events`, {
      headers: buildHeaders({ Accept: 'text/event-stream', 'Last-Event-ID': String(lastEventId) }),
      credentials: 'omit',
      signal
    })
  } catch (e) {
    if (e && e.name === 'AbortError') throw e
    throw new ApiError('network_error', '网络连接失败', 0)
  }
  if (!res.ok) throw await parseError(res)
  if (!res.body || typeof res.body.getReader !== 'function') {
    throw new ApiError('network_error', '当前环境不支持流式读取', res.status)
  }
  return res
}
