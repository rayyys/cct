/**
 * 端到端协议冒烟（可选，需后端可达）
 * 用法：node scripts/smoke.mjs <API_BASE> <token> [消息]
 * 复用前端同一套 SSE 解析器与状态机，验证真实后端的事件形态与文档一致。
 */
import { createSseParser } from '../src/utils/sseParser.js'
import { createState, isFinalStatus, startRun, applyEvent, buildFromHistory } from '../src/services/chatStore.js'

const [apiBase = 'http://36.133.127.208:8000/api', token = '', message = '请搜索北京大学'] = process.argv.slice(2)
const headers = { Authorization: `Bearer ${token}` }

async function json(path, options = {}) {
  const res = await fetch(apiBase + path, {
    ...options,
    headers: { ...headers, ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
    body: options.body ? JSON.stringify(options.body) : undefined
  })
  if (!res.ok) throw new Error(`${options.method || 'GET'} ${path} -> HTTP ${res.status}: ${await res.text()}`)
  return res.json()
}

const session = await json('/sessions', { method: 'POST', body: {} })
console.log('session:', session.id)

const run = await json(`/sessions/${session.id}/messages`, { method: 'POST', body: { message } })
console.log('run:', run.id, run.status)

const state = createState()
startRun(state, run, message)

const res = await fetch(`${apiBase}/runs/${run.id}/events`, {
  headers: { ...headers, Accept: 'text/event-stream', 'Last-Event-ID': '0' }
})
console.log('events HTTP', res.status, res.headers.get('content-type'))

const decoder = new TextDecoder('utf-8')
const reader = res.body.getReader()
const parser = createSseParser(evt => {
  let data
  try {
    data = JSON.parse(evt.data)
  } catch (e) {
    return
  }
  const applied = applyEvent(state, { id: evt.id, type: evt.event, data })
  console.log(`#${evt.id} ${evt.event}${applied ? '' : ' (ignored)'}: ${evt.data.slice(0, 120)}`)
  if (evt.event === 'run.finished') reader.cancel().catch(() => {})
})
for (;;) {
  const { done, value } = await reader.read()
  if (done) break
  parser.push(decoder.decode(value, { stream: true }))
}
parser.push(decoder.decode())
parser.flush()

console.log('run status:', state.runStatus, 'lastEventId:', state.lastEventId)
console.log('blocks:', JSON.stringify(state.messages[1].blocks, null, 0)?.slice(0, 600))

const history = await json(`/sessions/${session.id}/history?limit=20`)
const restored = createState()
const active = buildFromHistory(restored, history)
console.log('history items:', history.items.length, 'has_more:', history.has_more, 'restored messages:', restored.messages.length, 'active:', active.length)
console.log('history blocks match live blocks:', JSON.stringify(restored.messages[1]?.blocks) === JSON.stringify(state.messages[1].blocks))

if (!isFinalStatus(state.runStatus)) {
  console.log('WARN: stream ended without run.finished')
  process.exit(2)
}
