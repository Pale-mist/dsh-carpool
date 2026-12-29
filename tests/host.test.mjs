// 宿主半边自测：用一个假的 DSH 上下文（假 webServer / 假 pluginManager / 假 sessionController）
// 把 pre-step 注入、扫目录、试一次、设置页接口、一键概括、草稿箱、按对话指定全走一遍，不依赖真的 DSH。
// 运行：node --test tests/host.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { apply, pickLocalized } from '../lib/host.js'
import { TAIL } from '../lib/core.js'
import { createStore } from '../lib/store.js'

const HOUR = 3_600_000

function makeFakeCtx({ bundles = [], sessions = [], agentInject, titles = {}, sum: sumOver = {}, noSessionController = false } = {}) {
  const routes = new Map()
  const hooks = new Map()
  const effects = []
  const injectCalls = agentInject || []
  // 一键概括用到的会话接口：默认值够跑通，具体用例里改 sum.waitHandler / stateResult 等
  const sum = {
    promptCalls: [],
    createCalls: [],
    renameCalls: [],
    waitCalls: [],
    stateCalls: [],
    eventsCalls: [],
    stateResult: { cursor: 10, active: true, running: false },
    createResult: { sessionId: 's-created-1' },
    promptError: null,
    waitHandler: async () => ({ reason: 'idle', state: { cursor: 10 }, output: { records: [] } }),
    eventsHandler: async () => ({ records: [], cursor: 0, hasMore: false }),
    ...sumOver,
  }
  const sessionController = {
    async list() {
      return { items: sessions }
    },
    async resolveAgent(sessionId) {
      if (sessions.some((s) => s.sessionId === sessionId)) {
        return { agent: { inject: (msg) => injectCalls.push(msg) } }
      }
      return { error: { message: `no such session: ${sessionId}` } }
    },
    async create(request) {
      sum.createCalls.push(request)
      return sum.createResult
    },
    async rename(request) {
      sum.renameCalls.push(request)
      return { title: request.title, seq: 1 }
    },
    async state(request) {
      sum.stateCalls.push(request)
      if (sum.stateResult instanceof Error) throw sum.stateResult
      return sum.stateResult
    },
    async prompt(request, signal) {
      if (!signal || typeof signal.throwIfAborted !== 'function') throw new Error('prompt 需要 AbortSignal')
      sum.promptCalls.push(request)
      if (sum.promptError) throw sum.promptError
      return { accepted: true }
    },
    async wait(request, signal) {
      if (!signal || typeof signal.throwIfAborted !== 'function') throw new Error('wait 需要 AbortSignal')
      sum.waitCalls.push(request)
      return sum.waitHandler(request, sum.waitCalls.length)
    },
    async events(request, signal) {
      if (!signal || typeof signal.throwIfAborted !== 'function') throw new Error('events 需要 AbortSignal')
      sum.eventsCalls.push(request)
      return sum.eventsHandler(request, sum.eventsCalls.length)
    },
  }
  // 假 tools 服务：记下注册/卸载的工具，能直接调 execute
  const registeredTools = new Map()
  const fakeTools = {
    register(def) {
      registeredTools.set(def.name, def)
      return () => registeredTools.delete(def.name)
    },
  }
  const ctx = {
    logger: { info() {}, warn() {}, error() {} },
    effect(fn) {
      const disposer = fn()
      if (typeof disposer === 'function') effects.push(disposer)
      return disposer
    },
    on(event, handler) {
      hooks.set(event, handler)
      return () => hooks.delete(event)
    },
    // cordis 式 inject：声明 ['tools'] 之类的服务依赖，就绪时回调一个带该服务的子上下文
    inject(demands, cb) {
      if (Array.isArray(demands) && demands.includes('tools')) {
        cb({ ...ctx, tools: fakeTools })
      }
      return () => {}
    },
    get(name) {
      if (name === 'pluginManager') {
        return {
          listBundles: async () => bundles,
        }
      }
      if (name === 'sessionController') return noSessionController ? undefined : sessionController
      if (name === 'sessions') {
        return {
          get(id) {
            return sessions.find((s) => s.sessionId === id)
          },
        }
      }
      if (name === 'sessionTitle') {
        return {
          get(session) {
            const t = titles[session?.sessionId]
            return typeof t === 'string' ? { title: t } : undefined
          },
        }
      }
      return undefined
    },
    webServer: {
      register({ path, handler }) {
        routes.set(path, handler)
        return () => routes.delete(path)
      },
    },
  }
  return { ctx, routes, hooks, injectCalls, sum, registeredTools }
}

async function callRoute(routes, path, { method = 'POST', body, headers = {}, url } = {}) {
  const handler = routes.get(path)
  assert.ok(handler, `路由不存在：${path}`)
  const req = Readable.from(body === undefined ? [] : [JSON.stringify(body)])
  req.method = method
  req.headers = headers
  req.url = url || path
  let status = 200
  let text = ''
  const res = {
    writeHead(code) { status = code },
    end(chunk) { text = chunk ?? '' },
  }
  await handler(req, res)
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = text }
  return { status, json: data, text }
}

function entry(over = {}) {
  return {
    id: 'p1', source: 'plugin', name: '插件一', line: '插件一能干啥',
    enabled: true, cooldownMin: 1440, lastNotifiedAt: null, inCycle: false, missing: false,
    ...over,
  }
}

function withTempEnv(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'carpool-host-'))
    const old = process.env.DSH_CARPOOL_DATA_DIR
    process.env.DSH_CARPOOL_DATA_DIR = dir
    try {
      await fn(dir)
    } finally {
      if (old === undefined) delete process.env.DSH_CARPOOL_DATA_DIR
      else process.env.DSH_CARPOOL_DATA_DIR = old
      rmSync(dir, { recursive: true, force: true })
    }
  }
}

const tick = () => new Promise((r) => setTimeout(r, 10))

test('pickLocalized：字符串 / 中文优先 / 英文兜底', () => {
  assert.equal(pickLocalized('顺风车'), '顺风车')
  assert.equal(pickLocalized({ en: 'Carpool', zh: '顺风车' }, 'x'), '顺风车')
  assert.equal(pickLocalized({ en: 'Carpool' }, 'x'), 'Carpool')
  assert.equal(pickLocalized(undefined, 'dsh-xxx'), 'dsh-xxx')
})

test('pre-step：只有第一 step + 有真人消息才注入；空表不注入；非第一步不查表', withTempEnv(async (dir) => {
  const store = createStore(dir)
  // 先把一条到点的条目写进表（上次提醒在 30 小时前，冷却 24h → 到点）
  store.saveEntries([entry({ lastNotifiedAt: Date.now() - 30 * HOUR })])

  const { ctx, hooks } = makeFakeCtx({ bundles: [{ name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } }] })
  apply(ctx)
  await tick()
  const preStep = hooks.get('agent/pre-step')
  assert.ok(preStep)

  const enter = (messages) => ({ kind: 'enter', messages })
  const userMsg = { id: 'u1', role: 'user', content: [{ type: 'text', text: '你好' }], source: { kind: 'user' } }
  const toolMsg = { id: 't1', role: 'user', content: [{ type: 'text', text: 'tool' }], source: { kind: 'tool' } }

  // 1) step=2 中间步：不动
  const d1 = await preStep({ messages: [userMsg], step: 2 }, async () => enter([userMsg]))
  assert.deepEqual(d1.messages, [userMsg])
  // 2) step=1 但没有真人消息：不动
  const d2 = await preStep({ messages: [toolMsg], step: 1 }, async () => enter([toolMsg]))
  assert.deepEqual(d2.messages, [toolMsg])
  assert.equal(store.load().entries[0].lastNotifiedAt !== null, true) // 30h 前那次，说明没被改

  // 3) step=1 + 真人消息 → 末尾追加一条 carpool notice
  const now = Date.now()
  const d3 = await preStep({ messages: [userMsg], step: 1 }, async () => enter([userMsg]))
  assert.equal(d3.kind, 'enter')
  assert.equal(d3.messages.length, 2)
  const injected = d3.messages[1]
  assert.equal(injected.role, 'user')
  assert.equal(injected.source.kind, 'carpool')
  assert.equal(injected.source.form, 'notice')
  assert.equal(injected.content[0].text, '【顺风车】插件一：插件一能干啥\n（需要才用，不必回应）')

  // 状态更新并落盘：lastNotifiedAt = 现在
  const saved = store.load().entries[0]
  assert.ok(saved.lastNotifiedAt >= now)
  assert.equal(saved.lastNotifiedAt, d3.messages.length ? saved.lastNotifiedAt : 0)

  // 4) 同一时刻再来一条真人消息：没到点 → 不注入
  const d4 = await preStep({ messages: [userMsg], step: 1 }, async () => enter([userMsg]))
  assert.equal(d4.messages.length, 1)
}))

test('pre-step：空表 / 到点集合为空时一个字段都不加', withTempEnv(async () => {
  const { ctx, hooks } = makeFakeCtx({ bundles: [] })
  apply(ctx)
  await tick()
  const preStep = hooks.get('agent/pre-step')
  const userMsg = { id: 'u1', role: 'user', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }
  const decision = { kind: 'enter', messages: [userMsg] }
  const d = await preStep({ messages: [userMsg], step: 1 }, async () => decision)
  assert.equal(d, decision) // 原样返回
}))

