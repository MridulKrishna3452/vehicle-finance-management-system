import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { call, fdate, fmtPdf } from './api'

const M = 14
function header(doc: jsPDF, s: Record<string, string>, title: string) {
  let x = M
  if (s.logo) { try { doc.addImage(s.logo, s.logo.includes('png') ? 'PNG' : 'JPEG', M, 10, 22, 22); x = M + 27 } catch { /* ignore bad logo */ } }
  doc.setFont('helvetica', 'bold').setFontSize(16).setTextColor(16, 42, 87).text(s.business_name || 'Business', x, 17)
  doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90)
  const lines = [s.business_address, s.phones && 'Phone: ' + s.phones].filter(Boolean).flatMap((t) => doc.splitTextToSize(t, 120))
  doc.text(lines, x, 23)
  doc.setFont('helvetica', 'bold').setFontSize(13).setTextColor(33).text(title, 196, 17, { align: 'right' })
  doc.setDrawColor(200).line(M, 36, 196, 36)
  doc.setTextColor(0)
  return 42
}
const lastY = (doc: jsPDF) => (doc as any).lastAutoTable.finalY as number
const tableStyle = { styles: { fontSize: 8.5, cellPadding: 2 }, headStyles: { fillColor: [33, 89, 184] as [number, number, number] } }

export function receiptPdf(d: any): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const p = d.payment
  let y = header(doc, d.settings, 'PAYMENT RECEIPT')
  doc.setFontSize(10).setFont('helvetica', 'bold').text('Receipt No: ' + p.receipt_no, M, y)
  doc.text('Date: ' + fdate(p.payment_date), 196, y, { align: 'right' })
  if (p.status === 'void') { doc.setTextColor(200, 0, 0).text('VOIDED', 105, y, { align: 'center' }); doc.setTextColor(0) }
  const emis = d.allocations.map((a: any) => `#${a.emi_no} (${fmtPdf(a.amount)}${a.amount < a.amount_due ? ' part' : ''})`).join(', ')
  autoTable(doc, {
    startY: y + 4, theme: 'grid', ...tableStyle, styles: { fontSize: 10, cellPadding: 3 }, showHead: false,
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 55, fillColor: [244, 246, 249] } },
    body: [
      ['Received From', p.customer_name],
      ['Mobile Number', p.customer_mobile],
      ['Vehicle Registration', `${p.reg_no}${p.make_model ? ' - ' + p.make_model : ''}`],
      ['Payment Mode', p.mode + (p.mode === 'Bank' && p.bank_name ? ` - ${p.bank_name}` : '') + (p.txn_ref ? `  (Ref: ${p.txn_ref})` : '')],
      ['EMI Number(s)', emis || '-'],
      ['Notes', p.notes || '-'],
    ],
  })
  y = lastY(doc) + 8
  doc.setFillColor(238, 246, 255).roundedRect(M, y, 182, 24, 2, 2, 'F')
  doc.setFontSize(10).setFont('helvetica', 'normal').text('Amount Received', M + 5, y + 8)
  doc.setFontSize(18).setFont('helvetica', 'bold').text(fmtPdf(p.amount), M + 5, y + 18)
  doc.setFontSize(10).setFont('helvetica', 'normal').text('Remaining Outstanding', 196 - 5, y + 8, { align: 'right' })
  doc.setFontSize(14).setFont('helvetica', 'bold').text(fmtPdf(d.outstanding), 196 - 5, y + 17, { align: 'right' })
  y += 60
  doc.setDrawColor(120).line(M, y, M + 60, y).line(196 - 60, y, 196, y)
  doc.setFontSize(9).setFont('helvetica', 'normal').text('Customer Signature', M, y + 5).text('Authorised Signatory', 196, y + 5, { align: 'right' })
  return doc
}

export function periodPdf(d: any): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  let y = header(doc, d.settings, 'CASH STATEMENT')
  doc.setFontSize(10).setFont('helvetica', 'bold').text(`Period: ${fdate(d.from)} to ${fdate(d.to)}`, M, y)
  autoTable(doc, {
    startY: y + 3, theme: 'grid', ...tableStyle, head: [['Opening Balance', 'Total Received (+)', 'Total Spent (-)', 'Closing Balance']],
    body: [[fmtPdf(d.opening), fmtPdf(d.credits), fmtPdf(d.debits), fmtPdf(d.closing)]], styles: { fontSize: 10, halign: 'center' },
  })
  autoTable(doc, {
    startY: lastY(doc) + 5, ...tableStyle, head: [['Date', 'Ref', 'Description', 'Received (+)', 'Spent (-)', 'Balance']],
    body: d.entries.length ? d.entries.map((e: any) => [fdate(e.txn_date), e.txn_code, e.description + (e.customer_name ? ` (${e.customer_name})` : ''), e.type === 'PLUS' ? fmtPdf(e.amount) : '', e.type === 'MINUS' ? fmtPdf(e.amount) : '', fmtPdf(e.balance)]) : [['', '', 'No transactions in this period', '', '', '']],
    columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } },
    foot: [['', '', 'Closing balance', fmtPdf(d.credits), fmtPdf(d.debits), fmtPdf(d.closing)]], footStyles: { fillColor: [240, 242, 245], textColor: 20, fontStyle: 'bold', halign: 'right' },
  })
  if (d.non_cash_collected > 0) doc.setFontSize(8).setTextColor(100).text(`Note: ${fmtPdf(d.non_cash_collected)} was also collected by non-cash modes (UPI/bank/cheque/card) in this period and is not part of the cash balance.`, M, lastY(doc) + 6)
  return doc
}

