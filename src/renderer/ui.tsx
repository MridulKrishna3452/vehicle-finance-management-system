import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { X, CheckCircle2, AlertCircle, Inbox, Search } from 'lucide-react'
import { ApiError } from './api'

type Toast = { id: number; msg: string; kind: 'ok' | 'err' }
type ConfirmOpts = { title: string; message: string; confirmText?: string; danger?: boolean }
type Nav = (page: string, params?: any) => void
type Ctx = { toast: (m: string, k?: 'ok' | 'err') => void; confirm: (o: ConfirmOpts) => Promise<boolean>; nav: Nav; params: any; bump: number; refresh: () => void }
const UICtx = createContext<Ctx>(null as any)
export const useUI = () => useContext(UICtx)

export function UIProvider({ children, nav, params }: { children: React.ReactNode; nav: Nav; params: any }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const [conf, setConf] = useState<(ConfirmOpts & { res: (v: boolean) => void }) | null>(null)
  const [bump, setBump] = useState(0)
  const toast = useCallback((msg: string, kind: 'ok' | 'err' = 'ok') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, msg, kind }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'err' ? 6000 : 3000)
  }, [])
  const confirm = useCallback((o: ConfirmOpts) => new Promise<boolean>((res) => setConf({ ...o, res })), [])
  const refresh = useCallback(() => setBump((b) => b + 1), [])
  return (
    <UICtx.Provider value={{ toast, confirm, nav, params, bump, refresh }}>
      {children}
      <div className="fixed top-4 right-4 z-[100] space-y-2 w-[340px]" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`flex items-start gap-2.5 rounded-xl border bg-surface px-3.5 py-3 shadow-pop text-[13px] text-ink animate-slidein ${t.kind === 'ok' ? 'border-emerald-200' : 'border-red-200'}`}>
            {t.kind === 'ok' ? <CheckCircle2 size={17} className="mt-px shrink-0 text-emerald-600" /> : <AlertCircle size={17} className="mt-px shrink-0 text-red-600" />}
            <span className="leading-snug">{t.msg}</span>
          </div>
        ))}
      </div>
      {conf && (
        <Modal title={conf.title} onClose={() => { conf.res(false); setConf(null) }} width="max-w-md"
          footer={<>
            <button className="btn-ghost" onClick={() => { conf.res(false); setConf(null) }}>Cancel</button>
            <button className={conf.danger ? 'btn-danger' : 'btn-primary'} autoFocus onClick={() => { conf.res(true); setConf(null) }}>{conf.confirmText ?? 'Confirm'}</button>
          </>}>
          <p className="text-slate-600 leading-relaxed">{conf.message}</p>
        </Modal>
      )}
    </UICtx.Provider>
  )
}

/** Run an API action; if the backend asks for confirmation (CONFIRM:...), ask the user and retry with confirm=true. */
export function useAction() {
  const { toast, confirm } = useUI()
  return useCallback(async <T,>(fn: (confirmed: boolean) => Promise<T>): Promise<T | undefined> => {
    try { return await fn(false) } catch (e: any) {
      const m = String(e?.message ?? e)
      if (m.startsWith('CONFIRM:')) {
        if (await confirm({ title: 'Please confirm', message: m.slice(8) })) {
          try { return await fn(true) } catch (e2: any) { toast(String(e2.message).replace(/^CONFIRM:/, ''), 'err') }
        }
        return undefined
      }
      toast(e instanceof ApiError ? m : 'Something went wrong: ' + m, 'err')
      return undefined
    }
  }, [toast, confirm])
}

export function Modal({ title, onClose, children, footer, width = 'max-w-2xl' }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; width?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-scrim/40 dark:bg-scrim/60 backdrop-blur-[2px] p-6 animate-fade">
      <div className={`bg-surface rounded-2xl shadow-pop border border-line w-full ${width} max-h-[calc(100vh-48px)] flex flex-col animate-pop`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="flex items-center justify-between px-6 h-14 border-b border-line shrink-0">
          <h3 className="text-[16px] font-semibold text-ink">{title}</h3>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:text-ink hover:bg-slate-100" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="px-6 py-5 overflow-y-auto">{children}</div>
        {footer && <div className="px-6 py-3.5 border-t border-line flex justify-end gap-2 bg-desk-panel rounded-b-2xl shrink-0">{footer}</div>}
      </div>
    </div>
  )
}

