// Builds printable report specs from backend report data.
import { fdate, fmt, fmtPdf } from './api'
import type { Spec } from './docs'

const dc = (n: number) => (n === 0 ? '' : fmt(Math.abs(n)) + (n > 0 ? ' Dr' : ' Cr'))

export const trialSpec = (d: any): Spec => ({
  title: 'TRIAL BALANCE', subtitle: `As on ${fdate(d.as_of)}`, settings: d.settings,
  sections: [{
    columns: [{ label: 'Ledger' }, { label: 'Group' }, { label: 'Debit', right: true }, { label: 'Credit', right: true }],
    rows: [...d.lines.map((l: any) => [l.name, l.group, l.closing_dr ? fmt(l.closing_dr) : '', l.closing_cr ? fmt(l.closing_cr) : '']),
      ...(d.opening_difference ? [['Difference in opening balances', '', d.opening_difference < 0 ? fmt(-d.opening_difference) : '', d.opening_difference > 0 ? fmt(d.opening_difference) : '']] : [])],
    foot: ['Total', '', fmt(d.total_dr), fmt(d.total_cr)],
  }],
})
export const plSpec = (d: any): Spec => ({
  title: 'PROFIT & LOSS STATEMENT', subtitle: `${fdate(d.from)} to ${fdate(d.to)}`, settings: d.settings,
  summary: [['Total Income', fmt(d.total_income)], ['Total Expenses', fmt(d.total_expense)], [d.net >= 0 ? 'Net Profit' : 'Net Loss', fmt(Math.abs(d.net))]],
  sections: [
    { heading: 'Income', columns: [{ label: 'Ledger' }, { label: 'Group' }, { label: 'Amount', right: true }], rows: d.income.map((r: any) => [r.name, r.group, fmt(r.amount)]), foot: ['Total income', '', fmt(d.total_income)] },
    { heading: 'Expenses', columns: [{ label: 'Ledger' }, { label: 'Group' }, { label: 'Amount', right: true }], rows: d.expense.map((r: any) => [r.name, r.group, fmt(r.amount)]), foot: ['Total expenses', '', fmt(d.total_expense)] },
  ],
  note: 'Interest income is recognised as each EMI falls due (accrual basis). Additional charges and late fees are recognised when charged.',
})
export const bsSpec = (d: any): Spec => ({
  title: 'BALANCE SHEET', subtitle: `As on ${fdate(d.as_of)}`, settings: d.settings,
  sections: [
    { heading: 'Assets', columns: [{ label: 'Particulars' }, { label: 'Group' }, { label: 'Amount', right: true }], rows: d.assets.map((r: any) => [r.name, r.group, fmt(r.amount)]), foot: ['Total assets', '', fmt(d.total_assets)] },
    { heading: 'Liabilities & Equity', columns: [{ label: 'Particulars' }, { label: 'Group' }, { label: 'Amount', right: true }],
      rows: [...d.liabilities.map((r: any) => [r.name, r.group, fmt(r.amount)]), ...d.equity.map((r: any) => [r.name, r.group, fmt(r.amount)]), ['Profit & Loss (cumulative)', 'Equity', fmt(d.profit)],
        ...(d.opening_difference ? [['Difference in opening balances', '', fmt(d.opening_difference)]] : [])],
      foot: ['Total liabilities & equity', '', fmt(d.total_liabilities)] },
  ],
})
export const ledgerSpec = (d: any): Spec => ({
  title: 'LEDGER STATEMENT', subtitle: `${d.ledger.name} (${d.ledger.group}) · ${fdate(d.from)} to ${fdate(d.to)}`, settings: d.settings,
  summary: [['Opening', dc(d.opening) || fmt(0)], ['Total Debit', fmt(d.total_debit)], ['Total Credit', fmt(d.total_credit)], ['Closing', dc(d.closing) || fmt(0)]],
  sections: [{
    columns: [{ label: 'Date' }, { label: 'Voucher' }, { label: 'Particulars' }, { label: 'Debit', right: true }, { label: 'Credit', right: true }, { label: 'Balance', right: true }],
    rows: d.entries.map((e: any) => [fdate(e.entry_date), e.entry_no, `${e.narration}${e.status === 'reversed' ? ' [reversed]' : ''}`, e.debit ? fmt(e.debit) : '', e.credit ? fmt(e.credit) : '', dc(e.balance)]),
  }],
})
export const agentSpec = (d: any): Spec => ({
  title: 'FINANCIER-WISE REPORT', subtitle: `Generated ${fdate(d.generated_on)}`, settings: d.settings,
  summary: [['Agreements', String(d.agents.reduce((s: number, g: any) => s + g.agreements, 0))], ['Finance', fmt(d.agents.reduce((s: number, g: any) => s + g.finance, 0))], ['Collected', fmt(d.agents.reduce((s: number, g: any) => s + g.paid, 0))], ['Outstanding', fmt(d.agents.reduce((s: number, g: any) => s + g.outstanding, 0))]],
  sections: [
    { heading: 'Summary by financier', columns: [{ label: 'Financier' }, { label: 'Agreements', right: true }, { label: 'Finance', right: true }, { label: 'Paid', right: true }, { label: 'Outstanding', right: true }, { label: 'Overdue EMIs', right: true }],
      rows: d.agents.map((g: any) => [g.agent_name, String(g.agreements), fmt(g.finance), fmt(g.paid), fmt(g.outstanding), String(g.overdue_emis)]) },
    ...d.agents.map((g: any) => ({ heading: g.agent_name, columns: [{ label: 'Agreement' }, { label: 'Customer' }, { label: 'Vehicle' }, { label: 'Finance', right: true }, { label: 'Outstanding', right: true }, { label: 'Status' }],
      rows: g.rows.map((r: any) => [r.agreement_no, r.customer_name, r.reg_no, fmt(r.finance_amount), fmt(r.outstanding), r.finance_status]) })),
  ],
})
/** Financier Financial Ledger (financier:ledger). Balance = credits - debits: positive is Cr, negative Dr.
 *  The same spec is drawn on screen (FinancierLedger.tsx) and printed / exported (GenericDoc, genericPdf). */
