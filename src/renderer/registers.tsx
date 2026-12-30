import React from 'react'
import { fmt, maskAadhaar } from './api'

/** Printed company documents drawn from saved data only: the Financier Ledger register and the Vehicle Finance
 *  Agreement form. Fixed paper colours (not the app theme). Nothing here writes to the database. */

/** dates on these documents: DD/MM/YYYY */
export const dmy = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '')
const money = (p: number) => fmt(p)
/** register amounts: the column heading carries the currency, so cells hold the number only (Indian grouping) */
const amt = (p: number) => (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** a balance: positive = Cr (the financier's credit), negative = Dr */
export const crdr = (p: number) => (p === 0 ? fmt(0) : `${fmt(Math.abs(p))} ${p > 0 ? 'Cr' : 'Dr'}`)
export const fileLabel = (a: { file_no?: number | null; agreement_no?: string }) => (a.file_no != null ? 'MK ' + String(a.file_no).padStart(4, '0') : a.agreement_no ?? '')
/** free-text ID details may hold a full Aadhaar number: only its last four digits are ever printed */
export const maskIds = (s?: string | null) => (s ?? '').replace(/\b\d{4}[\s-]?\d{4}[\s-]?(\d{4})\b/g, 'XXXX XXXX $1')
/** the saved address, plus city / district / state / PIN when they are stored separately and not already in it */
export function fullAddress(x: any) {
  const base = String(x?.address ?? '').trim()
  const extra = [x?.city, x?.district, x?.state, x?.pin_code].map((v) => String(v ?? '').trim()).filter((v) => v && !base.toLowerCase().includes(v.toLowerCase()))
  return [base, ...extra].filter(Boolean).join(', ')
}

function Letterhead({ s, info, className = '' }: { s: Record<string, string>; info?: { label: string; value: string }[]; className?: string }) {
  return (
    <div className={`doc-letterhead ${className}`}>
      {s.logo && <img src={s.logo} alt="" className="doc-logo" />}
      <div className="doc-lh-text">
        {s.business_name && <div className="doc-biz">{s.business_name}</div>}
        {(info ?? []).map((i, n) => <div key={n} className="doc-lh-line">{i.label}: {i.value}</div>)}
        {s.business_address && <div className="doc-lh-line doc-pre">{s.business_address}</div>}
        {s.phones && <div className="doc-lh-line">Phone: {s.phones}</div>}
      </div>
    </div>
  )
}

// ============================ Financier Ledger register ============================
/** `d` is the financier:ledger result: opening, entries (chronological, each with remarks), totals and closing */
export function LedgerRegister({ d }: { d: any }) {
  const f = d.financier
  const E = d.entries as any[]
  return (
    <div className="doc reg" id="ledger-register">
      <Letterhead s={d.settings} info={d.info} />
      <div className="reg-title">FINANCIER LEDGER</div>
      <table className="reg-meta"><tbody>
        <tr><th>Ledger No.</th><td id="reg-ledger-no">{f.agent_code}</td><th>Financier</th><td>{f.name}{f.company ? ` (${f.company})` : ''}</td></tr>
        <tr><th>From Date</th><td>{dmy(d.from)}</td><th>To Date</th><td>{dmy(d.to)}</td></tr>
      </tbody></table>
      <table className="reg-table">
        <colgroup><col style={{ width: '13%' }} /><col style={{ width: '16%' }} /><col style={{ width: '15%' }} /><col style={{ width: '15%' }} /><col /></colgroup>
        <thead><tr><th>Date</th><th>Vehicle Number</th><th className="num">Credit (₹)</th><th className="num">Debit (₹)</th><th>Remarks</th></tr></thead>
        <tbody>
          <tr className="reg-ob" id="reg-opening">
            <td>{dmy(d.from)}</td><td />
            <td className="num">{d.opening > 0 ? amt(d.opening) : ''}</td>
            <td className="num">{d.opening < 0 ? amt(-d.opening) : ''}</td>
            <td>Opening Balance B/F{d.opening === 0 ? ' (nil)' : ` · ${crdr(d.opening)}`}</td>
          </tr>
          {E.map((r, i) => (
            <tr key={i} data-src={r.src}>
              <td>{dmy(r.date)}</td><td className="reg-veh">{r.reg_no || '—'}</td>
              <td className="num">{r.credit ? amt(r.credit) : ''}</td>
              <td className="num">{r.debit ? amt(r.debit) : ''}</td>
              <td>{r.remarks}</td>
            </tr>
          ))}
          {!E.length && <tr><td colSpan={5} className="reg-empty">No transactions for this financier in this period</td></tr>}
        </tbody>
        {/* a body row, not <tfoot>: printed once at the end, not repeated on every page */}
        <tbody className="reg-total"><tr><td colSpan={2}>Total for the period</td><td className="num">{amt(d.total_credit)}</td><td className="num">{amt(d.total_debit)}</td><td>{E.length} entr{E.length === 1 ? 'y' : 'ies'}</td></tr></tbody>
      </table>
      <div className="reg-keep">
        <table className="reg-summary" id="reg-summary"><tbody>
          <tr><th>Opening Balance</th><td>{crdr(d.opening)}</td></tr>
          <tr><th>Total Credit (+)</th><td>{money(d.total_credit)}</td></tr>
          <tr><th>Total Debit (−)</th><td>{money(d.total_debit)}</td></tr>
          <tr className="reg-close"><th>Closing Balance C/F</th><td id="reg-closing">{crdr(d.closing)}</td></tr>
        </tbody></table>
        <p className="doc-note">Closing Balance = Opening Balance + Total Credit − Total Debit. Credit: EMI receipts, settlements and other credits; Debit: finance disbursements and other debits.
          The closing balance is carried forward as the next period's opening balance.</p>
        <div className="doc-signs doc-signs-2"><div>Prepared by</div><div>Authorised Signatory</div></div>
      </div>
    </div>
  )
}

// ============================ Vehicle Finance Agreement ============================
/** one form block: [label, value, wide?] cells; a wide cell spans the whole row. `none` is shown when there is nothing. */
export type AgrSection = { id: string; title: string; rows: [string, string, boolean?][]; none?: string }
const MONEY_KEYS = new Set(['Finance Amount', 'EMI Amount', 'Total Payable'])

/** the agreement document's content, from `agreements:document` (saved data only; blank where nothing is saved).
 *  Shared by the on-screen / printed document and its PDF so both always say the same. */
export function agreementSections(d: any): AgrSection[] {
  const c = d.hirer ?? { name: d.customer_name, mobile: d.customer_mobile }
  const g = d.guarantor
  const f = d.financier
  const file = fileLabel(d)
  const yn = (v: string) => (v ? (/^y/i.test(v) ? 'Yes' : /^n/i.test(v) ? 'No' : v) : '')
  const period = (k: string, label: string): [string, string] => [label, d[k + '_from'] || d[k + '_to'] ? `${dmy(d[k + '_from']) || '-'}  to  ${dmy(d[k + '_to']) || '-'}` : '']
  const s = (v: any) => (v == null ? '' : String(v))
  const old = (d.guarantors ?? []) as any[]
  const guarantors: AgrSection[] = g
    ? [{ id: 'agr-guarantor', title: 'GUARANTOR DETAILS', rows: [
      ['Name', s(g.name)], ['Aadhaar No.', g.aadhaar_last4 ? maskAadhaar(g.aadhaar_last4) : ''],
      ['Father / Spouse Name', s(g.father_name || g.spouse_name)], ['Mobile No.', s(g.mobile)],
      ['Alternate Mobile', s(g.alt_mobile)], ['Occupation', s(g.occupation)],
      ['Address', fullAddress(g), true]] }]
    : old.length
      ? old.map((x, i) => ({ id: i ? `agr-guarantor-${i + 1}` : 'agr-guarantor', title: `GUARANTOR DETAILS${old.length > 1 ? ` (${i + 1})` : ''}`, rows: [
        ['Name', s(x.name)], ['Relation', s(x.relation)], ['Father Name', s(x.father_name)], ['Mobile No.', s(x.mobile)],
        ['Occupation', s(x.occupation)], ['ID Details', maskIds(x.id_details)], ['Address', fullAddress(x), true]] as [string, string, boolean?][] }))
      : [{ id: 'agr-guarantor', title: 'GUARANTOR DETAILS', rows: [], none: 'No guarantor recorded for this agreement.' }]
  return [
    { id: 'agr-vehicle', title: 'VEHICLE DETAILS', rows: [
      ['Registration No.', s(d.reg_no)], ['Category', s(d.vehicle_type)],
      ['Make', s(d.make || (d.model ? '' : d.make_model))], ['Model', s(d.model)],
      ['Chassis No.', s(d.chassis_no)], ['Engine No.', s(d.engine_no)],
      ['Colour', s(d.colour)], ['Registration Date', dmy(d.registration_date)]] },
    { id: 'agr-hirer', title: 'HIRER / BORROWER DETAILS', rows: [
      ['Name', s(c.name)], ['Aadhaar No.', c.aadhaar_last4 ? maskAadhaar(c.aadhaar_last4) : ''],
      ['Father / Spouse Name', s(c.father_name || c.spouse_name)], ['Mobile No.', s(c.mobile)],
      ['Alternate Mobile', s(c.alt_mobile)], ['WhatsApp No.', s(c.whatsapp)],
      ['Email ID', s(c.email)], ['Customer Code', s(c.customer_code)],
      ['Address', fullAddress(c), true]] },
    ...guarantors,
    f ? { id: 'agr-financier', title: 'FINANCIER DETAILS', rows: [
      ['Financier Company', s(f.company)], ['Financier Name', s(f.name)],
      ['Contact No.', [f.mobile, f.alt_contact].filter(Boolean).join(', ')], ['Financier Code', s(f.agent_code)],
      ['Address', fullAddress(f), true]] }
      : { id: 'agr-financier', title: 'FINANCIER DETAILS', rows: [], none: 'Direct finance (no financier).' },
    { id: 'agr-finance', title: 'FINANCE DETAILS', rows: [
      ['Finance Amount', money(d.finance_amount)], ['File No.', file],
      ['EMI Amount', money(d.emi_amount)], ['No. of Instalments', d.emi_count ? `${d.emi_count} months` : ''],
      ['Total Payable', money(d.total_payable)], ['Agreement Date', dmy(d.agreement_date)],
      ['EMI Start Date', dmy(d.start_date)], ['Financier', f ? s(f.name) : 'Direct']] },
    { id: 'agr-rto', title: 'RTO / INSURANCE DETAILS', rows: [
      ['RC Owner Name', s(d.rc_owner)], ['RC Endorsed', yn(s(d.rc_endorsed))],
      ['RC With', s(d.rc_with)], ['RC No.', s(d.rc_number)],
      period('insurance', 'Insurance Validity'), period('pollution', 'Pollution Validity'),
      period('tax', 'Tax Validity'), period('permit', 'Permit Validity'),
      ['RC Details / Notes', s(d.rc_details), true]] }, // wide cells come last, so the two-column grid stays aligned
  ]
}
/** the three signatories printed under the agreement */
export const agreementSigners = (d: any) => [
  ['Hirer / Borrower Signature', d.hirer?.name ?? d.customer_name ?? ''],
  ['Guarantor Signature', d.guarantor?.name ?? d.guarantors?.[0]?.name ?? ''],
  ['For Financier / Authorised Signatory', d.settings?.business_name || d.financier?.name || ''],
]

/** `d` is agreements:document (the saved agreement, hirer, guarantor, financier, vehicle and RTO fields) */
export function AgreementDocument({ d }: { d: any }) {
  return (
    <div className="doc agr" id="agreement-document">
      <Letterhead s={d.settings} info={d.info} />
      <div className="agr-title">VEHICLE FINANCE AGREEMENT</div>
      <table className="agr-ids"><tbody><tr>
        <th>File No.</th><td id="agr-file">{fileLabel(d)}</td>
        <th>Agreement Date</th><td>{dmy(d.agreement_date)}</td>
      </tr></tbody></table>
      {agreementSections(d).map((sec) => (
        <section key={sec.id} className="agr-block" id={sec.id}>
          <div className="agr-h">{sec.title}</div>
          {sec.none ? <div className="agr-none">{sec.none}</div>
            : <div className="agr-grid" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
              {sec.rows.map(([k, v, wide], i) => (
                <div key={i} className={`agr-cell${wide ? ' agr-wide' : ''}`}><span className="agr-k">{k}</span><span className="agr-v">{MONEY_KEYS.has(k) ? <b>{v}</b> : v}</span></div>))}
            </div>}
        </section>
      ))}
      <div className="agr-end">
        {d.agreement_notes && <section className="agr-block"><div className="agr-h">AGREEMENT NOTES</div><div className="agr-notes">{d.agreement_notes}</div></section>}
        <div className="agr-place"><span>Place: ______________________</span><span>Date: ______________________</span></div>
        <div className="doc-signs doc-signs-3">
          {agreementSigners(d).map(([t, n]) => <div key={t}>{t}<small>{n || '\u00a0'}</small></div>)}
        </div>
      </div>
    </div>
  )
}
