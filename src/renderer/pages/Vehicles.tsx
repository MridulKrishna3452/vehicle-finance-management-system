import React, { useEffect, useRef, useState } from 'react'
import { Plus, Eye, Pencil, Trash2, Receipt } from 'lucide-react'
import { call, fdate, fmt, fromPaise, maskAadhaar, today, toPaise, VEHICLE_TYPES } from '../api'
import { Badge, Empty, Field, Modal, MoneyInput, PageHeader, SearchBox, useAction, useDebounced, useLoad, useUI, Th } from '../ui'
import { PaymentModal } from './Payments'
import { SearchSelect, type Opt } from '../SearchSelect'

/** how a customer is told apart in the Hirer / Guarantor lists: masked Aadhaar, mobile, father's name */
const custSub = (c: any) => [c.aadhaar_last4 ? 'Aadhaar ' + maskAadhaar(c.aadhaar_last4) : 'No Aadhaar on file', c.mobile, c.father_name && 'Father: ' + c.father_name].filter(Boolean).join(' · ')
const custOpt = (c: any): Opt => ({ id: String(c.id), label: c.name, sub: custSub(c) })
/** file number label, e.g. MK 0001 */
export const fileNoLabel = (n: number | null | undefined) => (n == null ? '' : 'MK ' + String(n).padStart(4, '0'))
const ALL: Opt = { id: '', label: 'All Customers' }

const rowKey = (v: any) => (v.agreement_id ? 'a' + v.agreement_id : 'v' + v.vehicle_id)
const fileText = (v: any) => (v.file_no != null ? fileNoLabel(v.file_no) : v.agreement_no ?? '')
// table cells for this screen (design-system classes)
const TH = 'th sticky top-0 z-[1]'
const TD = 'td whitespace-nowrap'
const NUM = TD + ' num tabular-nums'

/** Finance Agreement (navigation) — the original "Agreement Listing" screen: the agreement list on top, and the selected
 *  agreement's full record below in tabs. Everything shown is read from the existing records. */
type DTab = 'schedule' | 'txn' | 'hirer' | 'guarantor' | 'article' | 'rto' | 'agreement' | 'accounts' | 'notes'
const DTABS: [DTab, string][] = [['schedule', 'Schedule'], ['txn', 'Transaction'], ['hirer', 'Hirer Details'], ['guarantor', 'Guarantor / Agent'], ['article', 'Article Details'], ['rto', 'Insurance & RTO'], ['agreement', 'Agreement Details'], ['accounts', 'Accounts'], ['notes', 'Notepad']]

