// 设置页自测：用一点点“真”React（useState 真的存值、useEffect 按依赖跑）+ 假 fetch，
// 把设置页渲染成一棵普通对象树，再点按钮 / 改输入框，看页面反应和发给宿主的请求对不对。
// ⚠ 不装插件、不开浏览器、不连真 DSH。
// 运行：node --test tests/client.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'

// ---------- 捕获模块 ----------
let captured = null
globalThis.window = { __ModuleLoader__: { load: (o) => { captured = o } } }

// ---------- 假后端 ----------
const server = {
  settings: { mode: 'round', pickN: 1, maxPerShot: 5, aiNote: { enabled: false } },
  entries: [],
  calls: [],
  rescanInfo: { added: 0, missing: 0 },
  tryText: '【顺风车】天气查询：查天气\n（需要才用，不必回应）',
  sessions: [],
  summarize: { degrade: false, status: null, instruction: '', importResult: null, importError: '' },
  draft: null,
  scopes: {},
}
let nextId = 1

const demoSessions = [
  { sessionId: 's-1', title: 'OC 人物关系网 · 调试', updatedAt: 1700000300000, running: true, blank: false },
  { sessionId: 's-2', title: '面试复盘', updatedAt: 1700000200000, running: false, blank: false },
  { sessionId: 's-3', title: '', updatedAt: 1700000100000, running: false, blank: true },
]

function resetServer() {
  server.settings = { mode: 'round', pickN: 1, maxPerShot: 5, aiNote: { enabled: false } }
  server.entries = [
    { id: 'p1', source: 'plugin', name: '截图工具', line: '把截图里的字抠出来', enabled: true, cooldownMin: 1440, lastNotifiedAt: null, inCycle: false, missing: false },
    { id: 'p2', source: 'plugin', name: '天气查询', line: '', enabled: true, cooldownMin: 1440, lastNotifiedAt: null, inCycle: false, missing: false },
    { id: 'p3', source: 'plugin', name: '旧插件', line: '以前的本事', enabled: true, cooldownMin: 1440, lastNotifiedAt: 1700000000000, inCycle: false, missing: true },
    { id: 'l1', source: 'local', name: '周报模板', line: '', enabled: true, cooldownMin: 720, lastNotifiedAt: null, inCycle: false, missing: false },
  ]
  server.calls = []
  server.rescanInfo = { added: 0, missing: 0 }
  server.sessions = demoSessions
  server.summarize = { degrade: false, status: null, instruction: '', importResult: null, importError: '' }
  server.draft = null
  server.scopes = {}
  nextId = 1
}

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url)
  const method = opts.method || 'GET'
  const body = opts.body ? JSON.parse(opts.body) : null
  server.calls.push({ url: u, method, body })
  const reply = (obj) => ({ json: async () => obj })

  if (u === '/dsh-carpool/state') {
    return reply({ ok: true, settings: server.settings, entries: server.entries, dataDir: 'C:/x/carpool' })
  }
  if (u === '/dsh-carpool/settings' && method === 'POST') {
    server.settings = { ...server.settings, ...body.settings }
    return reply({ ok: true, settings: server.settings })
  }
  if (u === '/dsh-carpool/entry/save') {
    const e = server.entries.find((x) => x.id === body.id)
    if (!e) return reply({ ok: false, error: '找不到这个条目' })
    if (body.line !== undefined) {
      // 40 字只是软提醒：超了也照常存（真后端如此），不再拦
      const wasEmpty = !e.line.trim()
      e.line = String(body.line).trim()
      if (e.source === 'plugin' && wasEmpty && e.line && body.enabled === undefined) e.enabled = true
    }
    if (body.name !== undefined) e.name = body.name
    if (body.enabled !== undefined) e.enabled = body.enabled
    if (body.cooldownH !== undefined) e.cooldownMin = Math.min(43200, Math.max(1, Math.trunc(Number(body.cooldownH) * 60)))
    if (body.cooldownMin !== undefined) e.cooldownMin = Math.min(43200, Math.max(1, Math.trunc(Number(body.cooldownMin))))
    if (body.trigger !== undefined) e.trigger = body.trigger === 'msg' ? 'msg' : 'time'
    if (body.intervalMsgs !== undefined) e.intervalMsgs = Math.min(999, Math.max(1, Math.trunc(Number(body.intervalMsgs))))
    if (body.fallbackMin !== undefined) e.fallbackMin = Math.min(43200, Math.max(0, Math.trunc(Number(body.fallbackMin))))
    if (body.once !== undefined) e.once = !!body.once
    if (body.command !== undefined && e.source === 'local') e.command = String(body.command).replace(/\s+/g, ' ').trim()
    if (body.path !== undefined && e.source === 'local') e.path = String(body.path).trim()
    return reply({ ok: true, entries: server.entries, entry: e })
  }
  if (u === '/dsh-carpool/entry/create') {
    const line = String(body.line || '').trim()
    const e = {
      id: 'local-' + nextId++,
      source: 'local',
      name: body.name,
      line,
      enabled: !!line,
      cooldownMin: Math.round((Number(body.cooldownH) || 24) * 60),
      lastNotifiedAt: null,
      inCycle: false,
      missing: false,
    }
    server.entries.push(e)
    return reply({ ok: true, entries: server.entries, entry: e })
  }
  if (u === '/dsh-carpool/ainote/enable' && method === 'POST') {
    const want = body.enabled === true
    if (want && !server.entries.some((x) => x.id === 'ai-note-hub')) {
      server.entries = server.entries.concat([{
        id: 'ai-note-hub', source: 'ai', name: 'AI记',
        line: '你有AI记：调 ai_note 工具记下想提醒自己的事，顺风车会按时递给你。',
        enabled: true, cooldownH: 72, lastNotifiedAt: null, inCycle: false, missing: false,
      }])
    }
    server.settings = { ...server.settings, aiNote: { enabled: want } }
    return reply({ ok: true, settings: server.settings, entries: server.entries })
  }
  if (u === '/dsh-carpool/entries/clear-ai' && method === 'POST') {
    const removedAi = server.entries.filter((x) => x.source === 'ai' && x.id !== 'ai-note-hub')
    server.entries = server.entries.filter((x) => !(x.source === 'ai' && x.id !== 'ai-note-hub'))
    return reply({ ok: true, entries: server.entries, removed: removedAi.length })
  }
  if (u === '/dsh-carpool/entry/delete') {
    if (body.id === 'ai-note-hub') return reply({ ok: false, error: '「AI记」入口不能删；要停就关掉整个 AI记' })
    server.entries = server.entries.filter((x) => x.id !== body.id)
    return reply({ ok: true, entries: server.entries })
  }
  if (u === '/dsh-carpool/entry/duplicate') {
    const src = server.entries.find((x) => x.id === body.id)
    if (!src) return reply({ ok: false, error: '找不到这个条目' })
    let name = src.name + '（副本）'
    let n = 2
    while (server.entries.some((x) => x.name === name)) name = `${src.name}（副本${n++}）`
    const copy = {
      id: 'copy-' + nextId++,
      source: 'local',
      name,
      line: src.line,
      enabled: src.enabled,
      cooldownH: src.cooldownH,
      lastNotifiedAt: null,
      inCycle: false,
      missing: false,
    }
    const at = server.entries.indexOf(src)
    server.entries.splice(at + 1, 0, copy)
    return reply({ ok: true, entries: server.entries, entry: copy })
  }
  if (u === '/dsh-carpool/entry/docs') {
    const e = server.entries.find((x) => x.id === body.id)
    if (!e || e.source !== 'plugin') return reply({ ok: false, error: '只有来自插件的条目才有完整说明' })
    return reply({ ok: true, text: `# ${e.name}\n\n这是 ${e.name} 的 README 全文，教你装好之后怎么用。`, file: 'README.md' })
  }
  if (u === '/dsh-carpool/rescan') {
    return reply({ ok: true, entries: server.entries, ...server.rescanInfo })
  }
  if (u === '/dsh-carpool/entries/clear-plugins') {
    const before = server.entries.length
    server.entries = server.entries.filter((e) => e.source !== 'plugin')
    return reply({ ok: true, entries: server.entries, removed: before - server.entries.length })
  }
  if (u === '/dsh-carpool/sessions') {
    return reply({ ok: true, items: server.sessions })
  }
  if (u === '/dsh-carpool/try') {
    if (!body.id) return reply({ ok: false, error: '找不到这个条目' })
    if (!body.sessionId) return reply({ ok: false, error: '先选一条对话，再试' })
    if (!server.sessions.some((x) => x.sessionId === body.sessionId)) {
      return reply({ ok: false, error: '打不开那条对话：no such session' })
    }
    return reply({ ok: true, sessionId: body.sessionId, text: server.tryText })
  }
  if (u === '/dsh-carpool/summarize/start') {
    if (server.summarize.degrade) {
      return reply({
        ok: false,
        degraded: true,
        error: '当前 DSH 没有会话发送/读取接口（sessionController.prompt / wait），发不出去；可以复制下面的指令自己去对话里贴。',
        instruction: server.summarize.instruction || '请帮我写一句话（只读）',
      })
    }
    const isNew = body.newSession === true
    const target = server.sessions.find((s) => s.sessionId === body.sessionId)
    const title = isNew ? '顺风车 · 概括插件' : target ? (target.title || '（新对话 · 还没聊过）') : ''
    const n = server.entries.filter(
      (e) => e.source === 'plugin' && !e.missing && (body.rewriteAll === true || !String(e.line || '').trim()),
    ).length
    return reply({
      ok: true,
      jobId: 'job-1',
      sessionId: isNew ? 's-new' : body.sessionId,
      title,
      count: n,
      rewriteAll: body.rewriteAll === true,
    })
  }
  if (u === '/dsh-carpool/drafts') {
    return reply({ ok: true, draft: server.draft })
  }
  if (u === '/dsh-carpool/drafts/update') {
    if (!server.draft) return reply({ ok: false, error: '草稿箱是空的' })
    for (const d of body.drafts || []) {
      const hit = server.draft.drafts.find((x) => x.id === d.id)
      if (hit) hit.line = String(d.line || '').trim()
    }
    return reply({ ok: true, draft: server.draft })
  }
  if (u === '/dsh-carpool/drafts/manual' && method === 'POST') {
    const items = Array.isArray(body.items) ? body.items : []
    const mDrafts = []
    for (const it of items) {
      const e = server.entries.find((x) => x.id === it.id && (x.source === 'plugin' || x.source === 'local') && !x.missing)
      const line = String(it.line || '').replace(/\s+/g, ' ').trim()
      if (!e || !line) continue
      if (e.line.trim()) continue
      mDrafts.push({ id: e.id, name: e.name, oldLine: e.line, line, note: '' })
    }
    if (mDrafts.length === 0) return reply({ ok: false, error: '没有能写成草稿的条目' })
    const rec = {
      id: 'manual-' + (server.manualSeq = (server.manualSeq || 0) + 1),
      source: 'manual', sessionId: null, sessionTitle: '手动填写', rewriteAll: false,
      createdAt: Date.now(), updatedAt: Date.now(), drafts: mDrafts,
    }
    server.draft = rec
    return reply({ ok: true, draft: rec, drafts: mDrafts })
  }
  if (u === '/dsh-carpool/drafts/discard') {
    server.draft = null
    return reply({ ok: true, draft: null })
  }
  if (u === '/dsh-carpool/summarize/import') {
    if (server.summarize.importError) return reply({ ok: false, error: server.summarize.importError })
    const rec = server.summarize.importResult || {
      id: 'import-1',
      source: 'import',
      sessionId: body.sessionId,
      sessionTitle: '顺风车 · 概括插件',
      rewriteAll: false,
      drafts: [{ id: 'p2', name: '天气查询', oldLine: '', line: '从旧对话里导出的句子', note: '' }],
    }
    server.draft = rec
    return reply({ ok: true, draft: rec })
  }
  if (u === '/dsh-carpool/scopes') {
    return reply({ ok: true, scopes: server.scopes })
  }
  if (u === '/dsh-carpool/scope/save') {
    if (!body.sessionId) return reply({ ok: false, error: '缺对话 id' })
    if (body.scope && body.scope.mode === 'all') delete server.scopes[body.sessionId]
    else server.scopes[body.sessionId] = { mode: body.scope.mode, entryIds: body.scope.entryIds || [] }
    return reply({ ok: true, scopes: server.scopes })
  }
  if (u === '/dsh-carpool/scope/reset') {
    delete server.scopes[body.sessionId]
    return reply({ ok: true, scopes: server.scopes })
  }
  if (u.startsWith('/dsh-carpool/summarize/status')) {
    const st = server.summarize.status || { status: 'running', note: '' }
    if (st.status === 'done' && Array.isArray(st.drafts) && !('draft' in st)) {
      server.draft = {
        id: 'job-1',
        source: 'summarize',
        sessionId: 's-2',
        sessionTitle: '面试复盘',
        rewriteAll: false,
        updatedAt: 1,
        drafts: st.drafts.map((d) => ({ ...d })),
      }
      st.draft = server.draft
    }
    return reply({ ok: true, ...st })
  }
  if (u === '/dsh-carpool/summarize/apply') {
    const applied = []
    const rejected = []
    for (const d of body.drafts || []) {
      const text = String(d.line || '').trim()
      // 跟真后端一致：只有空句子才拒收；超 40 字放行（只是更费 token）
      if (!text) { rejected.push({ id: d.id, name: '', reason: '一句话是空的' }); continue }
      const e = server.entries.find((x) => x.id === d.id && (x.source === 'plugin' || x.source === 'local'))
      if (!e) continue
      if (body.rewriteAll !== true && e.line.trim()) continue
      e.line = text
      e.enabled = true
      applied.push({ id: e.id, name: e.name, line: e.line })
    }
    if (applied.length === 0) return reply({ ok: false, error: '一条都没写进去', entries: server.entries, draft: server.draft })
    if (server.draft && body.jobId === server.draft.id) {
      server.draft.drafts = server.draft.drafts.filter((x) => !applied.some((a) => a.id === x.id))
      if (server.draft.drafts.length === 0) server.draft = null
    }
    return reply({ ok: true, entries: server.entries, applied, skippedExisting: [], rejected, draft: server.draft })
  }
  if (u === '/dsh-carpool/summarize/discard') {
    return reply({ ok: true })
  }
  throw new Error('意外的请求：' + method + ' ' + u)
}

