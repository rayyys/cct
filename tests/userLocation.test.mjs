/**
 * 用户位置状态机单测：复用窗口、强制补采、发送前有界补采、capturedAt 真实性
 * 运行：node --test tests/
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createUserLocationStore, defaultStorage, defaultConsentStorage,
  LOCATION_STORAGE_KEY, CONSENT_STORAGE_KEY,
  REUSE_WINDOW_PRECISE, REUSE_WINDOW_IP
} from '../src/services/userLocation.js'

const T0 = Date.parse('2026-12-21T10:00:00+08:00')

/** 内存存储替身：接口与 defaultStorage 一致 */
function memStorage(initial = null) {
  let record = initial
  return { read: () => record, write: (v) => { record = v } }
}

/**
 * 已弹过引导层且用户点了「使用我的位置」的会话意愿记录。
 * 意愿与位置分开存（defaultConsentStorage / defaultStorage）；不预置这份意愿的话，
 * bootstrap 会走「等用户表态」分支而不采集，测不到采集本身。
 */
function consented(extra = {}) {
  return memStorage({ prompted: 1, declined: 0, ...extra })
}

/** 造一份定位结果，capturedAt 相对 T0 偏移 offset 毫秒 */
function loc(offsetMs, extra = {}) {
  return {
    longitude: 116.858,
    latitude: 38.303,
    coordinateSystem: 'GCJ-02',
    capturedAt: new Date(T0 + offsetMs).toISOString(),
    approximate: false,
    ...extra
  }
}

test('存储里的位置仍在复用窗口内：bootstrap 不再采集，也不刷新 capturedAt', async () => {
  let calls = 0
  const cached = loc(-60 * 1000)
  const store = createUserLocationStore({
    capture: async () => { calls += 1; return loc(0) },
    storage: memStorage({ location: cached, denied: 0, deniedAt: 0 }),
    now: () => T0
  })
  const got = await store.bootstrap()
  assert.equal(calls, 0, '未过期不应重新采集（不弹框）')
  assert.equal(store.state.status, 'ready')
  assert.equal(got.capturedAt, cached.capturedAt, '复用缓存必须保留真实采集时刻')
})

test('引导层同意后：bootstrap 以 force=false 采集，refresh 以 force=true 且返回新的采集时刻', async () => {
  const seen = []
  let n = 0
  const store = createUserLocationStore({
    capture: async (opts) => {
      seen.push(opts)
      n += 1
      return loc(n * 60000)
    },
    storage: memStorage(null), consentStorage: consented(),
    now: () => T0
  })
  await store.bootstrap()
  assert.deepEqual(seen[0], { force: false })

  const first = await store.refresh()
  const second = await store.refresh()
  assert.deepEqual(seen[1], { force: true })
  assert.deepEqual(seen[2], { force: true })
  assert.notEqual(first.capturedAt, second.capturedAt, '每次补采都要拿到新的采集时刻')
  assert.equal(store.state.location.capturedAt, second.capturedAt)
})

test('capturedAt 超过复用窗口后 getCached 返回 null，窗口内原样返回', async () => {
  const store = createUserLocationStore({
    capture: async () => loc(0),
    storage: memStorage(null), consentStorage: consented(),
    now: () => T0
  })
  await store.bootstrap()
  assert.deepEqual(store.getCached(), loc(0))
  // 精确采集窗口 5 分钟：刚过界即视为不可用
  const later = createUserLocationStore({
    capture: async () => loc(0),
    storage: memStorage(null), consentStorage: consented(),
    now: () => T0 + REUSE_WINDOW_PRECISE + 1
  })
  await later.bootstrap()
  assert.equal(later.getCached(), null)
  // IP 采集窗口更宽（同一网络下结果本就固定）
  const ip = createUserLocationStore({
    capture: async () => loc(0, { approximate: true, city: '沧州市' }),
    storage: memStorage(null), consentStorage: consented(),
    now: () => T0 + REUSE_WINDOW_PRECISE + 1
  })
  await ip.bootstrap()
  assert.ok(ip.getCached(), 'IP 结果在 10 分钟窗口内仍可用')
})

test('拒绝授权且兜底也失败：状态记为 denied，下次进站点仍尝试采集（弹不弹由浏览器定）', async () => {
  const seen = []
  const storage = memStorage(null)
  const store = createUserLocationStore({
    capture: async (opts) => {
      seen.push(opts)
      const err = new Error('定位权限被拒绝')
      err.denied = true
      throw err
    },
    storage,
    consentStorage: consented(),
    now: () => T0
  })
  await store.bootstrap()
  assert.equal(store.state.status, 'denied')
  assert.equal(store.state.location, null)

  seen.length = 0
  await store.bootstrap()
  assert.deepEqual(seen, [{ force: false }], '不因「拒绝过」就跳过浏览器定位，否则误点一次屏蔽就再也弹不回来')
})

