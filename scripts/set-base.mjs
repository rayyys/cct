/**
 * 构建前把 src/manifest.json 的 h5.router.base 切到指定端，构建后 reset 回默认。
 * ---------------------------------------------------------------------------
 * 为什么需要：uni-app H5 的 router base 只从 manifest.json 取（见 vite.config.js 注释），
 * `uni build --mode b` 不会顺带改 base，所以双产物要在构建前后由本脚本外科手术式改写。
 *
 * 为什么用正则而不是 JSON.parse/stringify：manifest.json 允许块注释与行注释（承载重要文档），
 * 整段解析再序列化会把注释全部丢掉。这里只替换 "base": "..." 的值，其余字节原样保留。
 *
 * 用法：
 *   node scripts/set-base.mjs b       -> base = /cct_b/
 *   node scripts/set-base.mjs c       -> base = /cct_c/
 *   node scripts/set-base.mjs reset   -> base = /cct/  （仓库默认 / 备用入口）
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))
const manifestPath = path.join(root, '..', 'src', 'manifest.json')

const BASES = { b: '/cct_b/', c: '/cct_c/', reset: '/cct/' }

const arg = process.argv[2]
if (!arg || !(arg in BASES)) {
  console.error('[set-base] 用法: node scripts/set-base.mjs <b|c|reset>')
  process.exit(1)
}
const base = BASES[arg]

let raw = fs.readFileSync(manifestPath, 'utf8')
// 只替换 "base" 字段的字符串值，保留注释与其他内容
const re = /("base"\s*:\s*")[^"]*(")/
if (!re.test(raw)) {
  console.error('[set-base] manifest.json 里找不到 "base" 字段，放弃修改')
  process.exit(1)
}
raw = raw.replace(re, `$1${base}$2`)
fs.writeFileSync(manifestPath, raw, 'utf8')
console.log(`[set-base] h5.router.base -> ${base} (${arg})`)
