import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Download, Printer, Save } from 'lucide-react'
import { call, fdate, fmt, maskAadhaar, MODES, toPaise, today, uid } from '../api'
import { Badge, Field, Modal, MoneyInput, PageHeader, useAction, useLoad, useUI, Th } from '../ui'
import { DocModal, ReceiptDoc } from '../docs'
import { receiptPdf, savePdf, thermalPdf } from '../pdf'
import { ReceiptPrinter, ThermalReceipt, usePrintRoot, type ReceiptData } from '../receipt'
import { SearchSelect, type Opt } from '../SearchSelect'

export function ReceiptModal({ paymentId, onClose }: { paymentId: number; onClose: () => void }) {
  const { data: d } = useLoad(() => call<ReceiptData>('payments:receipt', { id: paymentId }), [paymentId])
  if (!d) return null
  return <DocModal title={`Receipt ${d.payment.receipt_no}`} onClose={onClose} render={() => <ReceiptDoc d={d} />} makePdf={() => receiptPdf(d)} fileName={`${d.payment.receipt_no}.pdf`} />
}

const ALL: Opt = { id: '', label: 'All Customers' }
const fileLabel = (r: any) => (r.file_no != null ? 'MK ' + String(r.file_no).padStart(4, '0') : r.agreement_no)
const agrOpt = (r: any): Opt => ({ id: String(r.agreement_id), label: `${fileLabel(r)} · ${r.reg_no}`, sub: `${r.customer_name} · ${r.make_model} · Outstanding ${fmt(r.outstanding)}` })

function Section({ n, title, children, tone, aside }: { n: number; title: string; children: React.ReactNode; tone?: 'view'; aside?: React.ReactNode }) {
  return (
    <section className={`border-b border-line last:border-b-0 ${tone === 'view' ? 'bg-desk-panel' : ''}`}>
      <div className="flex items-center gap-2 px-5 pt-3.5 pb-2">
        <span className="text-[11px] font-bold uppercase tracking-wider text-brand-700">{n}. {title}</span>
        {tone === 'view' && <span className="text-[10px] uppercase tracking-wider text-slate-400 border border-slate-300 rounded px-1">Read-only</span>}
        <span className="h-px flex-1 bg-line" />
        {aside}
      </div>
      <div className="px-5 pb-4">{children}</div>
    </section>
  )
}

type Job = { key: number; d: ReceiptData }

/** EMI Receipt workspace.
 *  Left: 1. customer / agreement selection → 2. View Details (read-only) → 3. Payment Entry → actions.
 *  Right: the receipt printer. Save records the payment and prints its receipt on the printer; Save and Print then
 *  opens the print dialog. The amount is applied by the existing payment logic (oldest unpaid
 *  EMI first; partial payments allowed). `agreementId` fixes the agreement (opened from an agreement's view). */