test('浏览器被拒但 IP 兜底成功：结果可用，过期重采时依旧先试浏览器定位', async () => {
  let clock = T0
  const seen = []
  const store = createUserLocationStore({
    capture: async (opts) => {
      seen.push(opts)
      return loc(clock - T0, { approximate: true, city: '沧州市', promptDenied: true })
    },
    storage: memStorage(null), consentStorage: consented(),
    now: () => clock
  })
  const got = await store.bootstrap()
  assert.equal(store.state.status, 'ready')
  assert.equal(got.city, '沧州市')

  seen.length = 0
  clock = T0 + REUSE_WINDOW_IP + 1
  await store.bootstrap()
  assert.deepEqual(seen, [{ force: false }])
})

test('并发去重：在途采集期间重复 bootstrap 只发一次采集', async () => {
  let calls = 0
  let release
  const gate = new Promise(resolve => { release = resolve })
  const store = createUserLocationStore({
    capture: async () => { calls += 1; await gate; return loc(0) },
    storage: memStorage(null), consentStorage: consented(),
    now: () => T0
  })
  const a = store.bootstrap()
  const b = store.bootstrap()
  release()
  await Promise.all([a, b])
  assert.equal(calls, 1)
})

test('ensure：缓存可用时直接返回，不额外采集', async () => {
  let calls = 0
  const store = createUserLocationStore({
    capture: async () => { calls += 1; return loc(0) },
    storage: memStorage(null), consentStorage: consented(),
    now: () => T0
  })
  await store.bootstrap()
  assert.equal(calls, 1)
  assert.deepEqual(await store.ensure(), loc(0))
  assert.equal(calls, 1, '已有可用缓存不该重采')
})

test('ensure：无缓存时补采一次并返回结果', async () => {
  const store = createUserLocationStore({
    capture: async () => loc(0),
    storage: memStorage({ location: null, denied: 1, deniedAt: T0 }),
    consentStorage: consented(),
    now: () => T0
  })
  assert.equal(store.getCached(), null)
  assert.deepEqual(await store.ensure({ waitMs: 500 }), loc(0))
  assert.equal(store.state.status, 'ready')
})

test('ensure：采集超过预算先返回 null 不卡发送，后台采完仍写入缓存', async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  const store = createUserLocationStore({
    capture: async () => { await gate; return loc(0) },
    storage: memStorage(null), consentStorage: consented(),
    now: () => T0
  })
  const started = Date.now()
  const got = await store.ensure({ waitMs: 40 })
  assert.equal(got, null, '授权框还挂着时不该把发送卡住')
  assert.ok(Date.now() - started < 500, '有界等待要真的及时返回')
  release()
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(store.getCached(), loc(0), '后台采集完成后下一轮就能直接带上')
})

function storageBag(map) {
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k)
  }
}

test('位置记录走 localStorage（跨会话持久），授权意愿走 sessionStorage（当次会话）', () => {
  const persistent = new Map()
  const sessional = new Map()
  const prevLs = globalThis.localStorage
  const prevSs = globalThis.sessionStorage
  globalThis.localStorage = storageBag(persistent)
  globalThis.sessionStorage = storageBag(sessional)
  try {
    defaultStorage.write({ location: loc(0), denied: 1, deniedAt: T0 })
    const raw = persistent.get(LOCATION_STORAGE_KEY)
    assert.equal(typeof raw, 'string')
    assert.ok(!/"type"/.test(raw), '不该带 uni 存储那层 {type,data} 包装')
    assert.deepEqual(defaultStorage.read().location, loc(0))
    // 两份存储各归各的键，不会互相覆盖
    defaultConsentStorage.write({ prompted: 1, declined: 0 })
    assert.equal(sessional.get(CONSENT_STORAGE_KEY), '{"prompted":1,"declined":0}')
    assert.equal(persistent.has(CONSENT_STORAGE_KEY), false)
  } finally {
    if (prevLs) globalThis.localStorage = prevLs
    else delete globalThis.localStorage
    if (prevSs) globalThis.sessionStorage = prevSs
    else delete globalThis.sessionStorage
  }
})

test('拿不到 storage 原语时退到内存，不影响读写', () => {
  const prevLs = globalThis.localStorage
  const prevSs = globalThis.sessionStorage
  delete globalThis.localStorage
  delete globalThis.sessionStorage
  try {
    defaultStorage.write({ location: loc(0), denied: 0, deniedAt: 0 })
    assert.deepEqual(defaultStorage.read().location, loc(0))
    defaultStorage.clear()
    assert.equal(defaultStorage.read(), null)
  } finally {
    if (prevLs) globalThis.localStorage = prevLs
    if (prevSs) globalThis.sessionStorage = prevSs
  }
})

test('首次使用（无缓存、无意愿）只弹引导层不采集', async () => {
  let calls = 0
  const store = createUserLocationStore({
    capture: async () => { calls += 1; return loc(0) },
    storage: memStorage(null),
    consentStorage: memStorage(null),
    now: () => T0
  })
  assert.equal(store.shouldPrompt(), true, '没有任何可用位置就该弹引导层')
  assert.equal(await store.bootstrap(), null)
  assert.equal(calls, 0, '用户还没同意，不能先斩后奏地采集')
  assert.equal(store.state.status, 'idle')
})

