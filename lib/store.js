// dsh-carpool「顺风车」· 本地存储
//
// 数据放插件自己的数据目录（默认 ~/.dsh/plugins-data/dsh-carpool/）：
//   entries.json   条目表（数组）
//   settings.json  全局设置（mode / pickN / maxPerShot）
//   scopes.json    按对话的范围配置 + 每对话独立的计时/轮次状态
//   drafts.json    草稿箱（还没加入的概括草稿，断电/重启不丢）
// 内存常驻由宿主半边负责；这里只提供“读一次 / 原子写一份”的小工具。
// 写盘用 临时文件 + rename，避免写到一半断电留下半截 JSON。

import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { normalizeEntry, normalizeSettings } from './core.js'

const ENTRIES_FILE = 'entries.json'
const SETTINGS_FILE = 'settings.json'
const SCOPES_FILE = 'scopes.json'
const DRAFTS_FILE = 'drafts.json'

function readJson(file) {
  if (!existsSync(file)) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined // 坏了就当没有，不让插件起不来
  }
}

function writeJsonAtomic(file, value) {
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8')
  renameSync(tmp, file)
}

export function createStore(dir) {
  const entriesFile = join(dir, ENTRIES_FILE)
  const settingsFile = join(dir, SETTINGS_FILE)
  const scopesFile = join(dir, SCOPES_FILE)
  const draftsFile = join(dir, DRAFTS_FILE)

  return {
    dir,
    entriesFile,
    settingsFile,
    scopesFile,
    draftsFile,

    /** 读全量状态；文件缺失或损坏时给空表/默认设置。 */
    load() {
      const rawEntries = readJson(entriesFile)
      const rawSettings = readJson(settingsFile)
      return {
        entries: Array.isArray(rawEntries)
          ? rawEntries.map(normalizeEntry).filter((e) => e.id)
          : [],
        settings: normalizeSettings(rawSettings),
      }
    },

    /** 只写条目表。 */
    saveEntries(entries) {
      writeJsonAtomic(entriesFile, (Array.isArray(entries) ? entries : []).map(normalizeEntry))
    },

    /** 只写全局设置。 */
    saveSettings(settings) {
      writeJsonAtomic(settingsFile, normalizeSettings(settings))
    },

    /** 读对话范围配置 + 各对话独立计时状态；文件缺失/损坏给空对象。 */
    loadScopes() {
      const raw = readJson(scopesFile)
      const r = raw && typeof raw === 'object' ? raw : {}
      return {
        scopes: r.scopes && typeof r.scopes === 'object' && !Array.isArray(r.scopes) ? r.scopes : {},
        states: r.states && typeof r.states === 'object' && !Array.isArray(r.states) ? r.states : {},
      }
    },

    /** 写对话范围配置 + 各对话独立计时状态（原子写，断电不半截）。 */
    saveScopes(value) {
      const r = value && typeof value === 'object' ? value : {}
      writeJsonAtomic(scopesFile, {
        scopes: r.scopes && typeof r.scopes === 'object' ? r.scopes : {},
        states: r.states && typeof r.states === 'object' ? r.states : {},
      })
    },

    /** 读草稿箱（一份当前草稿记录）；没有/损坏返回 null。 */
    loadDrafts() {
      return readJson(draftsFile) ?? null
    },

    /** 写草稿箱；传 null 表示清空。 */
    saveDrafts(record) {
      writeJsonAtomic(draftsFile, record ?? null)
    },
  }
}