export const crdr = (p: number) => (p === 0 ? fmt(0) : `${fmt(Math.abs(p))} ${p > 0 ? 'Cr' : 'Dr'}`)
// receipts saved before v12 store 'Bank' for a bank-account payment: shown under today's name
const modeOf = (r: any) => (r.mode ? (r.mode === 'Bank' ? 'Bank Account' : r.mode) + (r.mode !== 'Cash' && r.bank_name ? ' · ' + r.bank_name : '') : '—')
export const financierLedgerSpec = (d: any): Spec => {
  const E = d.entries as any[]
  const receipts = E.filter((r) => r.type === 'Customer Receipt')
  const settlements = E.filter((r) => r.type === 'Settlement')
  const otherCr = E.filter((r) => r.type === 'Other Transaction' && r.credit > 0)
  const debits = E.filter((r) => r.debit > 0)
  const f = d.financier
  const c = (label: string, right = false) => ({ label, right })
  return {
    title: 'FINANCIER FINANCIAL LEDGER', settings: d.settings,
    subtitle: `Financier: ${f.name}${f.company ? ' (' + f.company + ')' : ''} · ${f.agent_code} · Period: ${fdate(d.from)} to ${fdate(d.to)}`,
    summary: [['Opening Balance', crdr(d.opening)], ['Total Receipts', fmt(d.total_receipts)], ['Total Settlements', fmt(d.total_settlements)], ['Total Credit', fmt(d.total_credit)], ['Total Debit', fmt(d.total_debit)], ['Closing Balance', crdr(d.closing)]],
    sections: [
      { heading: '1. Opening Balance', columns: [c('Particulars'), c('Amount', true)], rows: [[`Balance brought forward as on ${fdate(d.from)}`, crdr(d.opening)]] },
      { heading: '2. Customer Receipt – Credit', columns: [c('Date'), c('Customer'), c('Vehicle'), c('Receipt No.'), c('Txn Reference'), c('Payment Mode'), c('Amount', true)],
        rows: receipts.map((r) => [fdate(r.date), r.customer_name, r.reg_no, r.ref_no, r.txn_ref || '—', modeOf(r), fmt(r.credit)]),
        foot: ['3. Total Receipts', '', '', '', '', '', fmt(d.total_receipts)] },
      { heading: '4. Settlement – Credit', columns: [c('Date'), c('Vehicle'), c('Customer'), c('Settlement Ref.'), c('Txn Reference'), c('Payment Mode'), c('Amount', true)],
        rows: settlements.map((r) => [fdate(r.date), r.reg_no || '—', r.customer_name || '—', r.ref_no, r.txn_ref || '—', modeOf(r), fmt(r.credit)]),
        foot: ['5. Total Settlements', '', '', '', '', '', fmt(d.total_settlements)] },
      ...(otherCr.length ? [{ heading: 'Other Transaction – Credit', columns: [c('Date'), c('Particulars'), c('Ref No.'), c('Txn Reference'), c('Payment Mode'), c('Amount', true)],
        rows: otherCr.map((r) => [fdate(r.date), r.description, r.ref_no, r.txn_ref || '—', modeOf(r), fmt(r.credit)]), foot: ['Total other credits', '', '', '', '', fmt(d.other_credits)] }] : []),
      { heading: '6. Total Credit', columns: [c('Particulars'), c('Amount', true)],
        rows: [['Customer receipts', fmt(d.total_receipts)], ['Settlements', fmt(d.total_settlements)], ['Other transactions (credit)', fmt(d.other_credits)]], foot: ['Total Credit', fmt(d.total_credit)] },
      { heading: '7. All Debit Transactions', columns: [c('Date'), c('Particulars'), c('Customer / Vehicle'), c('Agreement / Txn No.'), c('Payment Mode'), c('Debit Amount', true)],
        rows: debits.map((r) => [fdate(r.date), r.type === 'Finance Disbursement' ? 'Finance disbursement' : r.description, [r.customer_name, r.reg_no].filter(Boolean).join(' · ') || '—', r.ref_no, modeOf(r), fmt(r.debit)]),
        foot: ['8. Total Debit', '', '', '', '', fmt(d.total_debit)] },
      { heading: '9. Closing Balance', columns: [c('Particulars'), c('Amount', true)],
        rows: [['Opening balance', crdr(d.opening)], ['Add: Total Credit', fmt(d.total_credit)], ['Less: Total Debit', fmt(d.total_debit)]], foot: ['Closing Balance', crdr(d.closing)] },
      { heading: 'Ledger (running balance)', columns: [c('Date'), c('Particulars'), c('Reference No.'), c('Transaction Type'), c('Debit', true), c('Credit', true), c('Running Balance', true)],
        rows: [['', 'Opening balance', '', '', '', '', crdr(d.opening)], ...E.map((r) => [fdate(r.date), r.description, r.ref_no, r.type, r.debit ? fmt(r.debit) : '', r.credit ? fmt(r.credit) : '', crdr(r.balance)])],
        bold: [0], foot: ['', 'Total', '', '', fmt(d.total_debit), fmt(d.total_credit), crdr(d.closing)] },
    ],
    note: 'Credit: customer receipts, settlements and credit-side other transactions. Debit: finance disbursed on this financier\'s agreements and debit-side other transactions. Closing Balance = Opening Balance + Total Credit - Total Debit; the opening balance is worked out from every transaction before the From date.',
  }
}
void fmtPdf
