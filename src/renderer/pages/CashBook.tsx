import { useEffect, useRef, useState } from 'react'
import { Plus, Minus, Pencil, Ban, ArrowUpCircle, ArrowDownCircle, Wallet, BookOpen } from 'lucide-react'
import { call, fdate, fmt, fromPaise, toPaise, today, uid } from '../api'
import { Badge, Empty, Field, Modal, MoneyInput, PageHeader, SearchBox, useAction, useDebounced, useLoad, useUI, Th } from '../ui'

const CATS = ['Office Expense', 'Salary', 'Rent', 'Fuel / Travel', 'Customer Payment', 'Loan / Capital', 'Withdrawal', 'Other']

export default function CashBook({ bank = false }: { bank?: boolean }) {
  const { params, refresh, toast, confirm } = useUI()
  const { data: banks } = useLoad(() => (bank ? call<any[]>('bank:list', {}) : Promise.resolve([])), [bank])
  const [acct, setAcct] = useState<number | null>(null)
  const accountId = bank ? acct ?? banks?.[0]?.ledger_id : undefined
  const [search, setSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [type, setType] = useState('')
  const [voided, setVoided] = useState(false)
  const q = useDebounced(search)
  const { data: d } = useLoad(() => (bank && !accountId ? Promise.resolve(undefined as any) : call('cash:list', { account_id: accountId, search: q, from: from || undefined, to: to || undefined, type: type || undefined, includeVoided: voided })), [q, from, to, type, voided, accountId])
  const [form, setForm] = useState<any>(null)
  const [voidFor, setVoidFor] = useState<any>(null)
  const [reason, setReason] = useState('')
  useEffect(() => { if (params?.add) setForm({ type: 'PLUS' }) }, [params])
  const filtered = !!(q || from || to || type)

  const doVoid = async () => {
    if (!reason.trim()) return toast('Enter a reason', 'err')
    try { await call('cash:void', { id: voidFor.id, reason }); toast('Entry voided'); setVoidFor(null); setReason(''); refresh() } catch (e: any) { toast(e.message, 'err') }
  }
  void confirm
  const cards: any[] | undefined = d && [
    { l: 'Opening Balance', v: d.opening_balance, i: BookOpen, c: 'text-slate-600 bg-slate-100' },
    { l: 'Total Credits (+)', v: d.total_credits, i: ArrowUpCircle, c: 'text-emerald-600 bg-emerald-50' },
    { l: 'Total Debits (−)', v: d.total_debits, i: ArrowDownCircle, c: 'text-red-600 bg-red-50' },
    { l: 'Current Balance', v: d.balance, i: Wallet, c: 'text-brand-600 bg-brand-50' },
  ]
  return (
    <div>
      <PageHeader title={bank ? 'Bank Book' : 'Cash Book'} subtitle="Closing balance = Opening balance + Credits − Debits"
        actions={<><button className="btn-ghost" onClick={() => setForm({ type: 'MINUS' })}><Minus size={15} /> Minus (−) Spent</button><button className="btn-primary" onClick={() => setForm({ type: 'PLUS' })}><Plus size={15} /> Plus (+) Received</button></>} />
      <div className="grid grid-cols-4 gap-4 mb-4">
        {cards?.map((c) => <div key={c.l} className="card p-4 flex items-center gap-3"><div className={`h-10 w-10 rounded-lg flex items-center justify-center ${c.c}`}><c.i size={19} /></div><div><div className="text-xs text-slate-500">{c.l}</div><div className="text-lg font-bold">{fmt(c.v)}</div></div></div>)}
      </div>
      <div className="flex gap-3 items-center mb-3 flex-wrap">
        {bank && <select className="input w-56" value={accountId ?? ''} onChange={(e) => setAcct(Number(e.target.value))}>{banks?.map((b) => <option key={b.id} value={b.ledger_id}>{b.name}</option>)}</select>}
        <SearchBox value={search} onChange={setSearch} placeholder="Search description, category, reference" />
        <input type="date" className="input w-40" value={from} onChange={(e) => setFrom(e.target.value)} title="From date" />
        <input type="date" className="input w-40" value={to} onChange={(e) => setTo(e.target.value)} title="To date" />
        <select className="input w-32" value={type} onChange={(e) => setType(e.target.value)}><option value="">All types</option><option value="PLUS">Plus (+)</option><option value="MINUS">Minus (−)</option></select>
        <label className="flex items-center gap-2 text-slate-600"><input type="checkbox" checked={voided} onChange={(e) => setVoided(e.target.checked)} /> Show voided</label>
        {filtered && d && <div className="ml-auto text-slate-500">Filtered: <span className="text-emerald-600 font-semibold">+{fmt(d.filtered.credits)}</span> / <span className="text-red-600 font-semibold">−{fmt(d.filtered.debits)}</span></div>}
      </div>
      <div className="card overflow-hidden">
        <table className="w-full"><thead><tr>{['ID', 'Date', 'Type', 'Description', 'Category', 'Customer', 'Reference', 'Amount', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
          <tbody>{d?.rows.map((t: any) => (
            <tr key={t.id} className={`hover:bg-slate-50 ${t.status === 'void' ? 'opacity-50' : ''}`}>
              <td className="td font-mono text-[12px] whitespace-nowrap">{t.txn_code}</td><td className="td whitespace-nowrap">{fdate(t.txn_date)}</td>
              <td className="td whitespace-nowrap"><span className={`font-medium ${t.type === 'PLUS' ? 'text-emerald-600' : 'text-red-600'}`}>{t.type === 'PLUS' ? '+ Plus' : '− Minus'}</span></td>
              <td className="td">{t.description}{t.source === 'payment' && <span className="ml-1.5 text-[10.5px] font-medium bg-brand-50 text-brand-700 ring-1 ring-inset ring-brand-600/15 rounded px-1.5 py-px">Auto</span>}{t.status === 'void' && <div className="text-[11px] text-slate-500">Voided: {t.void_reason}</div>}</td>
              <td className="td">{t.category || '—'}</td><td className="td">{t.customer_name || '—'}</td><td className="td">{t.reference || '—'}</td>
              <td className={`td num whitespace-nowrap font-semibold ${t.type === 'PLUS' ? 'text-emerald-600' : 'text-red-600'}`}>{t.type === 'PLUS' ? '+' : '−'}{fmt(t.amount)} {t.status === 'void' && <Badge s="void" />}</td>
              <td className="td text-right whitespace-nowrap">{t.source === 'manual' && t.status === 'valid' && <><button className="btn-ghost btn-sm mr-1" onClick={() => setForm(t)}><Pencil size={13} /></button><button className="btn-ghost btn-sm text-red-600" onClick={() => setVoidFor(t)}><Ban size={13} /></button></>}</td>
            </tr>))}</tbody></table>
        {d && !d.rows.length && <Empty text="No transactions found" />}
      </div>
      {form && <EntryForm accountId={accountId} initial={form} onClose={() => setForm(null)} onSaved={() => { setForm(null); refresh() }} />}
      {voidFor && <Modal title={`Void ${voidFor.txn_code}`} onClose={() => setVoidFor(null)} width="max-w-md" footer={<><button className="btn-ghost" onClick={() => setVoidFor(null)}>Cancel</button><button className="btn-danger" onClick={doVoid}>Void Entry</button></>}>
        <p className="text-slate-600 mb-3">The entry stays on record but no longer counts towards the balance.</p><Field label="Reason *"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field></Modal>}
    </div>
  )
}

function EntryForm({ initial, accountId, onClose, onSaved }: { initial: any; accountId?: number; onClose: () => void; onSaved: () => void }) {
  const run = useAction()
  const { toast } = useUI()
  const token = useRef(uid())
  const { data: customers } = useLoad(() => call<any[]>('customers:list', {}), [])
  const { data: ledgers } = useLoad(() => call<any[]>('ledgers:list', {}), [])
  const [counter, setCounter] = useState(initial.counter_ledger_id ? String(initial.counter_ledger_id) : '')
  const [f, setF] = useState({ type: initial.type, amount: fromPaise(initial.amount), txn_date: initial.txn_date ?? today(), description: initial.description ?? '', category: initial.category ?? '', customer_id: initial.customer_id ? String(initial.customer_id) : '', reference: initial.reference ?? '' })
  const [busy, setBusy] = useState(false)
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value })
  const save = async () => {
    const amt = toPaise(f.amount)
    if (amt == null || amt <= 0) return toast('Enter a valid amount', 'err')
    setBusy(true)
    const r = await run((confirmDuplicate) => call('cash:save', { ...f, id: initial.id, account_id: accountId, counter_ledger_id: counter ? Number(counter) : undefined, amount: amt, customer_id: f.customer_id ? Number(f.customer_id) : null, client_token: token.current, confirmDuplicate }))
    setBusy(false)
    if (r) { toast(initial.id ? 'Entry updated' : 'Entry added'); onSaved() }
  }
  return (
    <Modal title={initial.id ? `Edit ${initial.txn_code}` : accountId ? 'New Bank Book Entry' : 'New Cash Book Entry'} onClose={onClose} width="max-w-xl"
      footer={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={save}>Save Entry</button></>}>
      <div className="grid grid-cols-2 gap-4">
        <div className="col-span-2 flex rounded-lg border border-slate-300 overflow-hidden">
          {[['PLUS', '+ Plus (money received)'], ['MINUS', '− Minus (money spent)']].map(([t, l]) => <button key={t} onClick={() => setF({ ...f, type: t })} className={`flex-1 py-2 font-semibold ${f.type === t ? (t === 'PLUS' ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white') : 'bg-surface hover:bg-slate-50'}`}>{l}</button>)}
        </div>
        <Field label="Amount (₹) *"><MoneyInput value={f.amount} onChange={(v) => setF({ ...f, amount: v })} autoFocus /></Field>
        <Field label="Date *"><input type="date" className="input" value={f.txn_date} onChange={set('txn_date')} /></Field>
        <Field label="Description *" span={2}><input className="input" value={f.description} onChange={set('description')} /></Field>
        <Field label="Category"><input className="input" list="cats" value={f.category} onChange={set('category')} /><datalist id="cats">{CATS.map((c) => <option key={c} value={c} />)}</datalist></Field>
        <Field label="Payment reference"><input className="input" value={f.reference} onChange={set('reference')} /></Field>
        <Field label="Account (ledger)" span={2} hint={f.type === 'PLUS' ? 'Where the money came from. Default: Other Income' : 'What the money was spent on. Default: General Expenses'}>
          <select className="input" value={counter} onChange={(e) => setCounter(e.target.value)}><option value="">Default</option>{ledgers?.filter((l) => !['Cash-in-Hand', 'Sundry Debtors'].includes(l.group_name)).map((l) => <option key={l.id} value={l.id}>{l.name} ({l.group_name})</option>)}</select></Field>
        <Field label="Linked customer (optional)" span={2}><select className="input" value={f.customer_id} onChange={set('customer_id')}><option value="">None</option>{customers?.map((c) => <option key={c.id} value={c.id}>{c.customer_code} · {c.name}</option>)}</select></Field>
        <p className="col-span-2 text-xs text-slate-500">EMI payments received in cash are added here automatically — do not enter them again.</p>
      </div>
    </Modal>
  )
}
