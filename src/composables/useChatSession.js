/**
 * 当前会话的组合式逻辑（对接文档第 3、6 节）
 * ---------------------------------------------------------------------------
 * 初版前端只维护一个当前会话：
 *   init()          读本地 session_id → 查会话 → 读历史重建消息 → 对活动运行续订 SSE
 *                   会话 404 时清理失效会话并新建
 *   send()          提交消息（202）→ 插入用户气泡与助手占位 → 订阅 SSE
 *                   本会话首轮未带过定位时，自动附上 userLocation 缓存的采集结果
 *   cancel()        调用取消接口（仅断开 SSE 不会取消后端运行）
 *   subscribe 循环  收到 run.finished 关闭连接；连接结束但无结束事件时先查运行详情，
 *                   仍是活动状态则带原游标退避重连
 */
import { reactive, ref, computed } from 'vue'
import {
  createSession, getSession, getHistory, postMessage, getRun, cancelRun,
  openRunEvents, isNetworkError
} from '../services/api.js'
import {
  createState, isFinalStatus, startRun, buildFromHistory, applyEvent, applyRunFinal
} from '../services/chatStore.js'
import { ensureLocation } from '../services/userLocation.js'
import { createSseParser } from '../utils/sseParser.js'
import { sideKey } from '../utils/side.js'

const STORAGE_KEY = sideKey('session_id')
const MAX_MESSAGE_LENGTH = 32768
const MAX_BACKOFF_MS = 10000

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function toast(title, icon = 'none') {
  if (typeof uni !== 'undefined' && uni.showToast) uni.showToast({ title, icon, duration: 2500 })
}

function readSessionId() {
  try {
    return uni.getStorageSync(STORAGE_KEY) || ''
  } catch (e) {
    return ''
  }
}

function writeSessionId(id) {
  try {
    uni.setStorageSync(STORAGE_KEY, id)
  } catch (e) {
    // 本地存储不可用时仅保存在内存，刷新后无法恢复
  }
}

function clearSessionId() {
  try {
    uni.removeStorageSync(STORAGE_KEY)
  } catch (e) {
    // ignore
  }
}