// ---------- 一点点“真”React ----------
const instances = new Map()
let currentInst = null
let dirty = false
let effectQueue = []
let cleanupQueue = []

const React = {
  createElement: (t, p, ...kids) => ({
    t,
    p: p || {},
    kids: kids.flat(9).filter((k) => k !== null && k !== undefined && k !== false && k !== true),
  }),
  useState: (init) => {
    const inst = currentInst
    const i = inst.idx++
    if (!(i in inst.hooks)) inst.hooks[i] = typeof init === 'function' ? init() : init
    return [
      inst.hooks[i],
      (v) => {
        const next = typeof v === 'function' ? v(inst.hooks[i]) : v
        if (!Object.is(next, inst.hooks[i])) {
          inst.hooks[i] = next
          dirty = true
        }
      },
    ]
  },
  useEffect: (fn, deps) => {
    const inst = currentInst
    const i = inst.idx++
    const prev = inst.hooks[i]
    const changed = !prev || !deps || !prev.deps || deps.some((d, k) => !Object.is(d, prev.deps[k]))
    if (changed) {
      if (prev && typeof prev.cleanup === 'function') cleanupQueue.push(prev.cleanup)
      inst.hooks[i] = { deps: deps || null, cleanup: undefined }
      effectQueue.push({ inst, fn, idx: i })
    }
  },
  useRef: (v) => {
    const inst = currentInst
    const i = inst.idx++
    if (!(i in inst.hooks)) inst.hooks[i] = { current: v }
    return inst.hooks[i]
  },
  useCallback: (fn) => fn,
}

function getInst(path) {
  let inst = instances.get(path)
  if (!inst) {
    inst = { hooks: [], idx: 0, path }
    instances.set(path, inst)
  }
  return inst
}

function renderNode(vnode, path) {
  if (vnode === null || vnode === undefined || vnode === false || vnode === true) return null
  if (typeof vnode === 'string' || typeof vnode === 'number') return String(vnode)
  if (Array.isArray(vnode)) {
    return vnode
      .map((v, i) => {
        const k = v && typeof v === 'object' && v.p && v.p.key !== undefined ? 'k:' + v.p.key : 'i:' + i
        return renderNode(v, path + '/' + k)
      })
      .filter((x) => x !== null)
  }
  if (typeof vnode.t === 'function') {
    const k = vnode.p && vnode.p.key !== undefined ? 'k:' + vnode.p.key : ''
    const p2 = path + '>' + (vnode.t.name || 'fn') + k
    const inst = getInst(p2)
    const prev = currentInst
    inst.idx = 0
    currentInst = inst
    const out = vnode.t({ ...(vnode.p || {}), children: vnode.kids })
    currentInst = prev
    return renderNode(out, p2)
  }
  return {
    t: vnode.t,
    p: vnode.p || {},
    kids: (vnode.kids || [])
      .map((k, i) => {
        const key = k && typeof k === 'object' && k.p && k.p.key !== undefined ? 'k:' + k.p.key : 'i:' + i
        return renderNode(k, path + '/' + key)
      })
      .filter((x) => x !== null),
  }
}

let Section = null
let tree = null

function runCleanups(queue) {
  for (const fn of queue) {
    try { fn() } catch { /* 忽略 */ }
  }
}

function cleanupAll() {
  runCleanups(cleanupQueue)
  cleanupQueue = []
  for (const inst of instances.values()) {
    for (const h of inst.hooks) {
      if (h && typeof h.cleanup === 'function') {
        try { h.cleanup() } catch { /* 忽略 */ }
        h.cleanup = undefined
      }
    }
  }
}

function renderApp() {
  for (let round = 0; round < 20; round++) {
    dirty = false
    effectQueue = []
    tree = renderNode(React.createElement(Section), 'root')
    const cleanups = cleanupQueue
    cleanupQueue = []
    runCleanups(cleanups)
    const q = effectQueue
    effectQueue = []
    for (const e of q) {
      const prev = currentInst
      currentInst = e.inst
      const ret = e.fn()
      if (typeof ret === 'function') {
        const hook = e.inst.hooks[e.idx]
        if (hook) hook.cleanup = ret
      }
      currentInst = prev
    }
    if (!dirty) break
  }
  return tree
}

const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
}

const settle = async () => {
  // 多转几圈：异步 fetch 回来后还会触发 effect / 再渲染
  for (let i = 0; i < 5; i++) {
    await flush()
    renderApp()
  }
  return tree
}

function fresh() {
  cleanupAll()
  resetServer()
  instances.clear()
  tree = null
  return renderApp()
}

// ---------- 树查询小工具 ----------
function walk(node, fn) {
  if (node === null || node === undefined) return
  if (Array.isArray(node)) {
    node.forEach((n) => walk(n, fn))
    return
  }
  if (typeof node === 'string') return
  fn(node)
  ;(node.kids || []).forEach((k) => walk(k, fn))
}
function textOf(node) {
  if (node === null || node === undefined) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(textOf).join('')
  return (node.kids || []).map(textOf).join('')
}
function findAll(pred) {
  const out = []
  walk(tree, (n) => {
    if (pred(n)) out.push(n)
  })
  return out
}
const treeText = () => textOf(tree)
const button = (label) => findAll((n) => n.t === 'button' && textOf(n).includes(label))[0]
const lineInputs = () =>
  findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('一句话：它能干嘛'))
const checkboxes = () => findAll((n) => n.t === 'input' && n.p.type === 'checkbox')
const numbers = () => findAll((n) => n.t === 'input' && n.p.type === 'number')

// 「复制完整说明」需要能写剪贴板：Node 22 的 navigator 是只读 getter，得用 defineProperty 换掉
const clipWritten = []
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    clipboard: {
      writeText: async (t) => { clipWritten.push(String(t)) },
    },
  },
})

async function clickNode(node) {
  assert.ok(node, '找不到要点的节点')
  await node.p.onClick({ preventDefault() {}, stopPropagation() {} })
}
async function click(label) {
  const b = button(label)
  assert.ok(b, `找不到按钮：${label}`)
  await clickNode(b)
}
function change(node, value) {
  assert.ok(node, '找不到要改的输入框')
  node.p.onChange({ target: { value }, preventDefault() {} })
}
const savedCalls = () => server.calls.filter((c) => c.url === '/dsh-carpool/entry/save')

// ---------- 加载客户端模块 ----------
await import(new URL('../lib/client.js', import.meta.url).href)
const exports = captured.factory((name) => {
  if (name === 'react') return React
  throw new Error('不该 require 这个：' + name)
})

// ========== 测试 ==========

test('模块 id / 只依赖 slots / 挂到 settings.section 且叫「顺风车」', () => {
  assert.equal(captured.id, 'dsh-carpool-memory')
  assert.deepEqual(exports.inject, ['slots'])
  let reg = null
  exports.apply({
    get: (n) =>
      n === 'slots'
        ? {
            inject: (name, cb) => {
              assert.equal(name, 'settings.section')
              cb()
            },
            register: (def, comp) => {
              reg = def
              Section = comp
              return () => {}
            },
          }
        : undefined,
  })
  assert.equal(reg.name, 'settings.section')
  assert.equal(reg.id, 'carpool')
  assert.equal(reg.label(), '顺风车')
  assert.equal(typeof Section, 'function')
  // 没有 slots 服务也不崩
  assert.doesNotThrow(() => exports.apply({ get: () => undefined }))
})

test('首次渲染「读取中…」，读到状态后出现两个标签页；只列已加入（有句子）的插件与本地', async () => {
  fresh()
  assert.ok(treeText().includes('读取中'))
  await settle()
  const t = treeText()
  assert.ok(t.includes('来自插件（2）'), 'p1、p3 有句子才列出来；p2 没句子不算加入')
  assert.ok(t.includes('本地（1）'), '应有 1 条本地条目')
  assert.ok(t.includes('截图工具'))
  assert.ok(t.includes('未安装'))
  assert.ok(t.includes('9/40'), '一句话计数应显示 9/40')
  assert.ok(!t.includes('天气查询'), '没写「一句话」的插件不占列表')
  assert.ok(t.includes('另有 1 个已安装插件还没加入'), '提示还有没加入的插件')
  assert.ok(t.indexOf('截图工具') < t.indexOf('旧插件'), '装着的在前，未安装的沉底')
  // 两个开关：装着的开着，未安装那个显示关着且点不了
  const boxes = checkboxes()
  assert.equal(boxes.length, 2)
  assert.equal(boxes[0].p.checked, true)
  assert.equal(boxes[1].p.checked, false)
  assert.equal(boxes[1].p.disabled, true)
  // 「试一次」：只有填了话且装着的「截图工具」能点
  const tries = findAll((n) => n.t === 'button' && textOf(n).includes('试一次'))
  assert.equal(tries.length, 2)
  assert.equal(tries.filter((b) => !b.p.disabled).length, 1)
  // 模式下拉：默认轮流，三个选项，三行说明
  const select = findAll((n) => n.t === 'select')[0]
  assert.equal(select.p.value, 'round')
  assert.equal(select.kids.length, 3)
  assert.ok(t.includes('轮流：') && t.includes('随机：') && t.includes('全部：'))
})

