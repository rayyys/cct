/**
 * 聊天会话状态机（纯函数，不依赖 Vue / uni，可在 Node 下单测）
 * ---------------------------------------------------------------------------
 * 对接文档「1. 协议对象」与「7. 建议的前端状态」的最小实现：
 *
 *   state = {
 *     sessionId,      // 当前会话 ID
 *     activeRunId,    // 当前活动运行 ID（没有活动运行时为 null）
 *     runStatus,      // idle | queued | running | cancelling | succeeded | failed | timed_out | cancelled | interrupted
 *     error,          // run.finished 的 error 对象 {code, message}
 *     lastEventId,    // 当前活动运行的 SSE 游标，每轮独立、从 0 开始
 *     locationAttached, // 本会话是否已提交过定位（控制首轮自动携带）
 *     messages: [
 *       { id, role: 'user', text, location }
 *       { id, role: 'assistant', runId, status, error, blocks: [...], activities: {call_id: {...}} }
 *     ]
 *   }
 *
 * 所有函数直接修改传入的 state（Vue reactive 代理下修改即可触发视图更新）。
 */

/** 运行进入这些状态后即为终态，不再订阅 SSE */
export const FINAL_STATUSES = ['succeeded', 'failed', 'cancelled', 'timed_out', 'interrupted']

export function isFinalStatus(status) {
  return FINAL_STATUSES.includes(status)
}

export function createState() {
  return {
    sessionId: null,
    activeRunId: null,
    runStatus: 'idle',
    error: null,
    lastEventId: 0,
    /** 本会话是否已向后端提交过定位；未提交时首轮消息自动携带缓存位置 */
    locationAttached: false,
    messages: []
  }
}

export function createAssistantMessage(runId) {
  return {
    id: `assistant-${runId}`,
    role: 'assistant',
    runId,
    status: 'queued',
    error: null,
    blocks: [],
    activities: {}
  }
}

/** 按 run.id 找到对应的助手消息 */
export function findAssistantMessage(state, runId) {
  return state.messages.find(m => m.role === 'assistant' && m.runId === runId) || null
}

/**
 * 提交消息成功（HTTP 202）后调用：插入用户气泡与助手占位，并重置本轮游标。
 * 每轮有独立的内容状态和事件游标，不能沿用上一轮游标。
 */
export function startRun(state, run, userText, userLocation) {
  const runId = run.id
  state.messages.push({
    id: `user-${runId}`,
    role: 'user',
    text: userText,
    location: userLocation || null
  })
  state.messages.push(createAssistantMessage(runId))
  state.sessionId = run.session_id || state.sessionId
  state.activeRunId = runId
  state.runStatus = run.status || 'queued'
  state.error = run.error || null
  // 运行已创建且本轮确实带了定位 → 本会话不再重复「首轮自动携带」
  if (userLocation) state.locationAttached = true
  state.lastEventId = 0
  return findAssistantMessage(state, runId)
}

/** 同步运行终态（来自 run.finished 事件或运行详情接口） */
export function applyRunFinal(state, status, error) {
  state.runStatus = status
  state.error = error || null
  const msg = state.activeRunId ? findAssistantMessage(state, state.activeRunId) : null
  if (msg) {
    msg.status = status
    msg.error = state.error
  }
}

/** 查找或创建文本块：同一 id 的增量追加到同一块 */
function appendText(msg, blockId, delta) {
  let block = msg.blocks.find(b => b.id === blockId)
  if (!block) {
    block = { id: blockId, type: 'text', text: '' }
    msg.blocks.push(block)
  }
  if (typeof delta === 'string') block.text += delta
}

/** 完整内容块：相同 id 替换已有块，新 id 按首次出现顺序插入（不再次追加文字） */
function replaceOrInsertBlock(msg, block) {
  if (!block || typeof block.id !== 'string') return
  const idx = msg.blocks.findIndex(b => b.id === block.id)
  if (idx === -1) msg.blocks.push(block)
  else msg.blocks.splice(idx, 1, block)
}

/**
 * 应用一个 SSE 事件到状态上。
 * @param {object} state
 * @param {{id: number|null, type: string, data: object}} event 已解析的事件（data 为 JSON 对象）
 * @returns {boolean} 是否真正应用了该事件（重复游标 / 未知事件返回 false）
 */
export function applyEvent(state, event) {
  if (!event || typeof event.type !== 'string') return false
  // 已经处理过的事件 ID 跳过，避免断线续传后重复追加
  if (typeof event.id === 'number' && event.id <= state.lastEventId) return false

  const data = event.data || {}
  const msg = state.activeRunId ? findAssistantMessage(state, state.activeRunId) : null
  let applied = true

  switch (event.type) {
    case 'run.created':
      state.runStatus = 'queued'
      if (msg) msg.status = 'queued'
      break
    case 'run.accepted':
      state.runStatus = 'running'
      if (msg) msg.status = 'running'
      break
    case 'run.finished':
      applyRunFinal(state, data.status || 'failed', data.error)
      break
    case 'content.delta':
      if (msg && data.type === 'text') appendText(msg, data.id, data.delta)
      break
    case 'content.block':
      if (msg) replaceOrInsertBlock(msg, data)
      break
    case 'tool.started':
    case 'tool.finished':
      // 用 (run.id, call_id) 关联开始与结束；仅作过程提示。
      // tool.started 可能带 description（面向用户的中文短句，例如「正在查询天气」），
      // tool.finished 一般不再下发；这里合并写入，保证结束后仍能取到 description。
      if (msg && data.call_id) {
        msg.activities[data.call_id] = { ...(msg.activities[data.call_id] || {}), ...data, phase: event.type }
      }
      break
    case 'compaction.started':
    case 'compaction.finished':
      if (msg) msg.compaction = { ...data, phase: event.type }
      break
    case 'run.timing':
      // 耗时信息不驱动任何 UI 状态，也不能据此判断运行结束
      applied = false
      break
    default:
      // 未知事件（含内部 pi.* 事件）安全忽略
      applied = false
  }

  // 先应用事件，再保存事件 ID
  if (typeof event.id === 'number') state.lastEventId = event.id
  return applied
}

