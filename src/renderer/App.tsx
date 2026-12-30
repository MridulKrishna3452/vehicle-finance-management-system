import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Users, Car, CalendarClock, IndianRupee, BookOpen, FileBarChart, Landmark, UserCheck, FileUp, FolderTree, BookText,
  LayoutGrid, Building2, LogOut, UserPlus, FilePlus2, Receipt, ArrowLeftRight, NotebookPen, AlertTriangle, Scale, TrendingUp, PieChart, FileSearch,
  Info, Keyboard, FolderOpen, LayoutDashboard, Database, CalendarRange, Search, History, Bell, PanelLeftClose, PanelLeftOpen, ChevronRight, CarFront, User, Sun, Moon, ArrowRightLeft, HandCoins, IdCard,
} from 'lucide-react'
import { UIProvider, Modal } from './ui'
import { call, fdate, fmt, maskAadhaar } from './api'
import { applyTheme, loadTheme, savedTheme, storeTheme, type Theme } from './theme'
import Masters from './pages/Masters'
import Vehicles from './pages/Vehicles'
import Emi from './pages/Emi'
import EmiReceipt from './pages/Payments'
import CashBook from './pages/CashBook'
import Reports from './pages/Reports'
import Settings from './pages/Settings'
import Accounts from './pages/Accounts'
import Import from './pages/Import'
import Dashboard from './pages/Dashboard'
import DataManagement from './pages/DataManagement'
import { OtherTransaction, SettlementEntry } from './pages/FinancierTxns'
import RcList from './pages/RcList'

const BankBook = () => <CashBook bank />
const PAGES: Record<string, (p: any) => any> = { masters: Masters, vehicles: Vehicles, emi: Emi, receipt: EmiReceipt, cash: CashBook, bank: BankBook, accounts: Accounts, reports: Reports, import: Import, settings: Settings, overview: Dashboard, data: DataManagement, other_txn: OtherTransaction, settlement: SettlementEntry, rc_list: RcList }
/** older page keys that now live inside the Masters screens */
const REDIRECT: Record<string, string> = { customers: 'customers', agents: 'agents', catalogue: 'catalogue' }

/** ribbon: the name shown in navigation (and in Recent) when it differs from the screen's own title */
type Cmd = { label: string; ribbon?: string; icon: any; page?: string; params?: any; action?: 'exit' | 'about' | 'keys' | 'dbfolder' }
const m = (cat: string) => ({ page: 'masters', params: { cat } })
const fin = (report: string) => ({ page: 'accounts', params: { tab: 'Financial Reports', report } })
export const COMMANDS: Record<string, Cmd> = {
  settings: { label: 'Company Settings', icon: Building2, page: 'settings' },
  exit: { label: 'Exit', icon: LogOut, action: 'exit' },
  masters: { label: 'All Masters', icon: LayoutGrid, page: 'masters' },
  m_customers: { label: 'Customer Master', icon: Users, ...m('customers') },
  m_agents: { label: 'Financier Master', icon: UserCheck, ...m('agents') },
  m_banks: { label: 'Bank Master', icon: Landmark, ...m('banks') },
  m_groups: { label: 'Ledger Group', icon: FolderTree, ...m('groups') },
  m_ledgers: { label: 'Ledger Account', icon: BookText, ...m('ledgers') },
  new_customer: { label: 'New Customer', icon: UserPlus, page: 'masters', params: { cat: 'customers', add: true } },
  new_agreement: { label: 'New Agreement', icon: FilePlus2, page: 'vehicles', params: { add: true } },
  new_payment: { label: 'New Payment', icon: IndianRupee, page: 'receipt' },
  t_agreements: { label: 'Agreement Listing', ribbon: 'New Agreement', icon: Car, page: 'vehicles' },
  t_emi: { label: 'EMI Management', ribbon: 'Agreement Listing', icon: CalendarClock, page: 'emi' },
  t_receipt: { label: 'EMI Receipt', icon: Receipt, page: 'receipt' },
  t_cash: { label: 'Cash Entry', icon: BookOpen, page: 'cash', params: { add: true } },
  t_bank: { label: 'Bank Entry', icon: Landmark, page: 'bank', params: { add: true } },
  t_transfer: { label: 'Fund Transfer', icon: ArrowLeftRight, page: 'accounts', params: { tab: 'Journal Entries', xfer: true } },
  t_journal: { label: 'Journal Voucher', icon: NotebookPen, page: 'accounts', params: { tab: 'Journal Entries', journal: true } },
  t_other: { label: 'Other Transaction', icon: ArrowRightLeft, page: 'other_txn' },
  t_settle: { label: 'Settlement Entry', icon: HandCoins, page: 'settlement' },
  r_statements: { label: 'Financial Ledger', icon: FileBarChart, page: 'reports' },
  r_rc: { label: 'RC List', icon: IdCard, page: 'rc_list' },
  r_cashbook: { label: 'Cash Book', icon: BookOpen, page: 'cash' },
  r_bankbook: { label: 'Bank Book', icon: Landmark, page: 'bank' },
  r_ledger: { label: 'Ledger Report', icon: FileSearch, ...fin('ledger') },
  r_trial: { label: 'Trial Balance', icon: Scale, ...fin('trial') },
  r_pl: { label: 'Profit & Loss', icon: TrendingUp, ...fin('pl') },
  r_bs: { label: 'Balance Sheet', icon: PieChart, ...fin('bs') },
  a_journals: { label: 'Journal Register', icon: NotebookPen, page: 'accounts', params: { tab: 'Journal Entries' } },
  q_overview: { label: 'Dashboard', icon: LayoutDashboard, page: 'overview' },
  u_import: { label: 'Import Data', icon: FileUp, page: 'import' },
  u_data: { label: 'Data Management', icon: Database, page: 'data' },
  h_about: { label: 'About', icon: Info, action: 'about' },
  h_keys: { label: 'Keyboard Shortcuts', icon: Keyboard, action: 'keys' },
  h_db: { label: 'Data Folder', icon: FolderOpen, action: 'dbfolder' },
}