test('开关：点一下立刻保存 enabled=false，再渲染就是关的', async () => {
  fresh()
  await settle()
  await checkboxes()[0].p.onChange({ target: { checked: false } })
  await settle()
  assert.equal(savedCalls().length, 1)
  assert.deepEqual(savedCalls()[0].body, { id: 'p1', enabled: false })
  assert.equal(server.entries.find((e) => e.id === 'p1').enabled, false)
  assert.equal(checkboxes()[0].p.checked, false)
})

test('改一句话：失焦保存，计数跟着变；超 40 字不拦保存、只变红提醒（软提醒）', async () => {
  fresh()
  await settle()
  let inp = lineInputs()[0]
  assert.equal(inp.p.value, '把截图里的字抠出来')
  change(inp, '把截图里的文字抠出来')
  renderApp()
  assert.ok(treeText().includes('10/40'), '计数应是 10/40')
  inp = lineInputs()[0]
  await inp.p.onBlur({ target: inp })
  await settle()
  assert.equal(savedCalls().length, 1)
  assert.deepEqual(savedCalls()[0].body, { id: 'p1', line: '把截图里的文字抠出来' })
  assert.equal(server.entries.find((e) => e.id === 'p1').line, '把截图里的文字抠出来')
  assert.ok(treeText().includes('已保存 ✓'))

  // 超 40 字：输入框不再设 maxLength（软提醒）——这里硬塞 45 字，验证照样能保存、只是变红提醒
  const tooLong = '一'.repeat(45)
  change(lineInputs()[0], tooLong)
  renderApp()
  assert.ok(treeText().includes('45/40'), '计数应显示 45/40')
  inp = lineInputs()[0]
  await inp.p.onBlur({ target: inp })
  await settle()
  assert.equal(savedCalls().length, 2, '超字数也照常发保存请求（软提醒不拦）')
  assert.equal(server.entries.find((e) => e.id === 'p1').line, tooLong, '超长句子完整存进去，不截断')
  const t = treeText()
  assert.ok(t.includes('超过 40 字（45 字）：字数越多 token 花费越高；仍可保存，短一点更省。'), '变红提示费 token')

  // 再改回短的，红提示应消失
  change(lineInputs()[0], '短句')
  renderApp()
  assert.ok(!treeText().includes('字数越多 token 花费越高'), '改短后红提示消失')
})

test('冷却：分钟级输入，失焦按单位换算保存 cooldownMin', async () => {
  fresh()
  await settle()
  // numbers 顺序：pickN、maxPerShot、两行（time 模式）的冷却输入
  const nums = numbers()
  assert.equal(nums.length, 4)
  change(nums[2], '48')
  renderApp()
  const inp = numbers()[2]
  await inp.p.onBlur({ target: inp })
  await settle()
  assert.deepEqual(savedCalls()[0].body, { id: 'p1', cooldownMin: 2880 }, '48 小时 = 2880 分钟')
  assert.equal(server.entries.find((e) => e.id === 'p1').cooldownMin, 2880)
  // 单位切到分钟：显示值自动换算，再改 30 → 30 分钟
  const unitSelect = findAll((n) => n.t === 'select')[1]
  await unitSelect.p.onChange({ target: { value: 'm' } })
  renderApp()
  const inp2 = numbers()[2]
  assert.equal(inp2.p.value, 2880, '切单位后显示换算值')
  change(inp2, '30')
  renderApp()
  const inp3 = numbers()[2]
  await inp3.p.onBlur({ target: inp3 })
  await settle()
  assert.equal(server.entries.find((e) => e.id === 'p1').cooldownMin, 30, '30 分钟也能设了')
})

test('触发方式：切到「按消息间隔」出现间隔条数与兜底输入，可分别保存', async () => {
  fresh()
  await settle()
  const radios = findAll((n) => n.t === 'input' && n.p.type === 'radio' && String(n.p.name || '').startsWith('trig-p1'))
  assert.equal(radios.length, 2, '每条两个触发方式 radio')
  await radios[1].p.onChange({ target: { checked: true } })
  await settle()
  const trigCall = savedCalls().find((c) => c.body.trigger === 'msg')
  assert.ok(trigCall, '切换触发方式立即保存')
  // UI 出现间隔条数与兜底输入：pickN、maxPerShot、p1 msgCount、p1 fbVal、p3 冷却 = 5
  const nums = numbers()
  assert.equal(nums.length, 5)
  change(nums[2], '2')
  renderApp()
  await numbers()[2].p.onBlur({ target: numbers()[2] })
  await settle()
  assert.equal(server.entries.find((e) => e.id === 'p1').intervalMsgs, 2)
  change(nums[3], '1')
  renderApp()
  await numbers()[3].p.onBlur({ target: numbers()[3] })
  await settle()
  assert.equal(server.entries.find((e) => e.id === 'p1').fallbackMin, 60, '兜底 1 小时 = 60 分钟（默认单位小时）')
})


test('全局设置：切模式 / 改条数 立刻保存；「全部」模式下每次几条变灰', async () => {
  fresh()
  await settle()
  const select = findAll((n) => n.t === 'select')[0]
  await select.p.onChange({ target: { value: 'random' } })
  await settle()
  assert.deepEqual(server.settings, { mode: 'random', pickN: 1, maxPerShot: 5, aiNote: { enabled: false } })
  assert.ok(treeText().includes('设置已保存 ✓'))

  // 改「每次提醒几条」为 3
  change(numbers()[0], '3')
  await settle()
  assert.deepEqual(server.settings, { mode: 'random', pickN: 3, maxPerShot: 5, aiNote: { enabled: false } })

  // 不设上限：想填几条填几条，输入框不再带 max（后端只留 999 防呆）
  assert.equal(numbers()[0].p.max, undefined, '「每次提醒几条」不该再有条目数上限')
  assert.equal(numbers()[1].p.max, undefined, '「单次最多几条」不该再有条目数上限')
  change(numbers()[0], '99')
  await settle()
  assert.equal(server.settings.pickN, 99, '99 照存——条数不设上限')
  const before = JSON.stringify(server.settings)
  change(numbers()[1], '0')
  await settle()
  assert.equal(JSON.stringify(server.settings), before, '0 不该保存')
  change(numbers()[1], 'abc')
  await settle()
  assert.equal(JSON.stringify(server.settings), before, '非正整数不该保存')
  assert.ok(treeText().includes('填个正整数就行'), '非法值要有说明')

  // 切到「全部」→ pickN 和 maxPerShot 两个输入框都禁用，并出现费 token 的警示
  await findAll((n) => n.t === 'select')[0].p.onChange({ target: { value: 'all' } })
  await settle()
  assert.equal(server.settings.mode, 'all')
  assert.equal(numbers()[0].p.disabled, true)
  assert.equal(numbers()[1].p.disabled, true, '全部模式下「单次最多几条」也不生效')
  const tAll = treeText()
  assert.ok(tAll.includes('全部（到点全发 · 费 token）'))
  assert.ok(tAll.includes('已选「全部」：这一轮到点的条目会一次性全发，条数不封顶'))
  assert.ok(tAll.includes('条目越多，每轮多花的 token 越多'))
  assert.ok(tAll.includes('「全部」模式下不生效'))
})

test('试一次：先弹窗选对话（可搜），选了才发 /try，显示这句话真正长什么样', async () => {
  fresh()
  await settle()
  // 点「试一次」→ 只弹窗，绝不立刻发 /try
  const tries = findAll((n) => n.t === 'button' && textOf(n).includes('试一次'))
  await clickNode(tries.find((b) => !b.p.disabled))
  await settle()
  assert.equal(server.calls.filter((c) => c.url === '/dsh-carpool/try').length, 0, '还没选对话前不该发 /try')
  assert.ok(server.calls.some((c) => c.url === '/dsh-carpool/sessions'), '应拉对话清单')
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 1, '应弹出选对话弹窗')

  let t = treeText()
  assert.ok(t.includes('选一条对话，把「截图工具」这句话放进它的下一条消息'))
  assert.ok(t.includes('OC 人物关系网 · 调试'))
  assert.ok(t.includes('面试复盘'))
  assert.ok(t.includes('（新对话 · 还没聊过）'), '没标题的空白对话也要有名字')
  assert.ok(t.includes('正在聊'))
  const d2 = new Date(1700000200000)
  const stamp = `${String(d2.getMonth() + 1).padStart(2, '0')}-${String(d2.getDate()).padStart(2, '0')}`
  assert.ok(t.includes(stamp), '每行应带时间（月-日）')
  // 最近活跃的排最前
  assert.ok(t.indexOf('OC 人物关系网 · 调试') < t.indexOf('面试复盘'))
  assert.ok(t.indexOf('面试复盘') < t.indexOf('（新对话 · 还没聊过）'))

  // 搜索能筛
  const search = findAll((n) => n.t === 'input' && n.p.placeholder === '搜对话标题…')[0]
  change(search, '复盘')
  renderApp()
  const dialogNode = findAll((n) => n.p && n.p.role === 'dialog')[0]
  t = textOf(dialogNode)
  assert.ok(t.includes('面试复盘'))
  assert.ok(!t.includes('OC 人物关系网 · 调试'), '搜「复盘」不该再出现别的对话')

  // 点选「面试复盘」→ 这时才发 /try，且带上用户选的对话 id
  const row = findAll((n) => n.t === 'button' && textOf(n).includes('面试复盘'))[0]
  assert.ok(row, '应有「面试复盘」这一行')
  await clickNode(row)
  await settle()
  const call = server.calls.find((c) => c.url === '/dsh-carpool/try')
  assert.ok(call, '选定后才发 /try')
  assert.deepEqual(call.body, { id: 'p1', sessionId: 's-2' })
  assert.equal(server.calls.filter((c) => c.url === '/dsh-carpool/try').length, 1)

  t = treeText()
  assert.ok(t.includes('已塞进对话「面试复盘」的下一条消息'))
  assert.ok(t.includes('紧跟在你的新消息后面被模型看到'))
  assert.ok(t.includes('【顺风车】天气查询：查天气'))
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 0, '选完弹窗应关掉')
  assert.equal(savedCalls().length, 0, '试一次不该改条目')
})

test('试一次：弹窗里点「取消」或点遮罩，什么都不发生', async () => {
  fresh()
  await settle()
  const tries = findAll((n) => n.t === 'button' && textOf(n).includes('试一次'))
  await clickNode(tries.find((b) => !b.p.disabled))
  await settle()
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 1)
  await click('取消')
  renderApp()
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 0, '取消后弹窗关闭')
  assert.equal(server.calls.filter((c) => c.url === '/dsh-carpool/try').length, 0, '取消不该发 /try')

  // 再开一次，点遮罩也算关
  await clickNode(findAll((n) => n.t === 'button' && textOf(n).includes('试一次')).find((b) => !b.p.disabled))
  await settle()
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 1)
  const shade = findAll((n) => n.p && n.p.style && n.p.style.position === 'fixed')[0]
  assert.ok(shade)
  await shade.p.onClick({ target: shade, currentTarget: shade })
  renderApp()
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 0, '点遮罩关掉')
  assert.equal(server.calls.filter((c) => c.url === '/dsh-carpool/try').length, 0)
})

test('重新扫描目录：发 /rescan 并报「新加几条、几条未安装」', async () => {
  fresh()
  await settle()
  server.rescanInfo = { added: 1, missing: 2 }
  await click('重新扫描目录')
  await settle()
  assert.ok(server.calls.some((c) => c.url === '/dsh-carpool/rescan' && c.method === 'POST'))
  const t = treeText()
  assert.ok(t.includes('扫描完成：新加 1 条'))
  assert.ok(t.includes('2 条未安装'))
})

