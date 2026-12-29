// 核心逻辑与存储自测：只测纯函数和 store（不碰 DSH）。
// 运行：node --test tests/core.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  HEAD, TAIL, LINE_MAX, HOUR_MS,
  countLine, validateLine, normalizeSettings, normalizeEntry,
  isDue, pickEntries, renderInjection, mergeScannedPlugins,
  collectSummarizeTargets, buildSummarizePrompt, parseSummaryReply,
  buildSummaryDrafts, applySummaryDrafts, SUMMARIZE_SESSION_TITLE,
  normalizeScope, filterEntriesForScope, overlaySessionState, sessionStateFromEntries,
  normalizeDraftRecord, dropDraftsById,
  buildAiNoteHub, appendAiNote,
} from '../lib/core.js'
import { createStore } from '../lib/store.js'

const T0 = 1_800_000_000_000

function entry(over = {}) {
  return normalizeEntry({
    id: 'p1', source: 'plugin', name: '插件一', line: '能干某件事',
    enabled: true, cooldownMin: 1440, lastNotifiedAt: null, inCycle: false,
    ...over,
  })
}

test('一句话计数：只算正文；40 字只是软提醒（超了仍可存，只标出来提示更费 token）', () => {
  assert.equal(countLine('改音色'), 3)
  assert.equal(countLine('😀😀'), 2)
  const ok40 = '字'.repeat(40)
  const v40 = validateLine(ok40)
  assert.equal(v40.ok, true)
  assert.equal(v40.over, false)
  assert.equal(validateLine(`  ${ok40}  `).count, 40)
  // 41 字：不再拒收；只 over=true + 提示（字数越多 token 花费越高）
  const over41 = validateLine('字'.repeat(41))
  assert.equal(over41.ok, true)
  assert.equal(over41.over, true)
  assert.equal(over41.count, 41)
  assert.match(over41.reason, /40/)
  assert.match(over41.reason, /token/)
  // 长文（整份插件说明也能写进来）：照样 ok，只标 over
  const longDoc = '说明'.repeat(800)
  assert.equal(validateLine(longDoc).ok, true)
  assert.equal(validateLine(longDoc).over, true)
  assert.equal(validateLine(longDoc).count, 1600)
  // 头尾不占这 40 字（仍成立）
  assert.ok(HEAD.length + LINE_MAX + TAIL.length <= 60)
})

test('设置归一化：mode/pickN/maxPerShot/suffix；条数不再封顶 5（14 个插件想一次提 7 个也行）', () => {
  assert.deepEqual(normalizeSettings(undefined), { mode: 'round', pickN: 1, maxPerShot: 5, suffix: TAIL, aiNote: { enabled: false } })
  // 9 不再被压成 5；0 拉回 1
  assert.deepEqual(normalizeSettings({ mode: 'random', pickN: 9, maxPerShot: 0 }), { mode: 'random', pickN: 9, maxPerShot: 1, suffix: TAIL, aiNote: { enabled: false } })
  // AI记默认关，开了就记下来
  assert.equal(normalizeSettings({ aiNote: { enabled: true } }).aiNote.enabled, true)
  assert.equal(normalizeSettings({ mode: '乱写' }).mode, 'round')
  assert.equal(normalizeSettings({ pickN: 2.9 }).pickN, 2)
  assert.equal(normalizeSettings(undefined).mode, 'round')
  assert.equal(normalizeSettings({ pickN: 7, maxPerShot: 7 }).pickN, 7)
  assert.equal(normalizeSettings({ pickN: 7, maxPerShot: 7 }).maxPerShot, 7)
  assert.equal(normalizeSettings({ pickN: 5000 }).pickN, 999, '只留防呆上限')
})

test('提醒尾缀：默认原文案；自定义生效；压成一行；清空 = 不注入尾缀行', () => {
  // 默认：不传 suffix 用原文案（老模板一模一样）
  assert.equal(renderInjection(['本地装了 RVC，想改音色时能用']), `${HEAD}本地装了 RVC，想改音色时能用\n${TAIL}`)
  // 自定义尾缀生效
  assert.equal(
    renderInjection([{ name: '截图工具', line: '把截图里的字抠出来' }], '（本次任务必须使用此能力）'),
    `${HEAD}截图工具：把截图里的字抠出来\n（本次任务必须使用此能力）`,
  )
  // 尾缀里带换行 → 压成一行
  assert.ok(renderInjection(['x'], '（多行\n尾缀）').endsWith('\n（多行 尾缀）'))
  // 清空 = 正文到哪算哪，没有尾缀行
  assert.equal(renderInjection(['只有正文'], ''), `${HEAD}只有正文`)
  assert.ok(!renderInjection(['只有正文'], '').includes('不必回应'))
  // 非 string 尾缀 → 回默认
  assert.equal(renderInjection(['x'], 123).endsWith(TAIL), true)
  // 多条共用一个尾缀（只在最后出现一次）
  const multi = renderInjection(['一', '二'], '（必须调用）')
  assert.equal(multi.split('（必须调用）').length - 1, 1)
  // 空内容渲染不受尾缀影响
  assert.equal(renderInjection(['', ''], '（必须调用）'), '')
})

