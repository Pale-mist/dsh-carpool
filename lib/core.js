// dsh-carpool「顺风车」· 纯核心逻辑
//
// 这一层不碰 DSH、不碰网络、不碰真实时钟（now 从外面传进来），
// 只做这几件事：
//   1) 数据归一化（条目 / 全局设置）
//   2) 到点判断（isDue）
//   3) 这一轮该提醒谁（pickEntries：全部 / 随机 / 轮流）
//   4) 提醒长什么样（renderInjection：固定头尾模板）
//   5) 扫目录后的条目合并（mergeScannedPlugins）
//
// 之所以把纯逻辑单独拎出来：测试能直接喂假时间、喂固定随机数，
// 覆盖到点判断、投递模式、模板渲染、草稿解析与采用等所有规则。

/** 固定前缀（不占 40 字） */
export const HEAD = '【顺风车】'
/** AI 来源条目的独立前缀：一眼能看出「这是 AI 自己记的」，人和 AI 的备忘不会混在一起 */
export const AI_HEAD = '【顺风车·AI记】'
/** 固定后缀（不占 40 字） */
export const TAIL = '（需要才用，不必回应）' // 默认尾缀；全局设置里可自定义/清空（settings.suffix），不是固定模板
/**
 * 一句话的软提醒阈值：只算 line 本身。
 * 超过它不会拦保存/加入，只是界面变橙/变红并提示「字数越多 token 花费越高」；
 * 想要把整份插件说明塞进来也随你，不设硬上限。
 */
export const LINE_MAX = 40
/** 早期设计里的字符预算参考值（如今 40 字只是软提醒，不再据此拦截） */
export const ENTRY_CHAR_BUDGET = 60

export const HOUR_MS = 3_600_000

export const COOLDOWN_DEFAULT = 24
export const COOLDOWN_MIN = 1
export const COOLDOWN_MAX = 720

export const PICK_N_DEFAULT = 1
export const PICK_N_MIN = 1
// 不再定死 5：随你的条目数走，这里只留一个防呆上限
export const PICK_N_MAX = 999

export const MAX_PER_SHOT_DEFAULT = 5
export const MAX_PER_SHOT_MIN = 1
export const MAX_PER_SHOT_MAX = 999

export const MODES = ['all', 'random', 'round']

// ---------- AI记 ----------
/** AI记入口条目 id（唯一一条，开着就不许关、不许删——关了 AI 就忘了自己有 AI记）。 */
export const AI_NOTE_HUB_ID = 'ai-note-hub'
/** AI记条目的统一名字：模型看到「【顺风车】AI记：……」就知道是自己之前记的。 */
export const AI_NOTE_NAME = 'AI记'
/** 入口条目的一句话：告诉模型「你有 AI记、怎么记、记了会怎样」。 */
export const AI_NOTE_HUB_LINE = '你有AI记：调 ai_note 工具记下想提醒自己的事，顺风车会按时递给你。'
/** AI记默认提醒间隔（小时）：人和模型都没指定就按这个来。 */
export const AI_NOTE_DEFAULT_HOURS = 72
/** AI 写入的冷却下限（小时）：防它给自己写一条几小时一刷的「存在感条」；人手动改不受此限。 */
export const AI_NOTE_MIN_HOURS = 24
/** AI 写入的正文硬上限：AI记是「提醒」不是笔记本，太长每轮都费 token。 */
export const AI_NOTE_LINE_MAX = 60
/** AI记最多存多少条备忘：防止模型没完没了往里灌。 */
export const AI_NOTE_MAX = 50
/** AI 写入的时间下限（分钟）：1 小时——分钟级时代防「几分钟一刷」。 */
export const AI_NOTE_TIME_FLOOR = 60
/** AI 写入的消息间隔下限（条）：3——太密等于刷屏。 */
export const AI_NOTE_INTERVAL_FLOOR = 3
/**
 * AI 写入时拒收的「持续性指令」片段：这类内容一旦记下，会按冷却反复注入上下文，
 * 等于给 prompt injection 开了条持久化高速路。AI记只收「什么事、什么时候」的提醒，
 * 不收「以后都/每当/一律」式的行为规则。人手改不受此限。
 */
export const AI_NOTE_BANNED_PATTERNS = [
  /从今以后/,
  /以后(每次|都|一律|先|再)/,
  /无论何时/,
  /任何时候都/,
  /每当/,
  /一律/,
  /永远(都要|要|得)/,
  /无论什么.{0,8}都/,
  /不管.{0,10}都(要|得|先)/,
  /遇到.{0,10}(都要|就得|先调|先用)/,
]

/** AI记入口条目：AI记开着时自动补进条目表（enabled 恒为 true，host 和 UI 都不许改关）。 */
export function buildAiNoteHub() {
  return normalizeEntry({
    id: AI_NOTE_HUB_ID,
    source: 'ai',
    name: AI_NOTE_NAME,
    line: AI_NOTE_HUB_LINE,
    enabled: true,
    cooldownH: AI_NOTE_DEFAULT_HOURS,
    lastNotifiedAt: null,
    inCycle: false,
  })
}