test('本地标签页：切过去能看到本地条目、加一条新本事、名字可改', async () => {
  fresh()
  await settle()
  await click('本地（1）')
  renderApp()
  let t = treeText()
  // 本地的名字是可编辑输入框，所以看 value 而不是纯文本
  const nameInputs = () => findAll((n) => n.t === 'input' && n.p.placeholder === '本事名字')
  assert.equal(nameInputs().length, 1)
  assert.equal(nameInputs()[0].p.value, '周报模板')
  assert.ok(!t.includes('截图工具'), '本地页不应显示插件条目')
  assert.ok(t.includes('加一条本地本事'))

  // 改本地条目的名字
  const nameInput = nameInputs()[0]
  change(nameInput, '周报小抄')
  renderApp()
  const nm = findAll((n) => n.t === 'input' && n.p.placeholder === '本事名字')[0]
  await nm.p.onBlur({ target: nm })
  await settle()
  assert.deepEqual(savedCalls()[0].body, { id: 'l1', name: '周报小抄' })
  assert.equal(server.entries.find((e) => e.id === 'l1').name, '周报小抄')

  // 加一条新本事
  const nameBox = findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('名字（随便起'))[0]
  const lineBox = findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('想让它记住的话'))[0]
  change(nameBox, '面试错题')
  change(lineBox, '复盘错题时按题型归类')
  renderApp()
  await click('加进去')
  await settle()
  const create = server.calls.find((c) => c.url === '/dsh-carpool/entry/create')
  assert.deepEqual(create.body, { name: '面试错题', line: '复盘错题时按题型归类', cooldownH: 24 })
  assert.equal(server.entries.length, 5)
  t = treeText()
  assert.ok(t.includes('已加进本地本事：「面试错题」'))
  assert.ok(t.includes('本地（2）'))
  assert.ok(t.includes('10/40'), '新条目的一句话计数应是 10/40')
  assert.ok(
    findAll((n) => n.t === 'input' && n.p.placeholder === '本事名字').some((n) => n.p.value === '面试错题'),
    '本地列表里应出现新加的名字',
  )

  // 名字空着不提交
  const before = server.calls.length
  change(findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('名字（随便起'))[0], '   ')
  renderApp()
  await click('加进去')
  await settle()
  assert.equal(server.calls.filter((c) => c.url === '/dsh-carpool/entry/create').length, 1, '空名字不该发创建请求')
  assert.ok(treeText().includes('先给它起个名字'))
  assert.ok(server.calls.length >= before)
})

test('插件名字不可改：来自插件页没有名字输入框', async () => {
  fresh()
  await settle()
  assert.equal(findAll((n) => n.t === 'input' && n.p.placeholder === '本事名字').length, 0)
  assert.ok(treeText().includes('名字自动读插件自己，改不了'))
})

test('删除要两步：第一下只是变「再点一次确认删除」，第二下才真删', async () => {
  fresh()
  await settle()
  const dels = findAll((n) => n.t === 'button' && textOf(n) === '删除')
  assert.equal(dels.length, 2)
  await clickNode(dels[0])
  renderApp()
  assert.equal(server.calls.filter((c) => c.url === '/dsh-carpool/entry/delete').length, 0, '第一下不该发请求')
  const armed = button('再点一次确认删除')
  assert.ok(armed, '按钮应变成确认文案')
  await clickNode(armed)
  await settle()
  const del = server.calls.find((c) => c.url === '/dsh-carpool/entry/delete')
  assert.deepEqual(del.body, { id: 'p1' })
  assert.ok(!server.entries.some((e) => e.id === 'p1'))
  assert.equal(checkboxes().length, 1, '列表里应只剩未安装那条')
  assert.ok(!lineInputs().some((n) => n.p.value === '把截图里的字抠出来'), '被删那条不该还在列表里')
  assert.ok(treeText().includes('已删除「截图工具」'))
})

test('复制一份：插件复制成本地卡片（新 id、句子照搬、名字避重），想按不同对话搭不同的车就各改各的', async () => {
  fresh()
  await settle()
  const dupBtns = () => findAll((n) => n.t === 'button' && textOf(n) === '复制一份')
  assert.equal(dupBtns().length, 2, '插件页两行各有「复制一份」')
  await clickNode(dupBtns()[0])
  await settle()
  const dup = server.calls.find((c) => c.url === '/dsh-carpool/entry/duplicate')
  assert.ok(dup, '应发复制请求')
  assert.deepEqual(dup.body, { id: 'p1' })
  const made = server.entries.find((e) => e.id === 'copy-1')
  assert.ok(made, '表里应出现复制出来的新卡片')
  assert.equal(made.source, 'local', '副本是本地卡片，名字和句子都能改')
  assert.equal(made.name, '截图工具（副本）')
  assert.equal(made.line, '把截图里的字抠出来', '句子照搬，之后单独改')
  assert.equal(made.enabled, true)
  const t = treeText()
  assert.ok(t.includes('已复制成新卡片「截图工具（副本）」'))
  assert.ok(t.includes('在「本地」里，名字和句子都能改、有新 id'))
  assert.ok(t.includes('按对话指定'), '提示用「按对话指定」给不同对话勾不同卡片')

  // 副本出现在本地页（本地从 1 变 2），名字是可编辑输入框
  await click('本地（2）')
  renderApp()
  assert.ok(
    findAll((n) => n.t === 'input' && n.p.placeholder === '本事名字').some((n) => n.p.value === '截图工具（副本）'),
    '副本出现在本地列表里',
  )

  // 再复制同一个插件一次 → 名字自动避重
  await click('来自插件（2）')
  renderApp()
  await clickNode(findAll((n) => n.t === 'button' && textOf(n) === '复制一份')[0])
  await settle()
  assert.equal(server.entries.find((e) => e.id === 'copy-2').name, '截图工具（副本2）', '重名自动避让')
})

test('复制完整说明：读插件 README 全文写进剪贴板；本地条目没有这个按钮；不改表', async () => {
  fresh()
  await settle()
  clipWritten.length = 0
  const docsBtns = () => findAll((n) => n.t === 'button' && textOf(n) === '复制完整说明')
  assert.equal(docsBtns().length, 2, '只有来自插件的行才有（未安装的也在但置灰）')
  await clickNode(docsBtns()[0])
  await settle()
  const call = server.calls.find((c) => c.url === '/dsh-carpool/entry/docs')
  assert.ok(call, '应发读取说明请求')
  assert.deepEqual(call.body, { id: 'p1' })
  assert.equal(clipWritten.length, 1, '应写进剪贴板')
  assert.ok(clipWritten[0].includes('# 截图工具'), '复制的是完整说明全文')
  assert.ok(clipWritten[0].includes('README 全文'), '不只是那一句，是整份说明')
  const t = treeText()
  assert.ok(t.includes('已复制「截图工具」的完整说明（'))
  assert.ok(t.includes('字数越多 token 花费越高，冷却时间可以配长一点'))
  assert.equal(savedCalls().length, 0, '复制说明不该改条目')

  // 本地页没有「复制完整说明」
  await click('本地（1）')
  renderApp()
  assert.equal(findAll((n) => n.t === 'button' && textOf(n) === '复制完整说明').length, 0)
})

// ========== 一键概括 ==========

function rewriteBox() {
  const lab = findAll((n) => n.t === 'label' && textOf(n).includes('全部重写'))[0]
  return lab ? lab.kids.find((k) => k.t === 'input') : undefined
}
const draftInputs = () =>
  findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('写一句话（可改'))
const draftPickBox = (id) =>
  findAll((n) => n.t === 'input' && n.p.type === 'checkbox' && n.p.name === 'draft-pick-' + id)[0]
const summarizeStartCalls = () => server.calls.filter((c) => c.url === '/dsh-carpool/summarize/start')
const summarizeApplyCalls = () => server.calls.filter((c) => c.url === '/dsh-carpool/summarize/apply')

test('一键概括：插件 tab 只列插件；本地 tab 独立入口只列本地本事；旧对话列表默认收起点开才出现', async () => {
  fresh()
  await settle()
  assert.ok(button('一键概括'), '来自插件页应有「一键概括」按钮')
  await click('本地（1）')
  renderApp()
  assert.ok(button('一键概括'), '本地页也应有「一键概括」入口')
  assert.ok(button('自己填（免费）'), '本地页也有「自己填」入口')
  // 本地 tab 打开 → 只有本地本事，标题也是本地版
  await click('一键概括')
  await settle()
  let t = treeText()
  assert.ok(t.includes('AI 概括本地本事 · 配置谁来写'), '本地 tab 的弹窗标题区分开')
  assert.ok(t.includes('本地本事'), 'l1 在清单里')
  assert.ok(t.includes('将 AI 概括 1 条'))
  assert.ok(!t.includes('天气查询'), '插件条目不混进本地弹窗')
  await click('取消')
  renderApp()
  await click('来自插件（2）')
  renderApp()
  await click('一键概括')
  await settle()
  assert.equal(summarizeStartCalls().length, 0, '刚打开弹窗不该发 start')
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 1)
  t = treeText()
  assert.ok(t.includes('一键概括 · 配置谁来写'))
  assert.ok(t.includes('将 AI 概括 2 条'), 'p1（已有句子·标覆盖）+ p2（空）都在插件清单里；本地条目不混进插件弹窗')
  assert.ok(t.includes('已有句子 · 选了会覆盖'), 'p1 的覆盖警告要显眼')
  assert.ok(t.includes('＋ 新建一条对话来概括'))
  const dlgText = () => textOf(findAll((n) => n.p && n.p.role === 'dialog')[0])
  assert.ok(!dlgText().includes('OC 人物关系网 · 调试'), '旧对话列表默认收起，不糊在配置页上')
  assert.ok(t.includes('选一条旧对话来概括 ▾'), '展开入口要在明面上')

  // 点开列表 → 能搜能选
  await click('选一条旧对话来概括 ▾（填完概括要求就点这个）')
  await settle()
  assert.ok(dlgText().includes('OC 人物关系网 · 调试'))
  assert.ok(dlgText().includes('面试复盘'))
  change(findAll((n) => n.t === 'input' && n.p.placeholder === '搜对话标题…')[0], '复盘')
  renderApp()
  assert.ok(dlgText().includes('面试复盘'))
  assert.ok(!dlgText().includes('OC 人物关系网 · 调试'))
  await click('收起对话列表 ▴')
  renderApp()
  assert.ok(!dlgText().includes('面试复盘'), '收起后列表从弹窗里消失')

  // 全部自己填 → AI 部分整体退场，出现免费下一步
  await click('全部自己填')
  renderApp()
  assert.ok(treeText().includes('自己填 2 条：不花 token'))
  assert.ok(treeText().includes('下一步：自己填（免费）'))
  assert.ok(!treeText().includes('＋ 新建一条对话来概括'), '纯手填不需要选对话')
  // 全部 AI 概括 → 回到默认
  await click('全部 AI 概括')
  renderApp()
  assert.ok(treeText().includes('将 AI 概括 2 条'))
  // 点新建 → 确认条
  await click('＋ 新建一条对话来概括')
  renderApp()
  t = treeText()
  assert.ok(t.includes('一键概括 · 确认发送'))
  assert.ok(t.includes('让 agent 概括 2 个条目'))
  assert.equal(summarizeStartCalls().length, 0, '确认前不该发 start')
  await click('返回重选')
  renderApp()
  assert.ok(treeText().includes('一键概括 · 配置谁来写'))
  await click('取消')
  renderApp()
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 0)
  assert.equal(summarizeStartCalls().length, 0)
})

