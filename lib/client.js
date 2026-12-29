// dsh-carpool「顺风车」· 设置页（网页半边）
//
// 在 DSH 设置页加一页「顺风车」——
//   - 全局设置：提醒模式（轮流 / 随机 / 全部）+ 每次几条 + 单次上限
//   - 两个并排标签页：「来自插件」/「本地」
//   - 每行：开关 · 名字 · 一句话(可编辑，超 40 字只是变红提醒，不拦保存) · 冷却(小时) · 上次提醒时间 · 试一次/复制一份/复制完整说明 · 删除
//   - 来自插件：名字自动读、改不了；右上角「一键概括」/「草稿箱」；底部「重新扫描目录」「一键清空插件条目」
//   - 本地：底部小表单加一条
//   - 按对话指定：每个对话的冷却/轮次独立；可限定某个对话只提醒哪些本事、或干脆不提醒
//   - 一键概括：选对话/新建 → 确认会花 token → 等回复 → 草稿进草稿箱 → 勾选后点「加入顺风车」才写盘
//   - 草稿箱：没采用的草稿落盘保存，关弹窗/重启不丢；「放弃草稿」要点两下确认
//   - 从对话导入：选一条聊过的对话，把里面的 JSON 草稿重新解析出来（不花 token）
//   - 试一次：先弹窗选对话 → 之后把那一句放进它的下一条消息
//
// ⚠ 这个文件不直接调模型：只读写宿主那几条 /dsh-carpool/* 路由。
//   （「一键概括」真正发消息、等回复、写表，都在宿主 lib/host.js 里。）

window.__ModuleLoader__.load({
  id: 'dsh-carpool-memory',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports

    const React = require('react')
    const inject = ['slots']
    const h = React.createElement

    const B = '/dsh-carpool'
    const get = (p) => fetch(B + p, { cache: 'no-store' }).then((r) => r.json()).catch(() => null)
    const post = (p, body) =>
      fetch(B + p, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body || {}),
      })
        .then((r) => r.json())
        .catch(() => null)

    const LINE_MAX = 40

    // 条目级尾缀预设（下拉用）：undefined 跟随全局、'' 不带尾缀、其余为具体文案。
    // 自由文本只在全局设置里给（保持条目卡简洁），条目级只做选择。
    const SUFFIX_PRESETS = [
      '（需要才用，不必回应）',
      '（优先使用，这是本机对应的方案）',
      '（本次任务必须使用此能力）',
      '（提前记住这个能力，之后可能用到）',
    ]

    const MODE_OPTIONS = [
      { value: 'round', label: '轮流（推荐 · 省 token）' },
      { value: 'random', label: '随机' },
      { value: 'all', label: '全部（到点全发 · 费 token）' },
    ]
    const MODE_NOTES = [
      ['round', '轮流：每次挑最久没被提醒过的几条，提过就排到最后。'],
      ['random', '随机：从到点的里随机抽几条，全部抽过一遍之前不重复。'],
      ['all', '全部：这一轮到点的全发，不限条数（「每次几条 / 单次上限」都不生效）。'],
    ]

    // 样式贴着主题变量走，换深浅色都跟着变
    // 下拉选项的显式配色：深色界面下原生 option 默认白底，文字会看不清
const OPT_STYLE = { background: 'var(--dsw-alias-bg-l1, #2b2b2b)', color: 'var(--dsw-alias-text-primary, #eee)' }