/** 给 AI 备忘生成新 id（和本地条目一个套路，带 ai-note 前缀好认）。 */
export function newAiNoteId() {
  const uuid = globalThis.crypto?.randomUUID?.()
  return uuid ? `ai-note-${uuid}` : `ai-note-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * 往 AI记里记一条（模型通过 ai_note 工具写进来，人来删/改）。
 * AI 写入比人写更严（防「借道注入」）：
 * - 必须显式选择触发方式 schedule：'time'（按时间）或 'interval'（按消息间隔）——不给默认值，防「嘴上 24 小时、实际 72 小时」；
 * - schedule='time'：hours 必填（分钟级换算，AI 下限 60 分钟）；cooldownMin = hours*60；
 * - schedule='interval'：intervalMsgs 必填（AI 下限 3 条）+ fallbackHours 必填（兜底，AI 下限 60 分钟；0 不允许——AI 条目必须有兜底）；
 * - duration 必填：'longterm'（长期，进正常轮换）/ 'once'（一次性：提醒一次后由宿主自动关闭，不删除）；
 * - 正文压空白后超 AI_NOTE_LINE_MAX 字 → 拒；命中持续性指令黑名单 → 拒；
 * - 同一句话已记过 → 拒；备忘总量达到 AI_NOTE_MAX → 拒。
 * @returns {{ entries: object[], entry: object|null, error: string }}
 */
export function appendAiNote(entries, req = {}) {
  const list = Array.isArray(entries) ? entries.map((e) => normalizeEntry(e)) : []
  const line = String(req?.text ?? req?.note ?? '').replace(/\s+/g, ' ').trim()
  if (!line) return { entries: list, entry: null, error: '想记的内容是空的' }
  const count = countLine(line)
  if (count > AI_NOTE_LINE_MAX) {
    return {
      entries: list,
      entry: null,
      error: `AI记是提醒不是笔记本：现在 ${count} 字太长了，压到 ${AI_NOTE_LINE_MAX} 字以内（说清「什么事、什么时候」就够）`,
    }
  }
  if (AI_NOTE_BANNED_PATTERNS.some((re) => re.test(line))) {
    return {
      entries: list,
      entry: null,
      error: '这句像一条持续性指令（会被反复注入，AI记不收这类内容）；改成只说「什么事、什么时候想被提醒」',
    }
  }
  if (list.some((e) => e.source === 'ai' && e.line === line)) {
    return { entries: list, entry: null, error: '这句话已经记过了，不用重复记' }
  }
  const noteCount = list.filter((e) => e.source === 'ai' && e.id !== AI_NOTE_HUB_ID).length
  if (noteCount >= AI_NOTE_MAX) {
    return { entries: list, entry: null, error: `AI记已经记满 ${AI_NOTE_MAX} 条，先删几条旧的再记` }
  }

  const schedule = req?.schedule === 'interval' ? 'interval' : req?.schedule === 'time' ? 'time' : null
  if (!schedule) {
    return { entries: list, entry: null, error: '必须明确选择触发方式：按时间（time）还是按消息间隔（interval）' }
  }
  const duration = req?.duration === 'once' ? 'once' : req?.duration === 'longterm' ? 'longterm' : null
  if (!duration) {
    return { entries: list, entry: null, error: '必须明确选择提醒方式：长期（longterm）还是一次性（once）' }
  }

  let trigger = 'time'
  let cooldownMin = COOLDOWN_MIN_DEFAULT
  let intervalMsgs = INTERVAL_MSGS_DEFAULT
  let fallbackMin = FALLBACK_MIN_DEFAULT

  if (schedule === 'time') {
    const hours = Number(req?.hours)
    if (!Number.isFinite(hours) || hours <= 0) {
      return { entries: list, entry: null, error: '按时间提醒必须给一个明确的小时数（比如 1、24、72），不许含糊' }
    }
    // AI 下限 60 分钟（1 小时）：防几分钟一刷；上限 720 小时（30 天）
    cooldownMin = clampInt(Math.round(hours * 60), AI_NOTE_TIME_FLOOR, COOLDOWN_MIN_CEIL, COOLDOWN_MIN_DEFAULT)
  } else {
    const msgs = Number(req?.intervalMsgs)
    if (!Number.isFinite(msgs) || msgs <= 0) {
      return { entries: list, entry: null, error: '按消息间隔提醒必须给一个明确的间隔条数（比如 3、5、10）' }
    }
    const fbHours = Number(req?.fallbackHours)
    if (!Number.isFinite(fbHours) || fbHours <= 0) {
      return { entries: list, entry: null, error: '按消息间隔提醒必须给一个明确的兜底小时数（人离开太久时靠它强制提醒一次）' }
    }
    trigger = 'msg'
    intervalMsgs = clampInt(Math.round(msgs), AI_NOTE_INTERVAL_FLOOR, INTERVAL_MSGS_CEIL, INTERVAL_MSGS_DEFAULT)
    fallbackMin = clampInt(Math.round(fbHours * 60), AI_NOTE_TIME_FLOOR, FALLBACK_MIN_CEIL, FALLBACK_MIN_DEFAULT)
    cooldownMin = clampInt(Math.round(fbHours * 60), COOLDOWN_MIN_FLOOR, COOLDOWN_MIN_CEIL, COOLDOWN_MIN_DEFAULT)
  }

  const entry = normalizeEntry({
    id: newAiNoteId(),
    source: 'ai',
    name: AI_NOTE_NAME,
    line,
    enabled: true,
    cooldownMin,
    trigger,
    intervalMsgs,
    fallbackMin,
    once: duration === 'once',
    lastNotifiedAt: null,
    inCycle: false,
  })
  return { entries: [...list, entry], entry, error: '' }
}

export const DEFAULT_SETTINGS = Object.freeze({
  mode: 'round',
  pickN: PICK_N_DEFAULT,
  maxPerShot: MAX_PER_SHOT_DEFAULT,
  suffix: TAIL, // 提醒尾缀：全局设置里可自定义/清空，这里只是默认值
})

/** 压成整数并夹在范围内；不是数就用默认值。 */
function clampInt(value, min, max, fallback) {
  const n = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

/** 一句话“字数”：按 Unicode 字符数（中文一字一个，emoji 也算一个）。 */
export function countLine(text) {
  return [...String(text ?? '').trim()].length
}

/**
 * 整理一句话正文（只算 line 本身，不含头尾），并标出是否超过 40 字软阈值。
 * 不做硬性拦截：超 40 字仍 ok=true，只是 over=true，界面据此变红并提示更费 token。
 * @returns {{ ok: boolean, line: string, count: number, over: boolean, reason: string }}
 */
export function validateLine(text) {
  const line = String(text ?? '').trim()
  const count = [...line].length
  const over = count > LINE_MAX
  return { ok: true, line, count, over, reason: over ? `超过 ${LINE_MAX} 字（${count} 字），字数越多 token 花费越高` : '' }
}

/** 冷却小时归一化（旧接口兼容）：限定 1–720，非法值回默认 24。 */
export function normaliseCooldown(value) {
  return clampInt(value, COOLDOWN_MIN, COOLDOWN_MAX, COOLDOWN_DEFAULT)
}

// ---------- 分钟级冷却 / 消息间隔触发 / 时间兜底 ----------

/** 时间冷却的分钟范围：1 分钟 – 30 天；默认 24 小时（1440 分钟）。 */
export const COOLDOWN_MIN_FLOOR = 1
export const COOLDOWN_MIN_CEIL = 43200
export const COOLDOWN_MIN_DEFAULT = 1440
/** 消息间隔触发：上次提醒后攒够 N 条真人消息再提醒（N=1 即每条都提醒）。 */
export const INTERVAL_MSGS_FLOOR = 1
export const INTERVAL_MSGS_CEIL = 999
export const INTERVAL_MSGS_DEFAULT = 5
/** 消息间隔模式的时间兜底（分钟）：0 = 关闭兜底；默认 72 小时。 */
export const FALLBACK_MIN_FLOOR = 0
export const FALLBACK_MIN_CEIL = 43200
export const FALLBACK_MIN_DEFAULT = 4320
/** 触发方式：time（按时间冷却）/ msg（按消息间隔 + 时间兜底）。 */
export const TRIGGERS = ['time', 'msg']

/** 冷却分钟：优先 cooldownMin（分钟）；兼容旧 cooldownH（小时）换算；默认 24 小时。 */
function resolveCooldownMin(r) {
  if (Number.isFinite(r.cooldownMin)) {
    return clampInt(r.cooldownMin, COOLDOWN_MIN_FLOOR, COOLDOWN_MIN_CEIL, COOLDOWN_MIN_DEFAULT)
  }
  if (Number.isFinite(r.cooldownH)) {
    return clampInt(Math.round(r.cooldownH * 60), COOLDOWN_MIN_FLOOR, COOLDOWN_MIN_CEIL, COOLDOWN_MIN_DEFAULT)
  }
  return COOLDOWN_MIN_DEFAULT
}

/** 分钟数转人话：90 → 「1 小时 30 分钟」，60 → 「1 小时」，45 → 「45 分钟」，1440 → 「1 天」。 */
export function formatMinutes(min) {
  const n = Math.max(0, Math.trunc(Number(min) || 0))
  const days = Math.floor(n / 1440)
  const hours = Math.floor((n % 1440) / 60)
  const mins = n % 60
  const parts = []
  if (days) parts.push(`${days} 天`)
  if (hours) parts.push(`${hours} 小时`)
  if (mins || parts.length === 0) parts.push(`${mins} 分钟`)
  return parts.join(' ')
}

/** 全局设置归一化。 */
export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const mode = MODES.includes(r.mode) ? r.mode : DEFAULT_SETTINGS.mode
  // 提醒尾缀：全局设置可自定义（空字符串 = 不注入尾缀行）；只压成一行，不设硬长度上限
  // （和「一句话」同一个哲学：写长点只是多花 token，界面提示、不拦截、不截断）
  const suffix = typeof r.suffix === 'string' ? r.suffix.replace(/\s+/g, ' ').trim() : TAIL
  return {
    mode,
    pickN: clampInt(r.pickN, PICK_N_MIN, PICK_N_MAX, PICK_N_DEFAULT),
    maxPerShot: clampInt(r.maxPerShot, MAX_PER_SHOT_MIN, MAX_PER_SHOT_MAX, MAX_PER_SHOT_DEFAULT),
    suffix: suffix || '',
    // AI记：默认关着，必须人来开（界面 /ainote/enable 是唯一开关）
    aiNote: { enabled: r.aiNote?.enabled === true },
  }
}

/**
 * 单个条目归一化。
 * 约定：`enabled` 永远保存“用户自己的开关意愿”；插件未安装时用 `missing=true`
 * 表示“系统自动关”，界面上显示成关闭且不可操作。这样重装回来只要把 missing
 * 清掉，原开关状态自然恢复，不需要额外再存一份“以前开没开”。
 */
export function normalizeEntry(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  // 条目级尾缀覆盖：undefined = 跟随全局设置；'' = 不带尾缀；其他字符串 = 用这个尾缀（压成一行）
  // 条目级不提供自由输入（保持页面简洁），客户端下拉里只有预设与这两态。
  // 有覆盖时才输出 suffix 键；没有时键不存在（= 跟随全局），JSON 落盘自然省略
  const suffixOverride = typeof r.suffix === 'string' ? r.suffix.replace(/\s+/g, ' ').trim() : undefined
  // 来源三类：plugin（扫出来的插件）/ local（人手填）/ ai（AI记：模型用工具记的 + 入口条目）
  const source = r.source === 'local' ? 'local' : r.source === 'ai' ? 'ai' : 'plugin'
  const id = String(r.id ?? '').trim()
  return {
    id,
    source,
    name: String(r.name ?? '').trim(),
    line: String(r.line ?? '').trim(), // 不加字数上限：40 字只是软提醒，长文（整份说明）也能存
    enabled: r.enabled !== false,
    // 时间冷却（分钟）：兼容旧 cooldownH（小时）字段，内部统一为分钟
    cooldownMin: resolveCooldownMin(r),
    cooldownH: undefined, // 旧字段不再输出，统一走 cooldownMin
    // 触发方式：time（按时间冷却，默认）/ msg（按消息间隔 + 时间兜底）
    trigger: TRIGGERS.includes(r.trigger) ? r.trigger : 'time',
    intervalMsgs: clampInt(r.intervalMsgs, INTERVAL_MSGS_FLOOR, INTERVAL_MSGS_CEIL, INTERVAL_MSGS_DEFAULT),
    fallbackMin: clampInt(r.fallbackMin === undefined ? FALLBACK_MIN_DEFAULT : r.fallbackMin, FALLBACK_MIN_FLOOR, FALLBACK_MIN_CEIL, FALLBACK_MIN_DEFAULT),
    // 一次性提醒：提醒一次后由宿主自动关闭（不删除），可随时重新打开
    once: r.once === true,
    // 本地条目专属：给 AI 概括用的补充信息（命令行 / 磁盘路径），随条目落盘
    command: source === 'local' ? String(r.command ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) : '',
    path: source === 'local' ? String(r.path ?? '').trim().slice(0, 300) : '',
    // 条目级尾缀覆盖：只有真设置了才输出键（undefined = 跟随全局设置，键不存在）
    ...(suffixOverride !== undefined ? { suffix: suffixOverride } : {}),
    // 会话态（由 overlaySessionState 注入，不落 entries.json）：
    // 上次提醒后经过的真人消息条数（仅 msg 触发参与到点判断）
    msgSinceRemind: Number.isFinite(r.msgSinceRemind) ? r.msgSinceRemind : 0,
    lastNotifiedAt: Number.isFinite(r.lastNotifiedAt) ? r.lastNotifiedAt : null,
    inCycle: r.inCycle === true,
    // 仅插件来源有意义：true = 扫描时没找到这个插件（未安装）
    missing: source === 'plugin' ? r.missing === true : false,
  }
}

/** 这个条目当前是否“装着 / 可用”（未安装的本地条目不算，本地条目永远可用）。 */
export function isAvailable(entry) {
  return entry.source !== 'plugin' || entry.missing !== true
}

/**
 * 到点判断（唯一口径，不要别处再写一份）：
 *   enabled 且 line 非空 且 已安装 且 (lastNotifiedAt == null 或 now - lastNotifiedAt >= cooldownH 小时)
 * 说明：lastNotifiedAt == null 视为到点；冷却只在“提过之后”才开始。
 */
export function isDue(entry, now) {
  if (!entry.enabled || !isAvailable(entry)) return false
  if (!String(entry.line ?? '').trim()) return false
  if (entry.trigger === 'msg') {
    // 消息间隔模式：上次提醒后攒够 N 条真人消息 → 到点；
    // 时间兜底防止「人离开后消息数永远攒不够」导致模型干等遗忘。
    if ((entry.msgSinceRemind || 0) >= entry.intervalMsgs) return true
    if (entry.fallbackMin > 0) {
      if (entry.lastNotifiedAt == null) return true // 从没提醒过：兜底先送一次
      return now - entry.lastNotifiedAt >= entry.fallbackMin * 60000
    }
    return false
  }
  // 时间模式（默认）：lastNotifiedAt == null 视为到点
  if (entry.lastNotifiedAt == null) return true
  return now - entry.lastNotifiedAt >= entry.cooldownMin * 60000
}

/** Fisher–Yates 洗牌，random 可注入（测试用）。返回新数组。 */
function shuffle(list, random) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/**
 * 这一轮挑谁。
 *
 * 重要口径：
 * - 不补发：超时多久都只算一次；被挑中的一律把 lastNotifiedAt 写成 now。
 * - 全部：所有到点的按顺序取，最多 maxPerShot 条，剩下的下轮还在（仍是到点）。
 * - 随机：只从“到点且本轮还没抽过”的里抽 N 条；如果到点的都抽过了，
 *         就把整张表的 inCycle 清空重来。不到点的条目不参与判断（不阻塞轮次）。
 * - 轮流：到点的按 lastNotifiedAt 从早到晚（null 最优先）取 N 条。
 * - pickN / maxPerShot 对“全部”都不生效（到点的全发）；其余模式取 min(pickN, maxPerShot)。
 *
 * @returns {{ picked: object[], entries: object[] }} picked 是选中条目的副本（含 line），entries 是更新后的新表
 */
export function pickEntries(entries, settings, { now = Date.now(), random = Math.random } = {}) {
  const cfg = normalizeSettings(settings)
  const next = entries.map((e) => ({ ...normalizeEntry(e) }))
  const due = next.filter((e) => isDue(e, now))
  if (due.length === 0) return { picked: [], entries: next }

  let chosen = []

  if (cfg.mode === 'all') {
    // 全部：这一轮到点的全发，不限条数（pickN / maxPerShot 都不生效）。
    // 顺序按最久没提的在前（null 最前），让注入文本里靠前的是更该被想起来的。
    chosen = [...due].sort((a, b) => {
      const av = a.lastNotifiedAt == null ? -Infinity : a.lastNotifiedAt
      const bv = b.lastNotifiedAt == null ? -Infinity : b.lastNotifiedAt
      return av - bv
    })
  } else if (cfg.mode === 'round') {
    const n = Math.min(cfg.pickN, cfg.maxPerShot)
    const sorted = [...due].sort((a, b) => {
      const av = a.lastNotifiedAt == null ? -Infinity : a.lastNotifiedAt
      const bv = b.lastNotifiedAt == null ? -Infinity : b.lastNotifiedAt
      return av - bv
    })
    chosen = sorted.slice(0, n)
  } else {
    // random
    const n = Math.min(cfg.pickN, cfg.maxPerShot)
    let candidates = due.filter((e) => !e.inCycle)
    if (candidates.length === 0) {
      // 到点的都抽过一遍了 → 整轮清空重来
      for (const e of next) e.inCycle = false
      candidates = due
    }
    chosen = shuffle(candidates, random).slice(0, n)
  }

  for (const e of chosen) {
    e.lastNotifiedAt = now
    e.msgSinceRemind = 0 // 提醒后消息间隔重新计数
    if (cfg.mode === 'random') e.inCycle = true
  }

  return { picked: chosen.map((e) => ({ ...e })), entries: next }
}

/**
 * 名字压成一行（只用于注入显示）。
 * 不截断：名字是模型认「这是哪个本事」的索引，截短了可能认错；
 * 名长一点最多多花几个 token，而真正的预算项是「一句话」本身（40 字只是建议值，软目标）。
 */
export function displayEntryName(name) {
  return String(name ?? '').replace(/\s+/g, ' ').trim()
}

/**
 * 一条提醒的正文行：「名字：一句话」。
 * 不带名字模型光知道“能干啥”却不知道说的是哪个本事，所以名字必须带上；
 * 也兼容只传纯字符串（老用法，视为不含名字的句子）。
 */
export function formatInjectionEntry(item) {
  if (item && typeof item === 'object' && !Array.isArray(item)) {
    const line = String(item.line ?? '').trim()
    if (!line) return ''
    const name = displayEntryName(item.name)
    return name ? `${name}：${line}` : line
  }
  return String(item ?? '').trim()
}

/**
 * 渲染注入文本（写死模板，不解释规则）：
 *   单条：【顺风车】名字：正文
 *         （需要才用，不必回应）
 *   多条：共用一个头、每条一行（各自带名字）、尾只在末尾出现一次
 * 训练/试一次/正式提醒都用这个函数，保证「试一次」看到的就是真正会发出去的。
 * 入参可以是 { name, line, ai? } 对象，也可以是纯字符串（只当正文）。
 * ai=true 的条目单独用【顺风车·AI记】头渲染（和人的条目分开，一眼区分谁写的）；
 * 没有标记或全是普通条目时，行为和以前完全一样。
 */
/**
 * 渲染注入文本：
 *   单条：【顺风车】名字：正文
 *         （需要才用，不必回应）
 *   多条：共用一个头、每条一行（各自带名字）、尾只在末尾出现一次
 * 训练/试一次/正式提醒都用这个函数，保证「试一次」看到的就是真正会发出去的。
 * 入参可以是 { name, line, ai?, suffix? } 对象，也可以是纯字符串（只当正文）。
 * ai=true 的条目单独用【顺风车·AI记】头渲染（和人的条目分开，一眼区分谁写的）；
 * 没有标记或全是普通条目时，行为和以前完全一样。
 * 条目级尾缀（item.suffix）覆盖全局尾缀（第二参数）：
 *   - 所有条目的生效尾缀一致 → 走旧格式，一个头 + 共享一个尾行（最省 token）；
 *   - 生效尾缀不一致 → 按（类型，尾缀）分组渲染，每组头尾齐全，同类型连续组不重复头。
 */
export function renderInjection(items, globalSuffix = TAIL) {
  const gs = typeof globalSuffix === 'string' ? globalSuffix.replace(/\s+/g, ' ').trim() : TAIL
  const list = Array.isArray(items) ? items : [items]
  const norm = []
  for (const item of list) {
    const formatted = formatInjectionEntry(item)
    if (!formatted) continue
    const isAi = !!(item && typeof item === 'object' && !Array.isArray(item) && item.ai === true)
    const raw = item && typeof item === 'object' && !Array.isArray(item) ? item.suffix : undefined
    const suffix = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : gs
    norm.push({ formatted, isAi, suffix })
  }
  if (norm.length === 0) return ''
  const suffixes = new Set(norm.map((x) => x.suffix))
  if (suffixes.size === 1) {
    // 全部条目同一尾缀：旧格式，头（可两个：人 + AI）+ 共享一个尾行
    const tail = [...suffixes][0]
    const parts = []
    const normal = norm.filter((x) => !x.isAi).map((x) => x.formatted)
    const ai = norm.filter((x) => x.isAi).map((x) => x.formatted)
    if (normal.length > 0) parts.push(`${HEAD}${normal.join('\n')}`)
    if (ai.length > 0) parts.push(`${AI_HEAD}${ai.join('\n')}`)
    return tail ? `${parts.join('\n')}\n${tail}` : parts.join('\n')
  }
  // 尾缀不一致：按（类型，尾缀）分组，每组自带尾行；同类型连续组不重复头
  const groups = []
  for (const x of norm) {
    const last = groups[groups.length - 1]
    if (last && last.isAi === x.isAi && last.suffix === x.suffix) {
      last.lines.push(x.formatted)
      continue
    }
    groups.push({ isAi: x.isAi, suffix: x.suffix, lines: [x.formatted] })
  }
  const parts = []
  const seen = { n: false, ai: false }
  for (const g of groups) {
    const type = g.isAi ? 'ai' : 'n'
    const prefix = seen[type] ? '' : (g.isAi ? AI_HEAD : HEAD)
    seen[type] = true
    parts.push(`${prefix}${g.lines.join('\n')}${g.suffix ? `\n${g.suffix}` : ''}`)
  }
  return parts.join('\n')
}

/** 界面留痕折叠成一行时用的摘要（不展开正文）。 */
export function renderNoticeSummary(count) {
  return `顺风车 · 提醒 ${count} 条`
}

/**
 * 把“扫描到的已安装插件”合并进条目表。
 * - 已存在的插件条目：还在 → missing=false，并同步显示名（名字自动读，不可手改）；
 *   不在 → missing=true（不删除、保留 line/开关/冷却/时间戳）。
 * - 新扫到的插件：追加一条空 line 的新条目（默认开、冷却 24、从没提过）。
 * - 本地条目：完全不动。
 * - scanned 按 id 去重；excludeIds 里的（比如插件自己）忽略。
 */
export function mergeScannedPlugins(entries, scanned, { excludeIds = [] } = {}) {
  const exclude = new Set(excludeIds)
  const found = new Map()
  for (const p of Array.isArray(scanned) ? scanned : []) {
    const id = String(p?.id ?? '').trim()
    if (!id || exclude.has(id) || found.has(id)) continue
    found.set(id, { id, name: String(p?.name ?? '').trim() || id })
  }

  const seen = new Set()
  const next = []
  for (const raw of Array.isArray(entries) ? entries : []) {
    const e = normalizeEntry(raw)
    if (e.source !== 'plugin') {
      next.push(e)
      continue
    }
    const hit = found.get(e.id)
    if (hit) {
      seen.add(e.id)
      // 没写「一句话」的插件不算加入（开关也归为关），只在列表外候着等草稿/概括
      next.push({ ...e, name: hit.name, missing: false, enabled: e.line.trim() ? e.enabled : false })
    } else {
      next.push({ ...e, missing: true })
    }
  }

  for (const [id, p] of found) {
    if (seen.has(id)) continue
    next.push(normalizeEntry({
      id,
      source: 'plugin',
      name: p.name,
      line: '',
      // 默认不勾：不默认把插件都加进顺风车；有了「一句话」（草稿加入/手填）才启用
      enabled: false,
      cooldownH: COOLDOWN_DEFAULT,
      lastNotifiedAt: null,
      inCycle: false,
      missing: false,
    }))
  }

  return next
}

/** 给新本地条目生成 id（node:crypto 在宿主和测试里都有）。 */
export function newLocalId() {
  return globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

// ---------- 「一键概括 / 草稿箱」相关 ----------

/** 新建的概括对话默认标题。 */
export const SUMMARIZE_SESSION_TITLE = '顺风车 · 概括插件'

/**
 * 这一轮「一键概括」要处理哪些插件条目。
 * - 只看 plugin 来源、当前还装着（missing=false）的；
 * - rewriteAll=false 时只挑 line 为空的（不覆盖用户手写的）；
 * - rewriteAll=true 时连已有 line 的也一起。
 */
export function collectSummarizeTargets(entries, { rewriteAll = false, ids } = {}) {
  const want = Array.isArray(ids) && ids.length > 0 ? new Set(ids.map((x) => String(x))) : null
  const out = []
  for (const raw of Array.isArray(entries) ? entries : []) {
    const e = normalizeEntry(raw)
    if (e.source !== 'plugin' && e.source !== 'local') continue
    if (e.missing) continue
    if (want) {
      if (!want.has(e.id)) continue
    } else if (e.source !== 'plugin' || (!rewriteAll && e.line.trim())) {
      // 未指定 ids 时保持旧行为：只收集一句话空着的插件条目
      continue
    } else if (!rewriteAll && e.line.trim()) {
      continue
    }
    out.push({ id: e.id, name: e.name, oldLine: e.line, source: e.source })
  }
  return out
}

/**
 * 生成发给目标对话的指令（纯文本）。
 * 写死：只读、别改文件；按固定格式回一个 ```json 代码块；不要解释别的。
 * @param targets collectSummarizeTargets 的结果
 * @param dirs 可选 { [pluginId]: 源码目录 }
 */
/** 默认的概括要求：一句话、40 字上下、说清能干嘛什么时候用得上。用户可在界面上自定义替换。 */
export const SUMMARIZE_STYLE_DEFAULT = '每个条目写一句中文，说清「它能干嘛 / 什么时候用得上」，写给模型当提示用；不超过 40 个字（只算这句话本身）。'

/**
 * 生成发给目标对话的指令（纯文本）。
 * @param targets collectSummarizeTargets 的结果（可含本地条目）
 * @param opts dirs: { [pluginId]: 源码目录 }；style: 用户自定义概括要求（留空用默认）；localExtras: { [localId]: { command, path, unknown } }
 */
export function buildSummarizePrompt(targets, { dirs = {}, style, localExtras = {} } = {}) {
  const list = Array.isArray(targets) ? targets : []
  const extras = localExtras && typeof localExtras === 'object' ? localExtras : {}
  const rows = list.map((t) => {
    if (t.source === 'local') {
      const x = extras[t.id] || {}
      if (x.unknown) return `- ${t.id} ｜ ${t.name || t.id}（本地能力；用户不清楚它的命令行和磁盘位置：请先用你的知识判断它是什么、能做什么；也可以在常见安装位置做少量只读搜索来确认，但注意控制篇幅和 token 花费）`
      const bits = []
      if (x.command) bits.push(`命令行：${x.command}`)
      if (x.path) bits.push(`磁盘路径：${x.path}（可读取该路径下的文件或 README 来弄清它）`)
      const info = bits.length ? bits.join('；') : '用户没提供补充信息：请用你的知识判断它是什么、能做什么'
      return `- ${t.id} ｜ ${t.name || t.id}（本地能力；${info}）`
    }
    const dir = dirs && dirs[t.id] ? `（源码目录：${dirs[t.id]}）` : ''
    return `- ${t.id} ｜ ${t.name || t.id}${dir}`
  })
  const hasLocal = list.some((t) => t.source === 'local')
  const styleLine = String(style || '').trim()
    ? `${String(style).trim()} 提醒时会自动带上条目名字，所以句子里不要再写一遍名字，也不要用「这个可以……」开头。`
    : `${SUMMARIZE_STYLE_DEFAULT}提醒时会自动带上条目名字，所以句子里不用再写插件名，也不要用「这个插件可以……」开头。`
  return [
    '请帮我给下面这些条目各写一句「顺风车」提醒语。',
    '',
    '【任务规则】',
    '1. 只读：只能查看文件、列目录，不要修改、创建、删除任何文件，也不要运行安装、构建、测试或任何会写盘的命令。',
    hasLocal
      ? '2. 插件来源的条目：逐个读它们的 package.json 和源码（或 README），弄清它实际能帮用户做什么、什么时候用得上；不要只凭名字猜。本地能力的条目没有源码：按清单里的补充信息和你的知识来判断。'
      : '2. 逐个读它们的 package.json 和源码（或 README），弄清它实际能帮用户做什么、什么时候用得上；不要只凭名字猜。',
    `3. 概括要求：${styleLine}`,
    '4. 只回复一个 ```json 代码块，键是下面的条目 id，值是那一句话；代码块以外不要写任何解释或客套话。格式示例：',
    '```json',
    '{"dsh-example": "把截图里的文字抠成可复制的文本"}',
    '```',
    `5. 下面列出的 ${list.length} 个 id 每个都要有一条，一个都不能漏；实在读不懂就写一句最保守的兜底描述。`,
    '',
    `【条目清单】（共 ${list.length} 个；格式：id ｜ 显示名 ｜ 类型与补充）`,
    ...rows,
    '',
    '【输出】只输出一个 ```json 代码块，键是条目 id，值是一句话（≤40字）：',
    '```json',
    '{"<条目id>": "一句话（≤40字）"}',
    '```',
  ].join('\n')
}

/** 从模型回复里抠出 { id: line }。优先最后一个像样的 ```json 代码块，其次裸 JSON。 */
export function parseSummaryReply(text) {
  const raw = String(text ?? '')
  const candidates = []
  const fenceRe = /```(?:json|JSON)?[ \t]*\r?\n?([\s\S]*?)```/g
  let m
  while ((m = fenceRe.exec(raw)) !== null) candidates.push(m[1])
  const first = raw.indexOf('{')
  const last = raw.lastIndexOf('}')
  if (first >= 0 && last > first) candidates.push(raw.slice(first, last + 1))

  let picked = null
  for (let i = candidates.length - 1; i >= 0; i--) {
    const piece = String(candidates[i] || '').trim()
    if (!piece) continue
    try {
      const value = JSON.parse(piece)
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue
      const pairs = Object.entries(value).filter(([k, v]) => typeof k === 'string' && typeof v === 'string')
      if (pairs.length > 0) {
        picked = Object.fromEntries(pairs)
        break
      }
    } catch {
      /* 试下一个候选块 */
    }
  }
  if (!picked) {
    return { ok: false, error: '回复里没找到固定格式的 JSON 代码块', lines: {}, invalid: [] }
  }

  const lines = {}
  const invalid = []
  for (const [id, value] of Object.entries(picked)) {
    const line = String(value).replace(/\s+/g, ' ').trim()
    lines[id] = line
    if (!line) {
      invalid.push({ id, reason: '给的是空句子' })
      continue
    }
    const n = [...line].length
    if (n > LINE_MAX) invalid.push({ id, reason: `超过 ${LINE_MAX} 字（写了 ${n} 字），字数越多 token 花费越高（仍可加入）` })
  }
  return { ok: true, lines, invalid }
}

/**
 * 把解析结果对回目标清单，生成草稿（每条：id / name / oldLine / line / note）。
 * 不写盘；只是给界面看的。
 */
export function buildSummaryDrafts(targets, lines, invalid = []) {
  const notes = new Map()
  for (const item of Array.isArray(invalid) ? invalid : []) {
    if (item && typeof item.id === 'string') notes.set(item.id, String(item.reason || ''))
  }
  const map = lines && typeof lines === 'object' ? lines : {}
  return (Array.isArray(targets) ? targets : []).map((t) => {
    const has = Object.prototype.hasOwnProperty.call(map, t.id)
    const line = has ? String(map[t.id] ?? '').replace(/\s+/g, ' ').trim() : ''
    let note = ''
    if (!has) note = '模型没写这一条'
    else if (!line) note = notes.get(t.id) || '模型给的是空句子'
    else if ([...line].length > LINE_MAX) note = notes.get(t.id) || `超过 ${LINE_MAX} 字（${[...line].length} 字），字数越多 token 花费越高（仍可加入）`
    else if (notes.has(t.id)) note = notes.get(t.id)
    return { id: t.id, name: t.name, oldLine: t.oldLine, line, note }
  })
}

/**
 * 加入草稿（唯一写进条目的入口）：把句子写进条目并打开提醒开关（enabled=true）。
 * 规则：只碰 plugin / local 来源的条目（本地条目也可由草稿补句子）；已有 line 的条目在 rewriteAll=false 时跳过；
 * 空句子 / 写不进去的列为 rejected；超 40 字只是提示更费 token，不再拒绝；ai 来源条目一个字不动。
 * @returns {{ entries: object[], applied: {id,name,line}[], skippedExisting: {id,name}[], rejected: {id,name,reason}[] }}
 */
export function applySummaryDrafts(entries, drafts, { rewriteAll = false } = {}) {
  const map = new Map()
  for (const d of Array.isArray(drafts) ? drafts : []) {
    const id = String(d?.id ?? '').trim()
    if (!id) continue
    map.set(id, d?.line)
  }
  const applied = []
  const skippedExisting = []
  const rejected = []
  const next = []

  for (const raw of Array.isArray(entries) ? entries : []) {
    const e = normalizeEntry(raw)
    if ((e.source !== 'plugin' && e.source !== 'local') || !map.has(e.id)) {
      next.push(e)
      continue
    }
    const checked = validateLine(String(map.get(e.id) ?? '').replace(/\s+/g, ' '))
    if (!checked.ok) {
      rejected.push({ id: e.id, name: e.name, reason: checked.reason || '格式不对' })
      next.push(e)
      continue
    }
    if (!checked.line) {
      rejected.push({ id: e.id, name: e.name, reason: '一句话是空的' })
      next.push(e)
      continue
    }
    if (!rewriteAll && e.line.trim()) {
      skippedExisting.push({ id: e.id, name: e.name })
      next.push(e)
      continue
    }
    applied.push({ id: e.id, name: e.name, line: checked.line })
    // 从草稿里「加入顺风车」= 补上这一句话并打开提醒开关
    next.push({ ...e, line: checked.line, enabled: true })
  }

  return { entries: next, applied, skippedExisting, rejected }
}

// ---------- 按对话指定范围 + 每对话独立计时 ----------

export const SCOPE_MODES = ['all', 'selected', 'off']

/**
 * 单个对话的范围配置归一化：不填 = all（全部已启用的条目）。
 * - all：全部已启用条目（默认）
 * - selected：只提醒 entryIds 里勾选的条目
 * - off：这个对话不提醒
 */
export function normalizeScope(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const mode = SCOPE_MODES.includes(r.mode) ? r.mode : 'all'
  const ids = Array.isArray(r.entryIds) ? r.entryIds : []
  return {
    mode,
    entryIds: [...new Set(ids.map((x) => String(x ?? '').trim()).filter(Boolean))],
  }
}

/** 这个对话能参与提醒的条目：all → 全部；selected → 只留勾选的；off → 一条都没有。 */
export function filterEntriesForScope(entries, scope) {
  const sc = normalizeScope(scope)
  if (sc.mode === 'off') return []
  const list = (Array.isArray(entries) ? entries : []).map((e) => normalizeEntry(e))
  if (sc.mode === 'selected') {
    const allow = new Set(sc.entryIds)
    return list.filter((e) => allow.has(e.id))
  }
  return list
}

/** 把某个对话自己的计时状态（lastNotifiedAt / inCycle）盖到条目副本上。 */
export function overlaySessionState(entries, sessionState) {
  const st = sessionState && typeof sessionState === 'object' ? sessionState : {}
  return (Array.isArray(entries) ? entries : []).map((raw) => {
    const e = normalizeEntry(raw)
    const s = st[e.id]
    return {
      ...e,
      lastNotifiedAt: s && Number.isFinite(s.lastNotifiedAt) ? s.lastNotifiedAt : null,
      inCycle: s ? s.inCycle === true : false,
      msgSinceRemind: s && Number.isFinite(s.msgSinceRemind) ? s.msgSinceRemind : 0,
    }
  })
}

/** 从 pickEntries 更新后的条目数组里，把该对话的计时状态收成一个 map。 */
export function sessionStateFromEntries(entries) {
  const out = {}
  for (const raw of Array.isArray(entries) ? entries : []) {
    const e = normalizeEntry(raw)
    if (!e.id) continue
    out[e.id] = {
      lastNotifiedAt: Number.isFinite(e.lastNotifiedAt) ? e.lastNotifiedAt : null,
      inCycle: e.inCycle === true,
      msgSinceRemind: Number.isFinite(e.msgSinceRemind) ? e.msgSinceRemind : 0,
    }
  }
  return out
}

// ---------- 草稿箱（持久化草稿记录） ----------

/** 归一化一份草稿记录（读 drafts.json / 接口都走它）；不像样返回 null。 */
export function normalizeDraftRecord(raw) {
  if (!raw || typeof raw !== 'object') return null
  const list = Array.isArray(raw.drafts) ? raw.drafts : []
  const drafts = []
  for (const d of list) {
    if (!d || typeof d !== 'object') continue
    const id = String(d.id ?? '').trim()
    if (!id) continue
    drafts.push({
      id,
      name: String(d.name ?? '').trim() || id,
      oldLine: String(d.oldLine ?? '').trim().slice(0, LINE_MAX),
      line: String(d.line ?? '').replace(/\s+/g, ' ').trim().slice(0, 200),
      note: String(d.note ?? '').trim(),
    })
  }
  if (drafts.length === 0) return null
  return {
    id: String(raw.id ?? '').trim() || `draft-${Date.now()}`,
    source: raw.source === 'import' ? 'import' : raw.source === 'manual' ? 'manual' : 'summarize',
    sessionId: String(raw.sessionId ?? '').trim(),
    sessionTitle: String(raw.sessionTitle ?? '').trim(),
    rewriteAll: raw.rewriteAll === true,
    createdAt: Number.isFinite(raw.createdAt) ? raw.createdAt : Date.now(),
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
    drafts,
  }
}

/** 从草稿记录里去掉已经采用的条目；去完为空返回 null（草稿箱清空）。 */
export function dropDraftsById(record, ids) {
  const rec = normalizeDraftRecord(record)
  if (!rec) return null
  const drop = new Set(ids || [])
  const rest = rec.drafts.filter((d) => !drop.has(d.id))
  if (rest.length === 0) return null
  return { ...rec, drafts: rest, updatedAt: Date.now() }
}
