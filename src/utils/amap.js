/**
 * 高德地图 JS API 2.0 封装（仅 H5）
 * ---------------------------------------------------------------------------
 * - 懒加载：首次需要地图时才注入 SDK 脚本，并设置安全密钥
 * - 定位：主链路为 locateByBrowser（浏览器原生 Geolocation，HTTPS 下会弹授权框，
 *   返回 WGS-84 需转 GCJ-02），失败或 HTTP 非安全上下文回落 locateByAmapIp
 *   （高德 Web 服务 v3/ip，城市级精度、无弹窗）；调用分支见 services/userLocation.js。
 *   locateWithAmap（JS SDK 的 AMap.Geolocation，融合定位）保留给 SDK 已加载时的补采。
 * - 采集时间：三个定位函数写出的 capturedAt 都是「本次真正拿到坐标的时刻」，
 *   缓存命中时原样返回，不得重新打时间戳——后端要靠它判断定位是否过期。
 * - 驾车规划：AMap.Driving，`recommended` 策略映射为 JS SDK 的 REAL_TRAFFIC（考虑实时路况），
 *   不套用后端 Web API 的数字策略值
 */
import { AMAP_JS_API_KEY, AMAP_JS_SECURITY_CODE, AMAP_WEB_SERVICE_KEY } from './config.js'
import { AMAP_PREFIX } from './side.js'
import { wgs84ToGcj02 } from './coordTransform.js'

const AMAP_LOADER_URL = 'https://webapi.amap.com/loader.js'

let amapPromise = null

/**
 * IP 定位结果缓存：只用于防住「同一秒内连点/多处调用各发一次请求」，
 * 不代表位置仍然有效——时效判断由 services/userLocation.js 与后端负责，
 * 所以窗口很短，且命中时保留原始 capturedAt。
 */
let ipLocateCache = null
let ipLocateCacheTime = 0
const IP_LOCATE_CACHE_TTL = 60 * 1000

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

/** GeolocationPositionError.code → 中文说明（1 拒绝授权 / 2 不可用 / 3 超时） */
const BROWSER_GEO_MESSAGES = {
  1: '定位权限被拒绝',
  2: '无法获取位置信息',
  3: '定位超时'
}

/**
 * 浏览器原生 Geolocation 采集（HTTPS 安全上下文下由浏览器弹授权框）
 *
 * 为什么用原生而不是 AMap.Geolocation：高德 JS SDK 的定位内部同样是调这个接口，
 * 却要先拉完 loader.js + JS API 2.0（数百 KB）才谈得上弹窗；「进站点就弹框」要的是
 * 最快把授权框推到用户面前，因此走原生，SDK 留给导航卡片按需加载。
 *
 * 协议约束：浏览器返回的是 WGS-84，这里就完成到 GCJ-02 的真实转换（对接文档 3.3：
 * 其他来源的坐标必须转换后再提交，不能只改坐标系标签）。
 *
 * @param {number} [timeout] 超时毫秒
 * @param {{force?: boolean}} [options] force 为 true 时 maximumAge=0，不接受系统缓存
 * @returns {Promise<{
 *   longitude: number, latitude: number, coordinateSystem: 'GCJ-02',
 *   capturedAt: string, approximate: false, accuracy: number|null
 * }>}
 */
export function locateByBrowser(timeout = 8000, options = {}) {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('当前环境不支持浏览器定位'))
      return
    }
    // 非安全上下文（HTTP）下调用不会弹窗，只会异步拿到失败回调；
    // 这里直接 reject，让调用方立刻回落 IP 定位，不白等一个 timeout
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      reject(new Error('非 HTTPS 环境，浏览器定位不可用'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const coords = (position && position.coords) || {}
        const { longitude, latitude } = coords
        if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) {
          reject(new Error('浏览器定位返回的坐标非法'))
          return
        }
        const gcj = wgs84ToGcj02(longitude, latitude)
        // timestamp 是定位时刻而非回调时刻，部分浏览器不下发，缺失时退到当前时间
        const ts = Number.isFinite(position.timestamp) && position.timestamp > 0 ? position.timestamp : Date.now()
        resolve({
          longitude: gcj.lng,
          latitude: gcj.lat,
          coordinateSystem: 'GCJ-02',
          capturedAt: new Date(ts).toISOString(),
          approximate: false,
          accuracy: Number.isFinite(coords.accuracy) ? coords.accuracy : null
        })
      },
      (err) => {
        const code = err && err.code
        const error = new Error(BROWSER_GEO_MESSAGES[code] || '浏览器定位失败')
        error.code = code
        // 1 = PERMISSION_DENIED：调用方要记住这个结果，别再每次进页面空跑一次必败定位
        error.denied = code === 1
        reject(error)
      },
      {
        enableHighAccuracy: true,
        timeout,
        // 补采（后端嫌旧）时必须拿新坐标，不能把系统缓存的旧点当成新采集
        maximumAge: options.force ? 0 : 60 * 1000
      }
    )
  })
}

