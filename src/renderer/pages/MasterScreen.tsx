import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Save, Undo2, Power, X, Search } from 'lucide-react'
import { call, fromPaise, toPaise } from '../api'
import { Badge, useAction, useDebounced, useLoad, useUI } from '../ui'
import { finalProblem, normalizeName, type Rule } from '../../shared/validate'
import { ruleProps } from '../ruleInput'

export type FieldDef = {
  k: string; label: string
  type?: 'text' | 'textarea' | 'select' | 'date' | 'money' | 'aadhaar' | 'readonly'
  opts?: (string | [string, string])[]
  optsFrom?: () => Promise<[string, string][]>
  span?: 1 | 2; req?: boolean; max?: number; upper?: boolean; hint?: string
  lockOnEdit?: boolean; numeric?: boolean; rows?: number
  /** required only when creating a record (older records may not have a value yet) */
  reqNew?: boolean
  /** subsection heading shown above this field */
  section?: string
  /** digits only, exactly this many when filled in (e.g. cheque number) */
  digits?: number
  /** checkbox under the field that keeps it equal to another field (read-only while ticked), e.g. WhatsApp = primary mobile */
  sameAs?: { flag: string; source: string; label: string }
  /** content rule checked while typing, on paste and on save (same rules as the backend) */
  rule?: Rule
}
export type TabDef = { name: string; fields?: FieldDef[]; render?: (rec: any, reload: () => void) => React.ReactNode; existingOnly?: boolean }
export type MasterCfg = {
  key: string; title: string; noun: string; kind: string; save: string
  list: (q: string, inactive: boolean) => Promise<any[]>
  label: (r: any) => string; code?: (r: any) => string; sub?: (r: any) => string
  filter?: { label: string; options: [string, string][]; test: (r: any, v: string) => boolean }
  isActive: (r: any) => boolean
  deactivate?: { label: string; reLabel?: string; message: (r: any) => string; run: (r: any) => Promise<any>; reactivate?: (r: any) => Promise<any>; removes?: boolean }
  blank?: Record<string, string>
  tabs: TabDef[]
  locked?: (rec: any) => string[]
  status?: (rec: any) => string
  searchHint?: string
}

const allFields = (cfg: MasterCfg) => cfg.tabs.flatMap((t) => t.fields ?? []).filter((d, i, a) => a.findIndex((x) => x.k === d.k) === i)
const toForm = (cfg: MasterCfg, rec: any) => {
  const f: Record<string, string> = {}
  for (const d of allFields(cfg)) f[d.k] = d.type === 'aadhaar' ? '' : d.type === 'money' ? fromPaise(rec?.[d.k] ?? 0) : rec?.[d.k] == null ? '' : String(rec[d.k])
  for (const d of allFields(cfg)) if (d.sameAs) f[d.sameAs.flag] = Number(rec?.[d.sameAs.flag] ?? 0) ? '1' : ''
  return syncSame(cfg, f)
}
/** fields with a ticked "same as" checkbox always hold the source field's value */
const syncSame = (cfg: MasterCfg, f: Record<string, string>) => {
  let n = f
  for (const d of allFields(cfg)) if (d.sameAs && f[d.sameAs.flag] === '1' && f[d.k] !== (f[d.sameAs.source] ?? '')) n = { ...n, [d.k]: f[d.sameAs.source] ?? '' }
  return n
}
const isTyping = (el: EventTarget | null) => el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')