export function customerPdf(d: any): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const c = d.customer
  let y = header(doc, d.settings, 'CUSTOMER STATEMENT')
  doc.setFontSize(9).setFont('helvetica', 'normal').text(`Generated on ${fdate(d.generated_on)}`, 196, y, { align: 'right' })
  autoTable(doc, {
    startY: y, theme: 'plain', styles: { fontSize: 9.5, cellPadding: 1 }, columnStyles: { 0: { fontStyle: 'bold', cellWidth: 32 } }, tableWidth: 120,
    body: [['Customer', `${c.name} (${c.customer_code})`], ['Mobile', c.mobile], ['Address', c.address || '-'], ['Aadhaar', c.aadhaar_last4 ? 'XXXX XXXX ' + c.aadhaar_last4 : '-']],
  })
  autoTable(doc, {
    startY: lastY(doc) + 3, theme: 'grid', ...tableStyle, head: [['Total Finance', 'Total Payable', 'Total Paid', 'Outstanding']],
    body: [[fmtPdf(d.totals.finance), fmtPdf(d.totals.payable), fmtPdf(d.totals.paid), fmtPdf(d.totals.outstanding)]], styles: { fontSize: 10, halign: 'center' },
  })
  for (const v of d.vehicles) {
    if (!v.agreement_id) continue
    doc.setFontSize(10).setFont('helvetica', 'bold')
    let yy = lastY(doc) + 8
    if (yy > 265) { doc.addPage(); yy = 20 }
    doc.text(`${v.reg_no} - ${v.make_model} (${v.vehicle_type})`, M, yy)
    doc.setFont('helvetica', 'normal').setFontSize(8.5).text(`${v.finance_company || 'Finance'} | Finance ${fmtPdf(v.finance_amount)} | Down payment ${fmtPdf(v.down_payment)} | Payable ${fmtPdf(v.total_payable)} | Paid ${fmtPdf(v.paid)} | Outstanding ${fmtPdf(v.outstanding)} | EMIs paid ${v.emis_paid}/${v.emi_count}, pending ${v.emis_pending}`, M, yy + 5, { maxWidth: 182 })
    autoTable(doc, {
      startY: yy + 11, ...tableStyle, head: [['EMI', 'Due Date', 'Amount', 'Paid', 'Balance', 'Status', 'Last Paid']],
      body: v.emis.map((e: any) => [e.emi_no, fdate(e.due_date), fmtPdf(e.amount_due), fmtPdf(e.paid), fmtPdf(e.remaining), e.status, fdate(e.last_paid_on)]),
      columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
    })
  }
  const pays = d.payments.filter((p: any) => p.status === 'valid')
  doc.addPage()
  doc.setFontSize(11).setFont('helvetica', 'bold').text('Payment History', M, 18)
  autoTable(doc, {
    startY: 22, ...tableStyle, head: [['Date', 'Receipt', 'Vehicle', 'Mode', 'Reference', 'Amount']],
    body: pays.length ? pays.map((p: any) => [fdate(p.payment_date), p.receipt_no, p.reg_no, p.mode, p.txn_ref || '-', fmtPdf(p.amount)]) : [['', '', 'No payments yet', '', '', '']],
    columnStyles: { 5: { halign: 'right' } },
    foot: [['', '', '', '', 'Total Paid', fmtPdf(pays.reduce((s: number, p: any) => s + p.amount, 0))]], footStyles: { fillColor: [240, 242, 245], textColor: 20, fontStyle: 'bold', halign: 'right' },
  })
  return doc
}

export async function savePdf(doc: jsPDF, name: string): Promise<string | null> {
  return call('file:savePdf', { name, data: new Uint8Array(doc.output('arraybuffer')) })
}

import type { Spec } from './docs'
const rs = (t: string) => t.replace(/₹/g, 'Rs. ') // built-in PDF fonts have no rupee glyph
export function genericPdf(d0: Spec): jsPDF {
  const d: Spec = { ...d0, subtitle: d0.subtitle && rs(d0.subtitle), note: d0.note && rs(d0.note), summary: d0.summary?.map(([k, v]) => [rs(k), rs(v)]),
    sections: d0.sections.map((s) => ({ ...s, heading: s.heading && rs(s.heading), rows: s.rows.map((r) => r.map(rs)), foot: s.foot?.map(rs) })) }
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  let y = header(doc, d.settings, d.title)
  if (d.subtitle) { doc.setFontSize(10).setFont('helvetica', 'bold').text(d.subtitle, M, y); y += 3 }
  if (d.summary) {
    autoTable(doc, { startY: y, theme: 'grid', ...tableStyle, head: [d.summary.map((s) => s[0])], body: [d.summary.map((s) => s[1])], styles: { fontSize: 9.5, halign: 'center' } })
    y = lastY(doc) + 5
  }
  for (const s of d.sections) {
    if (s.heading) { if (y > 265) { doc.addPage(); y = 18 } doc.setFontSize(10).setFont('helvetica', 'bold').text(s.heading, M, y); y += 2 }
    const cs: Record<number, { halign: 'right' }> = {}
    s.columns.forEach((c, i) => { if (c.right) cs[i] = { halign: 'right' } })
    autoTable(doc, {
      startY: y + 1, ...tableStyle, head: [s.columns.map((c) => c.label)], body: s.rows.length ? s.rows : [['No records', ...s.columns.slice(1).map(() => '')]], columnStyles: cs,
      foot: s.foot ? [s.foot] : undefined, footStyles: { fillColor: [240, 242, 245], textColor: 20, fontStyle: 'bold', halign: 'right' },
      didParseCell: (h) => { if (h.section === 'body' && s.bold?.includes(h.row.index)) h.cell.styles.fontStyle = 'bold' },
    })
    y = lastY(doc) + 6
  }
  if (d.note) doc.setFontSize(8).setTextColor(100).text(doc.splitTextToSize(d.note, 182), M, y)
  return doc
}
