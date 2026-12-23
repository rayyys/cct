import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'
import {
  resolveApiBase, describeApiBase, createProxyRule, checkSubpathConsistency
} from './src/utils/apiBase.js'

const root = path.dirname(fileURLToPath(import.meta.url))

// 读 manifest.json 里的 h5.router.base（子路径部署的唯一真源）。
// 必须改 manifest 而不是只改 vite base：uni-app 的 createWebHashHistory(routerBase)
// 只从 manifest 取 router.base，两处不一致会让生成的链接跳离子路径。
// manifest 允许块注释与行注释，解析前先剔掉。
function readManifestBase() {
  try {
    const raw = fs
      .readFileSync(path.join(root, 'src', 'manifest.json'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
    const json = JSON.parse(raw)
    return (json.h5 && json.h5.router && json.h5.router.base) || '/'
  } catch (e) {
    // 解析失败不影响构建，只失去一致性告警；uni 自己会报 manifest 语法错误
    return '/'
  }
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // 读取项目根目录的 .env / .env.local（含非 VITE_ 前缀的代理地址）
  const env = loadEnv(mode, root, '')
  const apiBase = resolveApiBase({ origin: env.VITE_API_ORIGIN, base: env.VITE_API_BASE })
  const manifestBase = readManifestBase()
  const proxyRule = createProxyRule(apiBase)
  // 高德 IP 代理前缀跟随「端」（与 src/utils/side.js 的 AMAP_PREFIX 保持一致）
  const side = env.VITE_APP_SIDE === 'c' ? 'c' : 'b'
  const amapPrefix = `/cct_${side}/amap`

  // 部署时一眼看出填成了哪种形式，避免把密钥文件里不含 /api 的 Base_url 原样填进去
  console.log(`[cct] 部署路径 = ${manifestBase}｜API_BASE =`, describeApiBase(apiBase))

  // 子路径部署下 API 前缀必须跟着进子路径，否则 /api 会被同 server 里其他项目的 location 接管
  const suggestion = checkSubpathConsistency(apiBase, manifestBase)
  if (suggestion) {
    console.warn(
      `[cct] 配置不一致：h5.router.base = ${manifestBase} 但 VITE_API_BASE = ${apiBase}，` +
        `同源部署时请求会被 nginx 里其他项目接走。请改为 VITE_API_BASE=${suggestion}`
    )
  }

  return {
    // 显式钉住 env 文件目录为项目根，避免 uni 插件把 root 改到 src 后读不到 .env.local
    envDir: root,
    plugins: [uni()],
    server: {
      host: '0.0.0.0',
      port: 5173,
      // 开发期把 API_BASE 前缀代理到后端，绕开跨域白名单；代理 key 跟随 API_BASE，
      // 子路径部署（如 /cct/api）时由 rewrite 还原成后端的 /api，保证 dev 与 nginx 行为一致
      proxy: {
        ...(env.VITE_PROXY_TARGET && proxyRule
          ? {
              [proxyRule.key]: {
                target: env.VITE_PROXY_TARGET,
                changeOrigin: true,
                ...(proxyRule.rewrite ? { rewrite: proxyRule.rewrite } : null),
                // SSE 长连接：不压缩、不缓存，保持流式透传
                configure: proxy => {
                  proxy.on('proxyRes', proxyRes => {
                    if (String(proxyRes.headers['content-type'] || '').includes('text/event-stream')) {
                      proxyRes.headers['cache-control'] = 'no-cache, no-transform'
                      proxyRes.headers['x-accel-buffering'] = 'no'
                    }
                  })
                }
              }
            }
          : {}),
        // 高德 Web 服务代理（与 nginx 的 /cct_x/amap/ 对应，开发期同样走代理避免 IPv6）
        [`${amapPrefix}/`]: {
          target: 'https://restapi.amap.com',
          changeOrigin: true,
          secure: false,
          // 剔掉端子路径前缀（/cct_b/amap）还原成 /v3/ip，与原 /cct/amap 行为一致
          rewrite: path => path.slice(amapPrefix.length)
        }
      }
    },
    css: {
      preprocessorOptions: {
        scss: {
          // uni-app 编译链仍以旧版 JS API 调用 Dart Sass，压掉其弃用告警
          silenceDeprecations: ['legacy-js-api']
        }
      }
    }
  }
})
