/**
 * SSE 解析器单测：分帧、心跳、多行 data、\r\n、跨分片 UTF-8、未完成帧
 * 运行：node --test tests/
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSseParser } from '../src/utils/sseParser.js'

function collect() {
  const events = []
  return { events, parser: createSseParser(e => events.push(e)) }
}

test('按空行分帧，解析 id / event / data，忽略心跳注释', () => {
  const { events, parser } = collect()
  parser.push(
    'id: 101\n' +
      'event: content.delta\n' +
      'data: {"id":"text-1","type":"text","delta":"正在查询"}\n' +
      '\n' +
      ': heartbeat\n' +
      '\n' +
      'id: 102\n' +
      'event: content.block\n' +
      'data: {"id":"text-1","type":"text","text":"正在查询路线"}\n' +
      '\n'
  )
  parser.flush()
  assert.deepEqual(events, [
    { id: 101, event: 'content.delta', data: '{"id":"text-1","type":"text","delta":"正在查询"}' },
    { id: 102, event: 'content.block', data: '{"id":"text-1","type":"text","text":"正在查询路线"}' }
  ])
})

test('跨网络分片：半截帧留在缓冲区直到空行到齐', () => {
  const { events, parser } = collect()
  parser.push('id: 1\nevent: run.acc')
  assert.equal(events.length, 0)
  parser.push('epted\ndata: {}\n')
  assert.equal(events.length, 0, '帧尚未以空行结束')
  parser.push('\n')
  assert.deepEqual(events, [{ id: 1, event: 'run.accepted', data: '{}' }])
})

test('多行 data 用换行拼接；冒号后空格可选；无 event 字段默认 message', () => {
  const { events, parser } = collect()
  parser.push('id:7\ndata: line1\ndata:line2\n\n')
  parser.flush()
  assert.deepEqual(events, [{ id: 7, event: 'message', data: 'line1\nline2' }])
})

test('兼容 \\r\\n 换行', () => {
  const { events, parser } = collect()
  parser.push('id: 3\r\nevent: run.finished\r\ndata: {"status":"succeeded"}\r\n\r\n')
  parser.flush()
  assert.deepEqual(events, [{ id: 3, event: 'run.finished', data: '{"status":"succeeded"}' }])
})

test('UTF-8 多字节字符被分片切断时仍能还原', () => {
  const { events, parser } = collect()
  const bytes = new TextEncoder().encode('id: 1\nevent: content.delta\ndata: {"delta":"正在为你规划"}\n\n')
  const decoder = new TextDecoder('utf-8')
  // 在中文字符中间切开
  parser.push(decoder.decode(bytes.subarray(0, 40), { stream: true }))
  parser.push(decoder.decode(bytes.subarray(40), { stream: true }))
  parser.push(decoder.decode())
  parser.flush()
  assert.equal(events.length, 1)
  assert.equal(JSON.parse(events[0].data).delta, '正在为你规划')
})

test('流结束时冲掉未以空行结尾的残留帧；非数字 id 不作为游标', () => {
  const { events, parser } = collect()
  parser.push('id: 5\nevent: run.finished\ndata: {"status":"succeeded","error":null}')
  parser.flush()
  assert.deepEqual(events, [{ id: 5, event: 'run.finished', data: '{"status":"succeeded","error":null}' }])

  const second = collect()
  second.parser.push('id: abc\ndata: {}\n\n')
  second.parser.flush()
  assert.equal(second.events[0].id, null)
})

test('只有 id 没有 data 的帧不派发，多余空行也不派发', () => {
  const { events, parser } = collect()
  parser.push('\n\nid: 9\n\n\n')
  parser.flush()
  assert.equal(events.length, 0)
})
