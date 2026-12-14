/**
 * 坐标系转换工具:WGS-84 / GCJ-02 互转（本项目统一使用高德 GCJ-02）
 * - GCJ-02:高德、腾讯地图使用
 * - WGS-84:GPS 原始坐标
 */

const PI = Math.PI
const A = 6378245.0 // 长半轴
const EE = 0.00669342162296594323 // 扁率

function transformLat(x, y) {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320.0 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0
  return ret
}

function transformLng(x, y) {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0
  return ret
}

/** 判断坐标是否在中国境外(境外不做 GCJ-02 偏移) */
function outOfChina(lng, lat) {
  return lng < 72.004 || lng > 137.8347 || lat < 0.8293 || lat > 55.8271
}

/** WGS-84 → GCJ-02 */
export function wgs84ToGcj02(lng, lat) {
  if (outOfChina(lng, lat)) return { lng, lat }
  let dLat = transformLat(lng - 105.0, lat - 35.0)
  let dLng = transformLng(lng - 105.0, lat - 35.0)
  const radLat = (lat / 180.0) * PI
  let magic = Math.sin(radLat)
  magic = 1 - EE * magic * magic
  const sqrtMagic = Math.sqrt(magic)
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI)
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI)
  return { lng: lng + dLng, lat: lat + dLat }
}

const COORD_SYSTEMS = ['GCJ-02', 'WGS-84']

/**
 * 把内容块里的 position 对象归一成高德 GCJ-02 坐标。
 * 为兼容历史消息或其他输入来源，渲染前须检查 coordinateSystem；
 * 若为 WGS-84 则先真实转换，不能只改标签。未知坐标系或非法数值视为失败。
 *
 * @param {{longitude: number, latitude: number, coordinateSystem: string}} position
 * @returns {{lng: number, lat: number}} GCJ-02 坐标
 * @throws {Error} 坐标系不支持或数值非法
 */
export function normalizeToGcj02(position) {
  if (!position || typeof position !== 'object') throw new Error('缺少坐标')
  const { longitude, latitude } = position
  if (typeof longitude !== 'number' || typeof latitude !== 'number' ||
    !Number.isFinite(longitude) || !Number.isFinite(latitude)) {
    throw new Error('坐标数值非法')
  }
  if (longitude < -180 || longitude > 180 || latitude < -90 || latitude > 90) {
    throw new Error('坐标超出范围')
  }
  const system = String(position.coordinateSystem || '').toUpperCase()
  if (!COORD_SYSTEMS.includes(system)) throw new Error(`不支持的坐标系: ${position.coordinateSystem}`)
  if (system === 'GCJ-02') return { lng: longitude, lat: latitude }
  const gcj = wgs84ToGcj02(longitude, latitude)
  return { lng: gcj.lng, lat: gcj.lat }
}