/**
 * 用历史快照重建消息列表（页面刷新 / 断线恢复）。
 * 历史已合并好完整内容块，这里不会再去从游标 0 重放 SSE。
 *
 * @param {object} state
 * @param {{items: Array}} history GET /history 返回体
 * @returns {Array<{runId: string, lastEventId: number, status: string}>} 仍处于活动状态的运行，需续订 SSE
 */
export function buildFromHistory(state, history) {
  const items = (history && Array.isArray(history.items)) ? history.items : []
  state.messages = []
  state.activeRunId = null
  state.runStatus = 'idle'
  state.error = null
  state.lastEventId = 0
  // 重建过程中按历史实际提交情况置位：只要有一轮带过 location 就不再重复「首轮携带」
  state.locationAttached = false

  const activeRuns = []

  items.forEach(item => {
    const run = item.run || {}
    const runId = run.id
    if (!runId) return

    // 旧数据可能 user_input 为 null：保留已有回复，不生成空白用户气泡
    if (item.user_input && item.user_input.message) {
      state.messages.push({
        id: `user-${runId}`,
        role: 'user',
        text: item.user_input.message,
        location: item.user_input.location || null
      })
      if (item.user_input.location) state.locationAttached = true
    }

    const msg = createAssistantMessage(runId)
    msg.status = run.status || 'succeeded'
    msg.error = run.error || null
    const timeline = Array.isArray(item.timeline) ? item.timeline : []
    timeline.forEach(entry => {
      if (entry.kind === 'content' && entry.block) {
        replaceOrInsertBlock(msg, entry.block)
      } else if (entry.kind === 'activity' && entry.event && entry.data) {
        if (entry.event === 'tool.started' || entry.event === 'tool.finished') {
          if (entry.data.call_id) {
            // 与实时分支保持一致：合并写入，保留 started 带来的 description
            const prev = msg.activities[entry.data.call_id] || {}
            msg.activities[entry.data.call_id] = { ...prev, ...entry.data, phase: entry.event }
          }
        } else if (entry.event === 'compaction.started' || entry.event === 'compaction.finished') {
          msg.compaction = { ...entry.data, phase: entry.event }
        }
      }
    })
    state.messages.push(msg)

    if (!isFinalStatus(run.status)) {
      activeRuns.push({ runId, lastEventId: item.last_event_id || 0, status: run.status })
    }
  })

  // 同一会话同一时间只会有一个活动运行；取最后一个以防万一
  const active = activeRuns[activeRuns.length - 1]
  if (active) {
    state.activeRunId = active.runId
    state.runStatus = active.status
    state.lastEventId = active.lastEventId
  }
  return activeRuns
}

/** 定位请求块 → 用户点击后应发送的下一条普通消息文案 */
export function locationReplyText(purpose) {
  return purpose === 'nearby_center' ? '使用这个位置继续刚刚的查询' : '使用这个位置作为出发点'
}

/**
 * 真实定位失败 → 点击降级按钮提交的消息文案（携带沧州默认坐标）。
 * 文案即 Agent 收到的 message 原文，按 purpose 区分句式，避免「出发点」语义串到周边查询。
 */
export function locationFallbackText(purpose) {
  return purpose === 'nearby_center' ? '使用沧州市的位置坐标继续刚才的周边查询' : '使用沧州市的位置坐标作为出发点'
}

/**
 * 回答内容块里是否出现了「充电站表格」：
 * 逐块扫描 text 块的 Markdown，要求存在 GFM 表格分隔行（如 |---|---|），
 * 且其上一行的表头含「充电站/站点」字样——其他表格（如价格对比）不误触发。
 * 用于导航建议胶囊的展示门槛：工具调用过不代表真给出了可用站点列表（定位/查询失败时仍有工具事件）。
 */
export function hasStationTable(blocks) {
  return (blocks || []).some(b => b && b.type === 'text' && hasStationTableText(b.text || ''))
}

function hasStationTableText(text) {
  const lines = text.split('\n')
  // 分隔行：由 | - : 空格组成且含连续三个以上短横线（允许不带首尾竖线的简写表格）
  const divider = /^\s*\|?[\s:|-]*-{3,}[\s:|-]*\|?\s*$/
  for (let i = 1; i < lines.length; i++) {
    if (divider.test(lines[i]) && /充电站|站点/.test(lines[i - 1])) return true
  }
  return false
}

/**
 * 运行状态 → 界面提示文案
 */
export function runStatusLabel(status) {
  switch (status) {
    case 'queued':
      return '排队中…'
    case 'running':
      return '正在处理…'
    case 'cancelling':
      return '正在取消…'
    case 'failed':
      return '本轮处理失败'
    case 'timed_out':
      return '本轮处理超时'
    case 'cancelled':
      return '已取消'
    case 'interrupted':
      return '服务重启或异常中断，可重试'
    default:
      return ''
  }
}
