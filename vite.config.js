import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'
import { resolveApiBase, describeApiBase } from './src/utils/apiBase.js'

const root = path.dirname(fileURLToPath(import.meta.url))

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  // 读取项目根目录的 .env / .env.local（含非 VITE_ 前缀的代理地址）
  const env = loadEnv(mode, root, '')
  // 把后端地址的归一化结果打到终端：部署时一眼看出填的是同源前缀还是直连地址，
  // 避免把密钥信息.txt 里不含 /api 的 Base_url 原样填进去导致全站 404
  console.log('[cct] API_BASE =', describeApiBase(resolveApiBase({ origin: env.VITE_API_ORIGIN, base: env.VITE_API_BASE })))
  return {
    // 显式钉住 env 文件目录为项目根，避免 uni 插件把 root 改到 src 后读不到 .env.local
    envDir: root,
    plugins: [uni()],
    server: {
      host: '0.0.0.0',
      port: 5173,
      // 开发期把 /api 代理到后端，绕开跨域白名单；SSE 响应走 http-proxy 流式转发，不做缓冲
      proxy: env.VITE_PROXY_TARGET
        ? {
            '/api': {
              target: env.VITE_PROXY_TARGET,
              changeOrigin: true,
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
        : undefined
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
