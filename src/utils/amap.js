/**
 * 高德地图 JS API 2.0 封装（仅 H5）
 * ---------------------------------------------------------------------------
 * - 懒加载：首次需要地图时才注入 SDK 脚本，并设置安全密钥
 * - 定位：AMap.Geolocation 插件，返回 GCJ-02 坐标（高德定位结果本身就是 GCJ-02，无需转换）；
 *   locateWithAmap 当前无调用方，见其注释
 * - 驾车规划：AMap.Driving，`recommended` 策略映射为 JS SDK 的 REAL_TRAFFIC（考虑实时路况），
 *   不套用后端 Web API 的数字策略值
 */
import { AMAP_JS_API_KEY, AMAP_JS_SECURITY_CODE } from './config.js'

const AMAP_LOADER_URL = 'https://webapi.amap.com/loader.js'

let amapPromise = null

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
 * 通过高德定位获取当前位置（GCJ-02）
 *
 * 暂无调用方：页面部署在 HTTP 非安全上下文，浏览器拒绝精确定位、高德 IP 降级也拿不到结果，
 * 定位卡片现阶段直接提交写死的默认坐标（见 components/chat/LocationRequestCard.vue）。
 * 上 HTTPS 后把卡片的点击处理换回这里即可，返回对象多出的 approximate 只用于本地提示，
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
      noIpLocate: 0 // 定位失败时允许 IP 定位降级，返回 approximate 标记给调用方决定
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
