import React from 'react'
import { createPortal } from 'react-dom'
import { Download, Printer } from 'lucide-react'
import type { jsPDF } from 'jspdf'
import { amountInWords, fdate, fmt } from './api'
import { receiptFooter, receiptGroups, type ReceiptData } from './receipt'
import { Modal, useUI } from './ui'
import { savePdf } from './pdf'

function Head({ s, title }: { s: Record<string, string>; title: string }) {
  return (
    <div className="flex items-start justify-between border-b-2 border-slate-300 pb-3 mb-4">
      <div className="flex gap-3 items-center">
        {s.logo && <img src={s.logo} alt="" className="h-14 w-14 object-contain" />}
        <div>
          <div className="text-xl font-bold text-brand-900">{s.business_name}</div>
          <div className="text-[11px] text-slate-500 whitespace-pre-line">{s.business_address}</div>
          {s.phones && <div className="text-[11px] text-slate-500">Phone: {s.phones}</div>}
        </div>
      </div>
      <div className="text-lg font-bold tracking-wide text-slate-800">{title}</div>
    </div>
  )
}

export function ReceiptDoc({ d }: { d: ReceiptData }) {
  const p = d.payment
  const { footer, disclaimer } = receiptFooter(d.settings)
  return (
    <div className="paper bg-white text-slate-900 p-8 text-[13px] relative" style={{ minHeight: 520 }}>
      <Head s={d.settings} title="EMI PAYMENT RECEIPT" />
      {!!d.info?.length && <div className="text-[11px] text-slate-500 -mt-2 mb-3">{d.info.map((i) => `${i.label}: ${i.value}`).join('   ·   ')}</div>}
      <div className="flex justify-between font-semibold mb-3"><span>Receipt No: {p.receipt_no ?? 'Preview, not saved'}</span>{p.txn_ref && <span>Txn Reference: {p.txn_ref}</span>}<span>Date: {fdate(p.payment_date)}</span></div>
      {p.status === 'void' && <div className="text-red-600 font-bold text-center text-lg mb-2">*** VOIDED ***</div>}
      <div className="grid grid-cols-2 gap-3 mb-4">
        {receiptGroups(d).filter((g) => g.rows.length).map((g) => (
          <table key={g.title} className="w-full border border-slate-300 self-start"><tbody>
            <tr><td colSpan={2} className="border border-slate-300 bg-slate-100 font-bold px-3 py-1.5 text-[12px] uppercase tracking-wide">{g.title}</td></tr>
            {g.rows.map(([k, v]) => <tr key={k}><td className="border border-slate-300 bg-slate-50 font-semibold px-3 py-1.5 w-2/5">{k}</td><td className="border border-slate-300 px-3 py-1.5">{v}</td></tr>)}
          </tbody></table>
        ))}
      </div>
      <div className="flex justify-between items-center bg-brand-50 rounded-lg px-5 py-4 mb-4">
        <div><div className="text-[11px] text-slate-500">Amount Received</div><div className="text-2xl font-bold">{fmt(p.amount)}</div><div className="text-[11px] italic text-slate-600">{amountInWords(p.amount)}</div></div>
        {d.balance && <div className="text-right text-[12px] leading-6">
          <div>Previous Outstanding: <b>{fmt(d.balance.outstanding_before)}</b></div>
          <div>Amount Received: <b>− {fmt(p.amount)}</b></div>
          <div className="text-[14px]">Remaining Outstanding: <b>{fmt(d.balance.outstanding_after)}</b></div>
        </div>}
      </div>
      <div className="font-semibold">Received with thanks.</div>
      {footer && <div className="text-[11px] text-slate-500">{footer}</div>}
      <div className="flex justify-between mt-14 text-xs">
        <div className="border-t border-slate-500 pt-1 w-52">Customer Signature</div>
        <div className="border-t border-slate-500 pt-1 w-52 text-right">Authorised Signatory</div>
      </div>
      {disclaimer && <div className="text-center text-[10.5px] text-slate-400 mt-6">{disclaimer}</div>}
    </div>
  )
}

