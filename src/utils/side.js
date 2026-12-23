/**
 * 「端」单一真源（B 端 / C 端双入口改造）
 * ---------------------------------------------------------------------------
 * 后端把 agent 拆成 B（商家/business）、C（consumer）两个独立服务，前端一份源码
 * 构建两份产物（/cct_b/、/cct_c/）。所有跟「端」相关的差异（子路径前缀、存储 key
 * 前缀、欢迎语标识）都从这里派生，杜绝散落在各文件的硬编码。
 *
 * 构建期由 VITE_APP_SIDE（'b' | 'c'）决定当前是哪一端，见 .env.b / .env.c。
 *
 * node 单测安全：本模块会被 userLocation.js 引入，而 userLocation.js 要求能被
 * `node --test` 直接导入（见该文件头注释）。node ESM 里 `import.meta.env` 为
 * undefined，故用 `import.meta.env && import.meta.env.VITE_APP_SIDE` 短路取值，
 * 取不到时缺省回退 'b'，不会抛错。Vite 构建期会把该字面量整段替换为真实值。
 */

function detectSide() {
  const raw = import.meta.env && import.meta.env.VITE_APP_SIDE
  if (raw === 'b' || raw === 'c') return raw
  // 仅浏览器/开发期告警：node 单测（import.meta.env 为 undefined）不打扰
  if (import.meta.env) {
    console.warn('[cct] 未设置 VITE_APP_SIDE，缺省按 B 端构建；请用 build:b / build:c 或 dev:b / dev:c')
  }
  return 'b'
}

/** 当前端：'b'（商家）| 'c'（用户） */
export const SIDE = detectSide()

/** 存储 key 前缀，满足 cct_b:xxx / cct_c:xxx 形式 */
export const SIDE_PREFIX = `cct_${SIDE}`

/** 欢迎语用的端标识文案 */
export const SIDE_LABEL = SIDE === 'b' ? '商家版' : '用户版'

/**
 * 生成按端隔离的存储 key。
 * @param {string} name 逻辑键名（如 'session_id'）
 * @returns {string} 形如 'cct_b:session_id'
 */
export function sideKey(name) {
  return `${SIDE_PREFIX}:${name}`
}

/** 部署子路径 base，与 manifest.json h5.router.base 保持一致 */
export const DEPLOY_BASE = `/cct_${SIDE}/`

/** 高德 IP 定位同源代理前缀，两端各一份 */
export const AMAP_PREFIX = `/cct_${SIDE}/amap`
