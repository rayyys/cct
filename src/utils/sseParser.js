/**
 * SSE（text/event-stream）帧解析器
 * ---------------------------------------------------------------------------
 * 按 WHATWG EventSource 规范切帧，纯字符串处理、不依赖运行环境，可在 Node 下单测：
 * - 以空行分隔事件；一行形如 `field: value`，冒号后可带一个可选空格
 * - `id:` 是事件游标；`event:` 是事件名；`data:` 可多行，用 \n 拼接
 * - 以 `:` 开头的行是注释（如 `: heartbeat`），忽略
 * - 兼容 \r\n 换行；跨网络分片时未完成帧留在缓冲区，等后续分片到齐再切
 *
 * 注意：SSE 外层 `id` 是事件游标，与 data JSON 里的内容块 `id` 完全是两回事。
 *
 * @param {(event: {id: number|null, event: string, data: string}) => void} onEvent
 *        每切出一个完整事件回调一次
 */
export function createSseParser(onEvent) {
  /** 尚未切分的原始文本 */
  let buffer = ''
  /** 当前正在组装的帧字段 */
  let id = null
  let event = null
  let dataLines = []
  /** 当前帧是否已有任何有效内容（决定空行是「帧结束」还是「多余空行」） */
  let dirty = false

  function dispatch() {
    if (dirty) {
      if (dataLines.length > 0) {
        const numId = id !== null && /^\d+$/.test(id) ? Number(id) : null
        onEvent({ id: numId, event: event || 'message', data: dataLines.join('\n') })
      }
      // 只有 id 没有 data 的帧按规范不派发，但 id 已记录在事件游标语义里；
      // 本项目后端每个事件都带 data，这里直接丢弃即可
    }
    id = null
    event = null
    dataLines = []
    dirty = false
  }

  function handleLine(line) {
    if (line === '') {
      dispatch()
      return
    }
    if (line.startsWith(':')) return // 注释 / 心跳

    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)

    dirty = true
    if (field === 'id') id = value
    else if (field === 'event') event = value
    else if (field === 'data') dataLines.push(value)
    // 其余字段（retry 等）忽略
  }

  return {
    /** 喂入一段文本（通常是解码后的网络分片） */
    push(chunk) {
      buffer += chunk
      let idx
      // 统一按 \n 切行，行尾的 \r 在 handleLine 前剥掉
      while ((idx = buffer.indexOf('\n')) !== -1) {
        let line = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 1)
        if (line.endsWith('\r')) line = line.slice(0, -1)
        handleLine(line)
      }
    },
    /**
     * 流结束时调用：冲掉残留帧。
     * 规范要求丢弃未以空行结尾的帧，但后端若在最后一个事件后直接关闭连接，
     * 冲掉残留能多保住一个 run.finished；data 若残缺会在 JSON 解析处被安全忽略。
     */
    flush() {
      if (buffer !== '') {
        let line = buffer
        buffer = ''
        if (line.endsWith('\r')) line = line.slice(0, -1)
        handleLine(line)
      }
      dispatch()
    }
  }
}