test('一键概括：选对话 → 确认才发 start → 等回复 → 草稿先进草稿箱 → 勾选改字后「加入顺风车」才补进表', async () => {
  fresh()
  await settle()
  await click('一键概括')
  await settle()

  // 展开旧对话列表 → 选「面试复盘」→ 进确认步（还没发）
  await click('选一条旧对话来概括 ▾（填完概括要求就点这个）')
  await settle()
  const row = findAll((n) => n.t === 'button' && textOf(n).includes('面试复盘'))[0]
  assert.ok(row)
  await clickNode(row)
  renderApp()
  let t = treeText()
  assert.ok(t.includes('将在对话《面试复盘》里新增一条消息，让 agent 概括 2 个条目（插件读源码、本地能力靠补充信息和它的知识），会消耗 token。'), 'p1（覆盖）+p2 都在清单里；本地条目在本地 tab 里另开')
  assert.equal(summarizeStartCalls().length, 0, '点确认前不能发')

  // 确认发送
  await click('确认发送（会消耗 token）')
  await settle()
  const start = summarizeStartCalls()[0]
  assert.ok(start, '确认后才发 start')
  assert.deepEqual(start.body, { sessionId: 's-2', newSession: false, ids: ['p1', 'p2'], style: '', localExtras: {}, rewriteAll: true })
  t = treeText()
  assert.ok(t.includes('已发到对话《面试复盘》'))
  assert.ok(t.includes('正在等它读完回复'))
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 1, '等回复时弹窗不关')
  assert.equal(button('取消'), undefined, '等回复时没有取消按钮（只有「刷新一下 / 不看了」）')

  // 造一份草稿，点「刷新一下」拿到
  server.summarize.status = {
    status: 'done',
    drafts: [{ id: 'p2', name: '天气查询', oldLine: '', line: '查未来几天的天气，出门前用', note: '' }],
  }
  await click('刷新一下')
  await settle()
  t = treeText()
  assert.ok(t.includes('一键概括 · 草稿'))
  assert.ok(t.includes('天气查询'))
  assert.ok(t.includes('勾选要用的'))
  assert.equal(summarizeApplyCalls().length, 0, '还没加入前不该调 apply')
  assert.equal(server.entries.find((e) => e.id === 'p2').line, '', '还没加入前表里一个字不能动')
  assert.ok(!lineInputs().some((n) => n.p.value === '查未来几天的天气，出门前用'), '没加入前列表里看不到')

  // 草稿能改
  const input = draftInputs()[0]
  assert.ok(input, '草稿行应有可编辑输入框')
  assert.equal(input.p.value, '查未来几天的天气，出门前用')
  change(input, '查未来几天天气，出门前看看')
  renderApp()
  assert.ok(treeText().includes('13/40'), '草稿字数计数跟着动')

  // 勾选草稿 → 点「加入顺风车」才写盘（连同「一句话」一起补上并启用）
  assert.equal(button('加入顺风车').p.disabled, true, '没勾选时不能加入')
  await draftPickBox('p2').p.onChange({ target: { checked: true } })
  renderApp()
  assert.equal(button('加入顺风车').p.disabled, false)
  await click('加入顺风车')
  await settle()
  const apply = summarizeApplyCalls()[0]
  assert.ok(apply, '点加入后才发 apply')
  assert.deepEqual(apply.body, {
    jobId: 'job-1',
    drafts: [{ id: 'p2', line: '查未来几天天气，出门前看看' }],
    rewriteAll: false,
  })
  const joined = server.entries.find((e) => e.id === 'p2')
  assert.equal(joined.line, '查未来几天天气，出门前看看')
  assert.equal(joined.enabled, true, '加入顺风车会同时打开提醒开关')
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 0, '草稿都加入完弹窗自动关')
  assert.ok(treeText().includes('已加入顺风车 ✓'))
  assert.ok(lineInputs().some((n) => n.p.value === '查未来几天天气，出门前看看'), '加入后出现在插件列表里')
})

test('一键概括：自定义概括要求与 ids 随 start 发出（「全部重写」勾选已被逐条配置取代）', async () => {
  fresh()
  await settle()
  await click('一键概括')
  await settle()
  assert.ok(!treeText().includes('全部重写'), '旧的「全部重写」勾选已被逐条配置取代')
  const styleBox = findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('默认：一句话'))[0]
  assert.ok(styleBox, '配置页应有概括要求输入框（留空用默认）')
  // 示例按钮：点一下填入输入框
  const chip = findAll((n) => n.t === 'button' && textOf(n).includes('示例：'))[0]
  assert.ok(chip, '应有三条示例')
  await clickNode(chip)
  renderApp()
  const boxAfter = findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('默认：一句话'))[0]
  assert.notEqual(boxAfter.p.value, '', '点示例应填进输入框')
  change(boxAfter, '不超过 40 字，更简略更简单，但要概括准。')
  renderApp()
  await click('＋ 新建一条对话来概括')
  renderApp()
  assert.ok(treeText().includes('让 agent 概括 2 个条目'))
  await click('确认发送（会消耗 token）')
  await settle()
  const start = summarizeStartCalls()[0]
  assert.deepEqual(start.body, {
    sessionId: null,
    newSession: true,
    ids: ['p1', 'p2'],
    style: '不超过 40 字，更简略更简单，但要概括准。',
    localExtras: {},
    rewriteAll: true,
  })
  assert.ok(treeText().includes('已发到对话《顺风车 · 概括插件》'))
})

test('一键概括：草稿超 40 字标橙提醒但仍可加入（软提醒），超长原样写入', async () => {
  fresh()
  await settle()
  await click('一键概括')
  await settle()
  await click('选一条旧对话来概括 ▾（填完概括要求就点这个）')
  await settle()
  await clickNode(findAll((n) => n.t === 'button' && textOf(n).includes('面试复盘'))[0])
  renderApp()
  await click('确认发送（会消耗 token）')
  await settle()
  const longLine = '一'.repeat(42)
  server.summarize.status = {
    status: 'done',
    drafts: [{ id: 'p2', name: '天气查询', oldLine: '', line: longLine, note: '超过 40 字（写了 42 字）' }],
  }
  await click('刷新一下')
  await settle()
  const t = treeText()
  assert.ok(t.includes('42/40'))
  assert.ok(t.includes('超过 40 字（42 字）：字数越多 token 花费越高，仍可加入'), '标橙提醒更费 token，但不拦')
  assert.equal(button('加入顺风车').p.disabled, true, '没勾')
  await draftPickBox('p2').p.onChange({ target: { checked: true } })
  renderApp()
  assert.equal(button('加入顺风车').p.disabled, false, '超 40 字也能加入（软提醒不拦）')
  await click('加入顺风车')
  await settle()
  const apply = summarizeApplyCalls()[0]
  assert.ok(apply, '点了加入就发 apply')
  assert.equal(server.entries.find((e) => e.id === 'p2').line, longLine, '超长草稿原样写入，不截断')
  assert.equal(server.entries.find((e) => e.id === 'p2').enabled, true)
  assert.ok(treeText().includes('已加入顺风车 ✓'))
})

test('一键概括：草稿空着才拦住不让加入（唯一的硬规则）', async () => {
  fresh()
  await settle()
  await click('一键概括')
  await settle()
  await click('选一条旧对话来概括 ▾（填完概括要求就点这个）')
  await settle()
  await clickNode(findAll((n) => n.t === 'button' && textOf(n).includes('面试复盘'))[0])
  renderApp()
  await click('确认发送（会消耗 token）')
  await settle()
  server.summarize.status = {
    status: 'done',
    drafts: [{ id: 'p2', name: '天气查询', oldLine: '', line: '', note: '' }],
  }
  await click('刷新一下')
  await settle()
  assert.ok(treeText().includes('空着，先写一句'), '空句子标红提示')
  await draftPickBox('p2').p.onChange({ target: { checked: true } })
  renderApp()
  assert.equal(button('加入顺风车').p.disabled, true, '空句子勾了也不给加入')
  change(draftInputs()[0], '查未来几天天气')
  renderApp()
  assert.equal(button('加入顺风车').p.disabled, false, '补上句子就放行')
})

test('一键概括：回复没格式 → 显示错误和它回了什么，表不动；可返回重选或关闭', async () => {
  fresh()
  await settle()
  await click('一键概括')
  await settle()
  await click('选一条旧对话来概括 ▾（填完概括要求就点这个）')
  await settle()
  await clickNode(findAll((n) => n.t === 'button' && textOf(n).includes('面试复盘'))[0])
  renderApp()
  await click('确认发送（会消耗 token）')
  await settle()
  server.summarize.status = {
    status: 'failed',
    error: '没读到固定格式的 JSON 代码块。去那条对话里看看它回了什么；表里一个字没动。',
    replyExcerpt: '我读完了，但这次不想按格式回。',
  }
  await click('刷新一下')
  await settle()
  const t = treeText()
  assert.ok(t.includes('没读到固定格式的 JSON 代码块'))
  assert.ok(t.includes('我读完了，但这次不想按格式回。'))
  assert.ok(t.includes('表里一个字没动'))
  assert.equal(summarizeApplyCalls().length, 0)

  await click('返回重选')
  renderApp()
  assert.ok(treeText().includes('一键概括 · 配置谁来写'))
  await click('取消')
  renderApp()
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 0)
})

test('一键概括：发不出去时降级成可复制指令，并明说原因', async () => {
  fresh()
  await settle()
  server.summarize.degrade = true
  server.summarize.instruction = '只读任务：请给 p2 写一句话，只回一个 json 代码块。'
  await click('一键概括')
  await settle()
  await click('选一条旧对话来概括 ▾（填完概括要求就点这个）')
  await settle()
  await clickNode(findAll((n) => n.t === 'button' && textOf(n).includes('面试复盘'))[0])
  renderApp()
  await click('确认发送（会消耗 token）')
  await settle()
  const t = treeText()
  assert.ok(t.includes('一键概括 · 没法自动发送'))
  assert.ok(t.includes('当前 DSH 没有会话发送/读取接口'))
  const ta = findAll((n) => n.t === 'textarea')[0]
  assert.ok(ta && String(ta.p.value).includes('只读任务'))
  assert.ok(button('复制指令'))
  assert.equal(summarizeApplyCalls().length, 0)
})

test('一键概括：等回复时点「不看了」→ 发 discard 并关窗', async () => {
  fresh()
  await settle()
  await click('一键概括')
  await settle()
  await click('选一条旧对话来概括 ▾（填完概括要求就点这个）')
  await settle()
  await clickNode(findAll((n) => n.t === 'button' && textOf(n).includes('面试复盘'))[0])
  renderApp()
  await click('确认发送（会消耗 token）')
  await settle()
  await click('不看了（放弃这次）')
  await settle()
  assert.ok(server.calls.some((c) => c.url === '/dsh-carpool/summarize/discard' && c.method === 'POST'))
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 0)
})

test('一键概括：等回复时自动轮询，不用手点「刷新一下」也能自己弹出草稿', async () => {
  fresh()
  await settle()
  await click('一键概括')
  await settle()
  await click('选一条旧对话来概括 ▾（填完概括要求就点这个）')
  await settle()
  await clickNode(findAll((n) => n.t === 'button' && textOf(n).includes('面试复盘'))[0])
  renderApp()
  server.summarize.status = { status: 'running', note: '' }
  await click('确认发送（会消耗 token）')
  await settle()

  // 第一轮自动轮询（约 1 秒后）仍是 running：界面保持「等回复」，并且还要继续问下一次
  await new Promise((r) => setTimeout(r, 1150))
  renderApp()
  await settle()
  assert.ok(treeText().includes('正在等它读完回复'))

  // 后台这边变成 done；不点「刷新一下」，靠下一轮自动轮询拿到草稿
  server.summarize.status = {
    status: 'done',
    drafts: [{ id: 'p2', name: '天气查询', oldLine: '', line: '查未来几天天气', note: '' }],
  }
  await new Promise((r) => setTimeout(r, 1200))
  renderApp()
  await settle()
  assert.ok(treeText().includes('一键概括 · 草稿'), '应自动切到草稿')
  assert.ok(treeText().includes('天气查询'))
  assert.ok(draftInputs().some((n) => n.p.value === '查未来几天天气'))
  const statusCalls = server.calls.filter((c) => c.url.startsWith('/dsh-carpool/summarize/status'))
  assert.ok(statusCalls.length >= 2, `应至少自动问过两次状态，实际 ${statusCalls.length} 次`)
})

