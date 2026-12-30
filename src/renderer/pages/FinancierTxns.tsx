import React, { useRef, useState } from 'react'
import { Save } from 'lucide-react'
import { call, fdate, fmt, MODES, toPaise, today, uid } from '../api'
import { Badge, Empty, Field, MoneyInput, PageHeader, Th, useAction, useLoad, useUI } from '../ui'
import { SearchSelect, type Opt } from '../SearchSelect'

/** Transactions → Other Transaction and Settlement Entry.
 *  Both save one financier_txns row and post it once to the books (see core.ts finSave); the entry then appears in
 *  Reports → Financial Ledger for the selected financier. A key per form (client_token) means a double click or a
 *  retry after an interrupted save returns the entry already saved instead of storing it twice. */

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="border-b border-line last:border-b-0">
      <div className="flex items-center gap-2 px-5 pt-3.5 pb-2">
        <span className="h-5 w-5 rounded-full bg-brand-50 text-brand-700 text-[11px] font-bold flex items-center justify-center shrink-0">{n}</span>
        <span className="text-[12px] font-semibold uppercase tracking-wider text-ink">{title}</span>
        <span className="h-px flex-1 bg-line" />
      </div>
      <div className="px-5 pb-4">{children}</div>
    </section>
  )
}

const financierOpt = (a: any): Opt => ({ id: String(a.id), label: a.name, sub: [a.company, a.agent_code, a.mobile].filter(Boolean).join(' · ') })
const searchFinanciers = async (q: string) => (await call<any[]>('agents:list', { search: q })).filter((a) => a.status === 'active').map(financierOpt)

function useForm() {
  const [errs, setErrs] = useState<Record<string, string>>({})
  const clear = (k: string) => setErrs((e) => { if (!(k in e)) return e; const n = { ...e }; delete n[k]; return n })
  return { errs, setErrs, clear }
}