test('pre-step：decision.kind=reject 时放行不注入', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([entry()])
  const { ctx, hooks } = makeFakeCtx({ bundles: [] })
  apply(ctx)
  await tick()
  const preStep = hooks.get('agent/pre-step')
  const rejected = { kind: 'reject' }
  const d = await preStep({ messages: [], step: 1 }, async () => rejected)
  assert.equal(d, rejected)
  assert.equal(store.load().entries[0].lastNotifiedAt, null)
}))

test('接口：读状态 / 存设置 / 改条目（40 字不让存、插件名不可改）/ 新建本地 / 删条目 / 重扫', withTempEnv(async (dir) => {
  const bundles = [
    { name: 'dsh-speak-up', installed: true, availability: 'profile', meta: { title: { zh: '主动搭话', en: 'Speak up' } } },
    { name: 'dsh-other', installed: true, availability: 'profile', meta: {} },
    { name: 'dsh-uninstalled', installed: false, availability: 'missing' },
    { name: 'dsh-carpool-memory', installed: true, availability: 'profile', meta: { title: '顺风车' } },
  ]
  const { ctx, routes } = makeFakeCtx({ bundles })
  apply(ctx)
  await tick()

  // 启动自动扫描：只收两个已安装的、排除自己
  let r = await callRoute(routes, '/dsh-carpool/state', { method: 'GET' })
  assert.equal(r.json.ok, true)
  assert.deepEqual(r.json.entries.map((e) => e.id).sort(), ['dsh-other', 'dsh-speak-up'])
  assert.equal(r.json.entries.find((e) => e.id === 'dsh-speak-up').name, '主动搭话')
  assert.deepEqual(r.json.settings, { mode: 'round', pickN: 1, maxPerShot: 5, suffix: TAIL, aiNote: { enabled: false } })

  // 存设置
  r = await callRoute(routes, '/dsh-carpool/settings', { body: { settings: { mode: 'random', pickN: 3, maxPerShot: 5 } } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.settings.mode, 'random')
  assert.equal(createStore(dir).load().settings.pickN, 3)

  // 改条目：超 40 字只是软提醒，照样能存（不再 400/报错）
  r = await callRoute(routes, '/dsh-carpool/entry/save', {
    body: { id: 'dsh-speak-up', line: '字'.repeat(41) },
  })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.entry.line, '字'.repeat(41))
  // 整份说明书级别的长文也能存
  const longDoc = '# 插件说明\n' + '详细说明。'.repeat(200)
  r = await callRoute(routes, '/dsh-carpool/entry/save', {
    body: { id: 'dsh-speak-up', line: longDoc },
  })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.entry.line, longDoc)

  // 正常改：一句话 + 冷却改 12 + 名字乱改应被忽略（插件名字自动读，不可改）
  r = await callRoute(routes, '/dsh-carpool/entry/save', {
    body: { id: 'dsh-speak-up', line: '没人在的时候也能自己找话聊', cooldownH: 12, name: '我想改名' },
  })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.entry.name, '主动搭话')
  assert.equal(r.json.entry.line, '没人在的时候也能自己找话聊')
  assert.equal(r.json.entry.cooldownMin, 720)

  // 走 40 字整没关系
  r = await callRoute(routes, '/dsh-carpool/entry/save', {
    body: { id: 'dsh-speak-up', line: '字'.repeat(40) },
  })
  assert.equal(r.json.ok, true)

  // 新建本地：空名字不行；超 40 字可以（只是软提醒）；正常成功
  r = await callRoute(routes, '/dsh-carpool/entry/create', { body: { name: '  ', line: '能改音色' } })
  assert.equal(r.json.ok, false)
  r = await callRoute(routes, '/dsh-carpool/entry/create', { body: { name: '长句子条目', line: '字'.repeat(41) } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.entry.line, '字'.repeat(41))
  r = await callRoute(routes, '/dsh-carpool/entry/create', {
    body: { name: '本地 RVC', line: '本地有 RVC，可改音色', cooldownH: 48 },
  })
  assert.equal(r.json.ok, true)
  const localId = r.json.entry.id
  assert.equal(r.json.entry.source, 'local')
  assert.equal(r.json.entry.cooldownMin, 2880)
  assert.equal(r.json.entry.lastNotifiedAt, null)

  // 本地名字可改
  r = await callRoute(routes, '/dsh-carpool/entry/save', { body: { id: localId, name: '本地变声器', cooldownH: 9999 } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.entry.name, '本地变声器')
  assert.equal(r.json.entry.cooldownMin, 43200) // 夹到上限

  // 重扫：插件 dsh-other 没扫到 → 置灰 missing；本地条目保留
  const bundles2 = [
    { name: 'dsh-speak-up', installed: true, availability: 'profile', meta: { title: '主动搭话' } },
  ]
  // 换掉 fake pluginManager 的返回（同一个闭包数组变量不现实，直接重新 apply 一个新 ctx 指向同一数据目录更真实：模拟重启）
  const second = makeFakeCtx({ bundles: bundles2 })
  apply(second.ctx)
  await tick()
  r = await callRoute(second.routes, '/dsh-carpool/state', { method: 'GET' })
  const other = r.json.entries.find((e) => e.id === 'dsh-other')
  assert.equal(other.missing, true)
  assert.equal(other.line, '') // 没填过话，空着但保留
  assert.ok(r.json.entries.some((e) => e.id === localId))
  const speak = r.json.entries.find((e) => e.id === 'dsh-speak-up')
  assert.equal(speak.line, '字'.repeat(40)) // 之前的内容和冷却都在
  assert.equal(speak.cooldownMin, 720)

  // 删除本地条目
  r = await callRoute(second.routes, '/dsh-carpool/entry/delete', { body: { id: localId } })
  assert.equal(r.json.ok, true)
  assert.ok(!r.json.entries.some((e) => e.id === localId))
}))

test('试一次：必须用户选定对话；只注入那一条，不改冷却/轮次；那一轮不再叠加正常提醒', withTempEnv(async (dir) => {
  const store = createStore(dir)
  // 到点条目 A（正常该发）+ 试的条目 B
  store.saveEntries([
    entry({ id: 'a', name: '插件A', line: '正常提醒A', lastNotifiedAt: Date.now() - 30 * HOUR }),
    entry({ id: 'b', name: '插件B', line: '试一下这条' }),
  ])
  const sessions = [
    { sessionId: 's-blank', blank: true, running: false, updatedAt: 10 },
    { sessionId: 's-real', blank: false, running: false, updatedAt: 20, title: '面试复盘' },
  ]
  const { ctx, routes, hooks, injectCalls } = makeFakeCtx({ bundles: [], sessions })
  apply(ctx)
  await tick()

  // 0) 不指定对话 → 绝不自作主张乱塞
  let r = await callRoute(routes, '/dsh-carpool/try', { body: { id: 'b' } })
  assert.equal(r.json.ok, false)
  assert.ok(String(r.json.error).includes('先选一条对话'), r.json.error)
  assert.equal(injectCalls.length, 0)

  // 1) 试一次 B：塞进用户自己选的那条对话；返回文本；状态没动
  r = await callRoute(routes, '/dsh-carpool/try', { body: { id: 'b', sessionId: 's-real' } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.sessionId, 's-real')
  assert.equal(r.json.text, '【顺风车】插件B：试一下这条\n（需要才用，不必回应）')
  assert.equal(injectCalls.length, 1)
  assert.equal(injectCalls[0].source.kind, 'carpool')
  assert.equal(injectCalls[0].source.form, 'notice')
  const afterTry = store.load().entries
  assert.equal(afterTry.find((e) => e.id === 'b').lastNotifiedAt, null)
  assert.equal(afterTry.find((e) => e.id === 'b').inCycle, false)
  assert.equal(afterTry.find((e) => e.id === 'a').lastNotifiedAt < Date.now() - 29 * HOUR, true)

  // 1.5) 选了不存在的对话 → 报错，不乱塞
  r = await callRoute(routes, '/dsh-carpool/try', { body: { id: 'b', sessionId: 's-nope' } })
  assert.equal(r.json.ok, false)
  assert.equal(injectCalls.length, 1)

  // 2) 空 line 的条目不能试
  await callRoute(routes, '/dsh-carpool/entry/save', { body: { id: 'b', line: '' } })
  r = await callRoute(routes, '/dsh-carpool/try', { body: { id: 'b', sessionId: 's-real' } })
  assert.equal(r.json.ok, false)

  // 3) 那一轮带着试一次消息进来：不再叠加正常提醒（A 仍到点，但不发）
  const userMsg = { id: 'u1', role: 'user', content: [{ type: 'text', text: '你好' }], source: { kind: 'user' } }
  const tryMsg = injectCalls[0]
  const d = await hooks.get('agent/pre-step')(
    { messages: [tryMsg, userMsg], step: 1 },
    async () => ({ kind: 'enter', messages: [tryMsg, userMsg] }),
  )
  assert.equal(d.messages.length, 2)
  assert.equal(store.load().entries.find((e) => e.id === 'a').lastNotifiedAt < Date.now() - 29 * HOUR, true)
}))

test('对话清单：最近活跃排最前、带标题、跳过子智能体；标题来自列表项或标题服务', withTempEnv(async () => {
  const sessions = [
    { sessionId: 's-old', blank: false, running: false, updatedAt: 100, title: '' },
    { sessionId: 's-new', blank: false, running: true, updatedAt: 300, title: '' },
    { sessionId: 's-mid', blank: true, running: false, updatedAt: 200, title: '新对话标题' },
    { sessionId: 's-sub', blank: false, running: false, updatedAt: 400, origin: 'subagent' },
  ]
  const titles = { 's-old': '很早的对话', 's-new': '正在聊的' }
  const { ctx, routes } = makeFakeCtx({ bundles: [], sessions, titles })
  apply(ctx)
  await tick()
  const r = await callRoute(routes, '/dsh-carpool/sessions', { method: 'GET' })
  assert.equal(r.json.ok, true)
  assert.deepEqual(r.json.items.map((x) => x.sessionId), ['s-new', 's-mid', 's-old'])
  assert.equal(r.json.items[0].title, '正在聊的')
  assert.equal(r.json.items[0].running, true)
  assert.equal(r.json.items[1].title, '新对话标题')
  assert.equal(r.json.items[1].blank, true)
  assert.equal(r.json.items[2].title, '很早的对话')
}))

test('注入位置：提醒永远排在本轮用户消息之后（不碰系统提示前缀）', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([entry({ lastNotifiedAt: Date.now() - 30 * HOUR })])
  const { ctx, hooks } = makeFakeCtx({ bundles: [{ name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } }] })
  apply(ctx)
  await tick()
  const preStep = hooks.get('agent/pre-step')
  const userMsg = { id: 'u1', role: 'user', content: [{ type: 'text', text: '帮我看看' }], source: { kind: 'user' } }
  const fixed = { systemPrompt: '不可动的系统提示', temperature: 0.3 }
  const decision = { kind: 'enter', messages: [userMsg], ...fixed }
  const d = await preStep({ messages: [userMsg], step: 1 }, async () => decision)
  assert.equal(d.messages[0], userMsg, '用户消息保持原样、仍在最前面')
  assert.equal(d.messages.length, 2)
  assert.equal(d.messages[1].source.kind, 'carpool', '提醒只追加在最后')
  assert.equal(d.systemPrompt, '不可动的系统提示', '系统提示原样不动')
  assert.equal(d.temperature, 0.3, '其它决策字段原样透传')
  assert.equal(decision.messages.length, 1, '不改原决策对象')
}))