// ========== 草稿箱持久化 / 从对话导入 / 按对话指定 ==========

async function openSummarizeAndFinish({ sessionMatch = '面试复盘', drafts } = {}) {
  await click('一键概括')
  await settle()
  if (sessionMatch) {
    await click('选一条旧对话来概括 ▾（填完概括要求就点这个）')
    await settle()
  }
  await clickNode(findAll((n) => n.t === 'button' && textOf(n).includes(sessionMatch))[0])
  renderApp()
  await click('确认发送（会消耗 token）')
  await settle()
  server.summarize.status = {
    status: 'done',
    drafts: drafts || [{ id: 'p2', name: '天气查询', oldLine: '', line: '查未来几天的天气，出门前用', note: '' }],
  }
  await click('刷新一下')
  await settle()
}

test('草稿箱：生成后点关闭不丢草稿；主界面出现「草稿箱」；重新打开还在（含改过的句子）', async () => {
  fresh()
  await settle()
  await openSummarizeAndFinish()
  assert.ok(treeText().includes('一键概括 · 草稿'))
  assert.ok(treeText().includes('草稿箱一次只留一份'), '草稿箱顶部要提示新的概括/导入会替换当前草稿')

  // 改一句并失焦 → 发 /drafts/update 落盘
  change(draftInputs()[0], '查未来几天天气')
  renderApp()
  await draftInputs()[0].p.onBlur({ target: draftInputs()[0] })
  await settle()
  const upd = server.calls.find((c) => c.url === '/dsh-carpool/drafts/update')
  assert.ok(upd, '失焦应把改过的草稿存盘')
  assert.deepEqual(upd.body, { id: 'job-1', drafts: [{ id: 'p2', line: '查未来几天天气' }] })
  assert.equal(server.draft.drafts[0].line, '查未来几天天气')

  // 点右上角「关闭」：草稿不丢，草稿箱还在
  assert.ok(button('关闭'))
  await click('关闭')
  await settle()
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 0)
  assert.equal(server.calls.filter((c) => c.url === '/dsh-carpool/drafts/discard').length, 0, '关闭不该丢弃草稿')
  assert.ok(server.draft && server.draft.drafts.length === 1)
  const boxBtn = button('草稿箱')
  assert.ok(boxBtn, '主界面应出现「草稿箱」按钮')

  // 重新点开草稿箱：直接看到刚才改过的那句
  await clickNode(boxBtn)
  await settle()
  assert.ok(treeText().includes('一键概括 · 草稿'))
  assert.equal(draftInputs()[0].p.value, '查未来几天天气')
})


test('放弃草稿要两下确认：第一下只警告，第二下才清空草稿箱并关闭', async () => {
  fresh()
  await settle()
  await openSummarizeAndFinish()
  await click('放弃草稿')
  renderApp()
  assert.ok(treeText().includes('再点一次确认放弃草稿（会消失）'))
  assert.equal(server.calls.filter((c) => c.url === '/dsh-carpool/drafts/discard').length, 0, '第一下不能删')
  assert.ok(server.draft, '草稿还在')
  await click('再点一次确认放弃草稿')
  await settle()
  assert.equal(server.calls.filter((c) => c.url === '/dsh-carpool/drafts/discard').length, 1)
  assert.equal(server.draft, null)
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 0)
  assert.equal(button('草稿箱（1）'), undefined)
})

test('从对话导入草稿：选对话 → 读旧回复生成草稿（不发 start、不轮询）→ 勾选加入才写盘', async () => {
  fresh()
  await settle()
  await click('一键概括')
  await settle()
  await click('从已经聊过的对话导入草稿（不花 token）')
  renderApp()
  let dialogNode = findAll((n) => n.p && n.p.role === 'dialog')[0]
  let t = textOf(dialogNode)
  assert.ok(t.includes('从对话导入草稿 · 选一条对话'))
  assert.ok(t.includes('不会发新消息、不会花 token'))
  assert.equal(summarizeStartCalls().length, 0)

  await clickNode(findAll((n) => n.t === 'button' && textOf(n).includes('面试复盘'))[0])
  await settle()
  const imp = server.calls.find((c) => c.url === '/dsh-carpool/summarize/import')
  assert.ok(imp, '应调导入接口')
  assert.deepEqual(imp.body, { sessionId: 's-2' })
  assert.equal(summarizeStartCalls().length, 0, '导入不该发消息')
  assert.equal(server.calls.filter((c) => c.url === '/dsh-carpool/summarize/status').length, 0, '导入不该轮询等回复')
  t = treeText()
  assert.ok(t.includes('一键概括 · 草稿'))
  assert.ok(t.includes('已从对话《顺风车 · 概括插件》导入草稿'))
  assert.equal(draftInputs()[0].p.value, '从旧对话里导出的句子')
  assert.equal(server.entries.find((e) => e.id === 'p2').line, '', '没加入前表里不动')

  await draftPickBox('p2').p.onChange({ target: { checked: true } })
  renderApp()
  await click('加入顺风车')
  await settle()
  const apply = summarizeApplyCalls()[0]
  assert.ok(apply)
  assert.deepEqual(apply.body, { jobId: 'import-1', drafts: [{ id: 'p2', line: '从旧对话里导出的句子' }], rewriteAll: false })
  assert.equal(server.entries.find((e) => e.id === 'p2').line, '从旧对话里导出的句子')
  assert.equal(server.entries.find((e) => e.id === 'p2').enabled, true, '加入顺风车会同时打开开关')
  assert.ok(treeText().includes('已加入顺风车 ✓'))
})


test('从对话导入失败：留在对话列表并显示原因，不硬改草稿', async () => {
  fresh()
  await settle()
  server.summarize.importError = '这条对话里没找到固定格式的 JSON 代码块（可能不是概括插件的那条对话）。'
  await click('一键概括')
  await settle()
  await click('从已经聊过的对话导入草稿（不花 token）')
  renderApp()
  await clickNode(findAll((n) => n.t === 'button' && textOf(n).includes('面试复盘'))[0])
  await settle()
  const t = treeText()
  assert.ok(t.includes('没找到固定格式的 JSON 代码块'))
  assert.ok(t.includes('从对话导入草稿 · 选一条对话'))
  assert.equal(server.draft, null)
  assert.equal(summarizeApplyCalls().length, 0)
  assert.equal(findAll((n) => n.p && n.p.role === 'dialog').length, 1)
})

test('草稿箱里点「从对话导入」：要能打开选对话列表；返回草稿箱草稿还在（回归：以前点了没反应）', async () => {
  fresh()
  await settle()
  await openSummarizeAndFinish()
  await click('关闭')
  await settle()
  await click('草稿箱')
  await settle()
  let dlg = findAll((n) => n.p && n.p.role === 'dialog')[0]
  assert.ok(textOf(dlg).includes('一键概括 · 草稿'), '应进入草稿箱视图')

  await click('从对话导入')
  renderApp()
  dlg = findAll((n) => n.p && n.p.role === 'dialog')[0]
  let t = textOf(dlg)
  assert.ok(t.includes('从对话导入草稿 · 选一条对话'), '草稿箱里的「从对话导入」要能打开选对话列表')
  assert.ok(t.includes('不会发新消息、不会花 token'), '应显示导入说明文案')

  await click('← 返回草稿箱')
  renderApp()
  dlg = findAll((n) => n.p && n.p.role === 'dialog')[0]
  t = textOf(dlg)
  assert.ok(t.includes('一键概括 · 草稿'), '返回后应回到草稿箱视图')
  assert.ok(t.includes('天气查询'), '草稿内容还在')
})

test('按对话指定：默认全部；改成只挑指定条目并勾选保存；恢复默认并重新计时', async () => {
  fresh()
  await settle()
  let t = treeText()
  assert.ok(t.includes('按对话指定（不串台）'))
  assert.ok(t.includes('每个对话的冷却、轮次各算各的'))
  assert.ok(t.includes('默认：全部已启用的条目'))

  const setBtns = findAll((n) => n.t === 'button' && textOf(n) === '设置')
  assert.equal(setBtns.length, 3)
  // 第 2 行是「面试复盘」
  await clickNode(setBtns[1])
  renderApp()
  assert.ok(treeText().includes('默认（全部已启用的条目）'))
  assert.ok(treeText().includes('这个对话不提醒'))

  // 选「只提醒我勾选的条目」→ 出现条目勾选列表
  const radioSel = findAll((n) => n.t === 'input' && n.p.type === 'radio' && n.p.value === 'selected')[0]
  assert.ok(radioSel)
  await radioSel.p.onChange({ target: { checked: true } })
  renderApp()
  const box = findAll((n) => n.t === 'input' && n.p.type === 'checkbox' && n.p.name === 'scope-entry-p2')[0]
  assert.ok(box, '应显示可勾选的条目')
  assert.equal(box.p.checked, false)
  await box.p.onChange({ target: { checked: true } })
  renderApp()

  await click('保存这个对话的设置')
  await settle()
  const save = server.calls.find((c) => c.url === '/dsh-carpool/scope/save')
  assert.ok(save)
  assert.deepEqual(save.body, { sessionId: 's-2', scope: { mode: 'selected', entryIds: ['p2'] } })
  assert.deepEqual(server.scopes['s-2'], { mode: 'selected', entryIds: ['p2'] })
  t = treeText()
  assert.ok(t.includes('只提醒指定的 1 个条目'))
  assert.ok(t.includes('已保存：这个对话按新范围提醒'))

  // 再点开同一行 → 恢复默认并重新计时
  const setBtns2 = findAll((n) => n.t === 'button' && textOf(n) === '设置')
  await clickNode(setBtns2[1])
  renderApp()
  await click('恢复默认并重新计时')
  await settle()
  const reset = server.calls.find((c) => c.url === '/dsh-carpool/scope/reset')
  assert.ok(reset)
  assert.deepEqual(reset.body, { sessionId: 's-2' })
  assert.equal(server.scopes['s-2'], undefined)
  assert.ok(treeText().includes('已恢复默认'))
  assert.ok(treeText().includes('默认：全部已启用的条目'))
})

test('草稿弹窗主体有独立滚动区域（草稿多时能滑动，标题栏不跟着滚）', async () => {
  fresh()
  await settle()
  await openSummarizeAndFinish()
  const dialog = findAll((n) => n.p && n.p.role === 'dialog')[0]
  const scrollers = []
  walk(dialog, (n) => {
    if (n.p && n.p.style && n.p.style.overflowY === 'auto') scrollers.push(n)
  })
  assert.ok(scrollers.length >= 1, '弹窗里应有 overflowY=auto 的滚动容器')
  // 草稿输入框确实在滚动容器里面
  const input = draftInputs()[0]
  let inside = false
  for (const sc of scrollers) walk(sc, (n) => { if (n === input) inside = true })
  assert.equal(inside, true, '草稿列表应放在可滚动的主体里')
})

test('文案引导：没写句子的插件不占列表；有加入方式说明；页脚和正文不重复', async () => {
  fresh()
  await settle()
  const t = treeText()
  assert.ok(t.includes('提醒开关'))
  assert.ok(t.includes('怎么加入：'))
  assert.ok(t.includes('另有 1 个已安装插件还没加入'))
  assert.ok(!t.includes('天气查询'), '没写「一句话」的插件不占列表')
  // 重复/冗余的小字已删：说明只留一份（草稿箱说明在弹窗里、试一次说明在按钮提示里、独立计时说明在「按对话指定」卡里）
  assert.ok(!t.includes('草稿箱：模型写的草稿先存在这里'))
  assert.ok(!t.includes('「试一次」= '))
  assert.ok(!t.includes('互不抢额度'))
})


