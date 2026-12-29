// dsh-carpool「顺风车」· 宿主半边
//
// 干这些事：
//   1) 插件加载时把条目表读进内存（数据目录：~/.dsh/plugins-data/dsh-carpool/）
//   2) 挂 agent/pre-step：只在一轮第一步、且有新的真人用户消息时，才现场查表、挑条目、注入一句话
//   3) 扫插件目录（pluginManager.listBundles），把已安装插件同步进条目表
//   4) 给设置页开几条本机 HTTP 接口：读状态、存设置、存/建/删条目、重扫、试一次、按对话指定、草稿箱
//   5) 一键概括：经 sessionController 发真实用户消息、等回复、解析成草稿存进草稿箱；用户点「加入顺风车」才写进条目表
//   6) 从对话导入：读一条旧对话的历史消息，把里面的 JSON 草稿重新解析出来（不调模型）
//
// 底线（别动）：没有定时器、不主动发消息、不调用模型（一键概括是用户亲手点、明示花 token 的唯一例外）。

import { homedir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import {
  normaliseCooldown,
  normalizeSettings,
  normalizeEntry,
  validateLine,
  pickEntries,
  renderInjection,
  renderNoticeSummary,
  mergeScannedPlugins,
  newLocalId,
  SUMMARIZE_SESSION_TITLE,
  collectSummarizeTargets,
  buildSummarizePrompt,
  parseSummaryReply,
  buildSummaryDrafts,
  applySummaryDrafts,
  normalizeScope,
  filterEntriesForScope,
  overlaySessionState,
  sessionStateFromEntries,
  normalizeDraftRecord,
  dropDraftsById,
  AI_NOTE_HUB_ID,
  AI_NOTE_NAME,
  formatMinutes,
  AI_NOTE_DEFAULT_HOURS,
  AI_NOTE_MAX,
  buildAiNoteHub,
  appendAiNote,
} from './core.js'
import { createStore } from './store.js'

/** 插件包名 / 条目表里的自身 id（扫目录时排除自己）。 */
// 插件自己的 bundle 名（= npm 包名 / profile 注册名）。2026-12-29 起 npm 包更名 dsh-carpool-memory，
// 扫描排除逻辑按这个名字识别「自己」，避免重扫后把顺风车自己扫进「来自插件」列表。
// 注意：数据目录（~/.dsh/plugins-data/dsh-carpool/）、Web 路由前缀（/dsh-carpool/*）和环境变量
// DSH_CARPOOL_DATA_DIR 刻意保持旧名不变——改名不迁移用户数据。
export const SELF_ID = 'dsh-carpool-memory'
/** 路由前缀，设置页用它。 */
export const ROUTE_PREFIX = '/dsh-carpool'
/** 注入消息的 source.kind（不是 'user'，所以不会被当成真人消息）。 */
const SOURCE_KIND = 'carpool'
/** 「试一次」消息的固定摘要，用来在 pre-step 里认出它、这一轮只发它。 */
const TRY_SUMMARY = '顺风车 · 试一次'

export const name = 'carpool'
// 只硬依赖 webServer；pluginManager / sessionController 用 ctx.get 可选拿，缺了降级报错不崩。
export const inject = ['webServer']

/** 本地数据目录：允许环境变量覆盖（测试/换机器方便）。 */
export function resolveDataDir() {
  if (process.env.DSH_CARPOOL_DATA_DIR) return process.env.DSH_CARPOOL_DATA_DIR
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'plugins-data', 'dsh-carpool')
}

/** DSH 数据根目录（会话投影缓存也在这下面）。 */
function resolveDshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

/**
 * 找插件源码目录：在 <dsh>/profiles/<任意 profile>/node_modules/<插件名>/ 里找。
 * 纯读盘、失败返回空串（找不到也没关系，指令里只是少一行路径提示）。
 */
export function resolvePluginDir(pluginId, dshHome = resolveDshHome()) {
  const id = String(pluginId || '').trim()
  if (!id || /[\\/]/.test(id) || id.includes('..')) return ''
  const profilesDir = join(dshHome, 'profiles')
  try {
    for (const profile of readdirSync(profilesDir)) {
      const dir = join(profilesDir, profile, 'node_modules', id)
      if (existsSync(join(dir, 'package.json'))) return dir
    }
  } catch {
    /* 没有 profiles 目录就算了 */
  }
  return ''
}

/**
 * 读一个已安装插件的「完整说明」：package.json 的 name/description + 目录里的 README。
 * 纯读盘；找不到目录或没有可读说明时返回 { ok:false, error }，不抛异常。
 */
export function readPluginDocs(pluginId, name, pluginDir) {
  const dir = pluginDir || resolvePluginDir(pluginId)
  if (!dir) return { ok: false, error: '找不到这个插件的源码目录，读不到说明' }
  let pkg = null
  try {
    pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
  } catch {
    pkg = null
  }
  const candidates = ['README.md', 'readme.md', 'Readme.md', 'README.MARKDOWN', 'README.markdown', 'README.txt', 'README', 'readme.txt']
  let readme = ''
  let readmeFile = ''
  for (const file of candidates) {
    const full = join(dir, file)
    if (!existsSync(full)) continue
    try {
      const st = statSync(full)
      if (!st.isFile() || st.size > 2 * 1024 * 1024) continue
      readme = readFileSync(full, 'utf8').trim()
      readmeFile = file
      break
    } catch {
      /* 试下一个 */
    }
  }
  const desc = pkg && typeof pkg.description === 'string' ? pkg.description.trim() : ''
  if (!readme && !desc) return { ok: false, error: '这个插件目录里没找到说明（README）或 description' }
  const title = String(name || (pkg && pkg.name) || pluginId || '').trim()
  const parts = []
  parts.push(`# ${title}`)
  if (desc) parts.push(`> ${desc}`)
  if (readme) parts.push(readme)
  const text = parts.join('\n\n').trim()
  return { ok: true, id: pluginId, name: title, text, file: readmeFile || 'package.json' }
}

/** 压成一行并截断，标题里带换行会把弹窗列表撑开。 */
function cleanTitle(value) {
  if (typeof value !== 'string') return ''
  return value.replace(/\s+/g, ' ').trim().slice(0, 80)
}

/**
 * 从投影缓存文件里抠一个会话的标题（不打开会话、纯读盘、失败静默）。
 * 路径：<dsh>/storages/session_projcache/sessions/<id>.json
 * 这是给「选对话」弹窗兜底用的：会话标题服务拿不到时也能显示名字。
 */
export function readCachedTitle(sessionId) {
  const id = String(sessionId || '').trim()
  if (!id || /[\\/]/.test(id) || id.includes('..')) return ''
  const dir = join(resolveDshHome(), 'storages', 'session_projcache', 'sessions')
  const bare = id.replace(/^session-/, '')
  const names = [...new Set([id, bare, 'session-' + bare])]
  for (const name of names) {
    try {
      const file = join(dir, `${name}.json`)
      if (!existsSync(file) || statSync(file).size > 4_000_000) continue
      const data = JSON.parse(readFileSync(file, 'utf8'))
      const rows = data?.record?.rows || {}
      const title = cleanTitle(rows.title?.val)
      if (title) return title
      const fromFirst = cleanTitle(rows.titleInput?.val?.first?.text)
      if (fromFirst) return fromFirst
    } catch {
      /* 换下一个名字 / 放弃 */
    }
  }
  return ''
}

/** 把 LocalizedText（字符串或 {zh, en, ...}）取成一句显示名。 */
export function pickLocalized(value, fallback = '') {
  if (typeof value === 'string') return value.trim()
  if (value && typeof value === 'object') {
    for (const key of ['zh', 'zh-CN', 'zh-Hans', 'en']) {
      if (typeof value[key] === 'string' && value[key].trim()) return value[key].trim()
    }
    const first = Object.values(value).find((v) => typeof v === 'string' && v.trim())
    if (typeof first === 'string') return first.trim()
  }
  return fallback
}

/** 正文长度校验的对外文案（给路由/UI 用）。 */
function checkLine(text) {
  const v = validateLine(text)
  return v.ok ? v : { ...v, error: v.reason }
}