function BankSelect({ id, value, onChange, err, banks }: { id: string; value: string; onChange: (v: string) => void; err?: string; banks: any[] | null | undefined }) {
  const active = (banks ?? []).filter((b) => b.status !== 'inactive')
  return (
    <Field label="Bank account *" err={err} hint={active.length ? undefined : 'No active bank account is set up yet.'}>
      <select id={id} className={`input ${err ? 'input-err' : ''}`} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose…</option>
        {active.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
      </select>
    </Field>
  )
}

function Recent({ kind, bump }: { kind: 'other' | 'settlement'; bump: number }) {
  const { data } = useLoad(() => call<any[]>('fintxn:list', { kind, limit: 15 }), [kind, bump])
  const heads = kind === 'other' ? ['Ref no.', 'Date', 'Details', 'Financier', 'Type', 'Mode', 'Txn reference', 'Amount', 'Status'] : ['Ref no.', 'Date', 'Vehicle', 'Customer', 'Financier', 'Mode', 'Cash / account', 'Txn reference', 'Amount', 'Status']
  return (
    <div className="card mt-4 overflow-hidden" id={`${kind}-recent`}>
      <div className="px-5 py-3 border-b border-line text-[13px] font-semibold text-ink">{kind === 'other' ? 'Recent other transactions' : 'Recent settlements'}</div>
      {!data ? <div className="px-5 py-4 text-[12.5px] text-slate-500">Loading…</div> : !data.length ? <Empty text="Nothing saved yet." /> : (
        <div className="overflow-x-auto"><table className="w-full">
          <thead><tr>{heads.map((h) => <Th key={h} h={h} />)}</tr></thead>
          <tbody>{data.map((t) => (
            <tr key={t.id}>
              <td className="td font-mono text-[12px]">{t.ref_no}</td>
              <td className="td whitespace-nowrap">{fdate(t.txn_date)}</td>
              {kind === 'other' ? <td className="td max-w-[260px] truncate" title={t.description}>{t.description}</td>
                : <><td className="td font-medium">{t.reg_no}</td><td className="td">{t.customer_name}</td></>}
              <td className="td">{t.agent_name}</td>
              {kind === 'other' && <td className="td"><span className={t.direction === 'Credit' ? 'text-emerald-700 font-medium' : 'text-red-600 font-medium'}>{t.direction}</span></td>}
              <td className="td">{t.mode}{kind === 'other' && t.bank_name ? ' · ' + t.bank_name : ''}</td>
              {kind === 'settlement' && <td className="td">{t.account === 'Cash' ? 'Cash' : `By Account${t.bank_name ? ' · ' + t.bank_name : ''}`}</td>}
              <td className="td font-mono text-[12px]">{t.txn_ref || '—'}</td>
              <td className="td num font-medium">{fmt(t.amount)}</td>
              <td className="td"><Badge s={t.status} /></td>
            </tr>))}</tbody>
        </table></div>)}
    </div>
  )
}

/** Transactions → Other Transaction: details → amount → Credit / Debit → payment mode → financier → Save. */
export function OtherTransaction() {
  const run = useAction()
  const { toast } = useUI()
  const token = useRef(uid())
  const inFlight = useRef(false)
  const { data: banks } = useLoad(() => call<any[]>('bank:list', {}), [])
  const { errs, setErrs, clear } = useForm()
  const [details, setDetails] = useState('')
  const [date, setDate] = useState(today())
  const [amount, setAmount] = useState('')
  const [dir, setDir] = useState('')
  const [mode, setMode] = useState('Cash')
  const [bank, setBank] = useState('')
  const [fin, setFin] = useState<Opt | null>(null)
  const [txnRef, setTxnRef] = useState('')
  const [busy, setBusy] = useState(false)
  const [bump, setBump] = useState(0)

  const save = async () => {
    const e: Record<string, string> = {}
    const amt = toPaise(amount)
    if (!details.trim()) e.details = 'Enter the transaction details.'
    if (!date) e.date = 'Select the transaction date.'
    else if (date > today()) e.date = 'Transaction date cannot be in the future.'
    if (amount === '' || amt == null || amt <= 0) e.amount = 'Enter a valid amount greater than zero.'
    if (dir !== 'Credit' && dir !== 'Debit') e.dir = 'Select Credit or Debit.'
    if (!mode) e.mode = 'Select the payment mode.'
    else if (mode !== 'Cash' && !bank) e.bank = 'Select the bank account.'
    if (!fin) e.fin = 'Select the financier.'
    if (Object.keys(e).length) { setErrs(e); toast(Object.values(e)[0], 'err'); return }
    if (inFlight.current) return
    inFlight.current = true; setBusy(true)
    let r: any
    try {
      r = await run((confirmDuplicate) => call('fintxn:saveOther', {
        description: details.trim(), txn_date: date, amount: amt, direction: dir, mode, bank_account_id: mode === 'Cash' ? undefined : Number(bank),
        agent_id: Number(fin!.id), txn_ref: txnRef.trim(), client_token: token.current, confirmDuplicate,
      }))
    } finally { inFlight.current = false; setBusy(false) }
    if (!r) return
    token.current = uid()
    toast(r.duplicate ? `Already saved as ${r.ref_no}` : `Transaction ${r.ref_no} saved and posted to ${fin!.label}'s ledger`)
    setDetails(''); setAmount(''); setDir(''); setTxnRef(''); setErrs({}); setBump((b) => b + 1)
  }

  return (
    <div className="max-w-5xl">
      <PageHeader title="Other Transaction" subtitle="Record a credit or debit for a financier. It is posted to the financier's ledger when you save." />
      <div className="card overflow-hidden" onKeyDown={(e) => { if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!busy) save() } }}>
        <Step n={1} title="Transaction details">
          <div className="grid grid-cols-4 gap-4">
            <Field label="Transaction details *" span={3} err={errs.details}>
              <input id="ot-details" className={`input ${errs.details ? 'input-err' : ''}`} value={details} maxLength={200} placeholder="What is this transaction for?" onChange={(e) => { setDetails(e.target.value); clear('details') }} />
            </Field>
            <Field label="Date *" err={errs.date}><input id="ot-date" type="date" className={`input ${errs.date ? 'input-err' : ''}`} value={date} max={today()} onChange={(e) => { setDate(e.target.value); clear('date') }} /></Field>
          </div>
        </Step>
        <div className="grid grid-cols-2">
          <Step n={2} title="Amount">
            <Field label="Amount (₹) *" err={errs.amount}><MoneyInput id="ot-amount" value={amount} onChange={(x) => { setAmount(x); clear('amount') }} aria-invalid={!!errs.amount} /></Field>
          </Step>
          <Step n={3} title="Credit / Debit">
            <Field label="Credit / Debit *" err={errs.dir} hint={dir === 'Credit' ? 'Credited to the financier' : dir === 'Debit' ? 'Debited to the financier' : undefined}>
              <select id="ot-dir" className={`input ${errs.dir ? 'input-err' : ''}`} value={dir} onChange={(e) => { setDir(e.target.value); clear('dir') }}>
                <option value="">Choose…</option><option value="Credit">Credit</option><option value="Debit">Debit</option>
              </select>
            </Field>
          </Step>
        </div>
        <Step n={4} title="Payment mode">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Payment mode *" err={errs.mode} hint={mode === 'Cash' ? 'Recorded in the Cash Book' : 'Recorded in the selected bank account'}>
              <select id="ot-mode" className="input" value={mode} onChange={(e) => { setMode(e.target.value); clear('mode'); clear('bank') }}>
                {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </Field>
            {mode !== 'Cash' && <BankSelect id="ot-bank" value={bank} onChange={(v) => { setBank(v); clear('bank') }} err={errs.bank} banks={banks} />}
          </div>
        </Step>
        <Step n={5} title="Financier">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Financier *" err={errs.fin}>
              <SearchSelect id="ot-financier" value={fin?.id ?? ''} selected={fin} search={searchFinanciers} invalid={!!errs.fin} placeholder="Search financier by name, company or mobile…" emptyText="No active financier matches" onChange={(_, o) => { setFin(o); clear('fin') }} />
            </Field>
          </div>
        </Step>
        <Step n={6} title="Transaction reference">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Transaction reference" hint="Optional: UPI / GPay / bank / cheque reference"><input id="ot-ref" className="input" value={txnRef} maxLength={80} onChange={(e) => setTxnRef(e.target.value)} placeholder={mode === 'Cash' ? '' : 'UPI / UTR / cheque no.'} /></Field>
          </div>
        </Step>
        <div className="flex items-center gap-2 px-5 py-3 border-t border-line bg-desk-panel">
          <button id="ot-save" className="btn-primary" disabled={busy} onClick={save} title="Ctrl+S"><Save size={13} /> {busy ? 'Saving…' : 'Save Transaction'}</button>
        </div>
      </div>
      <Recent kind="other" bump={bump} />
    </div>
  )
}