/** sidebar, grouped by area. Screens no longer listed here (Bank Master, Ledger Group, Ledger Account, Cash / Bank
 *  Entry, Fund Transfer, Journal Voucher, the Accounts section, Data Management) still exist with all their records:
 *  they stay in COMMANDS, so Recent and links from other screens keep working. */
const NAV: [string, string[]][] = [
  ['Overview', ['q_overview']],
  // All Masters stays a screen (and in Recent) but is no longer listed here
  ['Masters', ['m_customers', 'm_agents']],
  ['Transactions', ['t_agreements', 't_emi', 't_receipt', 't_other', 't_settle']],
  ['Reports', ['r_statements', 'r_rc']],
  // Data Management stays a screen (and in Recent) but is no longer listed here
  ['Utilities', ['u_import', 'settings']],
]
const GROUP_OF: Record<string, string> = Object.fromEntries(NAV.flatMap(([g, ids]) => ids.map((id) => [id, g])))
const rlabel = (id: string) => COMMANDS[id].ribbon ?? COMMANDS[id].label

// ===== Recent: the last 10 screens visited, newest first; saved to a file by the main process at every visit =====
const RECENT_MAX = 10
/** the Create buttons open a screen; Recent lists that screen rather than the button */
const SCREEN_OF: Record<string, string> = { new_customer: 'm_customers', new_agreement: 't_agreements', new_payment: 't_receipt' }
const isScreen = (id: string) => !!COMMANDS[id]?.page
/** newest first, no duplicates, only known screens, at most 10 */
const tidy = (ids: string[]) => [...new Set(ids.map((x) => SCREEN_OF[x] ?? x).filter(isScreen))].slice(0, RECENT_MAX)
const saveRecent = (ids: string[]) => { call('app:recentSet', { ids }).catch(() => undefined) }

