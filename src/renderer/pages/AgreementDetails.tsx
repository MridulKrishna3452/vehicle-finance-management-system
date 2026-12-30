import React, { useEffect, useState } from 'react'
import { FileText, Pencil, Trash2, Receipt } from 'lucide-react'
import { DocModal } from '../docs'
import { agreementPdf } from '../pdf'
import { AgreementDocument } from '../registers'
import { call, fdate, fmt, maskAadhaar, today } from '../api'
import { Empty, useAction, useLoad, useUI } from '../ui'
import { PaymentModal } from './Payments'
import { SearchSelect, type Opt } from '../SearchSelect'
import { VehicleForm, fileNoLabel, RTO_DATES } from './Vehicles'

/** One shared Agreement Details panel (Agreement Listing and Dashboard): the agreement summary, its actions
 *  (Edit, Record Payment, Delete) and the record tabs. Everything shown is read from the stored agreement, EMI
 *  schedule, receipts and journal; nothing is copied. Saving anywhere calls refresh(), so every view reloads. */

// ---- the agreement the user last selected (shared by Finance Agreement, Agreement Listing and Dashboard) ----
let lastSelected: number | null = null
export const rememberAgreement = (id: number | null) => { lastSelected = id }
export const lastAgreement = () => lastSelected

const TH = 'th sticky top-0 z-[1]'
const TD = 'td whitespace-nowrap'
const NUM = TD + ' num tabular-nums'
const fileText = (v: any) => (v.file_no != null ? fileNoLabel(v.file_no) : v.agreement_no ?? '')

type DTab = 'schedule' | 'txn' | 'hirer' | 'guarantor' | 'article' | 'rto' | 'agreement' | 'accounts' | 'notes'
const DTABS: [DTab, string][] = [['schedule', 'Schedule'], ['txn', 'Transaction'], ['hirer', 'Hirer Details'], ['guarantor', 'Guarantor'], ['article', 'Vehicle'], ['rto', 'Insurance & RTO'], ['agreement', 'Agreement Details'], ['accounts', 'Accounts'], ['notes', 'Notepad']]

/** search bar: find an agreement by file / agreement number, registration, customer name or mobile */
const agrOpt = (r: any): Opt => ({ id: String(r.agreement_id), label: `${fileText(r)} · ${r.reg_no}`, sub: `${r.customer_name} · ${r.make_model} · Outstanding ${fmt(r.outstanding)}` })
export function AgreementSearch({ id, value, onChange }: { id: string; value: number | null; onChange: (agreementId: number | null) => void }) {
  const [sel, setSel] = useState<Opt | null>(null)
  // show the chosen agreement's label when it was selected elsewhere (Finance Agreement, Dashboard, global search)
  useEffect(() => {
    if (value == null) { setSel(null); return }
    if (sel?.id === String(value)) return
    call<any>('vehicles:get', { agreement_id: value }).then((r) => setSel(agrOpt(r))).catch(() => setSel(null))
  }, [value])
  const search = async (q: string) => (await call<any[]>('vehicles:list', { search: q })).filter((r) => r.agreement_id).slice(0, 30).map(agrOpt)
  return (
    <SearchSelect id={id} value={value != null ? String(value) : ''} selected={sel} search={search} clearable
      placeholder="Search file no., customer name, mobile or registration…" emptyText="No agreement matches"
      onChange={(v, o) => { setSel(o); const n = v ? Number(v) : null; rememberAgreement(n); onChange(n) }} />
  )
}

