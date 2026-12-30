import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { amountInWords, call, fdate, fmtPdf } from './api'
import { receiptFooter, receiptGroups, type ReceiptData } from './receipt'
import { agreementSections, agreementSigners, fileLabel } from './registers'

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

/** A4 EMI payment receipt (the same details as the thermal receipt) */
export function receiptPdf(d: ReceiptData): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const p = d.payment
  let y = header(doc, d.settings, 'EMI PAYMENT RECEIPT')
  const info = (d.info ?? []).map((i) => `${i.label}: ${i.value}`).join('   ')
  if (info) { doc.setFontSize(8.5).setFont('helvetica', 'normal').setTextColor(90).text(doc.splitTextToSize(rs(info), 182), M, y - 2); doc.setTextColor(0); y += 4 }
  doc.setFontSize(10).setFont('helvetica', 'bold').text('Receipt No: ' + p.receipt_no, M, y)
  doc.text('Date: ' + fdate(p.payment_date), 196, y, { align: 'right' })
  if (p.status === 'void') { doc.setTextColor(200, 0, 0).text('VOIDED', 105, y, { align: 'center' }); doc.setTextColor(0) }
  else if (p.txn_ref) doc.text('Txn Reference: ' + rs(p.txn_ref), 105, y, { align: 'center' })
  y += 2
  for (const g of receiptGroups(d)) {
    if (!g.rows.length) continue
    autoTable(doc, {
      startY: y + 2, theme: 'grid', ...tableStyle, styles: { fontSize: 9.5, cellPadding: 2.2 }, head: [[g.title, '']],
      headStyles: { fillColor: [235, 240, 248], textColor: 30, fontStyle: 'bold' },
      columnStyles: { 0: { fontStyle: 'bold', cellWidth: 55, fillColor: [248, 250, 252] } },
      body: g.rows.map(([k, v]) => [k, rs(v)]),
    })
    y = lastY(doc)
  }
  y += 6
  doc.setFillColor(238, 246, 255).roundedRect(M, y, 182, 26, 2, 2, 'F')
  doc.setFontSize(10).setFont('helvetica', 'normal').text('Amount Received', M + 5, y + 8)
  doc.setFontSize(18).setFont('helvetica', 'bold').text(fmtPdf(p.amount), M + 5, y + 17)
  doc.setFontSize(8.5).setFont('helvetica', 'italic').text(amountInWords(p.amount), M + 5, y + 23)
  if (d.balance) {
    doc.setFontSize(9).setFont('helvetica', 'normal')
    doc.text(`Previous Outstanding: ${fmtPdf(d.balance.outstanding_before)}`, 196 - 5, y + 8, { align: 'right' })
    doc.text(`Amount Received: - ${fmtPdf(p.amount)}`, 196 - 5, y + 13, { align: 'right' })
    doc.setFont('helvetica', 'bold').setFontSize(10.5).text(`Remaining Outstanding: ${fmtPdf(d.balance.outstanding_after)}`, 196 - 5, y + 20, { align: 'right' })
  }
  y += 34
  const { footer, disclaimer } = receiptFooter(d.settings)
  doc.setFontSize(10).setFont('helvetica', 'bold').text('Received with thanks.', M, y)
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(90)
  if (footer) doc.text(doc.splitTextToSize(rs(footer), 182), M, y + 5)
  doc.setTextColor(0)
  y += 30
  doc.setDrawColor(120).line(M, y, M + 60, y).line(196 - 60, y, 196, y)
  doc.setFontSize(9).setFont('helvetica', 'normal').text('Customer Signature', M, y + 5).text('Authorised Signatory', 196, y + 5, { align: 'right' })
  if (disclaimer) doc.setFontSize(8).setTextColor(120).text(disclaimer, 105, y + 14, { align: 'center' })
  return doc
}