test('同源保护：跨站 Origin 的 POST 被 403 挡掉', withTempEnv(async () => {
  const { ctx, routes } = makeFakeCtx({ bundles: [] })
  apply(ctx)
  await tick()
  const r = await callRoute(routes, '/dsh-carpool/settings', {
    body: { settings: { mode: 'all' } },
    headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
  })
  assert.equal(r.status, 403)
}))

// ---------- 一键概括（宿主侧） ----------

function replyRecord(seq, text) {
  return {
    type: 'event',
    event: {
      type: 'assistant/message',
      seq,
      data: { message: { role: 'assistant', content: [{ type: 'text', text }] } },
    },
  }
}

const jsonFence = (obj) => '```json\n' + JSON.stringify(obj) + '\n```'

async function fetchStatus(routes, jobId) {
  return callRoute(routes, '/dsh-carpool/summarize/status', {
    method: 'GET',
    url: '/dsh-carpool/summarize/status?id=' + encodeURIComponent(jobId),
  })
}

test('一键概括：选已有对话 → 只发空 line 的插件 → 解析成草稿（不写盘）→ 点采用才写盘', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([
    entry({ id: 'p1', name: '插件一', line: '手写的一句话' }),
    entry({ id: 'p2', name: '插件二', line: '' }),
    entry({ id: 'l1', source: 'local', name: '本地', line: '' }),
  ])
  const bundles = [
    { name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } },
    { name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } },
  ]
  const sessions = [{ sessionId: 's-real', blank: false, running: false, updatedAt: 5 }]
  const { ctx, routes, sum } = makeFakeCtx({
    bundles,
    sessions,
    titles: { 's-real': '面试复盘' },
    sum: {
      stateResult: { cursor: 10, active: true, running: false },
      waitHandler: async () => ({
        reason: 'idle',
        state: { cursor: 12 },
        output: { records: [replyRecord(12, '读完了：\n' + jsonFence({ p2: '查未来几天的天气，出门前用' }))] },
      }),
    },
  })
  apply(ctx)
  await tick()

  // 还没开始：start 只发消息，不写 entries
  let r = await callRoute(routes, '/dsh-carpool/summarize/start', {
    body: { sessionId: 's-real', newSession: false, rewriteAll: false },
  })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.count, 1)
  assert.equal(r.json.title, '面试复盘')
  assert.equal(typeof r.json.jobId, 'string')
  const jobId = r.json.jobId

  // 发的是真实用户消息：prompt(sessionId, 内容, 必填 signal)；只提 p2
  assert.equal(sum.promptCalls.length, 1)
  const sent = sum.promptCalls[0]
  assert.equal(sent.sessionId, 's-real')
  assert.equal(sent.mode, 'queue')
  assert.equal(typeof sent.requestId, 'string')
  assert.equal(sent.content[0].type, 'text')
  assert.match(sent.content[0].text, /p2/)
  assert.match(sent.content[0].text, /插件二/)
  assert.match(sent.content[0].text, /只读/)
  assert.match(sent.content[0].text, /```json/)
  assert.doesNotMatch(sent.content[0].text, /- p1 /)
  assert.equal(sum.stateCalls[0].sessionId, 's-real')

  // 等回复：从发消息前的游标（10）往后读
  await tick()
  await tick()
  assert.equal(sum.waitCalls.length, 1)
  assert.equal(sum.waitCalls[0].sessionId, 's-real')
  assert.equal(sum.waitCalls[0].afterSeq, 10)
  assert.equal(typeof sum.waitCalls[0].timeoutMs, 'number')

  // 状态：done + 草稿；表里 p2 仍是空的（没点采用前一个字不动）
  r = await fetchStatus(routes, jobId)
  assert.equal(r.json.ok, true)
  assert.equal(r.json.status, 'done')
  assert.equal(r.json.drafts.length, 1)
  assert.deepEqual(
    { id: r.json.drafts[0].id, name: r.json.drafts[0].name, oldLine: r.json.drafts[0].oldLine, line: r.json.drafts[0].line, note: r.json.drafts[0].note },
    { id: 'p2', name: '插件二', oldLine: '', line: '查未来几天的天气，出门前用', note: '' },
  )
  assert.equal(store.load().entries.find((e) => e.id === 'p2').line, '')
  assert.equal(store.load().entries.find((e) => e.id === 'p1').line, '手写的一句话')

  // 点「采用」才写盘
  r = await callRoute(routes, '/dsh-carpool/summarize/apply', {
    body: { jobId, drafts: [{ id: 'p2', line: '查未来几天的天气，出门前用' }] },
  })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.applied.length, 1)
  assert.equal(store.load().entries.find((e) => e.id === 'p2').line, '查未来几天的天气，出门前用')
  assert.equal(store.load().entries.find((e) => e.id === 'p1').line, '手写的一句话')
  assert.equal(store.load().entries.find((e) => e.id === 'l1').line, '')
}))

test('一键概括：全部重写 → 指令带上已有 line 的；不勾重写采用时跳过已写过的，勾了才覆盖', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([
    entry({ id: 'p1', name: '插件一', line: '用户手写的旧句' }),
    entry({ id: 'p2', name: '插件二', line: '' }),
  ])
  const bundles = [
    { name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } },
    { name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } },
  ]
  const proposed = { p1: '模型给插件一写的新句', p2: '模型给插件二写的新句' }
  const { ctx, routes, sum } = makeFakeCtx({
    bundles,
    sessions: [{ sessionId: 's-real', blank: false, running: false, updatedAt: 5 }],
    sum: {
      waitHandler: async () => ({
        reason: 'idle',
        state: { cursor: 12 },
        output: { records: [replyRecord(12, jsonFence(proposed))] },
      }),
    },
  })
  apply(ctx)
  await tick()

  let r = await callRoute(routes, '/dsh-carpool/summarize/start', {
    body: { sessionId: 's-real', newSession: false, rewriteAll: true },
  })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.count, 2)
  assert.equal(r.json.rewriteAll, true)
  const text = sum.promptCalls[0].content[0].text
  assert.match(text, /- p1 /)
  assert.match(text, /- p2 /)
  const jobId = r.json.jobId
  await tick()
  await tick()

  // 草稿里 p1 带着「原来：…」的旧句
  r = await fetchStatus(routes, jobId)
  assert.equal(r.json.status, 'done')
  const d1 = r.json.drafts.find((d) => d.id === 'p1')
  assert.equal(d1.oldLine, '用户手写的旧句')
  assert.equal(d1.line, '模型给插件一写的新句')

  // 不勾重写、不带 jobId：想覆盖 p1 会被跳过（保护手写）
  r = await callRoute(routes, '/dsh-carpool/summarize/apply', {
    body: { drafts: [{ id: 'p1', line: '想乱改' }], rewriteAll: false },
  })
  assert.equal(r.json.ok, false)
  assert.match(r.json.error, /已经有一句话/)
  assert.equal(store.load().entries.find((e) => e.id === 'p1').line, '用户手写的旧句')

  // 带 jobId（这个 job 勾了全部重写）：两条都覆盖
  r = await callRoute(routes, '/dsh-carpool/summarize/apply', {
    body: { jobId, drafts: [{ id: 'p1', line: proposed.p1 }, { id: 'p2', line: proposed.p2 }] },
  })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.applied.length, 2)
  assert.equal(store.load().entries.find((e) => e.id === 'p1').line, proposed.p1)
  assert.equal(store.load().entries.find((e) => e.id === 'p2').line, proposed.p2)
}))

test('一键概括：新建对话 → create + rename 标题 + 发到新会话，不碰旧会话', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([entry({ id: 'p2', name: '插件二', line: '' })])
  const bundles = [{ name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } }]
  const { ctx, routes, sum } = makeFakeCtx({
    bundles,
    sessions: [{ sessionId: 's-old', blank: false, running: false, updatedAt: 5 }],
    sum: {
      createResult: { sessionId: 's-created-1' },
      stateResult: { cursor: 1, active: true, running: false },
      waitHandler: async () => ({
        reason: 'idle',
        state: { cursor: 3 },
        output: { records: [replyRecord(3, jsonFence({ p2: '查天气' }))] },
      }),
    },
  })
  apply(ctx)
  await tick()

  let r = await callRoute(routes, '/dsh-carpool/summarize/start', {
    body: { newSession: true, rewriteAll: false },
  })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.sessionId, 's-created-1')
  assert.equal(r.json.title, '顺风车 · 概括插件')
  assert.equal(sum.createCalls.length, 1)
  assert.deepEqual(sum.renameCalls[0], { sessionId: 's-created-1', title: '顺风车 · 概括插件' })
  assert.equal(sum.promptCalls[0].sessionId, 's-created-1')
  assert.equal(sum.stateCalls[0].sessionId, 's-created-1')
  await tick()
  await tick()
  r = await fetchStatus(routes, r.json.jobId)
  assert.equal(r.json.status, 'done')
  assert.equal(r.json.drafts[0].line, '查天气')
}))

test('一键概括：降级 —— 拿不到会话接口时返回 degraded + 可复制指令，不静默失败', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([entry({ id: 'p2', name: '插件二', line: '' })])
  const bundles = [{ name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } }]
  const { ctx, routes } = makeFakeCtx({ bundles, noSessionController: true })
  apply(ctx)
  await tick()
  const r = await callRoute(routes, '/dsh-carpool/summarize/start', {
    body: { sessionId: 's-real', newSession: false, rewriteAll: false },
  })
  assert.equal(r.json.ok, false)
  assert.equal(r.json.degraded, true)
  assert.match(r.json.error, /sessionController/)
  assert.match(r.json.instruction, /p2/)
  assert.match(r.json.instruction, /```json/)
}))

