import React, { useEffect, useRef, useState } from 'react'
import { Printer, Save } from 'lucide-react'
import { call, fdate, fmt, maskAadhaar, toPaise, today, uid } from '../api'
import { Badge, Field, Modal, MoneyInput, PageHeader, useAction, useLoad, useUI, Th } from '../ui'
import { DocModal, ReceiptDoc } from '../docs'
import { receiptPdf } from '../pdf'
import { SearchSelect, type Opt } from '../SearchSelect'

export function ReceiptModal({ paymentId, onClose }: { paymentId: number; onClose: () => void }) {
  const { data: d } = useLoad(() => call('payments:receipt', { id: paymentId }), [paymentId])
  if (!d) return null
  return <DocModal title={`Receipt ${d.payment.receipt_no}`} onClose={onClose} render={() => <ReceiptDoc d={d} />} makePdf={() => receiptPdf(d)} fileName={`${d.payment.receipt_no}.pdf`} />
}

const ALL: Opt = { id: '', label: 'All Customers' }
const fileLabel = (r: any) => (r.file_no != null ? 'MK ' + String(r.file_no).padStart(4, '0') : r.agreement_no)
const agrOpt = (r: any): Opt => ({ id: String(r.agreement_id), label: `${fileLabel(r)} · ${r.reg_no}`, sub: `${r.customer_name} · ${r.make_model} · Outstanding ${fmt(r.outstanding)}` })

function Section({ n, title, children, tone }: { n: number; title: string; children: React.ReactNode; tone?: 'view' }) {
  return (
    <section className={`border-b border-slate-200 last:border-b-0 ${tone === 'view' ? 'bg-slate-50' : ''}`}>
      <div className="flex items-center gap-2 px-5 pt-3 pb-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-brand-700">{n}. {title}</span>
        {tone === 'view' && <span className="text-[10px] uppercase tracking-wider text-slate-400 border border-slate-300 rounded px-1">Read-only</span>}
        <span className="h-px flex-1 bg-slate-200" />
      </div>
      <div className="px-5 pb-4">{children}</div>
    </section>
  )
}

/** EMI Receipt: 1. customer / agreement selection → 2. View Details (read-only) → 3. Payment Entry → 4. Save / Save and Print.
 *  The amount is applied automatically by the existing payment logic (oldest unpaid EMI first; partial payments allowed).
 *  `agreementId` fixes the agreement (used when opened from EMI Management or an agreement's detail view). */
