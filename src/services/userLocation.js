/**
 * 用户位置单例（进站点采集一次 → 首轮消息自动携带 → 后端要新定位时强制补采）
 * ---------------------------------------------------------------------------
 * 职责边界：
 *   - 本模块只管「缓存与时效状态机」，不管坐标怎么来；采集实现由外部注入，
 *     因此这里不 import amap.js / config.js（后者读 import.meta.env，会打断 node 单测）。
 *   - capturedAt 一律是「真正拿到坐标的那一刻」：缓存命中不刷新时间戳。
 *     位置到底算不算过期由后端按 capturedAt 判断，前端这些窗口只决定「要不要重采」。
 *   - 位置结果跨会话缓存在 localStorage（后端自己记着上次坐标，前端只留当次会话会
 *     造成“页面说没位置、后端照旧回答我在哪”的信息错位）；超出复用窗口只静默重采。
 *   - 引导层只服务「这台设备第一次用 / 本地缓存被清」：本地存过位置就不再弹层挡路。
 *     同意与拒绝记在 sessionStorage（prompted / declined），只活当次浏览会话。
 *
 * 状态机 status：idle（未开始）| locating（采集中）| ready（有可用位置）
 *                | denied（用户拒绝授权且 IP 兜底也失败）| failed（采集失败）
 */
import { sideKey } from '../utils/side.js'

export const LOCATION_STORAGE_KEY = sideKey('user_location')
/**
 * 授权意愿（已弹过引导层 / 本会话内说过「暂不」）单独存 sessionStorage。
 * 它不能跟位置一起持久：位置要跨会话复用（后端记着），但用户一次误点「暂不使用」
 * 不该永久生效，只在当次浏览会话内尊重，下次进站点还能重新申请。
 */
export const CONSENT_STORAGE_KEY = sideKey('user_location_consent')

/** 精确采集（浏览器定位）的前端复用窗口：决定「要不要弹引导层重新采」*/
export const REUSE_WINDOW_PRECISE = 5 * 60 * 1000
/** 城市级 IP 采集的复用窗口（同一网络下结果本就固定，放宽省一次请求） */
export const REUSE_WINDOW_IP = 10 * 60 * 1000
/** 首轮发送前为补采最多等多久：再久就是在拿授权框卡用户发消息了 */
export const ENSURE_WAIT_MS = 2500

function parseTime(value) {
  const ts = Date.parse(value)
  return Number.isFinite(ts) ? ts : NaN
}

/**
 * 两个 JSON 存储：位置结果走 localStorage（跨会话持久），授权意愿走 sessionStorage（当次会话）
 * ---------------------------------------------------------------------------
 * 为什么位置要持久：后端自己会存用户上一次报过的精确坐标，自行决定何时再要。
 * 如果前端只把位置留在当次浏览会话（上一版就是 sessionStorage），关掉重开后用户一点「暂不
 * 使用」，页面显示「未采集」，而后端仍拿旧坐标回答“我在哪”，两边信息错位。
 * 所以位置回到 localStorage，超出复用窗口时只静默重采一次（不弹层）；
 * 引导层只在本地完全没有位置记录（第一次使用 / 缓存被清）时弹。
 * 而「问过没有」「用户说过取消」属于短期意愿，依旧只活一个浏览会话。
 * 隐私模式下访问 storage 会抛 SecurityError，拿不到时退到模块内存对象（仅本次加载有效）。
 */
function jsonStore(key, pickBackend) {
  const memory = new Map()
  function backend() {
    try {
      return pickBackend()
    } catch (e) {
      return null
    }
  }
  return {
    read() {
      try {
        const store = backend()
        const raw = store ? store.getItem(key) : memory.get(key)
        if (!raw) return null
        // 存的是 JSON 文本（不走 uni 存储，也就没有它那层 {type,data} 包装）
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed === 'object' ? parsed : null
      } catch (e) {
        return null
      }
    },
    write(record) {
      let raw = null
      try {
        raw = JSON.stringify(record)
      } catch (e) {
        return
      }
      try {
        const store = backend()
        if (store) store.setItem(key, raw)
        else memory.set(key, raw)
      } catch (e) {
        // 存不上只影响跨刷新复用，不影响本次采集
      }
    },
    clear() {
      try {
        const store = backend()
        if (store) store.removeItem(key)
      } catch (e) {
        // 清不掉就算了
      }
      memory.delete(key)
    }
  }
}

export const defaultStorage = jsonStore(LOCATION_STORAGE_KEY,
  () => (typeof localStorage !== 'undefined' ? localStorage : null))