test('一键概括：start 前校验 —— 没有空 line 的插件时明确拒绝', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([entry({ id: 'p1', name: '插件一', line: '已经写过了' })])
  const bundles = [{ name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } }]
  const { ctx, routes, sum } = makeFakeCtx({ bundles })
  apply(ctx)
  await tick()
  const r = await callRoute(routes, '/dsh-carpool/summarize/start', {
    body: { sessionId: 's-real', newSession: false, rewriteAll: false },
  })
  assert.equal(r.json.ok, false)
  assert.match(r.json.error, /全部重写/)
  assert.equal(sum.promptCalls.length, 0)
}))

test('一键概括：回复里没有固定 JSON 块 → failed，提示去看对话，表里一个字没动', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([entry({ id: 'p2', name: '插件二', line: '' })])
  const bundles = [{ name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } }]
  const { ctx, routes } = makeFakeCtx({
    bundles,
    sum: {
      waitHandler: async () => ({
        reason: 'idle',
        state: { cursor: 12 },
        output: { records: [replyRecord(12, '我读完啦，但这次不想按格式回你。')] },
      }),
    },
  })
  apply(ctx)
  await tick()
  let r = await callRoute(routes, '/dsh-carpool/summarize/start', {
    body: { sessionId: 's-real', newSession: false, rewriteAll: false },
  })
  const jobId = r.json.jobId
  await tick()
  await tick()
  r = await fetchStatus(routes, jobId)
  assert.equal(r.json.status, 'failed')
  assert.match(r.json.error, /JSON/)
  assert.match(r.json.error, /去那条对话/)
  assert.match(r.json.replyExcerpt, /我读完啦/)
  assert.equal(store.load().entries.find((e) => e.id === 'p2').line, '')
}))

test('一键概括：它在等允许 → 状态给出提示；允许后继续等到回复', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([entry({ id: 'p2', name: '插件二', line: '' })])
  const bundles = [{ name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } }]
  const { ctx, routes, sum } = makeFakeCtx({
    bundles,
    sum: {
      waitHandler: async (_req, n) => {
        if (n === 1) return { reason: 'input-required', state: { cursor: 11 }, output: { records: [] } }
        return {
          reason: 'idle',
          state: { cursor: 13 },
          output: { records: [replyRecord(13, jsonFence({ p2: '查天气' }))] },
        }
      },
    },
  })
  apply(ctx)
  await tick()
  let r = await callRoute(routes, '/dsh-carpool/summarize/start', {
    body: { sessionId: 's-real', newSession: false, rewriteAll: false },
  })
  const jobId = r.json.jobId
  await tick()
  await tick()
  r = await fetchStatus(routes, jobId)
  assert.equal(r.json.status, 'running')
  assert.match(r.json.note, /等你确认/)
  assert.match(r.json.note, /允许/)

  await new Promise((resolve) => setTimeout(resolve, 1400))
  await tick()
  await tick()
  r = await fetchStatus(routes, jobId)
  assert.equal(sum.waitCalls.length, 2)
  assert.equal(r.json.status, 'done')
  assert.equal(r.json.drafts[0].line, '查天气')
}))

test('pre-step：正在做一键概括的那条会话不塞顺风车提醒；别的会话照常', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([
    entry({ id: 'p1', name: '插件一', line: '到点的本事', lastNotifiedAt: Date.now() - 30 * HOUR }),
    entry({ id: 'p2', name: '插件二', line: '' }),
  ])
  const bundles = [
    { name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } },
    { name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } },
  ]
  const { ctx, routes, hooks, sum } = makeFakeCtx({
    bundles,
    sum: {
      createResult: { sessionId: 's-sum' },
      // 永远不返回：让 job 保持 running
      waitHandler: () => new Promise(() => {}),
    },
  })
  apply(ctx)
  await tick()
  const started = await callRoute(routes, '/dsh-carpool/summarize/start', {
    body: { newSession: true, rewriteAll: false },
  })
  assert.equal(started.json.ok, true)
  await tick()
  assert.equal(sum.waitCalls.length, 1)

  const preStep = hooks.get('agent/pre-step')
  const userMsg = { id: 'u1', role: 'user', content: [{ type: 'text', text: '继续' }], source: { kind: 'user' } }
  const enter = async () => ({ kind: 'enter', messages: [userMsg] })
  // 概括中的会话：不注入
  const d1 = await preStep({ agent: { session: { id: 's-sum' } }, messages: [userMsg], step: 1 }, enter)
  assert.equal(d1.messages.length, 1)
  assert.equal(store.load().entries.find((e) => e.id === 'p1').lastNotifiedAt < Date.now() - 29 * HOUR, true)
  // 别的会话：照常注入
  const d2 = await preStep({ agent: { session: { id: 's-other' } }, messages: [userMsg], step: 1 }, enter)
  assert.equal(d2.messages.length, 2)
  assert.equal(d2.messages[1].source.kind, 'carpool')
}))

test('一键概括接口：跨站请求 403', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([entry({ id: 'p2', name: '插件二', line: '' })])
  const { ctx, routes } = makeFakeCtx({ noSessionController: true })
  apply(ctx)
  await tick()
  const r = await callRoute(routes, '/dsh-carpool/summarize/start', {
    body: { sessionId: 'x' },
    headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
  })
  assert.equal(r.status, 403)
}))

// ---------- 按对话指定范围 / 每对话独立计时 / 草稿箱 / 从对话导入 ----------

