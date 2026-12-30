// Double-entry accounting engine. All amounts are integer paise.
// Convention: net = debit - credit. Assets/Expenses normally Dr; Liabilities/Equity/Income normally Cr.
import type Database from 'better-sqlite3'
import { fail, pad, reqDate, today } from './util'

type DB = Database.Database
type Row = Record<string, any>
export interface Line { ledger_id: number; debit?: number; credit?: number; customer_id?: number | null; agreement_id?: number | null; narration?: string }
export interface Entry { date: string; type: string; narration: string; source?: { type: string; id: number }; lines: Line[] }

export const SYSTEM_LEDGERS = {
  cash: 'Cash', receivables: 'Customer Receivables', interest: 'Interest Income', charges: 'Other Charges Income', late: 'Late Fee Income',
  otherIncome: 'Other Income', expenses: 'General Expenses', suspense: 'Finance Disbursement Suspense', equity: 'Opening Balance Equity',
  financiers: 'Financier Accounts', // v11: Other Transaction / Settlement Entry post against this ledger
} as const

export function createAccounting(db: DB) {
  const get = <T = Row>(sql: string, ...p: any[]) => db.prepare(sql).get(...p) as T | undefined
  const all = <T = Row>(sql: string, ...p: any[]) => db.prepare(sql).all(...p) as T[]
  const run = (sql: string, ...p: any[]) => db.prepare(sql).run(...p)
  const cache = new Map<string, number>()

  const sys = (key: keyof typeof SYSTEM_LEDGERS): number => {
    const name = SYSTEM_LEDGERS[key]
    let id = cache.get(name)
    if (!id) {
      id = get<{ id: number }>('SELECT id FROM ledgers WHERE name=? AND system=1', name)?.id
      if (!id) throw new Error('System ledger missing: ' + name)
      cache.set(name, id)
    }
    return id
  }

  const audit = (entity: string, id: number | null, action: string, oldV: any, newV: any, note = '') =>
    run('INSERT INTO audit_log(entity,entity_id,action,old_json,new_json,note) VALUES(?,?,?,?,?,?)', entity, id, action, oldV == null ? null : JSON.stringify(oldV), newV == null ? null : JSON.stringify(newV), note)

  const checkLines = (lines: Line[]) => {
    if (!lines || lines.length < 2) fail('A journal entry needs at least two lines')
    let dr = 0, cr = 0
    for (const l of lines) {
      const d = l.debit ?? 0, c = l.credit ?? 0
      if (!Number.isInteger(d) || !Number.isInteger(c) || d < 0 || c < 0) fail('Journal amounts must be valid positive amounts')
      if ((d > 0) === (c > 0)) fail('Each journal line must have either a debit or a credit amount')
      const lg = get('SELECT id,status FROM ledgers WHERE id=?', l.ledger_id)
      if (!lg) fail('Ledger not found')
      if (lg!.status !== 'active') fail('A selected ledger is inactive')
      dr += d; cr += c
    }
    if (dr !== cr) fail(`Entry is not balanced: debits ${(dr / 100).toFixed(2)} vs credits ${(cr / 100).toFixed(2)}`)
    if (dr === 0) fail('Entry amount must be greater than zero')
  }
  const insertLines = (entryId: number, lines: Line[]) => {
    const ins = db.prepare('INSERT INTO journal_lines(entry_id,ledger_id,debit,credit,customer_id,agreement_id,narration) VALUES(?,?,?,?,?,?,?)')
    for (const l of lines) ins.run(entryId, l.ledger_id, l.debit ?? 0, l.credit ?? 0, l.customer_id ?? null, l.agreement_id ?? null, l.narration ?? '')
  }

  /** Post a balanced entry. If `source` was already posted, returns the existing entry (never double-posts). */
  const post = (e: Entry): number => {
    reqDate(e.date, 'Entry date')
    if (e.source) {
      const ex = get<{ id: number }>('SELECT id FROM journal_entries WHERE source_type=? AND source_id=?', e.source.type, e.source.id)
      if (ex) return ex.id
    }
    checkLines(e.lines)
    const r = run('INSERT INTO journal_entries(entry_date,voucher_type,narration,source_type,source_id) VALUES(?,?,?,?,?)', e.date, e.type, (e.narration || '').slice(0, 300), e.source?.type ?? null, e.source?.id ?? null)
    const id = Number(r.lastInsertRowid)
    run('UPDATE journal_entries SET entry_no=? WHERE id=?', 'JV-' + pad(id, 6), id)
    insertLines(id, e.lines)
    return id
  }

  /** Reverse an entry by posting the mirror image. Both stay on record. */
  const reverse = (entryId: number, reason: string, date?: string): number => {
    const en = get('SELECT * FROM journal_entries WHERE id=?', entryId) ?? fail('Entry not found')
    if (en.status === 'reversed') fail('Entry is already reversed')
    if (en.voucher_type === 'Reversal') fail('A reversal entry cannot be reversed')
    const lines = all('SELECT * FROM journal_lines WHERE entry_id=?', entryId)
    const r = run('INSERT INTO journal_entries(entry_date,voucher_type,narration,source_type,source_id,reversal_of) VALUES(?,?,?,?,?,?)', date ?? en.entry_date, 'Reversal', `Reversal of ${en.entry_no}: ${reason}`.slice(0, 300), 'reversal', entryId, entryId)
    const id = Number(r.lastInsertRowid)
    run('UPDATE journal_entries SET entry_no=? WHERE id=?', 'JV-' + pad(id, 6), id)
    insertLines(id, lines.map((l) => ({ ledger_id: l.ledger_id, debit: l.credit, credit: l.debit, customer_id: l.customer_id, agreement_id: l.agreement_id, narration: l.narration })))
    run(`UPDATE journal_entries SET status='reversed', reversed_by=? WHERE id=?`, id, entryId)
    audit('journal', entryId, 'reverse', { entry_no: en.entry_no }, { reversal: id }, reason)
    return id
  }
  const reverseBySource = (type: string, sourceId: number, reason: string) => {
    const en = get<{ id: number; status: string }>('SELECT id,status FROM journal_entries WHERE source_type=? AND source_id=?', type, sourceId)
    if (en && en.status === 'valid') reverse(en.id, reason)
  }

  /** Replace lines/date of a manual entry in place (audited). */
  const rewrite = (entryId: number, e: { date: string; narration: string; lines: Line[] }) => {
    const en = get('SELECT * FROM journal_entries WHERE id=?', entryId) ?? fail('Entry not found')
    if (en.status !== 'valid' || en.voucher_type === 'Reversal') fail('This entry cannot be edited')
    checkLines(e.lines)
    const old = { date: en.entry_date, narration: en.narration, lines: all('SELECT ledger_id,debit,credit,customer_id,agreement_id FROM journal_lines WHERE entry_id=?', entryId) }
    run('DELETE FROM journal_lines WHERE entry_id=?', entryId)
    run('UPDATE journal_entries SET entry_date=?, narration=? WHERE id=?', reqDate(e.date, 'Date'), e.narration.slice(0, 300), entryId)
    insertLines(entryId, e.lines)
    audit('journal', entryId, 'edit', old, e)
  }

  // ---------- interest accrual (monthly by due date) ----------
  const accrueEmi = (emiId: number, date: string) => {
    const e = get(`SELECT e.*, a.customer_id, a.agreement_no FROM emi_schedule e JOIN finance_agreements a ON a.id=e.agreement_id WHERE e.id=?`, emiId)
    if (!e || e.accrued) return
    if (e.interest_part > 0) {
      post({ date, type: 'Accrual', narration: `Interest accrued - ${e.agreement_no} EMI ${e.emi_no}`, source: { type: 'accrual', id: emiId },
        lines: [{ ledger_id: sys('receivables'), debit: e.interest_part, customer_id: e.customer_id, agreement_id: e.agreement_id }, { ledger_id: sys('interest'), credit: e.interest_part, customer_id: e.customer_id, agreement_id: e.agreement_id }] })
    }
    run('UPDATE emi_schedule SET accrued=1 WHERE id=?', emiId)
  }
  /** Post interest for every EMI whose due date has arrived. Idempotent. */
  const accrueDue = (asOf = today()) => {
    const rows = all<{ id: number; due_date: string }>(`SELECT e.id, e.due_date FROM emi_schedule e JOIN finance_agreements a ON a.id=e.agreement_id WHERE e.accrued=0 AND e.due_date<=? AND a.status<>'Cancelled'`, asOf)
    if (!rows.length) return 0
    db.transaction(() => { for (const r of rows) accrueEmi(r.id, r.due_date) })()
    return rows.length
  }

  // ---------- balances & reports ----------
  const startDate = () => get<{ value: string }>(`SELECT value FROM business_settings WHERE key='opening_balance_date'`)?.value ?? '1970-01-01'

  /** Closing balances (signed Dr-Cr) per ledger as of a date, optionally also movement within a period. */
  const ledgerBalances = (asOf: string, from?: string): Row[] => {
    const rows = all(
      `SELECT l.id, l.ledger_code, l.name, l.system, l.opening_balance, l.opening_side, l.status, g.name group_name, g.nature, l.group_id,
        COALESCE(SUM(CASE WHEN e.entry_date<=? ${from ? 'AND e.entry_date>=?' : ''} THEN jl.debit END),0) dr,
        COALESCE(SUM(CASE WHEN e.entry_date<=? ${from ? 'AND e.entry_date>=?' : ''} THEN jl.credit END),0) cr
       FROM ledgers l JOIN ledger_groups g ON g.id=l.group_id
       LEFT JOIN journal_lines jl ON jl.ledger_id=l.id LEFT JOIN journal_entries e ON e.id=jl.entry_id
       GROUP BY l.id ORDER BY g.nature, g.name, l.name`,
      ...(from ? [asOf, from, asOf, from] : [asOf, asOf]),
    )
    return rows.map((r) => {
      const opening = r.opening_side === 'Dr' ? r.opening_balance : -r.opening_balance
      return { ...r, opening_signed: opening, net: (from ? 0 : opening) + r.dr - r.cr }
    })
  }

  const trialBalance = (asOf: string) => {
    accrueDue()
    const rows = ledgerBalances(asOf).filter((r) => r.net !== 0 || r.dr || r.cr || r.opening_balance)
    const lines = rows.map((r) => ({ id: r.id, name: r.name, group: r.group_name, nature: r.nature, opening: r.opening_signed, debit_total: r.dr, credit_total: r.cr, closing_dr: r.net > 0 ? r.net : 0, closing_cr: r.net < 0 ? -r.net : 0 }))
    const dr = lines.reduce((s, l) => s + l.closing_dr, 0)
    const cr = lines.reduce((s, l) => s + l.closing_cr, 0)
    const diff = dr - cr // difference in opening balances (journals are always balanced)
    return { as_of: asOf, lines, total_dr: dr + (diff < 0 ? -diff : 0), total_cr: cr + (diff > 0 ? diff : 0), opening_difference: diff }
  }

  const profitLoss = (from: string, to: string) => {
    accrueDue()
    reqDate(from, 'Start date'); reqDate(to, 'End date')
    if (from > to) fail('Start date must not be after end date')
    const rows = ledgerBalances(to, from)
    const income = rows.filter((r) => r.nature === 'Income' && (r.dr || r.cr)).map((r) => ({ name: r.name, group: r.group_name, amount: r.cr - r.dr }))
    const expense = rows.filter((r) => r.nature === 'Expense' && (r.dr || r.cr)).map((r) => ({ name: r.name, group: r.group_name, amount: r.dr - r.cr }))
    const ti = income.reduce((s, r) => s + r.amount, 0), te = expense.reduce((s, r) => s + r.amount, 0)
    return { from, to, income, expense, total_income: ti, total_expense: te, net: ti - te }
  }

  const balanceSheet = (asOf: string) => {
    accrueDue()
    const rows = ledgerBalances(asOf)
    const pick = (nat: string, sign: 1 | -1) => rows.filter((r) => r.nature === nat && r.net !== 0).map((r) => ({ name: r.name, group: r.group_name, amount: sign * r.net }))
    const assets = pick('Asset', 1), liabilities = pick('Liability', -1), equity = pick('Equity', -1)
    const profit = -rows.filter((r) => r.nature === 'Income' || r.nature === 'Expense').reduce((s, r) => s + r.net, 0) // income-expense, cumulative
    const ta = assets.reduce((s, r) => s + r.amount, 0)
    const tl = liabilities.reduce((s, r) => s + r.amount, 0) + equity.reduce((s, r) => s + r.amount, 0) + profit
    return { as_of: asOf, assets, liabilities, equity, profit, total_assets: ta, total_liabilities: tl + (ta - tl), opening_difference: ta - tl }
  }

  /** Statement of one ledger over a period with running balance (signed Dr-Cr). */
  const statement = (ledgerId: number, from: string, to: string, opts: { customerId?: number } = {}) => {
    reqDate(from, 'Start date'); reqDate(to, 'End date')
    const lg = get('SELECT l.*, g.nature, g.name group_name FROM ledgers l JOIN ledger_groups g ON g.id=l.group_id WHERE l.id=?', ledgerId) ?? fail('Ledger not found')
    const cf = opts.customerId ? ' AND jl.customer_id=?' : ''
    const cp = opts.customerId ? [opts.customerId] : []
    const before = get<{ dr: number; cr: number }>(`SELECT COALESCE(SUM(jl.debit),0) dr, COALESCE(SUM(jl.credit),0) cr FROM journal_lines jl JOIN journal_entries e ON e.id=jl.entry_id WHERE jl.ledger_id=? AND e.entry_date<?${cf}`, ledgerId, from, ...cp)!
    const open = (opts.customerId ? 0 : lg.opening_side === 'Dr' ? lg.opening_balance : -lg.opening_balance) + before.dr - before.cr
    const rows = all(
      `SELECT jl.id line_id, e.id entry_id, e.entry_no, e.entry_date, e.voucher_type, e.narration, e.status, e.source_type, jl.debit, jl.credit, jl.customer_id, c.name customer_name, jl.agreement_id,
        (SELECT group_concat(DISTINCT l2.name) FROM journal_lines j2 JOIN ledgers l2 ON l2.id=j2.ledger_id WHERE j2.entry_id=e.id AND j2.ledger_id<>jl.ledger_id) counter
       FROM journal_lines jl JOIN journal_entries e ON e.id=jl.entry_id LEFT JOIN customers c ON c.id=jl.customer_id
       WHERE jl.ledger_id=? AND e.entry_date BETWEEN ? AND ?${cf} ORDER BY e.entry_date, e.id, jl.id`,
      ledgerId, from, to, ...cp,
    )
    let bal = open
    const entries: Row[] = rows.map((r) => ({ ...r, balance: (bal += r.debit - r.credit) }))
    const dr = rows.reduce((s, r) => s + r.debit, 0), cr = rows.reduce((s, r) => s + r.credit, 0)
    return { ledger: { id: lg.id, name: lg.name, group: lg.group_name, nature: lg.nature }, from, to, opening: open, total_debit: dr, total_credit: cr, closing: open + dr - cr, entries }
  }

  /** Consistency scan: every entry balanced, every payment posted once. */
  const integrity = () => {
    const unbalanced = all(`SELECT e.entry_no, SUM(jl.debit) dr, SUM(jl.credit) cr FROM journal_entries e JOIN journal_lines jl ON jl.entry_id=e.id GROUP BY e.id HAVING dr<>cr`)
    const emptyEntries = all(`SELECT e.entry_no FROM journal_entries e WHERE NOT EXISTS (SELECT 1 FROM journal_lines jl WHERE jl.entry_id=e.id)`)
    const unposted = all(`SELECT p.receipt_no FROM payments p WHERE p.status='valid' AND NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.source_type='payment' AND e.source_id=p.id AND e.status='valid')`)
    const stillPosted = all(`SELECT p.receipt_no FROM payments p WHERE p.status='void' AND EXISTS (SELECT 1 FROM journal_entries e WHERE e.source_type='payment' AND e.source_id=p.id AND e.status='valid')`)
    // receivable ledger per agreement must equal (total payable + late fees - paid - unaccrued interest)
    const mism = all(
      `SELECT a.agreement_no,
        COALESCE((SELECT SUM(jl.debit-jl.credit) FROM journal_lines jl WHERE jl.agreement_id=a.id AND jl.ledger_id=?),0) ledger,
        a.total_payable
          + COALESCE((SELECT SUM(c.amount) FROM late_charges c WHERE c.agreement_id=a.id AND c.status='valid'),0)
          - COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments p ON p.id=pa.payment_id JOIN emi_schedule e ON e.id=pa.emi_id WHERE e.agreement_id=a.id AND p.status='valid'),0)
          - COALESCE((SELECT SUM(e.opening_paid) FROM emi_schedule e WHERE e.agreement_id=a.id),0)
          - COALESCE((SELECT SUM(e.interest_part) FROM emi_schedule e WHERE e.agreement_id=a.id AND e.accrued=0),0)
          expected
       FROM finance_agreements a WHERE a.status<>'Cancelled'`,
      sys('receivables'),
    ).filter((r) => r.ledger !== r.expected)
    // v11: every valid Other Transaction / Settlement has exactly one valid journal entry
    const finPosting = get<{ n: number }>(`SELECT name n FROM sqlite_master WHERE type='table' AND name='financier_txns'`)
      ? all(`SELECT t.ref_no, (SELECT COUNT(*) FROM journal_entries e WHERE e.source_type='fin_txn' AND e.source_id=t.id AND e.status='valid') n
             FROM financier_txns t WHERE t.status='valid'`).filter((r) => r.n !== 1) : []
    return { ok: !unbalanced.length && !emptyEntries.length && !unposted.length && !stillPosted.length && !mism.length && !finPosting.length, unbalanced, empty_entries: emptyEntries, unposted_payments: unposted, voided_but_posted: stillPosted, receivable_mismatch: mism, financier_posting: finPosting }
  }

  return { sys, post, reverse, reverseBySource, rewrite, accrueEmi, accrueDue, audit, trialBalance, profitLoss, balanceSheet, statement, integrity, ledgerBalances, startDate }
}
export type Accounting = ReturnType<typeof createAccounting>
