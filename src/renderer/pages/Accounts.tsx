import { useEffect, useState } from 'react'
import { Plus, Pencil, Power, ArrowLeftRight, Eye, Undo2, FileText } from 'lucide-react'
import { addDays, call, fdate, fmt, fromPaise, toPaise, today } from '../api'
import { Badge, Empty, Field, Modal, MoneyInput, PageHeader, SearchBox, useAction, useDebounced, useLoad, useUI, Th } from '../ui'
import { DocModal, GenericDoc } from '../docs'
import { genericPdf } from '../pdf'
import { bsSpec, ledgerSpec, plSpec, trialSpec } from '../specs'

const TABS = ['Ledgers', 'Ledger Groups', 'Journal Entries', 'Bank Accounts', 'Financial Reports'] as const
const drcr = (n: number) => (n === 0 ? '—' : fmt(Math.abs(n)) + (n > 0 ? ' Dr' : ' Cr'))

export default function Accounts() {
  const { params } = useUI()
  const [tab, setTab] = useState<(typeof TABS)[number]>(TABS.includes(params?.tab) ? params.tab : 'Ledgers')
  return (
    <div>
      <PageHeader title="Accounts" subtitle="Double-entry ledgers, journals, bank accounts and financial statements" />
      <div className="flex border-b border-slate-200 mb-4">{TABS.map((t) => <button key={t} onClick={() => setTab(t)} className={`px-4 py-2.5 text-sm font-medium border-b-2 -mb-px ${tab === t ? 'border-brand-600 text-brand-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>{t}</button>)}</div>
      {tab === 'Ledgers' && <Ledgers />}
      {tab === 'Ledger Groups' && <Groups />}
      {tab === 'Journal Entries' && <Journal />}
      {tab === 'Bank Accounts' && <Banks />}
      {tab === 'Financial Reports' && <FinReports />}
    </div>
  )
}

export function Ledgers() {
  const { refresh, toast, params } = useUI()
  const [search, setSearch] = useState('')
  const [inactive, setInactive] = useState(false)
  const { data: rows } = useLoad(() => call<any[]>('ledgers:list', { search, includeInactive: inactive }), [search, inactive])
  const [edit, setEdit] = useState<any | null>(null)
  useEffect(() => { if (params?.add) setEdit({}) }, [params])
  const toggle = async (l: any) => { try { await call('ledgers:setStatus', { id: l.id, active: l.status !== 'active' }); refresh() } catch (e: any) { toast(e.message, 'err') } }
  return (
    <div>
      <div className="flex items-center gap-4 mb-3"><SearchBox value={search} onChange={setSearch} placeholder="Search ledger" /><label className="flex items-center gap-2 text-slate-600"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Show inactive</label>
        <button className="btn-primary ml-auto" onClick={() => setEdit({})}><Plus size={15} /> Add Ledger</button></div>
      <div className="card overflow-hidden"><table className="w-full"><thead><tr>{['Code', 'Ledger', 'Group', 'Nature', 'Opening', 'Balance', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
        <tbody>{rows?.map((l) => <tr key={l.id} className="hover:bg-slate-50"><td className="td font-mono text-xs">{l.ledger_code}</td><td className="td font-medium">{l.name} {l.system ? <span className="text-[10px] bg-slate-100 text-slate-500 rounded px-1.5 py-0.5 ml-1">SYSTEM</span> : null} {l.status === 'inactive' && <Badge s="archived" />}</td><td className="td">{l.group_name}</td><td className="td">{l.nature}</td>
          <td className="td num">{l.opening_balance ? fmt(l.opening_balance) + ' ' + l.opening_side : '—'}</td><td className="td num font-semibold">{drcr(l.balance)}</td>
          <td className="td text-right whitespace-nowrap"><button className="btn-ghost btn-sm mr-1" onClick={() => setEdit(l)}><Pencil size={13} /></button>{!l.system && <button className="btn-ghost btn-sm" onClick={() => toggle(l)}><Power size={13} /></button>}</td></tr>)}</tbody></table>
        {rows && !rows.length && <Empty text="No ledgers found" />}</div>
      {edit && <LedgerForm initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
    </div>
  )
}
function LedgerForm({ initial, onClose, onSaved }: { initial: any; onClose: () => void; onSaved: () => void }) {
  const run = useAction(); const { toast } = useUI()
  const { data: groups } = useLoad(() => call<any[]>('groups:list'), [])
  const [f, setF] = useState<any>({ name: initial.name ?? '', group_id: initial.group_id ?? '', opening_balance: fromPaise(initial.opening_balance ?? 0), opening_side: initial.opening_side ?? 'Dr', notes: initial.notes ?? '' })
  const save = async () => {
    const ob = toPaise(f.opening_balance || '0'); if (ob == null) return toast('Opening balance is not valid', 'err')
    const r = await run(() => call('ledgers:save', { ...f, id: initial.id, group_id: Number(f.group_id), opening_balance: ob })); if (r) { toast('Ledger saved'); onSaved() }
  }
  return (
    <Modal title={initial.id ? 'Edit Ledger' : 'Add Ledger'} onClose={onClose} width="max-w-xl" footer={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Save Ledger</button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Ledger name *"><input className="input" value={f.name} disabled={!!initial.system} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label="Group *"><select className="input" value={f.group_id} disabled={!!initial.system} onChange={(e) => setF({ ...f, group_id: e.target.value })}><option value="">Select…</option>{groups?.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.nature})</option>)}</select></Field>
        <Field label="Opening balance (₹)"><MoneyInput value={f.opening_balance} onChange={(v) => setF({ ...f, opening_balance: v })} /></Field>
        <Field label="Opening side"><select className="input" value={f.opening_side} onChange={(e) => setF({ ...f, opening_side: e.target.value })}><option value="Dr">Debit (Dr)</option><option value="Cr">Credit (Cr)</option></select></Field>
        <Field label="Notes" span={2}><input className="input" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <p className="col-span-2 text-xs text-slate-500">Assets and expenses normally carry debit balances; liabilities, capital and income carry credit balances. Any difference between total debit and credit openings is shown on the trial balance.</p>
      </div>
    </Modal>
  )
}

export function Groups() {
  const { refresh, params } = useUI()
  const { data: rows } = useLoad(() => call<any[]>('groups:list'), [])
  const [edit, setEdit] = useState<any | null>(null)
  useEffect(() => { if (params?.add) setEdit({}) }, [params])
  return (
    <div>
      <div className="flex mb-3"><button className="btn-primary ml-auto" onClick={() => setEdit({})}><Plus size={15} /> Add Group</button></div>
      <div className="card overflow-hidden"><table className="w-full"><thead><tr>{['Group', 'Nature', 'Parent', 'Ledgers', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
        <tbody>{rows?.map((g) => <tr key={g.id} className="hover:bg-slate-50"><td className="td font-medium">{g.name} {g.system ? <span className="text-[10px] bg-slate-100 text-slate-500 rounded px-1.5 py-0.5 ml-1">SYSTEM</span> : null}</td><td className="td">{g.nature}</td><td className="td">{g.parent_name || '—'}</td><td className="td">{g.ledgers}</td><td className="td text-right">{!g.system && <button className="btn-ghost btn-sm" onClick={() => setEdit(g)}><Pencil size={13} /></button>}</td></tr>)}</tbody></table></div>
      {edit && <GroupForm initial={edit} groups={rows ?? []} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
    </div>
  )
}
function GroupForm({ initial, groups, onClose, onSaved }: { initial: any; groups: any[]; onClose: () => void; onSaved: () => void }) {
  const run = useAction(); const { toast } = useUI()
  const [f, setF] = useState<any>({ name: initial.name ?? '', nature: initial.nature ?? 'Asset', parent_id: initial.parent_id ?? '' })
  const save = async () => { const r = await run(() => call('groups:save', { ...f, id: initial.id, parent_id: f.parent_id ? Number(f.parent_id) : null })); if (r) { toast('Group saved'); onSaved() } }
  return (
    <Modal title={initial.id ? 'Edit Group' : 'Add Ledger Group'} onClose={onClose} width="max-w-md" footer={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Save Group</button></>}>
      <div className="grid gap-4">
        <Field label="Group name *"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label="Nature *"><select className="input" value={f.nature} onChange={(e) => setF({ ...f, nature: e.target.value, parent_id: '' })}>{['Asset', 'Liability', 'Equity', 'Income', 'Expense'].map((n) => <option key={n}>{n}</option>)}</select></Field>
        <Field label="Parent group"><select className="input" value={f.parent_id} onChange={(e) => setF({ ...f, parent_id: e.target.value })}><option value="">None (top level)</option>{groups.filter((g) => g.nature === f.nature && g.id !== initial.id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>
      </div>
    </Modal>
  )
}

function Journal() {
  const { refresh, toast, confirm, params } = useUI()
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [type, setType] = useState('')
  const [rev, setRev] = useState(false)
  const q = useDebounced(search)
  const { data: rows } = useLoad(() => call<any[]>('journal:list', { search: q, from: from || undefined, to: to || undefined, type: type || undefined, includeReversed: rev }), [q, from, to, type, rev])
  const [form, setForm] = useState<any>(null)
  const [view, setView] = useState<number | null>(null)
  const [xfer, setXfer] = useState(false)
  useEffect(() => { if (params?.xfer) setXfer(true); if (params?.journal) setForm({}) }, [params])
  const reverse = async (e: any) => {
    if (!(await confirm({ title: 'Reverse entry', danger: true, confirmText: 'Reverse', message: `Post a reversing entry for ${e.entry_no}? Both entries stay on record and cancel each other out.` }))) return
    try { await call('journal:reverse', { id: e.id, reason: 'Reversed by user' }); toast('Entry reversed'); refresh() } catch (er: any) { toast(er.message, 'err') }
  }
  return (
    <div>
      <div className="flex items-center gap-3 mb-3 flex-wrap">
        <SearchBox value={search} onChange={setSearch} placeholder="Search narration or voucher no." />
        <input type="date" className="input w-40" value={from} onChange={(e) => setFrom(e.target.value)} title="From" /><input type="date" className="input w-40" value={to} onChange={(e) => setTo(e.target.value)} title="To" />
        <select className="input w-36" value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option>{['Journal', 'Receipt', 'Cash', 'Transfer', 'Disbursement', 'Accrual', 'Charge', 'Opening'].map((t) => <option key={t}>{t}</option>)}</select>
        <label className="flex items-center gap-2 text-slate-600"><input type="checkbox" checked={rev} onChange={(e) => setRev(e.target.checked)} /> Show reversed</label>
        <div className="ml-auto flex gap-2"><button className="btn-ghost" onClick={() => setXfer(true)}><ArrowLeftRight size={15} /> Account Transfer</button><button className="btn-primary" onClick={() => setForm({})}><Plus size={15} /> New Journal</button></div>
      </div>
      <div className="card overflow-hidden"><table className="w-full"><thead><tr>{['Voucher', 'Date', 'Type', 'Narration', 'Debit ledgers', 'Credit ledgers', 'Amount', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
        <tbody>{rows?.map((e) => <tr key={e.id} className={`hover:bg-slate-50 ${e.status === 'reversed' ? 'opacity-50' : ''}`}><td className="td font-mono text-xs">{e.entry_no}</td><td className="td">{fdate(e.entry_date)}</td><td className="td">{e.voucher_type}</td><td className="td max-w-xs truncate" title={e.narration}>{e.narration}</td><td className="td text-xs">{e.debit_ledgers}</td><td className="td text-xs">{e.credit_ledgers}</td><td className="td num font-semibold">{fmt(e.amount)} {e.status === 'reversed' && <Badge s="void" />}</td>
          <td className="td text-right whitespace-nowrap"><button className="btn-ghost btn-sm mr-1" onClick={() => setView(e.id)}><Eye size={13} /></button>
            {e.status === 'valid' && e.voucher_type === 'Journal' && <button className="btn-ghost btn-sm mr-1" onClick={() => setForm(e)}><Pencil size={13} /></button>}
            {e.status === 'valid' && ['Journal', 'Transfer'].includes(e.voucher_type) && <button className="btn-ghost btn-sm text-red-600" onClick={() => reverse(e)}><Undo2 size={13} /></button>}</td></tr>)}</tbody></table>
        {rows && !rows.length && <Empty text="No journal entries found" />}</div>
      {form && <JournalForm initial={form} onClose={() => setForm(null)} onSaved={() => { setForm(null); refresh() }} />}
      {view && <JournalView id={view} onClose={() => setView(null)} />}
      {xfer && <TransferForm onClose={() => setXfer(false)} onSaved={() => { setXfer(false); refresh() }} />}
    </div>
  )
}
function JournalView({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: d } = useLoad(() => call('journal:get', { id }), [id])
  if (!d) return null
  return (
    <Modal title={`${d.entry.entry_no} · ${d.entry.voucher_type}`} onClose={onClose} width="max-w-2xl" footer={<button className="btn-primary" onClick={onClose}>Close</button>}>
      <div className="mb-3 text-slate-600">{fdate(d.entry.entry_date)} · {d.entry.narration}</div>
      <table className="w-full"><thead><tr>{['Ledger', 'Customer', 'Debit', 'Credit'].map((h) => <Th key={h} h={h} />)}</tr></thead>
        <tbody>{d.lines.map((l: any) => <tr key={l.id}><td className="td">{l.ledger_name}</td><td className="td">{l.customer_name || '—'}</td><td className="td num">{l.debit ? fmt(l.debit) : ''}</td><td className="td num">{l.credit ? fmt(l.credit) : ''}</td></tr>)}</tbody></table>
    </Modal>
  )
}
function JournalForm({ initial, onClose, onSaved }: { initial: any; onClose: () => void; onSaved: () => void }) {
  const run = useAction(); const { toast } = useUI()
  const { data: ledgers } = useLoad(() => call<any[]>('ledgers:list', {}), [])
  const blank = () => ({ ledger_id: '', debit: '', credit: '' })
  const [date, setDate] = useState(initial.entry_date ?? today())
  const [narr, setNarr] = useState(initial.narration ?? '')
  const [lines, setLines] = useState<any[]>([blank(), blank()])
  useEffect(() => {
    if (initial.id) call('journal:get', { id: initial.id }).then((d) => setLines(d.lines.map((l: any) => ({ ledger_id: String(l.ledger_id), debit: l.debit ? fromPaise(l.debit) : '', credit: l.credit ? fromPaise(l.credit) : '' }))))
  }, [])
  const dr = lines.reduce((s, l) => s + (toPaise(l.debit || '0') ?? 0), 0), cr = lines.reduce((s, l) => s + (toPaise(l.credit || '0') ?? 0), 0)
  const set = (i: number, k: string, v: string) => setLines(lines.map((l, j) => (j === i ? { ...l, [k]: v, ...(k === 'debit' && v ? { credit: '' } : {}), ...(k === 'credit' && v ? { debit: '' } : {}) } : l)))
  const save = async () => {
    const ls = lines.filter((l) => l.ledger_id || l.debit || l.credit).map((l) => ({ ledger_id: Number(l.ledger_id), debit: toPaise(l.debit || '0') || 0, credit: toPaise(l.credit || '0') || 0 }))
    const r = await run((confirmDuplicate) => call('journal:save', { id: initial.id, date, narration: narr, lines: ls, confirmDuplicate })); if (r) { toast('Journal saved'); onSaved() }
  }
  return (
    <Modal title={initial.id ? `Edit ${initial.entry_no}` : 'New Journal Entry'} onClose={onClose} width="max-w-3xl" footer={<><span className={`mr-auto self-center text-sm ${dr === cr && dr > 0 ? 'text-emerald-600' : 'text-red-600'}`}>Debit {fmt(dr)} · Credit {fmt(cr)} {dr === cr && dr > 0 ? '✓ balanced' : `· difference ${fmt(Math.abs(dr - cr))}`}</span><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Save Entry</button></>}>
      <div className="grid grid-cols-3 gap-4 mb-4"><Field label="Date *"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field><Field label="Narration *" span={2}><input className="input" value={narr} onChange={(e) => setNarr(e.target.value)} /></Field></div>
      <table className="w-full"><thead><tr>{['Ledger', 'Debit (₹)', 'Credit (₹)', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
        <tbody>{lines.map((l, i) => <tr key={i}><td className="td"><select className="input" value={l.ledger_id} onChange={(e) => set(i, 'ledger_id', e.target.value)}><option value="">Select ledger…</option>{ledgers?.filter((x) => x.name !== 'Customer Receivables').map((x) => <option key={x.id} value={x.id}>{x.name} ({x.group_name})</option>)}</select></td>
          <td className="td w-36"><MoneyInput value={l.debit} onChange={(v) => set(i, 'debit', v)} /></td><td className="td w-36"><MoneyInput value={l.credit} onChange={(v) => set(i, 'credit', v)} /></td>
          <td className="td w-10">{lines.length > 2 && <button className="text-slate-400 hover:text-red-600" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>}</td></tr>)}</tbody></table>
      <button className="btn-ghost btn-sm mt-3" onClick={() => setLines([...lines, blank()])}><Plus size={13} /> Add line</button>
      <p className="text-xs text-slate-500 mt-3">Customer EMI balances change only through agreements, payments and late fees, so the Customer Receivables ledger is not available here.</p>
    </Modal>
  )
}
function TransferForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const run = useAction(); const { toast } = useUI()
  const { data: ledgers } = useLoad(() => call<any[]>('ledgers:list', {}), [])
  const accts = ledgers?.filter((l) => ['Cash-in-Hand', 'Bank Accounts'].includes(l.group_name)) ?? []
  const [f, setF] = useState({ from: '', to: '', amount: '', date: today(), narration: '' })
  const save = async () => {
    const a = toPaise(f.amount); if (!a) return toast('Enter a valid amount', 'err')
    const r = await run((confirmDuplicate) => call('transfer:save', { from_ledger_id: Number(f.from), to_ledger_id: Number(f.to), amount: a, date: f.date, narration: f.narration || undefined, confirmDuplicate })); if (r) { toast('Transfer recorded'); onSaved() }
  }
  return (
    <Modal title="Account Transfer" onClose={onClose} width="max-w-lg" footer={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Transfer</button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="From account *"><select className="input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })}><option value="">Select…</option>{accts.map((l) => <option key={l.id} value={l.id}>{l.name} ({drcr(l.balance)})</option>)}</select></Field>
        <Field label="To account *"><select className="input" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })}><option value="">Select…</option>{accts.filter((l) => String(l.id) !== f.from).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
        <Field label="Amount (₹) *"><MoneyInput value={f.amount} onChange={(v) => setF({ ...f, amount: v })} /></Field>
        <Field label="Date *"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Narration" span={2}><input className="input" value={f.narration} onChange={(e) => setF({ ...f, narration: e.target.value })} placeholder="e.g. Cash deposited to bank" /></Field>
      </div>
    </Modal>
  )
}

export function Banks() {
  const { refresh, toast, params } = useUI()
  const { data: rows } = useLoad(() => call<any[]>('bank:list', { includeInactive: true }), [])
  const [edit, setEdit] = useState<any | null>(null)
  useEffect(() => { if (params?.add) setEdit({}) }, [params])
  const toggle = async (b: any) => { try { await call('bank:setStatus', { id: b.id, active: b.status !== 'active' }); refresh() } catch (e: any) { toast(e.message, 'err') } }
  return (
    <div>
      <div className="flex mb-3"><button className="btn-primary ml-auto" onClick={() => setEdit({})}><Plus size={15} /> Add Bank Account</button></div>
      <div className="card overflow-hidden"><table className="w-full"><thead><tr>{['Account', 'Bank', 'Account no.', 'IFSC', 'Opening', 'Balance', 'Status', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
        <tbody>{rows?.map((b) => <tr key={b.id} className="hover:bg-slate-50"><td className="td font-medium">{b.name}</td><td className="td">{b.bank_name || '—'}</td><td className="td">{b.account_no || '—'}</td><td className="td">{b.ifsc || '—'}</td><td className="td num">{b.opening_balance ? fmt(b.opening_balance) + ' ' + b.opening_side : '—'}</td><td className="td num font-semibold">{drcr(b.balance)}</td><td className="td"><Badge s={b.status === 'active' ? 'Active' : 'archived'} /></td>
          <td className="td text-right whitespace-nowrap"><button className="btn-ghost btn-sm mr-1" onClick={() => setEdit(b)}><Pencil size={13} /></button><button className="btn-ghost btn-sm" onClick={() => toggle(b)}><Power size={13} /></button></td></tr>)}</tbody></table></div>
      <p className="text-xs text-slate-500 mt-2">UPI, bank-transfer, cheque and card payments are credited to the bank account chosen on the payment. Open the Bank Book to see an account's transactions.</p>
      {edit && <BankForm initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
    </div>
  )
}
function BankForm({ initial, onClose, onSaved }: { initial: any; onClose: () => void; onSaved: () => void }) {
  const run = useAction(); const { toast } = useUI()
  const [f, setF] = useState<any>({ name: initial.name ?? '', bank_name: initial.bank_name ?? '', account_no: initial.account_no ?? '', ifsc: initial.ifsc ?? '', branch: initial.branch ?? '', opening_balance: fromPaise(initial.opening_balance ?? 0), opening_side: initial.opening_side ?? 'Dr' })
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value })
  const save = async () => { const ob = toPaise(f.opening_balance || '0'); if (ob == null) return toast('Opening balance is not valid', 'err'); const r = await run(() => call('bank:save', { ...f, id: initial.id, opening_balance: ob })); if (r) { toast('Bank account saved'); onSaved() } }
  return (
    <Modal title={initial.id ? 'Edit Bank Account' : 'Add Bank Account'} onClose={onClose} width="max-w-xl" footer={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Save</button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Account name *" hint="Shown in dropdowns, e.g. HDFC Current A/c"><input className="input" value={f.name} onChange={set('name')} autoFocus /></Field>
        <Field label="Bank name"><input className="input" value={f.bank_name} onChange={set('bank_name')} /></Field>
        <Field label="Account number"><input className="input" value={f.account_no} onChange={set('account_no')} /></Field>
        <Field label="IFSC"><input className="input uppercase" value={f.ifsc} onChange={set('ifsc')} /></Field>
        <Field label="Branch" span={2}><input className="input" value={f.branch} onChange={set('branch')} /></Field>
        <Field label="Opening balance (₹)"><MoneyInput value={f.opening_balance} onChange={(v) => setF({ ...f, opening_balance: v })} /></Field>
        <Field label="Opening side"><select className="input" value={f.opening_side} onChange={set('opening_side')}><option value="Dr">Debit (money in the account)</option><option value="Cr">Credit (overdrawn)</option></select></Field>
      </div>
    </Modal>
  )
}

function FinReports() {
  const run = useAction()
  const { params } = useUI()
  useEffect(() => { if (params?.report) document.getElementById('rep-' + params.report)?.scrollIntoView({ block: 'nearest' }) }, [params])
  const hi = (k: string) => (params?.report === k ? ' ring-2 ring-brand-500' : '')
  const { data: ledgers } = useLoad(() => call<any[]>('ledgers:list', {}), [])
  const { data: customers } = useLoad(() => call<any[]>('customers:list', {}), [])
  const yr = Number(today().slice(0, 4))
  const [asOf, setAsOf] = useState(today())
  const [from, setFrom] = useState(`${today() >= `${yr}-04-01` ? yr : yr - 1}-04-01`)
  const [to, setTo] = useState(today())
  const [lg, setLg] = useState('')
  const [cust, setCust] = useState('')
  const [lf, setLf] = useState(addDays(today(), -29))
  const [doc, setDoc] = useState<{ spec: any; name: string } | null>(null)
  const open = async (ch: string, payload: any, build: (d: any) => any, name: string) => { const d = await run(() => call(ch, payload)); if (d) setDoc({ spec: build(d), name }) }
  const card = 'card card-hover p-4'
  return (
    <div className="grid grid-cols-2 gap-4">
      <div id="rep-trial" className={card + hi('trial')}><h3 className="font-semibold flex items-center gap-2 mb-3"><FileText size={16} /> Trial Balance</h3><label className="label">As on</label><input type="date" className="input mb-3" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        <button className="btn-primary" onClick={() => open('reports:trial', { as_of: asOf }, trialSpec, `trial-balance-${asOf}.pdf`)}>Generate</button></div>
      <div id="rep-bs" className={card + hi('bs')}><h3 className="font-semibold flex items-center gap-2 mb-3"><FileText size={16} /> Balance Sheet</h3><label className="label">As on</label><input type="date" className="input mb-3" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
        <button className="btn-primary" onClick={() => open('reports:bs', { as_of: asOf }, bsSpec, `balance-sheet-${asOf}.pdf`)}>Generate</button></div>
      <div id="rep-pl" className={card + hi('pl')}><h3 className="font-semibold flex items-center gap-2 mb-3"><FileText size={16} /> Profit & Loss</h3>
        <div className="grid grid-cols-2 gap-3 mb-3"><div><label className="label">From</label><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div><div><label className="label">To</label><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div></div>
        <button className="btn-primary" onClick={() => open('reports:pl', { from, to }, plSpec, `profit-loss-${from}-to-${to}.pdf`)}>Generate</button></div>
      <div id="rep-ledger" className={card + hi('ledger')}><h3 className="font-semibold flex items-center gap-2 mb-3"><FileText size={16} /> Ledger Statement</h3>
        <select className="input mb-3" value={lg} onChange={(e) => setLg(e.target.value)}><option value="">Select ledger…</option>{ledgers?.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.group_name})</option>)}</select>
        {ledgers?.find((l) => String(l.id) === lg)?.name === 'Customer Receivables' && <select className="input mb-3" value={cust} onChange={(e) => setCust(e.target.value)}><option value="">All customers</option>{customers?.map((c) => <option key={c.id} value={c.id}>{c.customer_code} · {c.name}</option>)}</select>}
        <div className="grid grid-cols-2 gap-3 mb-3"><div><label className="label">From</label><input type="date" className="input" value={lf} onChange={(e) => setLf(e.target.value)} /></div><div><label className="label">To</label><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div></div>
        <button className="btn-primary" disabled={!lg} onClick={() => open('reports:ledger', { ledger_id: Number(lg), from: lf, to, customer_id: cust ? Number(cust) : undefined }, ledgerSpec, `ledger-${lf}-to-${to}.pdf`)}>Generate</button></div>
      {doc && <DocModal title={doc.spec.title} onClose={() => setDoc(null)} render={() => <GenericDoc d={doc.spec} />} makePdf={() => genericPdf(doc.spec)} fileName={doc.name} />}
    </div>
  )
}