test('按对话指定：不同对话只提醒各自范围内的条目，冷却/轮次互不影响，重启仍生效', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([
    entry({ id: 'p1', name: '代码插件', line: '写代码时用' }),
    entry({ id: 'p2', name: '心脏插件', line: '看心率时用' }),
    entry({ id: 'p3', name: '通用插件', line: '通用提醒' }),
  ])
  const bundles = [
    { name: 'p1', installed: true, availability: 'profile', meta: { title: '代码插件' } },
    { name: 'p2', installed: true, availability: 'profile', meta: { title: '心脏插件' } },
    { name: 'p3', installed: true, availability: 'profile', meta: { title: '通用插件' } },
  ]
  const { ctx, routes, hooks } = makeFakeCtx({ bundles })
  apply(ctx)
  await tick()
  const preStep = hooks.get('agent/pre-step')
  const userMsg = { id: 'u1', role: 'user', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }
  const enter = async () => ({ kind: 'enter', messages: [userMsg] })
  const call = async (sid) =>
    preStep({ agent: { session: { id: sid } }, messages: [userMsg], step: 1 }, enter)

  // 给三个对话设不同范围
  let r = await callRoute(routes, '/dsh-carpool/scope/save', {
    body: { sessionId: 's-code', scope: { mode: 'selected', entryIds: ['p1'] } },
  })
  assert.equal(r.json.ok, true)
  assert.deepEqual(r.json.scopes['s-code'], { mode: 'selected', entryIds: ['p1'] })
  await callRoute(routes, '/dsh-carpool/scope/save', {
    body: { sessionId: 's-heart', scope: { mode: 'selected', entryIds: ['p2'] } },
  })
  await callRoute(routes, '/dsh-carpool/scope/save', {
    body: { sessionId: 's-off', scope: { mode: 'off' } },
  })

  // 代码对话：只拿到代码插件
  let d = await call('s-code')
  assert.equal(d.messages.length, 2)
  assert.equal(d.messages[1].content[0].text, '【顺风车】代码插件：写代码时用\n（需要才用，不必回应）')

  // 同一时刻，心脏对话：照样拿到心脏插件（不被代码对话的冷却挡住）
  d = await call('s-heart')
  assert.equal(d.messages.length, 2)
  assert.equal(d.messages[1].content[0].text, '【顺风车】心脏插件：看心率时用\n（需要才用，不必回应）')

  // 代码对话再说一句：它自己的 p1 还在冷却，不再提醒（也不会把心脏插件塞进来）
  d = await call('s-code')
  assert.equal(d.messages.length, 1)

  // 没单独配置的对话：默认全部已启用，按自己的计时走（三条都没在它这里提过 → 抽到一条）
  d = await call('s-any')
  assert.equal(d.messages.length, 2)
  // 关掉的对话：什么都不塞
  d = await call('s-off')
  assert.equal(d.messages.length, 1)

  // 范围/计时落盘了
  const saved = createStore(dir).loadScopes()
  assert.equal(saved.scopes['s-code'].mode, 'selected')
  assert.equal(saved.scopes['s-off'].mode, 'off')
  assert.equal(typeof saved.states['s-code'].p1.lastNotifiedAt, 'number')
  assert.equal(saved.states['s-heart'].p2.lastNotifiedAt !== null, true)

  // 模拟重启：新 ctx 读同一份盘，代码对话的冷却还在
  const { ctx: ctx2, hooks: hooks2 } = makeFakeCtx({ bundles })
  apply(ctx2)
  await tick()
  const d2 = await hooks2.get('agent/pre-step')(
    { agent: { session: { id: 's-code' } }, messages: [userMsg], step: 1 },
    enter,
  )
  assert.equal(d2.messages.length, 1, '重启后这个对话的冷却仍有效')

  // 重置这个对话：范围+计时都清掉，回到默认全部 + 重新计时
  r = await callRoute(routes, '/dsh-carpool/scope/reset', { body: { sessionId: 's-code' } })
  assert.equal(r.json.ok, true)
  d = await call('s-code')
  assert.equal(d.messages.length, 2, '重置后恢复默认范围、重新计时')
}))

test('草稿箱：概括完成即落盘；重启不丢；可续改；采用一条只扣一条；丢弃清空', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([
    entry({ id: 'p1', name: '插件一', line: '' }),
    entry({ id: 'p2', name: '插件二', line: '' }),
  ])
  const bundles = [
    { name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } },
    { name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } },
  ]
  const { ctx, routes } = makeFakeCtx({
    bundles,
    sessions: [{ sessionId: 's-real', blank: false, running: false, updatedAt: 5 }],
    titles: { 's-real': '面试复盘' },
    sum: {
      stateResult: { cursor: 10, active: true, running: false },
      waitHandler: async () => ({
        reason: 'idle',
        state: { cursor: 12 },
        output: { records: [replyRecord(12, jsonFence({ p1: '第一句', p2: '第二句' }))] },
      }),
    },
  })
  apply(ctx)
  await tick()
  let r = await callRoute(routes, '/dsh-carpool/summarize/start', {
    body: { sessionId: 's-real', newSession: false, rewriteAll: false },
  })
  const jobId = r.json.jobId
  await tick()
  await tick()
  r = await fetchStatus(routes, jobId)
  assert.equal(r.json.status, 'done')
  assert.equal(r.json.draft.drafts.length, 2)

  // 落盘到 drafts.json；重启（新 ctx）后草稿箱里还在
  assert.equal(createStore(dir).loadDrafts().drafts.length, 2)
  const { ctx: ctx2, routes: routes2 } = makeFakeCtx({ bundles })
  apply(ctx2)
  await tick()
  r = await callRoute(routes2, '/dsh-carpool/drafts', { method: 'GET' })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.draft.drafts.length, 2)
  const recId = r.json.draft.id

  // 续改其中一句（失焦存盘）
  r = await callRoute(routes2, '/dsh-carpool/drafts/update', {
    body: { id: recId, drafts: [{ id: 'p2', line: '改过的第二句' }] },
  })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.draft.drafts.find((d) => d.id === 'p2').line, '改过的第二句')
  assert.equal(createStore(dir).loadDrafts().drafts.find((d) => d.id === 'p2').line, '改过的第二句')

  // 采用 p1：只有 p1 写进表，草稿箱剩 p2
  r = await callRoute(routes2, '/dsh-carpool/summarize/apply', {
    body: { jobId: recId, drafts: [{ id: 'p1', line: '第一句' }] },
  })
  assert.equal(r.json.ok, true)
  assert.equal(store.load().entries.find((e) => e.id === 'p1').line, '第一句')
  assert.equal(store.load().entries.find((e) => e.id === 'p2').line, '')
  assert.deepEqual(r.json.draft.drafts.map((d) => d.id), ['p2'])

  // 丢弃整份草稿（后端动作；界面会点两下确认）：清空 drafts.json
  r = await callRoute(routes2, '/dsh-carpool/drafts/discard', { body: { id: recId } })
  assert.equal(r.json.ok, true)
  assert.equal(createStore(dir).loadDrafts(), null)
  r = await callRoute(routes2, '/dsh-carpool/drafts', { method: 'GET' })
  assert.equal(r.json.draft, null)
}))

test('从对话导入草稿：读历史里的 JSON 重新生成草稿（不花 token）；没格式明确报错', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([
    entry({ id: 'p1', name: '插件一', line: '手写的' }),
    entry({ id: 'p2', name: '插件二', line: '' }),
  ])
  const bundles = [
    { name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } },
    { name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } },
  ]
  const historyRecords = [
    { type: 'event', event: { type: 'user/message', seq: 5, data: {} } },
    {
      type: 'event',
      event: {
        type: 'assistant/message',
        seq: 9,
        data: {
          message: {
            role: 'assistant',
            content: [
              { type: 'text', text: '我先读一下。' },
              { type: 'text', text: jsonFence({ p1: '模型给插件一', p2: '查天气用' }) },
            ],
          },
        },
      },
    },
    { type: 'event', event: { type: 'assistant/message', seq: 12, data: { message: { role: 'assistant', content: [{ type: 'text', text: '就这样。' }] } } } },
  ]
  const { ctx, routes, sum } = makeFakeCtx({
    bundles,
    sessions: [{ sessionId: 's-old', blank: false, running: false, updatedAt: 5 }],
    titles: { 's-old': '顺风车 · 概括插件' },
    sum: {
      // 故意乱序喂进去，代码按 seq 排
      eventsHandler: async () => ({
        records: [historyRecords[2], historyRecords[1], historyRecords[0]],
        cursor: 12,
        hasMore: false,
      }),
    },
  })
  apply(ctx)
  await tick()
  let r = await callRoute(routes, '/dsh-carpool/summarize/import', { body: { sessionId: 's-old' } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.draft.source, 'import')
  assert.equal(r.json.draft.sessionTitle, '顺风车 · 概括插件')
  assert.equal(r.json.draft.drafts.length, 2)
  assert.equal(r.json.draft.drafts.find((d) => d.id === 'p1').oldLine, '手写的')
  assert.equal(r.json.draft.drafts.find((d) => d.id === 'p1').line, '模型给插件一')
  assert.equal(r.json.draft.drafts.find((d) => d.id === 'p2').line, '查天气用')
  assert.equal(sum.eventsCalls[0].address.kind, 'session')
  assert.equal(sum.eventsCalls[0].address.sessionId, 's-old')
  assert.equal(sum.promptCalls.length, 0, '导入不该发消息/花 token')
  assert.equal(createStore(dir).loadDrafts().source, 'import')

  // 导入的草稿：已有手写内容的 p1 不勾全部重写会被跳过，只写空着的 p2
  const importId = r.json.draft.id
  r = await callRoute(routes, '/dsh-carpool/summarize/apply', {
    body: { jobId: importId, drafts: [{ id: 'p1', line: '模型给插件一' }, { id: 'p2', line: '查天气用' }] },
  })
  assert.equal(r.json.ok, true)
  assert.deepEqual(r.json.applied.map((x) => x.id), ['p2'])
  assert.equal(store.load().entries.find((e) => e.id === 'p1').line, '手写的')
  assert.equal(store.load().entries.find((e) => e.id === 'p2').line, '查天气用')

  // 没有 JSON 的对话：明确报错
  sum.eventsHandler = async () => ({
    records: [
      {
        type: 'event',
        event: {
          type: 'assistant/message',
          seq: 1,
          data: { message: { content: [{ type: 'text', text: '就是随便聊聊，没有代码块' }] } },
        },
      },
    ],
    cursor: 1,
    hasMore: false,
  })
  r = await callRoute(routes, '/dsh-carpool/summarize/import', { body: { sessionId: 's-old' } })
  assert.equal(r.json.ok, false)
  assert.match(r.json.error, /JSON/)
}))