const fileLbl = (r: any) => (r.file_no != null ? 'MK ' + String(r.file_no).padStart(4, '0') : r.agreement_no)
const vehicleOpt = (r: any): Opt => ({
  id: String(r.vehicle_id), label: r.reg_no,
  sub: [r.customer_name, r.make_model, r.agreement_id ? fileLbl(r) : 'No agreement', r.agent_name ? 'Financier: ' + r.agent_name : ''].filter(Boolean).join(' · '),
})

/** Transactions → Settlement Entry: vehicle → amount → payment mode → Cash / By Account → financier → Save.
 *  Posted as Credit – Settlement in the selected financier's ledger. */
export function SettlementEntry() {
  const run = useAction()
  const { toast } = useUI()
  const token = useRef(uid())
  const inFlight = useRef(false)
  const { data: banks } = useLoad(() => call<any[]>('bank:list', {}), [])
  const { errs, setErrs, clear } = useForm()
  const [veh, setVeh] = useState<Opt | null>(null)
  const [vrow, setVrow] = useState<any>(null)
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today())
  const [mode, setMode] = useState('Cash')
  const [account, setAccount] = useState<'Cash' | 'By Account'>('Cash')
  const [bank, setBank] = useState('')
  const [fin, setFin] = useState<Opt | null>(null)
  const [notes, setNotes] = useState('')
  const [txnRef, setTxnRef] = useState('')
  const [busy, setBusy] = useState(false)
  const [bump, setBump] = useState(0)
  const rows = useRef(new Map<string, any>())

  const searchVehicles = async (q: string) => {
    const list = await call<any[]>('vehicles:list', { search: q })
    const seen = new Set<number>()
    return list.filter((r) => !seen.has(r.vehicle_id) && seen.add(r.vehicle_id)).map((r) => { rows.current.set(String(r.vehicle_id), r); return vehicleOpt(r) })
  }
  const pickVehicle = (id: string, o: Opt | null) => {
    setVeh(o); clear('veh')
    const r = id ? rows.current.get(id) : null
    setVrow(r ?? null)
    // the vehicle's financier is suggested; it can still be changed
    if (r?.agent_id && !fin) { setFin({ id: String(r.agent_id), label: r.agent_name }); clear('fin') }
  }

  const save = async () => {
    const e: Record<string, string> = {}
    const amt = toPaise(amount)
    if (!veh) e.veh = 'Select the vehicle number.'
    if (amount === '' || amt == null || amt <= 0) e.amount = 'Enter the settlement amount (more than zero).'
    if (!date) e.date = 'Select the settlement date.'
    else if (date > today()) e.date = 'Settlement date cannot be in the future.'
    if (!mode) e.mode = 'Select the payment mode.'
    if (account === 'By Account' && !bank) e.bank = 'Select the bank account.'
    if (!fin) e.fin = 'Select the financier.'
    if (Object.keys(e).length) { setErrs(e); toast(Object.values(e)[0], 'err'); return }
    if (inFlight.current) return
    inFlight.current = true; setBusy(true)
    let r: any
    try {
      r = await run((confirmDuplicate) => call('fintxn:saveSettlement', {
        vehicle_id: Number(veh!.id), amount: amt, txn_date: date, mode, account, bank_account_id: account === 'By Account' ? Number(bank) : undefined,
        agent_id: Number(fin!.id), description: notes.trim(), txn_ref: txnRef.trim(), client_token: token.current, confirmDuplicate,
      }))
    } finally { inFlight.current = false; setBusy(false) }
    if (!r) return
    token.current = uid()
    toast(r.duplicate ? `Already saved as ${r.ref_no}` : `Settlement ${r.ref_no} saved: Credit – Settlement posted to ${fin!.label}'s ledger`)
    setAmount(''); setNotes(''); setTxnRef(''); setErrs({}); setBump((b) => b + 1)
  }

  const info = (k: string, x: React.ReactNode) => <div className="min-w-0"><div className="text-[11px] text-slate-500">{k}</div><div className="text-[13px] font-medium text-ink truncate">{x || '—'}</div></div>
  return (
    <div className="max-w-5xl">
      <PageHeader title="Settlement Entry" subtitle="Record a settlement for a vehicle. It is posted as Credit – Settlement in the financier's ledger." />
      <div className="card overflow-hidden" onKeyDown={(e) => { if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!busy) save() } }}>
        <Step n={1} title="Vehicle number">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Vehicle number *" err={errs.veh} hint={errs.veh ? undefined : 'Search by registration, file number or customer name'}>
              <SearchSelect id="st-vehicle" value={veh?.id ?? ''} selected={veh} search={searchVehicles} invalid={!!errs.veh} placeholder="KL07AB1234, MK 0001 or customer name…" emptyText="No vehicle matches" onChange={pickVehicle} />
            </Field>
          </div>
          {vrow && <div id="st-vehicle-info" className="mt-3 grid grid-cols-5 gap-3 rounded-lg border border-line bg-desk-panel px-4 py-3">
            {info('Customer', vrow.customer_name)}{info('Make & model', vrow.make_model)}{info('File no.', vrow.agreement_id ? fileLbl(vrow) : '')}
            {info('Financier', vrow.agent_name)}{info('Outstanding', vrow.agreement_id ? fmt(vrow.outstanding) : '')}
          </div>}
        </Step>
        <div className="grid grid-cols-2">
          <Step n={2} title="Settlement amount">
            <div className="grid grid-cols-2 gap-4">
              <Field label="Settlement amount (₹) *" err={errs.amount}><MoneyInput id="st-amount" value={amount} onChange={(x) => { setAmount(x); clear('amount') }} aria-invalid={!!errs.amount} /></Field>
              <Field label="Date *" err={errs.date}><input id="st-date" type="date" className={`input ${errs.date ? 'input-err' : ''}`} value={date} max={today()} onChange={(e) => { setDate(e.target.value); clear('date') }} /></Field>
            </div>
          </Step>
          <Step n={3} title="Payment mode">
            <Field label="Payment mode *" err={errs.mode}>
              <select id="st-mode" className="input" value={mode} onChange={(e) => { const m = e.target.value; setMode(m); clear('mode'); setAccount(m === 'Cash' ? 'Cash' : 'By Account'); clear('bank') }}>
                {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </Field>
          </Step>
        </div>
        <Step n={4} title="Cash / By Account">
          <div className="grid grid-cols-2 gap-4 items-start">
            <Field label="Recorded as *" hint={account === 'Cash' ? 'Recorded in the Cash Book' : 'Recorded in the selected bank account'}>
              <div className="inline-flex rounded-lg border border-line bg-desk-panel p-0.5" role="radiogroup" aria-label="Cash or By Account" id="st-account">
                {(['Cash', 'By Account'] as const).map((a) => (
                  <button key={a} type="button" role="radio" aria-checked={account === a} onClick={() => { setAccount(a); clear('bank') }}
                    className={`h-8 px-4 rounded-md text-[13px] font-medium ${account === a ? 'bg-surface text-ink shadow-sm ring-1 ring-line' : 'text-slate-500 hover:text-ink'}`}>{a}</button>))}
              </div>
            </Field>
            {account === 'By Account' && <BankSelect id="st-bank" value={bank} onChange={(v) => { setBank(v); clear('bank') }} err={errs.bank} banks={banks} />}
          </div>
        </Step>
        <Step n={5} title="Financier">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Financier *" err={errs.fin} hint={vrow?.agent_id && fin?.id === String(vrow.agent_id) ? "This vehicle's financier" : undefined}>
              <SearchSelect id="st-financier" value={fin?.id ?? ''} selected={fin} search={searchFinanciers} invalid={!!errs.fin} placeholder="Search financier by name, company or mobile…" emptyText="No active financier matches" onChange={(_, o) => { setFin(o); clear('fin') }} />
            </Field>
          </div>
        </Step>
        <Step n={6} title="Transaction reference">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Transaction reference" hint="Optional: UPI / GPay / bank / cheque reference"><input id="st-ref" className="input" value={txnRef} maxLength={80} onChange={(e) => setTxnRef(e.target.value)} placeholder={mode === 'Cash' ? '' : 'UPI / UTR / cheque no.'} /></Field>
            <Field label="Narration" hint="Optional"><input id="st-notes" className="input" value={notes} maxLength={200} onChange={(e) => setNotes(e.target.value)} /></Field>
          </div>
        </Step>
        <div className="flex items-center gap-2 px-5 py-3 border-t border-line bg-desk-panel">
          <button id="st-save" className="btn-primary" disabled={busy} onClick={save} title="Ctrl+S"><Save size={13} /> {busy ? 'Saving…' : 'Save Settlement'}</button>
        </div>
      </div>
      <Recent kind="settlement" bump={bump} />
    </div>
  )
}
