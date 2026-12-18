/**
 * 高德地图 JS API 2.0 封装（仅 H5）
 * ---------------------------------------------------------------------------
 * - 懒加载：首次需要地图时才注入 SDK 脚本，并设置安全密钥
 * - 定位：HTTPS 安全上下文优先走 locateWithAmap（JS SDK 的 AMap.Geolocation，精确定位），
 *   失败或 HTTP 非安全上下文回落 locateByAmapIp（高德 Web 服务 v3/ip，不依赖浏览器原生
 *   navigator.geolocation，在城市级精度下仍可用）；调用分支见 LocationRequestCard.vue。
 * - 驾车规划：AMap.Driving，`recommended` 策略映射为 JS SDK 的 REAL_TRAFFIC（考虑实时路况），
 *   不套用后端 Web API 的数字策略值
 */
import { AMAP_JS_API_KEY, AMAP_JS_SECURITY_CODE, AMAP_WEB_SERVICE_KEY } from './config.js'

const AMAP_LOADER_URL = 'https://webapi.amap.com/loader.js'

let amapPromise = null

/** IP 定位结果缓存（5 分钟），避免代理节点切换导致同一次会话内结果不一致 */
let ipLocateCache = null
let ipLocateCacheTime = 0
const IP_LOCATE_CACHE_TTL = 5 * 60 * 1000

/**
 * 加载高德 JS API，返回 AMap 命名空间（重复调用共享同一个 Promise）
 */
export function loadAmap() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('地图与定位仅支持 H5 端'))
  }
  if (window.AMap && window.AMap.Map) return Promise.resolve(window.AMap)
  if (amapPromise) return amapPromise

  if (!AMAP_JS_API_KEY) {
    return Promise.reject(new Error('未配置高德 JS API key，请在 .env.local 中设置 VITE_AMAP_JS_API_KEY'))
  }

  // 安全密钥必须在 loader.js 执行之前挂到 window 上
  window._AMapSecurityConfig = { securityJsCode: AMAP_JS_SECURITY_CODE }

  amapPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = AMAP_LOADER_URL
    script.async = true
    script.onload = () => {
      if (!window.AMapLoader) {
        reject(new Error('高德 loader 加载失败'))
        return
      }
      window.AMapLoader.load({
        key: AMAP_JS_API_KEY,
        version: '2.0',
        plugins: ['AMap.Driving', 'AMap.Geolocation']
      }).then(resolve).catch(reject)
    }
    script.onerror = () => reject(new Error('高德 SDK 脚本加载失败，请检查网络'))
    document.head.appendChild(script)
  }).catch(err => {
    // 失败后允许下次重试
    amapPromise = null
    throw err
  })
  return amapPromise
}

/**
 * 通过高德 Web 服务 v3/ip 接口获取大致位置（城市中心坐标，GCJ-02）
 *
 * 为什么走 IP 定位：当前部署形态为 HTTP + 裸 IP，浏览器在非安全上下文下会硬性拒绝
 * navigator.geolocation；高德 JS SDK 的 AMap.Geolocation 也依赖同一接口，实际拿不到精确定位。
 * restapi.amap.com/v3/ip 由服务端根据请求方 IP 反查归属地，与 secure context 无关，因此
 * 现阶段作为主链路，精度城市级（误差 5～30 km）。
 *
 * 协议约束：本函数返回对象仍携带附加的 city/province/approximate 等字段供 UI 使用，
 * 提交后端前由 useChatSession.send 按协议裁到 4 个必填字段。
 *
 * @param {{signal?: AbortSignal}} [options]
 * @returns {Promise<{
 *   longitude: number, latitude: number,
 *   coordinateSystem: 'GCJ-02', capturedAt: string,
 *   approximate: true, province: string, city: string
 * }>}
 */
export async function locateByAmapIp(options = {}) {
  // 缓存命中：5 分钟内复用上次结果，避免代理切换导致“第一次有、第二次空”
  if (ipLocateCache && Date.now() - ipLocateCacheTime < IP_LOCATE_CACHE_TTL) {
    return { ...ipLocateCache, capturedAt: new Date().toISOString() }
  }
  if (!AMAP_WEB_SERVICE_KEY) {
    throw new Error('未配置高德 Web 服务 key，请在 .env.local 中设置 VITE_AMAP_WEB_SERVICE_KEY')
  }
  // 走 nginx/Vite 代理（强制 IPv4 出口），避免用户侧 IPv6 导致高德 IP 库查不到
  const url = `/cctpa/amap/v3/ip?key=${encodeURIComponent(AMAP_WEB_SERVICE_KEY)}`
  let res
  try {
    res = await fetch(url, { method: 'GET', signal: options.signal })
  } catch (e) {
    if (e && e.name === 'AbortError') throw e
    throw new Error('IP 定位请求失败，请检查网络')
  }
  if (!res.ok) throw new Error(`IP 定位 HTTP ${res.status}`)
  let data
  try {
    data = await res.json()
  } catch (e) {
    throw new Error('IP 定位响应解析失败')
  }
  // 高德 Web 服务成功约定：status==='1'；rectangle 形如
  //   "116.4323759,35.29665094;116.7612576,35.49555636"（左下;右上，官方文档用分号）
  // 为兼容早期资料里的竖线写法，一并接受 ; 与 | 两种分隔符
  // 注意：当 IP 无法解析时，高德仍返回 status="1" 但 rectangle/city/province 为空数组 []
  if (!data || String(data.status) !== '1') {
    throw new Error(data && data.info ? `IP 定位失败：${data.info}` : 'IP 定位失败')
  }
  if (!data.rectangle || (Array.isArray(data.rectangle) && data.rectangle.length === 0) || data.rectangle === '[]') {
    throw new Error('IP 定位无法识别当前网络所在区域')
  }
  const parts = String(data.rectangle).split(/[;|]/).filter(Boolean)
  if (parts.length < 2) {
    throw new Error('IP 定位返回的矩形范围不合法')
  }
  const [x1, y1] = parts[0].split(',').map(Number)
  const [x2, y2] = parts[1].split(',').map(Number)
  if (![x1, y1, x2, y2].every(Number.isFinite)) {
    throw new Error('IP 定位返回的矩形范围不合法')
  }
  const result = {
    longitude: (x1 + x2) / 2,
    latitude: (y1 + y2) / 2,
    coordinateSystem: 'GCJ-02',
    capturedAt: new Date().toISOString(),
    approximate: true,
    province: data.province || '',
    // 部分运营商城市字段为空字符串或 []，兜底用省级名，再兜底为「中国大陆」
    city: (typeof data.city === 'string' && data.city) || data.province || '中国大陆'
  }
  // 写入缓存
  ipLocateCache = result
  ipLocateCacheTime = Date.now()
  return result
}