test('接口：一键清空插件条目 —— 只删 plugin 来源，本地保留，并清掉对话范围里的引用', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([
    entry({ id: 'p1', name: '插件一', line: '一句话' }),
    entry({ id: 'p2', name: '插件二', line: '' }),
    entry({ id: 'l1', source: 'local', name: '本地', line: '本地句子' }),
  ])
  const bundles = [
    { name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } },
    { name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } },
  ]
  const { ctx, routes } = makeFakeCtx({ bundles })
  apply(ctx)
  await tick()
  await callRoute(routes, '/dsh-carpool/scope/save', {
    body: { sessionId: 's-1', scope: { mode: 'selected', entryIds: ['p1', 'l1'] } },
  })
  let r = await callRoute(routes, '/dsh-carpool/entries/clear-plugins', { body: {} })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.removed, 2)
  assert.deepEqual(r.json.entries.map((e) => e.id), ['l1'])
  assert.equal(store.load().entries.length, 1)
  assert.equal(store.load().entries[0].source, 'local')
  const scopes = createStore(dir).loadScopes().scopes
  assert.deepEqual(scopes['s-1'].entryIds, ['l1'])
  // 再清一次：没有插件条目了也不报错
  r = await callRoute(routes, '/dsh-carpool/entries/clear-plugins', { body: {} })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.removed, 0)
}))

test('未写一句话的插件默认不加入；手填一句或加入草稿会自动打开提醒开关', withTempEnv(async (dir) => {
  const store = createStore(dir)
  // 模拟旧数据：空句子却开着开关
  store.saveEntries([entry({ id: 'p1', name: '插件一', line: '', enabled: true })])
  const bundles = [{ name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } }]
  const { ctx, routes } = makeFakeCtx({ bundles })
  apply(ctx)
  await tick()
  // 启动扫描会把空句子的插件开关归为关（不算加入）
  let r = await callRoute(routes, '/dsh-carpool/state', { method: 'GET' })
  assert.equal(r.json.entries.find((e) => e.id === 'p1').enabled, false)

  // 直接给插件填一句 → 自动加入并打开开关
  r = await callRoute(routes, '/dsh-carpool/entry/save', { body: { id: 'p1', line: '写上一句话' } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.entry.line, '写上一句话')
  assert.equal(r.json.entry.enabled, true)

  // 再关掉提醒开关：正常停用；再改句子不会偷偷又打开
  r = await callRoute(routes, '/dsh-carpool/entry/save', { body: { id: 'p1', enabled: false } })
  assert.equal(r.json.entry.enabled, false)
  r = await callRoute(routes, '/dsh-carpool/entry/save', { body: { id: 'p1', line: '改一下句子' } })
  assert.equal(r.json.entry.enabled, false)
}))

test('很久没聊的对话突然开口：时间过了冷却就会搭一段（全靠开口那一刻现算，没有后台定时器）', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([
    entry({ id: 'p1', name: '插件一', line: '句子一', cooldownMin: 1440 }),
    entry({ id: 'p2', name: '插件二', line: '句子二', cooldownMin: 300 }),
  ])
  const bundles = [
    { name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } },
    { name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } },
  ]
  // 预置：旧对话 s-old 上次提醒是在 3 天前（p1 才 2 小时前，还在冷却）
  const now = Date.now()
  store.saveScopes({
    scopes: {},
    states: {
      's-old': {
        p1: { lastNotifiedAt: now - 2 * HOUR, inCycle: false },
        p2: { lastNotifiedAt: now - 72 * HOUR, inCycle: false },
      },
    },
  })
  const { ctx, hooks, routes } = makeFakeCtx({ bundles })
  apply(ctx)
  await tick()
  const preStep = hooks.get('agent/pre-step')
  const userMsg = { id: 'u1', role: 'user', content: [{ type: 'text', text: '好久不见，突然想问你个事' }], source: { kind: 'user' } }
  const enter = async () => ({ kind: 'enter', messages: [userMsg] })
  const say = (sid) => preStep({ agent: { session: { id: sid } }, messages: [userMsg], step: 1 }, enter)

  // 1) 旧对话突然开口 → p2 因为过了 5 小时冷却，被搭上一段
  let d = await say('s-old')
  assert.equal(d.messages.length, 2)
  assert.equal(d.messages[1].content[0].text, '【顺风车】插件二：句子二\n（需要才用，不必回应）')
  // p1 还在自己的冷却里，不跟着搭
  assert.ok(!d.messages[1].content[0].text.includes('句子一'))
  // 这个对话的计时已经更新为刚才
  const st = createStore(dir).loadScopes().states['s-old']
  assert.ok(now - 5000 <= st.p2.lastNotifiedAt && st.p2.lastNotifiedAt <= Date.now())
  assert.equal(st.p1.lastNotifiedAt, now - 2 * HOUR)

  // 2) 紧接着再说一句 → 刚提醒过，冷却内不再搭
  d = await say('s-old')
  assert.equal(d.messages.length, 1)

  // 3) 全新对话第一次开口 → 它自己没提醒记录，按「没提过」算，直接搭一条
  d = await say('s-new')
  assert.equal(d.messages.length, 2)
  assert.equal(d.messages[1].content[0].text, '【顺风车】插件一：句子一\n（需要才用，不必回应）')

  // 4) 全局改成「全部」：旧对话 3 天后再开口，两条都过了冷却 → 一次搭全
  store.saveScopes({
    scopes: {},
    states: {
      's-old': {
        p1: { lastNotifiedAt: now - 80 * HOUR, inCycle: false },
        p2: { lastNotifiedAt: now - 80 * HOUR, inCycle: false },
      },
    },
  })
  const { ctx: ctx2, hooks: hooks2, routes: routes2 } = makeFakeCtx({ bundles })
  apply(ctx2)
  await tick()
  await callRoute(routes2, '/dsh-carpool/settings', { body: { settings: { mode: 'all' } } })
  d = await hooks2.get('agent/pre-step')({ agent: { session: { id: 's-old' } }, messages: [userMsg], step: 1 }, enter)
  assert.equal(d.messages.length, 2)
  const txt = d.messages[1].content[0].text
  assert.ok(txt.includes('插件一：句子一'))
  assert.ok(txt.includes('插件二：句子二'))
  assert.equal(txt.endsWith('（需要才用，不必回应）'), true)
}))

test('设置：pickN / maxPerShot 不再封顶 5（14 个条目想填 7 也能存）', withTempEnv(async (dir) => {
  const { ctx, routes } = makeFakeCtx({ bundles: [] })
  apply(ctx)
  await tick()
  let r = await callRoute(routes, '/dsh-carpool/settings', { body: { settings: { mode: 'round', pickN: 7, maxPerShot: 9 } } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.settings.pickN, 7)
  assert.equal(r.json.settings.maxPerShot, 9)
  assert.equal(createStore(dir).load().settings.pickN, 7)
  // 整条链路上真能一次提 7 条：14 个到点条目 + 轮流 pickN=7
  const list = Array.from({ length: 14 }, (_, i) => entry({ id: `p${i + 1}`, source: 'local', name: `本地${i + 1}`, line: `句子${i + 1}` }))
  createStore(dir).saveEntries(list)
  const { ctx: ctx2, hooks } = makeFakeCtx({ bundles: [], noSessionController: true })
  apply(ctx2)
  await tick()
  const userMsg = { id: 'u1', role: 'user', content: [{ type: 'text', text: 'hi' }], source: { kind: 'user' } }
  const decision = await hooks.get('agent/pre-step')(
    { agent: { session: { id: 's-14' } }, messages: [userMsg], step: 1 },
    async () => ({ kind: 'enter', messages: [userMsg] }),
  )
  const text = decision.messages[1].content[0].text
  const rows = text.split('\n').filter((l) => l.includes('：'))
  assert.equal(rows.length, 7, '游 pickN=7 应一次捎 7 条，而不是被卡在 5 条')
}))

test('复制条目：同一插件复制成新的本地卡片（新 id、可改），名字自动避重；原条目不动', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([
    entry({ id: 'p1', name: '插件一', line: '插件一的句子', cooldownMin: 720 }),
    entry({ id: 'p2', name: '空插件', line: '', enabled: false }),
  ])
  const bundles = [
    { name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } },
    { name: 'p2', installed: true, availability: 'profile', meta: { title: '空插件' } },
  ]
  const { ctx, routes } = makeFakeCtx({ bundles })
  apply(ctx)
  await tick()

  let r = await callRoute(routes, '/dsh-carpool/entry/duplicate', { body: { id: 'p1' } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.entry.source, 'local')
  assert.notEqual(r.json.entry.id, 'p1')
  assert.equal(r.json.entry.name, '插件一（副本）')
  assert.equal(r.json.entry.line, '插件一的句子')
  assert.equal(r.json.entry.cooldownMin, 720)
  assert.equal(r.json.entry.enabled, true)
  assert.equal(r.json.entry.lastNotifiedAt, null)
  // 原条目一字未动；新卡片紧跟在原条目后面
  assert.equal(r.json.entries.find((e) => e.id === 'p1').line, '插件一的句子')
  assert.equal(r.json.entries.findIndex((e) => e.id === 'p1') + 1, r.json.entries.findIndex((e) => e.id === r.json.entry.id))
  // 再复制一次 → 副本 2
  r = await callRoute(routes, '/dsh-carpool/entry/duplicate', { body: { id: 'p1' } })
  assert.equal(r.json.entry.name, '插件一（副本 2）')
  assert.equal(store.load().entries.filter((e) => e.id === 'p1').length, 1)
  // 空句子的插件复制出来保持关着、没有一句话
  r = await callRoute(routes, '/dsh-carpool/entry/duplicate', { body: { id: 'p2' } })
  assert.equal(r.json.entry.line, '')
  assert.equal(r.json.entry.enabled, false)
  // 不存在的 id
  r = await callRoute(routes, '/dsh-carpool/entry/duplicate', { body: { id: 'nope' } })
  assert.equal(r.json.ok, false)
}))