/**
 * 通过高德 Web 服务 v3/ip 接口获取大致位置（城市中心坐标，GCJ-02）
 *
 * 定位链路中的兜底位：浏览器原生定位被拒绝/超时，或页面处于 HTTP 非安全上下文
 * （浏览器会硬性拒绝 navigator.geolocation）时才会走到这里。restapi.amap.com/v3/ip
 * 由服务端根据请求方 IP 反查归属地，与 secure context 无关，精度城市级（误差 5～30 km）。
 *
 * 协议约束：本函数返回对象仍携带附加的 city/province/approximate 等字段供 UI 使用，
 * 提交后端前由 useChatSession.send 按协议裁到 4 个必填字段。
 *
 * @param {{signal?: AbortSignal, force?: boolean}} [options] force 为 true 时跳过缓存重新采集
 * @returns {Promise<{
 *   longitude: number, latitude: number,
 *   coordinateSystem: 'GCJ-02', capturedAt: string,
 *   approximate: true, province: string, city: string
 * }>}
 */
export async function locateByAmapIp(options = {}) {
  // 缓存命中：原样返回，capturedAt 仍是当初采集的那一刻（后端据此判断定位是否过期）
  if (!options.force && ipLocateCache && Date.now() - ipLocateCacheTime < IP_LOCATE_CACHE_TTL) {
    return ipLocateCache
  }
  if (!AMAP_WEB_SERVICE_KEY) {
    throw new Error('未配置高德 Web 服务 key，请在 .env.local 中设置 VITE_AMAP_WEB_SERVICE_KEY')
  }
  // 走 nginx/Vite 代理（强制 IPv4 出口），避免用户侧 IPv6 导致高德 IP 库查不到
  // 前缀跟随「端」（/cct_b/amap、/cct_c/amap），两端各一份代理，见 utils/side.js
  const url = `${AMAP_PREFIX}/v3/ip?key=${encodeURIComponent(AMAP_WEB_SERVICE_KEY)}`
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
 * 调用方：services/userLocation.js 在浏览器定位失败后的次级补采（仅当 SDK 已在内存）；
 * 需要弹授权框时同样依赖浏览器 Geolocation，非 HTTPS 环境会快速 reject。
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

/** 用户主动点击后的浏览器定位超时（人已经在等结果，别拖太久） */
const BROWSER_LOCATE_TIMEOUT = 8000
/** 进站点自动采集的超时：授权框刚弹出来，用户可能还在读说明，给足反应时间 */
const ENTRY_LOCATE_TIMEOUT = 20000

/**
 * 统一定位入口（由 services/userLocation.js 作为 capture 实现注入）
 *
 * 降级链：原生浏览器定位（会弹框、精度最高）→ 高德 SDK 融合定位（仅当 SDK 已在内存，
 * 不为了定位额外拉几百 KB）→ 高德 IP 定位（无弹窗、城市级）。
 *
 * @param {{force?: boolean, timeout?: number}} [options]
 *   force 跳过各级缓存重新采集（后端下发定位请求时为 true）
 *   浏览器定位始终先试，是否真的弹框由浏览器自己的权限状态决定，前端不再干预
 * @returns {Promise<object>} 成功定位结果；IP 兜底成功时会带 promptDenied 标记供上层识别拒绝
 */
export async function captureLocation(options = {}) {
  const force = !!options.force
  // 进站点（force=false）给 20s：授权框刚弹，用户读完文案再点「允许」往往不止 8s，
  // 卡太短会在用户还在看框的时候就把采集判死，只能退到（可能根本不工作的）IP 兜底；
  // 点卡片补采（force=true）只给 8s：那一下是用户主动在等的。
  const timeout = Number.isFinite(options.timeout)
    ? options.timeout
    : (force ? BROWSER_LOCATE_TIMEOUT : ENTRY_LOCATE_TIMEOUT)
  let browserError = null
  try {
    return await locateByBrowser(timeout, { force })
  } catch (e) {
    browserError = e || new Error('浏览器定位失败')
  }
  // 拒绝授权时 AMap.Geolocation 走的是同一个权限，不必再试；其它失败且 SDK 已加载才补采
  if (!browserError.denied && typeof window !== 'undefined' && window.AMap && window.AMap.Geolocation) {
    try {
      return await locateWithAmap(timeout)
    } catch (e) {
      // 继续走 IP 兜底
    }
  }
  try {
    const loc = await locateByAmapIp({ force })
    // 浏览器定位被拒但 IP 兜底成功：把拒绝事实带给上层（状态提示用）
    // （复制一份再打标，ipLocateCache 是模块级缓存对象，不能就地改）
    if (browserError.denied) return { ...loc, promptDenied: true }
    return loc
  } catch (ipError) {
    if (browserError.denied) ipError.denied = true
    throw ipError
  }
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