test('一键清空插件条目：要点两下；只删来自插件的条目，本地条目保留', async () => {
  fresh()
  await settle()
  assert.ok(treeText().includes('来自插件（2）'))
  await click('一键清空插件条目')
  renderApp()
  assert.equal(
    server.calls.filter((c) => c.url === '/dsh-carpool/entries/clear-plugins').length,
    0,
    '第一下不该发请求',
  )
  assert.ok(treeText().includes('再点一次确认清空插件条目'))
  await click('再点一次确认清空插件条目')
  await settle()
  const call = server.calls.find((c) => c.url === '/dsh-carpool/entries/clear-plugins')
  assert.ok(call)
  assert.equal(server.entries.filter((e) => e.source === 'plugin').length, 0)
  assert.equal(server.entries.filter((e) => e.source === 'local').length, 1, '本地条目不该被删')
  const t = treeText()
  assert.ok(t.includes('来自插件（0）'))
  assert.ok(t.includes('已清空 3 条插件条目'))
  assert.ok(t.includes('本地（1）'))
})

test('按对话指定：勾选清单里能看到草稿箱的句子（排在前面并标「草稿：」），未写句子没草稿的沉底', async () => {
  fresh()
  await settle()
  // 造一份草稿箱：给 p2（本来没句子）、l1（本地没句子）各一句；另加一条没草稿的 p4
  server.entries.push({ id: 'p4', source: 'plugin', name: '无草稿插件', line: '', enabled: false, cooldownH: 24, lastNotifiedAt: null, inCycle: false, missing: false })
  server.draft = {
    id: 'job-1', source: 'summarize', sessionId: 's-2', sessionTitle: '面试复盘', rewriteAll: false, updatedAt: 1,
    drafts: [
      { id: 'p2', name: '天气查询', oldLine: '', line: '查未来几天的天气，出门前用', note: '' },
      { id: 'l1', name: '周报模板', oldLine: '', line: '套这个格式写周报', note: '' },
    ],
  }
  // 重新挂载让页面读到 /drafts
  instances.clear()
  tree = null
  renderApp()
  await settle()

  const setBtns = findAll((n) => n.t === 'button' && textOf(n) === '设置')
  await clickNode(setBtns[1])
  renderApp()
  const radioSel = findAll((n) => n.t === 'input' && n.p.type === 'radio' && n.p.value === 'selected')[0]
  await radioSel.p.onChange({ target: { checked: true } })
  renderApp()

  const t = treeText()
  assert.ok(t.includes('草稿：查未来几天的天气，出门前用（还没加入顺风车）'), '应显示草稿箱里的句子')
  assert.ok(t.includes('草稿：套这个格式写周报（还没加入顺风车）'))
  assert.ok(t.includes('（还没写一句话，草稿箱里也没有）'))
  assert.ok(t.includes('带「草稿：」的句子来自草稿箱'))

  // 顺序：有句子/有草稿的排在没句子的前面 —— p4 应排在有句子的条目之后
  const labels = findAll((n) => n.t === 'label' && textOf(n).includes('无草稿插件')).length
  assert.equal(labels, 1)
  assert.ok(t.indexOf('无草稿插件') > t.indexOf('草稿：套这个格式写周报'), '没句子没草稿的沉底')

  // 草稿句子的条目可以照样勾选并保存
  const box = findAll((n) => n.t === 'input' && n.p.type === 'checkbox' && n.p.name === 'scope-entry-p2')[0]
  await box.p.onChange({ target: { checked: true } })
  renderApp()
  await click('保存这个对话的设置')
  await settle()
  const save = server.calls.find((c) => c.url === '/dsh-carpool/scope/save')
  assert.deepEqual(save.body, { sessionId: 's-2', scope: { mode: 'selected', entryIds: ['p2'] } })
})

test('AI记：默认未开启灰态；人来点开启 → 入口出现且开关锁死；关闭要两步确认', async () => {
  fresh()
  await settle()
  // 未开启：tab 显示「未开启」，没有入口条目
  assert.ok(treeText().includes('AI记（未开启）'))
  await click('AI记（未开启）')
  renderApp()
  const t0 = treeText()
  assert.ok(t0.includes('需要你来开启，AI 自己开不了'), '灰态说明：只能人来开')
  assert.ok(t0.includes('默认 72 小时'), '灰态说明：默认频率')
  const enableBtn = button('开启 AI记')
  assert.ok(enableBtn, '应有「开启 AI记」按钮')

  // 点开启：发 /ainote/enable，入口条目出现
  await clickNode(enableBtn)
  await settle()
  const call = server.calls.find((c) => c.url === '/dsh-carpool/ainote/enable')
  assert.ok(call, '应发开启请求')
  assert.deepEqual(call.body, { enabled: true })
  renderApp()
  assert.ok(treeText().includes('AI记（0）'), '开启后 tab 显示备忘条数')
  // 入口条目：提醒开关锁定为勾选、删除按钮禁用
  const hubBox = checkboxes().find((n) => n.p.disabled && n.p.checked)
  assert.ok(hubBox, '入口条目的提醒开关应显示为「锁定勾选」')
  assert.ok(treeText().includes('提醒开关（锁定）'))
  const hubLine = lineInputs()[0]
  assert.ok(hubLine, '入口条目行有一句话输入框')
  assert.equal(hubLine.p.value, '你有AI记：调 ai_note 工具记下想提醒自己的事，顺风车会按时递给你。')
  const delBtn = findAll((n) => n.t === 'button' && textOf(n) === '删除')[0]
  assert.ok(delBtn, '入口行有删除按钮')
  assert.equal(delBtn.p.disabled, true, '入口不能删')

  // 关闭：两步确认
  await click('关闭 AI记')
  renderApp()
  assert.ok(treeText().includes('再点一次确认关闭 AI记'), '第一下只警告')
  await click('再点一次确认关闭 AI记')
  await settle()
  const calls = server.calls.filter((c) => c.url === '/dsh-carpool/ainote/enable')
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1].body, { enabled: false })
  renderApp()
  assert.ok(treeText().includes('AI记（未开启）'), '关闭后回到未开启')
})

test('AI记：一键清空备忘两步确认；入口保留、tab 条数归零', async () => {
  fresh()
  await settle()
  await click('AI记（未开启）')
  renderApp()
  // 先往假后端塞两条备忘，再开启（开启响应会带上它们）
  server.entries = server.entries.concat([
    { id: 'ai-note-1', source: 'ai', name: 'AI记', line: '周五下班前把报告发出去', enabled: true, cooldownH: 72, lastNotifiedAt: null, inCycle: false, missing: false },
    { id: 'ai-note-2', source: 'ai', name: 'AI记', line: '下周一复盘部署流程', enabled: true, cooldownH: 72, lastNotifiedAt: null, inCycle: false, missing: false },
  ])
  await click('开启 AI记')
  await settle()
  assert.ok(treeText().includes('AI记（2）'), '开启后 tab 显示 2 条备忘')
  assert.ok(treeText().includes('一键清空 AI记备忘'))

  // 两步确认
  await click('一键清空 AI记备忘')
  renderApp()
  assert.ok(treeText().includes('再点一次确认清空备忘'), '第一下只警告')
  await click('再点一次确认清空备忘')
  await settle()
  assert.equal(
    server.entries.filter((e) => e.source === 'ai' && e.id !== 'ai-note-hub').length,
    0,
    '备忘全清',
  )
  assert.ok(server.entries.some((e) => e.id === 'ai-note-hub'), '入口保留')
  assert.ok(treeText().includes('AI记（0）'))
})

test('手填草稿：配置页切「自己填」→ 下一步直达手填；本地 tab 自己填本地本事（各走各的）', async () => {
  fresh()
  await settle()
  // 路径一：插件 tab → p2 切自己填 → 纯手填下一步
  await click('一键概括')
  await settle()
  for (const id of ['p1', 'p2']) {
    const radios = findAll((n) => n.t === 'input' && n.p.type === 'radio' && n.p.name === 'mode-' + id)
    assert.equal(radios.length, 2, id + ' 应有两个模式 radio')
    await radios[1].p.onChange({ target: { checked: true } })
  }
  renderApp()
  assert.ok(treeText().includes('自己填 2 条：不花 token'), 'p1、p2 都切成自己填')
  await click('下一步：自己填（免费）')
  renderApp()
  let inputs = findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('自己写一句话'))
  assert.equal(inputs.length, 2, '插件 tab 手填列 p1（覆盖）+ p2')
  change(inputs[1], '查未来一周天气')
  renderApp()
  await click('存进草稿箱（免费）')
  await settle()
  let call = server.calls.find((c) => c.url === '/dsh-carpool/drafts/manual')
  assert.deepEqual(call.body.items, [{ id: 'p2', line: '查未来一周天气' }], 'p1 没写句子不进 items（勾了也白勾）')
  await draftPickBox('p2').p.onChange({ target: { checked: true } })
  renderApp()
  await click('加入顺风车')
  await settle()
  assert.equal(server.entries.find((e) => e.id === 'p2').line, '查未来一周天气')

  // 路径二：本地 tab → l1 自己填
  await click('本地（1）')
  renderApp()
  await click('自己填（免费）')
  renderApp()
  inputs = findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('自己写一句话'))
  assert.equal(inputs.length, 1, '本地 tab 手填只列 l1')
  change(inputs[0], '我的周报模板一句话')
  renderApp()
  await click('存进草稿箱（免费）')
  await settle()
  call = server.calls.find((c) => c.url === '/dsh-carpool/drafts/manual' && c.body.items[0].id === 'l1')
  assert.ok(call, '本地手填也走 /drafts/manual')
  assert.deepEqual(call.body.items, [{ id: 'l1', line: '我的周报模板一句话' }])
  await draftPickBox('l1').p.onChange({ target: { checked: true } })
  renderApp()
  await click('加入顺风车')
  await settle()
  const l1 = server.entries.find((e) => e.id === 'l1')
  assert.equal(l1.line, '我的周报模板一句话', '本地本事的手填句子也能加入')
  assert.equal(l1.enabled, true)
})

test('AI记：条目卡带身份标签——长期（绿）、一次性（橙）、已送达（灰）一眼可辨', async () => {
  // 数据要在初始渲染前备好（/state 只在 mount 时拉一次）
  cleanupAll()
  resetServer()
  server.settings.aiNote = { enabled: true }
  server.entries = server.entries.concat([
    { id: 'ai-note-hub', source: 'ai', name: 'AI记', line: '你有AI记：调 ai_note 工具记下想提醒自己的事，顺风车会按时递给你。', enabled: true, cooldownMin: 4320, trigger: 'time', intervalMsgs: 5, fallbackMin: 4320, once: false, lastNotifiedAt: null, inCycle: false, missing: false },
    { id: 'ai-long', source: 'ai', name: 'AI记', line: '每周日晚上复盘一次', enabled: true, cooldownMin: 4320, trigger: 'time', intervalMsgs: 5, fallbackMin: 4320, once: false, lastNotifiedAt: null, inCycle: false, missing: false },
    { id: 'ai-once', source: 'ai', name: 'AI记', line: '周五下班前把报告发出去', enabled: true, cooldownMin: 1440, trigger: 'time', intervalMsgs: 5, fallbackMin: 4320, once: true, lastNotifiedAt: null, inCycle: false, missing: false },
    { id: 'ai-done', source: 'ai', name: 'AI记', line: '今天记得浇水', enabled: false, cooldownMin: 1440, trigger: 'time', intervalMsgs: 5, fallbackMin: 4320, once: true, lastNotifiedAt: 1700000000000, inCycle: false, missing: false },
  ])
  instances.clear()
  tree = null
  renderApp()
  await settle()
  await click('AI记（3）')
  renderApp()
  const t = treeText()
  assert.ok(t.includes('入口'), 'AI记入口条目带「入口」徽标')
  assert.ok(t.includes('长期'), '长期备忘有「长期」徽标')
  assert.ok(t.includes('一次性'), '未送达一次性有「一次性」徽标')
  assert.ok(t.includes('一次性 · 已送达'), '已送达一次性有「已送达」徽标')
  assert.ok(!t.includes('周末复盘') || t.includes('每周日晚上复盘一次'))
})