test('读取插件完整说明：拼上 description + README；本地条目/找不到目录明确报错', withTempEnv(async (dir) => {
  const dshHome = mkdtempSync(join(tmpdir(), 'carpool-home-'))
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = dshHome
  try {
    const pdir = join(dshHome, 'profiles', 'desktop', 'node_modules', 'plugin-doc')
    mkdirSync(pdir, { recursive: true })
    writeFileSync(join(pdir, 'package.json'), JSON.stringify({ name: 'plugin-doc', version: '1.2.3', description: '会读整个说明的示例插件' }), 'utf8')
    writeFileSync(join(pdir, 'README.md'), '# 插件说明\n\n## 怎么用\n把整份说明写进一句话里，一天提醒一次。\n', 'utf8')
    const store = createStore(dir)
    store.saveEntries([
      entry({ id: 'plugin-doc', name: '示例插件', line: '简短的一句话' }),
      entry({ id: 'no-dir-plugin', name: '没目录的插件', line: '句子' }),
      entry({ id: 'l1', source: 'local', name: '本地模板', line: '本地句子' }),
    ])
    const bundles = [
      { name: 'plugin-doc', installed: true, availability: 'profile', meta: { title: '示例插件' } },
      { name: 'no-dir-plugin', installed: true, availability: 'profile', meta: { title: '没目录的插件' } },
    ]
    const { ctx, routes } = makeFakeCtx({ bundles })
    apply(ctx)
    await tick()

    let r = await callRoute(routes, '/dsh-carpool/entry/docs', { body: { id: 'plugin-doc' } })
    assert.equal(r.json.ok, true)
    assert.equal(r.json.file, 'README.md')
    assert.match(r.json.text, /^# 示例插件/)
    assert.match(r.json.text, /会读整个说明的示例插件/)
    assert.match(r.json.text, /把整份说明写进一句话里/)

    r = await callRoute(routes, '/dsh-carpool/entry/docs', { body: { id: 'l1' } })
    assert.equal(r.json.ok, false)
    assert.match(r.json.error, /来自插件/)

    r = await callRoute(routes, '/dsh-carpool/entry/docs', { body: { id: 'no-dir-plugin' } })
    assert.equal(r.json.ok, false)
    assert.match(r.json.error, /找不到/)

    r = await callRoute(routes, '/dsh-carpool/entry/docs', { body: { id: 'nope' } })
    assert.equal(r.json.ok, false)
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
    rmSync(dshHome, { recursive: true, force: true })
  }
}))

// ---------- AI记 ----------

test('AI记：开启 → 补入口条目 + 注册 ai_note 工具；工具能记/去重；关闭 → 摘工具；入口不可关/删', withTempEnv(async (dir) => {
  const store = createStore(dir)
  const { ctx, routes, hooks, registeredTools } = makeFakeCtx({ bundles: [] })
  apply(ctx)
  await tick()

  // 1) 默认关闭：没有入口条目、没有工具
  let r = await callRoute(routes, '/dsh-carpool/state', { method: 'GET' })
  assert.equal(r.json.settings.aiNote.enabled, false)
  assert.equal(r.json.entries.some((e) => e.id === 'ai-note-hub'), false)
  assert.equal(registeredTools.has('ai_note'), false)

  // 2) 开启：入口条目自动补上（默认 72 小时）、工具注册成功
  r = await callRoute(routes, '/dsh-carpool/ainote/enable', { body: { enabled: true } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.settings.aiNote.enabled, true)
  const hub = r.json.entries.find((e) => e.id === 'ai-note-hub')
  assert.ok(hub, '开启后应有「AI记」入口条目')
  assert.equal(hub.source, 'ai')
  assert.equal(hub.name, 'AI记')
  assert.equal(hub.enabled, true, '入口默认打开且锁死')
  assert.equal(hub.cooldownMin, 4320, '默认 72 小时')
  assert.ok(hub.line.includes('ai_note'), '入口一句话告诉模型怎么记')
  assert.equal(registeredTools.has('ai_note'), true, '工具应已注册')

  // 3) 工具能记；同一句话去重；空句子拒收；冷却自定义被夹进 1–720
  const tool = registeredTools.get('ai_note')
  const said1 = await tool.execute({ note: '周五下班前把报告发出去', schedule: 'time', hours: 48, duration: 'longterm' })
  assert.ok(said1.includes('已记下'), said1)
  assert.ok(said1.includes('2 天'), '返回值如实报告设置的间隔（48 小时=2 天）')
  const said2 = await tool.execute({ note: '周五下班前把报告发出去', schedule: 'time', hours: 48, duration: 'longterm' })
  assert.ok(said2.includes('已经记过'), '重复记要拒绝')
  const said3 = await tool.execute({ note: '   ', schedule: 'time', hours: 48, duration: 'longterm' })
  assert.ok(said3.includes('没记上'), '空句子拒收')
  const said4 = await tool.execute({ note: '每周复盘一次', schedule: 'time', hours: 0, duration: 'longterm' })
  assert.ok(said4.includes('明确的小时数'), 'time 不给 hours 拒收（不许含糊用默认值）')
  const said4b = await tool.execute({ note: '每周复盘一次', duration: 'longterm' })
  assert.ok(said4b.includes('触发方式'), '不给 schedule 拒收')
  // 防「借道注入」：超长、持续性指令都拒收
  const said5 = await tool.execute({ note: '长'.repeat(61), schedule: 'time', hours: 24, duration: 'longterm' })
  assert.ok(said5.includes('60 字'), '超 60 字拒收')
  const said6 = await tool.execute({ note: '以后每次开会都先调天气插件', schedule: 'time', hours: 24, duration: 'longterm' })
  assert.ok(said6.includes('持续性指令'), '持续性指令拒收')
  const saved = store.load().entries
  assert.equal(saved.filter((e) => e.source === 'ai').length, 2, '入口 + 一条备忘（hours:0 与不给 schedule 的按新合同拒收）')
  assert.ok(saved.some((e) => e.cooldownMin === 2880))

  // 4) 入口条目不可关、不可删
  r = await callRoute(routes, '/dsh-carpool/entry/save', { body: { id: 'ai-note-hub', enabled: false } })
  assert.equal(r.json.ok, false)
  assert.ok(r.json.error.includes('不能关'))
  r = await callRoute(routes, '/dsh-carpool/entry/delete', { body: { id: 'ai-note-hub' } })
  assert.equal(r.json.ok, false)
  assert.ok(r.json.error.includes('不能删'))
  // 备忘可以暂停、可以删
  const noteId = saved.find((e) => e.source === 'ai' && e.id !== 'ai-note-hub').id
  r = await callRoute(routes, '/dsh-carpool/entry/save', { body: { id: noteId, enabled: false } })
  assert.equal(r.json.ok, true)
  r = await callRoute(routes, '/dsh-carpool/entry/delete', { body: { id: noteId } })
  assert.equal(r.json.ok, true)

  // 5) 关闭：工具摘掉、入口和备忘保留
  r = await callRoute(routes, '/dsh-carpool/ainote/enable', { body: { enabled: false } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.settings.aiNote.enabled, false)
  assert.equal(registeredTools.has('ai_note'), false, '工具应已卸载')
  assert.equal(r.json.entries.some((e) => e.id === 'ai-note-hub'), true, '条目保留')

  // 6) 关闭状态下再调工具：已注册对象还能调，但得写不进去？——工具已卸载，这里只验证再开启会重新注册
  r = await callRoute(routes, '/dsh-carpool/ainote/enable', { body: { enabled: true } })
  assert.equal(registeredTools.has('ai_note'), true, '再开启会重新注册工具')
  assert.equal(r.json.entries.filter((e) => e.id === 'ai-note-hub').length, 1, '入口不重复补')
}))

test('AI记：关闭时不注入任何 ai 来源条目；开着且到点才随正常提醒捎上', withTempEnv(async (dir) => {
  const store = createStore(dir)
  // 预置：入口 + 一条备忘（都到点），AI记开着
  store.saveEntries([
    { id: 'ai-note-hub', source: 'ai', name: 'AI记', line: '你有AI记：调 ai_note 工具记下想提醒自己的事，顺风车会按时递给你。', enabled: true, cooldownH: 72, lastNotifiedAt: null, inCycle: false, missing: false },
    { id: 'ai-note-1', source: 'ai', name: 'AI记', line: '周五下班前把报告发出去', enabled: true, cooldownH: 72, lastNotifiedAt: null, inCycle: false, missing: false },
    { id: 'p1', source: 'plugin', name: '插件一', line: '插件一能干啥', enabled: true, cooldownH: 24, lastNotifiedAt: null, inCycle: false, missing: false },
  ])
  store.saveSettings({ mode: 'round', pickN: 1, maxPerShot: 5, aiNote: { enabled: false } })

  const { ctx, routes, hooks } = makeFakeCtx({ bundles: [{ name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } }] })
  apply(ctx)
  await tick()
  const preStep = hooks.get('agent/pre-step')
  const userMsg = { id: 'u1', role: 'user', content: [{ type: 'text', text: '你好' }], source: { kind: 'user' } }

  // 关闭：AI记条目一条都不参与，只有插件条目
  let d = await preStep({ messages: [userMsg], step: 1 }, async () => ({ kind: 'enter', messages: [userMsg] }))
  assert.equal(d.messages.length, 2)
  assert.ok(d.messages[1].content[0].text.includes('插件一'))
  assert.ok(!d.messages[1].content[0].text.includes('AI记'))

  // 开启：入口和备忘按轮流口径参与提醒（每轮 1 条，最久没提的先）
  await callRoute(routes, '/dsh-carpool/ainote/enable', { body: { enabled: true } })
  d = await preStep({ messages: [userMsg], step: 1 }, async () => ({ kind: 'enter', messages: [userMsg] }))
  assert.equal(d.messages.length, 2)
  const text = d.messages[1].content[0].text
  assert.ok(text.startsWith('【顺风车】') || text.startsWith('【顺风车·AI记】'), text)
  assert.ok(
    text.includes('你有AI记') || text.includes('周五下班前把报告发出去'),
    '应该捎上 AI记入口或某条备忘',
  )
}))

test('AI记：一键清空备忘（入口保留）；注入文本 AI 条目带【顺风车·AI记】头', withTempEnv(async (dir) => {
  const { ctx, routes, hooks, registeredTools } = makeFakeCtx({ bundles: [] })
  apply(ctx)
  await tick()
  await callRoute(routes, '/dsh-carpool/ainote/enable', { body: { enabled: true } })
  const tool = registeredTools.get('ai_note')
  await tool.execute({ note: '周五下班前把报告发出去', schedule: 'time', hours: 48, duration: 'longterm' })
  await tool.execute({ note: '下周一复盘部署流程', schedule: 'interval', intervalMsgs: 5, fallbackHours: 24, duration: 'longterm' })

  // 清空：备忘没了，入口保留，再清一次 removed=0
  let r = await callRoute(routes, '/dsh-carpool/entries/clear-ai', { body: {} })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.removed, 2)
  assert.equal(r.json.entries.some((e) => e.id === 'ai-note-hub'), true, '入口保留')
  assert.equal(r.json.entries.filter((e) => e.source === 'ai' && e.id !== 'ai-note-hub').length, 0)
  r = await callRoute(routes, '/dsh-carpool/entries/clear-ai', { body: {} })
  assert.equal(r.json.removed, 0)

  // 入口条目注入时带 AI 专属头
  const hub = (await callRoute(routes, '/dsh-carpool/state', { method: 'GET' })).json.entries.find((e) => e.id === 'ai-note-hub')
  const preStep = hooks.get('agent/pre-step')
  const userMsg = { id: 'u1', role: 'user', content: [{ type: 'text', text: '你好' }], source: { kind: 'user' } }
  const d = await preStep({ messages: [userMsg], step: 1 }, async () => ({ kind: 'enter', messages: [userMsg] }))
  const text = d.messages[1].content[0].text
  assert.ok(text.startsWith('【顺风车·AI记】'), `AI 条目应带专属头：${text}`)
  assert.ok(text.includes('你有AI记'))
}))

// ---------- 手填草稿（免费通道） ----------

test('手填草稿：/drafts/manual 生成→替换→apply 走 jobId 匹配；已有句子的写成覆盖草稿；空句子/未知 id 拒收', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([
    entry({ id: 'p1', name: '插件一', line: '' }),
    entry({ id: 'p2', name: '插件二', line: '已有句子' }),
  ])
  const { ctx, routes } = makeFakeCtx({ bundles: [
    { name: 'p1', installed: true, availability: 'profile', meta: { title: '插件一' } },
    { name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } },
  ] })
  apply(ctx)
  await tick()

  // 空 items 直接拒绝
  let r = await callRoute(routes, '/dsh-carpool/drafts/manual', { body: { items: [] } })
  assert.equal(r.json.ok, false)

  // 正常生成 + 已写入的写成覆盖草稿（oldLine 带原句）+ 未知 id 跳过 + 空句子跳过
  r = await callRoute(routes, '/dsh-carpool/drafts/manual', { body: { items: [
    { id: 'p1', line: '自己写的一句话' },
    { id: 'p2', line: '想覆盖已写的' },
    { id: 'nope', line: 'x' },
    { id: 'p1', line: '   ' },
  ] } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.draft.source, 'manual')
  assert.equal(r.json.draft.drafts.length, 2, 'p1（空）+ p2（覆盖）')
  const dP1 = r.json.draft.drafts.find((d) => d.id === 'p1')
  const dP2 = r.json.draft.drafts.find((d) => d.id === 'p2')
  assert.equal(dP1.line, '自己写的一句话')
  assert.equal(dP1.oldLine, '')
  assert.equal(dP2.line, '想覆盖已写的')
  assert.equal(dP2.oldLine, '已有句子', '覆盖草稿带上原句')
  assert.ok(dP2.note.includes('覆盖'))
  assert.equal(store.loadDrafts().drafts.length, 2)

  // 再生成一次 → 替换旧草稿（一次只留一份）
  r = await callRoute(routes, '/dsh-carpool/drafts/manual', { body: { items: [{ id: 'p1', line: '第二次手填' }] } })
  assert.equal(r.json.draft.drafts[0].line, '第二次手填')

  // jobId 匹配手动草稿 id → apply（rewriteAll=false）正常写 p1；p2 的覆盖草稿要 rewriteAll 才动
  const jobId = r.json.draft.id
  r = await callRoute(routes, '/dsh-carpool/summarize/apply', { body: { jobId, drafts: [{ id: 'p1', line: '第二次手填' }] } })
  assert.equal(r.json.ok, true)
  const saved = store.load().entries.find((e) => e.id === 'p1')
  assert.equal(saved.line, '第二次手填')
  assert.equal(saved.enabled, true)
  assert.equal(store.loadDrafts(), null, '草稿箱扣空清空')

  // 覆盖链路：p2 手填覆盖草稿 + rewriteAll → 原句被替换
  r = await callRoute(routes, '/dsh-carpool/drafts/manual', { body: { items: [{ id: 'p2', line: '覆盖后的新句子' }] } })
  const jobId2 = r.json.draft.id
  r = await callRoute(routes, '/dsh-carpool/summarize/apply', { body: { jobId: jobId2, drafts: [{ id: 'p2', line: '覆盖后的新句子' }], rewriteAll: true } })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.applied.length, 1, 'rewriteAll 下覆盖草稿生效')
  assert.equal(store.load().entries.find((e) => e.id === 'p2').line, '覆盖后的新句子')
}))