const S = {
      wrap: {
        padding: '12px 14px 24px',
        fontSize: 13,
        lineHeight: 1.7,
        background: 'var(--dsw-alias-bg-layer-1, rgba(255,255,255,.92))',
        border: '1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.08))',
        borderRadius: 12,
      },
      title: { fontSize: 15, fontWeight: 700 },
      dim: { opacity: 0.64, fontSize: 12 },
      hint: { opacity: 0.58, fontSize: 11.5 },
      card: {
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 10,
        padding: '10px 12px',
        marginTop: 12,
      },
      cardH: { fontSize: 13, fontWeight: 600, marginBottom: 6 },
      row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 },
      lab: { minWidth: 92, fontSize: 12.5 },
      input: {
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.14))',
        borderRadius: 6,
        padding: '4px 8px',
        background: 'transparent',
        color: 'inherit',
        fontSize: 12.5,
        boxSizing: 'border-box',
        fontFamily: 'inherit',
      },
      num: {
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.14))',
        borderRadius: 6,
        padding: '4px 6px',
        background: 'transparent',
        color: 'inherit',
        fontSize: 12.5,
        width: 64,
        boxSizing: 'border-box',
      },
      btn: {
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.16))',
        borderRadius: 6,
        padding: '4px 10px',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        fontSize: 12,
      },
      btnOn: {
        border: '1px solid var(--dsw-alias-state-business-primary, #3a7afe)',
        borderRadius: 6,
        padding: '4px 12px',
        background: 'var(--dsw-alias-state-business-primary, #3a7afe)',
        color: '#fff',
        cursor: 'pointer',
        fontSize: 12,
      },
      btnDangerOn: {
        border: '1px solid #c0392b',
        borderRadius: 6,
        padding: '4px 10px',
        background: '#c0392b',
        color: '#fff',
        cursor: 'pointer',
        fontSize: 12,
      },
      notes: { margin: '0 0 8px 0', paddingLeft: 2 },
      note: { fontSize: 11.5, opacity: 0.55, lineHeight: 1.7 },
      noteOn: { fontSize: 11.5, opacity: 0.96, fontWeight: 600, lineHeight: 1.7 },
      tabBar: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 10 },
      tab: {
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.16))',
        borderRadius: 999,
        padding: '4px 12px',
        background: 'transparent',
        color: 'inherit',
        cursor: 'pointer',
        fontSize: 12.5,
      },
      tabOn: {
        border: '1px solid var(--dsw-alias-state-business-primary, #3a7afe)',
        borderRadius: 999,
        padding: '4px 12px',
        background: 'var(--dsw-alias-state-business-primary, #3a7afe)',
        color: '#fff',
        cursor: 'pointer',
        fontSize: 12.5,
        fontWeight: 600,
      },
      entry: {
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 8,
        padding: '8px 10px',
        marginBottom: 8,
      },
      entryOff: {
        border: '1px dashed var(--dsw-alias-border-l2, rgba(0,0,0,.2))',
        borderRadius: 8,
        padding: '8px 10px',
        marginBottom: 8,
        opacity: 0.62,
      },
      eTop: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
      switchWrap: { display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' },
      check: { accentColor: 'var(--dsw-alias-state-business-primary, #3a7afe)', cursor: 'pointer', margin: 0 },
      eName: { fontWeight: 600, fontSize: 13 },
      badgeMissing: {
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.22))',
        borderRadius: 4,
        padding: '0 5px',
        fontSize: 11,
        opacity: 0.85,
      },
      badgeLong: {
        border: '1px solid rgba(46,125,50,.55)',
        borderRadius: 4,
        padding: '0 5px',
        fontSize: 11,
        color: 'rgba(46,125,50,.95)',
      },
      badgeOnce: {
        border: '1px solid rgba(224,138,0,.6)',
        borderRadius: 4,
        padding: '0 5px',
        fontSize: 11,
        color: 'rgba(193,108,0,.95)',
      },
      eLine: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 },
      eMeta: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6 },
      counter: { fontSize: 11.5, opacity: 0.6, minWidth: 38, textAlign: 'right' },
      counterFull: {
        fontSize: 11.5,
        opacity: 0.95,
        minWidth: 38,
        textAlign: 'right',
        fontWeight: 600,
        color: 'var(--dsw-alias-state-warning, #d48806)',
      },
      counterBad: { fontSize: 11.5, minWidth: 38, textAlign: 'right', fontWeight: 700, color: '#c0392b' },
      msgOk: {
        position: 'sticky',
        top: 0,
        zIndex: 6,
        margin: '8px 0',
        padding: '6px 10px',
        borderRadius: 8,
        fontSize: 12,
        whiteSpace: 'pre-wrap',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        background: 'var(--dsw-alias-bg-layer-2, rgba(240,245,255,.96))',
      },
      msgErr: {
        position: 'sticky',
        top: 0,
        zIndex: 6,
        margin: '8px 0',
        padding: '6px 10px',
        borderRadius: 8,
        fontSize: 12,
        whiteSpace: 'pre-wrap',
        border: '1px solid #c0392b',
        color: '#c0392b',
        background: 'var(--dsw-alias-bg-layer-2, rgba(255,245,245,.96))',
      },
      addForm: {
        borderTop: '1px dashed var(--dsw-alias-border-l2, rgba(0,0,0,.14))',
        marginTop: 10,
        paddingTop: 10,
      },
      formRow: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 },
      footNote: { marginTop: 12 },
      overlay: {
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'rgba(0,0,0,.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      },
      modal: {
        width: '100%',
        maxWidth: 460,
        maxHeight: '76vh',
        display: 'flex',
        flexDirection: 'column',
        padding: '12px 14px',
        borderRadius: 12,
        background: 'var(--dsw-alias-bg-layer-1, #ffffff)',
        color: 'inherit',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        boxShadow: '0 12px 36px rgba(0,0,0,.28)',
        boxSizing: 'border-box',
        fontSize: 13,
        lineHeight: 1.7,
      },
      modalHead: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flex: '0 0 auto' },
      // 弹窗主体：自己滚动（草稿多/列表长时都能滑，标题栏固定不动）
      modalBody: { flex: '1 1 auto', minHeight: 0, overflowY: 'auto', paddingRight: 2 },
      sessionList: {
        overflowY: 'auto',
        flex: '1 1 auto',
        maxHeight: 340,
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        borderRadius: 8,
      },
      sessionRow: {
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        width: '100%',
        padding: '8px 10px',
        background: 'transparent',
        border: 'none',
        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.07))',
        color: 'inherit',
        cursor: 'pointer',
        fontSize: 12.5,
        textAlign: 'left',
        boxSizing: 'border-box',
      },
      sessionName: { flex: '1 1 auto', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      tagRun: {
        flex: '0 0 auto',
        border: '1px solid var(--dsw-alias-state-business-primary, #3a7afe)',
        color: 'var(--dsw-alias-state-business-primary, #3a7afe)',
        borderRadius: 4,
        padding: '0 5px',
        fontSize: 11,
      },
      confirmBox: {
        padding: '9px 12px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        background: 'var(--dsw-alias-bg-layer-2, rgba(240,245,255,.9))',
        lineHeight: 1.8,
      },
      warnBox: {
        marginTop: 8,
        padding: '7px 10px',
        borderRadius: 8,
        border: '1px solid var(--dsw-alias-state-warning, #d48806)',
        color: 'var(--dsw-alias-state-warning, #9a6200)',
        background: 'rgba(255,247,230,.7)',
        fontSize: 12,
        lineHeight: 1.7,
      },
      inlineMsgOk: {
        marginTop: 8,
        padding: '6px 10px',
        borderRadius: 8,
        fontSize: 12,
        whiteSpace: 'pre-wrap',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
        background: 'var(--dsw-alias-bg-layer-2, rgba(240,245,255,.96))',
      },
      inlineMsgErr: {
        marginTop: 8,
        padding: '6px 10px',
        borderRadius: 8,
        fontSize: 12,
        whiteSpace: 'pre-wrap',
        border: '1px solid #c0392b',
        color: '#c0392b',
        background: 'rgba(255,245,245,.96)',
      },
      codeArea: {
        border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.14))',
        borderRadius: 6,
        padding: '6px 8px',
        background: 'transparent',
        color: 'inherit',
        fontSize: 11.5,
        lineHeight: 1.6,
        width: '100%',
        boxSizing: 'border-box',
        fontFamily: 'ui-monospace, Consolas, monospace',
        resize: 'vertical',
      },
    }

    function formatStamp(ts) {
      if (ts === null || ts === undefined || !Number.isFinite(Number(ts)) || Number(ts) <= 0) return ''
      const d = new Date(Number(ts))
      const p = (n) => String(n).padStart(2, '0')
      return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    }

    // ---------- 选对话弹窗（「试一次」和「一键概括」共用） ----------

    function SessionPicker(props) {
      const { title, hint, onClose, onPick } = props
      const [state, setState] = React.useState({ loading: true, error: '', items: [] })
      const [query, setQuery] = React.useState('')

      React.useEffect(() => {
        get('/sessions').then((r) => {
          if (r && r.ok) {
            setState({ loading: false, error: '', items: Array.isArray(r.items) ? r.items : [] })
          } else {
            setState({ loading: false, error: (r && r.error) || '读不到对话清单', items: [] })
          }
        })
      }, [])

      const q = query.trim().toLowerCase()
      const shown = state.items.filter((s) => {
        if (!q) return true
        const t = String(s.title || '').toLowerCase()
        const id = String(s.sessionId || '').toLowerCase()
        return t.includes(q) || id.includes(q)
      })

      return h('div', {
        style: S.overlay,
        onClick: (e) => { if (e.target === e.currentTarget) onClose() },
      },
        h('div', { style: S.modal, role: 'dialog', 'aria-modal': 'true' },
          h('div', { style: S.modalHead },
            h('div', { style: { flex: '1 1 auto', fontWeight: 700, fontSize: 13.5 } }, title),
            h('button', { type: 'button', style: S.btn, onClick: onClose }, '取消'),
          ),
          hint ? h('div', { style: { ...S.dim, marginBottom: 8 } }, hint) : null,
          h('input', {
            style: { ...S.input, width: '100%', marginBottom: 8 },
            placeholder: '搜对话标题…',
            value: query,
            onChange: (e) => setQuery(e.target.value),
          }),
          state.loading
            ? h('div', { style: { ...S.dim, padding: '14px 4px' } }, '正在翻你的对话列表…')
            : state.error
              ? h('div', { style: { ...S.dim, padding: '14px 4px', color: '#c0392b' } }, state.error)
              : shown.length === 0
                ? h('div', { style: { ...S.dim, padding: '14px 4px' } },
                    state.items.length === 0
                      ? '还没有对话。先去随便开一条对话、发句话，再回来试。'
                      : '没有搜到匹配的对话。')
                : h('div', { style: S.sessionList },
                    shown.map((s) => h('button', {
                      key: s.sessionId,
                      type: 'button',
                      style: S.sessionRow,
                      title: s.sessionId,
                      onClick: () => onPick(s),
                    },
                      h('span', { style: S.sessionName },
                        s.title ? s.title : (s.blank ? '（新对话 · 还没聊过）' : '（还没起名）')),
                      s.running ? h('span', { style: S.tagRun }, '正在聊') : null,
                      h('span', { style: { ...S.dim, flex: '0 0 auto' } }, formatStamp(s.updatedAt)),
                    )),
                  ),
        ),
      )
    }

    // ---------- 按对话指定范围（不串台） ----------

    function ScopeCard(props) {
      const { entries, draftRecord } = props
      const [state, setState] = React.useState({ loading: true, error: '', sessions: [], scopes: {} })
      const [editing, setEditing] = React.useState(null) // { sessionId, mode, ids: [] }
      const [msg, setMsg] = React.useState(null)
      const [busy, setBusy] = React.useState(false)

      React.useEffect(() => {
        Promise.all([get('/sessions'), get('/scopes')]).then(([s, sc]) => {
          const sessions = s && s.ok && Array.isArray(s.items) ? s.items : []
          const scopes = sc && sc.ok && sc.scopes ? sc.scopes : {}
          if (!s || !s.ok) setState({ loading: false, error: (s && s.error) || '读不到对话清单', sessions, scopes })
          else setState({ loading: false, error: '', sessions, scopes })
        })
      }, [])

      const scopeOf = (sid) => {
        const raw = state.scopes[sid]
        if (!raw || !raw.mode) return { mode: 'all', entryIds: [] }
        return { mode: raw.mode, entryIds: Array.isArray(raw.entryIds) ? raw.entryIds : [] }
      }
      const summaryOf = (sid) => {
        const sc = scopeOf(sid)
        if (sc.mode === 'off') return '这个对话不提醒'
        if (sc.mode === 'selected') return sc.entryIds.length ? `只提醒指定的 ${sc.entryIds.length} 个条目` : '只提醒指定的条目（还没勾）'
        return '默认：全部已启用的条目'
      }
      const startEdit = (s) => {
        const sc = scopeOf(s.sessionId)
        setEditing({ sessionId: s.sessionId, mode: sc.mode, ids: [...sc.entryIds] })
        setMsg(null)
      }
      const save = async () => {
        if (!editing) return
        setBusy(true)
        const r = await post('/scope/save', {
          sessionId: editing.sessionId,
          scope: { mode: editing.mode, entryIds: editing.mode === 'selected' ? editing.ids : [] },
        })
        setBusy(false)
        if (r && r.ok) {
          setState((st) => ({ ...st, scopes: r.scopes || {} }))
          setEditing(null)
          setMsg({ kind: 'ok', text: '已保存：这个对话按新范围提醒；它的冷却和轮次独立计算，不跟别的对话抢。' })
        } else {
          setMsg({ kind: 'err', text: (r && r.error) || '保存失败' })
        }
      }
      const reset = async (sessionId) => {
        setBusy(true)
        const r = await post('/scope/reset', { sessionId })
        setBusy(false)
        if (r && r.ok) {
          setState((st) => ({ ...st, scopes: r.scopes || {} }))
          if (editing && editing.sessionId === sessionId) setEditing(null)
          setMsg({ kind: 'ok', text: '已恢复默认：全部已启用的条目，并且这个对话重新计时。' })
        } else {
          setMsg({ kind: 'err', text: (r && r.error) || '重置失败' })
        }
      }
      const toggleId = (id) => {
        setEditing((e) => {
          if (!e) return e
          const ids = e.ids.includes(id) ? e.ids.filter((x) => x !== id) : [...e.ids, id]
          return { ...e, ids }
        })
      }

      const allEntries = Array.isArray(entries) ? entries : []
      // 草稿箱里写好的句子也算：还没「加入顺风车」的插件，在这里也能看出它是干嘛的、直接勾
      const draftLines = {}
      if (draftRecord && Array.isArray(draftRecord.drafts)) {
        for (const d of draftRecord.drafts) {
          const id = String(d.id || '')
          const line = String(d.line || '').trim()
          if (id && line) draftLines[id] = line
        }
      }
      const pickItems = allEntries
        .map((en) => {
          const own = String(en.line || '').trim()
          const fromDraft = own ? '' : (draftLines[en.id] || '')
          return { en, sentence: own || fromDraft, fromDraft: !!fromDraft }
        })
        // 有一句话的（含草稿里写好的）排前面，光秃秃没句子的沉底
        .sort((a, b) => Number(!!b.sentence) - Number(!!a.sentence))
      const modeOption = (key, label) =>
        h('label', { key, style: { ...S.switchWrap, marginRight: 12 } },
          h('input', {
            type: 'radio',
            name: 'scope-' + (editing ? editing.sessionId : ''),
            value: key,
            checked: editing && editing.mode === key,
            onChange: () => setEditing((e) => (e ? { ...e, mode: key } : e)),
          }),
          h('span', null, label),
        )

      return h('div', { style: S.card },
        h('div', { style: S.cardH }, '按对话指定（不串台）'),
        h('div', { style: { ...S.dim, marginBottom: 6 } },
          '每个对话的冷却、轮次各算各的，互不影响；这里还能指定某个对话只提醒哪些本事。没单独设置的对话 = 全部已启用的条目。'),
        msg ? h('div', { style: msg.kind === 'err' ? S.inlineMsgErr : S.inlineMsgOk }, msg.text) : null,
        state.loading
          ? h('div', { style: { ...S.dim, padding: '8px 2px' } }, '正在读取对话清单…')
          : state.error
            ? h('div', { style: { ...S.dim, padding: '8px 2px', color: '#c0392b' } }, state.error)
            : state.sessions.length === 0
              ? h('div', { style: { ...S.dim, padding: '8px 2px' } }, '还没有对话。先去随便开一条对话、发句话，再回来指定。')
              : h('div', {
                  style: {
                    maxHeight: 260,
                    overflowY: 'auto',
                    border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
                    borderRadius: 8,
                  },
                },
                  state.sessions.map((s) => {
                    const active = editing && editing.sessionId === s.sessionId
                    return h('div', {
                      key: s.sessionId,
                      style: {
                        padding: '7px 9px',
                        borderBottom: '1px solid var(--dsw-alias-border-l1, rgba(0,0,0,.07))',
                      },
                    },
                      h('div', { style: S.eTop },
                        h('span', {
                          style: { ...S.eName, maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                        }, s.title ? s.title : (s.blank ? '（新对话 · 还没聊过）' : '（还没起名）')),
                        h('span', { style: S.hint }, formatStamp(s.updatedAt)),
                        h('span', { style: { flex: '1 1 8px' } }),
                        h('span', { style: S.hint }, summaryOf(s.sessionId)),
                        h('button', {
                          type: 'button',
                          style: S.btn,
                          disabled: busy,
                          onClick: () => (active ? setEditing(null) : startEdit(s)),
                        }, active ? '收起' : '设置'),
                      ),
                      active
                        ? h('div', { style: { marginTop: 6 } },
                            h('div', { style: { ...S.row, marginBottom: 4 } },
                              modeOption('all', '默认（全部已启用的条目）'),
                              modeOption('selected', '只提醒我勾选的条目'),
                              modeOption('off', '这个对话不提醒'),
                            ),
                            editing.mode === 'selected'
                              ? h('div', {
                                  style: {
                                    marginTop: 4,
                                    padding: '6px 8px',
                                    border: '1px solid var(--dsw-alias-border-l2, rgba(0,0,0,.12))',
                                    borderRadius: 8,
                                    maxHeight: 180,
                                    overflowY: 'auto',
                                  },
                                },
                                  pickItems.length === 0
                                    ? h('div', { style: S.hint }, '还没有任何条目')
                                    : pickItems.map(({ en, sentence, fromDraft }) => h('label', {
                                        key: en.id,
                                        style: {
                                          display: 'flex',
                                          alignItems: 'center',
                                          gap: 6,
                                          padding: '2px 0',
                                          opacity: en.missing ? 0.55 : 1,
                                          cursor: 'pointer',
                                        },
                                      },
                                        h('input', {
                                          type: 'checkbox',
                                          name: 'scope-entry-' + en.id,
                                          style: { ...S.check, flex: '0 0 auto' },
                                          checked: editing.ids.includes(en.id),
                                          onChange: () => toggleId(en.id),
                                        }),
                                        h('span', {
                                          style: {
                                            flex: '0 1 auto',
                                            maxWidth: '42%',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                            whiteSpace: 'nowrap',
                                          },
                                          title: en.name + (en.missing ? '（未安装）' : ''),
                                        }, en.name + (en.missing ? '（未安装）' : '')),
                                        h('span', {
                                          style: { ...S.hint, flex: '1 1 0', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
                                          title: sentence
                                            ? (fromDraft ? '草稿：' + sentence + '（还没加入顺风车）' : sentence)
                                            : '（还没写一句话，草稿箱里也没有）',
                                        },
                                          sentence
                                            ? (fromDraft ? '草稿：' + sentence + '（还没加入顺风车）' : sentence)
                                            : '（还没写一句话，草稿箱里也没有）'),
                                      )),
                                )
                              : null,
                            editing.mode === 'selected'
                              ? h('div', { style: { ...S.hint, marginTop: 4 } },
                                  '带「草稿：」的句子来自草稿箱；加入顺风车后才会真的提醒。')
                              : null,
                            h('div', { style: { ...S.row, marginTop: 8, marginBottom: 0 } },
                              h('button', { type: 'button', style: S.btnOn, disabled: busy, onClick: save }, busy ? '保存中…' : '保存这个对话的设置'),
                              h('button', { type: 'button', style: S.btn, disabled: busy, onClick: () => reset(s.sessionId) }, '恢复默认并重新计时'),
                              h('button', { type: 'button', style: S.btn, disabled: busy, onClick: () => setEditing(null) }, '取消'),
                            ),
                          )
                        : null,
                    )
                  }),
                ),
      )
    }

    // ---------- 一键概括 / 草稿箱 / 从对话导入 ----------

    function SummarizeDialog(props) {
      const { entries, initialRecord, startMode, sourceTab, onClose, onApplied, onDraftChange } = props
      const startDraft = startMode === 'draft' && initialRecord && Array.isArray(initialRecord.drafts) && initialRecord.drafts.length > 0
      const manualStart = startMode === 'manual'
      const emptyDraftStart = startMode === 'draft' && !startDraft
      // 弹窗里只出现「打开它那个标签页」的条目：插件 tab 只列插件、本地 tab 只列本地，互不混
      const tabFilter = (e) => !sourceTab || e.source === sourceTab
      // 手填目标：装着、但还没写「一句话」的条目（startMode='manual' 时默认全选）
      const initialManualIds = (entries || [])
        .filter((e) => (e.source === 'plugin' || e.source === 'local') && !e.missing && tabFilter(e))
        .map((e) => e.id)
      const [step, setStep] = React.useState(
        manualStart ? 'manual'
        : emptyDraftStart ? 'emptyDraft'
        : startDraft ? 'result'
        : 'pick',
      ) // pick | manual | emptyDraft | confirm | running | result | fallback
      const [sessionsState, setSessionsState] = React.useState({ loading: true, error: '', items: [] })
      const [query, setQuery] = React.useState('')
      const [rewriteAll, setRewriteAll] = React.useState(false)
      const [pick, setPick] = React.useState(null) // { kind:'existing', session } | { kind:'new' }
      const [job, setJob] = React.useState(startDraft
        ? {
            jobId: initialRecord.id,
            sessionId: initialRecord.sessionId,
            title: initialRecord.sessionTitle,
            count: initialRecord.drafts.length,
            rewriteAll: initialRecord.rewriteAll === true,
          }
        : null)
      const [status, setStatus] = React.useState(startDraft ? { status: 'done' } : null)
      const [drafts, setDrafts] = React.useState(startDraft
        ? initialRecord.drafts.map((d) => ({ id: d.id, name: d.name, oldLine: d.oldLine || '', line: d.line || '', note: d.note || '' }))
        : [])
      const [fallback, setFallback] = React.useState(null) // { error, instruction }
      const [busy, setBusy] = React.useState(false)
      const [note, setNote] = React.useState(null) // { kind:'ok'|'err', text }
      const [importMode, setImportMode] = React.useState(false)
      const [armedDiscard, setArmedDiscard] = React.useState(false)
      // 草稿里勾选了哪些（勾上的点「加入顺风车」才写）
      const [picked, setPicked] = React.useState([])
      // 「我自己填」手填模式：勾了哪些插件、各自写了什么
      const [manualPicked, setManualPicked] = React.useState(manualStart ? initialManualIds : [])
      const [manualLines, setManualLines] = React.useState({})
      // 配置页：每个空条目的写作方式（'ai' 让 AI 概括 / 'manual' 自己填），默认 AI 概括
      const [entryModes, setEntryModes] = React.useState({})
      // 本地 tab：快速批量加新本事（只起名字，句子留给 AI 概括 / 手填）
      const [newLocalName, setNewLocalName] = React.useState('')
      const addLocalQuick = async () => {
        const name = newLocalName.trim()
        if (!name || busy) return
        setBusy(true)
        const r = await post('/entry/create', { name, line: '' })
        setBusy(false)
        if (r && r.ok) {
          onApplied(r.entries, `已把「${name}」加进清单（一句话先空着，在下面接着配）`)
          setNewLocalName('')
        } else {
          setNote({ kind: 'err', text: (r && r.error) || '加失败' })
        }
      }
      // 自定义概括要求（留空用默认的一句话风格）
      const [styleInput, setStyleInput] = React.useState('')
      // 本地能力的补充信息（AI 概括用）：{ [id]: { command, path, unknown } }
      const [localExtras, setLocalExtras] = React.useState({})
      // 手填页是否还挂着 AI 任务：只有从配置页（混合模式）进来才是 true；工具栏/空箱直达的一律纯手填
      const [pendingAiAfterManual, setPendingAiAfterManual] = React.useState(false)
      // 配置页的旧对话列表：默认收起，点「选一条旧对话来概括」才展开（不用上滑找）
      const [pickListOpen, setPickListOpen] = React.useState(false)
      // 示例概括要求：只做示例不做强迫，点一下填进输入框随便改
      const STYLE_EXAMPLES = [
        '不超过 40 字，更简略更简单，但要概括准。',
        '尽量减少字数，但把插件能做什么、模型要怎么用它写出来。',
        '最大化保留插件信息，但不能全量照抄，让模型看一眼就知道能不能用、怎么用。',
      ]

      React.useEffect(() => {
        get('/sessions').then((r) => {
          if (r && r.ok) setSessionsState({ loading: false, error: '', items: Array.isArray(r.items) ? r.items : [] })
          else setSessionsState({ loading: false, error: (r && r.error) || '读不到对话清单', items: [] })
        })
      }, [])

      // 等回复时轮询任务状态；一次轮询完如果还在跑，约 1 秒后再问下一次；
      // step 离开 running（拿到结果 / 放弃 / 关闭）时 cleanup 会停掉定时器。
      React.useEffect(() => {
        if (step !== 'running' || !job) return undefined
        let stopped = false
        let timer = null
        const tick = async () => {
          if (stopped) return
          const r = await get('/summarize/status?id=' + encodeURIComponent(job.jobId))
          if (stopped) return
          const keepPolling = applyStatus(r)
          if (!stopped && keepPolling) timer = setTimeout(tick, 1000)
        }
        timer = setTimeout(tick, 1000)
        return () => {
          stopped = true
          if (timer) clearTimeout(timer)
        }
      }, [step, job && job.jobId])

      function toClientDrafts(list) {
        return (Array.isArray(list) ? list : []).map((d) => ({
          id: d.id,
          name: d.name,
          oldLine: d.oldLine || '',
          line: d.line || '',
          note: d.note || '',
        }))
      }

      // 返回 true = 还在等，要继续轮询；false = 已到终态/出错，不用再问
      function applyStatus(r) {
        if (!r || !r.ok) {
          setStatus({ status: 'failed', error: (r && r.error) || '查不到任务状态' })
          setStep('result')
          return false
        }
        if (r.status === 'done') {
          setStatus(r)
          setDrafts(toClientDrafts(r.drafts))
          setPicked([])
          if (r.draft) onDraftChange(r.draft)
          setStep('result')
          return false
        }
        if (r.status === 'failed') {
          setStatus(r)
          setStep('result')
          return false
        }
        setStatus(r)
        return true
      }

      const pluginEntries = (entries || []).filter((e) => e.source === 'plugin' && !e.missing)
      const targetCount = pluginEntries.filter((e) => rewriteAll || !String(e.line || '').trim()).length
      const existingDrafts = initialRecord && Array.isArray(initialRecord.drafts) ? initialRecord.drafts.length : 0

      // 手填模式目标：装着、但还没写「一句话」的插件（正是扫描后「隐形」的那批）
      // 可填写的空条目：插件 + 本地（排除未安装）——AI 概括和手填都从这里出
      const fillTargets = (entries || []).filter((e) => (e.source === 'plugin' || e.source === 'local') && !e.missing && tabFilter(e))
      const manualTargets = fillTargets
      const modeOf = (e) => (entryModes[e.id] || 'ai')
      const aiCount = fillTargets.filter((e) => modeOf(e) === 'ai').length
      const manualCount = fillTargets.length - aiCount
      const manualIds = fillTargets.filter((e) => modeOf(e) === 'manual').map((e) => e.id)
      const setAllModes = (m) => {
        const next = {}
        for (const e of fillTargets) next[e.id] = m
        setEntryModes(next)
      }

      const openManual = (ids, hasPendingAi) => {
        setManualPicked(Array.isArray(ids) ? ids : manualTargets.map((e) => e.id))
        setManualLines({})
        setNote(null)
        setArmedDiscard(false)
        setPicked([])
        setPendingAiAfterManual(hasPendingAi === true)
        setStep('manual')
      }

      const saveManual = async () => {
        if (busy) return
        const items = manualTargets
          .filter((e) => manualPicked.includes(e.id) && String(manualLines[e.id] || '').trim())
          .map((e) => ({ id: e.id, line: String(manualLines[e.id] || '').trim() }))
        if (items.length === 0) {
          setNote({ kind: 'err', text: '先勾选插件，并给它们各写一句话' })
          return
        }
        setBusy(true)
        const r = await post('/drafts/manual', { items })
        setBusy(false)
        if (r && r.ok) {
          onDraftChange(r.draft)
          // 还有 AI 概括条目等着：手填草稿先落箱，随后启动 AI，完成后宿主把两份合并成同一份草稿
          if (pendingAiAfterManual) {
            setNote({ kind: 'ok', text: '手填部分已存进草稿箱；正在把 AI 概括任务发出去…' })
            confirmSend()
            return
          }
          setDrafts(toClientDrafts(r.draft.drafts))
          setPicked([])
          setStatus({ status: 'done' })
          setNote({ kind: 'ok', text: '已存进草稿箱（没花 token）。勾选要用的，点「加入顺风车」。' })
          setStep('result')
        } else {
          setNote({ kind: 'err', text: (r && r.error) || '存草稿失败' })
        }
      }

      const q = query.trim().toLowerCase()
      const shown = sessionsState.items.filter((s) => {
        if (!q) return true
        const t = String(s.title || '').toLowerCase()
        const id = String(s.sessionId || '').toLowerCase()
        return t.includes(q) || id.includes(q)
      })

      const checkNow = async () => {
        if (!job || busy) return
        setBusy(true)
        const r = await get('/summarize/status?id=' + encodeURIComponent(job.jobId))
        setBusy(false)
        applyStatus(r)
      }

      const confirmSend = async () => {
        if (busy || !pick || aiCount === 0) return
        const aiIds = fillTargets.filter((e) => modeOf(e) === 'ai').map((e) => e.id)
        const extras = {}
        for (const e of fillTargets) {
          if (modeOf(e) !== 'ai' || e.source !== 'local') continue
          const x = localExtras[e.id] || {}
          extras[e.id] = { command: x.command || '', path: x.unknown ? '' : (x.path || ''), unknown: !!x.unknown }
        }
        setBusy(true)
        setNote(null)
        const r = await post('/summarize/start', {
          sessionId: pick.kind === 'existing' ? pick.session.sessionId : null,
          newSession: pick.kind === 'new',
          ids: aiIds,
          style: styleInput,
          localExtras: extras,
          rewriteAll: true, // 逐条选出来的条目（含已有句子的）＝ 明确要（重）写，采用时允许覆盖
        })
        setBusy(false)
        if (r && r.ok) {
          setJob({ jobId: r.jobId, sessionId: r.sessionId, title: r.title, count: r.count, rewriteAll })
          setStatus({ status: 'running', note: '' })
          setStep('running')
          return
        }
        if (r && r.degraded) {
          setFallback({ error: r.error || '发不出去', instruction: r.instruction || '' })
          setStep('fallback')
          return
        }
        setNote({ kind: 'err', text: (r && r.error) || '发送失败' })
      }

      // 只有空句子才拦着不给加入；超 40 字只是给个提醒（更费 token），不再拦
      const draftProblem = (d) => {
        const text = String(d.line || '').trim()
        if (!text) return d.note || '空着，先写一句'
        return ''
      }
      const draftWarn = (d) => {
        const n = [...String(d.line || '').trim()].length
        return n > LINE_MAX ? `超过 ${LINE_MAX} 字（${n} 字）：字数越多 token 花费越高，仍可加入` : ''
      }

      const togglePick = (id) => {
        setPicked((ps) => (ps.includes(id) ? ps.filter((x) => x !== id) : [...ps, id]))
      }

      const persistDraftEdits = async () => {
        if (!job || drafts.length === 0) return
        const r = await post('/drafts/update', {
          id: job.jobId,
          drafts: drafts.map((d) => ({ id: d.id, line: d.line })),
        })
        if (r && r.ok && r.draft) onDraftChange(r.draft)
      }

      // 把草稿里勾选的几条直接「加入顺风车」：补一句话 + 打开提醒开关，不用一条条点
      const joinPicked = async () => {
        if (busy) return
        const chosen = drafts.filter((d) => picked.includes(d.id))
        if (chosen.length === 0) {
          setNote({ kind: 'err', text: '先勾选要加入的草稿' })
          return
        }
        if (chosen.some((d) => draftProblem(d))) {
          setNote({ kind: 'err', text: '勾选的草稿里有标红的，先改短/补上，或者取消勾选' })
          return
        }
        setBusy(true)
        const r = await post('/summarize/apply', {
          jobId: job ? job.jobId : undefined,
          drafts: chosen.map((d) => ({ id: d.id, line: String(d.line || '').trim() })),
          rewriteAll: job ? job.rewriteAll === true : rewriteAll,
        })
        setBusy(false)
        if (r && r.ok) {
          const appliedIds = new Set((Array.isArray(r.applied) ? r.applied : []).map((x) => x.id))
          onApplied(r.entries, '已加入顺风车 ✓')
          if ('draft' in r) onDraftChange(r.draft || null)
          const remaining = r.draft && Array.isArray(r.draft.drafts) ? r.draft.drafts : null
          const rest = remaining || drafts.filter((d) => !appliedIds.has(d.id))
          if (!rest || rest.length === 0) {
            onClose()
          } else {
            setDrafts(toClientDrafts(rest))
            setPicked([])
            setArmedDiscard(false)
            setNote(null)
          }
        } else {
          setNote({ kind: 'err', text: (r && r.error) || '加入失败' })
        }
      }

      // 放弃整份草稿：要点两下确认，第二下才真清空草稿箱
      const discardDrafts = async () => {
        if (busy) return
        if (!armedDiscard) {
          setArmedDiscard(true)
          return
        }
        setBusy(true)
        const r = await post('/drafts/discard', { id: job ? job.jobId : undefined })
        setBusy(false)
        if (r && r.ok) {
          onDraftChange(null)
          onClose()
        } else {
          setNote({ kind: 'err', text: (r && r.error) || '放弃草稿失败' })
        }
      }

      const abandon = async () => {
        setBusy(true)
        if (job) await post('/summarize/discard', { jobId: job.jobId })
        setBusy(false)
        onClose()
      }

      const importFromSession = async (s) => {
        if (busy) return
        setBusy(true)
        setNote(null)
        const r = await post('/summarize/import', { sessionId: s.sessionId })
        setBusy(false)
        if (r && r.ok && r.draft) {
          const rec = r.draft
          setJob({
            jobId: rec.id,
            sessionId: rec.sessionId,
            title: rec.sessionTitle,
            count: rec.drafts.length,
            rewriteAll: rec.rewriteAll === true,
          })
          setDrafts(toClientDrafts(rec.drafts))
          setPicked([])
          setStatus({ status: 'done' })
          setStep('result')
          setImportMode(false)
          setArmedDiscard(false)
          onDraftChange(rec)
          setNote({ kind: 'ok', text: `已从对话《${rec.sessionTitle || '未命名'}》导入草稿（勾选后点「加入顺风车」）` })
        } else {
          setNote({ kind: 'err', text: (r && r.error) || '导入失败' })
        }
      }

      const copyInstruction = async () => {
        const text = fallback && fallback.instruction ? fallback.instruction : ''
        let done = false
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text)
            done = true
          }
        } catch {
          done = false
        }
        if (done) setNote({ kind: 'ok', text: '指令已复制，去对话里粘贴发出去吧。' })
        else setNote({ kind: 'err', text: '浏览器没让自动复制：点上面的文本框，全选（Ctrl+A）再复制。' })
      }

      const backToPick = () => {
        setStep('pick')
        setPick(null)
        setJob(null)
        setStatus(null)
        setDrafts([])
        setPicked([])
        setFallback(null)
        setNote(null)
        setImportMode(false)
        setArmedDiscard(false)
      }

      const noteBox = note
        ? h('div', { style: note.kind === 'err' ? S.inlineMsgErr : S.inlineMsgOk }, note.text)
        : null

      // 配置页里每条的一行：名字 + 「AI 概括 / 自己填」radio；本地条目选 AI 时展开补充信息
      const modeRow = (e) => {
        const m = modeOf(e)
        const x = localExtras[e.id] || {}
        const isLocal = e.source === 'local'
        // 本地页里存过的补充信息直接带出来（这边改动只影响这次概括，要长期保存去本地页）
        const cmdShown = x.command !== undefined ? x.command : (e.command || '')
        const locShown = x.path !== undefined ? x.path : (e.path || '')
        const hasLine = String(e.line || '').trim() !== ''
        return h('div', { key: e.id, style: { ...S.entry, display: 'block' } },
          h('div', { style: { ...S.eTop } },
            h('span', { style: { ...S.eName, flex: '0 1 auto' } }, e.name),
            isLocal ? h('span', { style: S.hint }, '本地本事') : null,
            hasLine
              ? h('span', {
                  style: { ...S.hint, color: '#c0392b' },
                  title: '这条已经有一句话了：选「AI 概括」或「自己填」并加入，就会覆盖现在这句',
                }, '已有句子 · 选了会覆盖')
              : null,
            h('span', { style: { flex: '1 1 8px' } }),
            h('label', { style: S.switchWrap },
              h('input', {
                type: 'radio',
                name: 'mode-' + e.id,
                checked: m === 'ai',
                disabled: busy,
                onChange: () => setEntryModes((st) => ({ ...st, [e.id]: 'ai' })),
              }),
              h('span', { style: S.dim }, 'AI 概括'),
            ),
            h('label', { style: S.switchWrap },
              h('input', {
                type: 'radio',
                name: 'mode-' + e.id,
                checked: m === 'manual',
                disabled: busy,
                onChange: () => setEntryModes((st) => ({ ...st, [e.id]: 'manual' })),
              }),
              h('span', { style: S.dim }, '自己填'),
            ),
          ),
          isLocal && m === 'ai'
            ? h('div', { style: { padding: '4px 2px 2px', display: 'grid', gap: 4 } },
                h('input', {
                  style: S.input,
                  value: cmdShown,
                  placeholder: '知道命令行就填（比如 rvc.exe --help）；可留空',
                  disabled: busy,
                  onChange: (ev) => setLocalExtras((st) => ({ ...st, [e.id]: { ...x, command: ev.target.value } })),
                }),
                x.unknown
                  ? null
                  : h('input', {
                      style: S.input,
                      value: locShown,
                      placeholder: '知道它装在哪个文件夹就填磁盘路径；可留空',
                      disabled: busy,
                      onChange: (ev) => setLocalExtras((st) => ({ ...st, [e.id]: { ...x, path: ev.target.value } })),
                    }),
                h('label', { style: S.switchWrap },
                  h('input', {
                    type: 'checkbox',
                    style: S.check,
                    checked: !!x.unknown,
                    disabled: busy,
                    onChange: (ev) => setLocalExtras((st) => ({ ...st, [e.id]: { ...x, unknown: !!ev.target.checked } })),
                  }),
                  h('span', { style: S.dim }, '命令行和位置都不知道'),
                ),
                x.unknown
                  ? h('div', { style: S.inlineMsgErr },
                      '勾了这个：agent 会自己在这台电脑上搜索它的踪迹并总结，可能增加 token 花费。确定要这样就继续。')
                  : null,
              )
            : null,
        )
      }

      const isLocalTab = fillTargets.length > 0 && fillTargets.every((e) => e.source === 'local')
      const scopeLabel = isLocalTab ? '本地本事' : '插件'
      const titles = {
        pick: isLocalTab ? 'AI 概括本地本事 · 配置谁来写' : '一键概括 · 配置谁来写',
        confirm: '一键概括 · 确认发送',
        running: '一键概括 · 等回复',
        result: '一键概括 · 草稿',
        fallback: '一键概括 · 没法自动发送',
      }

      let body = null

      if (step === 'pick') {
        const sessionRow = (s) =>
          h('button', {
            key: s.sessionId,
            type: 'button',
            style: S.sessionRow,
            title: s.sessionId,
            onClick: () => {
              if (importMode) {
                importFromSession(s)
              } else {
                setPick({ kind: 'existing', session: s })
                setNote(null)
                setStep('confirm')
              }
            },
          },
            h('span', { style: S.sessionName }, s.title ? s.title : (s.blank ? '（新对话 · 还没聊过）' : '（还没起名）')),
            s.running ? h('span', { style: S.tagRun }, '正在聊') : null,
            h('span', { style: { ...S.dim, flex: '0 0 auto' } }, formatStamp(s.updatedAt)),
          )
        body = h('div', null,
          h('div', { style: { ...S.dim, marginBottom: 8 } },
            importMode
              ? '选一条之前做过「一键概括」的对话——会从它的回复里把 JSON 块重新解析成草稿（不调模型、不花 token）。导入会替换当前草稿箱里的草稿。'
              : isLocalTab
                ? '这些是你的本地本事：AI 会用它的知识（加上你填的命令行 / 磁盘路径）来概括。每条选「让 AI 概括」还是「自己填」，填完点下面的按钮挑对话。'
                : '配置一下：每条选「让 AI 概括」还是「自己填」，随你混搭。选了 AI 的，填完后点下面的「选一条旧对话」或「新建一条」让 AI 干活（会消耗 token）；自己填的全程免费。'),
          importMode
            ? h('div', null,
                h('input', {
                  style: { ...S.input, width: '100%', marginBottom: 8 },
                  placeholder: '搜对话标题…',
                  value: query,
                  onChange: (e) => setQuery(e.target.value),
                }),
                (sessionsState.loading
                  ? h('div', { style: { ...S.dim, padding: '14px 4px' } }, '正在翻你的对话列表…')
                  : sessionsState.error
                    ? h('div', { style: { ...S.dim, padding: '10px 4px', color: '#c0392b' } },
                        sessionsState.error + '（也可以直接点下面的「新建一条对话」）')
                    : shown.length === 0
                      ? h('div', { style: { ...S.dim, padding: '14px 4px' } },
                          sessionsState.items.length === 0 ? '还没有对话，可以直接新建一条。' : '没有搜到匹配的对话。')
                      : h('div', { style: S.sessionList }, shown.map(sessionRow))),
                h('div', { style: { ...S.hint, marginTop: 8 } },
                  '只读对话历史里已经生成好的 JSON 块，不会发新消息、不会花 token。'),
                noteBox,
                h('button', {
                  type: 'button',
                  style: { ...S.btn, width: '100%', marginTop: 8 },
                  disabled: busy,
                  onClick: () => {
                    setNote(null)
                    if (startMode === 'draft') { setImportMode(false); setStep('result') }
                    else { setImportMode(false) }
                  },
                }, startMode === 'draft' ? '← 返回草稿箱' : '← 返回重新生成'),
              )
            : h('div', null,
                sourceTab === 'local'
                  ? h('div', { style: { margin: '0 0 8px', padding: '8px 10px', borderRadius: 8, border: '1px dashed var(--dsw-alias-border-l1, rgba(128,128,128,.4))' } },
                      h('div', { style: { ...S.hint, marginBottom: 6 } },
                        '快速加一条本地本事（只起名字就行，一句话留给下面的 AI 概括 / 自己填）：'),
                      h('div', { style: { display: 'flex', gap: 6 } },
                        h('input', {
                          style: { ...S.input, flex: '1 1 200px' },
                          value: newLocalName,
                          placeholder: '名字随便起，比如「RVC」「周报助手」（回车也能加）',
                          disabled: busy,
                          onChange: (e) => setNewLocalName(e.target.value),
                          onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); addLocalQuick() } },
                        }),
                        h('button', {
                          type: 'button',
                          style: S.btnOn,
                          disabled: busy || !newLocalName.trim(),
                          onClick: addLocalQuick,
                        }, '加进清单'),
                      ),
                    )
                  : null,
                fillTargets.length === 0
                  ? h('div', { style: { ...S.hint, margin: '6px 0' } },
                      '这个标签页下还没有条目：在上面快速加一条；插件来源的要点条目表下方的「重新扫描目录」。')
                  : h('div', { style: { margin: '4px 0 0' } }, fillTargets.map(modeRow)),
                fillTargets.length > 0
                  ? h('div', { style: { display: 'flex', gap: 6, marginTop: 6 } },
                      h('button', { type: 'button', style: S.btn, disabled: busy, onClick: () => setAllModes('ai') }, '全部 AI 概括'),
                      h('button', { type: 'button', style: S.btn, disabled: busy, onClick: () => setAllModes('manual') }, '全部自己填'),
                    )
                  : null,
                aiCount > 0
                  ? h('div', { style: { margin: '10px 0 0', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--dsw-alias-border-l1, rgba(128,128,128,.3))' } },
                      h('div', { style: { ...S.hint, marginBottom: 4 } },
                        '概括要求（可选）：想怎么概括就怎么写，留空用默认的一句话风格。'),
                      h('input', {
                        style: { ...S.input, width: '100%' },
                        value: styleInput,
                        placeholder: '默认：一句话、40 字上下、说清「能干嘛 / 什么时候用得上」',
                        onChange: (e) => setStyleInput(e.target.value),
                      }),
                      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 } },
                        STYLE_EXAMPLES.map((t, i) =>
                          h('button', {
                            key: i,
                            type: 'button',
                            style: { ...S.btn, fontSize: 11.5 },
                            title: '点一下填进上面的输入框，填完还能改',
                            onClick: () => setStyleInput(t),
                          }, '示例：' + t.slice(0, 14) + '…'),
                        )),
                    )
                  : null,
                h('div', { style: { ...S.hint, marginTop: 8 } },
                  aiCount > 0 && manualCount > 0
                    ? `将 AI 概括 ${aiCount} 条 · 自己填 ${manualCount} 条——发送后先让你填句子，AI 的结果和你的句子最后汇进同一份草稿。标了「会覆盖」的，加入时替换原来那句。`
                    : aiCount > 0
                      ? `将 AI 概括 ${aiCount} 条（会消耗 token）。标了「会覆盖」的，加入时替换原来那句。`
                      : manualCount > 0
                        ? `自己填 ${manualCount} 条：不花 token，下面点「下一步」直接开写。标了「会覆盖」的，加入时替换原来那句。`
                        : '这个标签页下还没有条目。'),
                existingDrafts > 0
                  ? h('div', { style: { ...S.hint, marginTop: 4 } },
                      `草稿箱里还有 ${existingDrafts} 条上次没采用的草稿（关窗不会丢）；这次概括完成后会替换它们（你手填的句子会被带进新草稿，不会丢）。`)
                  : null,
                aiCount > 0
                  ? h('button', {
                      type: 'button',
                      style: { ...S.btnOn, width: '100%', marginTop: 10, padding: '7px 12px', fontWeight: 600 },
                      disabled: busy,
                      onClick: () => { setPick({ kind: 'new' }); setNote(null); setStep('confirm') },
                    }, '＋ 新建一条对话来概括')
                  : null,
                aiCount > 0
                  ? h('button', {
                      type: 'button',
                      style: { ...S.btn, width: '100%', marginTop: 8, fontWeight: 600 },
                      disabled: busy,
                      onClick: () => { setPickListOpen((v) => !v); setNote(null) },
                    }, pickListOpen ? '收起对话列表 ▴' : '选一条旧对话来概括 ▾（填完概括要求就点这个）')
                  : null,
                aiCount > 0 && pickListOpen
                  ? h('div', { style: { margin: '8px 0 0' } },
                      h('input', {
                        style: { ...S.input, width: '100%', marginBottom: 8 },
                        placeholder: '搜对话标题…',
                        value: query,
                        onChange: (e) => setQuery(e.target.value),
                      }),
                      (sessionsState.loading
                        ? h('div', { style: { ...S.dim, padding: '14px 4px' } }, '正在翻你的对话列表…')
                        : sessionsState.error
                          ? h('div', { style: { ...S.dim, padding: '10px 4px', color: '#c0392b' } },
                              sessionsState.error + '（也可以直接点上面的「新建一条对话来概括」）')
                          : shown.length === 0
                            ? h('div', { style: { ...S.dim, padding: '14px 4px' } },
                                sessionsState.items.length === 0 ? '还没有对话，可以直接新建一条。' : '没有搜到匹配的对话。')
                            : h('div', { style: S.sessionList }, shown.map(sessionRow))))
                  : null,
                manualCount > 0 && aiCount === 0
                  ? h('button', {
                      type: 'button',
                      style: { ...S.btnOn, width: '100%', marginTop: 10, padding: '7px 12px', fontWeight: 600 },
                      disabled: busy,
                      onClick: () => { openManual(manualIds, false); setNote(null) },
                    }, '下一步：自己填（免费）')
                  : null,
                h('button', {
                  type: 'button',
                  style: { ...S.btn, width: '100%', marginTop: 8 },
                  disabled: busy,
                  onClick: () => { setImportMode(true); setNote(null) },
                }, '从已经聊过的对话导入草稿（不花 token）'),
              ),
          noteBox,
        )
      } else if (step === 'confirm') {
        const isNew = pick && pick.kind === 'new'
        const session = pick && pick.kind === 'existing' ? pick.session : null
        const where = isNew
          ? '新建的对话《顺风车 · 概括插件》'
          : `对话《${session ? (session.title || (session.blank ? '（新对话 · 还没聊过）' : '（还没起名）')) : ''}》`
        body = h('div', null,
          h('div', { style: S.confirmBox },
            `将在${where}里新增一条消息，让 agent 概括 ${aiCount} 个条目（插件读源码、本地能力靠补充信息和它的知识），会消耗 token。`),
          h('div', { style: { ...S.hint, marginTop: 6 } },
            '发出去的是真实用户消息，会留在那条对话里（撤不掉），花费看得见。模型只被要求只读；万一它要你点允许，去那条对话里点一下。'),
          manualCount > 0
            ? h('div', { style: { ...S.hint, marginTop: 4 } },
                `另外还有 ${manualCount} 条你选了「自己填」：点下面按钮先填句子，填完 AI 任务自动开始，两份结果汇进同一份草稿。`)
            : null,
          noteBox,
          h('div', { style: { ...S.row, marginTop: 10, marginBottom: 0 } },
            h('button', { type: 'button', style: S.btn, disabled: busy, onClick: backToPick }, '返回重选'),
            h('span', { style: { flex: '1 1 8px' } }),
            h('button', {
              type: 'button',
              style: S.btnOn,
              disabled: busy || aiCount === 0,
              onClick: manualCount > 0
                ? () => { openManual(manualIds, true); setNote(null) }
                : confirmSend,
            }, busy
              ? '发送中…'
              : manualCount > 0
                ? `下一步：先填 ${manualCount} 句（填完自动开始 AI）`
                : '确认发送（会消耗 token）'),
          ),
        )
      } else if (step === 'running') {
        const waitingNote = status && status.note
          ? h('div', { style: S.warnBox }, status.note)
          : h('div', { style: { ...S.dim, marginTop: 8 } }, '正在等它读完回复…（读得慢说明它在翻源码；这边会自动刷新状态）')
        body = h('div', null,
          h('div', { style: S.confirmBox },
            `已发到对话《${(job && job.title) || ''}》` + (job && job.count ? `，让它读 ${job.count} 个插件的源码……` : '')),
          waitingNote,
          h('div', { style: { ...S.hint, marginTop: 8 } }, '这个窗口先别关；草稿回来会自动落进草稿箱，就算关了也能再打开。'),
          h('div', { style: { ...S.row, marginTop: 10, marginBottom: 0 } },
            h('button', { type: 'button', style: S.btn, disabled: busy, onClick: checkNow }, busy ? '查询中…' : '刷新一下'),
            h('span', { style: { flex: '1 1 8px' } }),
            h('button', { type: 'button', style: S.btn, disabled: busy, onClick: abandon }, '不看了（放弃这次）'),
          ),
        )
      } else if (step === 'emptyDraft') {
        body = h('div', null,
          h('div', { style: { ...S.dim, marginBottom: 8 } }, '草稿箱是空的。两条路把草稿装进来：'),
          h('button', {
            type: 'button',
            style: { ...S.btn, width: '100%', marginTop: 8, textAlign: 'left' },
            onClick: openManual,
          }, '自己填（免费）——给还没写「一句话」的插件 / 本地本事手动补'),
          h('button', {
            type: 'button',
            style: { ...S.btn, width: '100%', marginTop: 8, textAlign: 'left' },
            onClick: backToPick,
          }, '一键概括——让 agent 读源码 / 靠它的知识帮你写（会消耗 token）'),
          noteBox,
          h('div', { style: { ...S.row, marginTop: 10, marginBottom: 0 } },
            h('button', { type: 'button', style: S.btn, onClick: onClose }, '关闭'),
          ),
        )
      } else if (step === 'manual') {
        body = h('div', null,
          h('div', { style: { ...S.dim, marginBottom: 6 } },
            pendingAiAfterManual
              ? `先填你选了「自己填」的 ${manualPicked.length} 条（40 字上下最省）；存完 AI 概括自动开始，两份结果汇进同一份草稿。`
              : '下面列出的就是「还没写一句话」的条目（插件和你的本地本事都有）：勾上想要的，自己写一句话（40 字上下最省），存进草稿箱后勾选加入——全程免费。'),
          manualTargets.length === 0
            ? h('div', { style: S.hint }, '没有需要填写的插件：装着的都写过「一句话」了；新装插件后点「重新扫描目录」，再回来填。')
            : h('div', null, manualTargets.map((e) => {
                const on = manualPicked.includes(e.id)
                const v = String(manualLines[e.id] ?? '')
                const count = [...v].length
                return h('div', { key: e.id, style: S.entry },
                  h('div', { style: S.eTop },
                    h('label', { style: S.switchWrap },
                      h('input', {
                        type: 'checkbox',
                        name: 'manual-pick-' + e.id,
                        style: S.check,
                        checked: on,
                        onChange: () => setManualPicked((ps) => (ps.includes(e.id) ? ps.filter((x) => x !== e.id) : [...ps, e.id])),
                      }),
                      h('span', { style: S.eName }, e.name),
                    ),
                  ),
                  h('div', { style: S.eLine },
                    h('input', {
                      style: { ...S.input, flex: '1 1 220px' },
                      value: v,
                      disabled: !on,
                      placeholder: on ? '自己写一句话：它能干嘛、什么时候用得上' : '先勾上才能写',
                      onChange: (ev) => setManualLines((ls) => ({ ...ls, [e.id]: ev.target.value })),
                    }),
                    on ? h('span', { style: count > 40 ? S.counterBad : (count >= 40 ? S.counterFull : S.counter) }, `${count}/40`) : null,
                  ),
                )
              })),
          noteBox,
          h('div', { style: { ...S.row, marginTop: 10, marginBottom: 0 } },
            h('button', {
              type: 'button',
              style: S.btnOn,
              disabled: busy || manualPicked.length === 0,
              onClick: saveManual,
            }, pendingAiAfterManual ? '存草稿并开始 AI 概括（会消耗 token）' : '存进草稿箱（免费）'),
            h('span', { style: { flex: '1 1 8px' } }),
            h('button', { type: 'button', style: S.btn, disabled: busy, onClick: backToPick }, '返回'),
          ),
        )
      } else if (step === 'result') {
        if (!status || status.status === 'failed') {
          body = h('div', null,
            h('div', { style: S.inlineMsgErr }, (status && status.error) || '没读到结果'),
            status && status.replyExcerpt
              ? h('div', { style: { ...S.hint, whiteSpace: 'pre-wrap', marginTop: 8 } }, '它最后回的（节选）：\n' + status.replyExcerpt)
              : null,
            h('div', { style: { ...S.hint, marginTop: 8 } }, '表里一个字没动。可以回那条对话看看它到底回了什么，再重来一次。'),
            h('div', { style: { ...S.row, marginTop: 10, marginBottom: 0 } },
              h('button', { type: 'button', style: S.btn, onClick: backToPick }, '返回重选'),
              h('span', { style: { flex: '1 1 8px' } }),
              h('button', { type: 'button', style: S.btnOn, onClick: onClose }, '关闭'),
            ),
          )
        } else {
          const pickedValid = picked.length > 0 && picked.every((id) => {
            const d = drafts.find((x) => x.id === id)
            return d && !draftProblem(d)
          })
          const allIds = drafts.map((d) => d.id)
          const allPicked = drafts.length > 0 && picked.length === drafts.length
          body = h('div', null,
            h('div', { style: { ...S.dim, marginBottom: 6 } },
              '模型写好的草稿都在这里。勾选要用的（句子也能直接改），点「加入顺风车」就会连同「一句话」一起加进列表；没勾的草稿留在草稿箱，关窗不丢。'),
            drafts.length > 0
              ? h('div', {
                  style: {
                    margin: '0 0 8px',
                    padding: '6px 10px',
                    borderRadius: 8,
                    fontSize: 12,
                    lineHeight: 1.7,
                    border: '1px solid #e08a00',
                    color: '#8a5300',
                    background: 'rgba(255,248,225,.96)',
                  },
                }, '⚠ 草稿箱一次只留一份：新的「一键概括」「从对话导入」或「手动填写」会替换当前这份草稿（已加入顺风车的不受影响）；想留的先点「加入顺风车」或把句子记下来。')
              : null,
            drafts.length === 0
              ? h('div', { style: S.hint }, '草稿都处理完了。')
              : h('div', null, drafts.map((d) => {
                  const problem = draftProblem(d)
                  const warn = draftWarn(d)
                  const count = [...String(d.line || '')].length
                  const on = picked.includes(d.id)
                  return h('div', { key: d.id, style: S.entry },
                    h('div', { style: S.eTop },
                      h('label', { style: S.switchWrap },
                        h('input', {
                          type: 'checkbox',
                          name: 'draft-pick-' + d.id,
                          style: S.check,
                          checked: on,
                          onChange: () => togglePick(d.id),
                        }),
                        h('span', { style: S.eName }, d.name),
                      ),
                      d.oldLine ? h('span', { style: S.hint }, '原来：' + d.oldLine) : null,
                    ),
                    h('div', { style: S.eLine },
                      h('input', {
                        style: { ...S.input, flex: '1 1 220px' },
                        value: d.line,
                        placeholder: '写一句话（可改；超 40 字只是提醒更费 token，仍能保存）',
                        onChange: (e) => {
                          const v = e.target.value
                          setDrafts((ds) => ds.map((x) => (x.id === d.id ? { ...x, line: v } : x)))
                        },
                        onBlur: persistDraftEdits,
                      }),
                      h('span', { style: count > LINE_MAX ? S.counterBad : (count >= LINE_MAX ? S.counterFull : S.counter) },
                        `${count}/${LINE_MAX}`),
                    ),
                    problem
                      ? h('div', { style: { ...S.hint, color: '#c0392b', marginTop: 4 } }, problem)
                      : null,
                    !problem && warn
                      ? h('div', { style: { ...S.hint, color: '#b3651a', marginTop: 4 } }, warn)
                      : null,
                  )
                })),
            noteBox,
            h('div', { style: { ...S.row, marginTop: 10, marginBottom: 0 } },
              h('button', {
                type: 'button',
                style: S.btnOn,
                disabled: busy || !pickedValid,
                title: pickedValid ? '把勾选的草稿（连同「一句话」）加进顺风车' : '先勾选句子没问题的草稿',
                onClick: joinPicked,
              }, '加入顺风车'),
              h('button', {
                type: 'button',
                style: S.btn,
                disabled: busy || drafts.length === 0,
                onClick: () => setPicked(allPicked ? [] : allIds),
              }, allPicked ? '取消全选' : '全选'),
              h('button', {
                type: 'button',
                style: S.btn,
                disabled: busy,
                onClick: () => { setImportMode(true); setStep('pick'); setNote(null); setArmedDiscard(false) },
              }, '从对话导入'),
              h('button', {
                type: 'button',
                style: S.btn,
                disabled: busy,
                onClick: openManual,
                title: '列出装着但还没写「一句话」的插件，勾上、自己写，免费存进草稿箱',
              }, '自己填（免费）'),
              h('span', { style: { flex: '1 1 8px' } }),
              h('button', {
                type: 'button',
                style: armedDiscard ? S.btnDangerOn : S.btn,
                disabled: busy,
                onClick: discardDrafts,
              }, armedDiscard ? '再点一次确认放弃草稿（会消失）' : '放弃草稿'),
            ),
          )
        }
      } else {
        body = h('div', null,
          h('div', { style: S.inlineMsgErr }, (fallback && fallback.error) || '发不出去'),
          h('div', { style: { ...S.hint, marginTop: 8, marginBottom: 6 } },
            '下面这段指令可以自己复制，去任意一条对话里粘贴发送。它在那边读完会回一个 json 块——回来这里手动处理也行。'),
          h('textarea', {
            readOnly: true,
            value: (fallback && fallback.instruction) || '',
            style: { ...S.codeArea, height: 190 },
            onFocus: (e) => { try { e.target.select() } catch { /* 忽略 */ } },
          }),
          noteBox,
          h('div', { style: { ...S.row, marginTop: 10, marginBottom: 0 } },
            h('button', { type: 'button', style: S.btn, onClick: copyInstruction }, '复制指令'),
            h('span', { style: { flex: '1 1 8px' } }),
            h('button', { type: 'button', style: S.btnOn, onClick: onClose }, '关闭'),
          ),
        )
      }

      return h('div', {
        style: S.overlay,
        onClick: (e) => { if (e.target === e.currentTarget && step !== 'running') onClose() },
      },
        h('div', { style: { ...S.modal, maxWidth: step === 'result' ? 540 : 480 }, role: 'dialog', 'aria-modal': 'true' },
          h('div', { style: S.modalHead },
            h('div', { style: { flex: '1 1 auto', fontWeight: 700, fontSize: 13.5 } },
              importMode && step === 'pick' ? '从对话导入草稿 · 选一条对话' : (titles[step] || '一键概括')),
            step === 'running'
              ? null
              : h('button', { type: 'button', style: S.btn, onClick: onClose, disabled: busy }, step === 'result' ? '关闭' : '取消'),
          ),
          h('div', { style: S.modalBody }, body),
        ),
      )
    }

    function formatTime(ts) {
      if (ts === null || ts === undefined || !Number.isFinite(Number(ts))) return '从没提过'
      const d = new Date(Number(ts))
      const p = (n) => String(n).padStart(2, '0')
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
    }

    // ---------- 单个条目一行 ----------

    function EntryRow(props) {
      const { entry, onPatch, onDelete, onTry, onDuplicate, onCopyDocs } = props
      const off = entry.missing === true
      // AI记入口条目：提醒开关锁死在开（关了 AI 就忘了自己有 AI记），也不能删
      const isAiHub = entry.source === 'ai' && entry.id === 'ai-note-hub'
      const [line, setLine] = React.useState(entry.line)
      const [name, setName] = React.useState(entry.name)
      const [armed, setArmed] = React.useState(false)
      // 触发方式：time（按时间）/ msg（按消息间隔 + 时间兜底）
      const [trigger, setTrigger] = React.useState(entry.trigger === 'msg' ? 'msg' : 'time')
      const [msgCount, setMsgCount] = React.useState(String(entry.intervalMsgs || 5))
      // 时间量统一「分钟」，输入时用合适的单位显示
      const [timeVal, setTimeVal] = React.useState('')
      const [timeUnit, setTimeUnit] = React.useState('h')
      const [fbVal, setFbVal] = React.useState('')
      const [fbUnit, setFbUnit] = React.useState('h')
      // 本地条目：AI 概括补充信息（命令行 / 磁盘路径），持久存在条目上
      const isLocalEntry = entry.source === 'local'
      const [showExtra, setShowExtra] = React.useState(false)
      const [cmd, setCmd] = React.useState(entry.command || '')
      const [loc, setLoc] = React.useState(entry.path || '')
      // 条目级尾缀的下拉取值：global（跟随全局）/ none（不带）/ 预设文本 / custom（保存过预设外的文本）
      const entrySuffixKey = entry.suffix === undefined ? 'global'
        : entry.suffix === '' ? 'none'
        : (SUFFIX_PRESETS.includes(entry.suffix) ? entry.suffix : 'custom')

      // 服务端那边变了（保存成功 / 重扫 / 别的操作）→ 草稿跟着同步
      React.useEffect(() => { setLine(entry.line) }, [entry.line])
      React.useEffect(() => { setName(entry.name) }, [entry.name])
      React.useEffect(() => { setTimeVal(valIn(entry.cooldownMin, timeUnit)) }, [entry.cooldownMin])
      React.useEffect(() => { setFbVal(valIn(entry.fallbackMin, fbUnit)) }, [entry.fallbackMin])
      React.useEffect(() => { setMsgCount(String(entry.intervalMsgs || 5)) }, [entry.intervalMsgs])
      React.useEffect(() => { setTrigger(entry.trigger === 'msg' ? 'msg' : 'time') }, [entry.trigger])
      React.useEffect(() => { setCmd(entry.command || '') }, [entry.command])
      React.useEffect(() => { setLoc(entry.path || '') }, [entry.path])

      const count = [...line].length

      const commitLine = async () => {
        const v = line.trim()
        if (v === entry.line) {
          if (v !== line) setLine(v)
          return
        }
        const r = await onPatch(entry, { line: v })
        if (r && r.ok && r.entry) setLine(r.entry.line)
      }

      const commitCmd = async () => {
        const v = cmd.replace(/\s+/g, ' ').trim()
        if (v === (entry.command || '')) { if (v !== cmd) setCmd(v); return }
        const r = await onPatch(entry, { command: v })
        if (r && r.ok && r.entry) setCmd(r.entry.command || '')
      }
      const commitLoc = async () => {
        const v = loc.trim()
        if (v === (entry.path || '')) { if (v !== loc) setLoc(v); return }
        const r = await onPatch(entry, { path: v })
        if (r && r.ok && r.entry) setLoc(r.entry.path || '')
      }

      const commitName = async () => {
        const v = name.trim()
        if (!v) {
          setName(entry.name)
          return
        }
        if (v === entry.name) {
          if (v !== name) setName(v)
          return
        }
        const r = await onPatch(entry, { name: v })
        if (r && r.ok && r.entry) setName(r.entry.name)
      }

      // 分钟 ↔ 显示值（按单位换算；小时保留 1 位小数）
      function valIn(min, unit) {
        const m = Math.max(0, Math.trunc(Number(min) || 0))
        return unit === 'd' ? Math.round((m / 1440) * 10) / 10 : unit === 'h' ? Math.round((m / 60) * 10) / 10 : m
      }
      function minFrom(v, unit) {
        const n = Number(v)
        if (!v || !Number.isFinite(n)) return null
        const m = unit === 'd' ? n * 1440 : unit === 'h' ? n * 60 : n
        return Math.round(m)
      }
      const commitTime = async () => {
        const m = minFrom(timeVal, timeUnit)
        if (m == null || m === entry.cooldownMin) { setTimeVal(valIn(entry.cooldownMin, timeUnit)); return }
        if (m < 1 || m > 43200) { setTimeVal(valIn(entry.cooldownMin, timeUnit)); return }
        const r = await onPatch(entry, { cooldownMin: m })
        if (r && r.ok && r.entry) setTimeVal(valIn(r.entry.cooldownMin, timeUnit))
      }
      const commitMsg = async () => {
        const n = Number(msgCount)
        if (!Number.isInteger(n) || n < 1 || n > 999 || n === entry.intervalMsgs) { setMsgCount(String(entry.intervalMsgs || 5)); return }
        const r = await onPatch(entry, { intervalMsgs: n })
        if (r && r.ok && r.entry) setMsgCount(String(r.entry.intervalMsgs))
      }
      const commitFb = async () => {
        const m = minFrom(fbVal, fbUnit)
        if (m == null || m === entry.fallbackMin) { setFbVal(valIn(entry.fallbackMin, fbUnit)); return }
        if (m < 0 || m > 43200) { setFbVal(valIn(entry.fallbackMin, fbUnit)); return }
        const r = await onPatch(entry, { fallbackMin: m })
        if (r && r.ok && r.entry) setFbVal(valIn(r.entry.fallbackMin, fbUnit))
      }
      const switchTrigger = async (t) => {
        if (t === trigger) return
        setTrigger(t)
        await onPatch(entry, { trigger: t })
      }

      const nameControl =
        entry.source === 'local'
          ? h('input', {
              style: { ...S.input, width: 170, fontWeight: 600 },
              value: name,
              maxLength: 60,
              placeholder: '本事名字',
              title: '本地条目：名字也能改',
              disabled: off,
              onChange: (e) => setName(e.target.value),
              onBlur: commitName,
              onKeyDown: (e) => { if (e.key === 'Enter') e.target.blur() },
            })
          : h('span', { style: S.eName, title: entry.source === 'ai' ? 'AI记条目统一叫「AI记」，内容、间隔都能改' : '名字自动读插件自己，不能改' }, entry.name)

      return h('div', { style: off ? S.entryOff : S.entry },
        // 第一行：开关 · 名字 · 未安装 · 删除
        h('div', { style: S.eTop },
          h('label', {
            style: S.switchWrap,
            title: off
              ? '插件没装，提醒开关自动关着；重装回来会恢复原来的开关状态'
              : '提醒开关：勾上 = 这条参与顺风车提醒（开）；取消 = 这条不提醒（关）。它不代表草稿有没有采用。',
          },
            h('input', {
              type: 'checkbox',
              style: S.check,
              checked: isAiHub ? true : (off ? false : entry.enabled),
              disabled: off || isAiHub,
              onChange: (e) => onPatch(entry, { enabled: !!e.target.checked }),
            }),
            h('span', { style: { ...S.hint, flex: '0 0 auto' } }, isAiHub ? '提醒开关（锁定）' : '提醒开关'),
            nameControl,
          ),
          off ? h('span', { style: S.badgeMissing }, '未安装') : null,
          entry.source === 'ai' && entry.id === 'ai-note-hub'
            ? h('span', { style: S.badgeMissing, title: 'AI记的入口条目：让模型记得自己有 AI记，不能关也不能删' }, '入口')
            : null,
          entry.source === 'ai' && entry.id !== 'ai-note-hub'
            ? (entry.once
                ? (!entry.enabled
                    ? h('span', { style: S.badgeMissing, title: '一次性提醒已送达后自动关闭；打开开关可再提醒一次，也可以改成长期' }, '一次性 · 已送达')
                    : h('span', { style: S.badgeOnce, title: '一次性：只提醒一次，送达后自动关闭（不删除），随时可改成长期' }, '一次性'))
                : h('span', { style: S.badgeLong, title: '长期：会一直按节奏参与提醒，直到你删掉或暂停它' }, '长期'))
            : null,
          !off && entry.once && entry.source !== 'ai' && !entry.enabled
            ? h('span', { style: S.badgeMissing, title: '一次性提醒已送达后自动关闭；打开开关可再提醒一次' }, '一次性 · 已送达')
            : null,
          off ? h('span', { style: S.hint }, '重装回来会自动恢复，开关和内容都还在') : null,
          h('span', { style: { flex: '1 1 8px' } }),
          h('button', {
            type: 'button',
            style: armed ? S.btnDangerOn : S.btn,
            disabled: isAiHub,
            title: isAiHub
              ? '「AI记」入口不能删（关了 AI 就忘了自己有 AI记）；要停就关掉整个 AI记'
              : entry.source === 'plugin'
                ? '删掉这一条（插件还装着的话，下次重扫还会回来）'
                : '删掉这一条本地本事',
            onClick: () => {
              if (!armed) {
                setArmed(true)
              } else {
                setArmed(false)
                onDelete(entry)
              }
            },
          }, armed ? '再点一次确认删除' : '删除'),
        ),

        // 第二行：一句话 + 计数（只算 line 本身；40 字只是软提醒，超了能存）
        h('div', { style: S.eLine },
          h('input', {
            style: { ...S.input, flex: '1 1 220px' },
            value: line,
            disabled: off,
            placeholder: '一句话：它能干嘛、什么时候用得上（超 40 字会变红提醒，仍可保存）',
            onChange: (e) => setLine(e.target.value),
            onBlur: commitLine,
            onKeyDown: (e) => { if (e.key === 'Enter') e.target.blur() },
          }),
          h('span', { style: count > LINE_MAX ? S.counterBad : (count >= LINE_MAX ? S.counterFull : S.counter) },
            `${count}/${LINE_MAX}`),
        ),
        count > LINE_MAX
          ? h('div', { style: { ...S.hint, color: '#c0392b', marginTop: 4 } },
              `超过 ${LINE_MAX} 字（${count} 字）：字数越多 token 花费越高；仍可保存，短一点更省。`)
          : null,

        // 第三行：冷却 · 上次提醒 · 试一次
        h('div', { style: S.eMeta },
          h('label', { style: S.switchWrap, title: '按时间：隔多久提醒一次（兜底简单可靠）' },
            h('input', {
              type: 'radio',
              name: 'trig-' + entry.id,
              checked: trigger === 'time',
              disabled: off,
              onChange: () => switchTrigger('time'),
            }),
            h('span', { style: S.dim }, '按时间'),
          ),
          h('label', { style: S.switchWrap, title: '按消息间隔：对话里每过 N 条真人消息提醒一次；「按时间」自动降级为兜底。怎么算看下面的小字' },
            h('input', {
              type: 'radio',
              name: 'trig-' + entry.id,
              checked: trigger === 'msg',
              disabled: off,
              onChange: () => switchTrigger('msg'),
            }),
            h('span', { style: S.dim }, '按消息间隔'),
          ),
          entry.source === 'ai' && entry.id !== 'ai-note-hub'
            ? h('span', { style: { display: 'contents' } },
                h('span', { style: S.dim }, '身份'),
                h('label', { style: S.switchWrap, title: '长期：一直按节奏提醒，直到你删掉或暂停它' },
                  h('input', {
                    type: 'radio',
                    name: 'once-' + entry.id,
                    checked: !entry.once,
                    disabled: off,
                    onChange: () => {
                      if (!entry.once) return
                      // 已送达的一次性切回长期：顺手把自动关掉的开关重新打开（意图明显是要继续提醒）
                      onPatch(entry, entry.enabled ? { once: false } : { once: false, enabled: true })
                    },
                  }),
                  h('span', { style: S.dim }, '长期'),
                ),
                h('label', { style: S.switchWrap, title: '一次性：只提醒一次，送达后自动关闭（不删除），随时可以再改回长期' },
                  h('input', {
                    type: 'radio',
                    name: 'once-' + entry.id,
                    checked: !!entry.once,
                    disabled: off,
                    onChange: () => { if (!entry.once) onPatch(entry, { once: true }) },
                  }),
                  h('span', { style: S.dim }, '一次性'),
                ),
              )
            : null,
          trigger === 'time'
            ? h('span', { style: { display: 'contents' } },
                h('span', { style: S.dim }, '冷却'),
                h('input', {
                  style: S.num,
                  type: 'number',
                  min: 1,
                  step: 1,
                  value: timeVal,
                  disabled: off,
                  title: '同一条两次提醒之间至少隔多久（1 分钟 – 30 天）',
                  onChange: (e) => setTimeVal(e.target.value),
                  onBlur: commitTime,
                  onKeyDown: (e) => { if (e.key === 'Enter') e.target.blur() },
                }),
                h('select', {
                  style: { ...S.num, cursor: 'pointer', colorScheme: 'dark' },
                  value: timeUnit,
                  disabled: off,
                  onChange: (e) => { setTimeUnit(e.target.value); setTimeVal(valIn(entry.cooldownMin, e.target.value)) },
                },
                  h('option', { value: 'm', style: OPT_STYLE }, '分钟'),
                  h('option', { value: 'h', style: OPT_STYLE }, '小时'),
                  h('option', { value: 'd', style: OPT_STYLE }, '天'),
                ),
              )
            : h('span', { style: { display: 'contents' } },
                h('span', { style: S.dim }, '每'),
                h('input', {
                  style: S.num,
                  type: 'number',
                  min: 1,
                  max: 999,
                  step: 1,
                  value: msgCount,
                  disabled: off,
                  title: '上次提醒后，对话里再过多少条消息就提醒一次（1 = 每条都提醒）',
                  onChange: (e) => setMsgCount(e.target.value),
                  onBlur: commitMsg,
                  onKeyDown: (e) => { if (e.key === 'Enter') e.target.blur() },
                }),
                h('span', { style: S.dim }, '条消息 · 兜底'),
                h('input', {
                  style: S.num,
                  type: 'number',
                  min: 0,
                  step: 1,
                  value: fbVal,
                  disabled: off,
                  title: '人离开太久、消息数攒不够时，超过这个时长就强制提醒一次（0 = 关闭兜底）',
                  onChange: (e) => setFbVal(e.target.value),
                  onBlur: commitFb,
                  onKeyDown: (e) => { if (e.key === 'Enter') e.target.blur() },
                }),
                h('select', {
                  style: { ...S.num, cursor: 'pointer', colorScheme: 'dark' },
                  value: fbUnit,
                  disabled: off,
                  onChange: (e) => { setFbUnit(e.target.value); setFbVal(valIn(entry.fallbackMin, e.target.value)) },
                },
                  h('option', { value: 'm', style: OPT_STYLE }, '分钟'),
                  h('option', { value: 'h', style: OPT_STYLE }, '小时'),
                  h('option', { value: 'd', style: OPT_STYLE }, '天'),
                ),
              ),
          trigger === 'msg'
            ? h('div', { style: { ...S.hint, margin: '2px 0 0', flexBasis: '100%', lineHeight: 1.7 } },
                '怎么算：从上次提醒起，只数这条对话里你真人发的消息（模型的回复、工具干活都不算）；每条对话各算各的，计数存在硬盘里重启不丢。比如设 5，就是你在这个对话里发了 5 条消息后提醒一次。兜底只在人离开太久、消息数攒不够时才顶上，同一轮同一个本事只提醒一条。')
            : null,
          // 条目级尾缀：global = 跟随全局设置；none = 不带尾缀；其余 = 预设文本（见顶部 SUFFIX_PRESETS）
          h('span', { style: { display: 'contents' } },
            h('span', { style: S.dim }, '尾缀'),
            h('select', {
              style: { ...S.num, cursor: 'pointer', colorScheme: 'dark', maxWidth: 160 },
              value: entrySuffixKey,
              disabled: off,
              title: '这条提醒末尾的态度，覆盖全局设置——同一个对话里不同本事可以有不同脾气',
              onChange: (e) => {
                const v = e.target.value
                if (v === 'global') onPatch(entry, { suffix: null })
                else onPatch(entry, { suffix: v })
              },
            },
              h('option', { value: 'global', style: OPT_STYLE }, '跟随全局'),
              SUFFIX_PRESETS.map((text) => h('option', { key: text, value: text, style: OPT_STYLE }, text.slice(1, -1))),
              h('option', { value: 'none', style: OPT_STYLE }, '不带尾缀'),
              entrySuffixKey === 'custom'
                ? h('option', { value: entry.suffix, style: OPT_STYLE }, '自定义')
                : null,
            ),
          ),
          h('span', { style: S.dim }, '·'),
          h('span', { style: S.dim }, '上次提醒：' + formatTime(entry.lastNotifiedAt)),
          entry.source === 'ai' && entry.once && entry.enabled
            ? h('span', { style: { ...S.hint, color: 'rgba(193,108,0,.95)' } }, '送达一次后会自动关闭，改回「长期」可继续用')
            : null,
          isLocalEntry
            ? h('button', {
                type: 'button',
                style: { ...S.btn, fontSize: 11.5 },
                title: '填了它，AI 概括这个本地本事时就知道往哪看（也可以在「一键概括」时临时填）',
                onClick: () => setShowExtra((v) => !v),
              }, showExtra ? '收起 AI 概括补充 ▴' : 'AI 概括补充 ▾')
            : null,
          h('span', { style: { flex: '1 1 8px' } }),
          entry.source === 'plugin'
            ? h('button', {
                type: 'button',
                style: S.btn,
                disabled: off,
                title: '读取这个插件的完整说明（README + description）并复制到剪贴板；可以粘贴到「一句话」里（长文也能存，只是会多花 token）',
                onClick: () => onCopyDocs(entry),
              }, '复制完整说明')
            : null,
          h('button', {
            type: 'button',
            style: S.btn,
            title: '照这张卡片复制一份新的（变成可改名字/句子的本地卡片、新 id）；同一个插件想按不同对话搭不同的话或设不同范围时用',
            onClick: () => onDuplicate(entry),
          }, '复制一份'),
          h('button', {
            type: 'button',
            style: S.btn,
            disabled: off || !line.trim(),
            title: off
              ? '插件没装，试不了'
              : (!line.trim()
                  ? '先给它填一句话，再试'
                  : '选一条对话，把「名字：这一句」放进它的下一条消息（不改冷却、不占名额、不唤醒对话）'),
            onClick: () => onTry(entry),
          }, '试一次'),
          ...(isLocalEntry && showExtra
            ? [h('div', { key: 'extra', style: { flexBasis: '100%', display: 'grid', gap: 4, padding: '6px 2px 2px' } },
                h('div', { style: { ...S.hint } }, 'AI 概括补充（都会随条目保存；一键概括时自动带上，也能在那边临时改）：'),
                h('input', {
                  style: S.input,
                  value: cmd,
                  placeholder: '命令行（比如 rvc.exe --help）；不知道就留空',
                  disabled: off,
                  onChange: (e) => setCmd(e.target.value),
                  onBlur: commitCmd,
                  onKeyDown: (e) => { if (e.key === 'Enter') e.target.blur() },
                }),
                h('input', {
                  style: S.input,
                  value: loc,
                  placeholder: '磁盘路径（比如 D:////tools////rvc）；不知道就留空',
                  disabled: off,
                  onChange: (e) => setLoc(e.target.value),
                  onBlur: commitLoc,
                  onKeyDown: (e) => { if (e.key === 'Enter') e.target.blur() },
                }),
              )]
            : []),
        ),
      )
    }

    // ---------- 设置页本体 ----------

    function Section() {
      const [data, setData] = React.useState(null)
      const [tab, setTab] = React.useState('plugin')
      const [msg, setMsg] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      // 选对话弹窗：null = 没开；{ kind: 'try', entry } = 给某条「试一次」选目标对话
      const [picker, setPicker] = React.useState(null)
      // 弹窗：null=没开；'new'=一键概括；'draft'=看草稿箱
      const [dialog, setDialog] = React.useState(null) // { kind, tab }：tab 决定弹窗里只出现哪边的条目
      // 打开弹窗：kind = 'draft' | 'new' | 'manual'；带上当前标签页（插件/本地各走各的，不混）
      const openDialog = (kind) => setDialog({ kind, tab })
      // 草稿箱（宿主落盘的草稿记录，关窗/重启都还在）
      const [draftRecord, setDraftRecord] = React.useState(null)
      // 「一键清空插件条目」的两步确认
      const [clearArmed, setClearArmed] = React.useState(false)
      // 提醒尾缀：本地草稿（失焦才保存）；null = 没碰过输入框，显示服务端的值
      const [suffixDraft, setSuffixDraft] = React.useState(null)
      const TAIL_DEFAULT = '（需要才用，不必回应）'
      const suffixShown = suffixDraft ?? (data?.settings?.suffix ?? TAIL_DEFAULT)
      // 示例尾缀：点一下填进输入框，随便改；决定模型该多上心，不是固定话术
      const SUFFIX_EXAMPLES = [
        ['默认 · 克制', TAIL_DEFAULT],
        ['鼓励调用', '（优先使用，这是本机对应的方案）'],
        ['必须调用', '（本次任务必须使用此能力）'],
        ['提前铺垫', '（提前记住这个能力，之后可能用到）'],
      ]
      // 「关闭 AI记」的两步确认
      const [aiArm, setAiArm] = React.useState(false)
      // 「一键清空 AI记备忘」的两步确认
      const [aiClearArm, setAiClearArm] = React.useState(false)
      // 本地新增表单草稿
      const [nName, setNName] = React.useState('')
      const [nLine, setNLine] = React.useState('')
      const [nCd, setNCd] = React.useState('24')

      React.useEffect(() => {
        get('/state').then((r) => {
          if (r && r.ok) setData({ settings: r.settings, entries: r.entries, dataDir: r.dataDir })
          else setMsg({ kind: 'err', text: '读不到宿主那边的状态（插件加载了吗？）' })
        })
        get('/drafts').then((r) => {
          if (r && r.ok) setDraftRecord(r.draft || null)
        })
      }, [])

      if (!data || !Array.isArray(data.entries)) {
        return h('div', { style: S.wrap },
          h('div', { style: S.title }, '顺风车'),
          h('div', { style: S.dim }, '读取中…'),
        )
      }

      const s = data.settings
      const ok = (text) => setMsg({ kind: 'ok', text })
      const err = (text) => setMsg({ kind: 'err', text })

      // 保存单条改动；返回 { ok, entry } 给行内同步草稿用
      const patchEntry = async (entry, patch) => {
        // 40 字只是软提醒：超了也照常存，不在这里拦
        const r = await post('/entry/save', { id: entry.id, ...patch })
        if (r && r.ok) {
          setData((d) => ({ ...d, entries: r.entries }))
          const quiet = Object.keys(patch).length === 1 && patch.enabled !== undefined
          if (!quiet) ok('已保存 ✓')
          return r
        }
        err((r && r.error) || '保存失败')
        return { ok: false }
      }

      const deleteEntry = async (entry) => {
        const r = await post('/entry/delete', { id: entry.id })
        if (r && r.ok) {
          setData((d) => ({ ...d, entries: r.entries }))
          ok(`已删除「${entry.name}」` + (entry.source === 'plugin' ? '（插件还装着的话，下次重扫还会回来）' : ''))
        } else {
          err((r && r.error) || '删除失败')
        }
      }

      const duplicateEntry = async (entry) => {
        if (busy) return
        setBusy(true)
        const r = await post('/entry/duplicate', { id: entry.id })
        setBusy(false)
        if (r && r.ok) {
          setData((d) => ({ ...d, entries: r.entries }))
          const made = r.entry
          ok(`已复制成新卡片「${made ? made.name : ''}」（在「本地」里，名字和句子都能改、有新 id）——给同一个插件在不同对话里配不同的话，就在「按对话指定」里分别勾不同的卡片。`)
        } else {
          err((r && r.error) || '复制失败')
        }
      }

      const copyEntryDocs = async (entry) => {
        if (busy) return
        setBusy(true)
        const r = await post('/entry/docs', { id: entry.id })
        setBusy(false)
        if (!r || !r.ok) {
          err((r && r.error) || '读不到这个插件的说明')
          return
        }
        const text = String(r.text || '')
        let copied = false
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text)
            copied = true
          }
        } catch {
          copied = false
        }
        if (!copied) {
          try {
            if (typeof document !== 'undefined' && document.body) {
              const ta = document.createElement('textarea')
              ta.value = text
              ta.style.position = 'fixed'
              ta.style.opacity = '0'
              document.body.appendChild(ta)
              ta.select()
              copied = document.execCommand && document.execCommand('copy') === true
              document.body.removeChild(ta)
            }
          } catch {
            copied = false
          }
        }
        if (copied) {
          ok(`已复制「${entry.name}」的完整说明（${[...text].length} 字，来自 ${r.file || 'README'}）。粘贴到「一句话」里即可；字数越多 token 花费越高，冷却时间可以配长一点。`)
        } else {
          err('这个窗口不让写剪贴板，没法自动复制。可以手动打开插件目录的 README 复制；表里没改任何东西。')
        }
      }

      const tryEntry = async (entry) => {
        // 先让用户自己选对话，绝不替用户猜「放哪条」
        setPicker({ kind: 'try', entry })
      }

      // 用户在弹窗里点定某条对话之后，才真的注入
      const pickForTry = async (session) => {
        const entry = picker && picker.entry
        setPicker(null)
        if (!entry) return
        setBusy(true)
        const r = await post('/try', { id: entry.id, sessionId: session.sessionId })
        setBusy(false)
        const title = session.title || (session.blank ? '（新对话 · 还没聊过）' : '（还没起名）')
        if (r && r.ok) {
          ok(`「试一次」已塞进对话「${title}」的下一条消息——你再开口时，它会紧跟在你的新消息后面被模型看到（不改冷却、不占名额、不唤醒对话）：\n${r.text}`)
        } else {
          err((r && r.error) || '试不了')
        }
      }

      const clearPlugins = async () => {
        if (busy) return
        if (!clearArmed) {
          setClearArmed(true)
          return
        }
        setClearArmed(false)
        setBusy(true)
        const r = await post('/entries/clear-plugins', {})
        setBusy(false)
        if (r && r.ok) {
          setData((d) => ({ ...d, entries: r.entries }))
          ok(`已清空 ${r.removed || 0} 条插件条目（只从顺风车表里删掉了，DSH 里的插件没卸载；本地条目没动；想再列出来点「重新扫描目录」）`)
        } else {
          err((r && r.error) || '清空失败')
        }
      }

      // 一键清空 AI记备忘（入口条目保留）
      const clearAiNotes = async () => {
        if (busy) return
        if (!aiClearArm) {
          setAiClearArm(true)
          return
        }
        setAiClearArm(false)
        setBusy(true)
        const r = await post('/entries/clear-ai', {})
        setBusy(false)
        if (r && r.ok) {
          setData((d) => ({ ...d, entries: r.entries }))
          ok(r.removed > 0
            ? `已清空 ${r.removed} 条 AI 记的备忘（「AI记」入口保留，工具还能继续记）`
            : 'AI 还没记过东西，没什么可清的')
        } else {
          err((r && r.error) || '清空失败')
        }
      }

      // 开 / 关 AI记（关要两步确认）：这是唯一开关，AI 自己开不了
      const toggleAiNote = async () => {
        if (busy) return
        const toEnabled = !aiOn
        if (!toEnabled && !aiArm) {
          setAiArm(true)
          return
        }
        setAiArm(false)
        setBusy(true)
        const r = await post('/ainote/enable', { enabled: toEnabled })
        setBusy(false)
        if (r && r.ok) {
          setData((d) => ({ ...d, settings: r.settings, entries: r.entries }))
          ok(toEnabled
            ? 'AI记已开启：模型现在能用 ai_note 工具记备忘了，「AI记」入口也进了提醒列表（默认 72 小时一次）。'
            : 'AI记已关闭：工具摘掉了，AI 记不了、也收不到 AI记提醒；记过的内容还留着。')
        } else {
          err((r && r.error) || '操作失败')
        }
      }

      const doRescan = async () => {
        setBusy(true)
        const r = await post('/rescan', {})
        setBusy(false)
        if (r && r.ok) {
          setData((d) => ({ ...d, entries: r.entries }))
          const parts = [`扫描完成：新加 ${r.added || 0} 条`]
          if (r.missing) parts.push(`${r.missing} 条未安装（已置灰）`)
          ok(parts.join('，'))
        } else {
          err((r && r.error) || '扫描失败')
        }
      }

      const saveSettings = async (patch) => {
        const next = { ...data.settings, ...patch }
        const r = await post('/settings', { settings: next })
        if (r && r.ok) {
          setData((d) => ({ ...d, settings: r.settings }))
          ok('设置已保存 ✓')
        } else {
          err((r && r.error) || '保存设置失败')
        }
      }

      const createLocal = async () => {
        const name = nName.trim()
        if (!name) {
          err('先给它起个名字')
          return
        }
        const line = nLine.trim()
        const r = await post('/entry/create', {
          name,
          line,
          cooldownH: nCd === '' ? 24 : Number(nCd),
        })
        if (r && r.ok) {
          setData((d) => ({ ...d, entries: r.entries }))
          setNName('')
          setNLine('')
          setNCd('24')
          ok(`已加进本地本事：「${name}」`)
        } else {
          err((r && r.error) || '添加失败')
        }
      }

      const pluginEntries = data.entries.filter((e) => e.source === 'plugin')
      // 只有写了「一句话」的插件才算「已加入顺风车」；空句子的插件不占列表、也谈不上开不开
      const joinedPlugins = pluginEntries.filter((e) => String(e.line || '').trim() !== '')
      const hiddenPluginCount = pluginEntries.length - joinedPlugins.length
      const localEntries = data.entries.filter((e) => e.source === 'local')
      // AI记：入口条目永远排第一条；没开启时列表置灰
      const AI_NOTE_HUB_ID = 'ai-note-hub'
      const aiEntriesAll = data.entries.filter((e) => e.source === 'ai')
      const aiOn = s.aiNote?.enabled === true
      const aiNotes = aiEntriesAll.filter((e) => e.id !== AI_NOTE_HUB_ID)
      const aiShown = [...aiEntriesAll].sort(
        (a, b) => (a.id === AI_NOTE_HUB_ID ? 0 : 1) - (b.id === AI_NOTE_HUB_ID ? 0 : 1),
      )
      const draftCount = draftRecord && Array.isArray(draftRecord.drafts) ? draftRecord.drafts.length : 0
      // 装着的排前面，未安装（置灰）的沉底
      const pluginShown = [...joinedPlugins].sort(
        (a, b) => Number(a.missing === true) - Number(b.missing === true),
      )
      const shown = tab === 'plugin' ? pluginShown : tab === 'local' ? localEntries : aiShown

      // 条数不设上限：想填几条填几条（后端只留一个 999 的防呆，不碍事）
      const numPatch = (key, raw) => {
        const v = Number(raw)
        if (Number.isInteger(v) && v >= 1) saveSettings({ [key]: v })
        else err('填个正整数就行')
      }

      const tabBtn = (key, label) =>
        h('button', {
          type: 'button',
          style: tab === key ? S.tabOn : S.tab,
          onClick: () => { setTab(key); setMsg(null) },
        }, label)

      return h('div', { style: S.wrap },
        h('div', { style: S.title }, '顺风车'),
        h('div', { style: S.dim },
          '你发新消息时，它才顺手看一眼小本本：把好久没提过的本事偷偷递一句话给模型。你不说话它完全不动，也不调 AI。'),

        msg ? h('div', { style: msg.kind === 'err' ? S.msgErr : S.msgOk }, msg.text) : null,

        // —— 全局设置 ——
        h('div', { style: S.card },
          h('div', { style: S.cardH }, '全局设置'),
          h('div', { style: S.row },
            h('span', { style: S.lab }, '提醒模式'),
            h('select', {
              style: { ...S.input, width: 'auto', minWidth: 200, cursor: 'pointer' },
              value: s.mode,
              onChange: (e) => saveSettings({ mode: e.target.value }),
            }, MODE_OPTIONS.map((o) => h('option', { key: o.value, value: o.value }, o.label))),
          ),
          h('div', { style: S.notes },
            MODE_NOTES.map(([k, text]) =>
              h('div', { key: k, style: k === s.mode ? S.noteOn : S.note }, (k === s.mode ? '▸ ' : '　') + text)),
          ),
          s.mode === 'all'
            ? h('div', {
                style: {
                  margin: '6px 0 2px',
                  padding: '6px 10px',
                  borderRadius: 8,
                  fontSize: 12,
                  lineHeight: 1.7,
                  border: '1px solid #e08a00',
                  color: '#8a5300',
                  background: 'rgba(255,248,225,.96)',
                },
              }, '⚠ 已选「全部」：这一轮到点的条目会一次性全发，条数不封顶。条目越多，每轮多花的 token 越多；只是想省着提醒就选「轮流」。')
            : null,
          h('div', { style: S.row },
            h('span', { style: S.lab }, '每次提醒几条'),
            h('input', {
              style: S.num,
              type: 'number',
              min: 1,
              step: 1,
              value: s.pickN,
              disabled: s.mode === 'all',
              onChange: (e) => numPatch('pickN', e.target.value),
            }),
            h('span', { style: S.dim }, s.mode === 'all'
              ? '「全部」模式下不生效'
              : '轮流 / 随机 每次挑几条（不设上限）'),
          ),
          h('div', { style: S.row },
            h('span', { style: S.lab }, '单次最多几条'),
            h('input', {
              style: S.num,
              type: 'number',
              min: 1,
              step: 1,
              value: s.maxPerShot,
              disabled: s.mode === 'all',
              onChange: (e) => numPatch('maxPerShot', e.target.value),
            }),
            h('span', { style: S.dim }, s.mode === 'all'
              ? '「全部」模式下不生效（到点的全发，条目越多越费 token）'
              : '一轮最多塞几条；超出留到下一轮'),
          ),
          h('div', { style: { ...S.row, alignItems: 'flex-start' } },
            h('span', { style: { ...S.lab, marginTop: 8 } }, '提醒尾缀'),
            h('div', { style: { flex: '1 1 auto', minWidth: 240 } },
              h('input', {
                style: { ...S.input, width: '100%' },
                value: suffixShown,
                placeholder: '（清空 = 提醒不带尾缀，正文到哪算哪）',
                onChange: (e) => setSuffixDraft(e.target.value),
                onBlur: () => {
                  const v = suffixShown.replace(/\s+/g, ' ').trim()
                  setSuffixDraft(v)
                  if (v !== (data?.settings?.suffix ?? TAIL_DEFAULT)) saveSettings({ suffix: v })
                },
              }),
              h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 } },
                SUFFIX_EXAMPLES.map(([label, value]) =>
                  h('button', {
                    key: value,
                    type: 'button',
                    style: { ...S.btn, fontSize: 11.5 },
                    title: '点一下填进上面的输入框，填完还能改',
                    onClick: () => { setSuffixDraft(value); saveSettings({ suffix: value }) },
                  }, label)),
                h('button', {
                  type: 'button',
                  style: { ...S.btn, fontSize: 11.5 },
                  title: '清空后提醒只保留「名字：一句话」，没有尾缀行',
                  onClick: () => { setSuffixDraft(''); saveSettings({ suffix: '' }) },
                }, '清空尾缀'),
              ),
              h('div', { style: { ...S.dim, marginTop: 6, lineHeight: 1.7 } },
                '写在提醒末尾的那句话，决定模型该多上心：克制提醒、鼓励调用、必须调用都行，随你改。留空则不注入尾缀（正文到哪算哪）。写长点只是多花 token，不拦截、不截断。'),
            ),
          ),
        ),

        // —— 按对话指定范围（每对话独立计时） ——
        h(ScopeCard, { entries: data.entries, draftRecord }),

        // —— 条目表：三个标签页 ——
        h('div', { style: S.card },
          h('div', { style: S.tabBar },
            tabBtn('plugin', `来自插件（${joinedPlugins.length}）`),
            tabBtn('local', `本地（${localEntries.length}）`),
            tabBtn('ai', aiOn ? `AI记（${aiNotes.length}）` : 'AI记（未开启）'),
            tab === 'plugin'
              ? h('span', { style: S.hint }, '名字自动读插件自己，改不了；一句话可以随便改')
              : tab === 'local'
                ? h('span', { style: S.hint }, '自己记的本事：名字、一句话、冷却都能改')
                : h('span', { style: S.hint }, aiOn ? 'AI 用 ai_note 工具记的都在这' : '还没开启，需要你来开'),
            h('span', { style: { flex: '1 1 8px' } }),
            h('button', {
                  type: 'button',
                  style: { ...S.btn, fontWeight: 600, opacity: draftCount > 0 ? 1 : 0.55 },
                  title: draftCount > 0
                    ? `草稿箱里有 ${draftCount} 条草稿：点开勾选要用的，再点「加入顺风车」`
                    : '草稿箱是空的：点开可以从「自己填」「一键概括」把草稿装进来',
                  onClick: () => openDialog('draft'),
                }, '草稿箱'),
            h('button', {
                  type: 'button',
                  style: { ...S.btn, fontWeight: 600 },
                  title: tab === 'local'
                    ? '让 AI 用它的知识（加上你填的命令行 / 路径）概括你的本地本事（会消耗 token）'
                    : '让 agent 读插件源码、帮你写那几句话（会消耗 token）',
                  onClick: () => openDialog('new'),
                }, '一键概括'),
            h('button', {
                  type: 'button',
                  style: { ...S.btn, fontWeight: 600 },
                  title: '不花 token：列出还没写「一句话」的插件和本地本事，勾上、自己写，存进草稿箱',
                  onClick: () => openDialog('manual'),
                }, '自己填（免费）'),
          ),
          h('div', { style: { ...S.hint, margin: '0 0 10px' } },
            '怎么加入：从「一键概括 / 草稿箱 / 从对话导入」拿到草稿 → 勾选 → 点「加入顺风车」（一句话会一起补上）。'),

          shown.length === 0
            ? h('div', { style: { ...S.dim, padding: '10px 2px', lineHeight: 1.8 } },
                tab === 'plugin'
                  ? (draftCount > 0
                      ? '还没有加入任何插件。点上面的「草稿箱」，勾选要用的草稿再点「加入顺风车」，一句话会一起补上。'
                      : (pluginEntries.length > 0
                          ? '还没有加入任何插件。点「一键概括」生成草稿（会消耗 token），然后在草稿箱里勾选、点「加入顺风车」，一句话会一起补上。'
                          : '还没扫到插件。点下面的「重新扫描目录」看看。'))
                  : tab === 'ai'
                    ? (aiOn ? 'AI 还没记过东西。它用 ai_note 工具记下后会出现在这里。' : '')
                    : '还没有本地本事。在下面加一条吧。')
            : h('div', null,
                shown.map((e) => h(EntryRow, {
                  key: e.id,
                  entry: e,
                  onPatch: patchEntry,
                  onDelete: deleteEntry,
                  onTry: tryEntry,
                  onDuplicate: duplicateEntry,
                  onCopyDocs: copyEntryDocs,
                }))),

          tab === 'plugin'
            ? h('div', { style: S.row },
                h('button', {
                  type: 'button',
                  style: S.btn,
                  disabled: busy,
                  onClick: doRescan,
                }, busy ? '扫描中…' : '重新扫描目录'),
                h('span', { style: S.hint },
                  hiddenPluginCount > 0
                    ? `另有 ${hiddenPluginCount} 个已安装插件还没加入（没有「一句话」，不会提醒）；「一键概括」会一起帮它们写草稿`
                    : '扫描新装的插件；卸掉的置灰（不删内容，重装自动恢复）'),
                h('button', {
                  type: 'button',
                  style: clearArmed ? S.btnDangerOn : S.btn,
                  disabled: busy || pluginEntries.length === 0,
                  title: '把所有来自插件的条目（含还没加入的）从顺风车表里删掉（不会卸载 DSH 里的插件；下次重新扫描会再列回来）',
                  onClick: clearPlugins,
                }, clearArmed ? '再点一次确认清空插件条目' : '一键清空插件条目'),
                clearArmed
                  ? h('span', { style: { ...S.hint, color: '#c0392b' } },
                      '再点一下：会删掉所有来自插件的条目（含没加入的、连一句话一起删；本地条目不动；不会卸载插件；重新扫描可恢复）')
                  : null,
              )
            : tab === 'ai'
              ? h('div', { style: { ...S.addForm, opacity: aiOn ? 1 : 0.55 } },
                  aiOn
                    ? h('div', null,
                        h('div', { style: { ...S.hint, marginBottom: 6 } },
                          '「AI记」入口那条永远开着（关了 AI 就忘了自己有 AI记）；下面的备忘每条都能改内容、改间隔、暂停、删除。'),
                        h('div', { style: S.formRow },
                          aiArm
                            ? h('span', { style: { ...S.hint, color: '#c0392b' } }, '再点一下确认：AI 会记不了、也收不到 AI记提醒；记过的内容保留。')
                            : null,
                          h('button', {
                            type: 'button',
                            style: aiArm ? S.btnDangerOn : S.btn,
                            disabled: busy,
                            onClick: toggleAiNote,
                          }, aiArm ? '再点一次确认关闭 AI记' : '关闭 AI记'),
                          h('button', {
                            type: 'button',
                            style: aiClearArm ? S.btnDangerOn : S.btn,
                            disabled: busy || aiNotes.length === 0,
                            title: '把 AI 记的所有备忘从表里删掉（「AI记」入口保留，工具还能继续记）',
                            onClick: clearAiNotes,
                          }, aiClearArm ? '再点一次确认清空备忘' : '一键清空 AI记备忘'),
                        ),
                      )
                    : h('div', null,
                        h('div', { style: { ...S.hint, marginBottom: 6, lineHeight: 1.8 } },
                          'AI记 = 给 AI 自己用的备忘：模型通过 ai_note 工具把「想提醒自己的事」记下来，顺风车按它设的间隔（默认 72 小时）在它开口时递回去。'),
                        h('div', { style: { ...S.hint, marginBottom: 8, lineHeight: 1.8 } },
                          '开启后会自动加入一条「AI记」入口提醒（不可关闭），不然 AI 会忘了自己有这个功能。'),
                        h('div', { style: { ...S.hint, marginBottom: 8, color: '#8a5300' } }, '需要你来开启，AI 自己开不了。'),
                        h('button', {
                          type: 'button',
                          style: S.btnOn,
                          disabled: busy,
                          onClick: toggleAiNote,
                        }, '开启 AI记'),
                      ),
                )
              : h('div', { style: S.addForm },
                h('div', { style: { ...S.cardH, marginBottom: 8 } }, '加一条本地本事'),
                h('div', { style: { ...S.hint, marginBottom: 6 } },
                  '不一定是插件能力：想让模型记住一句话，也起个名字写在这——名字随便起（好认就行），后面写你想让它记住的内容。'),
                h('div', { style: S.formRow },
                  h('input', {
                    style: { ...S.input, flex: '1 1 130px' },
                    placeholder: '名字（随便起，比如「周报模板」「记住这句话」）',
                    value: nName,
                    maxLength: 60,
                    onChange: (e) => setNName(e.target.value),
                  }),
                  h('input', {
                    style: { ...S.input, flex: '2 1 200px' },
                    placeholder: '想让它记住的话 / 它是什么、什么时候用得上（超 40 字会变红提醒，仍可保存）',
                    value: nLine,
                    onChange: (e) => setNLine(e.target.value),
                  }),
                  h('span', {
                    style: [...nLine].length > LINE_MAX ? S.counterBad : ([...nLine].length >= LINE_MAX ? S.counterFull : S.counter),
                  }, `${[...nLine].length}/${LINE_MAX}`),
                ),
                [...nLine].length > LINE_MAX
                  ? h('div', { style: { ...S.hint, color: '#c0392b', marginBottom: 6 } },
                      `超过 ${LINE_MAX} 字（${[...nLine].length} 字）：字数越多 token 花费越高；仍可加进去，短一点更省。`)
                  : null,
                h('div', { style: S.formRow },
                  h('span', { style: S.dim }, '冷却'),
                  h('input', {
                    style: S.num,
                    type: 'number',
                    min: 1,
                    max: 720,
                    step: 1,
                    value: nCd,
                    onChange: (e) => setNCd(e.target.value),
                  }),
                  h('span', { style: S.dim }, '小时（同一条两次提醒之间至少隔这么久）'),
                  h('span', { style: { flex: '1 1 8px' } }),
                  h('button', { type: 'button', style: S.btnOn, onClick: createLocal }, '加进去'),
                ),
              ),
        ),

        // —— 页脚说明 ——
        h('div', { style: S.footNote },
          h('div', { style: S.hint },
            '底线：不会定时跑、不会主动找你、提醒那一下纯拼字不调用模型；表里的时间戳重启也不会丢。'),
          data.dataDir
            ? h('div', { style: { ...S.hint, marginTop: 2 } }, '数据目录：' + data.dataDir)
            : null,
        ),

        // —— 一键概括 / 草稿箱弹窗 ——
        dialog
          ? h(SummarizeDialog, {
              key: dialog.kind + dialog.tab,
              entries: data.entries,
              startMode: dialog.kind,
              sourceTab: dialog.tab,
              initialRecord: draftRecord,
              onClose: () => setDialog(null),
              onApplied: (entries, text) => {
                setData((d) => ({ ...d, entries }))
                ok(text)
              },
              onDraftChange: (rec) => setDraftRecord(rec || null),
            })
          : null,

        // —— 选对话弹窗（「试一次」用）——
        picker
          ? h(SessionPicker, {
              key: 'picker',
              title: picker.kind === 'try' && picker.entry
                ? `选一条对话，把「${picker.entry.name}」这句话放进它的下一条消息`
                : '选一条对话',
              hint: '只会紧跟在你的下一条新消息后面被模型看到——不动系统提示、不放在最前面，前面的缓存照常命中；也不会替你唤醒这条对话。',
              onClose: () => setPicker(null),
              onPick: pickForTry,
            })
          : null,
      )
    }

    function apply(ctx) {
      const slots = ctx.get('slots')
      if (slots === undefined) return
      slots.inject('settings.section', () =>
        slots.register(
          { name: 'settings.section', id: 'carpool', order: 54, label: () => '顺风车' },
          Section,
        ),
      )
    }

    exports.apply = apply
    exports.inject = inject
    return module.exports
  },
})