export function Field({ label, children, span = 1, hint, err }: { label: string; children: React.ReactNode; span?: number; hint?: string; err?: string | null }) {
  return (
    <div style={{ gridColumn: `span ${span} / span ${span}` }}>
      <label className="label">{label}</label>
      {children}
      {err ? <p className="text-[12px] text-red-600 mt-1.5 flex items-center gap-1" role="alert"><AlertCircle size={12} className="shrink-0" />{err}</p> : hint && <p className="text-[12px] text-slate-500 mt-1.5">{hint}</p>}
    </div>
  )
}

/** page title (24px) with a one-line description and the page's actions on the right */
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-4 mb-5">
      <div className="min-w-0"><h1 className="text-[24px] leading-tight font-semibold tracking-[-0.01em] text-ink">{title}</h1>{subtitle && <p className="text-[13px] text-slate-500 mt-1">{subtitle}</p>}</div>
      <div className="flex gap-2 shrink-0">{actions}</div>
    </div>
  )
}

// status colours: green = done / active, amber = pending / partial, red = overdue / failed, blue = informational
const BADGE: Record<string, string> = {
  Paid: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15', Closed: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15', valid: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15',
  Active: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15', active: 'bg-emerald-50 text-emerald-700 ring-emerald-600/15',
  Pending: 'bg-amber-50 text-amber-700 ring-amber-600/20', 'Partially Paid': 'bg-amber-50 text-amber-700 ring-amber-600/20',
  Overdue: 'bg-red-50 text-red-700 ring-red-600/15', Defaulted: 'bg-red-50 text-red-700 ring-red-600/15',
  inactive: 'bg-slate-100 text-slate-500 ring-slate-500/15', archived: 'bg-slate-100 text-slate-500 ring-slate-500/15', void: 'bg-slate-100 text-slate-500 ring-slate-500/15 line-through',
}
const DOT: Record<string, string> = { emerald: 'bg-emerald-500', amber: 'bg-amber-500', red: 'bg-red-500', slate: 'bg-slate-400', blue: 'bg-brand-500' }
export const Badge = ({ s }: { s: string }) => {
  const cls = BADGE[s] ?? 'bg-brand-50 text-brand-700 ring-brand-600/15'
  const dot = DOT[/emerald|amber|red|slate/.exec(cls)?.[0] ?? 'blue']
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium ring-1 ring-inset whitespace-nowrap ${cls}`}><span className={`h-1.5 w-1.5 rounded-full ${dot}`} />{s === 'valid' ? 'Valid' : s === 'void' ? 'Voided' : s}</span>
}

export const Empty = ({ text }: { text: string }) => (
  <div className="flex flex-col items-center justify-center gap-2 text-center text-slate-500 py-12 text-[13px]">
    <div className="h-10 w-10 rounded-full bg-desk-panel border border-line flex items-center justify-center"><Inbox size={18} className="text-slate-400" /></div>{text}
  </div>
)

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative w-full max-w-xs">
      <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
      <input className="input pl-9" placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  )
}

/** a table header cell; money / count columns (named by the header text) are right-aligned like their values */
const NUM_HEAD = /amount|^finance$|paid|balance|debit|credit|outstanding|total|fee|received|payable|closing|opening|value|interest|charges|collected|disbursed|plus|minus|^dr$|^cr$|^emi$|records|^active$|count|due \(₹\)|rate/i
export const isNumHead = (h: string) => NUM_HEAD.test(h) && !/date|no\.?$|#|status|mode/i.test(h)
export const Th = ({ h, className = '' }: { h: string; className?: string }) => <th className={`th ${isNumHead(h) ? 'num' : ''} ${className}`}>{h}</th>

/** debounce a value */
export function useDebounced<T>(v: T, ms = 250) {
  const [d, setD] = useState(v)
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t) }, [v, ms])
  return d
}

/** load data via an async fn; reloads when deps or global bump change */
export function useLoad<T>(fn: () => Promise<T>, deps: any[]) {
  const { bump, toast } = useUI()
  const [data, setData] = useState<T | undefined>()
  const [loading, setLoading] = useState(true)
  const seq = useRef(0)
  const reload = useCallback(() => {
    const my = ++seq.current
    setLoading(true)
    fn().then((d) => { if (my === seq.current) setData(d) }).catch((e) => toast(String(e.message), 'err')).finally(() => { if (my === seq.current) setLoading(false) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)
  useEffect(() => { reload() }, [reload, bump])
  return { data, loading, reload }
}

/** Money text input (rupees, 2dp) */
export function MoneyInput({ value, onChange, ...rest }: { value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return <input {...rest} className="input text-right tabular-nums" inputMode="decimal" placeholder="0.00" value={value} onChange={(e) => /^[\d,]*\.?\d{0,2}$/.test(e.target.value) && onChange(e.target.value)} />
}