/**
 * 创建一条“模型可见、用户不可见”的注入消息（notice 形态：界面折叠成一行摘要）。
 * 优先用官方 createUserMessage；拿不到就按同一结构手工造一个（字段完全一致）。
 */
let _createUserMessage
async function buildMessage(text, summary) {
  if (_createUserMessage === undefined) {
    try {
      const mod = await import('@deepseek-ai/dsh-llm')
      _createUserMessage = typeof mod.createUserMessage === 'function' ? mod.createUserMessage : null
    } catch {
      _createUserMessage = null
    }
  }
  const input = {
    content: [{ type: 'text', text }],
    source: { kind: SOURCE_KIND, form: 'notice', summary },
  }
  if (_createUserMessage) return _createUserMessage(input)
  return Object.freeze({ id: randomUUID(), role: 'user', ...input })
}

/** 这条消息是不是「顺风车」的试一次消息。 */
function isTryMessage(message) {
  return message?.source?.kind === SOURCE_KIND && message?.source?.summary === TRY_SUMMARY
}

/** 这条消息是不是真人用户发的新消息。 */
function isRealUserMessage(message) {
  return message?.source?.kind === 'user'
}

export function apply(ctx) {
  const store = createStore(resolveDataDir())
  /** 内存常驻；只有变更时才写盘。 */
  let state = store.load()

  /** 归整对话范围配置 + 每对话计时状态（读盘/接口进来都过一遍）。 */
  function normalizeScopeData(raw) {
    const scopes = {}
    const states = {}
    const r = raw && typeof raw === 'object' ? raw : {}
    for (const [sid, val] of Object.entries(r.scopes || {})) {
      const id = String(sid || '').trim()
      if (!id) continue
      const sc = normalizeScope(val)
      if (sc.mode === 'all') continue // 默认值不占位
      scopes[id] = sc
    }
    for (const [sid, st] of Object.entries(r.states || {})) {
      const id = String(sid || '').trim()
      if (!id || !st || typeof st !== 'object') continue
      const clean = {}
      for (const [eid, v] of Object.entries(st)) {
        if (!eid || !v || typeof v !== 'object') continue
        clean[eid] = {
          lastNotifiedAt: Number.isFinite(v.lastNotifiedAt) ? v.lastNotifiedAt : null,
          inCycle: v.inCycle === true,
        }
      }
      if (Object.keys(clean).length) states[id] = clean
    }
    return { scopes, states }
  }

  /** 每个对话各自的范围配置 + 计时/轮次状态（scopes.json，重启不丢）。 */
  let scopeData = normalizeScopeData(store.loadScopes())
  /** 草稿箱（drafts.json）：没采用之前就存在这，关弹窗/重启/断电都还在。 */
  let draftRecord = normalizeDraftRecord(store.loadDrafts())

  const log = (level, message) => {
    try {
      const fn = ctx.logger?.[level]
      if (typeof fn === 'function') fn.call(ctx.logger, `[carpool] ${message}`)
    } catch {
      /* 没有 logger 就算了 */
    }
  }

  // ---------- 扫描已安装插件 ----------

  /**
   * 扫插件目录：pluginManager.listBundles() 读 profile 的 package.json + node_modules。
   * 口径：profile 里声明安装（installed=true）、没坏、不是自己。
   */
  async function scanInstalledPlugins() {
    const pm = ctx.get('pluginManager')
    if (!pm || typeof pm.listBundles !== 'function') {
      throw new Error('当前 DSH 没有插件管理器接口（pluginManager.listBundles），扫不了插件目录')
    }
    const bundles = await pm.listBundles()
    const found = new Map()
    for (const b of Array.isArray(bundles) ? bundles : []) {
      if (!b || b.name === SELF_ID) continue
      if (b.installed !== true || b.availability === 'missing' || b.error) continue
      if (found.has(b.name)) continue
      found.set(b.name, {
        id: b.name,
        name: pickLocalized(b.meta?.title, b.name) || b.name,
      })
    }
    return [...found.values()]
  }

  /** 重扫目录 → 合并进条目表 → 有变化才写盘。 */
  async function rescan() {
    const before = state.entries
    const scanned = await scanInstalledPlugins()
    const merged = mergeScannedPlugins(before, scanned, { excludeIds: [SELF_ID] })
    const beforeIds = new Set(before.map((e) => e.id))
    const added = merged.filter((e) => e.source === 'plugin' && !beforeIds.has(e.id)).length
    const missing = merged.filter((e) => e.source === 'plugin' && e.missing).length
    if (JSON.stringify(before) !== JSON.stringify(merged)) {
      try {
        store.saveEntries(merged)
      } catch (error) {
        log('warn', `保存 entries.json 失败：${String(error?.message || error)}`)
      }
    }
    state.entries = merged
    return { added, missing }
  }

  // ---------- 试一次：往「用户选中的那条对话」的下一条消息里塞一条（不唤醒、不改状态） ----------

  async function injectTry(entry, explicitSessionId) {
    const sc = ctx.get('sessionController')
    if (!sc || typeof sc.resolveAgent !== 'function') {
      return { ok: false, error: '当前 DSH 没有会话接口（sessionController），试不了' }
    }
    // 必须由用户明确指定对话，不替用户猜「放哪条」
    const sessionId = String(explicitSessionId || '').trim()
    if (!sessionId) return { ok: false, error: '先选一条对话，再试' }
    const resolved = await sc.resolveAgent(sessionId)
    if (resolved?.error) {
      return { ok: false, error: `打不开那条对话：${resolved.error.message || resolved.error.code || '未知原因'}` }
    }
    const text = renderInjection([{
      name: entry.name,
      line: entry.line,
      ai: entry.source === 'ai',
      ...(entry.suffix !== undefined ? { suffix: entry.suffix } : {}),
    }], state.settings?.suffix)
    const message = await buildMessage(text, TRY_SUMMARY)
    resolved.agent.inject(message)
    return { ok: true, sessionId, text }
  }

  /** 给会话清单配个标题：列表项自带 → sessionTitle 服务 → 投影缓存文件兜底。 */
  function sessionTitleOf(item) {
    const direct = cleanTitle(pickLocalized(item?.title, ''))
    if (direct) return direct
    try {
      const titleSvc = ctx.get('sessionTitle')
      const sessions = ctx.get('sessions')
      if (titleSvc && typeof titleSvc.get === 'function' && sessions && typeof sessions.get === 'function') {
        const session = sessions.get(item?.sessionId)
        if (session) {
          const snapshot = titleSvc.get(session)
          const title = cleanTitle(pickLocalized(snapshot?.title, ''))
          if (title) return title
        }
      }
    } catch {
      /* 没有这些服务就往下走 */
    }
    return readCachedTitle(item?.sessionId)
  }

  // ---------- 一键概括：任务（内存里，只等回复/存草稿；采用才写 entries.json） ----------

  /** jobId → job。job.drafts 只活在内存里，没「采用」前绝不碰 entries。 */
  const summarizeJobs = new Map()
  const SUMMARIZE_JOB_TTL_MS = 60 * 60_000
  const SUMMARIZE_OVERALL_TIMEOUT_MS = 15 * 60_000
  const SUMMARIZE_INPUT_RETRY_MS = 1200
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  /** 写对话范围 + 计时状态；写失败只记日志，内存仍生效。 */
  function saveScopeData() {
    try {
      store.saveScopes(scopeData)
    } catch (error) {
      log('warn', `保存 scopes.json 失败：${String(error?.message || error)}`)
    }
  }

  /** 写 / 清空草稿箱（原子写进 drafts.json）；返回归一化后的记录或 null。 */
  function setDraftRecord(record) {
    const norm = normalizeDraftRecord(record)
    draftRecord = norm
    try {
      store.saveDrafts(norm)
    } catch (error) {
      log('warn', `保存 drafts.json 失败：${String(error?.message || error)}`)
    }
    return norm
  }

  /** 读对话历史时：按 seq 从早到晚拼出助手回复的文字。 */
  function assistantTextChronological(records) {
    const events = (Array.isArray(records) ? records : [])
      .map((r) => r?.event)
      .filter((ev) => ev && ev.type === 'assistant/message')
      .sort((a, b) => (Number(a.seq) || 0) - (Number(b.seq) || 0))
    const parts = []
    for (const ev of events) {
      const blocks = ev?.data?.message?.content
      if (!Array.isArray(blocks)) continue
      for (const b of blocks) {
        if (b && b.type === 'text' && typeof b.text === 'string' && b.text) parts.push(b.text)
      }
    }
    return parts.join('\n')
  }

  function pruneSummarizeJobs() {
    const now = Date.now()
    for (const [id, job] of summarizeJobs) {
      const finished = job.status === 'done' || job.status === 'failed'
      if ((finished && now - job.createdAt > SUMMARIZE_JOB_TTL_MS) || now - job.createdAt > SUMMARIZE_JOB_TTL_MS * 4) {
        job.cancelled = true
        summarizeJobs.delete(id)
      }
    }
  }

  /** 这条会话是不是正有一个概括任务在跑（是的话 pre-step 别往里塞提醒）。 */
  function isSummarizeSession(sessionId) {
    if (!sessionId) return false
    for (const job of summarizeJobs.values()) {
      if (job.sessionId === sessionId && job.status === 'running') return true
    }
    return false
  }

  /** 从 wait 返回的 assistant 记录里按时间顺序拼出文字（records 是新的在前）。 */
  function assistantTextFromRecords(records) {
    const list = Array.isArray(records) ? records : []
    const parts = []
    for (let i = list.length - 1; i >= 0; i--) {
      const ev = list[i]?.event
      if (!ev || ev.type !== 'assistant/message') continue
      const blocks = ev?.data?.message?.content
      if (!Array.isArray(blocks)) continue
      for (const block of blocks) {
        if (block && block.type === 'text' && typeof block.text === 'string' && block.text) parts.push(block.text)
      }
    }
    return parts.join('\n')
  }

  /**
   * 等回复 → 解析 → 生成草稿。只改内存里的 job，不写 entries。
   * 用 sessionController.wait 的「等到空闲 / 等确认 / 超时」一轮轮磨：
   *  - idle：收工解析；若根本还没动起来（<8 秒）就再等等，防 prompt 刚交进去时的空窗。
   *  - input-required：它在等用户点允许，记个 note，过一会儿再等。
   *  - timeout：还在跑，继续等，直到总超时。
   */
  async function runSummarizeJob(job) {
    const sc = ctx.get('sessionController')
    if (!sc || typeof sc.wait !== 'function') {
      job.status = 'failed'
      job.error = '当前 DSH 没有会话读取接口（sessionController.wait），读不到回复；表里一个字没动。'
      return
    }
    const startedAt = Date.now()
    const deadline = startedAt + SUMMARIZE_OVERALL_TIMEOUT_MS
    let afterSeq = job.baselineSeq
    let sawActivity = false
    const collected = []

    while (Date.now() < deadline) {
      if (job.cancelled) return
      let result
      try {
        result = await sc.wait(
          { sessionId: job.sessionId, timeoutMs: 20_000, afterSeq, maxMessages: 50 },
          new AbortController().signal,
        )
      } catch (error) {
        job.status = 'failed'
        job.error = `等回复时出错：${String(error?.message || error)}（去那条对话看看；表里没动）`
        return
      }
      if (job.cancelled) return

      const records = Array.isArray(result?.output?.records) ? result.output.records : []
      const text = assistantTextFromRecords(records)
      if (text) collected.push(text)
      const cursor = Number.isFinite(result?.state?.cursor) ? result.state.cursor : afterSeq
      if (cursor > afterSeq) {
        afterSeq = cursor
        sawActivity = true
      }

      if (result?.reason === 'input-required') {
        job.note = '那条对话在等你确认（可能要用工具读文件）。去那条对话里点一下允许，这边会继续等。'
        await sleep(SUMMARIZE_INPUT_RETRY_MS)
        continue
      }

      if (result?.reason === 'idle') {
        if (!sawActivity) {
          if (Date.now() - startedAt < 8_000) {
            await sleep(400)
            continue
          }
          job.status = 'failed'
          job.error = '那条对话一直没开始回复（可能没发出去或被卡住了）。去那条对话看看；表里一个字没动。'
          return
        }
        job.note = ''
        const reply = collected.join('\n')
        const parsed = parseSummaryReply(reply)
        if (!parsed.ok) {
          job.status = 'failed'
          job.error = '没读到固定格式的 JSON 代码块。去那条对话里看看它回了什么；表里一个字没动。'
          job.replyExcerpt = reply.slice(-500)
          return
        }
        job.drafts = buildSummaryDrafts(job.targets, parsed.lines, parsed.invalid)
        // 混合模式：用户在配置页选了「自己填」的条目，刚才已存进草稿箱（manual 来源）——
        // AI 草稿落盘时把它们一并带进同一份草稿，免得「一次只留一份」把它们冲掉
        const aiIds = new Set(job.targets.map((t) => t.id))
        if (draftRecord && draftRecord.source === 'manual' && Array.isArray(draftRecord.drafts)) {
          for (const d of draftRecord.drafts) {
            if (d && d.id && !aiIds.has(d.id) && String(d.line || '').trim()) {
              job.drafts.push({ id: d.id, name: d.name, oldLine: d.oldLine || '', line: d.line, note: '' })
            }
          }
        }
        // 一完成就落盘到草稿箱：关弹窗、重启、断电都不丢；只有点「采用」才写进条目表
        setDraftRecord({
          id: job.id,
          source: 'summarize',
          sessionId: job.sessionId,
          sessionTitle: job.title,
          rewriteAll: job.rewriteAll,
          createdAt: job.createdAt,
          updatedAt: Date.now(),
          drafts: job.drafts,
        })
        job.status = 'done'
        return
      }

      // timeout：还在跑，接着等
      job.note = ''
      job.status = 'running'
    }

    job.status = 'failed'
    job.error = '等了 15 分钟还没等到回复。去那条对话里看看情况；表里一个字没动。'
  }

  function summarizeSnapshot(job) {
    const out = {
      ok: true,
      status: job.status,
      sessionId: job.sessionId,
      title: job.title,
      count: job.targets.length,
      rewriteAll: job.rewriteAll,
    }
    if (job.note) out.note = job.note
    if (job.error) out.error = job.error
    if (job.replyExcerpt) out.replyExcerpt = job.replyExcerpt
    if (job.status === 'done') {
      out.drafts = job.drafts
      if (draftRecord && draftRecord.id === job.id) out.draft = draftRecord
    }
    return out
  }

  async function findSessionTitle(sessionId) {
    const sc = ctx.get('sessionController')
    if (!sc || typeof sc.list !== 'function') return ''
    try {
      const listed = await sc.list({}, new AbortController().signal)
      const item = (Array.isArray(listed?.items) ? listed.items : []).find((i) => i?.sessionId === sessionId)
      return item ? sessionTitleOf(item) : ''
    } catch {
      return ''
    }
  }

  // ---------- pre-step：唯一注入点 ----------

  /**
   * 只在「一轮第一步 + 有新的真人用户消息」时查表。
   * 工具调用之间的中间步（step>1）不查；自己注入的消息 source.kind 不是 'user'，不算新消息。
   */
  async function onPreStep(payload, next) {
    const decision = await next()
    try {
      if (!decision || decision.kind !== 'enter') return decision
      const { messages, step } = payload || {}
      if (step !== 1) return decision
      if (!Array.isArray(messages) || !messages.some(isRealUserMessage)) return decision
      const sid = String(payload?.agent?.session?.id ?? payload?.agent?.id ?? '')
      // 正在帮我们做「一键概括」的那条对话：别往里面塞顺风车提醒
      if (isSummarizeSession(sid)) return decision
      // 试一次那一轮：只让试的那条走，不再叠加正常提醒
      if (messages.some(isTryMessage)) return decision

      // 按对话来：这个对话只提醒哪些条目 + 它自己的冷却/轮次（别的对话互不影响）
      const scope = normalizeScope(scopeData.scopes[sid])
      if (scope.mode === 'off') return decision
      // AI记没开：AI记条目（入口 + 备忘）一条都不参与提醒；开着才进池子
      const pool = state.settings.aiNote?.enabled === true
        ? state.entries
        : state.entries.filter((e) => e.source !== 'ai')
      const allowed = filterEntriesForScope(pool, scope)
      if (allowed.length === 0) return decision
      const scoped = overlaySessionState(allowed, scopeData.states[sid])

      // 轮次计数：这次真人消息让 msg 触发的条目「距上次提醒的消息数」+1（在到点判断前累积）
      for (const e of scoped) {
        if (e.trigger === 'msg') e.msgSinceRemind = (e.msgSinceRemind || 0) + 1
      }

      const now = Date.now()
      const { picked, entries: updated } = pickEntries(scoped, state.settings, { now })
      if (picked.length === 0) return decision

      // 1) 这个对话自己的计时 / 轮次落盘（只动这个会话的格子）
      scopeData.states[sid] = {
        ...(scopeData.states[sid] || {}),
        ...sessionStateFromEntries(updated),
      }
      saveScopeData()

      // 2) 条目表里的 lastNotifiedAt 只作「最近一次提醒」展示；实际冷却按对话独立算
      const pickedIds = new Set(picked.map((e) => e.id))
      const nextGlobal = state.entries.map((e) => {
        if (!pickedIds.has(e.id)) return e
        const n = normalizeEntry(e)
        n.lastNotifiedAt = now
        if (n.once) n.enabled = false // 一次性提醒：送达后自动关闭（不删除，可重新打开）
        return n
      })
      const failed = commitEntries(nextGlobal)
      if (failed) log('warn', `保存 entries.json 失败：${failed}`)

      const text = renderInjection(picked.map((e) => ({
        name: e.name,
        line: e.line,
        ai: e.source === 'ai',
        ...(e.suffix !== undefined ? { suffix: e.suffix } : {}),
      })), state.settings?.suffix)
      const message = await buildMessage(text, renderNoticeSummary(picked.length))
      const base = Array.isArray(decision.messages) ? decision.messages : []
      // 放在本轮最后（用户消息之后），不改系统提示前缀
      return { ...decision, messages: [...base, message] }
    } catch (error) {
      // 插件绝不能把聊天弄挂：出任何错都放行原决策
      log('warn', `pre-step 出错（已放行）：${String(error?.message || error)}`)
      return decision
    }
  }

  // 卸载时自动摘掉；{ prepend: true } 让本监听排在最外层，注入落在本轮最后
  ctx.effect(() => ctx.on('agent/pre-step', onPreStep, { prepend: true }), 'carpool: pre-step 注入')

  // ---------- AI记：给模型一条「记给自己看」的路子 ----------
  //
  // 人开启 AI记后：
  //   1) 条目表自动补一条「AI记」入口（enabled 锁 true，不可关不可删——关了 AI 就忘了自己有 AI记）；
  //   2) 注册 ai_note 工具：模型调它把「想提醒自己的事」记进条目表（source='ai'），照常走冷却/提醒；
  //   3) 人关掉 AI记：工具摘掉、AI 记不了也收不到 AI记提醒（条目保留，界面置灰）。

  /** 建一个 ai_note 工具定义（register 接受普通对象：parameters 是 JSON Schema）。 */
  function buildAiNoteTool() {
    return {
      name: 'ai_note',
      description:
        '把一件想提醒自己的事记进「AI记」（比如隔几天要做的事、要记住的决定），顺风车会按你设定的节奏提醒你。必须明确选择：schedule=time（按时间，hours 必填）或 schedule=interval（按消息间隔，intervalMsgs 与 fallbackHours 必填）；duration 必须明确选择 longterm（长期）或 once（一次性，提醒一次后自动关闭）。必须向用户如实转述你设置的方式和数值，不许含糊。超过 60 字、持续性指令、重复内容都会被拒收。改和删只能由人来操作，你没有改删工具。',
      parameters: {
        type: 'object',
        properties: {
          note: {
            type: 'string',
            description: '要记的内容，一句话说清「什么事、什么时候想被提醒」。上限 60 字（AI记是提醒不是笔记本）；「以后都/每当/一律」这类持续性指令会被拒收。',
          },
          schedule: {
            type: 'string',
            enum: ['time', 'interval'],
            description: '必选：time=按时间提醒（隔 hours 小时提醒一次）；interval=按消息间隔提醒（对话里每过 intervalMsgs 条消息提醒一次，fallbackHours 是人离开太久时的兜底）。选定后必须如实告知用户。',
          },
          hours: {
            type: 'number',
            description: 'schedule=time 时必填：隔多少小时提醒一次（最低 1，最高 720；比如 1、24、72）。不含糊、不用默认值。',
          },
          intervalMsgs: {
            type: 'number',
            description: 'schedule=interval 时必填：隔多少条消息提醒一次（最低 3，最高 999）。',
          },
          fallbackHours: {
            type: 'number',
            description: 'schedule=interval 时必填：用户离开太久、消息数攒不够时的兜底提醒间隔（小时，最低 1）。',
          },
          duration: {
            'type': 'string',
            'enum': ['longterm', 'once'],
            'description': '必选：longterm=长期提醒（持续参与轮换）；once=一次性（只提醒一次后自动关闭，用户可重新打开）。琐事、到期即失效的事用 once。',
          },
        },
        required: ['note', 'schedule', 'duration'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: String(value) }],
      },
      async execute(args) {
        const note = String(args?.note ?? '').replace(/\s+/g, ' ').trim()
        if (!note) return '没记上：内容是空的。想记什么就写一句具体的话。'
        const result = appendAiNote(state.entries, {
          text: note,
          schedule: args?.schedule,
          hours: args?.hours,
          intervalMsgs: args?.intervalMsgs,
          fallbackHours: args?.fallbackHours,
          duration: args?.duration,
        })
        if (result.error) return `没记上：${result.error}`
        const failed = commitEntries(result.entries)
        if (failed) return `没记上：写盘失败（${failed}），稍后再试。`
        const e = result.entry
        const rhythm = e.trigger === 'msg'
          ? `每 ${e.intervalMsgs} 条消息提醒一次（超过 ${formatMinutes(e.fallbackMin)} 没攒够就强制提醒一次）`
          : `每 ${formatMinutes(e.cooldownMin)} 提醒一次`
        const kind = e.once ? '一次性：提醒一次后自动关闭' : '长期'
        log('info', `AI记新增一条备忘（${kind}，共 ${result.entries.filter((x) => x.source === 'ai').length} 条）`)
        return `已记下（${kind}；${rhythm}）：${note}\n设置方式已按你选的参数生效，向用户转述时请与这里一致。`
      },
    }
  }

  let toolsCtx = null
  let aiToolOff = null

  /** AI记开着且 tools 服务在手 → 注册工具；已经注册过就不重复。 */
  function registerAiNoteTool() {
    if (!toolsCtx || aiToolOff) return
    if (state.settings.aiNote?.enabled !== true) return
    try {
      aiToolOff = toolsCtx.tools.register(buildAiNoteTool())
      log('info', 'AI记工具 ai_note 已注册')
    } catch (error) {
      log('warn', `AI记工具注册失败：${String(error?.message || error)}`)
    }
  }

  /** 摘掉 ai_note 工具（关 AI记 / 服务离开时）。 */
  function unregisterAiNoteTool() {
    if (!aiToolOff) return
    try {
      aiToolOff()
    } catch (error) {
      log('warn', `AI记工具卸载出错：${String(error?.message || error)}`)
    }
    aiToolOff = null
  }

  // tools 服务什么时候都在就用什么时候；不在就等着（不来也不影响插件其余功能）
  if (typeof ctx.inject === 'function') {
    ctx.inject(['tools'], (child) => {
      toolsCtx = child
      registerAiNoteTool()
      return () => {
        toolsCtx = null
        unregisterAiNoteTool()
      }
    })
  } else {
    // 测试 / 简化环境：直接看 ctx 上有没有 tools
    try {
      const t = ctx.get?.('tools')
      if (t && typeof t.register === 'function') {
        toolsCtx = { tools: t }
        registerAiNoteTool()
      }
    } catch {
      /* 没有就算了 */
    }
  }

  // ---------- 本机 HTTP 接口（给设置页用） ----------

  const localOrigin = /^(?:dsh-app:|https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/?$)/i

  /** 同源保护（照 dsh-speak-up 的做法）：宿主有 connection.requestRejection 就交给它，没有就自己看来源。 */
  function guard(req, res) {
    try {
      const conn = ctx.get('connection')
      if (conn && typeof conn.requestRejection === 'function') {
        const rejected = conn.requestRejection(req)
        if (rejected !== undefined) {
          res.writeHead(rejected || 403, { 'content-type': 'text/plain; charset=utf-8' })
          res.end(rejected === 401 ? 'unauthorized' : 'forbidden')
          return true
        }
        return false
      }
    } catch {
      /* 拿不到就自己看 */
    }
    const headers = req.headers || {}
    const site = String(headers['sec-fetch-site'] || '').toLowerCase()
    const origin = String(headers.origin || '').trim()
    if (site === 'cross-site' || (origin && !localOrigin.test(origin))) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('forbidden')
      return true
    }
    return false
  }

  function json(res, value, status = 200) {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(value))
  }

  async function readBody(req) {
    let raw = ''
    for await (const chunk of req) raw += chunk
    try {
      return JSON.parse(raw || '{}')
    } catch {
      return {}
    }
  }

  function route(path, handler, { postOnly = false } = {}) {
    ctx.effect(() => ctx.webServer.register({
      kind: 'exact',
      path,
      handler: async (req, res) => {
        try {
          if (guard(req, res)) return
          if (postOnly && req.method !== 'POST') {
            json(res, { ok: false, error: '这条接口只接受 POST' }, 405)
            return
          }
          await handler(req, res)
        } catch (error) {
          json(res, { ok: false, error: String(error?.message || error) })
        }
      },
    }), `carpool: 路由 ${path}`)
  }

  /** 存盘成功才更新内存；失败原样退回。 */
  function commitEntries(next) {
    const prev = state.entries
    try {
      store.saveEntries(next)
    } catch (error) {
      state.entries = prev
      return String(error?.message || error)
    }
    state.entries = next
    return null
  }

  // 读全量状态
  route(`${ROUTE_PREFIX}/state`, async (_req, res) => {
    json(res, { ok: true, settings: state.settings, entries: state.entries, dataDir: store.dir })
  })

  // 存全局设置（aiNote 只能由 /ainote/enable 改，这里原样保留，防老面板把它冲掉）
  route(`${ROUTE_PREFIX}/settings`, async (req, res) => {
    const body = await readBody(req)
    const incoming = body.settings ?? body
    const next = normalizeSettings({
      ...state.settings,
      ...incoming,
      aiNote: incoming.aiNote !== undefined ? incoming.aiNote : state.settings.aiNote,
    })
    try {
      store.saveSettings(next)
    } catch (error) {
      json(res, { ok: false, error: `保存设置失败：${String(error?.message || error)}` })
      return
    }
    state.settings = next
    json(res, { ok: true, settings: next })
  }, { postOnly: true })

  // 开 / 关 AI记（唯一开关，只能人来点）：
  // 开 → 自动补「AI记」入口条目（不可关不可删）+ 注册 ai_note 工具；
  // 关 → 摘工具、AI记条目不再参与提醒（条目保留，界面置灰）。
  route(`${ROUTE_PREFIX}/ainote/enable`, async (req, res) => {
    const body = await readBody(req)
    const enabled = body.enabled === true
    let entries = state.entries
    if (enabled && !entries.some((e) => e.id === AI_NOTE_HUB_ID)) {
      entries = [...entries, buildAiNoteHub()]
    }
    const next = normalizeSettings({ ...state.settings, aiNote: { enabled } })
    try {
      store.saveSettings(next)
    } catch (error) {
      json(res, { ok: false, error: `保存设置失败：${String(error?.message || error)}` })
      return
    }
    if (entries !== state.entries) {
      const failed = commitEntries(entries)
      if (failed) return json(res, { ok: false, error: `保存条目失败：${failed}` })
    }
    state.settings = next
    if (enabled) registerAiNoteTool()
    else unregisterAiNoteTool()
    log('info', `AI记已${enabled ? '开启' : '关闭'}`)
    json(res, { ok: true, settings: next, entries: state.entries })
  }, { postOnly: true })

  // 改已有条目（插件来源：只能改 line / enabled / cooldownH，名字不可改；本地来源：名字也能改）
  route(`${ROUTE_PREFIX}/entry/save`, async (req, res) => {
    const body = await readBody(req)
    const patch = body.entry && typeof body.entry === 'object' ? body.entry : body
    const id = String(patch.id ?? '').trim()
    const current = state.entries.find((e) => e.id === id)
    if (!current) return json(res, { ok: false, error: '找不到这个条目' })

    const next = { ...current }
    if (patch.line !== undefined) {
      const checked = checkLine(patch.line)
      if (!checked.ok) return json(res, { ok: false, error: checked.error })
      next.line = checked.line
    }
    if (current.source === 'local' && patch.name !== undefined) {
      const name = String(patch.name ?? '').trim()
      if (!name) return json(res, { ok: false, error: '名字不能为空' })
      next.name = name.slice(0, 60)
    }
    // 本地条目专属：AI 概括用的补充信息（命令行 / 磁盘路径）
    if (current.source === 'local' && patch.command !== undefined) {
      next.command = String(patch.command ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
    }
    if (current.source === 'local' && patch.path !== undefined) {
      next.path = String(patch.path ?? '').trim().slice(0, 300)
    }
    if (typeof patch.enabled === 'boolean') {
      // AI记入口条目不许关：关了 AI 就忘了自己有 AI记。要停就关掉整个 AI记。
      if (id === AI_NOTE_HUB_ID && patch.enabled === false) {
        return json(res, { ok: false, error: '「AI记」入口不能关（关了 AI 就忘了自己有 AI记）；要停就关掉整个 AI记' })
      }
      next.enabled = patch.enabled
    }
    // 触发方式：time（按时间）/ msg（按消息间隔 + 时间兜底）；切换时清该条目在所有会话的轮次计数
    if (patch.trigger !== undefined) {
      if (patch.trigger !== 'time' && patch.trigger !== 'msg') {
        return json(res, { ok: false, error: '触发方式只能是 time（按时间）或 msg（按消息间隔）' })
      }
      next.trigger = patch.trigger
    }
    if (patch.intervalMsgs !== undefined) {
      const n = Number(patch.intervalMsgs)
      if (!Number.isInteger(n) || n < 1 || n > 999) return json(res, { ok: false, error: '消息间隔要在 1–999 条之间' })
      next.intervalMsgs = n
    }
    if (patch.fallbackMin !== undefined) {
      const n = Number(patch.fallbackMin)
      if (!Number.isInteger(n) || n < 0 || n > 43200) return json(res, { ok: false, error: '兜底时间要在 0–43200 分钟之间（0 = 关闭兜底）' })
      next.fallbackMin = n
    }
    if (patch.cooldownMin !== undefined) {
      const n = Number(patch.cooldownMin)
      if (!Number.isInteger(n) || n < 1 || n > 43200) return json(res, { ok: false, error: '冷却要在 1–43200 分钟之间' })
      next.cooldownMin = n
    }
    if (patch.cooldownH !== undefined) next.cooldownMin = normaliseCooldown(patch.cooldownH) * 60 // 旧客户端兼容
    if (typeof patch.once === 'boolean') next.once = patch.once
    // 条目级尾缀覆盖：null/undefined = 删掉（跟随全局设置）；'' = 不带尾缀；字符串 = 压一行后用
    if (patch.suffix !== undefined) {
      if (patch.suffix === null) delete next.suffix
      else if (typeof patch.suffix === 'string') next.suffix = patch.suffix.replace(/\s+/g, ' ').trim()
      else return json(res, { ok: false, error: '尾缀只能是字符串、空串或 null' })
    }
    if (patch.cooldownH !== undefined) next.cooldownH = normaliseCooldown(patch.cooldownH)
    // 插件条目从没写句子到写上句子 = 加入顺风车，自动把提醒开关打开
    if (
      current.source === 'plugin' &&
      !current.line.trim() &&
      String(next.line ?? '').trim() &&
      patch.enabled === undefined
    ) {
      next.enabled = true
    }

    const merged = state.entries.map((e) => (e.id === id ? normalizeEntry(next) : e))
    const failed = commitEntries(merged)
    if (failed) return json(res, { ok: false, error: `保存失败：${failed}` })
    // 切换触发方式 = 重新开始计数：清掉该条目在所有会话的轮次计数
    if (patch.trigger !== undefined && next.trigger !== current.trigger) {
      let touched = false
      for (const sid of Object.keys(scopeData.states)) {
        const cell = scopeData.states[sid][id]
        if (cell && cell.msgSinceRemind) {
          cell.msgSinceRemind = 0
          touched = true
        }
      }
      if (touched) saveScopeData()
    }
    json(res, { ok: true, entries: state.entries, entry: state.entries.find((e) => e.id === id) })
  }, { postOnly: true })

  // 新增本地条目
  route(`${ROUTE_PREFIX}/entry/create`, async (req, res) => {
    const body = await readBody(req)
    const name = String(body.name ?? '').trim()
    if (!name) return json(res, { ok: false, error: '名字不能为空' })
    // 一句话可留空（快速加：先起名字，句子稍后 AI 概括 / 手填补上）；留空的默认不参与提醒
    const rawLine = String(body.line ?? '').trim()
    let line = ''
    if (rawLine) {
      const checked = checkLine(rawLine)
      if (!checked.ok) return json(res, { ok: false, error: checked.error })
      line = checked.line
    }
    const entry = normalizeEntry({
      id: newLocalId(),
      source: 'local',
      name: name.slice(0, 60),
      line,
      enabled: !!line,
      cooldownH: normaliseCooldown(body.cooldownH),
      lastNotifiedAt: null,
      inCycle: false,
    })
    const failed = commitEntries([...state.entries, entry])
    if (failed) return json(res, { ok: false, error: `保存失败：${failed}` })
    json(res, { ok: true, entries: state.entries, entry })
  }, { postOnly: true })

  // 删除条目（插件来源删了以后，下次重扫还会回来；本地来源删了就没了；AI记入口不许删）
  route(`${ROUTE_PREFIX}/entry/delete`, async (req, res) => {
    const body = await readBody(req)
    const id = String(body.id ?? '').trim()
    if (id === AI_NOTE_HUB_ID) {
      return json(res, { ok: false, error: '「AI记」入口不能删；要停就关掉整个 AI记' })
    }
    if (!state.entries.some((e) => e.id === id)) return json(res, { ok: false, error: '找不到这个条目' })
    const failed = commitEntries(state.entries.filter((e) => e.id !== id))
    if (failed) return json(res, { ok: false, error: `保存失败：${failed}` })
    json(res, { ok: true, entries: state.entries })
  }, { postOnly: true })

  // 复制一个条目：变成一张新的本地卡片（新 id、名字可改），这样同一个插件可以按对话搭不同的车
  route(`${ROUTE_PREFIX}/entry/duplicate`, async (req, res) => {
    const body = await readBody(req)
    const id = String(body.id ?? '').trim()
    const orig = state.entries.find((e) => e.id === id)
    if (!orig) return json(res, { ok: false, error: '找不到这个条目' })
    const baseName = String(orig.name || '条目').trim() || '条目'
    const taken = new Set(state.entries.map((e) => String(e.name || '')))
    let copyName = `${baseName}（副本）`
    let k = 2
    while (taken.has(copyName)) {
      copyName = `${baseName}（副本 ${k}）`
      k += 1
    }
    const copy = normalizeEntry({
      id: newLocalId(),
      source: 'local',
      name: copyName.slice(0, 60),
      line: orig.line,
      enabled: String(orig.line || '').trim() ? true : false,
      cooldownMin: orig.cooldownMin,
      trigger: orig.trigger,
      intervalMsgs: orig.intervalMsgs,
      fallbackMin: orig.fallbackMin,
      once: false, // 副本默认长期
      lastNotifiedAt: null,
      inCycle: false,
      missing: false,
    })
    const at = state.entries.findIndex((e) => e.id === id)
    const nextEntries = [...state.entries.slice(0, at + 1), copy, ...state.entries.slice(at + 1)]
    const failed = commitEntries(nextEntries)
    if (failed) return json(res, { ok: false, error: `复制失败：${failed}` })
    json(res, { ok: true, entries: state.entries, entry: state.entries.find((e) => e.id === copy.id) })
  }, { postOnly: true })

  // 读某个插件的完整说明（README + description），给「复制说明」按钮用；纯读盘，不改任何状态
  route(`${ROUTE_PREFIX}/entry/docs`, async (req, res) => {
    const body = await readBody(req)
    const id = String(body.id ?? '').trim()
    const entry = state.entries.find((e) => e.id === id)
    if (!entry) return json(res, { ok: false, error: '找不到这个条目' })
    if (entry.source !== 'plugin') {
      return json(res, { ok: false, error: '只有「来自插件」的条目才有插件说明可复制' })
    }
    json(res, readPluginDocs(entry.id, entry.name))
  }, { postOnly: true })

  // 一键清空 AI记备忘（只删 ai 来源的备忘，入口条目保留；两步确认在界面做）
  route(`${ROUTE_PREFIX}/entries/clear-ai`, async (_req, res) => {
    const removed = state.entries.filter((e) => e.source === 'ai' && e.id !== AI_NOTE_HUB_ID)
    if (removed.length === 0) return json(res, { ok: true, entries: state.entries, removed: 0 })
    const failed = commitEntries(state.entries.filter((e) => !(e.source === 'ai' && e.id !== AI_NOTE_HUB_ID)))
    if (failed) return json(res, { ok: false, error: `清空失败：${failed}`, entries: state.entries })
    log('info', `AI记备忘已清空 ${removed.length} 条`)
    json(res, { ok: true, entries: state.entries, removed: removed.length })
  }, { postOnly: true })

  // 一键清空所有「来自插件」的条目（只从顺风车里删，不卸载 DSH 里的插件；本地条目不动）
  route(`${ROUTE_PREFIX}/entries/clear-plugins`, async (_req, res) => {
    const removed = state.entries.filter((e) => e.source === 'plugin')
    if (removed.length === 0) return json(res, { ok: true, entries: state.entries, removed: 0 })
    const kept = state.entries.filter((e) => e.source !== 'plugin')
    const failed = commitEntries(kept)
    if (failed) return json(res, { ok: false, error: `清空失败：${failed}`, entries: state.entries })
    const removedIds = new Set(removed.map((e) => e.id))
    let touched = false
    for (const [sid, sc] of Object.entries(scopeData.scopes)) {
      const ids = (sc.entryIds || []).filter((id) => !removedIds.has(id))
      if (ids.length !== (sc.entryIds || []).length) {
        scopeData.scopes[sid] = { ...sc, entryIds: ids }
        touched = true
      }
    }
    for (const st of Object.values(scopeData.states)) {
      for (const id of Object.keys(st)) {
        if (removedIds.has(id)) {
          delete st[id]
          touched = true
        }
      }
    }
    if (touched) saveScopeData()
    json(res, { ok: true, entries: state.entries, removed: removed.length })
  }, { postOnly: true })

  // 重新扫描插件目录
  route(`${ROUTE_PREFIX}/rescan`, async (_req, res) => {
    try {
      const info = await rescan()
      json(res, { ok: true, entries: state.entries, ...info })
    } catch (error) {
      json(res, { ok: false, error: String(error?.message || error), entries: state.entries })
    }
  }, { postOnly: true })

  // 对话清单（给「试一次」的选对话弹窗用；最近活跃的排最前；子智能体的会话不列）
  route(`${ROUTE_PREFIX}/sessions`, async (_req, res) => {
    const sc = ctx.get('sessionController')
    if (!sc || typeof sc.list !== 'function') {
      return json(res, { ok: false, error: '当前 DSH 没有会话接口（sessionController），列不出对话' })
    }
    try {
      const listed = await sc.list({}, new AbortController().signal)
      const items = Array.isArray(listed?.items) ? listed.items : []
      const out = []
      for (const it of items) {
        const sessionId = String(it?.sessionId ?? '').trim()
        if (!sessionId) continue
        if (it.origin === 'subagent') continue
        out.push({
          sessionId,
          title: sessionTitleOf(it),
          updatedAt: Number.isFinite(it.updatedAt) ? it.updatedAt : 0,
          running: it.running === true,
          blank: it.blank === true,
        })
      }
      out.sort((a, b) => b.updatedAt - a.updatedAt)
      json(res, { ok: true, items: out })
    } catch (error) {
      json(res, { ok: false, error: `列对话失败：${String(error?.message || error)}` })
    }
  })

  // 试一次：只注入这一条到「用户选中的那条对话」的下一条消息；
  // 不更新 lastNotifiedAt / 不占 pickN / 不动 inCycle；不唤醒对话
  route(`${ROUTE_PREFIX}/try`, async (req, res) => {
    const body = await readBody(req)
    const id = String(body.id ?? '').trim()
    const entry = state.entries.find((e) => e.id === id)
    if (!entry) return json(res, { ok: false, error: '找不到这个条目' })
    if (!entry.line.trim()) return json(res, { ok: false, error: '先给它填一句话，再试' })
    const sessionId = String(body.sessionId ?? '').trim()
    if (!sessionId) return json(res, { ok: false, error: '先选一条对话，再试' })
    const result = await injectTry(entry, sessionId)
    json(res, result)
  }, { postOnly: true })

  // ---------- 一键概括：接口 ----------

  // 开始：只处理插件条目里 line 为空的（勾「全部重写」才连已有的一起）；
  // 发出去的是真实的用户消息（prompt），撤不掉；回复只生成内存草稿，采用才写盘。
  route(`${ROUTE_PREFIX}/summarize/start`, async (req, res) => {
    const body = await readBody(req)
    const rewriteAll = body.rewriteAll === true
    const createNew = body.newSession === true
    const ids = Array.isArray(body.ids) ? body.ids.map((x) => String(x).trim()).filter(Boolean) : null
    const style = String(body.style ?? body.customInstruction ?? '').trim()
    const rawExtras = body.localExtras && typeof body.localExtras === 'object' ? body.localExtras : {}
    const localExtras = {}
    for (const [k, v] of Object.entries(rawExtras)) {
      const id = String(k).trim()
      if (!id) continue
      const entry = state.entries.find((e) => e.id === id)
      localExtras[id] = {
        // 前端没传的字段回退到条目落盘的补充信息（本地页里填的）
        command: String(v?.command ?? entry?.command ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
        path: String(v?.path ?? entry?.path ?? '').trim().slice(0, 300),
        unknown: v?.unknown === true,
      }
    }
    // 本地条目被用户标了「都不知道」→ 不用落盘的补充信息
    for (const [id, v] of Object.entries(localExtras)) {
      if (v.unknown) {
        v.command = ''
        v.path = ''
      }
    }
    const targets = collectSummarizeTargets(state.entries, { rewriteAll, ids })
    if (targets.length === 0) {
      return json(res, {
        ok: false,
        error: ids
          ? '选中的条目都写不了（不存在、未安装或已经有一句话了）'
          : rewriteAll
            ? '当前没有装着的插件条目可以概括'
            : '没有「一句话」空着的插件了；想连已经写过的也重写，就勾上「全部重写」',
      })
    }
    const dirs = {}
    for (const t of targets) {
      if (t.source !== 'plugin') continue
      const dir = resolvePluginDir(t.id)
      if (dir) dirs[t.id] = dir
    }
    const instruction = buildSummarizePrompt(targets, { dirs, style, localExtras })

    const sc = ctx.get('sessionController')
    const canSend = sc && typeof sc.prompt === 'function' && typeof sc.wait === 'function'
    if (!canSend) {
      return json(res, {
        ok: false,
        degraded: true,
        error: '当前 DSH 没有会话发送/读取接口（sessionController.prompt / wait），发不出去；可以复制下面的指令自己去对话里贴。',
        instruction,
      })
    }

    const signal = new AbortController().signal
    let sessionId = String(body.sessionId ?? '').trim()
    let title = ''
    try {
      if (createNew) {
        if (typeof sc.create !== 'function') {
          return json(res, {
            ok: false,
            degraded: true,
            error: '当前 DSH 版本没有新建对话接口（sessionController.create），建不了新对话；可以改选一条已有对话，或复制下面的指令自己去贴。',
            instruction,
          })
        }
        const created = await sc.create({})
        sessionId = String(created?.sessionId ?? '').trim()
        if (!sessionId) {
          return json(res, { ok: false, degraded: true, error: '新建对话没有返回 id，没发出去。', instruction })
        }
        title = SUMMARIZE_SESSION_TITLE
        if (typeof sc.rename === 'function') {
          try {
            await sc.rename({ sessionId, title })
          } catch {
            /* 起名失败不影响正事 */
          }
        }
      } else {
        if (!sessionId) return json(res, { ok: false, error: '先选一条对话，或点「新建一条对话」' })
        title = await findSessionTitle(sessionId)
      }
    } catch (error) {
      return json(res, { ok: false, error: `准备对话失败：${String(error?.message || error)}` })
    }

    // 记下发消息前的游标：只读这之后的新回复
    let baselineSeq = -1
    if (typeof sc.state === 'function') {
      try {
        const st = await sc.state({ sessionId }, signal)
        if (Number.isFinite(st?.cursor)) baselineSeq = st.cursor
      } catch (error) {
        return json(res, { ok: false, error: `打不开那条对话：${String(error?.message || error)}` })
      }
    }

    try {
      await sc.prompt(
        { requestId: randomUUID(), sessionId, mode: 'queue', content: [{ type: 'text', text: instruction }] },
        signal,
      )
    } catch (error) {
      return json(res, { ok: false, error: `发送失败：${String(error?.message || error)}` })
    }

    const job = {
      id: randomUUID(),
      sessionId,
      title: title || '（未命名对话）',
      rewriteAll,
      targets,
      baselineSeq,
      status: 'running',
      note: '',
      error: '',
      replyExcerpt: '',
      drafts: null,
      createdAt: Date.now(),
    }
    summarizeJobs.set(job.id, job)
    pruneSummarizeJobs()
    void runSummarizeJob(job).catch((error) => {
      job.status = 'failed'
      job.error = `概括任务出错：${String(error?.message || error)}（表里一个字没动）`
    })
    json(res, { ok: true, jobId: job.id, sessionId, title: job.title, count: targets.length, rewriteAll })
  }, { postOnly: true })

  // 查进度 / 取草稿
  route(`${ROUTE_PREFIX}/summarize/status`, async (req, res) => {
    const url = new URL(String(req.url || '/'), 'http://localhost')
    const id = String(url.searchParams.get('id') || '').trim()
    const job = summarizeJobs.get(id)
    if (!job) return json(res, { ok: false, error: '找不到这个概括任务了（可能已过期）。再点一次「一键概括」吧。' })
    json(res, summarizeSnapshot(job))
  })

  // 采用草稿：唯一的写盘入口。没点「采用」之前表里一个字都不会动。
  route(`${ROUTE_PREFIX}/summarize/apply`, async (req, res) => {
    const body = await readBody(req)
    const drafts = Array.isArray(body.drafts) ? body.drafts : []
    if (drafts.length === 0) return json(res, { ok: false, error: '没有要采用的草稿' })
    const jobId = String(body.jobId ?? '').trim()
    const job = jobId ? summarizeJobs.get(jobId) : null
    const rec = !job && jobId && draftRecord && draftRecord.id === jobId ? draftRecord : null
    const rewriteAll = body.rewriteAll !== undefined
      ? body.rewriteAll === true
      : job ? job.rewriteAll === true : rec ? rec.rewriteAll === true : false
    const result = applySummaryDrafts(state.entries, drafts, { rewriteAll })
    if (result.applied.length === 0) {
      const reasons = [
        ...result.skippedExisting.map((x) => `「${x.name}」已经有一句话了`),
        ...result.rejected.map((x) => `「${x.name}」${x.reason}`),
      ]
      return json(res, {
        ok: false,
        error: '一条都没写进去：' + (reasons.join('；') || '没有匹配的插件条目'),
        entries: state.entries,
        applied: [],
        skippedExisting: result.skippedExisting,
        rejected: result.rejected,
        draft: draftRecord,
      })
    }
    const failed = commitEntries(result.entries)
    if (failed) return json(res, { ok: false, error: `保存失败：${failed}`, entries: state.entries, draft: draftRecord })
    // 采用掉的那几条从草稿箱里拿掉；剩的继续留在草稿箱（关窗/重启还在）
    if (jobId && draftRecord && draftRecord.id === jobId) {
      setDraftRecord(dropDraftsById(draftRecord, result.applied.map((x) => x.id)))
    }
    json(res, {
      ok: true,
      entries: state.entries,
      applied: result.applied,
      skippedExisting: result.skippedExisting,
      rejected: result.rejected,
      draft: draftRecord,
    })
  }, { postOnly: true })

  // 「不看了」：只取消正在跑的任务，不碰草稿箱
  route(`${ROUTE_PREFIX}/summarize/discard`, async (req, res) => {
    const body = await readBody(req)
    const id = String(body.jobId ?? '').trim()
    const job = summarizeJobs.get(id)
    if (job) {
      job.cancelled = true
      summarizeJobs.delete(id)
    }
    json(res, { ok: true })
  }, { postOnly: true })

  // ----- 草稿箱：存盘、续改、从对话导入 -----

  // 当前草稿箱（没采用完的草稿）；没有就是 null
  route(`${ROUTE_PREFIX}/drafts`, async (_req, res) => {
    json(res, { ok: true, draft: draftRecord })
  })

  // 改草稿里的句子（失焦时存盘，关窗/重启也不丢）
  route(`${ROUTE_PREFIX}/drafts/update`, async (req, res) => {
    const body = await readBody(req)
    if (!draftRecord) return json(res, { ok: false, error: '草稿箱是空的' })
    const id = String(body.id ?? '').trim()
    if (id && id !== draftRecord.id) return json(res, { ok: false, error: '这份草稿已经换过了' })
    const incoming = Array.isArray(body.drafts) ? body.drafts : []
    const byId = new Map(incoming.map((d) => [String(d?.id ?? '').trim(), d]))
    const nextDrafts = draftRecord.drafts.map((d) => {
      const hit = byId.get(d.id)
      return hit ? { ...d, line: String(hit.line ?? '') } : d
    })
    const saved = setDraftRecord({ ...draftRecord, drafts: nextDrafts, updatedAt: Date.now() })
    json(res, { ok: true, draft: saved })
  }, { postOnly: true })

  // 丢弃整份草稿（界面上要二次确认才会走到这里）
  route(`${ROUTE_PREFIX}/drafts/discard`, async (req, res) => {
    const body = await readBody(req)
    const id = String(body.id ?? '').trim()
    if (draftRecord && (!id || draftRecord.id === id)) setDraftRecord(null)
    json(res, { ok: true, draft: null })
  }, { postOnly: true })

  // 手动草稿：给「装着但还没写一句话」的插件人工补一句话，免费存进草稿箱。
  // 生成后走与其他草稿完全相同的勾选/加入流程；同样遵循「草稿箱一次只留一份」。
  route(`${ROUTE_PREFIX}/drafts/manual`, async (req, res) => {
    const body = await readBody(req)
    const items = Array.isArray(body.items) ? body.items : []
    if (items.length === 0) return json(res, { ok: false, error: '没有勾选任何条目' })
    const drafts = []
    const rejected = []
    for (const it of items) {
      const id = String(it?.id ?? '').trim()
      const line = String(it?.line ?? '').replace(/\s+/g, ' ').trim()
      const e = state.entries.find((x) => x.id === id)
      if (!e || (e.source !== 'plugin' && e.source !== 'local') || e.missing) {
        rejected.push(`${id || '未知条目'}（条目不存在或未安装）`)
        continue
      }
      if (!line) {
        rejected.push(`「${e.name}」一句话是空的`)
        continue
      }
      // 已有句子的也允许：写成「覆盖草稿」（oldLine 带原句），点「加入顺风车」时才会真正替换
      drafts.push({ id: e.id, name: e.name, oldLine: e.line, line, note: e.line.trim() ? '已有句子：加入后会覆盖它' : '' })
    }
    if (drafts.length === 0) {
      return json(res, { ok: false, error: '没有能写成草稿的条目：' + rejected.join('；') })
    }
    const rec = setDraftRecord({
      id: 'manual-' + Date.now(),
      source: 'manual',
      sessionId: null,
      sessionTitle: '手动填写',
      rewriteAll: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      drafts,
    })
    if (rejected.length) log('warn', `手动草稿有 ${rejected.length} 条被跳过：${rejected.join('；')}`)
    log('info', `手动草稿已生成（${drafts.length} 条，免费通道）`)
    json(res, { ok: true, draft: rec, drafts: rec.drafts })
  }, { postOnly: true })

  // 从一条已经概括过的对话里，把它回复里的 JSON 块重新解析成草稿（不花 token）
  route(`${ROUTE_PREFIX}/summarize/import`, async (req, res) => {
    const body = await readBody(req)
    const sessionId = String(body.sessionId ?? '').trim()
    if (!sessionId) return json(res, { ok: false, error: '先选一条对话' })
    const sc = ctx.get('sessionController')
    if (!sc || typeof sc.events !== 'function') {
      return json(res, { ok: false, error: '当前 DSH 没有读对话历史的接口（sessionController.events），导不了；可以重新概括一次。' })
    }
    let records = []
    try {
      const page = await sc.events(
        { address: { kind: 'session', sessionId }, maxMessages: 200 },
        new AbortController().signal,
      )
      records = Array.isArray(page?.records) ? page.records : []
    } catch (error) {
      return json(res, { ok: false, error: `读对话历史失败：${String(error?.message || error)}` })
    }
    const reply = assistantTextChronological(records)
    const parsed = parseSummaryReply(reply)
    if (!parsed.ok) {
      return json(res, { ok: false, error: '这条对话里没找到固定格式的 JSON 代码块（可能不是概括插件的那条对话）。' })
    }
    const targets = state.entries
      .map((e) => normalizeEntry(e))
      .filter((e) => e.source === 'plugin' && !e.missing)
      .filter((e) => Object.prototype.hasOwnProperty.call(parsed.lines, e.id))
      .map((e) => ({ id: e.id, name: e.name, oldLine: e.line }))
    if (targets.length === 0) {
      return json(res, { ok: false, error: '这条对话里的插件 id 跟当前装着的插件一个都对不上，导不出草稿。' })
    }
    const drafts = buildSummaryDrafts(targets, parsed.lines, parsed.invalid)
    const title = (await findSessionTitle(sessionId)) || '（未命名对话）'
    const record = setDraftRecord({
      id: `import-${randomUUID()}`,
      source: 'import',
      sessionId,
      sessionTitle: title,
      rewriteAll: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      drafts,
    })
    json(res, { ok: true, draft: record })
  }, { postOnly: true })

  // ----- 按对话指定范围 + 独立计时 -----

  route(`${ROUTE_PREFIX}/scopes`, async (_req, res) => {
    json(res, { ok: true, scopes: scopeData.scopes })
  })

  route(`${ROUTE_PREFIX}/scope/save`, async (req, res) => {
    const body = await readBody(req)
    const sessionId = String(body.sessionId ?? '').trim()
    if (!sessionId) return json(res, { ok: false, error: '缺对话 id' })
    const scope = normalizeScope(body.scope ?? body)
    if (scope.mode === 'all') delete scopeData.scopes[sessionId]
    else scopeData.scopes[sessionId] = scope
    saveScopeData()
    json(res, { ok: true, scopes: scopeData.scopes })
  }, { postOnly: true })

  route(`${ROUTE_PREFIX}/scope/reset`, async (req, res) => {
    const body = await readBody(req)
    const sessionId = String(body.sessionId ?? '').trim()
    if (sessionId) {
      delete scopeData.scopes[sessionId]
      delete scopeData.states[sessionId]
    }
    saveScopeData()
    json(res, { ok: true, scopes: scopeData.scopes })
  }, { postOnly: true })

  // 启动时扫一次目录（异步，不阻塞插件加载；失败只记日志，不影响聊天）
  void rescan().catch((error) => log('warn', `启动扫描插件目录失败：${String(error?.message || error)}`))
}