export function PeriodDoc({ d }: { d: any }) {
  return (
    <div className="paper bg-white text-slate-900 p-8 text-[12px]">
      <Head s={d.settings} title="CASH STATEMENT" />
      <div className="font-semibold mb-2">Period: {fdate(d.from)} to {fdate(d.to)}</div>
      <div className="grid grid-cols-4 gap-2 mb-4 text-center">
        {[['Opening Balance', d.opening], ['Total Received (+)', d.credits], ['Total Spent (−)', d.debits], ['Closing Balance', d.closing]].map(([k, v]) => (
          <div key={k as string} className="border border-slate-300 rounded p-2"><div className="text-[10px] text-slate-500">{k}</div><div className="font-bold text-sm">{fmt(v as number)}</div></div>
        ))}
      </div>
      <table className="w-full border-collapse">
        <thead><tr className="bg-slate-100">{['Date', 'Ref', 'Description', 'Received (+)', 'Spent (−)', 'Balance'].map((h, i) => <th key={h} className={`border border-slate-300 px-2 py-1 ${i > 2 ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>
        <tbody>
          {d.entries.map((e: any) => (
            <tr key={e.id}>
              <td className="border border-slate-300 px-2 py-1 whitespace-nowrap">{fdate(e.txn_date)}</td><td className="border border-slate-300 px-2 py-1">{e.txn_code}</td>
              <td className="border border-slate-300 px-2 py-1">{e.description}{e.customer_name ? ` (${e.customer_name})` : ''}</td>
              <td className="border border-slate-300 px-2 py-1 text-right">{e.type === 'PLUS' ? fmt(e.amount) : ''}</td>
              <td className="border border-slate-300 px-2 py-1 text-right">{e.type === 'MINUS' ? fmt(e.amount) : ''}</td>
              <td className="border border-slate-300 px-2 py-1 text-right">{fmt(e.balance)}</td>
            </tr>
          ))}
          {!d.entries.length && <tr><td colSpan={6} className="border border-slate-300 px-2 py-4 text-center text-slate-400">No transactions in this period</td></tr>}
          <tr className="font-bold bg-slate-50"><td colSpan={3} className="border border-slate-300 px-2 py-1 text-right">Closing balance</td><td className="border border-slate-300 px-2 py-1 text-right">{fmt(d.credits)}</td><td className="border border-slate-300 px-2 py-1 text-right">{fmt(d.debits)}</td><td className="border border-slate-300 px-2 py-1 text-right">{fmt(d.closing)}</td></tr>
        </tbody>
      </table>
      {d.non_cash_collected > 0 && <p className="text-[11px] text-slate-500 mt-2">Note: {fmt(d.non_cash_collected)} was also collected by non-cash modes in this period and is not part of the cash balance.</p>}
    </div>
  )
}

export function CustomerDoc({ d }: { d: any }) {
  const c = d.customer
  const th = 'border border-slate-300 px-2 py-1 text-left bg-slate-100'
  const td = 'border border-slate-300 px-2 py-1'
  return (
    <div className="paper bg-white text-slate-900 p-8 text-[12px]">
      <Head s={d.settings} title="CUSTOMER STATEMENT" />
      <div className="mb-3"><b>{c.name}</b> ({c.customer_code}) · {c.mobile}<br />{c.address}<br />Aadhaar: {c.aadhaar_last4 ? 'XXXX XXXX ' + c.aadhaar_last4 : '—'} · Generated {fdate(d.generated_on)}</div>
      <div className="grid grid-cols-4 gap-2 mb-4 text-center">
        {[['Total Finance', d.totals.finance], ['Total Payable', d.totals.payable], ['Total Paid', d.totals.paid], ['Outstanding', d.totals.outstanding]].map(([k, v]) => (
          <div key={k as string} className="border border-slate-300 rounded p-2"><div className="text-[10px] text-slate-500">{k}</div><div className="font-bold text-sm">{fmt(v as number)}</div></div>
        ))}
      </div>
      {d.vehicles.filter((v: any) => v.agreement_id).map((v: any) => (
        <div key={v.vehicle_id} className="mb-4">
          <div className="font-bold">{v.reg_no} — {v.make_model} ({v.vehicle_type})</div>
          <div className="text-[11px] text-slate-600 mb-1">{v.finance_company || 'Finance'} · Finance {fmt(v.finance_amount)} · Down payment {fmt(v.down_payment)} · Payable {fmt(v.total_payable)} · Paid {fmt(v.paid)} · <b>Outstanding {fmt(v.outstanding)}</b> · EMIs paid {v.emis_paid}/{v.emi_count}, pending {v.emis_pending}</div>
          <table className="w-full border-collapse"><thead><tr>{['EMI', 'Due', 'Amount', 'Paid', 'Balance', 'Status', 'Last paid'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{v.emis.map((e: any) => <tr key={e.id}><td className={td}>{e.emi_no}</td><td className={td}>{fdate(e.due_date)}</td><td className={td}>{fmt(e.amount_due)}</td><td className={td}>{fmt(e.paid)}</td><td className={td}>{fmt(e.remaining)}</td><td className={td}>{e.status}</td><td className={td}>{fdate(e.last_paid_on)}</td></tr>)}</tbody></table>
        </div>
      ))}
      <div className="font-bold mb-1 mt-4">Payment History</div>
      <table className="w-full border-collapse"><thead><tr>{['Date', 'Receipt', 'Vehicle', 'Mode', 'Reference', 'Amount'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{d.payments.filter((p: any) => p.status === 'valid').map((p: any) => <tr key={p.id}><td className={td}>{fdate(p.payment_date)}</td><td className={td}>{p.receipt_no}</td><td className={td}>{p.reg_no}</td><td className={td}>{p.mode}</td><td className={td}>{p.txn_ref || '—'}</td><td className={td + ' text-right'}>{fmt(p.amount)}</td></tr>)}</tbody></table>
    </div>
  )
}

/** Preview + Download PDF + Print for a document. `render` draws the HTML, `makePdf` builds the PDF. */
export function DocModal({ title, onClose, render, makePdf, fileName }: { title: string; onClose: () => void; render: () => React.ReactNode; makePdf: () => jsPDF; fileName: string }) {
  const { toast } = useUI()
  const download = async () => {
    try {
      const path = await savePdf(makePdf(), fileName)
      if (path) toast('PDF saved to ' + path)
    } catch (e: any) { toast('Could not save PDF: ' + e.message, 'err') }
  }
  let root = document.getElementById('print-root')
  if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root) }
  return (
    <>
      <Modal title={title} onClose={onClose} width="max-w-4xl"
        footer={<>
          <button className="btn-ghost" onClick={onClose}>Close</button>
          <button className="btn-ghost" onClick={download}><Download size={15} /> Download PDF</button>
          <button className="btn-primary" onClick={() => window.print()}><Printer size={15} /> Print</button>
        </>}>
        <div className="border border-slate-200 shadow-inner bg-slate-50 p-3 rounded-lg"><div className="paper bg-white shadow max-w-[794px] mx-auto">{render()}</div></div>
      </Modal>
      {createPortal(render(), root)}
    </>
  )
}

export interface Spec {
  title: string; subtitle?: string; settings: Record<string, string>
  summary?: [string, string][]
  sections: { heading?: string; columns: { label: string; right?: boolean }[]; rows: string[][]; foot?: string[]; bold?: number[] }[]
  note?: string
}
/** Generic printable report (trial balance, P&L, balance sheet, ledger statement, agent report). */
export function GenericDoc({ d }: { d: Spec }) {
  return (
    <div className="paper bg-white text-slate-900 p-8 text-[12px]">
      <Head s={d.settings} title={d.title} />
      {d.subtitle && <div className="font-semibold mb-2">{d.subtitle}</div>}
      {d.summary && <div className="grid gap-2 mb-4 text-center" style={{ gridTemplateColumns: `repeat(${d.summary.length}, minmax(0, 1fr))` }}>{d.summary.map(([k, v]) => <div key={k} className="border border-slate-300 rounded p-2"><div className="text-[10px] text-slate-500">{k}</div><div className="font-bold text-sm">{v}</div></div>)}</div>}
      {d.sections.map((s, i) => (
        <div key={i} className="mb-4">
          {s.heading && <div className="font-bold mb-1">{s.heading}</div>}
          <table className="w-full border-collapse"><thead><tr>{s.columns.map((c) => <th key={c.label} className={`border border-slate-300 bg-slate-100 px-2 py-1 ${c.right ? 'text-right' : 'text-left'}`}>{c.label}</th>)}</tr></thead>
            <tbody>
              {s.rows.map((r, ri) => <tr key={ri} className={s.bold?.includes(ri) ? 'font-bold bg-slate-50' : ''}>{r.map((c, ci) => <td key={ci} className={`border border-slate-300 px-2 py-1 ${s.columns[ci].right ? 'text-right' : ''}`}>{c}</td>)}</tr>)}
              {!s.rows.length && <tr><td colSpan={s.columns.length} className="border border-slate-300 px-2 py-4 text-center text-slate-400">No records</td></tr>}
              {s.foot && <tr className="font-bold bg-slate-100">{s.foot.map((c, ci) => <td key={ci} className={`border border-slate-300 px-2 py-1 ${s.columns[ci].right ? 'text-right' : ''}`}>{c}</td>)}</tr>}
            </tbody></table>
        </div>
      ))}
      {d.note && <p className="text-[11px] text-slate-500">{d.note}</p>}
    </div>
  )
}