export function EmiReceiptForm({ agreementId, onSaved, onCancel }: { agreementId?: number; onSaved?: () => void; onCancel?: () => void }) {
  const run = useAction()
  const { toast } = useUI()
  const token = useRef(uid()) // idempotency key: one key per receipt, so a double click or resubmit can never save twice
  const { data: banks } = useLoad(() => call<any[]>('bank:list', {}), [])
  const [cust, setCust] = useState<Opt>(ALL)
  const [agr, setAgr] = useState<Opt | null>(null)
  const [aid, setAid] = useState(agreementId ? String(agreementId) : '')
  const [v, setV] = useState<any>(null)
  const [receipts, setReceipts] = useState<any[]>([])
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(today())
  const [account, setAccount] = useState('cash') // 'cash' or 'bank:<id>' — from the Accounts module
  const [ref, setRef] = useState('')
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const inFlight = useRef(false)
  const [printId, setPrintId] = useState<number | null>(null)
  const clearErr = (k: string) => setErrs((e) => { const n = { ...e }; delete n[k]; return n })

  const loadAgreement = async (id: string) => {
    if (!id) { setV(null); setReceipts([]); return }
    const d = await call<any>('vehicles:get', { agreement_id: Number(id) })
    setV(d); setReceipts(await call<any[]>('payments:list', { agreementId: Number(id) }))
    if (!agr || agr.id !== id) setAgr(agrOpt({ ...d, agreement_id: d.agreement_id }))
  }
  useEffect(() => { loadAgreement(aid).catch((e) => toast(e.message, 'err')) }, [aid])

  const searchCust = async (q: string) => [...(q ? [] : [ALL]), ...(await call<any[]>('customers:list', { search: q })).map((c) => ({ id: String(c.id), label: c.name, sub: [c.aadhaar_last4 ? maskAadhaar(c.aadhaar_last4) : '', c.mobile].filter(Boolean).join(' · ') }))]
  const openAgreements = async (q: string, customerId = cust.id) =>
    (await call<any[]>('vehicles:list', { search: q, customerId: customerId ? Number(customerId) : undefined })).filter((r) => r.agreement_id && (r.outstanding > 0 || String(r.agreement_id) === aid))
  const pickCustomer = async (o: Opt | null) => {
    const c = o ?? ALL
    setCust(c); clearErr('agreement')
    if (aid && v && c.id && String(v.customer_id) !== c.id) { setAid(''); setAgr(null) }
    if (c.id) { const list = await openAgreements('', c.id); if (list.length === 1) { setAgr(agrOpt(list[0])); setAid(String(list[0].agreement_id)) } }
  }
  const pickAgreement = (id: string, o: Opt | null) => { setAgr(o); setAid(id); clearErr('agreement'); setAmount(''); setErrs({}) }
  useEffect(() => { if (v && (!cust.id || cust.id !== String(v.customer_id))) setCust({ id: String(v.customer_id), label: v.customer_name }) }, [v?.agreement_id])

  const activeBanks = (banks ?? []).filter((b) => b.status !== 'inactive')
  const nextDue = v?.emis?.find((e: any) => e.remaining > 0)
  const overdue = v?.emis?.filter((e: any) => e.overdue).length ?? 0

  const save = async (print: boolean) => {
    const e: Record<string, string> = {}
    const amt = toPaise(amount)
    if (!aid) e.agreement = 'Select the agreement / vehicle the EMI is being collected for.'
    if (amount === '' || amt == null || amt <= 0) e.amount = 'Enter the amount received (more than zero).'
    else if (v && amt > v.outstanding) e.amount = `Amount is more than the outstanding balance of ${fmt(v.outstanding)}.`
    if (!date) e.date = 'Select the payment date.'
    else if (date > today()) e.date = 'Payment date cannot be in the future.'
    if (account !== 'cash' && !/^bank:\d+$/.test(account)) e.account = 'Select the payment mode.'
    if (Object.keys(e).length) { setErrs(e); toast(Object.values(e)[0], 'err'); return }
    if (inFlight.current) return // a second click while saving is ignored (state updates are not instant)
    inFlight.current = true; setBusy(true)
    const bankId = account.startsWith('bank:') ? Number(account.slice(5)) : undefined
    let r: any
    try {
      r = await run((confirmDuplicate) => call('payments:record', {
        agreement_id: Number(aid), amount: amt, payment_date: date, mode: bankId ? 'Bank' : 'Cash', bank_account_id: bankId, txn_ref: ref.trim(), client_token: token.current, confirmDuplicate,
      }))
    } finally { inFlight.current = false; setBusy(false) }
    if (!r) return
    token.current = uid() // the next receipt gets a new key
    toast(`Receipt saved${r.duplicate ? ' (already recorded)' : ''}${bankId ? '' : ' and added to the cash book'}`)
    setAmount(''); setRef('')
    await loadAgreement(aid)
    onSaved?.()
    if (print) setPrintId(r.id) // saved first; printing (or not) cannot undo the save
  }

  const info = (k: string, x: React.ReactNode) => <div><div className="text-[11px] text-slate-500">{k}</div><div className="font-semibold text-slate-800">{x}</div></div>
  return (
    <div className="card overflow-hidden" onKeyDown={(e) => { if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!busy) save(false) } }}>
      <Section n={1} title="Customer / Agreement Selection">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Customer">
            <SearchSelect id="rc-customer" value={cust.id} selected={cust} search={searchCust} disabled={!!agreementId} placeholder="All Customers" emptyText="No customer matches" onChange={(_, o) => pickCustomer(o)} />
          </Field>
          <Field label="Agreement / vehicle *" err={errs.agreement} hint={agreementId ? undefined : 'Search by file / agreement number, vehicle registration or customer name'}>
            <SearchSelect id="rc-agreement" value={aid} selected={agr} disabled={!!agreementId} invalid={!!errs.agreement} clearable={!agreementId}
              placeholder={cust.id ? `Agreements of ${cust.label}…` : 'MK 0001, KL07AB1234 or customer name…'} emptyText={cust.id ? 'No open agreements for this customer' : 'No open agreement matches'}
              search={async (q) => (await openAgreements(q)).map(agrOpt)} onChange={pickAgreement} />
          </Field>
        </div>
      </Section>

      <Section n={2} title="View Details" tone="view">
        {!v ? <div className="text-[12px] text-slate-400 py-2">Select an agreement to see its details.</div> : <>
          <div className="grid grid-cols-6 gap-3 mb-3" id="rc-details">
            {info('Customer', v.customer_name)}
            {info('Vehicle', <>{v.reg_no} <span className="font-normal text-slate-500">· {v.make_model}</span></>)}
            {info('Agreement / file no.', fileLabel(v))}
            {info('Monthly EMI', fmt(v.emi_amount))}
            {info('EMI duration', `${v.emi_count} months`)}
            {info('EMI start date', fdate(v.start_date))}
            {info('Total payable', fmt(v.total_payable))}
            {info('Paid so far', fmt(v.paid))}
            {info('Outstanding', <span className="text-orange-600">{fmt(v.outstanding)}</span>)}
            {info('EMIs paid / pending', `${v.emis_paid} / ${v.emis_pending}`)}
            {info('Next due', nextDue ? `#${nextDue.emi_no} · ${fdate(nextDue.due_date)} · ${fmt(nextDue.remaining)}` : '—')}
            {info('Overdue EMIs', overdue ? <span className="text-red-600">{overdue}</span> : '0')}
          </div>
          <div className="grid grid-cols-[2fr_1fr] gap-4">
            <div className="max-h-52 overflow-y-auto rounded border border-slate-200 bg-surface">
              <table className="w-full no-hover"><thead className="sticky top-0"><tr>{['EMI #', 'Due date', 'Amount', 'Paid', 'Balance', 'Status'].map((h) => <Th key={h} h={h} />)}</tr></thead>
                <tbody>{v.emis.map((e: any) => <tr key={e.id}><td className="td">{e.emi_no}</td><td className="td">{fdate(e.due_date)}</td><td className="td num">{fmt(e.total_due)}</td><td className="td num">{fmt(e.paid)}</td><td className="td num">{fmt(e.remaining)}</td><td className="td"><Badge s={e.status} /></td></tr>)}</tbody></table>
            </div>
            <div className="max-h-52 overflow-y-auto rounded border border-slate-200 bg-surface">
              <table className="w-full no-hover"><thead className="sticky top-0"><tr>{['Receipt', 'Date', 'Amount', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
                <tbody>{receipts.length ? receipts.map((p) => <tr key={p.id}><td className="td font-mono text-[11px]">{p.receipt_no}</td><td className="td">{fdate(p.payment_date)}</td><td className="td num">{fmt(p.amount)}</td>
                  <td className="td text-right"><button className="btn-ghost btn-sm" title="Print this receipt again" aria-label={`Print ${p.receipt_no}`} onClick={() => setPrintId(p.id)}><Printer size={12} /></button></td></tr>)
                  : <tr><td className="td text-slate-400" colSpan={4}>No receipts yet</td></tr>}</tbody></table>
            </div>
          </div>
        </>}
      </Section>

      <Section n={3} title="Payment Entry">
        <div className="grid grid-cols-4 gap-4">
          <Field label="Payment amount (₹) *" err={errs.amount} hint={nextDue && !errs.amount ? `Next EMI balance: ${fmt(nextDue.remaining)}` : undefined}>
            <MoneyInput id="rc-amount" value={amount} onChange={(x) => { setAmount(x); clearErr('amount') }} disabled={!v} aria-invalid={!!errs.amount} />
          </Field>
          <Field label="Payment date *" err={errs.date}><input id="rc-date" type="date" className={`input ${errs.date ? 'input-err' : ''}`} value={date} max={today()} onChange={(e) => { setDate(e.target.value); clearErr('date') }} disabled={!v} /></Field>
          <Field label="Payment mode *" err={errs.account} hint={account === 'cash' ? 'Added to the Cash Book' : 'Credited to this bank account'}>
            <select id="rc-mode" className="input" value={account} onChange={(e) => { setAccount(e.target.value); clearErr('account') }} disabled={!v}>
              <option value="cash">Cash</option>
              {activeBanks.map((b) => <option key={b.id} value={`bank:${b.id}`}>{b.name}</option>)}
            </select>
          </Field>
          <Field label="Transaction reference" hint="Optional"><input id="rc-ref" className="input" value={ref} maxLength={80} onChange={(e) => setRef(e.target.value)} placeholder={account === 'cash' ? '' : 'UPI / cheque / UTR no.'} disabled={!v} /></Field>
        </div>
      </Section>

      <div className="flex items-center gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50">
        <button id="rc-save" className="btn-primary" disabled={busy || !v} onClick={() => save(false)} title="Ctrl+S"><Save size={13} /> Save</button>
        <button id="rc-save-print" className="btn-ghost" disabled={busy || !v} onClick={() => save(true)}><Printer size={13} /> Save and Print</button>
        {onCancel && <button className="btn-ghost ml-auto" onClick={onCancel}>Close</button>}
      </div>
      {printId && <ReceiptModal paymentId={printId} onClose={() => setPrintId(null)} />}
    </div>
  )
}

/** the same EMI Receipt, opened for one agreement from EMI Management or an agreement's detail view */
export function PaymentModal({ agreementId, onClose, onDone }: { agreementId?: number; emiId?: number; onClose: () => void; onDone?: () => void }) {
  return (
    <Modal title="EMI Receipt" onClose={onClose} width="max-w-5xl">
      <div className="-m-5"><EmiReceiptForm agreementId={agreementId} onSaved={onDone} onCancel={onClose} /></div>
    </Modal>
  )
}

/** Transactions → EMI Receipt */
export default function EmiReceipt() {
  const { refresh } = useUI()
  return (
    <div className="max-w-6xl">
      <PageHeader title="EMI Receipt" subtitle="Collect an EMI: choose the agreement, check its details, enter the payment and save." />
      <EmiReceiptForm onSaved={refresh} />
    </div>
  )
}
