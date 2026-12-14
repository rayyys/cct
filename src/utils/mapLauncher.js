/**
 * 外部地图跳转（仅 H5）
 * 高德 URI API 1.1 路线规划页：手机上已安装高德 App 时优先唤起 App（callnative=1），
 * 未安装或唤起失败时回退高德网页版路线规划。
 * 坐标系约定：传入坐标必须已是 GCJ-02（调用方用 normalizeToGcj02 转换后传入）。
 */

/**
 * 在高德地图中打开驾车路线规划
 * @param {{origin: {lng:number, lat:number, name?: string}, destination: {lng:number, lat:number, name?: string}}} points
 * @returns {boolean} 是否已发起跳转
 */
export function openAmapNavigation({ origin, destination }) {
  if (typeof window === 'undefined') return false
  if (!origin || !destination ||
    !Number.isFinite(origin.lng) || !Number.isFinite(origin.lat) ||
    !Number.isFinite(destination.lng) || !Number.isFinite(destination.lat)) {
    return false
  }
  const from = `${origin.lng},${origin.lat},${encodeURIComponent(origin.name || '出发点')}`
  const to = `${destination.lng},${destination.lat},${encodeURIComponent(destination.name || '目的地')}`
  // mode=car 驾车；policy=0 高德默认策略；src 为本应用标识
  const url = `https://uri.amap.com/navigation?from=${from}&to=${to}&mode=car&policy=0&src=cct&callnative=1`
  window.open(url, '_blank')
  return true
}
