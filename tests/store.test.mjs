/**
 * 聊天状态机单测：事件应用、去重、终态、历史重建
 * 运行：node --test tests/
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createState, isFinalStatus, startRun, applyEvent, buildFromHistory, applyRunFinal, findAssistantMessage,
  locationReplyText, locationFallbackText, hasStationTable
} from '../src/services/chatStore.js'
import { normalizeToGcj02 } from '../src/utils/coordTransform.js'

const RUN = { id: 'run-1', session_id: 'sess-1', kind: 'message', status: 'queued', error: null }

test('startRun：插入用户气泡与助手占位，游标重置为 0', () => {
  const state = createState()
  state.lastEventId = 99
  startRun(state, RUN, '你好', null)
  assert.equal(state.messages.length, 2)
  assert.equal(state.messages[0].role, 'user')
  assert.equal(state.messages[0].text, '你好')
  assert.equal(state.activeRunId, 'run-1')
  assert.equal(state.runStatus, 'queued')
  assert.equal(state.lastEventId, 0)
})

test('content.delta 追加到同一块，content.block 替换而不是重复追加', () => {
  const state = createState()
  startRun(state, RUN, '你好')
  applyEvent(state, { id: 1, type: 'content.delta', data: { id: 'text-1', type: 'text', delta: '正在' } })
  applyEvent(state, { id: 2, type: 'content.delta', data: { id: 'text-1', type: 'text', delta: '查询' } })
  const msg = findAssistantMessage(state, 'run-1')
  assert.equal(msg.blocks.length, 1)
  assert.equal(msg.blocks[0].text, '正在查询')

  applyEvent(state, { id: 3, type: 'content.block', data: { id: 'text-1', type: 'text', text: '正在查询路线。' } })
  assert.equal(msg.blocks.length, 1)
  assert.equal(msg.blocks[0].text, '正在查询路线。')

  // 新 ID 按首次出现顺序插入
  applyEvent(state, { id: 4, type: 'content.block', data: { id: 'map-1', type: 'map_navigation', mode: 'driving' } })
  assert.equal(msg.blocks.length, 2)
  assert.equal(msg.blocks[1].id, 'map-1')
})

test('已处理过的事件 ID 跳过（断线续传不重复追加）；先应用再保存游标', () => {
  const state = createState()
  startRun(state, RUN, '你好')
  applyEvent(state, { id: 10, type: 'content.delta', data: { id: 'text-1', type: 'text', delta: 'A' } })
  assert.equal(state.lastEventId, 10)
  const applied = applyEvent(state, { id: 10, type: 'content.delta', data: { id: 'text-1', type: 'text', delta: 'A' } })
  assert.equal(applied, false)
  assert.equal(findAssistantMessage(state, 'run-1').blocks[0].text, 'A')
  // 事件 ID 允许不连续
  applyEvent(state, { id: 15, type: 'run.accepted', data: {} })
  assert.equal(state.runStatus, 'running')
  assert.equal(state.lastEventId, 15)
})

test('工具事件按 call_id 关联；run.timing 与未知事件忽略；run.finished 进入终态并保留内容', () => {
  const state = createState()
  startRun(state, RUN, '你好')
  applyEvent(state, { id: 1, type: 'tool.started', data: { call_id: 'call-1', tool_name: 'maps_search_places' } })
  const msg = findAssistantMessage(state, 'run-1')
  assert.equal(msg.activities['call-1'].phase, 'tool.started')
  applyEvent(state, { id: 2, type: 'tool.finished', data: { call_id: 'call-1', tool_name: 'maps_search_places', status: 'succeeded', error: null } })
  assert.equal(msg.activities['call-1'].phase, 'tool.finished')
  assert.equal(msg.activities['call-1'].status, 'succeeded')

  assert.equal(applyEvent(state, { id: 3, type: 'run.timing', data: { stage: 'tool', duration_ms: 1 } }), false)
  assert.equal(applyEvent(state, { id: 4, type: 'pi.internal', data: {} }), false)
  assert.equal(state.runStatus, 'queued', '过程事件不能推断运行结束')

  applyEvent(state, { id: 5, type: 'content.delta', data: { id: 'text-1', type: 'text', delta: '部分内容' } })
  applyEvent(state, { id: 6, type: 'run.finished', data: { status: 'failed', error: { code: 'agent_error', message: '模型异常' } } })
  assert.equal(state.runStatus, 'failed')
  assert.deepEqual(state.error, { code: 'agent_error', message: '模型异常' })
  assert.equal(msg.status, 'failed')
  assert.equal(msg.blocks[0].text, '部分内容', '失败时保留已有内容')
  assert.ok(isFinalStatus(state.runStatus))
})

test('tool.started 的 description 在 tool.finished 到达后仍保留（合并写入 activities）', () => {
  const state = createState()
  startRun(state, RUN, '天气怎么样')
  applyEvent(state, {
    id: 1,
    type: 'tool.started',
    data: { call_id: 'call-w', tool_name: 'weather_query', description: '正在查询天气' }
  })
  const msg = findAssistantMessage(state, 'run-1')
  assert.equal(msg.activities['call-w'].description, '正在查询天气')
  assert.equal(msg.activities['call-w'].phase, 'tool.started')

  // tool.finished 通常不再下发 description，合并后仍能读到
  applyEvent(state, {
    id: 2,
    type: 'tool.finished',
    data: { call_id: 'call-w', tool_name: 'weather_query', status: 'succeeded', error: null }
  })
  assert.equal(msg.activities['call-w'].phase, 'tool.finished')
  assert.equal(msg.activities['call-w'].status, 'succeeded')
  assert.equal(msg.activities['call-w'].description, '正在查询天气', 'finished 应保留 started 的 description')

  // 若 finished 也带 description，以 finished 为准
  applyEvent(state, {
    id: 3,
    type: 'tool.started',
    data: { call_id: 'call-m', tool_name: 'maps_search_places', description: '正在搜索地点' }
  })
  applyEvent(state, {
    id: 4,
    type: 'tool.finished',
    data: { call_id: 'call-m', tool_name: 'maps_search_places', status: 'failed', description: '搜索地点失败', error: { code: 'tool_timeout', message: 'timeout' } }
  })
  assert.equal(msg.activities['call-m'].description, '搜索地点失败')
  assert.equal(msg.activities['call-m'].status, 'failed')
})

test('buildFromHistory：重建用户输入、完整块与活动，并返回活动运行及其游标', () => {
  const state = createState()
  const active = buildFromHistory(state, {
    session_id: 'sess-1',
    items: [
      {
        run: { id: 'run-old', session_id: 'sess-1', kind: 'message', status: 'succeeded', error: null },
        user_input: { message: '请搜索北京大学', location: null },
        timeline: [
          { kind: 'content', event_id: 101, block: { id: 'text-1', type: 'text', text: '我来查找这个地点。' } },
          { kind: 'activity', event_id: 103, event: 'tool.started', data: { call_id: 'call-1', tool_name: 'maps_search_places' } }
        ],
        last_event_id: 115
      },
      {
        run: { id: 'run-live', session_id: 'sess-1', kind: 'message', status: 'running', error: null },
        user_input: null,
        timeline: [{ kind: 'content', event_id: 201, block: { id: 'text-2', type: 'text', text: '正在规划' } }],
        last_event_id: 205
      }
    ],
    has_more: false
  })
  assert.equal(state.messages.length, 3, 'user_input 为 null 的轮次不生成空白用户气泡')
  assert.equal(state.messages[0].text, '请搜索北京大学')
  assert.equal(state.messages[1].blocks[0].text, '我来查找这个地点。')
  assert.equal(state.messages[1].activities['call-1'].phase, 'tool.started')
  assert.equal(state.messages[2].status, 'running')
  assert.deepEqual(active, [{ runId: 'run-live', lastEventId: 205, status: 'running' }])
  assert.equal(state.activeRunId, 'run-live')
  assert.equal(state.lastEventId, 205, '从快照游标续传，而不是从 0 重放')
})

test('buildFromHistory：历史里带过 location 就置位 locationAttached，避免刷新后重复首轮携带', () => {
  const state = createState()
  assert.equal(state.locationAttached, false, '新建会话默认未提交过定位')

  buildFromHistory(state, {
    items: [{
      run: { id: 'run-1', status: 'succeeded' },
      user_input: {
        message: '附近的充电站',
        location: { longitude: 116.858, latitude: 38.303, coordinateSystem: 'GCJ-02', capturedAt: '2026-12-21T10:00:00+08:00' }
      },
      timeline: []
    }]
  })
  assert.equal(state.locationAttached, true)

  // 重建会重置：下一份历史一轮都没带定位时回到 false
  buildFromHistory(state, {
    items: [{ run: { id: 'run-2', status: 'succeeded' }, user_input: { message: '你好', location: null }, timeline: [] }]
  })
  assert.equal(state.locationAttached, false)
})

test('applyRunFinal 同步运行与消息的终态', () => {
  const state = createState()
  startRun(state, RUN, '你好')
  applyRunFinal(state, 'cancelled', null)
  assert.equal(state.runStatus, 'cancelled')
  assert.equal(findAssistantMessage(state, 'run-1').status, 'cancelled')
})

test('定位提交文案：真实定位与沧州降级均按 purpose 区分句式', () => {
  assert.equal(locationReplyText('route_origin'), '使用这个位置作为出发点')
  assert.equal(locationReplyText('nearby_center'), '使用这个位置继续刚刚的查询')
  assert.equal(locationFallbackText('route_origin'), '使用沧州市的位置坐标作为出发点')
  assert.equal(locationFallbackText('nearby_center'), '使用沧州市的位置坐标继续刚才的周边查询')
  // purpose 缺失/未知时回落到路线起点句式
  assert.equal(locationFallbackText(undefined), '使用沧州市的位置坐标作为出发点')
})

test('hasStationTable：仅当 text 块里存在表头含充电站/站点的 GFM 表格才为真', () => {
  const okTable = [{ type: 'text', text: '找到 5 个充电站：\n\n| 序号 | 充电站 | 地址 |\n| --- | --- | --- |\n| 1 | 市财政局停车场充电站 | 解放西路 |' }]
  assert.equal(hasStationTable(okTable), true)

  // 定位/查询失败轮：只有工具事件与致歉文案，没有表格 → 不触发胶囊
  assert.equal(hasStationTable([{ type: 'text', text: '未能获取到您的有效位置，无法搜索周边充电站。' }]), false)

  // 有表格但表头与站点无关（如纯价格对比表）→ 不误触发
  assert.equal(hasStationTable([{ type: 'text', text: '| 电价 | 服务费 |\n|---|---|\n| 0.8 | 0.4 |' }]), false)

  // 非 text 块不参与扫描；空入参安全
  assert.equal(hasStationTable([{ type: 'map_navigation', text: '| 充电站 |\n|---|' }]), false)
  assert.equal(hasStationTable([]), false)
  assert.equal(hasStationTable(undefined), false)
})

test('normalizeToGcj02：GCJ-02 直用，WGS-84 真实转换，非法输入报错', () => {
  const gcj = normalizeToGcj02({ longitude: 116.397, latitude: 39.909, coordinateSystem: 'GCJ-02' })
  assert.deepEqual(gcj, { lng: 116.397, lat: 39.909 })

  const wgs = normalizeToGcj02({ longitude: 116.397, latitude: 39.909, coordinateSystem: 'WGS-84' })
  assert.notEqual(wgs.lng, 116.397, 'WGS-84 必须真实偏移，不能只改标签')
  assert.ok(Math.abs(wgs.lng - 116.397) < 0.01 && Math.abs(wgs.lat - 39.909) < 0.01)

  assert.throws(() => normalizeToGcj02({ longitude: 200, latitude: 39, coordinateSystem: 'GCJ-02' }), /范围/)
  assert.throws(() => normalizeToGcj02({ longitude: 116, latitude: 39, coordinateSystem: 'BD-09' }), /不支持/)
  assert.throws(() => normalizeToGcj02(null), /缺少坐标/)
})