test('AI记：身份可切换——一次性切长期自动重开提醒开关；长期切一次性；radio 状态同步', async () => {
  cleanupAll()
  resetServer()
  server.settings.aiNote = { enabled: true }
  server.entries = server.entries.concat([
    { id: 'ai-note-hub', source: 'ai', name: 'AI记', line: '你有AI记：调 ai_note 工具记下想提醒自己的事，顺风车会按时递给你。', enabled: true, cooldownMin: 4320, trigger: 'time', intervalMsgs: 5, fallbackMin: 4320, once: false, lastNotifiedAt: null, inCycle: false, missing: false },
    { id: 'ai-once', source: 'ai', name: 'AI记', line: '周五下班前把报告发出去', enabled: true, cooldownMin: 1440, trigger: 'time', intervalMsgs: 5, fallbackMin: 4320, once: true, lastNotifiedAt: null, inCycle: false, missing: false },
    { id: 'ai-done', source: 'ai', name: 'AI记', line: '今天记得浇水', enabled: false, cooldownMin: 1440, trigger: 'time', intervalMsgs: 5, fallbackMin: 4320, once: true, lastNotifiedAt: 1700000000000, inCycle: false, missing: false },
  ])
  instances.clear()
  tree = null
  renderApp()
  await settle()
  await click('AI记（2）')
  renderApp()

  // 已送达的一次性（ai-done）：切长期 → once=false 且开关自动重开
  const doneRadios = findAll((n) => n.t === 'input' && n.p.type === 'radio' && n.p.name === 'once-ai-done')
  assert.equal(doneRadios.length, 2)
  assert.equal(doneRadios[1].p.checked, true, '当前身份是「一次性」')
  await doneRadios[0].p.onChange({ target: { checked: true } })
  await settle()
  const done = server.entries.find((e) => e.id === 'ai-done')
  assert.equal(done.once, false, '已切成长期')
  assert.equal(done.enabled, true, '已送达的开关被自动重开（意图是要继续提醒）')
  const saveCall = server.calls.find((c) => c.url === '/dsh-carpool/entry/save' && c.body.once === false && c.body.enabled === true)
  assert.ok(saveCall, '一次 patch 同时改 once + enabled')

  // 未送达的一次性（ai-once）切长期：开关本来开着，不动 enabled
  const onceRadios = findAll((n) => n.t === 'input' && n.p.type === 'radio' && n.p.name === 'once-ai-once')
  assert.equal(onceRadios[1].p.checked, true)
  await onceRadios[0].p.onChange({ target: { checked: true } })
  await settle()
  const onceEntry = server.entries.find((e) => e.id === 'ai-once')
  assert.equal(onceEntry.once, false)
  assert.equal(onceEntry.enabled, true, '开关不受影响')

  // 再切回一次性
  const longRadios = findAll((n) => n.t === 'input' && n.p.type === 'radio' && n.p.name === 'once-ai-once')
  await longRadios[1].p.onChange({ target: { checked: true } })
  await settle()
  assert.equal(server.entries.find((e) => e.id === 'ai-once').once, true, '切回一次性')
})


test('手填草稿：设置页工具栏「自己填（免费）」与草稿箱/一键概括并列，点击直达手填界面', async () => {
  fresh()
  await settle()
  // 工具栏第三个按钮就在（来自插件页），与草稿箱/一键概括并列
  const toolbarBtn = button('自己填（免费）')
  assert.ok(toolbarBtn, '工具栏应有「自己填（免费）」按钮')
  await clickNode(toolbarBtn)
  renderApp()
  // 直达手填界面（不用经过一键概括的选对话/确认步骤）
  const inputs = findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('自己写一句话'))
  assert.equal(inputs.length, 2, '插件 tab 直达手填：p1（可覆盖）+ p2；本地去本地 tab 填')
  change(inputs[1], '手填来自工具栏')
  renderApp()
  await click('存进草稿箱（免费）')
  await settle()
  const call = server.calls.find((c) => c.url === '/dsh-carpool/drafts/manual')
  assert.ok(call, '工具栏入口也走 /drafts/manual')
  assert.deepEqual(call.body.items, [{ id: 'p2', line: '手填来自工具栏' }])
  // 加入顺风车
  await draftPickBox('p2').p.onChange({ target: { checked: true } })
  renderApp()
  await click('加入顺风车')
  await settle()
  assert.equal(server.entries.find((e) => e.id === 'p2').line, '手填来自工具栏')
})

test('手填草稿：草稿箱按钮常驻；空箱点开显示两条装货路径，自己填一路走通', async () => {
  fresh()
  await settle()
  // 草稿箱是空的，但按钮依然常驻（不再凭空消失）
  const boxBtn = button('草稿箱')
  assert.ok(boxBtn, '空草稿箱时按钮也应显示')
  await clickNode(boxBtn)
  renderApp()
  assert.ok(treeText().includes('草稿箱是空的'), '空箱要有明确提示')
  // 走「自己填」路径
  await click('自己填（免费）——给还没写「一句话」的插件 / 本地本事手动补')
  renderApp()
  const inputs = findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('自己写一句话'))
  assert.equal(inputs.length, 2, '空箱直达手填：p1 + p2（插件 tab）')
  change(inputs[1], '空箱也能手填')
  renderApp()
  await click('存进草稿箱（免费）')
  await settle()
  await draftPickBox('p2').p.onChange({ target: { checked: true } })
  renderApp()
  await click('加入顺风车')
  await settle()
  assert.equal(server.entries.find((e) => e.id === 'p2').line, '空箱也能手填')
})

test('本地条目：AI 概括补充（命令行/路径）持久保存；概括配置页自动带出', async () => {
  fresh()
  await settle()
  // 本地页：l1 行有「AI 概括补充」按钮，点开两个输入框
  await click('本地（1）')
  renderApp()
  const extraBtn = button('AI 概括补充 ▾')
  assert.ok(extraBtn, '本地条目应有「AI 概括补充」按钮')
  await clickNode(extraBtn)
  renderApp()
  const inputs = findAll((n) => n.t === 'input' && (
    String(n.p.placeholder || '').includes('命令行') || String(n.p.placeholder || '').includes('磁盘路径')
  ))
  assert.equal(inputs.length, 2, '展开后两个输入框')
  const cmdInput = inputs.find((n) => String(n.p.placeholder).includes('命令行'))
  const locInput = inputs.find((n) => String(n.p.placeholder).includes('磁盘路径'))
  change(cmdInput, 'rvc infer --help')
  change(locInput, 'D:/tools/rvc')
  renderApp()
  // 重渲染后取新节点再失焦（旧节点的闭包里 state 还是旧值）
  const inputs2 = findAll((n) => n.t === 'input' && (
    String(n.p.placeholder || '').includes('命令行') || String(n.p.placeholder || '').includes('磁盘路径')
  ))
  await inputs2.find((n) => String(n.p.placeholder).includes('命令行')).p.onBlur({ target: inputs2[0] })
  await inputs2.find((n) => String(n.p.placeholder).includes('磁盘路径')).p.onBlur({ target: inputs2[1] })
  await settle()
  // 各自失焦保存
  const saves = server.calls.filter((c) => c.url === '/dsh-carpool/entry/save' && (c.body.command !== undefined || c.body.path !== undefined))
  assert.ok(saves.some((c) => c.body.command === 'rvc infer --help'), '命令行落库')
  assert.ok(saves.some((c) => c.body.path === 'D:/tools/rvc'), '路径落库')
  assert.equal(server.entries.find((e) => e.id === 'l1').command, 'rvc infer --help')

  // 概括配置页（本地 tab 打开）：自动带出已存的值
  await click('一键概括')
  await settle()
  const cfgInputs = findAll((n) => n.t === 'input' && (
    String(n.p.placeholder || '').includes('命令行') || String(n.p.placeholder || '').includes('磁盘路径')
  ))
  assert.equal(cfgInputs.length, 2, 'l1 默认 AI 概括 → 展开补充区')
  const cfgCmd = cfgInputs.find((n) => String(n.p.placeholder).includes('命令行'))
  const cfgLoc = cfgInputs.find((n) => String(n.p.placeholder).includes('磁盘路径'))
  assert.equal(cfgCmd.p.value, 'rvc infer --help', '带出落盘的命令行')
  assert.equal(cfgLoc.p.value, 'D:/tools/rvc', '带出落盘的路径')
})

test('本地一键概括：弹窗里快速批量加新本事 → 出现在清单 → 逐条配置后走 AI', async () => {
  fresh()
  await settle()
  await click('本地（1）')
  renderApp()
  await click('一键概括')
  await settle()
  // 快速加两条
  const nameInput = findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('名字随便起'))[0]
  assert.ok(nameInput, '应有快速加输入框')
  change(nameInput, 'RVC')
  renderApp()
  await click('加进清单')
  await settle()
  const nameInput2 = findAll((n) => n.t === 'input' && String(n.p.placeholder || '').includes('名字随便起'))[0]
  change(nameInput2, '配音脚本')
  renderApp()
  await click('加进清单')
  await settle()
  // 两条都进了清单（l1 原有的 + 新加的 2 条 = 3 条，全默认 AI）
  assert.ok(treeText().includes('将 AI 概括 3 条'), 'l1 + RVC + 配音脚本，实际：' + (() => { const t = treeText(); const i = t.indexOf('将 AI 概括'); return t.slice(i, i + 24) + ' | created=' + server.calls.filter((c) => c.url === '/dsh-carpool/entry/create').length })())
  assert.ok(treeText().includes('RVC') && treeText().includes('配音脚本'))
  // 主界面条目表也同步出现（enabled=false，还没句子不占提醒）
  const created = server.calls.filter((c) => c.url === '/dsh-carpool/entry/create')
  assert.equal(created.length, 2)
  assert.deepEqual(created.map((c) => c.body.name), ['RVC', '配音脚本'])
  assert.equal(created[0].body.line, '', '快速加不留句子')
  assert.ok(created.every((c) => c.body.name && !server.entries.find((e) => e.name === c.body.name).enabled), '空句子的默认不参与提醒')

  // 走 AI：展开对话 → 选面试复盘 → 确认 → start ids 含 3 条本地
  await click('选一条旧对话来概括 ▾（填完概括要求就点这个）')
  await settle()
  await clickNode(findAll((n) => n.t === 'button' && textOf(n).includes('面试复盘'))[0])
  renderApp()
  await click('确认发送（会消耗 token）')
  await settle()
  const start = summarizeStartCalls()[0]
  assert.equal(start.body.ids.length, 3, '三条本地本事全部交给 AI')
  assert.ok(start.body.ids.every((id) => id.startsWith('l1') || id.startsWith('local-')), '全是本地来源')
  assert.deepEqual(start.body.localExtras.l1, { command: '', path: '', unknown: false })
  // 收尾：让概括任务结束，否则自动轮询的 timer 挂着，测试进程退不出去
  server.summarize.status = { status: 'done', drafts: [{ id: 'l1', name: '周报模板', oldLine: '', line: 'AI 概括的周报句子', note: '' }] }
  await settle()
})