test('一键概括：ids/style/localExtras 透传进提示词；混合模式把草稿箱里的手填草稿并进同一份', withTempEnv(async (dir) => {
  const store = createStore(dir)
  store.saveEntries([
    entry({ id: 'p2', name: '插件二', line: '' }),
    entry({ id: 'l1', source: 'local', name: 'RVC', line: '' }),
    entry({ id: 'l2', source: 'local', name: '配音脚本', line: '' }),
  ])
  const bundles = [{ name: 'p2', installed: true, availability: 'profile', meta: { title: '插件二' } }]
  const sessions = [{ sessionId: 's-real', blank: false, running: false, updatedAt: 5 }]
  const { ctx, routes, sum } = makeFakeCtx({
    bundles,
    sessions,
    titles: { 's-real': '面试复盘' },
    sum: {
      stateResult: { cursor: 10, active: true, running: false },
      waitHandler: async () => ({
        reason: 'idle',
        state: { cursor: 12 },
        output: { records: [replyRecord(12, '好：\n' + jsonFence({ p2: '查天气用的插件' }))] },
      }),
    },
  })
  apply(ctx)
  await tick()

  // 混合模式前置：用户先把「自己填」的 l2 存进了草稿箱（manual 来源）
  let r = await callRoute(routes, '/dsh-carpool/drafts/manual', {
    body: { items: [{ id: 'l2', line: '我自己的配音脚本目录' }] },
  })
  assert.equal(r.json.ok, true)

  // start：只概括 p2（插件）和 l1（本地）；自定义概括要求；l1 带补充信息
  r = await callRoute(routes, '/dsh-carpool/summarize/start', {
    body: {
      sessionId: 's-real',
      newSession: false,
      ids: ['p2', 'l1'],
      style: '不超过 40 字，更简略更简单，但要概括准。',
      localExtras: { l1: { command: 'rvc infer --help', path: '', unknown: false } },
    },
  })
  assert.equal(r.json.ok, true)
  assert.equal(r.json.count, 2)

  // 发出的消息：包含自定义要求、本地补充信息、l1 行；不包含 l2（用户自己填的）
  const sent = sum.promptCalls[0].content[0].text
  assert.match(sent, /不超过 40 字，更简略更简单，但要概括准。/)
  assert.match(sent, /命令行：rvc infer --help/)
  assert.match(sent, /本地能力/)
  assert.match(sent, /- l1 /)
  assert.match(sent, /- p2 /)
  assert.doesNotMatch(sent, /- l2 /)

  await tick()
  await tick()
  r = await fetchStatus(routes, r.json.jobId)
  assert.equal(r.json.status, 'done')
  // 草稿 = AI 写的 p2/l1 + 手填的 l2（同一份草稿，手填的没被冲掉）
  const ids = r.json.drafts.map((d) => d.id).sort()
  assert.deepEqual(ids, ['l1', 'l2', 'p2'])
  const l2 = r.json.drafts.find((d) => d.id === 'l2')
  assert.equal(l2.line, '我自己的配音脚本目录')
  const l1 = r.json.drafts.find((d) => d.id === 'l1')
  assert.equal(l1.line, '', 'AI 漏写的条目留空草稿（note 提示），由用户在草稿箱里补')
  // 落盘的草稿箱也是同一份
  const draft = store.loadDrafts()
  assert.equal(draft.drafts.length, 3)
}))