export function useChatSession() {
  const state = reactive(createState())
  /** 初始化中（创建 / 恢复会话） */
  const loading = ref(false)
  /** 是否已有可用会话 */
  const ready = ref(false)
  /** 是否有活动运行（上一轮未进入终态时禁止重复提交） */
  const active = computed(() => !!state.activeRunId && !isFinalStatus(state.runStatus))

  let disposed = false
  let controller = null
  /** 订阅令牌：每次 subscribe 自增，旧循环发现令牌不匹配即退出 */
  let subscribeToken = 0

  function abortCurrent() {
    if (controller) {
      controller.abort()
      controller = null
    }
  }

  /** 停止所有订阅（页面卸载时调用） */
  function disconnect() {
    disposed = true
    subscribeToken += 1
    abortCurrent()
  }

  // ---------------------------------------------------------------- SSE 订阅

  function handleEvent(runId, evt) {
    if (state.activeRunId !== runId) return
    let data
    try {
      data = JSON.parse(evt.data)
    } catch (e) {
      return // 非 JSON 数据安全忽略
    }
    if (!data || typeof data !== 'object') return
    applyEvent(state, { id: evt.id, type: evt.event, data })
    // 收到 run.finished 后关闭连接
    if (evt.event === 'run.finished') abortCurrent()
  }

  function subscribe(runId) {
    const token = ++subscribeToken
    runLoop(token, runId).catch(() => {})
  }

  async function runLoop(token, runId) {
    let attempt = 0
    while (!disposed && token === subscribeToken && state.activeRunId === runId) {
      controller = new AbortController()
      const signal = controller.signal
      try {
        const res = await openRunEvents(runId, state.lastEventId, signal)
        const decoder = new TextDecoder('utf-8')
        const parser = createSseParser(evt => handleEvent(runId, evt))
        const reader = res.body.getReader()
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          parser.push(decoder.decode(value, { stream: true }))
        }
        parser.push(decoder.decode())
        parser.flush()
      } catch (err) {
        if (signal.aborted) {
          // 主动断开（run.finished / 取消订阅），交给循环条件判断是否退出
        } else if (err && (err.status === 404 || err.status === 401)) {
          toast(err.message || '无法订阅运行事件')
          break
        }
        // 其它错误（断网、HTTP 错误）走下方「查详情 + 退避重连」
      }
      if (disposed || token !== subscribeToken || state.activeRunId !== runId) break
      if (isFinalStatus(state.runStatus)) break

      // 连接结束但没有结束事件：先查询运行详情，已是终态则直接结束加载
      let final = null
      try {
        const run = await getRun(runId)
        if (isFinalStatus(run.status)) final = run
      } catch (e) {
        // 查询失败也按活动状态处理，退避重连
      }
      if (final) {
        applyRunFinal(state, final.status, final.error)
        break
      }

      attempt += 1
      await sleep(Math.min(1000 * 2 ** Math.min(attempt - 1, 4), MAX_BACKOFF_MS))
    }
  }

  // ---------------------------------------------------------------- 会话恢复

  /** 读取历史重建消息列表，并对活动运行续订 SSE（使用快照里的 last_event_id，不从 0 重放） */
  async function restoreHistory() {
    const history = await getHistory(state.sessionId)
    subscribeToken += 1
    abortCurrent()
    const activeRuns = buildFromHistory(state, history)
    activeRuns.forEach(run => subscribe(run.runId))
  }

  async function init() {
    if (ready.value) return true
    loading.value = true
    disposed = false

    const saved = readSessionId()
    if (saved) {
      try {
        await getSession(saved)
        state.sessionId = saved
        await restoreHistory()
        ready.value = true
        loading.value = false
        return true
      } catch (err) {
        if (err && err.status === 404) {
          // 会话不存在或不属于当前用户：清理失效会话，重新创建
          clearSessionId()
        } else {
          toast(err && err.message ? `连接后端失败：${err.message}` : '连接后端失败')
          loading.value = false
          return false
        }
      }
    }

    try {
      const session = await createSession()
      state.sessionId = session.id
      writeSessionId(session.id)
      ready.value = true
      loading.value = false
      return true
    } catch (err) {
      toast(err && err.message ? `创建会话失败：${err.message}` : '创建会话失败')
      loading.value = false
      return false
    }
  }

  /**
   * 发起新会话：换一个新的 session_id 并清空当前消息。
   * 协议没有删除会话的公开接口（后端只支持 GET/POST/OPTIONS），旧会话及其
   * Agent 上下文仍留在后端 GET /api/sessions 列表里，这里只是不再使用它；
   * 用于会话上下文损坏（invalid_session_file 一类失败）时的绕行。
   * 先建会话再清理：创建失败时抛出，当前对话保持原样不动。
   * @returns {Promise<string>} 新的 session_id
   */
  async function reset() {
    const session = await createSession()
    // 断开旧订阅循环，否则旧 run 的事件还会往 state 里写
    subscribeToken += 1
    abortCurrent()
    clearSessionId()
    state.sessionId = session.id
    writeSessionId(session.id)
    state.messages = []
    state.activeRunId = null
    state.runStatus = 'idle'
    state.error = null
    state.lastEventId = 0
    // 新会话的后端上下文是空的，需要重新在首轮携带一次定位
    state.locationAttached = false
    ready.value = true
    loading.value = false
    return session.id
  }

  // ---------------------------------------------------------------- 提交 / 取消

  /**
   * 提交一条消息
   * @param {string} text
   * @param {{longitude:number, latitude:number, coordinateSystem:string, capturedAt:string}} [location]
   *   不传时，本会话尚未提交过定位则自动取进站点采集的缓存（缓存不可用时有界等一次补采）
   * @returns {Promise<boolean>} 是否已创建运行
   */
  async function send(text, location) {
    text = String(text || '').trim()
    if (!text) return false
    if (active.value) {
      toast('上一轮还在处理中，请稍候再发送')
      return false
    }
    if (text.length > MAX_MESSAGE_LENGTH) {
      toast(`消息过长，最多 ${MAX_MESSAGE_LENGTH} 字`)
      return false
    }
    if (!ready.value) {
      const ok = await init()
      if (!ok) return false
    }

    // 首轮自动携带定位：取进站点时采集好的缓存；缓存不可用（进站点超时/失败、或用户当时
    // 没处理授权框）则最多再等 ENSURE_WAIT_MS 补采一次；拿不到就不带，也不置位，下一轮
    // 再带，后端需要时会下发定位卡
    if (!location && !state.locationAttached) location = (await ensureLocation()) || null

    // 用户输入气泡由前端提交时展示，SSE 不会再返回一份用户消息
    const pending = { id: `user-pending-${Date.now()}`, role: 'user', text, location: location || null }
    state.messages.push(pending)

    const payload = { message: text }
    // location 可选：不需要定位时直接省略，不传 null；一旦提供则 4 个字段均必填，且不能带未知字段
    if (location) {
      payload.location = {
        longitude: location.longitude,
        latitude: location.latitude,
        coordinateSystem: 'GCJ-02',
        capturedAt: location.capturedAt
      }
    }

    try {
      const run = await postMessage(state.sessionId, payload)
      const idx = state.messages.indexOf(pending)
      if (idx !== -1) state.messages.splice(idx, 1)
      // locationAttached 由 startRun 在运行确实创建后才置位：发送失败时下一轮仍会自动重试携带
      startRun(state, run, text, location)
      subscribe(run.id)
      return true
    } catch (err) {
      const idx = state.messages.indexOf(pending)
      if (idx !== -1) state.messages.splice(idx, 1)
      if (err && err.code === 'session_busy') {
        // 会话已有活动运行：先恢复当前活动运行，不循环重发
        toast('会话正在处理上一条消息，已为你恢复进度')
        restoreHistory().catch(() => {})
      } else if (isNetworkError(err)) {
        // 没拿到运行 ID：先查询历史核对是否已经创建运行，不直接自动重发
        toast('网络异常，正在核对消息是否已提交')
        restoreHistory().catch(() => {})
      } else {
        toast(err && err.message ? err.message : '发送失败')
      }
      return false
    }
  }

  /** 取消当前运行：异步，继续等待最终状态，以实际终态为准 */
  async function cancel() {
    const runId = state.activeRunId
    if (!runId || isFinalStatus(state.runStatus)) return
    state.runStatus = 'cancelling'
    try {
      const run = await cancelRun(runId)
      if (isFinalStatus(run.status)) applyRunFinal(state, run.status, run.error)
    } catch (err) {
      if (err && err.code === 'not_found') {
        applyRunFinal(state, 'interrupted', { code: 'not_found', message: '运行不存在' })
      } else if (err && !isNetworkError(err)) {
        toast(err.message || '取消失败')
      }
    }
  }

  return {
    state,
    loading,
    ready,
    active,
    init,
    reset,
    restoreHistory,
    send,
    cancel,
    disconnect
  }
}