export default function MasterScreen({ cfg }: { cfg: MasterCfg }) {
  const { params, nav, toast, confirm } = useUI()
  const run = useAction()
  const [search, setSearch] = useState('')
  const [inactive, setInactive] = useState(false)
  const [fv, setFv] = useState('')
  const q = useDebounced(search)
  const { data: rows, reload } = useLoad(() => cfg.list(q, inactive), [q, inactive, cfg.key])
  const [sel, setSel] = useState<number | 'new' | null>(null)
  const [rec, setRec] = useState<any>(null)
  const [form, setFormRaw] = useState<Record<string, string>>({})
  // every change keeps "same as" fields in step with their source (e.g. WhatsApp follows the primary mobile)
  const setForm = useCallback((u: Record<string, string> | ((f: Record<string, string>) => Record<string, string>)) => setFormRaw((f) => syncSame(cfg, typeof u === 'function' ? u(f) : u)), [cfg])
  const [base, setBase] = useState('{}')
  const [tab, setTab] = useState(0)
  const [errs, setErrsRaw] = useState<Record<string, string>>({})
  const setErrs = setErrsRaw
  const [opts, setOpts] = useState<Record<string, [string, string][]>>({})
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const formRef = useRef<HTMLDivElement>(null)
  const dirty = sel !== null && JSON.stringify(form) !== base

  const shown = useMemo(() => (rows ?? []).filter((r) => !cfg.filter || !fv || cfg.filter.test(r, fv)).sort((a, b) => cfg.label(a).localeCompare(cfg.label(b), undefined, { sensitivity: 'base' })), [rows, fv, cfg])

  useEffect(() => { for (const d of allFields(cfg)) if (d.optsFrom) d.optsFrom().then((o) => setOpts((x) => ({ ...x, [d.k]: o }))).catch(() => undefined) }, [cfg, rows])

  const legacyProblems = (f: Record<string, string>) => {
    const e: Record<string, string> = {}
    for (const d of allFields(cfg)) if (d.rule && d.type !== 'aadhaar') { const p = finalProblem(d.rule, f[d.k] ?? '', d.label); if (p) e[d.k] = 'Saved value does not meet the current format. ' + p }
    return e
  }
  const guard = async () => !dirty || (await confirm({ title: 'Unsaved changes', message: 'You have unsaved changes on this record. Discard them?', confirmText: 'Discard', danger: true }))
  const load = useCallback(async (id: number) => {
    try {
      const r = await call('master:get', { kind: cfg.kind, id })
      const row = (rows ?? []).find((x) => x.id === id) ?? {}
      const full = { ...row, ...r }
      const f = toForm(cfg, full)
      setSel(id); setRec(full); setForm(f); setBase(JSON.stringify(f)); setErrs(legacyProblems(f))
    } catch (e: any) { toast(e.message, 'err') }
  }, [cfg, rows, toast])
  const select = async (id: number) => { if (id === sel) return; if (await guard()) { await load(id); if (tab >= (cfg.tabs.length)) setTab(0) } }
  const startNew = async () => {
    if (!(await guard())) return
    const f = { ...toForm(cfg, null), ...(cfg.blank ?? {}) }
    setSel('new'); setRec(null); setForm(f); setBase(JSON.stringify(f)); setErrs({}); setTab(0)
    setTimeout(() => (formRef.current?.querySelector('input:not([readonly]):not([disabled]),select:not([disabled])') as HTMLElement | null)?.focus(), 50)
  }
  const cancel = () => { if (sel === 'new') { setSel(null); setRec(null); setForm({}); setBase('{}') } else { const f = JSON.parse(base); setForm(f); setErrs(legacyProblems(f)) } }
  const close = async () => { if (await guard()) nav('masters') }

  const save = async () => {
    if (sel === null) return
    const fields = allFields(cfg).filter((d) => d.type !== 'readonly')
    // every field is checked; the form keeps all values so only the wrong fields need fixing
    const bad: Record<string, string> = {}
    for (const d of fields) {
      const v = (form[d.k] ?? '').trim()
      if (((d.req && !(d.lockOnEdit && sel !== 'new')) || (d.reqNew && sel === 'new')) && !v) bad[d.k] = `${d.label} is required`
      else if (d.sameAs && form[d.sameAs.flag] === '1') { /* copy of the source field, which is checked itself */ }
      else if (d.rule) { const p = finalProblem(d.rule, d.rule === 'name' ? normalizeName(v) : v, d.label); if (p) bad[d.k] = p }
      else if (d.digits && v && !new RegExp(`^\\d{${d.digits}}$`).test(v)) bad[d.k] = `${d.label} must contain exactly ${d.digits} digits.`
    }
    const keys = Object.keys(bad)
    if (keys.length) {
      setErrs(bad)
      const t = cfg.tabs.findIndex((tb) => tb.fields?.some((d) => d.k === keys[0])); if (t >= 0) setTab(t)
      setTimeout(() => document.getElementById(`f-${cfg.key}-${keys[0]}`)?.focus(), 30)
      return toast(keys.length === 1 ? bad[keys[0]] : `Please correct ${keys.length} fields: ${keys.map((k) => allFields(cfg).find((d) => d.k === k)!.label).join(', ')}`, 'err')
    }
    const payload: any = { id: sel === 'new' ? undefined : sel }
    for (const d of fields) {
      const v = (form[d.k] ?? '').trim()
      if (d.type === 'money') { const p = toPaise(v || '0'); if (p == null) { setErrs({ [d.k]: `${d.label} is not a valid amount` }); return toast(`${d.label} is not a valid amount`, 'err') } payload[d.k] = p }
      else if (d.type === 'aadhaar') { if (v) payload[d.k] = v }
      else payload[d.k] = d.rule === 'name' ? normalizeName(v) : d.upper ? v.toUpperCase() : v
      if (d.sameAs) payload[d.sameAs.flag] = form[d.sameAs.flag] === '1'
    }
    const r = await run((confirmDuplicate) => call<{ id: number }>(cfg.save, { ...payload, confirmDuplicate }))
    if (!r) return
    toast(sel === 'new' ? `${cfg.noun} saved` : `${cfg.noun} updated`)
    reload()
    const r2 = await call('master:get', { kind: cfg.kind, id: r.id })
    const f = toForm(cfg, r2); setSel(r.id); setRec(r2); setForm(f); setBase(JSON.stringify(f)); setErrs({})
  }
  const toggle = async () => {
    const d = cfg.deactivate; if (!d || !rec) return
    const on = cfg.isActive(rec)
    if (on) {
      if (!(await confirm({ title: `${d.label} ${cfg.noun.toLowerCase()}`, message: d.message(rec), confirmText: d.label, danger: true }))) return
      const r = await run(() => d.run(rec)); if (r === undefined) return
      toast(`${cfg.noun} ${d.removes ? 'removed' : 'deactivated'}`)
      if (d.removes || (r as any)?.deleted) { setSel(null); setRec(null); setForm({}); setBase('{}'); return reload() }
    } else if (d.reactivate) { const r = await run(() => d.reactivate!(rec)); if (r === undefined) return; toast(`${cfg.noun} activated`) }
    reload(); await load(rec.id)
  }

  // open from ribbon / landing: ?add or ?id
  useEffect(() => { if (params?.add) startNew(); else if (params?.id) load(Number(params.id)) /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [])

  // keyboard: Ctrl+S, Ctrl+N, Ctrl+F, Esc
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const modal = document.querySelector('.fixed.inset-0')
      if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!modal) save() }
      else if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); if (!modal) startNew() }
      else if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); searchRef.current?.focus() }
      else if (e.key === 'Escape' && !modal) { if (dirty) cancel(); else close() }
    }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  })

  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const i = shown.findIndex((r) => r.id === sel)
    const n = shown[Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]
    if (n) { select(n.id); listRef.current?.querySelector(`[data-id="${n.id}"]`)?.scrollIntoView({ block: 'nearest' }) }
  }
  // Enter moves to the next field (like desktop accounting software); never inside multi-line notes
  const onFormKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' || e.ctrlKey || !(e.target instanceof HTMLElement) || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'BUTTON') return
    e.preventDefault()
    const els = Array.from(formRef.current?.querySelectorAll<HTMLElement>('input:not([readonly]):not([disabled]),select:not([disabled]),textarea:not([disabled])') ?? [])
    els[els.indexOf(e.target) + 1]?.focus()
  }

  const locked = rec ? cfg.locked?.(rec) ?? [] : []
  const visibleTabs = cfg.tabs.map((t, i) => ({ t, i })).filter(({ t }) => !(t.existingOnly && (sel === 'new' || sel === null)))
  const cur = cfg.tabs[tab] && visibleTabs.some((v) => v.i === tab) ? cfg.tabs[tab] : cfg.tabs[0]
  let letter = ''

  return (
    <div className="card overflow-hidden flex h-full min-h-[480px]">
      {/* record list */}
      <div className="w-80 shrink-0 flex flex-col border-r border-line bg-surface">
        <div className="panel-title flex items-center justify-between">{cfg.title} List <span className="font-normal text-slate-500">{shown.length}</span></div>
        <div className="p-3 space-y-2 border-b border-line">
          <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input ref={searchRef} className="input pl-9" placeholder={cfg.searchHint ?? 'Search (Ctrl+F)'} title={cfg.searchHint} value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); listRef.current?.focus(); if (shown[0] && sel === null) select(shown[0].id) } }} aria-label={`Search ${cfg.title}`} /></div>
          <div className="flex gap-1.5">
            {cfg.filter && <select className="input" value={fv} onChange={(e) => setFv(e.target.value)} aria-label={cfg.filter.label}><option value="">{cfg.filter.label}: All</option>{cfg.filter.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
            <button className="btn-primary shrink-0" onClick={startNew} title="New record (Ctrl+N)"><Plus size={13} /> New</button>
          </div>
          {cfg.deactivate?.reactivate && <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer hover:text-slate-900"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Include inactive</label>}
        </div>
        <div ref={listRef} tabIndex={0} onKeyDown={onListKey} className="flex-1 overflow-y-auto outline-none p-1.5 focus:ring-2 focus:ring-inset focus:ring-brand-100" role="listbox" aria-label={`${cfg.title} records`}>
          {shown.map((r) => {
            const L = (cfg.label(r)[0] ?? '#').toUpperCase(), head = L !== letter; letter = L
            const on = cfg.isActive(r)
            return (
              <React.Fragment key={r.id}>
                {head && <div className="px-3 pt-2 pb-1 text-[10.5px] font-bold tracking-wider text-slate-400 sticky top-0 bg-surface z-[1]">{L}</div>}
                <button data-id={r.id} role="option" aria-selected={sel === r.id} tabIndex={-1} onClick={() => select(r.id)}
                  className={`w-full text-left px-3 py-2 my-px rounded-lg border-l-[3px] ${sel === r.id ? 'bg-brand-50 border-brand-600' : 'border-transparent hover:bg-desk-panel'} ${on ? '' : 'text-slate-400 italic'}`}>
                  <div className="flex items-baseline gap-2"><span className="truncate flex-1 text-[13px] font-semibold text-slate-800 uppercase">{cfg.label(r)}</span>{cfg.code && <span className="font-mono text-[11px] text-slate-500 shrink-0">{cfg.code(r)}</span>}</div>
                  {cfg.sub && <div className="truncate text-xs text-slate-500 mt-0.5">{cfg.sub(r)}{!on && ' · inactive'}</div>}
                </button>
              </React.Fragment>)
          })}
          {rows && !shown.length && <div className="p-6 text-center text-slate-400 text-sm">{search || fv ? 'No matching records' : `No ${cfg.title.toLowerCase()} records yet. Click New to add one.`}</div>}
        </div>
      </div>

      {/* data entry */}
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="panel-title flex items-center gap-3">
          <span>{cfg.title}</span>
          {sel === 'new' && <span className="font-normal text-slate-600">— New record</span>}
          {rec && <><span className="font-mono font-normal text-slate-600">{cfg.code?.(rec)}</span><span className="font-normal text-slate-700 truncate">{cfg.label(rec)}</span><Badge s={cfg.status?.(rec) ?? (cfg.isActive(rec) ? 'Active' : 'inactive')} /></>}
          {dirty && <span className="ml-auto rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 animate-fade">● Unsaved changes</span>}
        </div>
        {sel === null ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-slate-500 text-[13px] p-6 text-center animate-fade"><div className="h-11 w-11 rounded-full bg-desk-panel border border-line flex items-center justify-center"><Search size={18} className="text-slate-400" /></div>Select a record from the list, or click <b className="text-ink">New</b> (Ctrl+N) to add one.</div>
        ) : (<>
          <div className="tabbar" role="tablist">{visibleTabs.map(({ t, i }) => <button key={t.name} role="tab" aria-selected={cur === t} onClick={() => setTab(i)} className={cur === t ? 'tab-on' : 'tab-off'}>{t.name}{t.fields?.some((d) => errs[d.k]) && <span className="text-red-600"> •</span>}</button>)}</div>
          <div ref={formRef} onKeyDown={onFormKey} key={cur.name} className="flex-1 overflow-y-auto p-5 animate-fade">
            {cur.render ? cur.render(rec, () => rec && load(rec.id)) : (
              <div className="grid grid-cols-2 gap-x-5 gap-y-4 max-w-5xl">
                {cur.fields!.map((d) => {
                  const same = !!d.sameAs && form[d.sameAs.flag] === '1'
                  const dis = d.type === 'readonly' || locked.includes(d.k) || (d.lockOnEdit && sel !== 'new') || same
                  const err = errs[d.k]
                  const cls = `input ${err ? 'input-err' : ''}`
                  const val = form[d.k] ?? ''
                  const clearErr = () => setErrs((e) => { const n = { ...e }; delete n[d.k]; return n })
                  const set = (v: string) => { setForm((f) => ({ ...f, [d.k]: v })); if (err) clearErr() }
                  // rule fields: shared typing / paste / blur behaviour (src/renderer/ruleInput.ts)
                  const rp = d.rule ? ruleProps({ rule: d.rule, label: d.label, value: val, hasErr: !!err, setValue: (v) => setForm((f) => ({ ...f, [d.k]: v })), setErr: (m) => (m ? setErrs((e) => ({ ...e, [d.k]: m })) : clearErr()) }) : null
                  const list = d.optsFrom ? opts[d.k] ?? [] : (d.opts ?? []).map((o) => (Array.isArray(o) ? o : [o, o]) as [string, string])
                  const id = `f-${cfg.key}-${d.k}`
                  return (
                    <React.Fragment key={d.k}>
                    {d.section && <div className="col-span-2 flex items-center gap-3 pt-1 text-[11px] font-bold uppercase tracking-wider text-brand-700">{d.section}<span className="h-px flex-1 bg-slate-200" /></div>}
                    <div className={d.span === 2 ? 'col-span-2' : ''}>
                      <label htmlFor={id} className="label">{d.label}{(d.req || (d.reqNew && sel === 'new')) && <span className="text-red-600"> *</span>}</label>
                      <div>
                        {d.type === 'textarea' ? <textarea id={id} className={cls} rows={d.rows ?? 3} value={val} readOnly={dis} maxLength={d.max} onChange={(e) => set(e.target.value)} />
                          : d.type === 'select' ? <select id={id} className={cls} value={val} disabled={dis} onChange={(e) => set(e.target.value)}><option value="">— Select —</option>{list.map(([v, l]) => <option key={v} value={v}>{l}</option>)}{val && !list.some(([v]) => v === val) && <option value={val}>{val}</option>}</select>
                          : d.type === 'money' ? <input id={id} className={cls + ' text-right'} inputMode="decimal" placeholder="0.00" value={val} readOnly={dis} onChange={(e) => /^[\d,]*\.?\d{0,2}$/.test(e.target.value) && set(e.target.value)} />
                          : d.type === 'aadhaar' ? <input id={id} className={cls} inputMode="numeric" autoComplete="off" aria-invalid={!!err} placeholder={!rec ? '12-digit Aadhaar' : !rec.aadhaar_last4 ? 'Not recorded — enter the 12-digit Aadhaar' : rec.aadhaar_verified ? `XXXX XXXX ${rec.aadhaar_last4} (type to replace)` : `XXXX XXXX ${rec.aadhaar_last4} — re-enter the full number to enable duplicate checks`} value={val} onChange={rp!.onChange} onPaste={rp!.onPaste} onBlur={rp!.onBlur} />
                          : d.rule ? <input id={id} {...rp} className={`${cls} ${same ? 'bg-slate-50 text-slate-600' : ''}`} value={val} readOnly={dis} />
                          : <input id={id} type={d.type === 'date' ? 'date' : 'text'} className={`${cls} ${d.upper ? 'uppercase' : ''}`} value={val} readOnly={dis} maxLength={d.max} inputMode={d.numeric || d.digits ? 'numeric' : undefined} onChange={(e) => {
                            if (d.digits && /\D/.test(e.target.value)) return setErrs((x) => ({ ...x, [d.k]: `${d.label}: only digits 0–9 are allowed.` }))
                            set(e.target.value)
                          }} />}
                        {err ? <div className="text-[11px] text-red-600 mt-1 animate-fade" role="alert">{err}</div> : d.hint && <div className="text-[11px] text-slate-400 mt-1">{d.hint}</div>}
                        {d.sameAs && <label className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none hover:text-slate-900">
                          <input type="checkbox" id={`${id}-same`} checked={same} onChange={(e) => { const on = e.target.checked; setForm((f) => ({ ...f, [d.sameAs!.flag]: on ? '1' : '' })); if (on) clearErr() }} /> {d.sameAs.label}
                        </label>}
                      </div>
                    </div>
                    </React.Fragment>)
                })}
              </div>)}
          </div>
          <div className="flex items-center gap-2 px-5 py-3 border-t border-line bg-desk-panel">
            <button className="btn-ghost" onClick={startNew}><Plus size={13} /> New</button>
            <button className="btn-primary" onClick={save} title="Ctrl+S"><Save size={13} /> {sel === 'new' ? 'Save' : 'Update'}</button>
            <button className="btn-ghost" onClick={cancel} disabled={!dirty && sel !== 'new'}><Undo2 size={13} /> Cancel</button>
            {cfg.deactivate && rec && (cfg.isActive(rec) ? <button className="btn-danger-soft" onClick={toggle}><Power size={13} /> {cfg.deactivate.label}</button>
              : cfg.deactivate.reactivate && <button className="btn-ghost" onClick={toggle}><Power size={13} /> {cfg.deactivate.reLabel ?? 'Activate'}</button>)}
            <span className="flex-1" />
            <button className="btn-ghost" onClick={close} title="Esc"><X size={13} /> Close</button>
          </div>
        </>)}
      </div>
    </div>
  )
}

/** read-only label/value grid in the same style as the form */
export function InfoGrid({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <div className="grid grid-cols-2 gap-x-5 gap-y-4 max-w-5xl">
      {items.map(([k, v]) => <div key={k}><span className="label">{k}</span><div className="input h-auto min-h-9 py-2 bg-desk-panel hover:border-slate-300/80 whitespace-pre-line">{v === '' || v == null ? '—' : v}</div></div>)}
    </div>
  )
}