const fy = () => { const d = new Date(); const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-${String(y + 1).slice(2)}` }
const matches = (id: string, page: string, params: any) => { const c = COMMANDS[id]; return c.page === page && (c.params?.cat ?? null) === (params?.cat ?? null) && (c.params?.report ?? null) === (params?.report ?? null) }
const SIDEBAR_KEY = 'vfm.sidebarCollapsed'

export default function App() {
  const [st, setSt] = useState<{ page: string; params: any; n: number; cmd: string }>({ page: 'overview', params: null, n: 0, cmd: 'q_overview' })
  const [dlg, setDlg] = useState<'about' | 'keys' | null>(null)
  const [db, setDb] = useState<{ ok: boolean; path?: string }>({ ok: false })
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(SIDEBAR_KEY) === '1' || window.innerWidth < 1200)
  useEffect(() => { call<string>('app:dbPath').then((p) => setDb({ ok: true, path: p })).catch(() => setDb({ ok: false })) }, [])
  useEffect(() => { try { localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0') } catch { /* preference only */ } }, [collapsed])
  const [theme, setTheme] = useState<Theme>(savedTheme)
  // the saved file wins after a restart (localStorage is only the fast first-paint copy)
  useEffect(() => { loadTheme().then((t) => { setTheme(t); applyTheme(t) }).catch(() => undefined) }, [])
  const toggleTheme = () => {
    const t: Theme = theme === 'dark' ? 'light' : 'dark'
    setTheme(t); applyTheme(t, true); storeTheme(t).catch(() => undefined)
  }

  const [recent, setRecent] = useState<string[]>([])
  const recentLoaded = useRef(false)
  // screens visited before the saved list finished loading go in front of it
  useEffect(() => { call<string[]>('app:recentGet').then((saved) => { recentLoaded.current = true; setRecent((r) => tidy([...r, ...saved])) }).catch(() => { recentLoaded.current = true }) }, [])
  useEffect(() => { if (recentLoaded.current) saveRecent(recent) }, [recent])
  const go = (page: string, params: any, cmd: string) => {
    setSt((s) => ({ page, params: params ? { ...params } : null, n: s.n + 1, cmd }))
    if (cmd) setRecent((r) => tidy([cmd, ...r]))
  }
  const nav = (page: string, params?: any) => {
    if (REDIRECT[page]) { const p = params ?? {}; return go('masters', { cat: REDIRECT[page], add: p.add, id: p.view ?? p.id }, 'm_' + REDIRECT[page]) }
    go(page, params, Object.keys(COMMANDS).find((k) => matches(k, page, params)) ?? '')
  }
  const run = (id: string) => {
    const c = COMMANDS[id]
    if (c.action === 'exit') return window.close()
    if (c.action === 'dbfolder') return void call('app:showDb').catch(() => undefined)
    if (c.action) return setDlg(c.action as 'about' | 'keys')
    go(c.page!, c.params, id)
  }
  const Page = PAGES[st.page] ?? Masters
  const navId = SCREEN_OF[st.cmd] ?? st.cmd
  const group = GROUP_OF[navId]

  return (
    <UIProvider nav={nav} params={st.params}>
      <div className="flex h-full">
        {/* ---------- sidebar ---------- */}
        <aside className={`shrink-0 flex flex-col bg-surface border-r border-line select-none transition-[width] duration-200 ${collapsed ? 'w-[64px]' : 'w-[244px]'}`} aria-label="Main navigation">
          <div className={`h-14 flex items-center gap-2.5 border-b border-line shrink-0 ${collapsed ? 'justify-center px-0' : 'px-4'}`}>
            <div className="h-8 w-8 rounded-lg bg-brand-600 text-white flex items-center justify-center shadow-sm shrink-0"><CarFront size={17} strokeWidth={2} /></div>
            {!collapsed && <div className="leading-tight min-w-0"><div className="text-[13.5px] font-semibold text-ink truncate">Vehicle Finance</div><div className="text-[11px] text-slate-500">Manager</div></div>}
          </div>
          <nav className="flex-1 overflow-y-auto overflow-x-hidden px-2.5 py-3 space-y-4" id="sidebar">
            {NAV.map(([g, ids]) => (
              <div key={g}>
                {collapsed ? <div className="mx-2 mb-1.5 border-t border-line first:hidden" /> : <div className="nav-group" role="heading" aria-level={2}>{g}</div>}
                <div className="space-y-0.5">{ids.map((id) => {
                  const C = COMMANDS[id], I = C.icon, on = navId === id
                  return <button key={id} onClick={() => run(id)} title={collapsed ? rlabel(id) : undefined} aria-current={on ? 'page' : undefined}
                    className={`nav-item ${on ? 'on' : ''} ${collapsed ? 'justify-center px-0' : ''}`}>
                    <I size={16} strokeWidth={1.8} className={`shrink-0 ${on ? 'text-brand-600' : 'text-slate-400'}`} />{!collapsed && <span className="truncate">{rlabel(id)}</span>}</button>
                })}</div>
              </div>))}
          </nav>
          <div className={`border-t border-line p-2.5 shrink-0 ${collapsed ? 'space-y-1' : ''}`}>
            <div className={`flex ${collapsed ? 'flex-col items-center gap-1' : 'items-center gap-1'}`}>
              {(['h_keys', 'h_about', 'h_db', 'exit'] as const).map((id) => { const I = COMMANDS[id].icon; return <button key={id} onClick={() => run(id)} title={COMMANDS[id].label} aria-label={COMMANDS[id].label} className="h-8 w-8 rounded-md flex items-center justify-center text-slate-400 hover:text-ink hover:bg-slate-100"><I size={15} /></button> })}
              <button onClick={() => setCollapsed((c) => !c)} title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} className={`h-8 w-8 rounded-md flex items-center justify-center text-slate-400 hover:text-ink hover:bg-slate-100 ${collapsed ? '' : 'ml-auto'}`}>
                {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}</button>
            </div>
            {!collapsed && <div className="mt-1.5 px-1 flex items-center gap-1.5 text-[11px] text-slate-500" title={db.path}>
              <span className={`h-1.5 w-1.5 rounded-full ${db.ok ? 'bg-emerald-500' : 'bg-red-500'}`} />{db.ok ? 'Database connected' : 'Database not connected'} · Offline · v1.0.0</div>}
          </div>
        </aside>

        {/* ---------- header + workspace ---------- */}
        <div className="flex-1 min-w-0 flex flex-col">
          <header className="h-14 shrink-0 bg-surface border-b border-line flex items-center gap-3 px-5 relative z-20">
            <div className="flex items-center gap-1.5 text-[13px] min-w-0" aria-label="Breadcrumb">
              {group && <><span className="text-slate-500 shrink-0">{group}</span><ChevronRight size={14} className="text-slate-300 shrink-0" /></>}
              <span className="font-semibold text-ink truncate" id="page-title">{COMMANDS[navId] ? rlabel(navId) : COMMANDS[st.cmd]?.label ?? 'Workspace'}</span>
            </div>
            <GlobalSearch onOpenAgreement={(id) => go('vehicles', { agreement_id: id }, 't_agreements')} onOpenCustomer={(id) => nav('customers', { view: id })} />
            <div className="flex items-center gap-1.5 shrink-0">
              <RecentMenu recent={recent} run={run} />
              <Alerts bump={st.n} openAgreement={(id) => go('emi', { agreement_id: id }, 't_emi')} />
              <span className="hidden lg:flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-line bg-desk-panel text-[12px] text-slate-600" title="Financial year (April to March)"><CalendarRange size={13} className="text-slate-400" /> FY {fy()}</span>
              <button id="theme-toggle" onClick={toggleTheme} className="btn-icon" aria-pressed={theme === 'dark'}
                title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
                {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}</button>
            </div>
          </header>
          <main className="flex-1 min-h-0 overflow-y-auto">
            <div key={st.page + (st.params ? st.n : '')} className="h-full px-6 py-5 animate-rise"><Page /></div>
          </main>
        </div>
      </div>
      {dlg === 'about' && <Modal title="About" onClose={() => setDlg(null)} width="max-w-md" footer={<button className="btn-primary" onClick={() => setDlg(null)}>OK</button>}>
        <p className="font-semibold">Vehicle Finance Manager v1.0.0</p><p className="text-slate-600 mt-1">Offline vehicle finance and accounting. All data is stored on this computer.</p>
        <p className="text-slate-600 mt-2 break-all"><span className="font-semibold">Database:</span> {db.path ?? '—'}</p></Modal>}
      {dlg === 'keys' && <Modal title="Keyboard Shortcuts" onClose={() => setDlg(null)} width="max-w-md" footer={<button className="btn-primary" onClick={() => setDlg(null)}>OK</button>}>
        <table className="w-full no-hover"><tbody>{[['Ctrl + K', 'Search customers and agreements'], ['Ctrl + S', 'Save the open record'], ['Ctrl + N', 'New record (master screens)'], ['Ctrl + F', 'Focus the record search'], ['Enter', 'Move to the next field (not in multi-line notes)'], ['Tab / Shift + Tab', 'Next / previous field'], ['↑ / ↓', 'Move through the record list'], ['Esc', 'Close dialog, or close the master screen']].map(([k, v]) => <tr key={k}><td className="td font-mono whitespace-nowrap text-[12px]">{k}</td><td className="td">{v}</td></tr>)}</tbody></table></Modal>}
    </UIProvider>
  )
}

/** header: Recent screens (last 10 visited, newest first) */
function RecentMenu({ recent, run }: { recent: string[]; run: (id: string) => void }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { const f = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }; window.addEventListener('mousedown', f); return () => window.removeEventListener('mousedown', f) }, [])
  return (
    <div className="relative" ref={ref}>
      <button id="recent-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={`btn-ghost btn-sm ${open ? 'bg-desk-panel' : ''}`}><History size={14} className="text-slate-500" /> Recent</button>
      {open && <div id="recent-menu" className="absolute right-0 top-10 w-64 rounded-xl border border-line bg-surface shadow-pop p-1.5 animate-pop" role="menu">
        <div className="px-2.5 pt-1.5 pb-1 eyebrow">Recently visited</div>
        {recent.map((id) => { const I = COMMANDS[id].icon; return (
          <button key={id} role="menuitem" onClick={() => { setOpen(false); run(id) }} className="w-full flex items-center gap-2.5 h-8 px-2.5 rounded-md text-[13px] text-ink hover:bg-desk-panel text-left">
            <I size={15} className="text-slate-400 shrink-0" /><span className="truncate flex-1">{rlabel(id)}</span><span className="text-[11px] text-slate-400">{GROUP_OF[id]}</span></button>) })}
        {!recent.length && <div className="px-2.5 py-3 text-[12.5px] text-slate-500">Screens you open will appear here.</div>}
      </div>}
    </div>
  )
}

/** header: overdue EMI alert (real count from the EMI schedule); the list opens each agreement in Agreement Listing */
function Alerts({ bump, openAgreement }: { bump: number; openAgreement: (agreementId: number) => void }) {
  const [o, setO] = useState<{ n: number; amt: number } | null>(null)
  const [open, setOpen] = useState(false)
  const [list, setList] = useState<any[] | null>(null)
  const last = useRef(0)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (Date.now() - last.current < 60_000 && o) return // at most once a minute
    last.current = Date.now()
    call<any>('dashboard:get').then((d) => setO({ n: d.overdue_emis, amt: d.overdue_amount })).catch(() => undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bump])
  useEffect(() => { const f = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }; window.addEventListener('mousedown', f); return () => window.removeEventListener('mousedown', f) }, [])
  const toggle = () => {
    if (!open) call<any[]>('emi:list', { status: 'Overdue' }).then(setList).catch(() => setList([]))
    setOpen((x) => !x)
  }
  const n = o?.n ?? 0
  return (
    <div className="relative" ref={ref}>
      <button id="alerts-btn" onClick={toggle} aria-expanded={open} className="relative btn-icon" title={n ? `${n} overdue EMI${n === 1 ? '' : 's'} · ${fmt(o!.amt)}` : 'No overdue EMIs'} aria-label="Overdue EMI alerts">
        <Bell size={15} />{n > 0 && <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-white text-[10px] font-semibold leading-4 text-center">{n > 99 ? '99+' : n}</span>}
      </button>
      {open && <div id="alerts-menu" className="absolute right-0 top-10 w-80 rounded-xl border border-line bg-surface shadow-pop p-1.5 animate-pop max-h-[420px] overflow-y-auto" role="menu">
        <div className="px-2.5 pt-1.5 pb-1 eyebrow">Overdue EMIs</div>
        {list === null && <div className="px-2.5 py-3 text-[12.5px] text-slate-500">Loading…</div>}
        {list?.length === 0 && <div className="px-2.5 py-3 text-[12.5px] text-slate-500">No overdue EMIs.</div>}
        {list?.slice(0, 12).map((e) => (
          <button key={e.id} role="menuitem" onClick={() => { setOpen(false); openAgreement(e.agreement_id) }} className="w-full flex items-center gap-3 px-2.5 py-2 rounded-md text-left hover:bg-desk-panel">
            <div className="min-w-0 flex-1"><div className="text-[13px] font-medium text-ink truncate">{e.customer_name}</div><div className="text-[12px] text-slate-500 truncate">{e.reg_no} · EMI {e.emi_no} · due {fdate(e.due_date)}</div></div>
            <span className="text-[12.5px] font-medium text-red-600 tabular-nums shrink-0">{fmt(e.remaining)}</span></button>))}
        {(list?.length ?? 0) > 12 && <div className="px-2.5 py-2 text-[12px] text-slate-500">and {list!.length - 12} more</div>}
      </div>}
    </div>
  )
}

/** header: one search box for customers (name, mobile, Aadhaar last 4) and agreements (file no., registration, chassis) */
function GlobalSearch({ onOpenAgreement, onOpenCustomer }: { onOpenAgreement: (id: number) => void; onOpenCustomer: (id: number) => void }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [res, setRes] = useState<{ c: any[]; a: any[] }>({ c: [], a: [] })
  const [hi, setHi] = useState(0)
  const box = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), seq = useRef(0)
  useEffect(() => {
    const term = q.trim(); if (!term) { setRes({ c: [], a: [] }); return }
    const my = ++seq.current
    const t = setTimeout(async () => {
      try {
        const [c, a] = await Promise.all([call<any[]>('customers:list', { search: term }), call<any[]>('vehicles:list', { search: term })])
        if (my === seq.current) { setRes({ c: c.slice(0, 5), a: a.filter((x) => x.agreement_id).slice(0, 6) }); setHi(0) }
      } catch { /* keep the previous results */ }
    }, 200)
    return () => clearTimeout(t)
  }, [q])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); input.current?.focus(); setOpen(true) } }
    const out = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('keydown', k); window.addEventListener('mousedown', out)
    return () => { window.removeEventListener('keydown', k); window.removeEventListener('mousedown', out) }
  }, [])
  const items = useMemo(() => [...res.a.map((x) => ({ kind: 'a' as const, x })), ...res.c.map((x) => ({ kind: 'c' as const, x }))], [res])
  const pick = (i: number) => { const it = items[i]; if (!it) return; setOpen(false); setQ(''); input.current?.blur(); it.kind === 'a' ? onOpenAgreement(it.x.agreement_id) : onOpenCustomer(it.x.id) }
  const fileLbl = (x: any) => (x.file_no != null ? 'MK ' + String(x.file_no).padStart(4, '0') : x.agreement_no)
  return (
    <div className="relative flex-1 max-w-[480px] mx-auto" ref={box}>
      <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
      <input ref={input} id="global-search" className="input h-9 pl-9 pr-14 bg-desk-panel hover:bg-surface focus:bg-surface" placeholder="Search customers, file no., registration…" value={q} autoComplete="off"
        onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true) }} aria-label="Search customers and agreements" aria-expanded={open && !!q.trim()} aria-controls="global-search-list"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(items.length - 1, h + 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)) }
          else if (e.key === 'Enter') { e.preventDefault(); pick(hi) }
          else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); input.current?.blur() }
        }} />
      <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10.5px] text-slate-400 border border-line rounded px-1.5 py-px bg-surface pointer-events-none">Ctrl K</kbd>
      {open && q.trim() && <div id="global-search-list" role="listbox" className="absolute left-0 right-0 top-11 rounded-xl border border-line bg-surface shadow-pop p-1.5 max-h-[420px] overflow-y-auto animate-pop">
        {res.a.length > 0 && <div className="px-2.5 pt-1.5 pb-1 eyebrow">Finance agreements</div>}
        {items.map((it, i) => (
          <React.Fragment key={it.kind + (it.kind === 'a' ? it.x.agreement_id : it.x.id)}>
            {it.kind === 'c' && i === res.a.length && <div className="px-2.5 pt-2 pb-1 eyebrow">Customers</div>}
            <button role="option" aria-selected={i === hi} onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(i) }}
              className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-md text-left ${i === hi ? 'bg-brand-50' : ''}`}>
              <div className="h-7 w-7 rounded-md bg-desk-panel border border-line flex items-center justify-center shrink-0">{it.kind === 'a' ? <Car size={14} className="text-slate-500" /> : <User size={14} className="text-slate-500" />}</div>
              {it.kind === 'a' ? <div className="min-w-0 flex-1"><div className="text-[13px] font-medium text-ink truncate"><span className="font-mono">{fileLbl(it.x)}</span> · {it.x.reg_no}</div><div className="text-[12px] text-slate-500 truncate">{it.x.customer_name} · {it.x.make_model}</div></div>
                : <div className="min-w-0 flex-1"><div className="text-[13px] font-medium text-ink truncate">{it.x.name}</div><div className="text-[12px] text-slate-500 truncate">{[it.x.customer_code, it.x.mobile, it.x.aadhaar_last4 && 'Aadhaar ' + maskAadhaar(it.x.aadhaar_last4)].filter(Boolean).join(' · ')}</div></div>}
              {it.kind === 'a' && <span className="text-[12px] text-slate-500 tabular-nums shrink-0">{fmt(it.x.outstanding)}</span>}
            </button>
          </React.Fragment>))}
        {!items.length && <div className="px-3 py-4 text-[13px] text-slate-500">No customer or agreement matches “{q.trim()}”.</div>}
      </div>}
    </div>
  )
}