export function EmiReceiptForm({ agreementId, onSaved, onCancel, inModal }: { agreementId?: number; onSaved?: () => void; onCancel?: () => void; inModal?: boolean }) {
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
  const [mode, setMode] = useState('Cash') // Cash, Bank Account or GPay; the last two go through a bank account
  const [bankId, setBankId] = useState('')
  const [fin, setFin] = useState<Opt | null>(null)
  const [ref, setRef] = useState('')
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<'' | 'save' | 'print'>('')
  const inFlight = useRef(false)
  const [tab, setTab] = useState<'emis' | 'receipts'>('emis')
  // receipt printer
  const [job, setJob] = useState<Job | null>(null)
  const [ready, setReady] = useState(false) // the current receipt has finished printing on screen
  const [format, setFormat] = useState<'thermal' | 'a4'>('thermal')
  const [printNow, setPrintNow] = useState<'' | 'thermal' | 'a4'>('')
  const seq = useRef(0)
  const printWhenDone = useRef(0)
  const scroller = useRef<HTMLDivElement>(null)
  const printRoot = usePrintRoot()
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
  // the agreement's own financier is used (and fixed); an agreement without one may name a financier
  useEffect(() => { setFin(v?.agent_id ? { id: String(v.agent_id), label: v.agent_name } : null) }, [v?.agreement_id])
  const finLocked = !!v?.agent_id
  const searchFin = async (q: string) => (await call<any[]>('agents:list', { search: q })).map((a) => ({ id: String(a.id), label: a.name, sub: [a.company, a.agent_code].filter(Boolean).join(' · ') }))

  const activeBanks = (banks ?? []).filter((b) => b.status !== 'inactive')
  useEffect(() => { if (mode !== 'Cash' && !bankId && activeBanks.length === 1) setBankId(String(activeBanks[0].id)) }, [mode, banks])
  const nextDue = v?.emis?.find((e: any) => e.remaining > 0)
  const overdue = v?.emis?.filter((e: any) => e.overdue).length ?? 0

  // another agreement: the printer clears (a saved receipt of the previous agreement is not left on screen)
  useEffect(() => { if (job && String(job.d.payment.agreement_id) !== aid) { setJob(null); setReady(false) } }, [aid])

  const startJob = (d: ReceiptData, print = false) => {
    const key = ++seq.current
    printWhenDone.current = print ? key : 0
    setReady(false); setJob({ key, d })
  }
  const printed = (key: number) => {
    setReady(true)
    if (printWhenDone.current === key) { printWhenDone.current = 0; setPrintNow(format) }
  }
  // print: only the receipt goes to #print-root (the app, the form and the printer are hidden by the print styles)
  useEffect(() => {
    if (!printNow) return
    const t = requestAnimationFrame(() => { window.print(); setPrintNow('') })
    return () => cancelAnimationFrame(t)
  }, [printNow])

  /** the entered payment, checked; null (with the problems shown) when something is missing */
  const payload = () => {
    const e: Record<string, string> = {}
    const amt = toPaise(amount)
    if (!aid) e.agreement = 'Select the agreement / vehicle the EMI is being collected for.'
    if (amount === '' || amt == null || amt <= 0) e.amount = 'Enter the amount received (more than zero).'
    else if (v && amt > v.outstanding) e.amount = `Amount is more than the outstanding balance of ${fmt(v.outstanding)}.`
    if (!date) e.date = 'Select the payment date.'
    else if (date > today()) e.date = 'Payment date cannot be in the future.'
    if (!MODES.includes(mode)) e.mode = 'Select the payment mode.'
    else if (mode !== 'Cash' && !bankId) e.account = 'Select the bank account.'
    if (Object.keys(e).length) { setErrs(e); toast(Object.values(e)[0], 'err'); return null }
    return { agreement_id: Number(aid), amount: amt!, payment_date: date, mode, bank_account_id: mode === 'Cash' ? undefined : Number(bankId), txn_ref: ref.trim(), agent_id: fin ? Number(fin.id) : undefined }
  }

  const save = async (print: boolean) => {
    const p = payload()
    if (!p) return
    if (inFlight.current) return // a second click while saving is ignored (state updates are not instant)
    inFlight.current = true; setBusy(print ? 'print' : 'save')
    let r: any
    try {
      r = await run((confirmDuplicate) => call('payments:record', { ...p, client_token: token.current, confirmDuplicate }))
    } finally { inFlight.current = false; setBusy('') }
    if (!r) return
    token.current = uid() // the next receipt gets a new key
    toast(`Receipt saved${r.duplicate ? ' (already recorded)' : ''}${p.bank_account_id ? '' : ' and added to the cash book'}${fin ? ` · credited to ${fin.label}'s ledger` : ''}`)
    try {
      const d = await call<ReceiptData>('payments:receipt', { id: r.id }) // the saved receipt, with its real number
      startJob(d, print) // saved first; printing (or not) cannot undo the save
    } catch (e: any) { toast(e.message, 'err') }
    setAmount(''); setRef('')
    await loadAgreement(aid)
    onSaved?.()
  }
  /** an earlier receipt of this agreement, printed again on the printer */
  const reprint = async (id: number) => {
    try { startJob(await call<ReceiptData>('payments:receipt', { id })) } catch (e: any) { toast(e.message, 'err') }
  }

  const saved = !!job
  const canOutput = saved && ready && !printNow
  const fileName = job ? `${job.d.payment.receipt_no}${format === 'thermal' ? '' : '-A4'}.pdf` : ''
  const download = async () => {
    if (!job) return
    try {
      const path = await savePdf(format === 'thermal' ? thermalPdf(job.d) : receiptPdf(job.d), fileName)
      if (path) toast('PDF saved to ' + path)
    } catch (e: any) { toast('Could not save PDF: ' + e.message, 'err') }
  }

  const info = (k: string, x: React.ReactNode) => <div className="min-w-0"><div className="text-[11px] text-slate-500">{k}</div><div className="font-semibold text-ink truncate">{x}</div></div>
  const deskH = inModal ? 'h-[calc(100vh-170px)]' : 'h-[calc(100vh-150px)]'
  return (
    <div className={`grid gap-5 items-start ${inModal ? 'grid-cols-[minmax(0,45fr)_minmax(0,55fr)]' : 'grid-cols-1 xl:grid-cols-[minmax(0,45fr)_minmax(0,55fr)]'}`} id="emi-receipt">
      {/* ===== left: payment form ===== */}
      <div className="card overflow-hidden" id="rc-form" onKeyDown={(e) => { if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!busy) save(false) } }}>
        <Section n={1} title="Customer / Agreement">
          <div className="grid grid-cols-1 2xl:grid-cols-2 gap-3">
            <Field label="Customer">
              <SearchSelect id="rc-customer" value={cust.id} selected={cust} search={searchCust} disabled={!!agreementId} placeholder="All Customers" emptyText="No customer matches" onChange={(_, o) => pickCustomer(o)} />
            </Field>
            <Field label="Agreement / vehicle *" err={errs.agreement} hint={agreementId ? undefined : 'Search by customer name, file / agreement no. or registration no.'}>
              <SearchSelect id="rc-agreement" value={aid} selected={agr} disabled={!!agreementId} invalid={!!errs.agreement} clearable={!agreementId}
                placeholder={cust.id ? `Agreements of ${cust.label}…` : 'MK 0001, KL07AB1234 or customer name…'} emptyText={cust.id ? 'No open agreements for this customer' : 'No open agreement matches'}
                search={async (q) => (await openAgreements(q)).map(agrOpt)} onChange={pickAgreement} />
            </Field>
          </div>
        </Section>

        <Section n={2} title="View Details" tone="view">
          {!v ? <div className="text-[12px] text-slate-400 py-1">Select an agreement to see its details.</div> : <>
            <div className="grid grid-cols-3 gap-x-4 gap-y-2.5 mb-3 text-[12.5px]" id="rc-details">
              {info('Customer', v.customer_name)}
              {info('Vehicle', v.reg_no)}
              {info('File / agreement no.', fileLabel(v))}
              {info('Financier', v.agent_name || '—')}
              {info('Monthly EMI', fmt(v.emi_amount))}
              {info('EMI duration', `${v.emi_count} months`)}
              {info('Paid so far', fmt(v.paid))}
              {info('Outstanding', <span className="text-orange-600">{fmt(v.outstanding)}</span>)}
              {info('EMIs paid / pending', `${v.emis_paid} / ${v.emis_pending}`)}
              {info('Next due', nextDue ? `#${nextDue.emi_no} · ${fdate(nextDue.due_date)}` : '—')}
              {info('Next EMI balance', nextDue ? fmt(nextDue.remaining) : '—')}
              {info('Overdue EMIs', overdue ? <span className="text-red-600">{overdue}</span> : '0')}
            </div>
            <div className="seg mb-2" role="tablist">
              <button role="tab" aria-pressed={tab === 'emis'} onClick={() => setTab('emis')}>EMI schedule</button>
              <button role="tab" aria-pressed={tab === 'receipts'} onClick={() => setTab('receipts')} id="rc-tab-receipts">Receipts ({receipts.length})</button>
            </div>
            <div className="max-h-44 overflow-y-auto rounded-lg border border-line bg-surface">
              {tab === 'emis'
                ? <table className="w-full no-hover whitespace-nowrap [&_td]:py-2 [&_td]:px-2.5 [&_th]:px-2.5"><thead className="sticky top-0"><tr>{['EMI #', 'Due date', 'Balance due', 'Status'].map((h) => <Th key={h} h={h} />)}</tr></thead>
                  <tbody>{v.emis.map((e: any) => <tr key={e.id}><td className="td">{e.emi_no}</td><td className="td">{fdate(e.due_date)}</td><td className="td num">{fmt(e.remaining)}</td><td className="td"><Badge s={e.status} /></td></tr>)}</tbody></table>
                : <table className="w-full no-hover whitespace-nowrap [&_td]:py-2 [&_td]:px-2.5 [&_th]:px-2.5"><thead className="sticky top-0"><tr>{['Receipt', 'Date', 'Mode', 'Amount', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
                  <tbody>{receipts.length ? receipts.map((p) => <tr key={p.id}><td className="td font-mono text-[11px]">{p.receipt_no}</td><td className="td">{fdate(p.payment_date)}</td><td className="td">{p.mode}</td><td className="td num">{fmt(p.amount)}</td>
                    <td className="td text-right"><button className="btn-ghost btn-sm" title="Show this receipt on the printer" aria-label={`Reprint ${p.receipt_no}`} onClick={() => reprint(p.id)}><Printer size={12} /></button></td></tr>)
                    : <tr><td className="td text-slate-400" colSpan={5}>No receipts yet</td></tr>}</tbody></table>}
            </div>
          </>}
        </Section>

        <Section n={3} title="Payment Entry">
          <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
            <Field label="Payment amount (₹) *" err={errs.amount} hint={nextDue && !errs.amount ? `Next EMI balance: ${fmt(nextDue.remaining)}` : undefined}>
              <MoneyInput id="rc-amount" value={amount} onChange={(x) => { setAmount(x); clearErr('amount') }} disabled={!v} aria-invalid={!!errs.amount} />
            </Field>
            <Field label="Payment date *" err={errs.date}><input id="rc-date" type="date" className={`input ${errs.date ? 'input-err' : ''}`} value={date} max={today()} onChange={(e) => { setDate(e.target.value); clearErr('date') }} disabled={!v} /></Field>
            <Field label="Payment mode *" err={errs.mode} hint={mode === 'Cash' ? 'Added to the Cash Book' : 'Credited to the bank account'}>
              <select id="rc-mode" className="input" value={mode} onChange={(e) => { setMode(e.target.value); clearErr('mode'); clearErr('account') }} disabled={!v}>
                {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </Field>
            {mode === 'Cash' ? <div /> : <Field label="Bank account *" err={errs.account}>
              <select id="rc-bank" className={`input ${errs.account ? 'input-err' : ''}`} value={bankId} onChange={(e) => { setBankId(e.target.value); clearErr('account') }} disabled={!v}>
                <option value="">Choose…</option>
                {activeBanks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </Field>}
            <Field label="Financier" span={2} hint={!v ? undefined : finLocked ? "The agreement's financier: this receipt is credited to their ledger" : 'No financier is set on this agreement (optional)'}>
              <SearchSelect id="rc-financier" value={fin?.id ?? ''} selected={fin} search={searchFin} disabled={!v || finLocked} clearable={!finLocked}
                placeholder={v ? 'Search financier…' : ''} emptyText="No active financier matches" onChange={(_, o) => setFin(o)} />
            </Field>
            <Field label="Transaction reference" span={2} hint="Optional: UPI / GPay / bank / cheque reference"><input id="rc-ref" className="input" value={ref} maxLength={80} onChange={(e) => setRef(e.target.value)} placeholder={mode === 'Cash' ? '' : 'UPI / UTR / cheque no.'} disabled={!v} /></Field>
          </div>
        </Section>

        <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-t border-line bg-desk-panel">
          <span className="flex-1" />
          {onCancel && <button className="btn-ghost" onClick={onCancel}>Close</button>}
          <button id="rc-save-print" className="btn-ghost" disabled={!!busy || !v} onClick={() => save(true)}><Printer size={13} /> {busy === 'print' ? 'Saving…' : 'Save and Print'}</button>
          <button id="rc-save" className="btn-primary" disabled={!!busy || !v} onClick={() => save(false)} title="Ctrl+S"><Save size={13} /> {busy === 'save' ? 'Saving…' : 'Save'}</button>
        </div>
      </div>

      {/* ===== right: receipt printer ===== */}
      <div className={`card overflow-hidden flex flex-col ${inModal ? '' : 'xl:sticky xl:top-0'} ${deskH} min-h-[520px]`} id="rc-printer-panel">
        <div className="flex items-center gap-2 px-4 h-12 border-b border-line shrink-0">
          <span className="text-[14px] font-semibold text-ink">Receipt</span>
          <span id="rc-receipt-status" className={`text-[11px] font-medium rounded-full px-2 py-0.5 ring-1 ring-inset ${!job ? 'bg-desk-panel text-slate-500 ring-line' : job.d.payment.status === 'void' ? 'bg-red-50 text-red-700 ring-red-600/15' : 'bg-emerald-50 text-emerald-700 ring-emerald-600/15'}`}>
            {!job ? 'No receipt yet' : job.d.payment.status === 'void' ? `${job.d.payment.receipt_no} · voided` : `Saved · ${job.d.payment.receipt_no}`}
          </span>
          <span className="flex-1" />
          <div className="seg" role="group" aria-label="Paper size">
            <button aria-pressed={format === 'thermal'} onClick={() => setFormat('thermal')} title="80 mm thermal roll">Thermal</button>
            <button aria-pressed={format === 'a4'} onClick={() => setFormat('a4')} title="A4 sheet">A4</button>
          </div>
          <button id="rc-pdf" className="btn-ghost btn-sm" disabled={!canOutput} onClick={download} title={saved ? 'Save the receipt as a PDF' : 'Save the payment first'}><Download size={13} /> PDF</button>
          <button id="rc-print" className="btn-primary btn-sm" disabled={!canOutput} onClick={() => setPrintNow(format)} title={saved ? 'Print this receipt' : 'Save the payment first'}><Printer size={13} /> Print Receipt</button>
        </div>
        <div ref={scroller} className="rp-stage flex-1 min-h-0 overflow-y-auto">
          <ReceiptPrinter job={job} onDone={printed} scroller={scroller} />
        </div>
      </div>

      {printNow && job && printRoot && createPortal(
        printNow === 'thermal' ? <div className="print-thermal"><ThermalReceipt d={job.d} /></div> : <ReceiptDoc d={job.d} />, printRoot)}
    </div>
  )
}

/** the same EMI Receipt, opened for one agreement from EMI Management or an agreement's detail view */
export function PaymentModal({ agreementId, onClose, onDone }: { agreementId?: number; emiId?: number; onClose: () => void; onDone?: () => void }) {
  return (
    <Modal title="EMI Receipt" onClose={onClose} width="max-w-[1320px]">
      <EmiReceiptForm agreementId={agreementId} onSaved={onDone} onCancel={onClose} inModal />
    </Modal>
  )
}

/** Transactions → EMI Receipt */
export default function EmiReceipt() {
  const { refresh } = useUI()
  return (
    <div className="max-w-[1760px]">
      <PageHeader title="EMI Receipt" subtitle="Enter the payment on the left; save and print its receipt on the right." />
      <EmiReceiptForm onSaved={refresh} />
    </div>
  )
}