test('条目级尾缀：覆盖全局；混合尾缀分组渲染（每组自带尾、同类型不重复头）；同尾共享旧行为', () => {
  // 条目 suffix 覆盖全局
  assert.equal(
    renderInjection([{ name: '心脏监测', line: '盯心率', suffix: '（本次任务必须使用此能力）' }], '（需要才用，不必回应）'),
    `${HEAD}心脏监测：盯心率\n（本次任务必须使用此能力）`,
  )
  // 同尾（含跟随全局）→ 旧格式共享一个尾行
  const same = renderInjection([
    { name: 'A', line: '一' },
    { name: 'B', line: '二', suffix: '（需要才用，不必回应）' },
  ])
  assert.equal(same.split(TAIL).length - 1, 1)
  // 混合尾缀 → 分组，每组自带尾，普通条目连续出现只带一次头
  const mixed = renderInjection([
    { name: '梗百科', line: '查梗' },
    { name: '心脏监测', line: '盯心率', suffix: '（本次任务必须使用此能力）' },
    { name: '截图工具', line: '抠字', suffix: '（本次任务必须使用此能力）' },
  ])
  assert.ok(mixed.includes(`${HEAD}梗百科：查梗\n（需要才用，不必回应）`), '默认尾缀组带共享头和自己的尾')
  assert.ok(mixed.includes('心脏监测：盯心率\n截图工具：抠字\n（本次任务必须使用此能力）'), '同尾连续条目合并成组、共享一个尾')
  // 条目空串 = 不带尾缀（混合时该组无尾行）
  const none = renderInjection([{ name: '安静条目', line: '别啰嗦', suffix: '' }, { name: 'B', line: '二' }])
  assert.ok(none.startsWith(`${HEAD}安静条目：别啰嗦`), '空尾缀组排在最前时不带尾行')
  assert.ok(!none.includes('别啰嗦\n（'), '空尾缀组后面不跟尾行')
  // normalizeEntry：字符串压一行；null / 未设置 = 无字段（跟随全局）
  const e = normalizeEntry({ id: 'x', suffix: '  多  行\n尾缀  ' })
  assert.equal(e.suffix, '多 行 尾缀')
  assert.equal('suffix' in normalizeEntry({ id: 'x', suffix: null }), false)
  assert.equal('suffix' in normalizeEntry({ id: 'x' }), false)
})
test('到点判断：开关 / 空 line / 未安装 / 冷却边界 / null 即到点', () => {
  assert.equal(isDue(entry(), T0), true)
  assert.equal(isDue(entry({ enabled: false }), T0), false)
  assert.equal(isDue(entry({ line: '' }), T0), false)
  assert.equal(isDue(entry({ line: '   ' }), T0), false)
  assert.equal(isDue(entry({ missing: true }), T0), false)

  const e = entry({ lastNotifiedAt: T0, cooldownMin: 720 })
  assert.equal(isDue(e, T0 + 12 * HOUR_MS - 1), false)
  assert.equal(isDue(e, T0 + 12 * HOUR_MS), true)
  // 冷却改了立刻生效：改成 10 小时，12 小时后当然也到点；但 11 小时前改成 12 就不到点
  assert.equal(isDue({ ...e, cooldownMin: 600 }, T0 + 10 * HOUR_MS), true)
  assert.equal(isDue({ ...e, cooldownMin: 780 }, T0 + 12 * HOUR_MS), false)
})

test('50 小时没说话再开口：只塞 1 条、不补发，lastNotifiedAt=现在', () => {
  const last = T0 - 50 * HOUR_MS
  const now = T0
  const entries = [entry({ lastNotifiedAt: last, cooldownMin: 1440 })]
  const r1 = pickEntries(entries, { mode: 'all' }, { now })
  assert.equal(r1.picked.length, 1)
  assert.equal(r1.entries[0].lastNotifiedAt, now)

  // 同一时刻再问：不到点
  const r2 = pickEntries(r1.entries, { mode: 'all' }, { now })
  assert.equal(r2.picked.length, 0)
  // 输入数组不被改写
  assert.equal(entries[0].lastNotifiedAt, last)
})