/** Thermal-roll (80 mm wide) EMI receipt; the page is as long as the receipt. */
export function thermalPdf(d: ReceiptData): jsPDF {
  const draw = (doc: jsPDF) => {
    const W = 80, L = 5, R = W - 5, C = W / 2
    const p = d.payment, s = d.settings
    let y = 7
    const text = (t: string, size: number, style: 'normal' | 'bold' | 'italic', align: 'left' | 'center' = 'center', color = 20) => {
      doc.setFont('helvetica', style).setFontSize(size).setTextColor(color)
      const lines = doc.splitTextToSize(rs(t), R - L)
      doc.text(lines, align === 'center' ? C : L, y, { align })
      y += lines.length * size * 0.42 + 1
    }
    const row = (k: string, v: string, bold = false) => {
      doc.setFontSize(8).setFont('helvetica', 'normal').setTextColor(90).text(k, L, y)
      doc.setFont('helvetica', bold ? 'bold' : 'normal').setTextColor(20)
      const lines = doc.splitTextToSize(rs(v), 44)
      doc.text(lines, R, y, { align: 'right' })
      y += Math.max(1, lines.length) * 3.5 + 0.6
    }
    const sep = () => { doc.setDrawColor(160).setLineDashPattern([0.8, 0.8], 0).line(L, y - 1, R, y - 1).setLineDashPattern([], 0); y += 3 }
    if (s.logo) { try { doc.addImage(s.logo, s.logo.includes('png') ? 'PNG' : 'JPEG', C - 7, y - 3, 14, 14); y += 13 } catch { /* ignore bad logo */ } }
    if (s.business_name) text(s.business_name, 11, 'bold')
    if (s.business_address) text(s.business_address, 7.5, 'normal', 'center', 80)
    if (s.phones) text('Phone: ' + s.phones, 7.5, 'normal', 'center', 80)
    for (const i of d.info ?? []) text(`${i.label}: ${i.value}`, 7.5, 'normal', 'center', 80)
    y += 1; sep()
    text('EMI PAYMENT RECEIPT', 10.5, 'bold')
    if (p.status === 'void') text('*** VOIDED ***', 9, 'bold')
    y += 1
    row('Receipt No.', p.receipt_no, true)
    row('Receipt Date', fdate(p.payment_date))
    if (p.txn_ref) row('Txn Reference', p.txn_ref)
    for (const g of receiptGroups(d)) {
      if (!g.rows.length) continue
      sep(); text(g.title.toUpperCase(), 7.5, 'bold', 'left', 60)
      for (const [k, v] of g.rows) row(k, v)
    }
    sep()
    text('AMOUNT RECEIVED', 7.5, 'bold', 'center', 60)
    y += 3.5 // room for the large figure's height
    text(fmtPdf(p.amount), 15, 'bold')
    text(amountInWords(p.amount), 7.5, 'italic', 'center', 60)
    if (d.balance) {
      sep()
      row('Previous Outstanding', fmtPdf(d.balance.outstanding_before))
      row('Amount Received', '- ' + fmtPdf(p.amount))
      row('Remaining Outstanding', fmtPdf(d.balance.outstanding_after), true)
    }
    sep()
    const { footer, disclaimer } = receiptFooter(s)
    text('Received with thanks.', 9, 'bold')
    if (footer) text(footer, 7.5, 'normal', 'center', 80)
    y += 12
    doc.setDrawColor(120).line(C - 22, y, C + 22, y); y += 4
    text('Authorised Signatory', 7.5, 'normal', 'center', 80)
    if (disclaimer) text(disclaimer, 7, 'italic', 'center', 120)
    return y + 4
  }
  const h = draw(new jsPDF({ unit: 'mm', format: [80, 1000] })) // measure first, then draw on a page of that length
  const doc = new jsPDF({ unit: 'mm', format: [80, Math.max(120, h)] })
  draw(doc)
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

// ===================== Financier Ledger register / Vehicle Finance Agreement =====================
/** centred letterhead: logo, business name, custom business details, address, phones; returns the y below it */
function letterhead(doc: jsPDF, s: Record<string, string>, info: { label: string; value: string }[] = []) {
  let y = 14
  if (s.logo) { try { doc.addImage(s.logo, s.logo.includes('png') ? 'PNG' : 'JPEG', 99, 8, 12, 12); y = 25 } catch { /* ignore bad logo */ } }
  if (s.business_name) { doc.setFont('times', 'bold').setFontSize(17).setTextColor(15, 27, 51).text(rs(s.business_name).toUpperCase(), 105, y, { align: 'center' }); y += 5.5 }
  doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(55)
  for (const t of [...info.map((i) => `${i.label}: ${i.value}`), s.business_address, s.phones && 'Phone: ' + s.phones].filter(Boolean) as string[]) {
    const lines = doc.splitTextToSize(rs(t), 170)
    doc.text(lines, 105, y, { align: 'center' }); y += lines.length * 3.8
  }
  doc.setDrawColor(31, 41, 55).setLineWidth(0.6).line(M, y, 196, y).setLineWidth(0.2)
  doc.setTextColor(0)
  return y + 6
}
function pageNumbers(doc: jsPDF) {
  const n = doc.getNumberOfPages()
  for (let i = 1; i <= n; i++) {
    doc.setPage(i)
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(90).text(`Page ${i} of ${n}`, 105, 290, { align: 'center' })
  }
  doc.setTextColor(0)
}
const dmyPdf = (iso?: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '')
/** register amounts: the column heading carries the currency, so cells hold the number only (Indian grouping) */
const amt = (p: number) => (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const crdrPdf = (p: number) => (p === 0 ? fmtPdf(0) : `${fmtPdf(Math.abs(p))} ${p > 0 ? 'Cr' : 'Dr'}`)
const signs = (doc: jsPDF, y: number, labels: [string, string][]) => {
  const w = 182 / labels.length
  labels.forEach(([t, n], i) => {
    const x = M + i * w
    doc.setDrawColor(17).line(x + 4, y, x + w - 4, y)
    doc.setFont('helvetica', 'bold').setFontSize(8.5).text(t, x + w / 2, y + 4.5, { align: 'center' })
    if (n) doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(80).text(rs(n), x + w / 2, y + 8.5, { align: 'center' })
    doc.setTextColor(0)
  })
}

/** Financier Ledger register (A4 portrait): Date | Vehicle Number | Credit | Debit | Remarks, headings on every page */
export function ledgerPdf(d: any): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const f = d.financier
  let y = letterhead(doc, d.settings, d.info)
  doc.setFont('helvetica', 'bold').setFontSize(12).text('F I N A N C I E R   L E D G E R', 105, y, { align: 'center' })
  autoTable(doc, {
    startY: y + 3, theme: 'grid', styles: { fontSize: 9, cellPadding: 1.8, lineColor: [107, 114, 128], textColor: 20 },
    columnStyles: { 0: { fontStyle: 'bold', fillColor: [243, 244, 246], cellWidth: 26 }, 1: { fontStyle: 'bold' }, 2: { fontStyle: 'bold', fillColor: [243, 244, 246], cellWidth: 24 }, 3: { fontStyle: 'bold' } },
    body: [['Ledger No.', f.agent_code, 'Financier', rs(f.name + (f.company ? ` (${f.company})` : ''))], ['From Date', dmyPdf(d.from), 'To Date', dmyPdf(d.to)]],
  })
  const ob = d.opening
  const body: any[] = [[dmyPdf(d.from), '', ob > 0 ? amt(ob) : '', ob < 0 ? amt(-ob) : '', `Opening Balance B/F${ob === 0 ? ' (nil)' : ' - ' + crdrPdf(ob)}`]]
  for (const r of d.entries) body.push([dmyPdf(r.date), r.reg_no || '-', r.credit ? amt(r.credit) : '', r.debit ? amt(r.debit) : '', rs(r.remarks ?? '')])
  if (!d.entries.length) body.push([{ content: 'No transactions for this financier in this period', colSpan: 5, styles: { halign: 'center', textColor: 110 } }])
  const n = d.entries.length
  body.push([{ content: 'Total for the period', colSpan: 2 }, amt(d.total_credit), amt(d.total_debit), `${n} entr${n === 1 ? 'y' : 'ies'}`])
  autoTable(doc, {
    startY: lastY(doc) + 4, theme: 'grid', showHead: 'everyPage', rowPageBreak: 'avoid',
    head: [['Date', 'Vehicle Number', 'Credit (Rs.)', 'Debit (Rs.)', 'Remarks']], body,
    styles: { fontSize: 8.6, cellPadding: 1.8, lineColor: [31, 41, 55], lineWidth: 0.2, textColor: 20, valign: 'top' },
    headStyles: { fillColor: [238, 241, 246], textColor: 15, fontStyle: 'bold', lineWidth: 0.35 },
    columnStyles: { 0: { cellWidth: 22 }, 1: { cellWidth: 27, fontStyle: 'bold' }, 2: { cellWidth: 27, halign: 'right' }, 3: { cellWidth: 27, halign: 'right' } },
    didParseCell: (h) => {
      if (h.section === 'head' && (h.column.index === 2 || h.column.index === 3)) h.cell.styles.halign = 'right'
      if (h.section !== 'body') return
      if (h.row.index === 0) { h.cell.styles.fontStyle = 'bolditalic'; h.cell.styles.fillColor = [248, 250, 252] }
      if (h.row.index === body.length - 1) { h.cell.styles.fontStyle = 'bold'; h.cell.styles.fillColor = [243, 244, 246] }
    },
    margin: { bottom: 16 },
  })
  y = lastY(doc) + 6
  if (y > 225) { doc.addPage(); y = 20 }
  autoTable(doc, {
    startY: y, theme: 'grid', tableWidth: 90, margin: { left: 106 }, styles: { fontSize: 9.5, cellPadding: 2, lineColor: [107, 114, 128], textColor: 15 },
    columnStyles: { 0: { fontStyle: 'bold', fillColor: [243, 244, 246] }, 1: { halign: 'right', fontStyle: 'bold' } },
    body: [['Opening Balance', crdrPdf(d.opening)], ['Total Credit (+)', fmtPdf(d.total_credit)], ['Total Debit (-)', fmtPdf(d.total_debit)], ['Closing Balance C/F', crdrPdf(d.closing)]],
    didParseCell: (h) => { if (h.row.index === 3) { h.cell.styles.fontSize = 10.5; h.cell.styles.lineWidth = 0.5; h.cell.styles.lineColor = 17 } },
  })
  y = lastY(doc) + 6
  doc.setFont('helvetica', 'normal').setFontSize(7.8).setTextColor(80)
  doc.text(doc.splitTextToSize('Closing Balance = Opening Balance + Total Credit - Total Debit. Credit: EMI receipts, settlements and other credits; Debit: finance disbursements and other debits. The closing balance is carried forward as the next period\'s opening balance.', 182), M, y)
  doc.setTextColor(0)
  signs(doc, y + 26, [['Prepared by', ''], ['Authorised Signatory', '']])
  pageNumbers(doc)
  return doc
}

/** Vehicle Finance Agreement (A4 portrait): bordered form blocks; a block never splits across pages */
export function agreementPdf(d: any): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  let y = letterhead(doc, d.settings, d.info)
  doc.setFont('times', 'bold').setFontSize(15).text('VEHICLE FINANCE AGREEMENT', 105, y + 1, { align: 'center' })
  autoTable(doc, {
    startY: y + 5, theme: 'grid', styles: { fontSize: 10, cellPadding: 2.2, lineColor: 31, lineWidth: 0.35, textColor: 15 },
    columnStyles: { 0: { fontStyle: 'bold', fillColor: [238, 241, 246], cellWidth: 32 }, 1: { fontStyle: 'bold' }, 2: { fontStyle: 'bold', fillColor: [238, 241, 246], cellWidth: 36 }, 3: { fontStyle: 'bold' } },
    body: [['File No.', fileLabel(d), 'Agreement Date', dmyPdf(d.agreement_date)]],
  })
  const block = (title: string, rows: any[][]) => autoTable(doc, {
    startY: lastY(doc) + 3, theme: 'grid', pageBreak: 'avoid', margin: { bottom: 16 },
    head: [[{ content: title, colSpan: 4 }]], body: rows,
    styles: { fontSize: 8.6, cellPadding: 1.45, lineColor: [150, 156, 168], lineWidth: 0.2, textColor: 15, valign: 'top' },
    headStyles: { fillColor: [31, 41, 55], textColor: 255, fontStyle: 'bold', fontSize: 8.3, cellPadding: 1.3 },
    columnStyles: { 0: { cellWidth: 34, fillColor: [244, 246, 249], fontStyle: 'bold', textColor: 55 }, 1: { cellWidth: 57 }, 2: { cellWidth: 34, fillColor: [244, 246, 249], fontStyle: 'bold', textColor: 55 } },
    tableLineColor: 31, tableLineWidth: 0.35,
  })
  for (const sec of agreementSections(d)) {
    if (sec.none) { block(sec.title, [[{ content: sec.none, colSpan: 4, styles: { fontStyle: 'italic', textColor: 80, fillColor: 255 } }]]); continue }
    const rows: any[][] = []
    let pair: any[] = []
    for (const [k, v, wide] of sec.rows) {
      const val = { content: rs(v), styles: ['Finance Amount', 'EMI Amount', 'Total Payable'].includes(k) ? { fontStyle: 'bold' } : {} }
      if (wide) { if (pair.length) { rows.push([...pair, '', '']); pair = [] } rows.push([k, { ...val, colSpan: 3 }]) }
      else { pair.push(k, val); if (pair.length === 4) { rows.push(pair); pair = [] } }
    }
    if (pair.length) rows.push([...pair, '', ''])
    block(sec.title, rows)
  }
  y = lastY(doc) + 5
  const notes = d.agreement_notes ? doc.splitTextToSize(rs(d.agreement_notes), 176) : []
  if (y + 50 + notes.length * 4 > 280) { doc.addPage(); y = 20 } // notes, place / date and signatures stay together
  if (notes.length) {
    autoTable(doc, { startY: y - 1.5, theme: 'grid', head: [['AGREEMENT NOTES']], body: [[rs(d.agreement_notes)]], styles: { fontSize: 8.8, cellPadding: 2, lineColor: 31, lineWidth: 0.35, textColor: 15 },
      headStyles: { fillColor: [31, 41, 55], textColor: 255, fontSize: 8.5, cellPadding: 1.6 } })
    y = lastY(doc) + 6
  }
  doc.setFont('helvetica', 'normal').setFontSize(9.5).text('Place: ______________________', M, y + 4).text('Date: ______________________', 196, y + 4, { align: 'right' })
  signs(doc, y + 30, agreementSigners(d) as [string, string][])
  pageNumbers(doc)
  return doc
}