export function AgreementDetails({ agreementId, onDeleted, className = '' }: { agreementId: number | null; onDeleted?: () => void; className?: string }) {
  const { toast, confirm, refresh } = useUI()
  const [tab, setTab] = useState<DTab>('schedule')
  const [edit, setEdit] = useState<any | null>(null)
  const [pay, setPay] = useState(false)
  const [doc, setDoc] = useState(false)
  const { data: d, reload } = useLoad(() => (agreementId ? call<any>('agreements:view', { agreement_id: agreementId }) : Promise.resolve(null)), [agreementId])
  const sel = agreementId && d && d.agreement_id === agreementId ? d : null

  const remove = async () => {
    if (!sel) return
    if (!(await confirm({ title: 'Delete', danger: true, confirmText: 'Delete', message: `Remove ${sel.reg_no} (${fileText(sel)})? It is archived: its agreement, EMI schedule, receipts and accounting history are kept. Vehicles with an outstanding balance cannot be removed.` }))) return
    try { await call('vehicles:archive', { id: sel.vehicle_id }); toast('Vehicle archived'); rememberAgreement(null); onDeleted?.(); refresh() } catch (e: any) { toast(e.message, 'err') }
  }

  return (
    <div className={`card flex flex-col overflow-hidden ${className}`} id="agreement-details">
      <div className="flex items-center gap-3 px-5 h-14 border-b border-line shrink-0">
        {sel ? <div className="min-w-0 flex items-baseline gap-2"><span className="text-[15px] font-semibold font-mono text-ink" id="ad-file">{fileText(sel)}</span>
          <span className="text-[13px] text-slate-500 truncate" id="ad-summary">{sel.customer_name} · {sel.reg_no} · {sel.make_model}</span>
          <span className="text-[13px] text-slate-500 whitespace-nowrap">· Outstanding <b className="text-ink tabular-nums" id="ad-outstanding">{fmt(sel.outstanding)}</b></span></div>
          : <span className="text-[13px] text-slate-500">{agreementId ? 'Loading…' : 'No agreement selected'}</span>}
        <div className="ml-auto flex gap-1.5 shrink-0">
          <button id="ad-edit" className="btn-ghost btn-sm" disabled={!sel} onClick={() => setEdit(sel)}><Pencil size={13} /> Edit</button>
          <button id="ad-document" className="btn-ghost btn-sm" disabled={!sel} onClick={() => setDoc(true)} title="Preview, print or save the Vehicle Finance Agreement"><FileText size={13} /> Agreement Document</button>
          <button id="ad-pay" className="btn-primary btn-sm" disabled={!sel || sel.outstanding <= 0} onClick={() => setPay(true)}><Receipt size={13} /> Record Payment</button>
          <button id="ad-delete" className="btn-danger-soft btn-sm" disabled={!sel} onClick={remove}><Trash2 size={13} /> Delete</button>
        </div>
      </div>
      <div className="tabbar shrink-0" role="tablist" id="ad-tabs">
        {DTABS.map(([k, label]) => <button key={k} id={`ad-tab-${k}`} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={tab === k ? 'tab-on' : 'tab-off'}>{label}</button>)}
      </div>
      <div className="flex-1 overflow-auto min-h-0" id="ad-detail">
        {sel ? <AgreementRecord d={sel} tab={tab} onChanged={() => { reload(); refresh() }} />
          : agreementId ? <div className="p-5 text-slate-400 text-[12.5px]">Loading…</div>
          : <Empty text="Search for an agreement above and select it to see its schedule, receipts and full record." />}
      </div>
      {edit && <VehicleForm initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
      {pay && sel && <PaymentModal agreementId={sel.agreement_id} onClose={() => setPay(false)} onDone={refresh} />}
      {doc && sel && <AgreementDocModal agreementId={sel.agreement_id} onClose={() => setDoc(false)} />}
    </div>
  )
}

/** the Vehicle Finance Agreement document for one agreement: preview, Print and Download PDF (read-only) */
function AgreementDocModal({ agreementId, onClose }: { agreementId: number; onClose: () => void }) {
  const { data: d } = useLoad(() => call<any>('agreements:document', { agreement_id: agreementId }), [agreementId])
  if (!d) return null
  return <DocModal title={`Vehicle Finance Agreement · ${fileText(d)}`} onClose={onClose} render={() => <AgreementDocument d={d} />} makePdf={() => agreementPdf(d)}
    fileName={`agreement-${fileText(d).replace(/\s+/g, '-')}.pdf`} />
}

/** label / value pairs in a quiet grid; the last item stretches over any empty cells so a row never ends in a gap */
function Info({ items, cols = 3 }: { items: [string, React.ReactNode][]; cols?: number }) {
  const rem = items.length % cols
  return (
    <div className="grid rounded-lg border border-line overflow-hidden bg-line gap-px" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {items.map(([k, x], i) => <div key={k} className="flex bg-surface text-[13px]" style={rem && i === items.length - 1 ? { gridColumn: `span ${cols - rem + 1} / span ${cols - rem + 1}` } : undefined}>
        <div className="w-40 shrink-0 bg-desk-panel px-3 py-2 text-slate-500">{k}</div><div className="px-3 py-2 font-medium text-ink break-words whitespace-pre-line min-w-0">{x === '' || x == null ? '—' : x}</div></div>)}
    </div>
  )
}
const Head = ({ t }: { t: string }) => <div className="pt-4 pb-2 first:pt-0 eyebrow">{t}</div>

function AgreementRecord({ d, tab, onChanged }: { d: any; tab: DTab; onChanged: () => void }) {
  const pad = 'p-5'
  if (tab === 'schedule') {
    const byEmi = new Map<number, any[]>()
    for (const r of d.receipts) byEmi.set(r.emi_id, [...(byEmi.get(r.emi_id) ?? []), r])
    const fees = d.emis.some((e: any) => e.late_fee > 0) // charged earlier: still part of the balance, so still shown
    const tot = { due: 0, fee: 0, rec: 0, bal: 0 }
    const out: React.ReactNode[] = []
    for (const e of d.emis) {
      tot.due += e.amount_due; tot.fee += e.late_fee ?? 0; tot.bal += e.remaining
      const rs = byEmi.get(e.id) ?? []
      const cls = e.status === 'Paid' ? 'text-emerald-700' : e.overdue ? 'text-red-600' : e.status === 'Partially Paid' ? 'text-amber-600' : 'text-slate-500'
      ;(rs.length ? rs : [null]).forEach((r: any, i: number) => {
        if (r) tot.rec += r.amount
        out.push(<tr key={e.id + '-' + i} className={i ? '' : 'border-t border-slate-200'}>
          <td className={TD + ' text-center'}>{i ? '' : e.emi_no}</td>
          <td className={TD}>{i ? '' : fdate(e.due_date)}</td>
          <td className={NUM}>{i ? '' : fmt(e.amount_due)}</td>
          {fees && <td className={NUM}>{i || !e.late_fee ? '' : fmt(e.late_fee)}</td>}
          <td className={NUM + ' font-semibold'}>{r ? fmt(r.amount) : ''}</td>
          <td className={TD}>{r ? fdate(r.payment_date) : ''}</td>
          <td className={TD}>{r ? (r.mode === 'Cash' ? 'Cash' : `${r.mode}${r.bank_name ? ' · ' + r.bank_name : ''}`) : ''}</td>
          <td className={TD + ' font-mono'}>{r?.txn_ref || ''}</td>
          <td className={TD + ' whitespace-normal'}>{r?.notes || ''}</td>
          <td className={TD + ' font-mono'}>{r?.receipt_no || ''}</td>
          <td className={NUM}>{i < (rs.length || 1) - 1 ? '' : fmt(e.remaining)}</td>
          <td className={TD + ' ' + cls}>{i ? '' : e.overdue && e.status !== 'Paid' ? 'Overdue' : e.status}</td>
        </tr>)
      })
    }
    return (
      <table className="w-full border-collapse no-hover" id="ad-schedule">
        <thead><tr>{['Due No.', 'Due Date', 'EMI Amount', ...(fees ? ['Late Fee'] : []), 'Received Amt', 'Receipt Date', 'Cash / Bank', 'Txn Ref.', 'Narration', 'R. No.', 'Balance', 'Status'].map((h) => <th key={h} className={TH + (/Amount|Amt|Fee|Balance/.test(h) ? ' num' : '')}>{h}</th>)}</tr></thead>
        <tbody>{out}</tbody>
        <tfoot><tr className="bg-slate-50 font-semibold">
          <td className={TD} colSpan={2}>Total ({d.emis.length} EMIs)</td><td className={NUM}>{fmt(tot.due)}</td>{fees && <td className={NUM}>{fmt(tot.fee)}</td>}
          <td className={NUM}>{fmt(tot.rec)}</td><td className={TD} colSpan={5} /><td className={NUM + ' text-orange-600'}>{fmt(tot.bal)}</td><td className={TD} />
        </tr></tfoot>
      </table>)
  }
  if (tab === 'txn') {
    const dr = d.transactions.reduce((s: number, t: any) => s + t.debit, 0), cr = d.transactions.reduce((s: number, t: any) => s + t.credit, 0)
    return (
      <table className="w-full border-collapse no-hover" id="ad-txn">
        <thead><tr>{['Date', 'Entry No.', 'Type', 'Particulars', 'Narration', 'Debit', 'Credit', 'Balance'].map((h) => <th key={h} className={TH + (/Debit|Credit|Balance/.test(h) ? ' num' : '')}>{h}</th>)}</tr></thead>
        <tbody>{d.transactions.map((t: any, i: number) => <tr key={i}>
          <td className={TD}>{fdate(t.entry_date)}</td><td className={TD + ' font-mono'}>{t.entry_no}</td><td className={TD}>{t.voucher_type}</td><td className={TD}>{t.counter}</td>
          <td className={TD + ' whitespace-normal'}>{t.narration}</td><td className={NUM}>{t.debit ? fmt(t.debit) : ''}</td><td className={NUM}>{t.credit ? fmt(t.credit) : ''}</td>
          <td className={NUM}>{fmt(Math.abs(t.balance))} {t.balance >= 0 ? 'Dr' : 'Cr'}</td></tr>)}</tbody>
        <tfoot><tr className="bg-slate-50 font-semibold"><td className={TD} colSpan={5}>Total · hirer's account for this agreement (Customer Receivables)</td><td className={NUM}>{fmt(dr)}</td><td className={NUM}>{fmt(cr)}</td><td className={NUM}>{fmt(Math.abs(dr - cr))} {dr - cr >= 0 ? 'Dr' : 'Cr'}</td></tr></tfoot>
        {!d.transactions.length && <caption className="caption-bottom p-3 text-slate-400 text-[12.5px]">No accounting entries for this agreement.</caption>}
      </table>)
  }
  if (tab === 'hirer') {
    const c = d.hirer
    if (!c) return <div className={pad}><Info items={[['Customer', d.customer_name]]} /></div>
    return (
      <div className={pad} id="ad-hirer">
        <Head t="Customer" />
        {/* City and PIN code are not shown here (they stay in Customer Master); nine fields fill three full rows, the address runs full width */}
        <Info items={[['Customer code', c.customer_code], ['Customer name', c.name], ['Father / Spouse', c.father_name], ['Aadhaar number', c.aadhaar_last4 ? maskAadhaar(c.aadhaar_last4) : 'Not on file'], ['Mobile', c.mobile], ['Alternate mobile', c.alt_mobile],
          ['WhatsApp', c.whatsapp], ['Email', c.email], ['Status', c.status === 'active' ? 'Active' : 'Archived']]} />
        <div className="mt-2"><Info cols={1} items={[['Address', c.address]]} /></div>
        <Head t="Bank details" />
        <Info items={[['Bank name', c.bank_name], ['Branch', c.bank_branch], ['Account holder', c.bank_holder], ['Account number', c.bank_account], ['IFSC', c.bank_ifsc], ['Cheque number', c.cheque_no]]} />
        {c.notes && <><Head t="Customer notes" /><div className="border border-slate-200 px-2 py-1.5 text-[12.5px] whitespace-pre-line">{c.notes}</div></>}
      </div>)
  }
  if (tab === 'guarantor') {
    const g = d.guarantor, f = d.financier
    return (
      <div className={pad}>
        <Head t="Guarantor" />
        {g ? <Info items={[['Name', g.name], ['Customer code', g.customer_code], ['Father / Spouse', g.father_name], ['Aadhaar number', g.aadhaar_last4 ? maskAadhaar(g.aadhaar_last4) : 'Not on file'], ['Mobile', g.mobile], ['Address', g.address]]} />
          : <div className="border border-slate-200 px-2 py-1.5 text-[12.5px] text-slate-500">No guarantor selected for this agreement.</div>}
        {d.guarantors?.length > 0 && <><Head t="Guarantors recorded earlier" />
          <table className="w-full border-collapse no-hover"><thead><tr>{['Slot', 'Name', 'Relation', 'Mobile', 'Address'].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
            <tbody>{d.guarantors.map((x: any) => <tr key={x.id}><td className={TD}>{x.slot}</td><td className={TD}>{x.name}</td><td className={TD}>{x.relation ?? ''}</td><td className={TD}>{x.mobile}</td><td className={TD + ' whitespace-normal'}>{x.address}</td></tr>)}</tbody></table></>}
        <Head t="Financier" />
        {f ? <Info items={[['Company', f.company], ['Name', f.name], ['Code', f.agent_code], ['Mobile', f.mobile], ['Alternate contact', f.alt_contact], ['Address', [f.address, f.city, f.district, f.pin_code].filter(Boolean).join(', ')]]} />
          : <div className="border border-slate-200 px-2 py-1.5 text-[12.5px] text-slate-500">Direct finance (no financier).</div>}
      </div>)
  }
  if (tab === 'article') return (
    <div className={pad}><Info items={[['Registration number', d.reg_no], ...((d.make ? [['Make', d.make], ['Model', d.model]] : [['Make & model', d.make_model]]) as [string, string][]), ['Vehicle category', d.vehicle_type], ['Chassis number', d.chassis_no], ['Engine number', d.engine_no], ['Colour', d.colour],
      ['Registration date', fdate(d.registration_date)], ['RC number', d.rc_number], ['Vehicle code', d.vehicle_code]]} /></div>)
  if (tab === 'rto') return (
    <div className={pad}>
      <Head t="RC details" />
      <Info items={[['RC owner name', d.rc_owner], ['RC endorsed', d.rc_endorsed], ['RC with', d.rc_with]]} />
      <Info cols={1} items={[['RC details / notes', d.rc_details]]} />
      <Head t="Validity" />
      <table className="border-collapse no-hover" id="ad-rto"><thead><tr>{['', 'From date', 'Expiry date'].map((h) => <th key={h} className={TH + ' w-44'}>{h}</th>)}</tr></thead>
        <tbody>{RTO_DATES.map(([k, label]) => { const exp = d[k + '_to'] && d[k + '_to'] < today(); return <tr key={k}><td className={TD + ' font-semibold bg-slate-50'}>{label}</td><td className={TD}>{fdate(d[k + '_from']) || '—'}</td>
          <td className={TD + (exp ? ' text-red-600 font-semibold' : '')}>{fdate(d[k + '_to']) || '—'}{exp ? ' (expired)' : ''}</td></tr> })}</tbody></table>
    </div>)
  if (tab === 'agreement') return (
    <div className={pad}>
      <Info items={[['File number', d.file_no != null ? fileNoLabel(d.file_no) : '—'], ['Agreement number', d.agreement_no], ['Agreement date', fdate(d.agreement_date)], ['Hirer', d.customer_name], ['Guarantor', d.guarantor_customer_name], ['Financier', d.agent_name || 'Direct'],
        ['Finance amount', fmt(d.finance_amount)], ['EMI amount', fmt(d.emi_amount)], ['EMI duration', `${d.emi_count} months`], ['Total payable', fmt(d.total_payable)], ['EMI start date', fdate(d.start_date)], ['Status', d.finance_status],
        ['Paid so far', fmt(d.paid)], ['Outstanding', <span className="text-orange-600">{fmt(d.outstanding)}</span>], ['EMIs paid / pending', `${d.emis_paid} / ${d.emis_pending}${d.emis_overdue ? ` (${d.emis_overdue} overdue)` : ''}`]]} />
      <Info cols={1} items={[['Notes', d.agreement_notes]]} />
    </div>)
  if (tab === 'accounts') {
    const x = d.disbursement
    return (
      <div className={pad}><Head t="Finance disbursement" />
        {x ? <Info items={[['Paid from', x.ledger_name], ['Amount', fmt(x.amount)], ['Date', fdate(x.entry_date)], ['Journal entry', x.entry_no]]} />
          : <div className="border border-slate-200 px-2 py-1.5 text-[12.5px] text-slate-500">No disbursement entry: this agreement was brought in with opening balances.</div>}
      </div>)
  }
  return <Notepad agreementId={d.agreement_id} notes={d.agreement_notes ?? ''} onSaved={onChanged} />
}

/** Notepad: the agreement's notes (the same Notes field as the agreement form), viewed and edited here */
function Notepad({ agreementId, notes, onSaved }: { agreementId: number; notes: string; onSaved: () => void }) {
  const run = useAction()
  const { toast } = useUI()
  const [text, setText] = useState(notes)
  const [busy, setBusy] = useState(false)
  useEffect(() => setText(notes), [notes])
  const save = async () => {
    setBusy(true)
    const r = await run(() => call('agreements:setNotes', { agreement_id: agreementId, notes: text.trim() }))
    setBusy(false)
    if (r) { toast('Notes saved'); onSaved() }
  }
  return (
    <div className="p-3 flex flex-col gap-2 h-full" onKeyDown={(e) => { if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!busy) save() } }}>
      <textarea id="ad-notes" className="input flex-1 min-h-[140px] font-mono text-[12.5px] rounded-md" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="Notes for this agreement" />
      <div className="flex items-center gap-2">
        <button id="ad-notes-save" className="btn-primary btn-sm" disabled={busy || text.trim() === notes} onClick={save}>Save notes</button>
        <button className="btn-ghost btn-sm" disabled={busy || text === notes} onClick={() => setText(notes)}>Undo changes</button>
        <span className="text-[11px] text-slate-400 ml-auto">{text.length} / 500 · same as Notes in the agreement form</span>
      </div>
    </div>
  )
}