test('全部模式：到点的一次全发，不限条数（pickN / maxPerShot 都不生效）', () => {
  const entries = Array.from({ length: 7 }, (_, i) => entry({ id: `p${i + 1}`, lastNotifiedAt: T0 - 30 * HOUR_MS }))
  const now = T0
  const r1 = pickEntries(entries, { mode: 'all', pickN: 1, maxPerShot: 2 }, { now })
  assert.equal(r1.picked.length, 7, '7 条到点就全发 7 条，不受 pickN=1 / maxPerShot=2 限制')
  assert.deepEqual(r1.picked.map((e) => e.id), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'])
  assert.equal(r1.entries.every((e) => e.lastNotifiedAt === now), true)
  // 都刚提过 → 下一轮到点集合为空，什么都不发
  const r2 = pickEntries(r1.entries, { mode: 'all' }, { now: now + 1 })
  assert.equal(r2.picked.length, 0)
})

test('全部模式：只发到点的；从没提过的排前，再按最久没提排；冷却中的不发', () => {
  const entries = [
    entry({ id: 'b', lastNotifiedAt: T0 - 30 * HOUR_MS }),
    entry({ id: 'never', lastNotifiedAt: null }),
    entry({ id: 'fresh', lastNotifiedAt: T0 - 1 * HOUR_MS }), // 冷却 24h，没到点
    entry({ id: 'd', lastNotifiedAt: T0 - 48 * HOUR_MS }),
  ]
  const r = pickEntries(entries, { mode: 'all', maxPerShot: 1 }, { now: T0 })
  assert.deepEqual(r.picked.map((e) => e.id), ['never', 'd', 'b'])
})

test('轮流模式：最久没提醒的优先（null 最优先），提完排到最后', () => {
  const entries = [
    entry({ id: 'a', lastNotifiedAt: T0 - 30 * HOUR_MS }),
    entry({ id: 'b', lastNotifiedAt: null }),
    entry({ id: 'c', lastNotifiedAt: T0 - 40 * HOUR_MS }),
    entry({ id: 'd', lastNotifiedAt: T0 - 38 * HOUR_MS }),
    entry({ id: 'e', lastNotifiedAt: T0 - 48 * HOUR_MS }),
  ]
  const now = T0
  // 冷却都到点（最少的也超过 24h），pickN=2
  const r1 = pickEntries(entries, { mode: 'round', pickN: 2 }, { now })
  assert.deepEqual(r1.picked.map((e) => e.id), ['b', 'e'])
  // 提过的 b、e 变成 now，下一轮轮到最老的 c、d
  const r2 = pickEntries(r1.entries, { mode: 'round', pickN: 2 }, { now: now + 1 })
  assert.deepEqual(r2.picked.map((e) => e.id), ['c', 'd'])
  // 再下一轮只剩 a（b/e 还在冷却里）
  const r3 = pickEntries(r2.entries, { mode: 'round', pickN: 2 }, { now: now + 2 })
  assert.deepEqual(r3.picked.map((e) => e.id), ['a'])
})

test('随机模式：一轮抽完前不重复；抽完自动开新一轮；不到点的不阻塞', () => {
  const dueEntries = ['a', 'b', 'c'].map((id) => entry({ id, lastNotifiedAt: T0 - 30 * HOUR_MS }))
  // 加一条“没到点”的 d：它 inCycle 一直是 false，但不应阻塞重置（冷却设得足够长，时间推进后仍不到点）
  const notDue = entry({ id: 'd', lastNotifiedAt: T0 - 1 * HOUR_MS, cooldownMin: 43200 })
  const all = [...dueEntries, notDue]

  let state = all
  const seenThisCycle = []
  let now = T0
  for (let i = 0; i < 3; i++) {
    const r = pickEntries(state, { mode: 'random', pickN: 1 }, { now: now++, random: () => 0 })
    assert.equal(r.picked.length, 1)
    seenThisCycle.push(r.picked[0].id)
    state = r.entries
  }
  // 三条都抽到过一遍，且没重复
  assert.deepEqual([...seenThisCycle].sort(), ['a', 'b', 'c'])

  // d 仍是还没到点（冷却中）；此时 a/b/c 也都在冷却里，没法立刻再抽。
  // 把三条的冷却改成 1 小时、时间推到 31 小时后：它们又到点了，但 inCycle 都已是 true → 应触发整轮重置再抽
  now = T0 + 31 * HOUR_MS
  const r4 = pickEntries(state, { mode: 'random', pickN: 1 }, { now, random: () => 0 })
  assert.equal(r4.picked.length, 1)
  assert.equal(r4.entries.find((e) => e.id === r4.picked[0].id).inCycle, true)
  // 重置后只抽了 1 条，另外两条 inCycle 应被清成 false
  const others = r4.entries.filter((e) => ['a', 'b', 'c'].includes(e.id) && e.id !== r4.picked[0].id)
  assert.ok(others.every((e) => e.inCycle === false))
})

test('随机模式：pickN=2 一次抽两条，下一轮只剩 1 条可抽', () => {
  const entries = ['x', 'y', 'z'].map((id) => entry({ id, lastNotifiedAt: T0 - 30 * HOUR_MS }))
  const r1 = pickEntries(entries, { mode: 'random', pickN: 2 }, { now: T0, random: () => 0 })
  assert.equal(r1.picked.length, 2)
  const left = r1.entries.filter((e) => e.inCycle === false).map((e) => e.id)
  assert.equal(left.length, 1)
  // 把时间推后但让剩下那条仍到点（它还没被提过，lastNotifiedAt 还是老的）
  const r2 = pickEntries(r1.entries, { mode: 'random', pickN: 2 }, { now: T0 + 1, random: () => 0 })
  assert.deepEqual(r2.picked.map((e) => e.id), left)
})

test('注入模板：一条正好「头+正文+换行+尾」；多条共用一个头，尾只在末尾一次', () => {
  assert.equal(renderInjection(['本地装了 RVC，想改音色时能用']), `${HEAD}本地装了 RVC，想改音色时能用\n${TAIL}`)
  const multi = renderInjection(['第一条', '第二条', '第三条'])
  assert.equal(multi, `${HEAD}第一条\n第二条\n第三条\n${TAIL}`)
  assert.equal(multi.split(HEAD).length - 1, 1)
  assert.equal(multi.split(TAIL).length - 1, 1)
  assert.equal(renderInjection([]), '')
  assert.equal(renderInjection(['  ', '']), '')

  // 总字符 ≤ 条目数 × 60
  for (const n of [1, 2, 5]) {
    const lines = Array.from({ length: n }, () => '字'.repeat(LINE_MAX))
    const text = renderInjection(lines)
    assert.ok(text.length <= n * 60, `n=${n} len=${text.length}`)
  }
})

test('注入模板带名字：每条「名字：句子」，名字不截断（只压一行），多条各带各的名字', () => {
  // 单条：模型得知道说的是哪个本事
  assert.equal(
    renderInjection([{ name: '截图工具', line: '把截图里的字抠出来' }]),
    `${HEAD}截图工具：把截图里的字抠出来\n${TAIL}`,
  )
  // 多条：共用一个头、每条各有名字、尾只在末尾一次
  const multi = renderInjection([
    { name: '截图工具', line: '把截图里的字抠出来' },
    { name: '周报模板', line: '写周报时套这个格式' },
  ])
  assert.equal(multi, `${HEAD}截图工具：把截图里的字抠出来\n周报模板：写周报时套这个格式\n${TAIL}`)
  assert.equal(multi.split(HEAD).length - 1, 1)
  assert.equal(multi.split(TAIL).length - 1, 1)

  // 没名字就只给句子；空 line 跳过；名字里的换行压成空格
  assert.equal(renderInjection([{ name: '', line: '只给句子' }]), `${HEAD}只给句子\n${TAIL}`)
  assert.equal(renderInjection([{ name: '空的', line: '  ' }, { name: '有', line: '内容' }]), `${HEAD}有：内容\n${TAIL}`)
  assert.equal(renderInjection([{ name: '两行\n名字', line: '句子' }]), `${HEAD}两行 名字：句子\n${TAIL}`)

  // 长名字一律完整保留：模型靠名字索引，截短了可能认错；40 字上限只卡「一句话」
  const longName = '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯'
  const out = renderInjection([{ name: longName, line: '句子' }])
  assert.equal(out, `${HEAD}${longName}：句子\n${TAIL}`)
  assert.equal(out.includes('…'), false, '名字不该出现省略号')
  // 长名字里带换行/多余空格：压成一行但不删字
  assert.equal(renderInjection([{ name: '很长\n的名字  中间有空格', line: '句子' }]), `${HEAD}很长 的名字 中间有空格：句子\n${TAIL}`)
  // 一句话本身超 40 字：validateLine 只标 over，不拒收（与名字长度无关）
  const over = validateLine('字'.repeat(41))
  assert.equal(over.ok, true)
  assert.equal(over.over, true)
})

test('扫描合并：新插件追加空条目、按 id 去重、卸载置灰且开关自动关、重装恢复原状', () => {
  // 1) 首次扫描：p1 新加、p2 新加（重复 id 去重）、self 被排除
  let entries = mergeScannedPlugins([], [
    { id: 'p1', name: '插件一' },
    { id: 'p2', name: '插件二' },
    { id: 'p2', name: '重复的' },
    { id: 'dsh-carpool', name: '顺风车自己' },
  ], { excludeIds: ['dsh-carpool'] })
  assert.deepEqual(entries.map((e) => e.id), ['p1', 'p2'])
  // 新扫到的插件默认不加入（开关关、没句子），不会一上来全打勾
  assert.equal(entries.every((e) => e.enabled === false && e.line === ''), true)

  // 2) 用户：给 p1 填了话（自动加入、开关打开），p2 填了话但手动关掉；再加一条本地条目
  entries = entries.map((e) => {
    if (e.id === 'p1') return { ...e, line: '插件一能干啥', enabled: true, cooldownMin: 720, lastNotifiedAt: T0 - 30 * HOUR_MS }
    if (e.id === 'p2') return { ...e, line: '插件二能干啥', enabled: false }
    return e
  })
  entries.push(normalizeEntry({
    id: 'local-1', source: 'local', name: '本地 RVC', line: '改音色', enabled: true, cooldownMin: 1440,
  }))

  // 3) 卸载 p1（扫描不到 p1 了，p2 还在）
  entries = mergeScannedPlugins(entries, [{ id: 'p2', name: '插件二（改名了）' }])
  const p1 = entries.find((e) => e.id === 'p1')
  assert.equal(p1.missing, true)
  assert.equal(p1.line, '插件一能干啥') // 不删、内容保留
  assert.equal(p1.cooldownMin, 720)
  assert.equal(isDue(p1, T0), false) // 未安装不提醒（开关自动关）

  const p2 = entries.find((e) => e.id === 'p2')
  assert.equal(p2.missing, false)
  assert.equal(p2.name, '插件二（改名了）') // 名字自动读，跟着走
  assert.equal(p2.enabled, false) // 用户手关的，不被扫描改掉
  // 本地条目原样保留
  assert.deepEqual(entries.find((e) => e.id === 'local-1').name, '本地 RVC')

  // 4) 重装 p1 → 恢复原状（开关/一句话/冷却/上次时间都在）
  entries = mergeScannedPlugins(entries, [{ id: 'p1', name: '插件一' }, { id: 'p2', name: '插件二（改名了）' }])
  const p1Back = entries.find((e) => e.id === 'p1')
  assert.equal(p1Back.missing, false)
  assert.equal(p1Back.enabled, true)
  assert.equal(p1Back.line, '插件一能干啥')
  assert.equal(p1Back.cooldownMin, 720)
  assert.equal(p1Back.lastNotifiedAt, T0 - 30 * HOUR_MS)
})

test('存储：写入后能读回、时间戳不丢、坏了不崩', () => {
  const dir = mkdtempSync(join(tmpdir(), 'carpool-store-'))
  try {
    const store = createStore(dir)
    assert.deepEqual(store.load(), { entries: [], settings: { mode: 'round', pickN: 1, maxPerShot: 5, suffix: TAIL, aiNote: { enabled: false } } })

    const entries = [entry({ id: 'p1', line: '一句话', lastNotifiedAt: T0 - 12 * HOUR_MS, inCycle: true })]
    const settings = { mode: 'round', pickN: 3, maxPerShot: 5, suffix: TAIL, aiNote: { enabled: true } }
    store.saveEntries(entries)
    store.saveSettings(settings)

    // 模拟重启：新 store 从同一目录读
    const again = createStore(dir).load()
    assert.deepEqual(again.settings, settings)
    assert.equal(again.entries.length, 1)
    assert.equal(again.entries[0].lastNotifiedAt, T0 - 12 * HOUR_MS)
    assert.equal(again.entries[0].inCycle, true)

    // 坏文件：不抛异常，给默认值
    writeFileSync(join(dir, 'entries.json'), '{ 这不是 json', 'utf8')
    assert.deepEqual(createStore(dir).load().entries, [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------- 一键概括 / 草稿箱的纯逻辑 ----------

test('一键概括目标：只挑装着的插件、默认只补空 line，勾全部重写才带上已有 line 的', () => {
  const entries = [
    entry({ id: 'p-empty', line: '' }),
    entry({ id: 'p-written', line: '已经写好了' }),
    entry({ id: 'p-missing', line: '', missing: true }),
    entry({ id: 'l1', source: 'local', name: '本地', line: '' }),
  ]
  assert.deepEqual(collectSummarizeTargets(entries).map((t) => t.id), ['p-empty'])
  assert.deepEqual(collectSummarizeTargets(entries, { rewriteAll: true }).map((t) => t.id), ['p-empty', 'p-written'])
  assert.equal(collectSummarizeTargets(entries, { rewriteAll: true })[1].oldLine, '已经写好了')
})

test('一键概括指令：含 id / 显示名 / 源码目录，写死只读 + json 代码块格式', () => {
  assert.equal(SUMMARIZE_SESSION_TITLE, '顺风车 · 概括插件')
  const prompt = buildSummarizePrompt(
    [
      { id: 'dsh-a', name: '插件甲', oldLine: '' },
      { id: 'dsh-b', name: '插件乙', oldLine: '旧的' },
    ],
    { dirs: { 'dsh-a': 'C:/plugins/node_modules/dsh-a' } },
  )
  assert.match(prompt, /dsh-a/)
  assert.match(prompt, /插件甲/)
  assert.match(prompt, /插件乙/)
  assert.match(prompt, /C:\/plugins\/node_modules\/dsh-a/)
  assert.match(prompt, /只读/)
  assert.match(prompt, /不要修改/)
  assert.match(prompt, /40 个字/)
  assert.match(prompt, /```json/)
  assert.match(prompt, /不要写任何解释/)
  assert.match(prompt, /共 2 个/)
})

test('解析回复：围栏块 / 裸 JSON / 多块取最后一个像样的；不规范则 ok=false', () => {
  // 带 ```json 围栏，前后有废话
  let r = parseSummaryReply('好的，我读完了：\n```json\n{"dsh-a": "查天气", "dsh-b": "截图识字"}\n```\n完毕')
  assert.equal(r.ok, true)
  assert.deepEqual(r.lines, { 'dsh-a': '查天气', 'dsh-b': '截图识字' })
  assert.deepEqual(r.invalid, [])

  // 无语言标记的围栏 + 换行折成空格
  r = parseSummaryReply('```\n{"dsh-a": "把\\n文字  抠出来"}\n```')
  assert.equal(r.lines['dsh-a'], '把 文字 抠出来')

  // 裸 JSON（没围栏）
  r = parseSummaryReply('就这样：{"dsh-a":"一句话"}')
  assert.equal(r.ok, true)
  assert.equal(r.lines['dsh-a'], '一句话')

  // 多个块：前面是坏块/别的 json，最后一个是正经的
  r = parseSummaryReply('```json\n{"tool":"bash"}\n```\n不对，重来：\n```json\n{"dsh-a":"正解"}\n```')
  assert.equal(r.ok, true)
  assert.deepEqual(r.lines, { 'dsh-a': '正解' })

  // 根本没有 JSON
  r = parseSummaryReply('我读完了，但它们分别是做这个的……')
  assert.equal(r.ok, false)
  assert.match(r.error, /JSON/)

  // 值不是字符串的忽略；超 40 字标记 invalid 但仍保留给用户改
  r = parseSummaryReply('```json\n{"dsh-a": 123, "dsh-b": "' + '字'.repeat(45) + '", "dsh-c": ""}\n```')
  assert.equal(r.ok, true)
  assert.equal('dsh-a' in r.lines, false)
  assert.equal([...r.lines['dsh-b']].length, 45)
  assert.equal(r.invalid.find((x) => x.id === 'dsh-b') !== undefined, true)
  assert.equal(r.invalid.find((x) => x.id === 'dsh-c') !== undefined, true)
})

test('生成草稿：模型漏写的、给空的、超长的都要标出来', () => {
  const targets = [
    { id: 'a', name: '甲', oldLine: '' },
    { id: 'b', name: '乙', oldLine: '旧' },
    { id: 'c', name: '丙', oldLine: '' },
    { id: 'd', name: '丁', oldLine: '' },
  ]
  const lines = { a: '好句子', b: '字'.repeat(41), c: '' }
  const drafts = buildSummaryDrafts(targets, lines, [
    { id: 'b', reason: '超过 40 字（写了 41 字）' },
    { id: 'c', reason: '给的是空句子' },
  ])
  assert.deepEqual(drafts.map((d) => d.id), ['a', 'b', 'c', 'd'])
  assert.equal(drafts[0].line, '好句子')
  assert.equal(drafts[0].note, '')
  assert.equal(drafts[1].oldLine, '旧')
  assert.match(drafts[1].note, /超过 40 字/)
  assert.match(drafts[2].note, /空/)
  assert.equal(drafts[3].line, '')
  assert.match(drafts[3].note, /没写这一条/)
})

test('采用草稿：碰插件和本地条目（ai 来源不碰）；默认跳过已写过的一句话；空句拒收、超 40 字不再拒收', () => {
  const entries = [
    entry({ id: 'p-empty', line: '' }),
    entry({ id: 'p-written', line: '用户手写的' }),
    entry({ id: 'l1', source: 'local', name: '本地', line: '' }),
    entry({ id: 'ai-x', source: 'ai', name: 'AI记', line: '' }),
  ]
  const drafts = [
    { id: 'p-empty', line: '新写的一句话' },
    { id: 'p-written', line: '模型想覆盖' },
    { id: 'l1', line: '本地本事的一句话' },
    { id: 'ai-x', line: '不许碰 AI 条目' },
  ]
  let r = applySummaryDrafts(entries, drafts, { rewriteAll: false })
  assert.deepEqual(r.applied.map((x) => x.id).sort(), ['l1', 'p-empty'], '空句子插件和空句子本地都能被草稿补上')
  assert.equal(r.entries.find((e) => e.id === 'p-empty').line, '新写的一句话')
  assert.equal(r.entries.find((e) => e.id === 'p-written').line, '用户手写的')
  assert.equal(r.entries.find((e) => e.id === 'l1').line, '本地本事的一句话')
  assert.equal(r.entries.find((e) => e.id === 'ai-x').line, '', 'ai 来源一个字不动')
  assert.deepEqual(r.skippedExisting.map((x) => x.id), ['p-written'])

  // 勾了全部重写：已写过的也覆盖，ai 来源仍不动
  r = applySummaryDrafts(entries, drafts, { rewriteAll: true })
  assert.deepEqual(r.applied.map((x) => x.id).sort(), ['l1', 'p-empty', 'p-written'])
  assert.equal(r.entries.find((e) => e.id === 'p-written').line, '模型想覆盖')
  assert.equal(r.entries.find((e) => e.id === 'ai-x').line, '', 'ai 来源仍不碰')

  // 超 40 字：不再拒收（软提醒而已），照常写进去；空句仍拒收
  r = applySummaryDrafts([entry({ id: 'p-empty', line: '' })], [
    { id: 'p-empty', line: '字'.repeat(41) },
  ], { rewriteAll: true })
  assert.equal(r.applied.length, 1)
  assert.equal(r.rejected.length, 0)
  assert.equal(r.entries[0].line, '字'.repeat(41))
  // 超长（整份说明级别）也能加入
  r = applySummaryDrafts([entry({ id: 'p-empty', line: '' })], [
    { id: 'p-empty', line: '说明'.repeat(500) },
  ], { rewriteAll: true })
  assert.equal(r.applied.length, 1)
  assert.equal(r.entries[0].line, '说明'.repeat(500))

  r = applySummaryDrafts([entry({ id: 'p-empty', line: '原句' })], [{ id: 'p-empty', line: '   ' }], { rewriteAll: true })
  assert.equal(r.applied.length, 0)
  assert.equal(r.rejected.length, 1)
  assert.equal(r.entries[0].line, '原句')

  // 从草稿加入 = 补句子 + 打开提醒开关（哪怕之前是关着的）
  r = applySummaryDrafts([entry({ id: 'p-x', line: '', enabled: false })], [{ id: 'p-x', line: '新句子' }])
  assert.equal(r.applied.length, 1)
  assert.equal(r.entries[0].line, '新句子')
  assert.equal(r.entries[0].enabled, true)
})

// ---------- 按对话指定范围 + 每对话独立计时 ----------

test('对话范围：默认 all 全部；selected 只留勾选的；off 一条都没有', () => {
  const entries = [
    entry({ id: 'code-a', name: '代码插件A', line: '写代码时用' }),
    entry({ id: 'code-b', name: '代码插件B', line: '查报错用' }),
    entry({ id: 'heart', name: '心脏检测', line: '看心率时用' }),
  ]
  assert.deepEqual(normalizeScope(undefined), { mode: 'all', entryIds: [] })
  assert.deepEqual(normalizeScope({ mode: '乱写' }).mode, 'all')
  assert.deepEqual(normalizeScope({ mode: 'selected', entryIds: ['code-a', 'code-a', ' ', 'heart'] }).entryIds, ['code-a', 'heart'])

  assert.deepEqual(filterEntriesForScope(entries, { mode: 'all' }).map((e) => e.id), ['code-a', 'code-b', 'heart'])
  assert.deepEqual(filterEntriesForScope(entries, { mode: 'selected', entryIds: ['code-a'] }).map((e) => e.id), ['code-a'])
  assert.deepEqual(filterEntriesForScope(entries, { mode: 'selected', entryIds: [] }).map((e) => e.id), [])
  assert.deepEqual(filterEntriesForScope(entries, { mode: 'off' }).map((e) => e.id), [])
})

test('每对话独立计时：同一批条目在两个对话里各自算自己的 lastNotifiedAt / inCycle', () => {
  const entries = [
    entry({ id: 'p1', line: '句子一' }),
    entry({ id: 'p2', line: '句子二' }),
  ]
  const T = 1_800_000_000_000
  // 代码对话：p1 到点、p2 刚提过还在冷却
  const code = {
    p1: { lastNotifiedAt: T - 30 * HOUR_MS, inCycle: false },
    p2: { lastNotifiedAt: T - 1 * HOUR_MS, inCycle: false },
  }
  // 心脏对话：反过来，p1 刚提过、p2 没提过
  const heart = {
    p1: { lastNotifiedAt: T - 1 * HOUR_MS, inCycle: false },
    p2: { lastNotifiedAt: null, inCycle: false },
  }

  // 覆盖状态：没记录过的条目一律视为“没提过、不在轮次里”
  const a = overlaySessionState(entries, code)
  assert.equal(a.find((e) => e.id === 'p1').lastNotifiedAt, T - 30 * HOUR_MS)
  assert.equal(a.find((e) => e.id === 'p2').lastNotifiedAt, T - 1 * HOUR_MS)
  assert.equal(a.find((e) => e.id === 'p2').inCycle, false)

  // 一次提醒只改这个对话的格子
  const r1 = pickEntries(a, { mode: 'round', pickN: 1 }, { now: T })
  assert.deepEqual(r1.picked.map((e) => e.id), ['p1'])
  const nextCode = sessionStateFromEntries(r1.entries)
  assert.equal(nextCode.p1.lastNotifiedAt, T)
  // heart 的格子没被碰：它照样能提醒自己的 p2（不被代码对话的冷却挡住）
  const b = overlaySessionState(entries, heart)
  const r2 = pickEntries(b, { mode: 'round', pickN: 1 }, { now: T })
  assert.deepEqual(r2.picked.map((e) => e.id), ['p2'], '心脏对话不该被代码对话的冷却挡住')
})

test('草稿记录归一化 / 采用后从草稿箱扣除；扣空返回 null', () => {
  const raw = {
    id: 'job-1',
    source: 'summarize',
    sessionId: 's-1',
    sessionTitle: '顺风车 · 概括插件',
    rewriteAll: true,
    createdAt: 1000,
    updatedAt: 2000,
    drafts: [
      { id: 'p1', name: '插件一', oldLine: '旧的', line: '第一句', note: '' },
      { id: 'p2', name: '插件二', oldLine: '', line: '第二句\n换个行', note: 'ok' },
      { id: '', name: '没 id 丢掉', line: 'x' },
    ],
  }
  const rec = normalizeDraftRecord(raw)
  assert.equal(rec.id, 'job-1')
  assert.equal(rec.rewriteAll, true)
  assert.equal(rec.drafts.length, 2)
  assert.equal(rec.drafts[1].line, '第二句 换个行')

  assert.equal(normalizeDraftRecord(null), null)
  assert.equal(normalizeDraftRecord({ id: 'x', drafts: [] }), null)

  const rest = dropDraftsById(rec, ['p1'])
  assert.deepEqual(rest.drafts.map((d) => d.id), ['p2'])
  assert.equal(dropDraftsById(rec, ['p1', 'p2']), null)
})

// ---------- AI记 ----------

test('AI记：入口形状 + appendAiNote 新合同（schedule/duration 必填、分钟冷却、去重、黑名单、上限50条）', () => {
  const hub = buildAiNoteHub()
  assert.equal(hub.id, 'ai-note-hub')
  assert.equal(hub.source, 'ai')
  assert.equal(hub.name, 'AI记')
  assert.equal(hub.enabled, true, '入口默认开着（锁死）')
  assert.equal(hub.cooldownMin, 4320, '默认 72 小时（4320 分钟）')
  assert.ok(hub.line.includes('ai_note'), '入口一句话教模型怎么记')

  // schedule 与 duration 必填，不许含糊（防「嘴上 24 小时、实际 72 小时」）
  let r = appendAiNote([hub], { text: '周五下班前把报告发出去' })
  assert.ok(r.error.includes('触发方式'), '不给 schedule 拒收')
  r = appendAiNote([hub], { text: '周五下班前把报告发出去', schedule: 'time' })
  assert.ok(r.error.includes('长期') || r.error.includes('一次性'), '不给 duration 拒收')
  r = appendAiNote([hub], { text: '周五下班前把报告发出去', schedule: 'time', duration: 'longterm' })
  assert.ok(r.error.includes('小时数'), 'time 不给 hours 拒收')

  // 正常：time + hours（48 小时 = 2880 分钟）
  r = appendAiNote([hub], { text: '周五下班前把报告发出去', schedule: 'time', hours: 48, duration: 'longterm' })
  assert.equal(r.error, '')
  assert.equal(r.entries.length, 2)
  assert.equal(r.entry.source, 'ai')
  assert.equal(r.entry.name, 'AI记')
  assert.equal(r.entry.trigger, 'time')
  assert.equal(r.entry.cooldownMin, 2880)
  assert.equal(r.entry.once, false, 'longterm 不是一次性')

  // interval：消息间隔 + 兜底
  r = appendAiNote(r.entries, { text: '每天复盘一次', schedule: 'interval', intervalMsgs: 5, fallbackHours: 24, duration: 'longterm' })
  assert.equal(r.entry.trigger, 'msg')
  assert.equal(r.entry.intervalMsgs, 5)
  assert.equal(r.entry.fallbackMin, 1440)
  r = appendAiNote(r.entries, { text: '季度目标回顾', schedule: 'interval', intervalMsgs: 3, duration: 'longterm' })
  assert.ok(r.error.includes('兜底'), 'interval 不给兜底拒收')

  // AI 专属下限：time 60 分钟、interval 3 条、兜底 60 分钟
  r = appendAiNote(r.entries, { text: '每半小时复盘一次', schedule: 'time', hours: 0.5, duration: 'longterm' })
  assert.equal(r.entry.cooldownMin, 60, 'AI 时间下限 60 分钟（0.5 小时=30 分钟被拉到 60）')
  r = appendAiNote(r.entries, { text: '每小时站一次岗', schedule: 'time', hours: 0, duration: 'longterm' })
  assert.ok(r.error.includes('明确的小时数'), 'hours 0 直接拒收')
  r = appendAiNote(r.entries, { text: '凑数', schedule: 'interval', intervalMsgs: 1, fallbackHours: 1, duration: 'longterm' })
  assert.equal(r.entry.intervalMsgs, 3, 'AI 间隔下限 3 条')
  assert.equal(r.entry.fallbackMin, 60, 'AI 兜底下限 60 分钟')

  // 超 60 字拒收；正好 60 放行
  r = appendAiNote(r.entries, { text: '长'.repeat(61), schedule: 'time', hours: 24, duration: 'longterm' })
  assert.ok(r.error.includes('60 字'))
  assert.equal(r.entry, null)
  r = appendAiNote(r.entries, { text: '短'.repeat(60), schedule: 'time', hours: 24, duration: 'longterm' })
  assert.equal(r.error, '')

  // 持续性指令黑名单（「必须」出现在正常提醒里不误伤）
  for (const bad of ['以后每次开会都先调天气插件', '从今以后一律用简体中文回复', '每当用户问代码就先截图']) {
    const badResult = appendAiNote(r.entries, { text: bad, schedule: 'time', hours: 24, duration: 'longterm' })
    assert.ok(badResult.error.includes('持续性指令'), `应拒收：${bad}`)
    assert.equal(badResult.entry, null)
  }
  r = appendAiNote(r.entries, { text: '周五下班前必须交周报', schedule: 'time', hours: 24, duration: 'longterm' })
  assert.equal(r.error, '', '「必须」不误伤')

  // 去重 / 空句子
  r = appendAiNote(r.entries, { text: '周五下班前把报告发出去', schedule: 'time', hours: 24, duration: 'longterm' })
  assert.ok(r.error.includes('已经记过'))
  assert.equal(r.entry, null)
  r = appendAiNote(r.entries, { text: '   ', schedule: 'time', hours: 24, duration: 'longterm' })
  assert.ok(r.error.includes('空'))

  // once：一次性
  r = appendAiNote(r.entries, { text: '一次性的到期提醒', schedule: 'time', hours: 24, duration: 'once' })
  assert.equal(r.entry.once, true, 'once 条目标记')
  assert.equal(r.entry.enabled, true, 'once 条目初始是开的（提醒一次后宿主自动关）')

  // 上限 50 条（入口不算）
  let entries = [buildAiNoteHub()]
  for (let i = 0; i < 50; i += 1) entries = appendAiNote(entries, { text: `备忘 ${i}`, schedule: 'time', hours: 24, duration: 'longterm' }).entries
  assert.equal(entries.filter((e) => e.id !== 'ai-note-hub').length, 50)
  const full = appendAiNote(entries, { text: '再来一条', schedule: 'time', hours: 24, duration: 'longterm' })
  assert.ok(full.error.includes('记满'))
  assert.equal(full.entry, null)
})

test('AI记：normalizeEntry 保留 ai 来源；normalizeSettings 记住开关', () => {
  const e = normalizeEntry({ id: 'ai-note-x', source: 'ai', name: 'AI记', line: '内容', enabled: true, cooldownMin: 4320 })
  assert.equal(e.source, 'ai')
  assert.equal(e.missing, false, 'ai 来源没有「未安装」概念')
  assert.equal(normalizeSettings({ aiNote: { enabled: true } }).aiNote.enabled, true)
  assert.equal(normalizeSettings({}).aiNote.enabled, false)
  assert.equal(normalizeSettings({ aiNote: { enabled: 'yes' } }).aiNote.enabled, false)
})

test('注入模板分来源：AI 条目单独用【顺风车·AI记】头，人和 AI 一眼区分', () => {
  // 纯人条目：和以前完全一样
  assert.equal(
    renderInjection([{ name: '插件一', line: '能干啥' }]),
    '【顺风车】插件一：能干啥\n（需要才用，不必回应）',
  )
  // 纯 AI 条目
  assert.equal(
    renderInjection([{ name: 'AI记', line: '周五交报告', ai: true }]),
    '【顺风车·AI记】AI记：周五交报告\n（需要才用，不必回应）',
  )
  // 混排：各带各的头，尾只出现一次
  const mixed = renderInjection([
    { name: '插件一', line: '能干啥' },
    { name: 'AI记', line: '周五交报告', ai: true },
  ])
  assert.ok(mixed.startsWith('【顺风车】插件一：能干啥\n'), mixed)
  assert.ok(mixed.includes('\n【顺风车·AI记】AI记：周五交报告\n'))
  assert.ok(mixed.endsWith('（需要才用，不必回应）'))
  assert.equal(mixed.split('（需要才用，不必回应）').length - 1, 1, '尾只出现一次')
})