export default function Vehicles() {
  const { params, toast, confirm, refresh } = useUI()
  const [search, setSearch] = useState('')
  const [cust, setCust] = useState<Opt>(ALL)
  const [agentId, setAgentId] = useState('')
  const q = useDebounced(search)
  const { data: rows } = useLoad(() => call<any[]>('vehicles:list', { search: q, customerId: cust.id ? Number(cust.id) : undefined, agentId: agentId && agentId !== 'direct' ? Number(agentId) : undefined }), [q, cust.id, agentId])
  const { data: financiers } = useLoad(() => call<any[]>('agents:list', {}), [])
  const shown = agentId === 'direct' ? rows?.filter((r) => r.agreement_id && !r.agent_id) : rows
  const [edit, setEdit] = useState<any | null>(null)
  const [view, setView] = useState<any | null>(null)
  const [pay, setPay] = useState<number | null>(null)
  const [selKey, setSelKey] = useState<string | null>(params?.agreement_id ? 'a' + params.agreement_id : null)
  const [tab, setTab] = useState<DTab>('schedule')
  useEffect(() => { if (params?.add) setEdit({ customer_id: params.customer_id, ...(params.vehicle_only ? { vehicle_only: true } : {}) }) }, [params])
  const searchCust = async (s: string) => [...(s ? [] : [ALL]), ...(await call<any[]>('customers:list', { search: s })).map(custOpt)]
  // keep the selection while it is still in the list; otherwise select the first row
  useEffect(() => { if (shown && !shown.some((r) => rowKey(r) === selKey)) setSelKey(shown[0] ? rowKey(shown[0]) : null) }, [shown])
  const sel = shown?.find((r) => rowKey(r) === selKey) ?? null
  const tbody = useRef<HTMLTableSectionElement>(null)
  // opened for one agreement (global search, dashboard): bring its row into view
  useEffect(() => { if (params?.agreement_id && shown) { const i = shown.findIndex((r) => r.agreement_id === params.agreement_id); (tbody.current?.children[i] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' }) } }, [shown === undefined])
  const move = (d: number) => {
    if (!shown?.length) return
    const i = Math.max(0, Math.min(shown.length - 1, shown.findIndex((r) => rowKey(r) === selKey) + d))
    setSelKey(rowKey(shown[i])); (tbody.current?.children[i] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' })
  }

  const remove = async (v: any) => {
    if (!(await confirm({ title: 'Remove vehicle', danger: true, confirmText: 'Remove', message: `Archive ${v.reg_no}? Its finance and payment history are kept. Vehicles with an outstanding balance cannot be removed.` }))) return
    try { await call('vehicles:archive', { id: v.vehicle_id }); toast('Vehicle archived'); refresh() } catch (e: any) { toast(e.message, 'err') }
  }
  const agreements = shown?.filter((r) => r.agreement_id).length ?? 0
  return (
    <div className="flex flex-col h-full min-h-[600px]">
      <PageHeader title="Finance Agreement" subtitle="All finance agreements. Select one to see its schedule, receipts and full record."
        actions={<button className="btn-primary" onClick={() => setEdit({ customer_id: cust.id || undefined })}><Plus size={15} /> Add Vehicle & Finance</button>} />

      <div className="flex items-center gap-2.5 mb-3 shrink-0 flex-wrap">
        <div className="w-64 shrink-0"><SearchSelect id="al-customer" value={cust.id} selected={cust} search={searchCust} placeholder="All Customers" emptyText="No customer matches"
          onChange={(_, o) => setCust(o ?? ALL)} /></div>
        <select id="al-financier" className="input w-52 shrink-0" value={agentId} onChange={(e) => setAgentId(e.target.value)} aria-label="Financier">
          <option value="">All financiers</option><option value="direct">Direct (no financier)</option>{financiers?.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        <SearchBox value={search} onChange={setSearch} placeholder="File no., customer name, registration…" />
        <span className="ml-auto text-[12.5px] text-slate-500 whitespace-nowrap">{agreements} agreement{agreements === 1 ? '' : 's'}{cust.id ? ` for ${cust.label}` : ''}</span>
      </div>

      {/* A. agreement list */}
      <div className="card overflow-auto basis-[36%] shrink-0 min-h-[180px] outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30" tabIndex={0} aria-label="Agreements"
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); move(1) } if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) } if (e.key === 'Enter' && sel) setEdit(sel) }}>
        <table className="w-full border-collapse" id="al-table">
          <thead><tr>{['Hirer Name', 'Reg. No.', 'Make & Model', 'Chassis No.', 'Engine No.', 'File No.', 'Folio No.', 'Financier', 'Agr. Date', 'Status'].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
          <tbody ref={tbody}>{shown?.map((v) => {
            const on = rowKey(v) === selKey
            return (
              <tr key={rowKey(v)} onClick={() => setSelKey(rowKey(v))} onDoubleClick={() => setEdit(v)} aria-selected={on} title="Click to view below · double-click to edit"
                className={`cursor-default ${on ? 'row-sel' : ''}`}>
                <td className={TD + ' font-medium'}>{v.customer_name}</td>
                <td className={TD + ' font-mono text-[12.5px]'}>{v.reg_no}</td>
                <td className={TD + ' text-slate-600'}>{v.make_model}</td>
                <td className={TD + ' font-mono text-[12.5px] text-slate-600'}>{v.chassis_no || ''}</td>
                <td className={TD + ' font-mono text-[12.5px] text-slate-600'}>{v.engine_no || ''}</td>
                <td className={TD + ' font-mono text-[12.5px] font-semibold text-brand-700'}>{v.agreement_id ? fileText(v) : <span className="font-sans font-normal text-slate-400">No agreement</span>}</td>
                <td className={TD} />
                <td className={TD}>{v.agent_name || (v.agreement_id ? <span className="text-slate-500">Direct</span> : '')}</td>
                <td className={TD}>{v.agreement_id ? fdate(v.agreement_date) : ''}</td>
                <td className={TD}>{v.agreement_id ? <Badge s={v.finance_status} /> : ''}</td>
              </tr>)
          })}</tbody>
        </table>
        {shown && !shown.length && <Empty text={cust.id ? `No agreements for ${cust.label}.` : 'No agreements found. Add a customer first, then use Add Vehicle & Finance.'} />}
      </div>

      {/* B. selected agreement */}
      <div className="card flex-1 min-h-[300px] flex flex-col overflow-hidden mt-3">
        <div className="flex items-center gap-3 px-5 h-14 border-b border-line shrink-0">
          {sel ? <div className="min-w-0 flex items-baseline gap-2"><span className="text-[15px] font-semibold font-mono text-ink">{sel.agreement_id ? fileText(sel) : sel.reg_no}</span>
            <span className="text-[13px] text-slate-500 truncate">{sel.customer_name} · {sel.reg_no} · {sel.make_model}</span>
            {sel.agreement_id && <span className="text-[13px] text-slate-500 whitespace-nowrap">· Outstanding <b className="text-ink tabular-nums">{fmt(sel.outstanding)}</b></span>}</div>
            : <span className="text-[13px] text-slate-500">No agreement selected</span>}
          <div className="ml-auto flex gap-1.5 shrink-0">
            <button id="al-edit" className="btn-ghost btn-sm" disabled={!sel} onClick={() => setEdit(sel)}><Pencil size={13} /> Edit</button>
            <button id="al-pay" className="btn-primary btn-sm" disabled={!sel?.agreement_id || sel.outstanding <= 0} onClick={() => setPay(sel.agreement_id)}><Receipt size={13} /> Record Payment</button>
            <button id="al-more" className="btn-ghost btn-sm" disabled={!sel} onClick={() => setView(sel)} title="Late fees and the full summary"><Eye size={13} /> Late fees</button>
            <button className="btn-icon text-red-600 hover:text-red-700" disabled={!sel} onClick={() => remove(sel)} aria-label="Remove" title="Remove"><Trash2 size={14} /></button>
          </div>
        </div>
        <div className="tabbar shrink-0" role="tablist" id="al-tabs">
          {DTABS.map(([k, label]) => <button key={k} id={`al-tab-${k}`} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={tab === k ? 'tab-on' : 'tab-off'}>{label}</button>)}
        </div>
        <div className="flex-1 overflow-auto" id="al-detail">
          {sel ? <AgreementRecord key={rowKey(sel)} row={sel} tab={tab} onChanged={refresh} /> : <Empty text="Select an agreement above to see its details." />}
        </div>
      </div>

      {edit && <VehicleForm initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
      {view && <VehicleDetail row={view} onClose={() => setView(null)} />}
      {pay && <PaymentModal agreementId={pay} onClose={() => setPay(null)} onDone={refresh} />}
    </div>
  )
}

/** label / value pairs in a quiet two-column grid */
function Info({ items, cols = 3 }: { items: [string, React.ReactNode][]; cols?: number }) {
  return (
    <div className="grid rounded-lg border border-line overflow-hidden bg-line gap-px" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {items.map(([k, x]) => <div key={k} className="flex bg-surface text-[13px]">
        <div className="w-40 shrink-0 bg-desk-panel px-3 py-2 text-slate-500">{k}</div><div className="px-3 py-2 font-medium text-ink break-words whitespace-pre-line min-w-0">{x === '' || x == null ? '—' : x}</div></div>)}
    </div>
  )
}
const Head = ({ t }: { t: string }) => <div className="pt-4 pb-2 first:pt-0 eyebrow">{t}</div>
const dateRange = (a: string, b: string) => (a || b ? `${fdate(a) || '—'}  to  ${fdate(b) || '—'}` : '')

function AgreementRecord({ row, tab, onChanged }: { row: any; tab: DTab; onChanged: () => void }) {
  const { data: d, reload } = useLoad(() => (row.agreement_id ? call<any>('agreements:view', { agreement_id: row.agreement_id }) : call<any>('vehicles:get', { id: row.vehicle_id })), [row.agreement_id, row.vehicle_id, row.outstanding, row.agreement_notes])
  if (!d) return <div className="p-3 text-slate-400 text-[12.5px]">Loading…</div>
  const noAgr = <Empty text="This vehicle has no finance agreement. Use Edit to add one." />
  const pad = 'p-5'
  if (tab === 'schedule') {
    if (!d.agreement_id) return noAgr
    const byEmi = new Map<number, any[]>()
    for (const r of d.receipts) byEmi.set(r.emi_id, [...(byEmi.get(r.emi_id) ?? []), r])
    const fees = d.emis.some((e: any) => e.late_fee > 0)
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
      <table className="w-full border-collapse no-hover" id="al-schedule">
        <thead><tr>{['Due No.', 'Due Date', 'EMI Amount', ...(fees ? ['Late Fee'] : []), 'Received Amt', 'Receipt Date', 'Cash / Bank', 'Txn Ref.', 'Narration', 'R. No.', 'Balance', 'Status'].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
        <tbody>{out}</tbody>
        <tfoot><tr className="bg-slate-50 font-semibold">
          <td className={TD} colSpan={2}>Total ({d.emis.length} EMIs)</td><td className={NUM}>{fmt(tot.due)}</td>{fees && <td className={NUM}>{fmt(tot.fee)}</td>}
          <td className={NUM}>{fmt(tot.rec)}</td><td className={TD} colSpan={5} /><td className={NUM + ' text-orange-600'}>{fmt(tot.bal)}</td><td className={TD} />
        </tr></tfoot>
      </table>)
  }
  if (tab === 'txn') {
    if (!d.agreement_id) return noAgr
    const dr = d.transactions.reduce((s: number, t: any) => s + t.debit, 0), cr = d.transactions.reduce((s: number, t: any) => s + t.credit, 0)
    return (
      <table className="w-full border-collapse no-hover" id="al-txn">
        <thead><tr>{['Date', 'Entry No.', 'Type', 'Particulars', 'Narration', 'Debit', 'Credit', 'Balance'].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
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
      <div className={pad}>
        <Head t="Customer" />
        <Info items={[['Customer code', c.customer_code], ['Customer name', c.name], ['Father / Spouse', c.father_name], ['Aadhaar number', c.aadhaar_last4 ? maskAadhaar(c.aadhaar_last4) : 'Not on file'], ['Mobile', c.mobile], ['Alternate mobile', c.alt_mobile],
          ['WhatsApp', c.whatsapp], ['Email', c.email], ['Status', c.status === 'active' ? 'Active' : 'Archived'], ['Address', c.address], ['City', c.city], ['PIN code', c.pin_code]]} />
        <Head t="Bank details" />
        <Info items={[['Bank name', c.bank_name], ['Branch', c.bank_branch], ['Account holder', c.bank_holder], ['Account number', c.bank_account], ['IFSC', c.bank_ifsc], ['Cheque number', c.cheque_no]]} />
        {c.notes && <><Head t="Customer notes" /><div className="border border-slate-200 px-2 py-1.5 text-[12.5px] whitespace-pre-line">{c.notes}</div></>}
      </div>)
  }
  if (tab === 'guarantor') {
    if (!d.agreement_id) return noAgr
    const g = d.guarantor, f = d.financier
    return (
      <div className={pad}>
        <Head t="Guarantor" />
        {g ? <Info items={[['Name', g.name], ['Customer code', g.customer_code], ['Father / Spouse', g.father_name], ['Aadhaar number', g.aadhaar_last4 ? maskAadhaar(g.aadhaar_last4) : 'Not on file'], ['Mobile', g.mobile], ['Address', g.address]]} />
          : <div className="border border-slate-200 px-2 py-1.5 text-[12.5px] text-slate-500">No guarantor selected for this agreement.</div>}
        {d.guarantors?.length > 0 && <><Head t="Guarantors recorded earlier" />
          <table className="w-full border-collapse no-hover"><thead><tr>{['Slot', 'Name', 'Relation', 'Mobile', 'Address'].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
            <tbody>{d.guarantors.map((x: any) => <tr key={x.id}><td className={TD}>{x.slot}</td><td className={TD}>{x.name}</td><td className={TD}>{x.relation ?? ''}</td><td className={TD}>{x.mobile}</td><td className={TD + ' whitespace-normal'}>{x.address}</td></tr>)}</tbody></table></>}
        <Head t="Financier / Agent" />
        {f ? <Info items={[['Name', f.name], ['Code', f.agent_code], ['Mobile', f.mobile], ['Alternate contact', f.alt_contact], ['Email', f.email], ['Address', [f.address, f.city, f.district, f.pin_code].filter(Boolean).join(', ')]]} />
          : <div className="border border-slate-200 px-2 py-1.5 text-[12.5px] text-slate-500">Direct finance (no financier).</div>}
      </div>)
  }
  if (tab === 'article') return (
    <div className={pad}><Info items={[['Registration number', d.reg_no], ['Make & model', d.make_model], ['Vehicle category', d.vehicle_type], ['Chassis number', d.chassis_no], ['Engine number', d.engine_no], ['Colour', d.colour],
      ['Registration date', fdate(d.registration_date)], ['RC number', d.rc_number], ['Vehicle code', d.vehicle_code]]} /></div>)
  if (tab === 'rto') return (
    <div className={pad}>
      <Head t="RC details" />
      <Info items={[['RC owner name', d.rc_owner], ['RC endorsed', d.rc_endorsed], ['RC with', d.rc_with]]} />
      <Info cols={1} items={[['RC details / notes', d.rc_details]]} />
      <Head t="Validity" />
      <table className="border-collapse no-hover" id="al-rto"><thead><tr>{['', 'From date', 'Expiry date'].map((h) => <th key={h} className={TH + ' w-44'}>{h}</th>)}</tr></thead>
        <tbody>{RTO_DATES.map(([k, label]) => { const exp = d[k + '_to'] && d[k + '_to'] < today(); return <tr key={k}><td className={TD + ' font-semibold bg-slate-50'}>{label}</td><td className={TD}>{fdate(d[k + '_from']) || '—'}</td>
          <td className={TD + (exp ? ' text-red-600 font-semibold' : '')}>{fdate(d[k + '_to']) || '—'}{exp ? ' (expired)' : ''}</td></tr> })}</tbody></table>
    </div>)
  if (tab === 'agreement') {
    if (!d.agreement_id) return noAgr
    return (
      <div className={pad}>
        <Info items={[['File number', d.file_no != null ? fileNoLabel(d.file_no) : '—'], ['Agreement number', d.agreement_no], ['Agreement date', fdate(d.agreement_date)], ['Hirer', d.customer_name], ['Guarantor', d.guarantor_customer_name], ['Financier', d.agent_name || 'Direct'],
          ['Finance amount', fmt(d.finance_amount)], ['EMI amount', fmt(d.emi_amount)], ['EMI duration', `${d.emi_count} months`], ['Total payable', fmt(d.total_payable)], ['EMI start date', fdate(d.start_date)], ['Status', d.finance_status],
          ['Paid so far', fmt(d.paid)], ['Outstanding', <span className="text-orange-600">{fmt(d.outstanding)}</span>], ['EMIs paid / pending', `${d.emis_paid} / ${d.emis_pending}${d.emis_overdue ? ` (${d.emis_overdue} overdue)` : ''}`]]} />
        <Info cols={1} items={[['Notes', d.agreement_notes]]} />
      </div>)
  }
  if (tab === 'accounts') {
    if (!d.agreement_id) return noAgr
    const x = d.disbursement
    return (
      <div className={pad}><Head t="Finance disbursement" />
        {x ? <Info items={[['Paid from', x.ledger_name], ['Amount', fmt(x.amount)], ['Date', fdate(x.entry_date)], ['Journal entry', x.entry_no]]} />
          : <div className="border border-slate-200 px-2 py-1.5 text-[12.5px] text-slate-500">No disbursement entry: this agreement was brought in with opening balances.</div>}
      </div>)
  }
  if (!d.agreement_id) return noAgr
  return <Notepad agreementId={d.agreement_id} notes={d.agreement_notes ?? ''} onSaved={() => { reload(); onChanged() }} />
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
    <div className="p-2 flex flex-col gap-2 h-full" onKeyDown={(e) => { if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (!busy) save() } }}>
      <textarea id="al-notes" className="input flex-1 min-h-[140px] font-mono text-[12.5px] rounded-md" maxLength={500} value={text} onChange={(e) => setText(e.target.value)} placeholder="Notes for this agreement" />
      <div className="flex items-center gap-2">
        <button id="al-notes-save" className="btn-primary btn-sm" disabled={busy || text.trim() === notes} onClick={save}>Save notes</button>
        <button className="btn-ghost btn-sm" disabled={busy || text === notes} onClick={() => setText(notes)}>Undo changes</button>
        <span className="text-[11px] text-slate-400 ml-auto">{text.length} / 500 · same as Notes in the agreement form</span>
      </div>
    </div>
  )
}

/** subsection heading with a divider, as used in the Masters forms */
const Sub = ({ t, span = 3 }: { t: string; span?: number }) => (
  <div className="flex items-center gap-2 pt-1" style={{ gridColumn: `span ${span} / span ${span}` }}>
    <span className="text-[11px] font-bold uppercase tracking-wider text-brand-700">{t}</span><span className="h-px flex-1 bg-slate-200" />
  </div>
)
const RTO_DATES: [string, string][] = [['insurance', 'Insurance'], ['pollution', 'Pollution'], ['tax', 'Tax'], ['permit', 'Permit']]
type Tab = 'main' | 'vehicle' | 'rto' | 'finance' | 'accounts'
const TAB_OF: Record<string, Tab> = { hirer: 'main', guarantor: 'main', reg_no: 'vehicle', make_model: 'vehicle', agreement_date: 'finance', finance_amount: 'finance', emi_amount: 'finance', emi_count: 'finance', start_date: 'finance', total: 'finance', disb: 'accounts', bank: 'accounts' }

export function VehicleForm({ initial, onClose, onSaved }: { initial: any; onClose: () => void; onSaved: () => void }) {
  const run = useAction()
  const { toast } = useUI()
  const { data: customers } = useLoad(() => call<any[]>('customers:list', {}), [])
  const { data: catalogue } = useLoad(() => call<any[]>('catalogue:list', {}), [])
  const { data: banks } = useLoad(() => call<any[]>('bank:list', {}), [])
  const editingVehicle = !!initial.vehicle_id
  const editingAgr = !!initial.agreement_id && initial.finance_status !== 'Closed'
  const [tab, setTab] = useState<Tab>('main')
  const [withAgr, setWithAgr] = useState(editingAgr || ((!editingVehicle || !initial.agreement_id) && !initial.vehicle_only))
  const [locked, setLocked] = useState(false)
  const [full, setFull] = useState<any>(null)
  const [errs, setErrs] = useState<Record<string, string>>({})
  const clearErr = (k: string) => setErrs((e) => { if (!e[k]) return e; const n = { ...e }; delete n[k]; return n })

  // ----- Main: File Number (preview only: the number is taken when the agreement is saved), Hirer, Guarantor, Financier
  const [fileNext, setFileNext] = useState<number | null>(null)
  const [hirerSel, setHirerSel] = useState<Opt | null>(initial.customer_id && initial.customer_name ? { id: String(initial.customer_id), label: initial.customer_name, sub: custSub({ aadhaar_last4: initial.customer_aadhaar_last4, mobile: initial.customer_mobile }) } : null)
  const [guarSel, setGuarSel] = useState<Opt | null>(editingAgr && initial.guarantor_customer_id ? { id: String(initial.guarantor_customer_id), label: initial.guarantor_customer_name, sub: custSub({ aadhaar_last4: initial.guarantor_aadhaar_last4, mobile: initial.guarantor_customer_mobile }) } : null)
  const [finSel, setFinSel] = useState<Opt | null>(editingAgr && initial.agent_id ? { id: String(initial.agent_id), label: initial.agent_name } : null)
  useEffect(() => { if (!editingAgr) call<any>('agreements:nextFileNo').then((s) => setFileNext(s.file_no_next)).catch(() => setFileNext(null)) }, [])
  useEffect(() => { // Hirer passed in by id only (e.g. "Add Vehicle" from a customer): show who it is
    if (!hirerSel && initial.customer_id && customers) { const c = customers.find((x) => String(x.id) === String(initial.customer_id)); if (c) setHirerSel(custOpt(c)) }
  }, [customers])
  const searchCustomers = (exclude: string) => async (q: string) => (await call<any[]>('customers:list', { search: q })).filter((c) => String(c.id) !== exclude).map(custOpt)
  const searchFinanciers = async (q: string) => (await call<any[]>('agents:list', { search: q })).map((x) => ({ id: String(x.id), label: x.name, sub: [x.mobile, x.address?.split('\n')[0]].filter(Boolean).join(' · ') }))
  const fileText = editingAgr ? (initial.file_no != null ? fileNoLabel(initial.file_no) : '') : fileNoLabel(fileNext)

  // ----- Vehicle + RTO / Insurance (stored on the vehicle; all RTO fields optional)
  const [v, setV] = useState<any>(() => {
    const o: any = {
      customer_id: initial.customer_id ?? '', reg_no: initial.reg_no ?? '', make_model: initial.make_model ?? '', vehicle_type: initial.vehicle_type ?? VEHICLE_TYPES[0], catalogue_id: initial.catalogue_id ?? '',
      chassis_no: initial.chassis_no ?? '', engine_no: initial.engine_no ?? '', registration_date: initial.registration_date ?? '', colour: initial.colour ?? '',
      rc_owner: initial.rc_owner ?? '', rc_endorsed: initial.rc_endorsed ?? '', rc_with: initial.rc_with ?? '', rc_details: initial.rc_details ?? '',
    }
    for (const [k] of RTO_DATES) { o[k + '_from'] = initial[k + '_from'] ?? ''; o[k + '_to'] = initial[k + '_to'] ?? '' }
    return o
  })
  const setVF = (k: string) => (e: any) => { setV((x: any) => ({ ...x, [k]: e.target.value })); clearErr(k) }
  const pickCat = (id: string) => {
    const c = catalogue?.find((x) => String(x.id) === id)
    setV((x: any) => ({ ...x, catalogue_id: id, ...(c ? { make_model: `${c.manufacturer} ${c.model}${c.variant ? ' ' + c.variant : ''}`, vehicle_type: c.category } : {}) }))
  }

  // ----- New Finance Agreement: Finance Amount, EMI Amount, EMI Duration → Total Payable = EMI Amount × EMI Duration
  const a0 = editingAgr ? initial : {}
  const [a, setA] = useState<any>({
    agreement_date: a0.agreement_date ?? today(), finance_amount: fromPaise(a0.finance_amount), emi_amount: fromPaise(a0.emi_amount), emi_count: String(a0.emi_count ?? ''),
    start_date: a0.start_date ?? today(), notes: a0.agreement_notes ?? '', agent_id: a0.agent_id ? String(a0.agent_id) : '', guarantor_customer_id: a0.guarantor_customer_id ? String(a0.guarantor_customer_id) : '',
  })
  const setAF = (k: string) => (e: any) => { setA((x: any) => ({ ...x, [k]: e.target.value })); clearErr(k); if (k === 'emi_amount' || k === 'emi_count') clearErr('total') }
  const setAM = (k: string) => (val: string) => { setA((x: any) => ({ ...x, [k]: val })); clearErr(k); clearErr('total') }
  const fa = toPaise(a.finance_amount || ''), emi = toPaise(a.emi_amount || ''), months = Number(a.emi_count)
  // an existing agreement whose EMI amount and duration are unchanged keeps its agreed total (its final EMI may differ)
  const sameTerms = editingAgr && emi === initial.emi_amount && months === initial.emi_count
  const total = emi != null && emi > 0 && Number.isInteger(months) && months > 0 ? (sameTerms ? initial.total_payable : emi * months) : null
  const termsChanged = editingAgr && (fa !== initial.finance_amount || total !== initial.total_payable || emi !== initial.emi_amount || months !== initial.emi_count || a.start_date !== initial.start_date || a.agreement_date !== initial.agreement_date)

  // ----- Accounts: where the finance money goes out from (one accounting entry, made when the agreement is saved)
  const [disb, setDisb] = useState<'' | 'cash' | 'bank' | 'suspense'>('')
  const [bankId, setBankId] = useState('')
  const needsDisb = withAgr && (!editingAgr || (!!full && !locked && termsChanged))
  const activeBanks = (banks ?? []).filter((b) => b.status !== 'inactive')

  useEffect(() => {
    if (editingAgr) call('vehicles:get', { agreement_id: initial.agreement_id }).then((d) => { setFull(d); setLocked(d.has_payments || !!d.cutover_date) })
  }, [])

  const save = async () => {
    const e: Record<string, string> = {}
    if (!v.customer_id) e.hirer = 'Hirer is required. Search by Aadhaar number or name and select a customer.'
    if (withAgr && a.guarantor_customer_id && a.guarantor_customer_id === String(v.customer_id)) e.guarantor = 'The Hirer cannot also be the Guarantor. Select a different customer.'
    if (!v.reg_no.trim()) e.reg_no = 'Registration number is required.'
    if (!v.make_model.trim()) e.make_model = 'Make & model is required.'
    if (withAgr) {
      if (!a.agreement_date) e.agreement_date = 'Agreement date is required.'
      if (fa == null || fa <= 0) e.finance_amount = 'Enter the finance amount.'
      if (emi == null || emi <= 0) e.emi_amount = 'Enter the EMI amount.'
      if (!Number.isInteger(months) || months < 1 || months > 360) e.emi_count = 'Enter the EMI duration in months (1 to 360).'
      if (!a.start_date) e.start_date = 'EMI start date is required.'
      if (total != null && fa != null && fa > 0 && total < fa) e.total = 'Total payable (EMI amount × EMI duration) cannot be less than the finance amount.'
      if (needsDisb && !disb) e.disb = 'Choose where the finance amount was paid from: Cash, Bank or Not recorded.'
      if (needsDisb && disb === 'bank' && !bankId) e.bank = 'Choose the bank account the finance amount was paid from.'
    }
    const keys = Object.keys(e)
    if (keys.length) { setErrs(e); setTab(TAB_OF[keys[0]]); toast(keys.length === 1 ? e[keys[0]] : `${e[keys[0]]} (${keys.length} fields need attention)`, 'err'); return }
    const payload: any = { id: initial.vehicle_id, ...v, customer_id: Number(v.customer_id), catalogue_id: v.catalogue_id ? Number(v.catalogue_id) : null, registration_date: v.registration_date || undefined }
    if (withAgr) payload.agreement = {
      id: editingAgr ? initial.agreement_id : undefined, agreement_date: a.agreement_date, agent_id: a.agent_id ? Number(a.agent_id) : null,
      guarantor_customer_id: a.guarantor_customer_id ? Number(a.guarantor_customer_id) : null,
      finance_amount: fa, emi_amount: emi, emi_count: months, total_payable: total, start_date: a.start_date, notes: a.notes,
      disbursed_from: needsDisb ? (disb === 'bank' ? `bank:${bankId}` : disb) : undefined,
    }
    const r: any = await run(() => call('vehicles:save', payload))
    if (r) {
      toast(editingAgr || (editingVehicle && !withAgr) ? 'Saved' : withAgr ? `${r.file_no ? fileNoLabel(r.file_no) + ' — ' : ''}Vehicle, agreement and EMI schedule created` : 'Vehicle saved')
      onSaved()
    }
  }
  // steps of the workflow: Main → Vehicle → RTO / Insurance → New Finance Agreement → Accounts (any step can be opened directly)
  const steps: [Tab, string][] = [['main', 'Main'], ['vehicle', 'Vehicle'], ['rto', 'RTO / Insurance'], ...(withAgr ? [['finance', 'New Finance Agreement'], ['accounts', 'Accounts']] as [Tab, string][] : [])]
  const stepIdx = Math.max(0, steps.findIndex(([k]) => k === tab))
  const tabBtn = ([k, label]: [Tab, string], i: number) => {
    const bad = Object.keys(errs).some((x) => TAB_OF[x] === k), on = tab === k, done = i < stepIdx
    return (
      <React.Fragment key={k}>
        {i > 0 && <div className={`h-px flex-1 min-w-[16px] ${i <= stepIdx ? 'bg-brand-300' : 'bg-line'}`} />}
        <button id={`tab-${k}`} role="tab" aria-selected={on} onClick={() => setTab(k)} className={`flex items-center gap-2 shrink-0 rounded-lg px-2 py-1.5 text-[13px] ${on ? 'text-brand-700 font-semibold' : 'text-slate-600 hover:text-ink hover:bg-desk-panel'}`}>
          <span className={`h-6 w-6 rounded-full flex items-center justify-center text-[11.5px] font-semibold border ${bad ? 'border-red-500 bg-red-50 text-red-600' : on ? 'border-brand-600 bg-brand-600 text-white' : done ? 'border-brand-300 bg-brand-50 text-brand-700' : 'border-line bg-surface text-slate-500'}`}>{bad ? '!' : i + 1}</span>
          {label}{bad && <span className="sr-only">has errors</span>}
        </button>
      </React.Fragment>)
  }
  const ro = 'bg-desk-panel text-slate-700' // visibly read-only
  return (
    <Modal title={editingVehicle ? `Edit ${initial.reg_no}` : withAgr ? 'Add Vehicle & Finance' : 'Add Vehicle'} onClose={onClose} width="max-w-5xl"
      footer={<>
        <span className="mr-auto text-[12px] text-slate-500 self-center">Step {stepIdx + 1} of {steps.length}</span>
        <button className="btn-ghost" onClick={onClose}>Cancel</button>
        {stepIdx > 0 && <button className="btn-ghost" onClick={() => setTab(steps[stepIdx - 1][0])}>Back</button>}
        {stepIdx < steps.length - 1 && <button className="btn-ghost" onClick={() => setTab(steps[stepIdx + 1][0])}>Next</button>}
        <button className="btn-primary" onClick={save}>Save</button></>}>
      <div className="flex items-center gap-1 mb-5 -mt-1 pb-4 border-b border-line" role="tablist" aria-label="Agreement steps">{steps.map(tabBtn)}</div>

      {tab === 'main' && <div className="grid grid-cols-3 gap-4">
        <Field label="File number" hint={!withAgr ? 'Only finance agreements get a file number.'
          : editingAgr ? (initial.file_no != null ? 'Permanent file number of this agreement.' : 'This agreement was created before file numbering, so it has no file number.')
          : 'Generated automatically. The number is assigned when the agreement is saved.'}>
          <div className="flex">
            <input id="main-file-prefix" className={`input w-16 shrink-0 rounded-r-none text-center font-semibold ${ro}`} value="MK" readOnly tabIndex={-1} aria-label="File number prefix" />
            <input id="main-file-no" className={`input -ml-px rounded-l-none font-mono ${ro}`} readOnly aria-label="File number serial" aria-readonly="true"
              value={withAgr ? fileText.replace(/^MK /, '') : ''} placeholder="—" />
          </div>
        </Field>
        <div className="col-span-2" />
        <Field label="Hirer *" span={3} err={errs.hirer} hint={initial.agreement_id ? 'The Hirer of a vehicle with finance records cannot be changed.' : 'Search Customer Master by Aadhaar number (all 12 digits, or the last 4) or by name.'}>
          <SearchSelect id="main-hirer" value={String(v.customer_id ?? '')} selected={v.customer_id ? hirerSel : null} disabled={!!initial.agreement_id} invalid={!!errs.hirer} clearable={!initial.agreement_id}
            placeholder="Search Aadhaar number or customer name…" emptyText="No customer matches. Add the customer in Customer Master first."
            search={searchCustomers(a.guarantor_customer_id)} onChange={(id, o) => { setV((x: any) => ({ ...x, customer_id: id })); setHirerSel(o); clearErr('hirer') }} />
        </Field>
        <Field label="Guarantor" span={3} err={errs.guarantor} hint={withAgr ? 'Optional. An existing Customer Master record; search by Aadhaar number or name.' : 'Applies to a finance agreement.'}>
          <SearchSelect id="main-guarantor" value={a.guarantor_customer_id} selected={a.guarantor_customer_id ? guarSel : null} disabled={!withAgr} invalid={!!errs.guarantor}
            placeholder="Search Aadhaar number or customer name…" emptyText="No customer matches. Add the person in Customer Master first."
            search={searchCustomers(String(v.customer_id ?? ''))} onChange={(id, o) => { setA((x: any) => ({ ...x, guarantor_customer_id: id })); setGuarSel(o); clearErr('guarantor') }} />
        </Field>
        <Field label="Financier" span={3} hint={withAgr ? 'Optional. Leave empty for direct finance (no financier).' : 'Applies to a finance agreement.'}>
          <SearchSelect id="main-financier" value={String(a.agent_id ?? '')} selected={a.agent_id ? finSel : null} disabled={!withAgr}
            placeholder="Search financier name…" emptyText="No financier matches. Add one in Financier Master."
            search={searchFinanciers} onChange={(id, o) => { setA((x: any) => ({ ...x, agent_id: id })); setFinSel(o) }} />
        </Field>
      </div>}

      {tab === 'vehicle' && <div className="grid grid-cols-3 gap-4">
        <Field label="Vehicle model (catalogue)" span={3} hint="Optional. Pick from the Vehicle Catalogue to fill the model and category automatically.">
          <select className="input" value={v.catalogue_id} onChange={(e) => pickCat(e.target.value)}><option value="">Not from catalogue</option>{catalogue?.map((c) => <option key={c.id} value={c.id}>{c.manufacturer} {c.model} {c.variant} {c.mfg_year ?? ''} · {c.fuel_type} · {c.category}</option>)}</select>
        </Field>
        <Field label="Registration number *" err={errs.reg_no}><input id="veh-reg" className={`input uppercase ${errs.reg_no ? 'input-err' : ''}`} value={v.reg_no} onChange={setVF('reg_no')} /></Field>
        <Field label="Make & model *" err={errs.make_model}><input id="veh-model" className={`input ${errs.make_model ? 'input-err' : ''}`} value={v.make_model} onChange={setVF('make_model')} /></Field>
        <Field label="Vehicle category"><select className="input" value={v.vehicle_type} onChange={setVF('vehicle_type')}>{VEHICLE_TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Chassis number"><input className="input uppercase" value={v.chassis_no} onChange={setVF('chassis_no')} /></Field>
        <Field label="Engine number"><input className="input uppercase" value={v.engine_no} onChange={setVF('engine_no')} /></Field>
        <Field label="Colour"><input className="input" value={v.colour} onChange={setVF('colour')} /></Field>
        <Field label="Registration date"><input type="date" className="input" value={v.registration_date} max={today()} onChange={setVF('registration_date')} /></Field>
        {(!editingAgr) && <label className="col-span-3 flex items-center gap-2 text-slate-600"><input type="checkbox" checked={withAgr} onChange={(e) => setWithAgr(e.target.checked)} /> {editingVehicle ? 'Add a new finance agreement for this vehicle' : 'Create a finance agreement for this vehicle'}</label>}
      </div>}

      {tab === 'rto' && <div className="space-y-4">
        <div className="grid grid-cols-3 gap-x-4 gap-y-3">
          <Sub t="RC Details" />
          <Field label="RC owner name"><input id="rto-rc-owner" className="input" value={v.rc_owner} maxLength={100} onChange={setVF('rc_owner')} /></Field>
          <Field label="RC endorsed"><select id="rto-rc-endorsed" className="input" value={v.rc_endorsed} onChange={setVF('rc_endorsed')}><option value="">—</option><option>Yes</option><option>No</option></select></Field>
          <Field label="RC with"><input id="rto-rc-with" className="input" value={v.rc_with} maxLength={200} placeholder="Who or where the RC is held" onChange={setVF('rc_with')} /></Field>
          <Field label="RC details / notes" span={3}><textarea id="rto-rc-details" className="input" rows={2} maxLength={500} value={v.rc_details} onChange={setVF('rc_details')} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-x-8 gap-y-3">
          {RTO_DATES.map(([k, label]) => (
            <div key={k} className="grid grid-cols-2 gap-x-3 gap-y-2">
              <Sub t={label} span={2} />
              <Field label="From date"><input id={`rto-${k}-from`} type="date" className="input" value={v[k + '_from']} onChange={setVF(k + '_from')} /></Field>
              <Field label="Expiry date"><input id={`rto-${k}-to`} type="date" className="input" value={v[k + '_to']} onChange={setVF(k + '_to')} /></Field>
            </div>))}
        </div>
        <p className="text-[11px] text-slate-400">All fields on this tab are optional.</p>
      </div>}

      {tab === 'finance' && <div className="grid grid-cols-3 gap-4">
        {locked && <div className="col-span-3 text-[12px] text-amber-700">Finance terms are locked because payments or opening balances exist for this agreement.</div>}
        <Field label="Agreement number" hint={editingAgr ? (initial.file_no != null ? 'Same as the File number.' : 'Created before file numbering.') : 'Same as the File number in Main.'}>
          <input id="fin-agreement-no" className={`input font-mono ${ro}`} readOnly aria-readonly="true" value={editingAgr ? initial.agreement_no ?? '' : fileText} />
        </Field>
        <Field label="Agreement date *" err={errs.agreement_date}><input id="fin-agreement-date" type="date" className={`input ${errs.agreement_date ? 'input-err' : ''}`} value={a.agreement_date} onChange={setAF('agreement_date')} disabled={locked} /></Field>
        <Field label="EMI start date *" err={errs.start_date} hint="First EMI falls due on this date, then monthly"><input id="fin-start-date" type="date" className={`input ${errs.start_date ? 'input-err' : ''}`} value={a.start_date} onChange={setAF('start_date')} disabled={locked} /></Field>
        <Field label="Finance amount (₹) *" err={errs.finance_amount}><MoneyInput id="fin-amount" value={a.finance_amount} onChange={setAM('finance_amount')} disabled={locked} aria-invalid={!!errs.finance_amount} /></Field>
        <Field label="EMI amount (₹) *" err={errs.emi_amount}><MoneyInput id="fin-emi" value={a.emi_amount} onChange={setAM('emi_amount')} disabled={locked} aria-invalid={!!errs.emi_amount} /></Field>
        <Field label="EMI duration (months) *" err={errs.emi_count}><input id="fin-months" className={`input ${errs.emi_count ? 'input-err' : ''}`} inputMode="numeric" maxLength={3} value={a.emi_count} onChange={(e) => setAF('emi_count')({ target: { value: e.target.value.replace(/\D/g, '') } })} disabled={locked} /></Field>
        <Field label="Total payable (₹)" err={errs.total} hint={sameTerms && initial.total_payable !== (emi ?? 0) * months ? 'As originally agreed (the final EMI differs)' : 'EMI amount × EMI duration (calculated)'}>
          <input id="fin-total" className={`input font-semibold ${ro} ${errs.total ? 'input-err' : ''}`} readOnly tabIndex={-1} aria-readonly="true" value={total != null ? fromPaise(total) : ''} placeholder="—" />
        </Field>
        <Field label="Notes" span={2}><input id="fin-notes" className="input" value={a.notes} maxLength={500} onChange={setAF('notes')} /></Field>
      </div>}

      {tab === 'accounts' && <div className="grid grid-cols-3 gap-4">
        <Sub t="Finance Disbursement" />
        {needsDisb ? <>
          <Field label="Finance disbursed from *" err={errs.disb}>
            <select id="acc-disb" className={`input ${errs.disb ? 'input-err' : ''}`} value={disb} onChange={(e) => { setDisb(e.target.value as any); clearErr('disb'); clearErr('bank') }}>
              <option value="">Choose…</option><option value="cash">Cash</option><option value="bank">Bank</option><option value="suspense">Not recorded</option>
            </select>
          </Field>
          {disb === 'bank' ? <Field label="Bank account *" err={errs.bank} hint={activeBanks.length ? undefined : 'No bank account yet. Add one in Masters → Bank Master.'}>
            <select id="acc-bank" className={`input ${errs.bank ? 'input-err' : ''}`} value={bankId} onChange={(e) => { setBankId(e.target.value); clearErr('bank') }}>
              <option value="">Choose bank account…</option>{activeBanks.map((b) => <option key={b.id} value={b.id}>{b.name}{b.account_no ? ' · ' + b.account_no : ''}</option>)}
            </select></Field> : <div />}
          <Field label="Amount (₹)"><input className={`input ${ro}`} readOnly tabIndex={-1} value={fa != null ? fromPaise(fa) : ''} placeholder="—" /></Field>
          <div className="col-span-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] text-slate-600">
            {disb === 'cash' ? 'Recorded as money paid out of Cash: it appears in the Cash Book and reduces the cash balance.'
              : disb === 'bank' ? 'Recorded as money paid out of the selected bank account: it appears in that account’s Bank Book.'
              : disb === 'suspense' ? 'No cash or bank entry is made now. The amount is held in the Finance Disbursement Suspense ledger until it is moved with a Journal Voucher.'
              : 'Choose where the finance amount was paid from.'}
            {' '}One accounting entry is made when the agreement is saved.
          </div>
        </> : <div className="col-span-3 text-[13px] text-slate-700">
          {full?.disbursement ? <>Recorded: <b>{fmt(full.disbursement.amount)}</b> from <b>{full.disbursement.ledger_name}</b> on {fdate(full.disbursement.entry_date)} <span className="text-slate-500">(entry {full.disbursement.entry_no})</span></>
            : full ? 'No disbursement entry: this agreement was brought in with opening balances.' : 'Loading…'}
          <div className="text-[11px] text-slate-400 mt-1">{locked ? 'Finance terms are locked, so the disbursement cannot change.' : 'If the finance amount or EMI terms are changed, you will be asked again where the money was paid from.'}</div>
        </div>}
      </div>}
    </Modal>
  )
}

function VehicleDetail({ row, onClose }: { row: any; onClose: () => void }) {
  const { data: v, reload } = useLoad(() => call('vehicles:get', row.agreement_id ? { agreement_id: row.agreement_id } : { id: row.vehicle_id }), [row.agreement_id])
  const { refresh, toast, confirm } = useUI()
  const [pay, setPay] = useState<{ emi_id?: number } | null>(null)
  const [fee, setFee] = useState<any>(null)
  if (!v) return null
  const waive = async (c: any) => {
    if (!(await confirm({ title: 'Waive late fee', confirmText: 'Waive', message: `Waive the late fee of ${fmt(c.amount)} on EMI ${c.emi_no}? It stops counting towards the balance and its accounting entry is reversed.` }))) return
    try { await call('emi:waiveLateFee', { charge_id: c.id, reason: 'Waived by user' }); toast('Late fee waived'); reload(); refresh() } catch (e: any) { toast(e.message, 'err') }
  }
  return (
    <Modal title={`${v.reg_no} · ${v.make_model}`} onClose={onClose} width="max-w-4xl"
      footer={<><button className="btn-primary" disabled={!v.agreement_id || v.outstanding <= 0} onClick={() => setPay({})}>Record Payment</button><button className="btn-ghost" onClick={onClose}>Close</button></>}>
      <div className="grid grid-cols-4 gap-3 mb-4">
        {[['Hirer', v.customer_name], ['Chassis / Engine', `${v.chassis_no || '—'} / ${v.engine_no || '—'}`], ['Registration date', fdate(v.registration_date)],
          ['RC owner · endorsed', `${v.rc_owner || '—'} · ${v.rc_endorsed || '—'}`],
          ...RTO_DATES.map(([k, label]) => [label, v[k + '_from'] || v[k + '_to'] ? `${fdate(v[k + '_from']) || '—'} to ${fdate(v[k + '_to']) || '—'}` : '—'])].map(([k, x]) => <div key={k}><div className="text-xs text-slate-500">{k}</div><div className="font-semibold">{x}</div></div>)}
      </div>
      {!v.agreement_id ? <Empty text="This vehicle has no finance agreement yet. Use Edit to add one." /> : <>
        <div className="grid grid-cols-4 gap-3 mb-4">
          {[['File number', v.file_no != null ? fileNoLabel(v.file_no) : '—'], ['Guarantor', v.guarantor_customer_name || '—'], ['EMI start date', fdate(v.start_date)], ['RC with', v.rc_with || '—'],
            ['Agreement', `${v.agreement_no} · ${fdate(v.agreement_date)}`], ['Financier', v.agent_name || '—'], ['Finance company', v.finance_company || '—'], ['Status', v.finance_status],
            ['Finance amount', fmt(v.finance_amount)], ['Down payment', fmt(v.down_payment)], ['Interest', fmt(v.interest_amount) + (v.interest_rate ? ` (${v.interest_rate / 100}%)` : '')], ['Additional charges', fmt(v.additional_charges)],
            ['Total payable', fmt(v.total_payable)], ['Late fees', fmt(v.late_fees)], ['Total paid', fmt(v.paid)], ['Outstanding', fmt(v.outstanding)]].map(([k, x]) => <div key={k}><div className="text-xs text-slate-500">{k}</div><div className="font-semibold">{x}</div></div>)}
        </div>
        {v.guarantors.length > 0 && <div className="mb-4 text-slate-600">Guarantors: {v.guarantors.map((g: any) => `${g.name}${g.mobile ? ' (' + g.mobile + ')' : ''}`).join(' · ')}</div>}
        <table className="w-full"><thead><tr>{['EMI #', 'Due date', 'Amount', 'Late fee', 'Paid', 'Balance', 'Status', 'Payment date', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
          <tbody>{v.emis.map((e: any) => <tr key={e.id}><td className="td">{e.emi_no}</td><td className="td">{fdate(e.due_date)}</td><td className="td num">{fmt(e.amount_due)}</td><td className="td num">{e.late_fee ? fmt(e.late_fee) : '—'}</td><td className="td num">{fmt(e.paid)}</td><td className="td num">{fmt(e.remaining)}</td><td className="td"><Badge s={e.status} /></td><td className="td">{fdate(e.last_paid_on)}</td>
            <td className="td text-right whitespace-nowrap">{e.remaining > 0 && <><button className="btn-ghost btn-sm mr-1" onClick={() => setPay({ emi_id: e.id })}>Pay</button><button className="btn-ghost btn-sm" onClick={() => setFee(e)}>Late fee</button></>}</td></tr>)}</tbody></table>
        {v.charges.filter((c: any) => c.status === 'valid').length > 0 && <div className="mt-3"><div className="font-semibold mb-1">Late fees charged</div>
          {v.charges.filter((c: any) => c.status === 'valid').map((c: any) => <div key={c.id} className="flex justify-between border-t border-slate-100 py-1.5"><span>EMI {c.emi_no} · {fdate(c.charge_date)} · {c.reason || '—'}</span><span>{fmt(c.amount)} <button className="btn-ghost btn-sm ml-2" onClick={() => waive(c)}>Waive</button></span></div>)}</div>}
      </>}
      {pay && <PaymentModal agreementId={v.agreement_id} emiId={pay.emi_id} onClose={() => setPay(null)} onDone={() => { reload(); refresh() }} />}
      {fee && <LateFeeModal emi={fee} onClose={() => setFee(null)} onDone={() => { setFee(null); reload(); refresh() }} />}
    </Modal>
  )
}

function LateFeeModal({ emi, onClose, onDone }: { emi: any; onClose: () => void; onDone: () => void }) {
  const run = useAction()
  const { toast } = useUI()
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [date, setDate] = useState(today())
  const save = async () => {
    const p = toPaise(amount)
    if (!p) return toast('Enter a valid amount', 'err')
    const r = await run(() => call('emi:addLateFee', { emi_id: emi.id, amount: p, reason, charge_date: date }))
    if (r) { toast('Late fee added'); onDone() }
  }
  return (
    <Modal title={`Late fee · EMI ${emi.emi_no}`} onClose={onClose} width="max-w-md" footer={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Add Late Fee</button></>}>
      <p className="text-slate-500 mb-3">Late fees are added manually. The amount is added to this EMI's balance and recorded as income.</p>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Amount (₹) *"><MoneyInput value={amount} onChange={setAmount} autoFocus /></Field>
        <Field label="Date"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Reason" span={2}><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}

export function EmiTable({ emis, onPay }: { emis: any[]; onPay: (emiId: number) => void }) {
  return (
    <table className="w-full"><thead><tr>{['EMI #', 'Due date', 'Amount', 'Paid', 'Balance', 'Status', 'Payment date', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
      <tbody>{emis.map((e) => <tr key={e.id}><td className="td">{e.emi_no}</td><td className="td">{fdate(e.due_date)}</td><td className="td num">{fmt(e.total_due)}</td><td className="td num">{fmt(e.paid)}</td><td className="td num">{fmt(e.remaining)}</td><td className="td"><Badge s={e.status} /></td><td className="td">{fdate(e.last_paid_on)}</td>
        <td className="td text-right">{e.remaining > 0 && <button className="btn-ghost btn-sm" onClick={() => onPay(e.id)}>Pay</button>}</td></tr>)}</tbody></table>
  )
}