test('同意后关掉重开：意愿归零但持久缓存还在→不弹层不重采（与后端记着的那份一致）', async () => {
  const storage = memStorage(null)
  let calls = 0
  // 每次 mk 都换一份 consentStorage，等同于重新打开一个浏览会话
  const mk = () => createUserLocationStore({
    capture: async () => { calls += 1; return loc(0) },
    storage,
    consentStorage: memStorage(null),
    now: () => T0
  })
  const first = mk()
  assert.equal(first.shouldPrompt(), true, '首次使用要弹')
  assert.deepEqual(await first.grant(), loc(0))
  assert.equal(calls, 1, '点「使用我的位置」后才采集')

  const reopened = mk()
  assert.equal(reopened.shouldPrompt(), false, '缓存未过期就不该再打扰用户，否则前端说不采、后端照旧回答位置')
  assert.deepEqual(await reopened.bootstrap(), loc(0))
  assert.equal(calls, 1, '跨会话复用持久缓存，不重采')
})

test('缓存超出复用窗口后重开网站：不弹层，bootstrap 静默重采一次', async () => {
  const storage = memStorage({ location: loc(-REUSE_WINDOW_PRECISE - 1000), denied: 0, deniedAt: 0 })
  let calls = 0
  const store = createUserLocationStore({
    capture: async () => { calls += 1; return loc(0) },
    storage,
    consentStorage: memStorage(null),
    now: () => T0
  })
  assert.equal(store.shouldPrompt(), false, '本地存过位置就不该再弹层挡路，只第一次用或缓存被清才弹')
  assert.deepEqual(await store.bootstrap(), loc(0))
  assert.equal(calls, 1, '超窗要静默补采一次，不然前端与后端都拿着旧坐标')
})

test('本会话说过「取消」但本地有超窗旧坐标：不重采也不弹层，旧坐标也不会被提交', async () => {
  let calls = 0
  const stale = loc(-REUSE_WINDOW_PRECISE - 1000)
  const store = createUserLocationStore({
    capture: async () => { calls += 1; return loc(0) },
    storage: memStorage({ location: stale, denied: 0, deniedAt: 0 }),
    consentStorage: memStorage({ prompted: 1, declined: 1 }),
    now: () => T0
  })
  assert.equal(store.shouldPrompt(), false)
  assert.deepEqual(await store.bootstrap(), stale, '胶囊上还是能给个参考，但不拿它发消息')
  assert.equal(await store.ensure({ waitMs: 50 }), null)
  assert.equal(calls, 0, '他说过取消，超窗也不重采')
  assert.equal(store.getCached(), null, '超窗坐标不得随消息提交')
})

test('点「暂不使用」：本次会话内不采集、不再弹层；点胶囊可反悔', async () => {
  const storage = memStorage(null)
  const consent = memStorage(null)
  let calls = 0
  const mk = () => createUserLocationStore({
    capture: async () => { calls += 1; return loc(0) },
    storage,
    consentStorage: consent,
    now: () => T0
  })
  mk().decline()
  const again = mk()
  assert.equal(again.shouldPrompt(), false, '已经表过态，刷新不该再自动挡路')
  assert.equal(await again.bootstrap(), null)
  assert.equal(await again.ensure({ waitMs: 50 }), null)
  assert.equal(calls, 0, '用户明确说了暂不，就不能悄悄采集')

  await again.grant({ force: true })
  assert.equal(calls, 1, '他主动点顶栏胶囊重新授权后应当恢复采集')
  assert.equal(consent.read().declined, 0, '重新授权要把「暂不」标记清掉')
})

test('重采失败：状态落为 denied 但不丢已有坐标', async () => {
  let n = 0
  const store = createUserLocationStore({
    capture: async () => {
      n += 1
      if (n === 1) return loc(0)
      const err = new Error('用户未授予权限')
      err.denied = true
      throw err
    },
    storage: memStorage(null), consentStorage: consented(),
    now: () => T0
  })
  await store.bootstrap()
  assert.deepEqual(store.getCached(), loc(0))
  await assert.rejects(() => store.refresh())
  assert.equal(store.state.status, 'denied')
  assert.equal(store.state.error, '用户未授予权限')
  assert.deepEqual(store.getCached(), loc(0), '一次重采失败不该把还能用的位置弄丢')
})

test('重采在途期间 status 必须是 locating（引导层按钮与顶栏胶囊的 loading 靠它）', async () => {
  const seq = []
  let release
  const store = createUserLocationStore({
    capture: () => new Promise((resolve) => { release = () => resolve(loc(0)) }),
    storage: memStorage({ location: loc(-60 * 1000), denied: 0, deniedAt: 0 }),
    consentStorage: consented(),
    now: () => T0
  })
  store.subscribe((s) => seq.push(s.status))
  const pending = store.refresh()
  assert.equal(store.state.status, 'locating', 'refresh 不能绕过 locating 直接等结果')
  assert.ok(seq.includes('locating'), '订阅方必须收到 locating，否则弹窗按钮不会变「定位中…」')
  release()
  await pending
  assert.equal(store.state.status, 'ready')
})
