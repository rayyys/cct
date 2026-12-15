/**
 * 后端地址归一化单测：语义冲突兜底、自定义前缀、混合内容判定
 * 运行：node --test tests/
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  API_PREFIX, resolveApiBase, isAbsoluteApiBase, isMixedContent, describeApiBase,
  createProxyRule, checkSubpathConsistency
} from '../src/utils/apiBase.js'

test('都未配置时回落同源 /api', () => {
  assert.equal(resolveApiBase(), API_PREFIX)
  assert.equal(resolveApiBase({ origin: '', base: '' }), API_PREFIX)
  assert.equal(resolveApiBase({ origin: '   ', base: undefined }), API_PREFIX)
})

test('相对路径原样使用，交给同源网关转发', () => {
  assert.equal(resolveApiBase({ base: '/api' }), '/api')
  assert.equal(resolveApiBase({ base: '/api/' }), '/api')
  assert.equal(resolveApiBase({ base: '/gateway/api' }), '/gateway/api')
})

test('VITE_API_BASE 填了不含 /api 的绝对地址时自动补齐（对接文档陷阱）', () => {
  assert.equal(resolveApiBase({ base: 'https://api.example.com' }), 'https://api.example.com/api')
  assert.equal(resolveApiBase({ base: 'http://203.0.113.10:8000/' }), 'http://203.0.113.10:8000/api')
})

test('VITE_API_BASE 已含 /api 时不重复追加', () => {
  assert.equal(resolveApiBase({ base: 'https://api.example.com/api' }), 'https://api.example.com/api')
  assert.equal(resolveApiBase({ base: 'https://api.example.com/api/' }), 'https://api.example.com/api')
  assert.equal(resolveApiBase({ base: 'https://api.example.com/gateway/api' }), 'https://api.example.com/gateway/api')
})

test('VITE_API_ORIGIN 与文档 {API_BASE} / 密钥信息.txt Base_url 同义，优先于 VITE_API_BASE', () => {
  assert.equal(resolveApiBase({ origin: 'https://api.example.com', base: '/api' }), 'https://api.example.com/api')
  // 密钥文件里的 Base_url 连协议都没有（这里用示例地址，不写真实内网地址）
  assert.equal(resolveApiBase({ origin: '203.0.113.10:8000' }), 'http://203.0.113.10:8000/api')
  // localhost 不能被 URL 误判成协议名
  assert.equal(resolveApiBase({ origin: 'localhost:8000' }), 'http://localhost:8000/api')
})

test('无法解析的填入值原样保留，不静默改写', () => {
  assert.equal(resolveApiBase({ base: 'http://' }), 'http://')
})

test('isAbsoluteApiBase 区分同源与直连', () => {
  assert.equal(isAbsoluteApiBase('/api'), false)
  assert.equal(isAbsoluteApiBase(''), false)
  assert.equal(isAbsoluteApiBase('http://h:1/api'), true)
})

test('isMixedContent 只在 HTTPS 页面 + HTTP 后端时为真', () => {
  assert.equal(isMixedContent('http://h:8000/api', 'https:'), true)
  assert.equal(isMixedContent('https://h:8000/api', 'https:'), false)
  assert.equal(isMixedContent('http://h:8000/api', 'http:'), false)
  assert.equal(isMixedContent('/api', 'https:'), false)
})

test('createProxyRule：默认 /api 不需要 rewrite', () => {
  assert.deepEqual(createProxyRule('/api'), { key: '/api' })
})

test('createProxyRule：子路径部署时剔掉前缀还原成后端的 /api', () => {
  const rule = createProxyRule('/cct/api')
  assert.equal(rule.key, '/cct/api')
  assert.equal(rule.rewrite('/cct/api/sessions'), '/api/sessions')
  assert.equal(rule.rewrite('/cct/api/runs/1/events'), '/api/runs/1/events')
  assert.equal(rule.rewrite('/cct/api'), '/api')
})

test('createProxyRule：直连后端时不生成代理', () => {
  assert.equal(createProxyRule('http://203.0.113.10:8000/api'), null)
})

test('checkSubpathConsistency：API 前缀落在子路径内就放行', () => {
  assert.equal(checkSubpathConsistency('/cct/api', '/cct/'), null)
  assert.equal(checkSubpathConsistency('/cct/', '/cct/'), null)
  // 根路径部署不管
  assert.equal(checkSubpathConsistency('/api', '/'), null)
  assert.equal(checkSubpathConsistency('http://h:8000/api', '/cct/'), null)
})

test('checkSubpathConsistency：子路径部署却还用 /api 时给出修正值', () => {
  // 这种写法会让请求被同 server 里其他项目的 location /api/ 接走
  assert.equal(checkSubpathConsistency('/api', '/cct/'), '/cct/api')
})

test('describeApiBase 指明部署后果：同源要反代，直连要加白名单', () => {
  assert.match(describeApiBase('/api'), /同源/)
  assert.match(describeApiBase('/api'), /反代/)
  assert.match(describeApiBase('http://203.0.113.10:8000/api'), /白名单/)
  assert.match(describeApiBase('http://203.0.113.10:8000/api'), /^http:\/\/203\.0\.113\.10:8000\/api/)
})