export const defaultConsentStorage = jsonStore(CONSENT_STORAGE_KEY,
  () => (typeof sessionStorage !== 'undefined' ? sessionStorage : null))

/** 旧版（未分端）把位置存在 sessionStorage 的字面量键，改回持久存储 + 端前缀后一并清掉 */
const LEGACY_LOCATION_KEY = 'cct_user_location'

/** 上一版把位置存在 sessionStorage，改回持久存储后把它清掉，避免排查时读到过期旧值 */
export function dropLegacyLocationRecord() {
  try {
    if (typeof sessionStorage !== 'undefined') {
      // 旧无端前缀字面量 + 当前端 key，都从 sessionStorage 清一遍
      sessionStorage.removeItem(LEGACY_LOCATION_KEY)
      sessionStorage.removeItem(LOCATION_STORAGE_KEY)
    }
  } catch (e) {
    // 清不了也不影响功能
  }
}

/**
 * 定位状态机工厂（单测入口：注入假 capture / 假 storage / 假时钟）
 * @param {{
 *   capture: (opts: {force: boolean}) => Promise<object>,
 *   storage?: {read: Function, write: Function},
 *   consentStorage?: {read: Function, write: Function},
 *   now?: () => number
 * }} options
 */
export function createUserLocationStore({
  capture, storage = defaultStorage, consentStorage = defaultConsentStorage, now = () => Date.now()
}) {
  if (typeof capture !== 'function') throw new Error('createUserLocationStore 需要 capture 实现')

  const state = { status: 'idle', location: null, error: null }
  /** 同一时刻只允许一次采集在途，重复调用复用同一个 Promise */
  let pending = null
  /** 状态订阅者（顶栏定位胶囊）：不在这里 import vue，保住 node 下的单测 */
  const listeners = new Set()

  function notify() {
    const snapshot = { ...state }
    for (const fn of listeners) {
      try {
        fn(snapshot)
      } catch (e) {
        // 订阅方自己出错不能拖垮采集链路
      }
    }
  }

  /** 订阅状态变化；立即先推一次当前快照，挂载即能渲染出正确文案 */
  function subscribe(fn) {
    listeners.add(fn)
    fn({ ...state })
    return () => listeners.delete(fn)
  }

  /** 位置是否仍在前端复用窗口内（注意：不代表后端认为它有效） */
  function isReusable(loc) {
    if (!loc || !loc.capturedAt) return false
    const ts = parseTime(loc.capturedAt)
    if (!Number.isFinite(ts)) return false
    const limit = loc.approximate ? REUSE_WINDOW_IP : REUSE_WINDOW_PRECISE
    return now() - ts < limit
  }

  /**
   * 当次浏览会话内的授权意愿（与位置缓存分开存放，只活一个会话）：
   *   prompted —— 引导层本次已经弹过（同意还是暂不都算），同一次访问里不重复挡路；
   *   declined —— 用户明确点了「暂不使用位置」，本次会话内不再自动采集/补采。
   * 位置记录是 localStorage 持久的，所以关掉重开时意愿归零、缓存还在：没过期就静默复用
   * （不弹层，与后端记着的那份一致），过期或缓存没了才重新弹层申请。
   * 与更早被删掉的「拒绝过就 24h 不再尝试」区别：那是我们替用户猜意愿，
   * 这里是用户在应用自己的弹窗里明确表过态，而且随时能改。
   */
  const consent = { prompted: false, declined: false }
  let consentLoaded = false

  function loadConsent() {
    if (consentLoaded) return
    const record = consentStorage.read()
    if (record && typeof record === 'object') {
      consent.prompted = !!record.prompted
      consent.declined = !!record.declined
    }
    consentLoaded = true
  }

  function persistConsent() {
    consentStorage.write({ prompted: consent.prompted ? 1 : 0, declined: consent.declined ? 1 : 0 })
  }

  function persist(denied) {
    storage.write({
      location: state.location,
      denied: denied ? 1 : 0,
      deniedAt: denied ? now() : 0
    })
  }

  /** 跑一次采集并落状态；失败不抛（调用方读 state / 返回值） */
  async function runCapture({ force }) {
    try {
      const loc = await capture({ force })
      state.location = loc
      state.status = 'ready'
      state.error = null
      // 浏览器定位被拒但 IP 兜底成功：记下拒绝，顶栏据此显示「城市级」
      persist(!!loc.promptDenied)
      notify()
      return loc
    } catch (err) {
      state.status = err && err.denied ? 'denied' : 'failed'
      state.error = (err && err.message) || '定位失败'
      persist(!!(err && err.denied))
      notify()
      return null
    }
  }

  /** 起一次采集（同一时刻只保留一个在途 Promise） */
  function startCapture(opts) {
    if (pending) return pending
    pending = runCapture(opts).finally(() => { pending = null })
    state.status = 'locating'
    notify()
    return pending
  }

  /**
   * 进站点调用一次（页面 onLoad）。
   *  - 本地存过位置：先用它置 ready（超窗时胶囊不该闪一下「未采集」）；未超窗直接复用，
   *    超窗则静默重采一次覆盖它——用户已明确「暂不」时尊重他的选择，不重采；
   *  - 本地完全没有位置记录（第一次使用 / 缓存被清）：这是唯一需要征求同意的场景，
   *    引导层没弹过、或本会话已明确「暂不」，这里都不擅自采集，返回 null 交给页面弹层；
   *  - 采集**始终尝试浏览器定位**：要不要真弹原生框由浏览器自己决定（它本来就
   *    会抑制重复弹窗），前端不再根据「拒绝过」自行屏蔽。曾试过记 24 小时不再尝试，
   *    结果是误点一次屏蔽就再也拿不到弹框，只能退到城市级位置——与需求直接冲突，故去掉。
   *    同一次 bootstrap 内并发去重。
   * @returns {Promise<object|null>} 采集到的位置（拿不到为 null，不抛错）
   */
  function bootstrap() {
    if (pending) return pending
    loadConsent()
    const record = storage.read()
    const cached = record && typeof record === 'object' ? record.location : null
    if (cached) {
      state.location = cached
      state.status = 'ready'
      state.error = null
      notify()
      if (isReusable(cached) || consent.declined) return Promise.resolve(cached)
      // 有记录但已超窗：静默重采，不再弹层打扰（旧坐标先留着，重采失败也不丢）
      return startCapture({ force: false })
    }
    if (consent.declined || !consent.prompted) return Promise.resolve(null)
    return startCapture({ force: false })
  }

  /**
   * 首轮发消息前取位置：有可用缓存直接返回；没有则补采一次，但最多等 waitMs。
   * 为什么不是“不等”也不是“死等”：进站点那次可能因为用户读弹窗读久了（超时）、
   * 当时网络不通而失败，而权限此时已定下来，重采通常半秒内就能拿到精确坐标；
   * 但授权框还挂着时又不能把发送卡死，所以有界等待，超时先不带（后端需要时会下发定位卡）。
   * @param {{waitMs?: number}} [options]
   * @returns {Promise<object|null>}
   */
  async function ensure(options = {}) {
    loadConsent()
    // 用户在引导层里明确选过「暂不使用位置」，就不能在他发消息时悄悄补采一次
    if (consent.declined) return null
    const cached = getCached()
    if (cached) return cached
    const waitMs = Number.isFinite(options.waitMs) ? options.waitMs : ENSURE_WAIT_MS
    let timer = null
    const budget = new Promise(resolve => { timer = setTimeout(() => resolve(null), waitMs) })
    try {
      // runCapture 失败时 resolve(null) 而不 reject，不会漏未处理的 rejection
      return await Promise.race([startCapture({ force: false }), budget])
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * 后端下发 location_request、用户点击后调用：绕过缓存强制补采一个新坐标
   * （capturedAt 必须是新的采集时刻，否则后端拿到的还是同一份过期数据）。
   * 用户既然主动点了按钮，这里允许再次尝试弹框。
   * @returns {Promise<object>} 新位置；失败 reject 原始错误，交调用方走降级分支
   */
  async function refresh() {
    // 必须显式进入 locating：这里不走 startCapture，不置位的话引导层「重新定位」按钮与
    // 顶栏胶囊在整个重采期间（原生授权框挂着、GPS 冷启动好几秒）都停在原文案，像卡死了
    state.status = 'locating'
    state.error = null
    notify()
    let loc
    try {
      loc = await capture({ force: true })
    } catch (err) {
      // 重采失败也要把结果摊到顶栏胶囊上（之前是静默失败、胶囊仍显示旧状态），
      // 同时保留旧坐标：不能因为一次重采失败就把能用的位置弄丢
      state.status = err && err.denied ? 'denied' : 'failed'
      state.error = (err && err.message) || '定位失败'
      persist(!!(err && err.denied))
      notify()
      throw err
    }
    state.location = loc
    state.status = 'ready'
    state.error = null
    persist(!!loc.promptDenied)
    notify()
    return loc
  }

  /**
   * 进站点时该不该弹自绘引导层：本会话没弹过、没被拒过，且本地**完全没有**位置记录。
   * 存过位置（哪怕已超出复用窗口）都不再弹层挡路，交 bootstrap 静默重采；
   * 弹层只服务「这台设备第一次用 / 用户清了浏览器数据」，浏览器原生框弹不弹仍取决于系统权限。
   */
  function shouldPrompt() {
    loadConsent()
    if (consent.prompted || consent.declined) return false
    const record = storage.read()
    return !(record && typeof record === 'object' && record.location)
  }

  /** 用户点了「暂不使用位置」：本会话内 bootstrap / ensure 都不再自动采集 */
  function decline() {
    loadConsent()
    consent.prompted = true
    consent.declined = true
    persistConsent()
  }

  /**
   * 用户点了「使用我的位置」：这是明确同意，清掉之前的「暂不」再采集。
   * 系统权限仍是 prompt 时，浏览器会在这一步之后才弹原生框——两层弹窗叠加是
   * 正常的双重确认（业界主流应用都是先自绘引导层讲清用途，再走原生授权）。
   * @param {{force?: boolean}} [options] force=true 用于「重新定位」：绕过缓存取新坐标
   * @returns {Promise<object|null>} 拿不到返回 null（失败原因读 state.error，不抛）
   */
  async function grant(options = {}) {
    loadConsent()
    consent.prompted = true
    consent.declined = false
    persistConsent()
    if (options.force) {
      try {
        return await refresh()
      } catch (e) {
        return null
      }
    }
    const cached = getCached()
    if (cached) return cached
    return startCapture({ force: false })
  }

  /**
   * 取当前可提交的位置：没有、或已超出前端复用窗口 → 返回 null（本轮不带）。
   * 不阻塞、不等待在途采集：用户还盯着授权框时发消息，不该被卡住。
   * @param {{maxAgeMs?: number}} [options]
   */
  function getCached(options = {}) {
    const loc = state.location
    if (!loc) return null
    const ts = parseTime(loc.capturedAt)
    if (!Number.isFinite(ts)) return null
    const limit = Number.isFinite(options.maxAgeMs)
      ? options.maxAgeMs
      : (loc.approximate ? REUSE_WINDOW_IP : REUSE_WINDOW_PRECISE)
    return now() - ts <= limit ? loc : null
  }

  /** 直接写入一份位置（降级用沧州坐标等场景复用同一份缓存与持久化） */
  function setLocation(loc) {
    if (!loc) return
    state.location = loc
    state.status = 'ready'
    state.error = null
    persist(false)
    notify()
  }

  return {
    state, bootstrap, refresh, ensure, getCached, setLocation, isReusable, subscribe,
    shouldPrompt, decline, grant
  }
}

// ------------------------------------------------------------------ 单例入口

let store = null

/**
 * 应用启动时注入采集实现（见 pages/chat/index.vue 的 onLoad）。
 * 重复调用以最后一次为准，便于本地调试换假实现。
 */
export function initLocation(options) {
  store = createUserLocationStore(options)
  dropLegacyLocationRecord()
  return store
}

function requireStore() {
  if (!store) store = createUserLocationStore({ capture: () => Promise.reject(new Error('定位未初始化')) })
  return store
}

export function bootstrapLocation() {
  return requireStore().bootstrap()
}

export function refreshLocation() {
  return requireStore().refresh()
}

export function getCachedLocation(options) {
  return requireStore().getCached(options)
}

/** 首轮发消息前用：能取到就取，取不到最多等一会儿（见 store.ensure） */
export function ensureLocation(options) {
  return requireStore().ensure(options)
}

export function setLocation(loc) {
  requireStore().setLocation(loc)
}

/** 只读状态（顶栏胶囊靠 subscribeLocation 拿变化，这里给一次性读取） */
export function getLocationState() {
  return requireStore().state
}

/**
 * 订阅定位状态变化：回调收到一份状态快照，返回取消订阅函数。
 * @param {(snapshot: {status: string, location: object|null, error: string|null}) => void} fn
 */
export function subscribeLocation(fn) {
  return requireStore().subscribe(fn)
}

/** 页面 onLoad 问一句：本会话要不要弹自绘的定位授权引导层 */
export function shouldPromptLocation() {
  return requireStore().shouldPrompt()
}

/** 用户在引导层点了「暂不使用位置」 */
export function declineLocation() {
  requireStore().decline()
}

/**
 * 用户在引导层点了「使用我的位置」
 * @param {{force?: boolean}} [options] 首次进入用 force=false，点胶囊重定位用 force=true
 */
export function grantLocation(options) {
  return requireStore().grant(options)
}
