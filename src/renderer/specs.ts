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
void fmtPdf