/**
 * 通过高德定位获取当前位置（GCJ-02）
 *
 * 调用方：LocationRequestCard 点击「使用当前位置」后 await 本函数；
 * 在 HTTP 非安全上下文里浏览器精确定位被硬性拒绝、IP 降级也拿不到结果，
 * 本函数会快速 reject，由卡片捕获后展示沧州兜底按钮（见该组件的 phase 状态机）。
 * 返回对象多出的 approximate 只用于本地提示，
 * 提交时由 useChatSession.send 按协议重组为 4 个必填字段。
 *
 * @param {number} timeout 超时毫秒
 * @returns {Promise<{longitude: number, latitude: number, coordinateSystem: 'GCJ-02', capturedAt: string, approximate: boolean}>}
 *          approximate 为 true 表示是 IP 粗定位（浏览器拒绝精确定位或非 HTTPS 环境时的降级）
 */
export async function locateWithAmap(timeout = 10000) {
  const AMap = await loadAmap()
  return new Promise((resolve, reject) => {
    const geolocation = new AMap.Geolocation({
      enableHighAccuracy: true,
      timeout,
      noIpLocate: 0, // 定位失败时允许 IP 定位降级，返回 approximate 标记给调用方决定
      GeoLocationFirst: true // PC 端也优先浏览器 H5 定位（SDK 默认仅移动端为 true），失败后再用 IP
    })
    geolocation.getCurrentPosition((status, result) => {
      if (status === 'complete' && result.position) {
        resolve({
          longitude: result.position.lng,
          latitude: result.position.lat,
          coordinateSystem: 'GCJ-02',
          // 实际采集时间，带时区（ISO 8601）
          capturedAt: new Date().toISOString(),
          approximate: String(result.location_type || '').toLowerCase() === 'ip'
        })
      } else {
        reject(new Error((result && result.message) || '定位失败'))
      }
    })
  })
}

/** 路线偏好 → JS SDK 驾车策略；未知值回落到考虑实时路况的推荐策略 */
function resolveDrivingPolicy(AMap, preference) {
  const Policy = AMap.DrivingPolicy || {}
  const map = {
    recommended: 'REAL_TRAFFIC',
    least_time: 'LEAST_TIME',
    least_fee: 'LEAST_FEE',
    least_distance: 'LEAST_DISTANCE'
  }
  const name = map[String(preference || 'recommended').toLowerCase()] || 'REAL_TRAFFIC'
  return Policy[name] !== undefined ? Policy[name] : Policy.LEAST_TIME
}

/**
 * 在容器内创建地图与驾车规划器（由调用方负责销毁）
 * 地图渲染统一使用 GCJ-02，坐标顺序为经度、纬度。
 *
 * @param {HTMLElement} container 地图容器（必须已有尺寸）
 * @param {{routing_preference?: string}} options
 * @returns {Promise<{search: Function, destroy: Function}>}
 *   search(origin, dest) → Promise<{distanceMeters, durationSeconds}>
 */
export async function createRoutePlanner(container, options = {}) {
  const AMap = await loadAmap()

  const map = new AMap.Map(container, {
    zoom: 12,
    viewMode: '2D',
    resizeEnable: true,
    // 聊天流内嵌地图：滚轮交给页面滚动，缩放用地图控件，避免滚动卡住
    scrollWheel: false
  })

  const driving = new AMap.Driving({
    map,
    autoFitView: true,
    hideMarkers: false,
    policy: resolveDrivingPolicy(AMap, options.routing_preference)
  })

  return {
    /** 规划并沿道路绘制路线；返回前端本次规划的距离与耗时 */
    search(origin, destination) {
      driving.clear()
      return new Promise((resolve, reject) => {
        driving.search([origin.lng, origin.lat], [destination.lng, destination.lat], (status, result) => {
          if (status === 'complete' && result && result.routes && result.routes.length > 0) {
            const route = result.routes[0]
            resolve({ distanceMeters: route.distance || 0, durationSeconds: route.time || 0 })
          } else {
            reject(new Error((result && result.info) || '路线规划失败'))
          }
        })
      })
    },
    /** 销毁地图与规划器，释放 WebGL 上下文 */
    destroy() {
      try {
        driving.clear()
      } catch (e) {
        // ignore
      }
      try {
        map.destroy()
      } catch (e) {
        // ignore
      }
    }
  }
}
