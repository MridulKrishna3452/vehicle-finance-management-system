// Core business logic. Pure better-sqlite3 + validation; no Electron imports so it can be unit-tested in Node.
// ALL money is stored as integer paise. Every financial event posts a balanced journal entry (double entry).
import type Database from 'better-sqlite3'
import { createHash, scryptSync } from 'node:crypto'
import { createAccounting } from './accounting'
import { LATEST_VERSION, V3_COLUMNS, V4_COLUMNS, V6_COLUMNS, V9_VEHICLE_COLUMNS, migrate } from './migrations'
import { finalProblem, normalizeName, validateAadhaar, validateDateRange, validateRcOwner, validateRcWith, validateVehicleId, VEHICLE_FORM_CATEGORIES, type Rule } from '../shared/validate'
import { UserError, fail, isDate, pad, reqDate, today } from './util'

export { UserError, today }
export { LATEST_VERSION }
type DB = Database.Database
type Row = Record<string, any>

// 'Bank' is what EMI Receipt sends now (payment mode = Cash or one of the bank accounts set up in Accounts); the other
// values stay valid so older receipts and callers keep working
// v12: the screens offer Cash, Bank Account and GPay (NEW_PAYMENT_MODES); every older value stays valid for stored records
export const PAYMENT_MODES = ['Cash', 'Bank', 'UPI', 'Bank Transfer', 'Cheque', 'Card', 'Other', 'Bank Account', 'GPay'] as const
export const NEW_PAYMENT_MODES = ['Cash', 'Bank Account', 'GPay'] as const
export const VEHICLE_CATEGORIES = ['Two Wheeler', 'Car', 'Commercial', 'Other'] as const
export const REQUIRED_TABLES = ['customers', 'vehicles', 'finance_agreements', 'emi_schedule', 'payments', 'cash_transactions', 'business_settings']

export function initSchema(db: DB) {
  db.pragma('foreign_keys = ON')
  migrate(db)
  const ins = db.prepare('INSERT OR IGNORE INTO business_settings(key,value) VALUES(?,?)')
  const defaults: Record<string, string> = {
    business_name: 'My Finance Company', business_address: '', business_phone: '',
    receipt_footer: 'Thank you for your payment. This is a computer generated receipt.', logo: '', opening_balance_date: today(),
  }
  for (const [k, v] of Object.entries(defaults)) ins.run(k, v)
}

// ---------- validation helpers ----------
const str = (v: any, label: string, { required = true, max = 200 } = {}) => {
  const s = typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim()
  if (required && !s) fail(`${label} is required`)
  if (s.length > max) fail(`${label} is too long`)
  return s
}
const paise = (v: any, label: string, { min = 1, max = 100_000_000_000 } = {}) => {
  if (!Number.isInteger(v)) fail(`${label} must be a valid amount`)
  if (v < min) fail(label + (min >= 1 ? ' must be greater than zero' : ' cannot be negative'))
  if (v > max) fail(`${label} is too large`)
  return v as number
}
const intIn = (v: any, label: string, min: number, max: number) => {
  if (!Number.isInteger(v) || v < min || v > max) fail(`${label} must be between ${min} and ${max}`)
  return v as number
}
const optInt = (v: any, label: string, min: number, max: number) => (v === '' || v == null ? null : intIn(typeof v === 'string' ? Number(v) : v, label, min, max))
const like = (s: string) => `%${s.replace(/[%_\\]/g, (c) => '\\' + c)}%`
const upperId = (v: any, label: string, max = 30) => str(v, label, { required: false, max }).toUpperCase().replace(/\s+/g, ' ')

function addMonthsDue(start: string, i: number, dueDay: number): string {
  const [y, m] = start.split('-').map(Number)
  const idx = m - 1 + i
  const yy = y + Math.floor(idx / 12)
  const mm = ((idx % 12) + 12) % 12
  const dim = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate()
  return `${yy}-${pad(mm + 1, 2)}-${pad(Math.min(dueDay, dim), 2)}`
}

// EMI rows with paid amount, late fees and accrual flag
const EMI_SELECT = `
SELECT e.id, e.agreement_id, e.emi_no, e.due_date, e.amount_due, e.interest_part, e.accrued, e.opening_paid,
  COALESCE((SELECT SUM(c.amount) FROM late_charges c WHERE c.emi_id=e.id AND c.status='valid'),0) AS late_fee,
  e.opening_paid + COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments p ON p.id=pa.payment_id WHERE pa.emi_id=e.id AND p.status='valid'),0) AS paid,
  (SELECT MAX(p.payment_date) FROM payment_allocations pa JOIN payments p ON p.id=pa.payment_id WHERE pa.emi_id=e.id AND p.status='valid') AS last_paid_on
FROM emi_schedule e`

function emiStatus(r: Row, t: string): Row {
  const total = r.amount_due + r.late_fee
  const remaining = total - r.paid
  let status = 'Pending'
  if (remaining <= 0) status = 'Paid'
  else if (r.paid > 0) status = 'Partially Paid'
  else if (r.due_date < t) status = 'Overdue'
  return { ...r, total_due: total, remaining: Math.max(remaining, 0), status, overdue: remaining > 0 && r.due_date < t }
}

// ---------- CSV ----------
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], cell = '', q = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (q) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++ } else q = false } else cell += c
    } else if (c === '"') q = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = [] }
    else cell += c
  }
  row.push(cell); if (row.some((x) => x.trim() !== '')) rows.push(row)
  return rows
}
const rupeesToPaise = (s: string, label: string, allowEmpty = false): number => {
  const t = (s ?? '').trim().replace(/[,₹\s]/g, '')
  if (t === '' && allowEmpty) return 0
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) throw new UserError(`${label} "${s}" is not a valid amount`)
  const [r, f = ''] = t.split('.')
  return Number(r) * 100 + Number((f + '00').slice(0, 2))
}
const parseDateFlexible = (s: string, label: string): string => {
  const t = (s ?? '').trim()
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t)
  let iso = ''
  if (m) iso = `${m[1]}-${pad(+m[2], 2)}-${pad(+m[3], 2)}`
  else if ((m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(t))) iso = `${m[3]}-${pad(+m[2], 2)}-${pad(+m[1], 2)}`
  if (!isDate(iso)) throw new UserError(`${label} "${s}" is not a valid date (use DD-MM-YYYY or YYYY-MM-DD)`)
  return iso
}

export const IMPORT_COLUMNS = ['customer_name', 'mobile', 'address', 'city', 'vehicle_reg_no', 'make_model', 'vehicle_category', 'chassis_no', 'engine_no', 'registration_date', 'agreement_no', 'agreement_date', 'agent_name', 'finance_company',
  'finance_amount', 'down_payment', 'interest_amount', 'additional_charges', 'total_payable', 'emi_amount', 'emi_count', 'first_due_date', 'due_day', 'amount_paid_so_far', 'guarantor1_name', 'guarantor1_mobile', 'guarantor2_name', 'guarantor2_mobile']

class Rollback extends Error {}

export function createCore(db: DB) {
  db.pragma('foreign_keys = ON')
  const acc = createAccounting(db)
  const tx = <T>(fn: () => T): T => db.transaction(fn)()
  const get = <T = Row>(sql: string, ...p: any[]) => db.prepare(sql).get(...p) as T | undefined
  const all = <T = Row>(sql: string, ...p: any[]) => db.prepare(sql).all(...p) as T[]
  const run = (sql: string, ...p: any[]) => db.prepare(sql).run(...p)
  const settingsAll = (): Record<string, string> => {
    const s: Record<string, string> = Object.fromEntries(all<{ key: string; value: string }>('SELECT key,value FROM business_settings').map((r) => [r.key, r.value]))
    // numbers printed on receipts / statements: the contact persons' numbers; the older single contact number is
    // used only until contact persons are added
    const phones = all<{ phone: string }>('SELECT phone FROM company_contacts ORDER BY sort, id').map((r) => r.phone)
    s.phones = phones.length ? phones.join(', ') : s.business_phone ?? ''
    return s
  }
  const sys = acc.sys
  acc.accrueDue()

  const isCashOrBank = (ledgerId: number) => {
    const r = get(`SELECT g.name gname, l.status FROM ledgers l JOIN ledger_groups g ON g.id=l.group_id WHERE l.id=?`, ledgerId)
    return !!r && (r.gname === 'Cash-in-Hand' || r.gname === 'Bank Accounts')
  }

  // ---------- agreement helpers ----------
  const agreementTotals = (agreementId: number) => {
    const a = get('SELECT total_payable FROM finance_agreements WHERE id=?', agreementId)!
    const paid = get<{ s: number }>(
      `SELECT COALESCE(SUM(pa.amount),0) + (SELECT COALESCE(SUM(opening_paid),0) FROM emi_schedule WHERE agreement_id=?) s
       FROM payment_allocations pa JOIN payments p ON p.id=pa.payment_id JOIN emi_schedule e ON e.id=pa.emi_id WHERE e.agreement_id=? AND p.status='valid'`, agreementId, agreementId)!.s
    const fees = get<{ s: number }>(`SELECT COALESCE(SUM(amount),0) s FROM late_charges WHERE agreement_id=? AND status='valid'`, agreementId)!.s
    return { total_payable: a.total_payable as number, late_fees: fees, paid, outstanding: (a.total_payable as number) + fees - paid }
  }
  const agreementEmis = (agreementId: number) => {
    const t = today()
    return all(`${EMI_SELECT} WHERE e.agreement_id=? ORDER BY e.emi_no`, agreementId).map((r) => emiStatus(r, t))
  }
  const agreementSummary = (agreementId: number) => {
    const emis = agreementEmis(agreementId)
    const t = agreementTotals(agreementId)
    return {
      ...t,
      emis_paid: emis.filter((e) => e.status === 'Paid').length,
      emis_pending: emis.filter((e) => e.status !== 'Paid').length,
      emis_overdue: emis.filter((e) => e.overdue).length,
      next_due: emis.find((e) => e.status !== 'Paid')?.due_date ?? null,
    }
  }
  const syncAgreementStatus = (agreementId: number) => {
    const { outstanding } = agreementTotals(agreementId)
    const a = get('SELECT status FROM finance_agreements WHERE id=?', agreementId)!
    if (outstanding <= 0 && a.status !== 'Closed') run(`UPDATE finance_agreements SET status='Closed' WHERE id=?`, agreementId)
    else if (outstanding > 0 && a.status === 'Closed') run(`UPDATE finance_agreements SET status='Active' WHERE id=?`, agreementId)
  }

  const vehicleRows = (where: string, params: any[]) =>
    all(
      `SELECT v.id vehicle_id, v.vehicle_code, v.customer_id, v.reg_no, v.make_model, v.make, v.model, v.vehicle_type, v.status vehicle_status, v.catalogue_id, v.chassis_no, v.engine_no, v.registration_date, v.rc_number, v.rc_owner, v.rc_details, v.colour,
        c.name customer_name, c.customer_code, c.mobile customer_mobile,
        a.id agreement_id, a.agreement_no, a.agreement_date, a.agent_id, ag.name agent_name, a.finance_company, a.finance_amount, a.down_payment, a.interest_rate, a.interest_amount, a.additional_charges,
        a.total_payable, a.emi_amount, a.emi_count, a.start_date, a.due_day, a.status finance_status, a.legacy, a.cutover_date, a.notes agreement_notes,
        a.file_no, a.guarantor_customer_id, gc.name guarantor_customer_name, gc.aadhaar_last4 guarantor_aadhaar_last4, gc.mobile guarantor_customer_mobile,
        c.aadhaar_last4 customer_aadhaar_last4, ${V9_VEHICLE_COLUMNS.map((k) => 'v.' + k).join(', ')}
       FROM vehicles v JOIN customers c ON c.id=v.customer_id LEFT JOIN finance_agreements a ON a.vehicle_id=v.id LEFT JOIN agents ag ON ag.id=a.agent_id LEFT JOIN customers gc ON gc.id=a.guarantor_customer_id ${where} ORDER BY v.id DESC, a.id DESC`,
      ...params,
    ).map((r) => (r.agreement_id ? { ...r, ...agreementSummary(r.agreement_id) } : r))

  const customerOutstanding = (customerId: number) =>
    vehicleRows(`WHERE v.customer_id=?`, [customerId]).reduce((s, v) => s + (v.outstanding ?? 0), 0)

  // ---------- handlers ----------
  const h: Record<string, (p: any) => any> = {}

  // ===== Settings =====
  const cashLedger = () => get('SELECT * FROM ledgers WHERE id=?', sys('cash'))!
  const companyContacts = () => all<{ id: number; name: string; designation: string; phone: string }>('SELECT id, name, designation, phone FROM company_contacts ORDER BY sort, id')
  const companyInfo = () => all<{ id: number; label: string; value: string }>('SELECT id, label, value FROM company_info ORDER BY sort, id')
  h['settings:get'] = () => {
    const s = settingsAll()
    const c = cashLedger()
    return { ...s, contacts: companyContacts(), info: companyInfo(), opening_balance: c.opening_side === 'Dr' ? c.opening_balance : -c.opening_balance }
  }
  // ----- agreement file numbers ("MK 0001") -----
  // The serial starts at 0001 and is always (highest used) + 1. It is worked out and stored inside the same transaction
  // that creates the agreement (all saves run one at a time on the main process), so opening or cancelling the form
  // never uses a number, a failed save leaves no gap, and the unique index on finance_agreements.file_no makes a
  // duplicate impossible. The agreement number of a new agreement is the same label ("MK 0001"); a label that an older
  // agreement already uses as its agreement number (e.g. typed in by hand or imported) is skipped.
  const FILE_PREFIX = 'MK'
  const fileLabel = (n: number) => `${FILE_PREFIX} ${String(n).padStart(4, '0')}`
  const fileNoState = () => {
    const last = get<{ m: number | null }>('SELECT MAX(file_no) m FROM finance_agreements')!.m
    let next = (last ?? 0) + 1
    while (get('SELECT 1 x FROM finance_agreements WHERE agreement_no=?', fileLabel(next))) next++
    return { file_prefix: FILE_PREFIX, file_no_last: last, file_no_next: next, file_label: fileLabel(next) }
  }
  const takeFileNo = (): number => fileNoState().file_no_next
  h['agreements:nextFileNo'] = () => fileNoState()
  const MAX_CONTACTS = 3
  /** Company Settings → Contact Persons (max 3) and Business Information (user-defined label / value).
   *  Each list is saved as a whole, so add / edit / remove are all one save. */
  const saveCompanyLists = (p: any) => {
    if ('contacts' in p) {
      const list: any[] = Array.isArray(p.contacts) ? p.contacts : fail('Contact persons are not valid')
      if (list.length > MAX_CONTACTS) fail(`At most ${MAX_CONTACTS} contact persons can be added.`)
      const rows = list.map((c, i) => {
        const n = `Contact person ${i + 1}`
        const designation = str(c?.designation, `${n} designation`, { max: 60 })
        return { name: checked('name', c?.name, `${n} name`, true, 80), designation, phone: checked('mobile', c?.phone, `${n} contact number`, true) }
      })
      run('DELETE FROM company_contacts')
      const ins = db.prepare('INSERT INTO company_contacts(sort,name,designation,phone) VALUES(?,?,?,?)')
      rows.forEach((r, i) => ins.run(i, r.name, r.designation, r.phone))
    }
    if ('info' in p) {
      const list: any[] = Array.isArray(p.info) ? p.info : fail('Business information is not valid')
      const seen = new Set<string>()
      const rows = list.map((e, i) => {
        const label = str(e?.label, `Business information ${i + 1} label`, { max: 60 })
        const value = str(e?.value, `${label} value`, { max: 200 })
        if (seen.has(label.toLowerCase())) fail(`"${label}" is entered more than once in Business Information.`)
        seen.add(label.toLowerCase())
        return { label, value }
      })
      run('DELETE FROM company_info')
      const ins = db.prepare('INSERT INTO company_info(sort,label,value) VALUES(?,?,?)')
      rows.forEach((r, i) => ins.run(i, r.label, r.value))
    }
  }
  h['settings:save'] = (p) => {
    const upd = db.prepare('INSERT INTO business_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    tx(() => {
      if ('business_name' in p) upd.run('business_name', str(p.business_name, 'Business name', { max: 120 }))
      if ('business_address' in p) upd.run('business_address', str(p.business_address, 'Address', { required: false, max: 400 }))
      if ('business_phone' in p) {
        upd.run('business_phone', checked('mobile', p.business_phone, 'Contact number', false))
      }
      if ('receipt_footer' in p) upd.run('receipt_footer', str(p.receipt_footer, 'Receipt footer', { required: false, max: 400 }))
      if ('logo' in p) {
        const l = typeof p.logo === 'string' ? p.logo : ''
        if (l && !/^data:image\/(png|jpeg|jpg);base64,/.test(l)) fail('Logo must be a PNG or JPEG image')
        if (l.length > 1_500_000) fail('Logo image is too large (max ~1 MB)')
        upd.run('logo', l)
      }
      if ('opening_balance' in p) {
        if (!Number.isInteger(p.opening_balance)) fail('Opening balance must be a valid amount')
        const c = cashLedger()
        const cur = c.opening_side === 'Dr' ? c.opening_balance : -c.opening_balance
        if (p.opening_balance !== cur) {
          const hasTxns = get('SELECT 1 x FROM journal_lines WHERE ledger_id=? LIMIT 1', c.id)
          if (hasTxns && !p.confirmOpening) fail('CONFIRM:Changing the opening balance changes every balance in the cash book. Continue?')
          run('UPDATE ledgers SET opening_balance=?, opening_side=? WHERE id=?', Math.abs(p.opening_balance), p.opening_balance >= 0 ? 'Dr' : 'Cr', c.id)
          acc.audit('ledger', c.id, 'opening_balance', { amount: cur }, { amount: p.opening_balance }, 'via Settings')
        }
        if ('opening_balance_date' in p) upd.run('opening_balance_date', reqDate(p.opening_balance_date, 'Opening balance date'))
      }
      saveCompanyLists(p)
    })
    return h['settings:get']({})
  }

  // ===== Customers =====
  // Aadhaar: only the last 4 digits (for masked display) and a salted one-way fingerprint (for duplicate checks
  // and exact search) are stored. The full number is never stored, logged or echoed in messages.
  let aadhaarSalt: string | null = null
  const aadhaarHash = (a: string) => {
    aadhaarSalt ??= (get<{ value: string }>(`SELECT value FROM app_secrets WHERE key='aadhaar_salt'`) ?? fail('Aadhaar protection key is missing')).value
    return scryptSync(a, aadhaarSalt, 32, { N: 16384, r: 8, p: 1 }).toString('hex')
  }
  /** customer rows sent to the screen never carry the Aadhaar fingerprint */
  const hideHash = <T extends Row | undefined>(c: T): T => {
    if (c && 'aadhaar_hash' in c) { (c as Row).aadhaar_verified = c.aadhaar_hash ? 1 : 0; delete (c as Row).aadhaar_hash }
    return c
  }
  h['customers:list'] = (p) => {
    const q = str(p?.search, 'search', { required: false })
    const params: any[] = []
    let where = p?.includeArchived ? 'WHERE 1=1' : `WHERE c.status='active'`
    if (q) {
      const digits = q.replace(/[\s-]/g, '')
      if (/^\d{12}$/.test(digits)) {
        // complete Aadhaar: exact fingerprint match; older customers saved before v6 have only the last 4 digits,
        // so they are listed as possible matches when those digits agree
        where += ` AND (c.aadhaar_hash=? OR (c.aadhaar_hash='' AND c.aadhaar_last4=?))`
        params.push(aadhaarHash(digits), digits.slice(-4))
      } else {
        where += ` AND (c.name LIKE ? ESCAPE '\\' OR c.mobile LIKE ? ESCAPE '\\' OR c.customer_code LIKE ? ESCAPE '\\'${/^\d{4}$/.test(digits) ? ' OR c.aadhaar_last4=?' : ''})`
        params.push(like(q), like(q), like(q)); if (/^\d{4}$/.test(digits)) params.push(digits)
      }
    }
    return all(
      `SELECT c.id, c.customer_code, c.name, c.father_name, c.mobile, c.address, c.city, c.aadhaar_last4, (c.aadhaar_hash<>'') aadhaar_verified, c.registered_on, c.status,
        (SELECT COUNT(*) FROM vehicles v WHERE v.customer_id=c.id AND v.status='active') vehicle_count
       FROM customers c ${where} ORDER BY c.id DESC`,
      ...params,
    ).map((c) => ({ ...c, outstanding: customerOutstanding(c.id) }))
  }
  h['customers:get'] = (p) => {
    const c = hideHash(get('SELECT * FROM customers WHERE id=?', p.id) ?? fail('Customer not found'))
    const vehicles = vehicleRows('WHERE v.customer_id=?', [p.id])
    const payments = all(`SELECT p.*, v.reg_no FROM payments p JOIN vehicles v ON v.id=p.vehicle_id WHERE p.customer_id=? ORDER BY p.payment_date DESC, p.id DESC`, p.id)
    return {
      customer: c, vehicles, payments,
      totals: {
        finance: vehicles.reduce((s, v) => s + (v.finance_amount ?? 0), 0),
        payable: vehicles.reduce((s, v) => s + (v.total_payable ?? 0), 0),
        paid: vehicles.reduce((s, v) => s + (v.paid ?? 0), 0),
        outstanding: vehicles.reduce((s, v) => s + (v.outstanding ?? 0), 0),
      },
    }
  }
  /** every mobile / contact number in the application: digits only, exactly 10 (central validator) */
  const cleanMobile = (v: any, label: string, required: boolean) => checked('mobile', v, label, required)
  /** Customer Master rules (shared with the form): checks a value and fails with a field-specific message. */
  const checked = (rule: Rule, v: any, label: string, required = false, max = 100) => {
    // digit rules report their own exact-length message, so the generic length limit only guards text fields
    let s = str(v, label, { required, max: rule === 'name' || rule === 'email' ? max : 200 })
    if (rule === 'name') s = normalizeName(s)
    const p = finalProblem(rule, s, label, required)
    if (p) fail(p)
    return s
  }
  /** Customer Master fields: Aadhaar, name, father / spouse name, one address, mobile, alternate mobile, email, notes.
   *  Older columns (registration date, type, gender, DOB, structured address, emergency contact, IDs …) are kept in the
   *  database but are no longer edited here, so a save never overwrites them. */
  const cleanCustomer = (p: any) => {
    const a = typeof p.aadhaar === 'string' ? p.aadhaar.trim() : p.aadhaar == null ? '' : String(p.aadhaar)
    if (a) { const ap = validateAadhaar(a, { label: 'Aadhaar number' }); if (ap) fail(ap) } // message never contains the number
    return {
      aadhaar: a,
      name: checked('name', p.name, 'Customer name', true),
      father_name: checked('name', p.father_name, 'Father / Spouse name'),
      address: str(p.address, 'Address', { required: false, max: 600 }),
      mobile: checked('mobile', p.mobile, 'Primary mobile', true, 10),
      alt_mobile: checked('mobile', p.alt_mobile, 'Alternate mobile', false, 10),
      email: checked('email', p.email, 'Email ID', false, 100),
      notes: str(p.notes, 'Notes', { required: false, max: 1000 }),
      ...cleanWhatsapp(p),
    }
  }
  /** WhatsApp number: optional, 10 digits. With "Same as primary number" it always equals the primary mobile.
   *  Left out of the request (older callers such as the import) = keep what is on file. */
  const cleanWhatsapp = (p: any): { whatsapp?: string; whatsapp_same?: number } => {
    if (p.whatsapp === undefined && p.whatsapp_same === undefined) return {}
    const same = p.whatsapp_same === true || p.whatsapp_same === 1 || p.whatsapp_same === '1'
    if (same) return { whatsapp: checked('mobile', p.mobile, 'Primary mobile', true, 10), whatsapp_same: 1 }
    return { whatsapp: checked('mobile', p.whatsapp, 'WhatsApp number', false, 10), whatsapp_same: 0 }
  }
  /** fingerprint for a new Aadhaar, after checking that no other customer (active or archived) already has it */
  const uniqueAadhaar = (a: string, selfId: number | null) => {
    const hash = aadhaarHash(a)
    const other = get<{ name: string; status: string }>('SELECT name, status FROM customers WHERE aadhaar_hash=? AND id<>?', hash, selfId ?? 0)
    if (other) fail(`This Aadhaar number is already registered to customer ${other.name}${other.status === 'archived' ? ' (archived)' : ''}. Duplicate Aadhaar numbers are not allowed.`)
    return hash
  }
  h['customers:save'] = (p) => {
    const c = cleanCustomer(p)
    return tx(() => {
      if (p.id) {
        const cur = get('SELECT id FROM customers WHERE id=?', p.id) ?? fail('Customer not found')
        const hash = c.aadhaar ? uniqueAadhaar(c.aadhaar, cur.id) : null // blank = keep the Aadhaar on file
        run(
          `UPDATE customers SET name=?, father_name=?, address=?, mobile=?, alt_mobile=?, email=?, notes=?,
            aadhaar_last4=COALESCE(?,aadhaar_last4), aadhaar_hash=COALESCE(?,aadhaar_hash),
            whatsapp=COALESCE(?, CASE WHEN whatsapp_same=1 THEN ? ELSE whatsapp END), whatsapp_same=COALESCE(?,whatsapp_same) WHERE id=?`,
          c.name, c.father_name, c.address, c.mobile, c.alt_mobile, c.email, c.notes, hash ? c.aadhaar.slice(-4) : null, hash,
          c.whatsapp ?? null, c.mobile, c.whatsapp_same ?? null, cur.id,
        )
        return { id: cur.id }
      }
      // new customers need an Aadhaar number; only the opening-balance import may create one without it
      if (!c.aadhaar && !p.fromImport) fail('Aadhaar number is required.')
      const hash = c.aadhaar ? uniqueAadhaar(c.aadhaar, null) : ''
      const dup = get(`SELECT id FROM customers WHERE mobile=? AND name=? COLLATE NOCASE AND status='active'`, c.mobile, c.name)
      if (dup && !p.confirmDuplicate) fail(`CONFIRM:A customer with the same name and mobile already exists. Add anyway?`)
      const r = run(
        `INSERT INTO customers(name,mobile,address,aadhaar_last4,aadhaar_hash,notes,registered_on,alt_mobile,email,father_name,city,whatsapp,whatsapp_same) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        c.name, c.mobile, c.address, c.aadhaar ? c.aadhaar.slice(-4) : null, hash, c.notes, today(), c.alt_mobile, c.email, c.father_name, str(p.city, 'City', { required: false, max: 80 }),
        c.whatsapp ?? '', c.whatsapp_same ?? 0,
      )
      const id = Number(r.lastInsertRowid)
      run('UPDATE customers SET customer_code=? WHERE id=?', 'CUS-' + pad(id, 4), id)
      return { id }
    })
  }
  h['customers:archive'] = (p) => {
    get('SELECT id FROM customers WHERE id=?', p.id) ?? fail('Customer not found')
    if (customerOutstanding(p.id) > 0) fail('This customer still has an outstanding finance balance and cannot be removed. Clear or close the finance first.')
    return tx(() => {
      const hasHistory = get('SELECT 1 x FROM vehicles WHERE customer_id=? UNION SELECT 1 FROM payments WHERE customer_id=? UNION SELECT 1 FROM cash_transactions WHERE customer_id=? UNION SELECT 1 FROM journal_lines WHERE customer_id=? UNION SELECT 1 FROM finance_agreements WHERE guarantor_customer_id=?', p.id, p.id, p.id, p.id, p.id)
      if (!hasHistory) { run('DELETE FROM customers WHERE id=?', p.id); return { deleted: true } }
      run(`UPDATE customers SET status='archived' WHERE id=?`, p.id)
      run(`UPDATE vehicles SET status='archived' WHERE customer_id=?`, p.id)
      acc.audit('customer', p.id, 'archive', null, null)
      return { archived: true }
    })
  }
  h['customers:restore'] = (p) => { run(`UPDATE customers SET status='active' WHERE id=?`, p.id); return { ok: true } }

  // ===== Financiers (stored in the "agents" table; IDs and agreement links unchanged) =====
  // The Financier Master edits company, name, mobile, alternate mobile and one free-text address.
  // Older columns (type, email, city, district, PIN, notes) are kept in the database untouched.
  const cleanAgent = (p: any) => ({
    company: str(p.company, 'Financier company', { required: false, max: 120 }),
    name: checked('name', p.name, 'Financier name', true), mobile: cleanMobile(p.mobile, 'Mobile number', true),
    alt_contact: cleanMobile(p.alt_contact, 'Alternate mobile number', false), address: str(p.address, 'Address', { required: false, max: 600 }),
  })
  h['agents:list'] = (p) => {
    const q = str(p?.search, 'search', { required: false })
    const params: any[] = []
    let where = p?.includeInactive ? 'WHERE 1=1' : `WHERE a.status='active'`
    if (q) { where += ` AND (a.name LIKE ? ESCAPE '\\' OR a.mobile LIKE ? ESCAPE '\\' OR a.alt_contact LIKE ? ESCAPE '\\' OR a.agent_code LIKE ? ESCAPE '\\' OR a.address LIKE ? ESCAPE '\\' OR a.company LIKE ? ESCAPE '\\')`; params.push(like(q), like(q), like(q), like(q), like(q), like(q)) }
    return all(`SELECT a.*, (SELECT COUNT(*) FROM finance_agreements g WHERE g.agent_id=a.id) agreements FROM agents a ${where} ORDER BY a.name`, ...params)
  }
  h['agents:get'] = (p) => {
    const a = get('SELECT * FROM agents WHERE id=?', p.id) ?? fail('Financier not found')
    return { agent: a, agreements: vehicleRows('WHERE a.agent_id=?', [p.id]) }
  }
  h['agents:save'] = (p) => {
    const a = cleanAgent(p)
    return tx(() => {
      if (p.id) {
        get('SELECT id FROM agents WHERE id=?', p.id) ?? fail('Financier not found')
        run(`UPDATE agents SET company=COALESCE(?, company), name=?, mobile=?, alt_contact=?, address=? WHERE id=?`, 'company' in p ? a.company : null, a.name, a.mobile, a.alt_contact, a.address, p.id)
        return { id: p.id }
      }
      const dup = get(`SELECT agent_code FROM agents WHERE name=? COLLATE NOCASE AND mobile=? AND status='active'`, a.name, a.mobile)
      if (dup && !p.confirmDuplicate) fail(`CONFIRM:A financier with the same name and mobile already exists (${dup.agent_code}). Add anyway?`)
      const notes = str(p.notes, 'Notes', { required: false, max: 500 }) // set only by Import
      const r = run(`INSERT INTO agents(company,name,mobile,alt_contact,address,notes) VALUES(?,?,?,?,?,?)`, a.company, a.name, a.mobile, a.alt_contact, a.address, notes)
      const id = Number(r.lastInsertRowid)
      run('UPDATE agents SET agent_code=? WHERE id=?', 'AGT-' + pad(id, 4), id)
      return { id }
    })
  }
  h['agents:setStatus'] = (p) => {
    run('UPDATE agents SET status=? WHERE id=?', p.active ? 'active' : 'inactive', p.id)
    return { ok: true }
  }
  h['agents:report'] = (p) => {
    const rows = vehicleRows(p?.id ? 'WHERE a.agent_id=? AND a.id IS NOT NULL' : 'WHERE a.id IS NOT NULL', p?.id ? [p.id] : [])
    const groups = new Map<number | string, any>()
    for (const r of rows) {
      const key = r.agent_id ?? 'none'
      if (!groups.has(key)) groups.set(key, { agent_id: r.agent_id, agent_name: r.agent_name ?? '(No financier / direct)', agreements: 0, finance: 0, payable: 0, paid: 0, outstanding: 0, overdue_emis: 0, rows: [] })
      const g = groups.get(key)
      g.agreements++; g.finance += r.finance_amount; g.payable += r.total_payable; g.paid += r.paid; g.outstanding += r.outstanding; g.overdue_emis += r.emis_overdue; g.rows.push(r)
    }
    const list = [...groups.values()].sort((a, b) => a.agent_name.localeCompare(b.agent_name))
    return { generated_on: today(), agents: list, settings: settingsAll() }
  }

  // ===== Vehicle catalogue =====
  const cleanCat = (p: any) => {
    const category = str(p.category, 'Vehicle category', { max: 40 })
    if (!(VEHICLE_CATEGORIES as readonly string[]).includes(category)) fail('Invalid vehicle category')
    const year = optInt(p.mfg_year, 'Manufacturing year', 1950, new Date().getFullYear() + 1)
    return {
      manufacturer: str(p.manufacturer, 'Manufacturer', { max: 60 }), model: str(p.model, 'Model', { max: 80 }), variant: str(p.variant, 'Variant', { required: false, max: 80 }), category,
      vehicle_type: str(p.vehicle_type, 'Vehicle type', { required: false, max: 60 }), mfg_year: year, fuel_type: str(p.fuel_type, 'Fuel type', { required: false, max: 30 }),
      engine_cc: optInt(p.engine_cc, 'Engine capacity', 1, 20000), seating: optInt(p.seating_capacity, 'Seating capacity', 1, 100), body_type: str(p.body_type, 'Body type', { required: false, max: 60 }),
      specs: str(p.specs, 'Specifications', { required: false, max: 600 }),
    }
  }
  h['catalogue:list'] = (p) => {
    const q = str(p?.search, 'search', { required: false })
    const params: any[] = []
    let where = p?.includeInactive ? 'WHERE 1=1' : `WHERE c.status='active'`
    if (p?.category) { where += ' AND c.category=?'; params.push(p.category) }
    if (q) { where += ` AND (c.manufacturer LIKE ? ESCAPE '\\' OR c.model LIKE ? ESCAPE '\\' OR c.variant LIKE ? ESCAPE '\\')`; params.push(like(q), like(q), like(q)) }
    return all(`SELECT c.*, (SELECT COUNT(*) FROM vehicles v WHERE v.catalogue_id=c.id) vehicles FROM vehicle_catalogue c ${where} ORDER BY c.manufacturer, c.model, c.mfg_year`, ...params)
  }
  h['catalogue:save'] = (p) => {
    const c = cleanCat(p)
    const dupSql = `SELECT id FROM vehicle_catalogue WHERE manufacturer=? COLLATE NOCASE AND model=? COLLATE NOCASE AND variant=? COLLATE NOCASE AND COALESCE(mfg_year,0)=? AND fuel_type=? COLLATE NOCASE AND id<>?`
    if (get(dupSql, c.manufacturer, c.model, c.variant, c.mfg_year ?? 0, c.fuel_type, p.id ?? 0)) fail('This catalogue entry already exists')
    if (p.id) {
      get('SELECT id FROM vehicle_catalogue WHERE id=?', p.id) ?? fail('Catalogue entry not found')
      run(`UPDATE vehicle_catalogue SET manufacturer=?, model=?, variant=?, category=?, vehicle_type=?, mfg_year=?, fuel_type=?, engine_cc=?, seating_capacity=?, body_type=?, specs=? WHERE id=?`, c.manufacturer, c.model, c.variant, c.category, c.vehicle_type, c.mfg_year, c.fuel_type, c.engine_cc, c.seating, c.body_type, c.specs, p.id)
      return { id: p.id }
    }
    const r = run(`INSERT INTO vehicle_catalogue(manufacturer,model,variant,category,vehicle_type,mfg_year,fuel_type,engine_cc,seating_capacity,body_type,specs) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, c.manufacturer, c.model, c.variant, c.category, c.vehicle_type, c.mfg_year, c.fuel_type, c.engine_cc, c.seating, c.body_type, c.specs)
    return { id: Number(r.lastInsertRowid) }
  }
  h['catalogue:setStatus'] = (p) => { run('UPDATE vehicle_catalogue SET status=? WHERE id=?', p.active ? 'active' : 'inactive', p.id); return { ok: true } }

  // ===== Vehicles & agreements =====
  h['vehicles:list'] = (p) => {
    const q = str(p?.search, 'search', { required: false })
    const params: any[] = []
    let where = p?.includeArchived ? 'WHERE 1=1' : `WHERE v.status='active'`
    if (p?.customerId) { where += ' AND v.customer_id=?'; params.push(p.customerId) }
    if (p?.agentId) { where += ' AND a.agent_id=?'; params.push(p.agentId) }
    if (q) {
      // a file number may be typed as "MK 0001", "MK 1", "mk1" or "1"
      const fileNo = /^(mk\s*)?0*(\d{1,8})$/i.exec(q.trim())
      where += ` AND (v.reg_no LIKE ? ESCAPE '\\' OR v.make_model LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR c.mobile LIKE ? ESCAPE '\\' OR v.vehicle_code LIKE ? ESCAPE '\\' OR v.chassis_no LIKE ? ESCAPE '\\' OR a.agreement_no LIKE ? ESCAPE '\\'${fileNo ? ' OR a.file_no=?' : ''})`
      params.push(like(q), like(q), like(q), like(q), like(q), like(q), like(q)); if (fileNo) params.push(Number(fileNo[2]))
    }
    return vehicleRows(where, params)
  }
  h['vehicles:get'] = (p) => {
    const rows = p.agreement_id ? vehicleRows('WHERE a.id=?', [p.agreement_id]) : vehicleRows('WHERE v.id=?', [p.id])
    const v = rows[0] ?? fail('Vehicle not found')
    const guarantors = v.agreement_id ? all('SELECT * FROM guarantors WHERE agreement_id=? ORDER BY slot', v.agreement_id) : []
    const charges = v.agreement_id ? all(`SELECT c.*, e.emi_no FROM late_charges c JOIN emi_schedule e ON e.id=c.emi_id WHERE c.agreement_id=? ORDER BY c.id DESC`, v.agreement_id) : []
    // Accounts tab: where the finance money went out from, read back from the agreement's own (valid) disbursement
    // journal entry; nothing is stored twice
    const disbursement = v.agreement_id ? get(
      `SELECT e.entry_no, e.entry_date, l.credit amount, lg.name ledger_name, lg.id ledger_id
       FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id JOIN ledgers lg ON lg.id=l.ledger_id
       WHERE e.source_type LIKE 'agreement%' AND e.source_id=? AND e.status='valid' AND e.voucher_type='Disbursement' AND l.credit>0 AND l.ledger_id<>?
       ORDER BY e.id DESC LIMIT 1`, v.agreement_id, sys('charges')) ?? null : null
    return { ...v, guarantors, charges, disbursement, emis: v.agreement_id ? agreementEmis(v.agreement_id) : [], has_payments: v.agreement_id ? !!get(`SELECT 1 x FROM payments WHERE agreement_id=? AND status='valid'`, v.agreement_id) : false }
  }

  /** Finance Agreement screen, lower record area: everything about one agreement, read from the existing records
   *  (nothing is copied or stored twice). Read-only apart from agreements:setNotes below. */
  h['agreements:view'] = (p) => {
    const id = Number(p?.agreement_id)
    const base = h['vehicles:get']({ agreement_id: id })
    // Schedule: each EMI with every receipt applied to it (amount, date, cash / bank, reference, narration, receipt no.)
    const receipts = all(
      `SELECT pa.emi_id, pa.amount, p.id payment_id, p.receipt_no, p.payment_date, p.mode, p.txn_ref, p.notes, p.status, bl.name bank_name
       FROM payment_allocations pa JOIN payments p ON p.id=pa.payment_id
       LEFT JOIN bank_accounts b ON b.id=p.bank_account_id LEFT JOIN ledgers bl ON bl.id=b.ledger_id
       WHERE p.agreement_id=? AND p.status='valid' ORDER BY p.payment_date, p.id`, id)
    // Transaction: the hirer's account for this agreement (Customer Receivables lines tagged with the agreement)
    let bal = 0
    const transactions = all(
      `SELECT e.id entry_id, e.entry_no, e.entry_date, e.voucher_type, e.narration, jl.debit, jl.credit,
         (SELECT group_concat(DISTINCT l2.name) FROM journal_lines j2 JOIN ledgers l2 ON l2.id=j2.ledger_id WHERE j2.entry_id=e.id AND j2.ledger_id<>jl.ledger_id) counter
       FROM journal_lines jl JOIN journal_entries e ON e.id=jl.entry_id
       WHERE jl.agreement_id=? AND jl.ledger_id=? AND e.status='valid' AND e.voucher_type<>'Reversal'
       ORDER BY e.entry_date, e.id, jl.id`, id, sys('receivables')).map((t) => ({ ...t, balance: (bal += t.debit - t.credit) }))
    const hirer = hideHash(get('SELECT * FROM customers WHERE id=?', base.customer_id))
    const guarantor = base.guarantor_customer_id ? hideHash(get('SELECT * FROM customers WHERE id=?', base.guarantor_customer_id)) : null
    const financier = base.agent_id ? get('SELECT * FROM agents WHERE id=?', base.agent_id) : null
    return { ...base, receipts, transactions, hirer, guarantor, financier }
  }
  /** Finance Agreement document: the saved agreement exactly as Agreement Listing shows it, plus the company details
   *  for the letterhead. Read-only. */
  h['agreements:document'] = (p) => ({ ...h['agreements:view'](p), settings: settingsAll(), info: companyInfo() })
  /** Finance Agreement → Notepad: the agreement's own notes field (same field as Notes in the agreement form) */
  h['agreements:setNotes'] = (p) => {
    const notes = str(p?.notes, 'Notes', { required: false, max: 500 })
    return tx(() => {
      const a = get('SELECT id, notes FROM finance_agreements WHERE id=?', Number(p?.agreement_id)) ?? fail('Agreement not found')
      if ((a.notes ?? '') === notes) return { ok: true }
      run('UPDATE finance_agreements SET notes=? WHERE id=?', notes, a.id)
      acc.audit('agreement', a.id, 'notes', { notes: a.notes }, { notes })
      return { ok: true }
    })
  }

  const VEHICLE_FORM = 'add_vehicle_finance'
  const cleanVehicle = (p: any, vehicleId?: number) => {
    const customer_id = p.customer_id
    get(`SELECT id FROM customers WHERE id=? AND status='active'`, customer_id) ?? fail('Select an existing active customer')
    const reg_no = upperId(p.reg_no, 'Registration number', 20); if (!reg_no) fail('Registration number is required')
    const chassis_no = upperId(p.chassis_no, 'Chassis number'), engine_no = upperId(p.engine_no, 'Engine number')
    let catalogue_id: number | null = null, cat: Row | undefined
    if (p.catalogue_id) { cat = get('SELECT * FROM vehicle_catalogue WHERE id=?', p.catalogue_id) ?? fail('Catalogue entry not found'); catalogue_id = cat!.id }
    // Add Vehicle & Finance form (v10): Make and Model are separate, and every Vehicle-tab field is mandatory.
    // Other callers (Import, older code) still send the combined make_model and keep their earlier rules.
    const strict = p.workflow === VEHICLE_FORM
    const old = vehicleId ? get('SELECT * FROM vehicles WHERE id=?', vehicleId) : undefined
    let make = '', model = '', make_model: string
    if (strict || 'make' in p || 'model' in p) {
      make = str(p.make, 'Make', { max: 60 }); model = str(p.model, 'Model', { max: 60 })
      make_model = `${make} ${model}`
    } else {
      make_model = str(p.make_model || (cat ? `${cat.manufacturer} ${cat.model}${cat.variant ? ' ' + cat.variant : ''}` : ''), 'Make and model', { max: 120 })
      if (old && old.make_model === make_model) { make = old.make ?? ''; model = old.model ?? '' } // unchanged: keep the separate parts
    }
    const vehicle_type = str(p.vehicle_type || cat?.category, 'Vehicle type', { max: 40 })
    const registration_date = p.registration_date ? reqDate(p.registration_date, 'Registration date') : null
    if (registration_date && registration_date > today()) fail('Registration date cannot be in the future')
    if (strict) {
      if (!(VEHICLE_FORM_CATEGORIES as readonly string[]).includes(vehicle_type)) fail(`Vehicle category must be one of: ${VEHICLE_FORM_CATEGORIES.join(', ')}`)
      if (!chassis_no) fail('Chassis number is required')
      if (!engine_no) fail('Engine number is required')
      if (!String(p.colour ?? '').trim()) fail('Colour is required')
      if (!registration_date) fail('Registration date is required')
    }
    // A new or changed chassis / engine number, RC owner name or RC with must follow the current rules; a value stored
    // before these rules and sent back unchanged is accepted, so older records can still be edited (and are never altered).
    const changed = (k: string, val: string) => !old || String(old[k] ?? '') !== val
    const mustPass = (k: string, val: string, problem: (x: string) => string | null) => { if (val && changed(k, val)) { const m = problem(val); if (m) fail(m) } }
    mustPass('chassis_no', chassis_no, (x) => validateVehicleId(x, { label: 'Chassis number' }))
    mustPass('engine_no', engine_no, (x) => validateVehicleId(x, { label: 'Engine number' }))
    const self = vehicleId ?? 0
    if (get(`SELECT id FROM vehicles WHERE reg_no=? AND status='active' AND id<>?`, reg_no, self)) fail('Another active vehicle already uses this registration number')
    if (chassis_no && get(`SELECT id FROM vehicles WHERE chassis_no=? AND status='active' AND id<>?`, chassis_no, self)) fail('Another active vehicle already uses this chassis number')
    if (engine_no && get(`SELECT id FROM vehicles WHERE engine_no=? AND status='active' AND id<>?`, engine_no, self)) fail('Another active vehicle already uses this engine number')
    // RTO / Insurance (all optional). A key the caller does not send keeps the stored value, so older callers
    // (and the RC number, which is no longer edited on screen) are never blanked.
    const keep = (k: string, clean: () => string) => (k in p ? clean() : (old?.[k] ?? ''))
    const optDate = (k: string, label: string) => keep(k, () => (p[k] ? reqDate(p[k], label) : ''))
    const rto = {
      rc_endorsed: keep('rc_endorsed', () => { const x = String(p.rc_endorsed ?? ''); if (!['', 'Yes', 'No'].includes(x)) fail('RC endorsed must be Yes or No'); return x }),
      rc_with: keep('rc_with', () => { const x = str(p.rc_with, 'RC with', { required: false, max: 200 }); mustPass('rc_with', x, (y) => validateRcWith(y, { label: 'RC with' })); return x }),
      insurance_from: optDate('insurance_from', 'Insurance from date'), insurance_to: optDate('insurance_to', 'Insurance expiry date'),
      pollution_from: optDate('pollution_from', 'Pollution from date'), pollution_to: optDate('pollution_to', 'Pollution expiry date'),
      tax_from: optDate('tax_from', 'Tax from date'), tax_to: optDate('tax_to', 'Tax expiry date'),
      permit_from: optDate('permit_from', 'Permit from date'), permit_to: optDate('permit_to', 'Permit expiry date'),
    }
    // each from / expiry pair the caller sends: the expiry may equal the from date but not come before it (empty = not checked)
    for (const [k, label] of [['insurance', 'Insurance'], ['pollution', 'Pollution'], ['tax', 'Tax'], ['permit', 'Permit']]) {
      if (!(k + '_from' in p) && !(k + '_to' in p)) continue
      const m = validateDateRange((rto as Record<string, string>)[k + '_from'], (rto as Record<string, string>)[k + '_to'], label)
      if (m) fail(m)
    }
    const rcOwner = keep('rc_owner', () => {
      const x = normalizeName(str(p.rc_owner, 'RC owner name', { required: false, max: 100 }))
      mustPass('rc_owner', x, (y) => validateRcOwner(y)); return x
    })
    return {
      customer_id, reg_no, chassis_no, engine_no, catalogue_id, make_model, make, model, vehicle_type, registration_date, strict,
      rc_number: keep('rc_number', () => str(p.rc_number, 'RC number', { required: false, max: 40 })),
      rc_owner: rcOwner, rc_details: keep('rc_details', () => str(p.rc_details, 'RC details', { required: false, max: 500 })),
      colour: str(p.colour, 'Colour', { required: false, max: 40 }), rto,
    }
  }

  const cleanAgreement = (p: any, current?: Row) => {
    const finance_amount = paise(p.finance_amount, 'Finance amount', { min: 0 })
    // Down payment, additional charges, interest rate and finance company are no longer on the agreement screen:
    // when a caller leaves them out, an existing agreement keeps its stored values (new agreements: 0 / blank)
    const down_payment = paise(p.down_payment ?? current?.down_payment ?? 0, 'Down payment', { min: 0 })
    const additional_charges = paise(p.additional_charges ?? current?.additional_charges ?? 0, 'Additional charges', { min: 0 })
    const total_payable = paise(p.total_payable, 'Total payable')
    const interest_amount = p.interest_amount == null ? total_payable - finance_amount - additional_charges : paise(p.interest_amount, 'Interest amount', { min: 0 })
    if (interest_amount < 0) fail('Total payable cannot be less than finance amount plus additional charges')
    if (total_payable !== finance_amount + interest_amount + additional_charges) fail('Total payable must equal finance amount + interest + additional charges')
    const interest_rate = intIn(p.interest_rate ?? current?.interest_rate ?? 0, 'Interest rate', 0, 100000)
    const emi_amount = paise(p.emi_amount, 'EMI amount')
    const emi_count = intIn(p.emi_count, 'Total EMI count', 1, 360)
    const start_date = reqDate(p.start_date, 'EMI start date') // the first EMI falls due on this date, then monthly
    // no separate due-day field any more: EMIs fall due on the EMI start date's day of the month (an unchanged
    // start date on an existing agreement keeps its stored due day)
    const due_day = intIn(p.due_day ?? (current && current.start_date === start_date ? current.due_day : Number(start_date.slice(8))), 'EMI due day', 1, 31)
    const last = total_payable - emi_amount * (emi_count - 1)
    if (last <= 0) fail('Total payable is too small for this EMI amount and count (the final EMI would be zero or negative)')
    const agreement_date = reqDate(p.agreement_date ?? current?.agreement_date ?? today(), 'Agreement date')
    const status = p.finance_status ?? current?.status ?? 'Active'
    if (!['Active', 'Closed', 'Defaulted'].includes(status)) fail('Invalid finance status')
    let agent_id: number | null = p.agent_id ? Number(p.agent_id) : null
    if (agent_id) {
      const ag = get('SELECT status FROM agents WHERE id=?', agent_id) ?? fail('Financier not found')
      if (ag.status !== 'active' && agent_id !== current?.agent_id) fail('The selected financier is inactive')
    }
    const guarantors = (Array.isArray(p.guarantors) ? p.guarantors : []).filter((g: any) => g && (g.name || g.mobile || g.address)).slice(0, 2).map((g: any, i: number) => ({
      slot: i + 1, name: checked('name', g.name, `Guarantor ${i + 1} name`, true), relation: str(g.relation, 'Relation', { required: false, max: 40 }),
      mobile: cleanMobile(g.mobile, `Guarantor ${i + 1} mobile`, false), address: str(g.address, 'Guarantor address', { required: false, max: 300 }), notes: str(g.notes, 'Guarantor notes', { required: false, max: 300 }),
    }))
    if (Array.isArray(p.guarantors) && p.guarantors.filter((g: any) => g && (g.name || g.mobile || g.address)).length > 2) fail('A maximum of two guarantors is allowed')
    const agreement_no = upperId(p.agreement_no, 'Agreement number', 30)
    // Main tab → Guarantor: an existing Customer Master record (never created here). Omitted key keeps the stored link.
    const gRaw = 'guarantor_customer_id' in p ? p.guarantor_customer_id : current?.guarantor_customer_id
    const guarantor_customer_id: number | null = gRaw ? Number(gRaw) : null
    if (guarantor_customer_id != null) {
      if (!Number.isInteger(guarantor_customer_id)) fail('Select the guarantor from Customer Master')
      const gc = get('SELECT status FROM customers WHERE id=?', guarantor_customer_id) ?? fail('The selected guarantor was not found in Customer Master')
      if (gc.status !== 'active' && guarantor_customer_id !== current?.guarantor_customer_id) fail('The selected guarantor is archived in Customer Master')
    }
    return {
      finance_amount, down_payment, additional_charges, total_payable, interest_amount, interest_rate, emi_amount, emi_count, start_date, due_day, last, agreement_date, status, agent_id, guarantors, agreement_no, guarantor_customer_id,
      finance_company: 'finance_company' in p ? str(p.finance_company, 'Finance company/bank', { required: false, max: 100 }) : (current?.finance_company ?? ''), notes: str(p.notes, 'Agreement notes', { required: false, max: 500 }),
    }
  }
  type CleanAg = ReturnType<typeof cleanAgreement>

  const buildSchedule = (agreementId: number, f: CleanAg, opening?: { cutover: string; paid: number }) => {
    run('DELETE FROM emi_schedule WHERE agreement_id=?', agreementId)
    const ins = db.prepare('INSERT INTO emi_schedule(agreement_id,emi_no,due_date,amount_due,interest_part,accrued,opening_paid) VALUES(?,?,?,?,?,?,?)')
    const base = Math.floor(f.interest_amount / f.emi_count)
    let left = opening?.paid ?? 0
    for (let i = 0; i < f.emi_count; i++) {
      const amt = i === f.emi_count - 1 ? f.last : f.emi_amount
      const due = addMonthsDue(f.start_date, i, f.due_day)
      const op = Math.min(left, amt); left -= op
      ins.run(agreementId, i + 1, due, amt, i === f.emi_count - 1 ? f.interest_amount - base * (f.emi_count - 1) : base, opening && due <= opening.cutover ? 1 : 0, op)
    }
    if (left > 0) fail('Amount already paid exceeds the total payable')
  }
  const saveGuarantors = (agreementId: number, gs: CleanAg['guarantors']) => {
    run('DELETE FROM guarantors WHERE agreement_id=?', agreementId)
    for (const g of gs) run('INSERT INTO guarantors(agreement_id,slot,name,relation,mobile,address,notes) VALUES(?,?,?,?,?,?,?)', agreementId, g.slot, g.name, g.relation, g.mobile, g.address, g.notes)
  }
  const disbursementLedger = (from: any): number => {
    const s = typeof from === 'string' ? from : ''
    if (s === 'cash') return sys('cash')
    if (s === 'suspense') return sys('suspense')
    const m = /^bank:(\d+)$/.exec(s)
    if (m) {
      const b = get('SELECT ledger_id, status FROM bank_accounts WHERE id=?', Number(m[1])) ?? fail('Bank account not found')
      if (b.status !== 'active') fail('The selected bank account is inactive')
      return b.ledger_id
    }
    return fail('Select how the finance amount was disbursed (cash, a bank account, or "not recorded")')
  }
  const postDisbursement = (agreementId: number, customerId: number, f: CleanAg, fromLedger: number) => {
    const total = f.finance_amount + f.additional_charges
    if (total <= 0) return
    const rev = get<{ n: number }>(`SELECT COUNT(*) n FROM journal_entries WHERE source_type LIKE 'agreement%' AND source_id=?`, agreementId)!.n
    const lines: any[] = [{ ledger_id: sys('receivables'), debit: total, customer_id: customerId, agreement_id: agreementId }]
    if (f.finance_amount > 0) lines.push({ ledger_id: fromLedger, credit: f.finance_amount, customer_id: customerId, agreement_id: agreementId })
    if (f.additional_charges > 0) lines.push({ ledger_id: sys('charges'), credit: f.additional_charges, customer_id: customerId, agreement_id: agreementId })
    const no = get('SELECT agreement_no FROM finance_agreements WHERE id=?', agreementId)!.agreement_no
    acc.post({ date: f.agreement_date, type: 'Disbursement', narration: `Finance disbursed - ${no}`, source: { type: rev ? 'agreement' + rev : 'agreement', id: agreementId }, lines })
  }
  const postOpening = (agreementId: number, customerId: number, cutover: string) => {
    const a = get('SELECT agreement_no FROM finance_agreements WHERE id=?', agreementId)!
    const t = agreementTotals(agreementId)
    const unaccrued = get<{ s: number }>('SELECT COALESCE(SUM(interest_part),0) s FROM emi_schedule WHERE agreement_id=? AND accrued=0', agreementId)!.s
    const amount = t.outstanding - unaccrued
    if (amount < 0) fail('Amount already paid is more than the balance that can be carried forward')
    if (amount > 0) acc.post({ date: cutover, type: 'Opening', narration: `Opening balance - ${a.agreement_no}`, source: { type: 'agreement', id: agreementId },
      lines: [{ ledger_id: sys('receivables'), debit: amount, customer_id: customerId, agreement_id: agreementId }, { ledger_id: sys('equity'), credit: amount, customer_id: customerId, agreement_id: agreementId }] })
  }
  /** reverse every journal entry tied to an agreement's setup (disbursement + accruals) before terms are rebuilt */
  const reverseAgreementPostings = (agreementId: number, reason: string) => {
    const ids = all<{ id: number }>(
      `SELECT id FROM journal_entries WHERE status='valid' AND ((source_type LIKE 'agreement%' AND source_id=?) OR (source_type='accrual' AND source_id IN (SELECT id FROM emi_schedule WHERE agreement_id=?)))`, agreementId, agreementId)
    for (const r of ids) acc.reverse(r.id, reason)
  }

  const TERM_KEYS = ['finance_amount', 'interest_amount', 'additional_charges', 'total_payable', 'emi_amount', 'emi_count', 'start_date', 'due_day', 'agreement_date'] as const

  h['vehicles:save'] = (p) => {
    const agP: any = p.agreement ?? (p.emi_amount != null ? p : null)
    return tx(() => {
      const existing = p.id ? (get('SELECT * FROM vehicles WHERE id=?', p.id) ?? fail('Vehicle not found')) : undefined
      const vv = cleanVehicle(p, existing?.id)
      const cols = [vv.customer_id, vv.reg_no, vv.make_model, vv.vehicle_type, vv.catalogue_id, vv.chassis_no, vv.engine_no, vv.registration_date, vv.rc_number, vv.rc_owner, vv.rc_details, vv.colour]
      let vid: number
      if (existing) {
        vid = existing.id
        if (existing.customer_id !== vv.customer_id && get('SELECT 1 x FROM finance_agreements WHERE vehicle_id=?', vid)) fail('This vehicle has finance records, so it cannot be moved to a different customer')
        run('UPDATE vehicles SET customer_id=?, reg_no=?, make_model=?, vehicle_type=?, catalogue_id=?, chassis_no=?, engine_no=?, registration_date=?, rc_number=?, rc_owner=?, rc_details=?, colour=? WHERE id=?', ...cols, vid)
      } else {
        const r = run('INSERT INTO vehicles(customer_id,reg_no,make_model,vehicle_type,catalogue_id,chassis_no,engine_no,registration_date,rc_number,rc_owner,rc_details,colour) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', ...cols)
        vid = Number(r.lastInsertRowid)
        run('UPDATE vehicles SET vehicle_code=? WHERE id=?', 'VEH-' + pad(vid, 4), vid)
      }
      run(`UPDATE vehicles SET ${V9_VEHICLE_COLUMNS.map((c) => c + '=?').join(', ')} WHERE id=?`, ...V9_VEHICLE_COLUMNS.map((c) => vv.rto[c]), vid)
      run('UPDATE vehicles SET make=?, model=? WHERE id=?', vv.make, vv.model, vid)
      // Add Vehicle & Finance: a vehicle is never saved on its own through this workflow (the whole save is one
      // transaction, so a failed agreement leaves no vehicle behind). Closed agreements are edited vehicle-only.
      if (vv.strict && !agParse(agP) && !(existing && get(`SELECT 1 x FROM finance_agreements WHERE vehicle_id=?`, vid))) fail('A finance agreement is required: complete the New Finance Agreement step.')
      let agreementId: number | null = null
      let fileNo: number | null = null
      if (agParse(agP)) {
        const cur = agP.id ? get('SELECT * FROM finance_agreements WHERE id=? AND vehicle_id=?', agP.id, vid) ?? fail('Agreement not found') : undefined
        const f = cleanAgreement(agP, cur)
        if (vv.strict) { // Main tab: every field is mandatory
          if (f.guarantor_customer_id == null) fail('Guarantor is required. Select a customer from Customer Master.')
          if (f.agent_id == null) fail('Financier is required. Select a financier from Financier Master.')
        }
        const ownNumber = cur ? cur.file_no == null : !!agP.opening // otherwise the agreement number is the MK file number
        if (ownNumber && f.agreement_no && get('SELECT id FROM finance_agreements WHERE agreement_no=? AND id<>?', f.agreement_no, cur?.id ?? 0)) fail('This agreement number is already used')
        if (f.guarantor_customer_id != null && f.guarantor_customer_id === vv.customer_id) fail('The Hirer cannot also be the Guarantor. Select a different customer as Guarantor.')
        if (cur) {
          agreementId = cur.id
          const paid = get(`SELECT 1 x FROM payments WHERE agreement_id=? AND status='valid'`, cur.id)
          const openPaid = get<{ s: number }>('SELECT COALESCE(SUM(opening_paid),0) s FROM emi_schedule WHERE agreement_id=?', cur.id)!.s
          const changed = TERM_KEYS.some((k) => (cur as any)[k] !== (f as any)[k])
          if (changed && cur.cutover_date) fail('This agreement was imported with opening balances, so its finance terms are locked.')
          if (changed && (paid || openPaid > 0)) fail('Finance terms cannot be changed after payments have been recorded. Void the payments first if a correction is needed.')
          const oldView = { ...cur }
          run(`UPDATE finance_agreements SET agreement_no=COALESCE(NULLIF(?,''),agreement_no), agreement_date=?, agent_id=?, finance_company=?, finance_amount=?, down_payment=?, interest_rate=?, interest_amount=?, additional_charges=?, total_payable=?, emi_amount=?, emi_count=?, start_date=?, due_day=?, status=?, notes=? WHERE id=?`,
            cur.file_no != null ? null : f.agreement_no, // an MK agreement's number is its file number: never changed
            f.agreement_date, f.agent_id, f.finance_company, f.finance_amount, f.down_payment, f.interest_rate, f.interest_amount, f.additional_charges, f.total_payable, f.emi_amount, f.emi_count, f.start_date, f.due_day, f.status, f.notes, cur.id)
          run('UPDATE finance_agreements SET guarantor_customer_id=? WHERE id=?', f.guarantor_customer_id, cur.id) // file_no is permanent: never changed on edit
          if (changed) {
            const from = agP.disbursed_from ? disbursementLedger(agP.disbursed_from) : cur.legacy ? sys('equity') : disbursementLedger(agP.disbursed_from)
            reverseAgreementPostings(cur.id, 'agreement terms edited')
            buildSchedule(cur.id, f)
            if (cur.legacy) { run('UPDATE finance_agreements SET legacy=0 WHERE id=?', cur.id) }
            postDisbursement(cur.id, vv.customer_id, f, from)
            acc.accrueDue()
          }
          // the Guarantors tab is gone: stored guarantor rows are only replaced when a caller actually sends them
          if (Array.isArray(agP.guarantors)) saveGuarantors(cur.id, f.guarantors)
          syncAgreementStatus(cur.id)
          acc.audit('agreement', cur.id, changed ? 'edit_terms' : 'edit', oldView, f)
        } else {
          const opening = agP.opening as { cutover_date: string; paid_total: number } | undefined
          const legacy = opening ? 1 : 0
          const from = opening ? 0 : disbursementLedger(agP.disbursed_from)
          if (get(`SELECT 1 x FROM finance_agreements WHERE vehicle_id=? AND status IN ('Active','Defaulted')`, vid) && f.status !== 'Closed') fail('This vehicle already has an active finance agreement')
          // new agreements: file number MK nnnn, which is also the agreement number. Imported agreements (opening
          // balances) are existing paper files and keep their own agreement number without an MK file number.
          if (!opening) fileNo = takeFileNo()
          const r = run(`INSERT INTO finance_agreements(agreement_no,agreement_date,customer_id,vehicle_id,agent_id,finance_company,finance_amount,down_payment,interest_rate,interest_amount,additional_charges,total_payable,emi_amount,emi_count,start_date,due_day,status,legacy,cutover_date,notes,file_no)
            VALUES(NULLIF(?,''),?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            fileNo != null ? fileLabel(fileNo) : f.agreement_no, f.agreement_date, vv.customer_id, vid, f.agent_id, f.finance_company, f.finance_amount, f.down_payment, f.interest_rate, f.interest_amount, f.additional_charges, f.total_payable, f.emi_amount, f.emi_count, f.start_date, f.due_day, f.status, legacy, opening?.cutover_date ?? null, f.notes, fileNo)
          agreementId = Number(r.lastInsertRowid)
          if (fileNo == null && !f.agreement_no) run('UPDATE finance_agreements SET agreement_no=? WHERE id=?', 'AGR-' + pad(agreementId, 6), agreementId)
          run('UPDATE finance_agreements SET guarantor_customer_id=? WHERE id=?', f.guarantor_customer_id, agreementId)
          buildSchedule(agreementId, f, opening ? { cutover: reqDate(opening.cutover_date, 'Cut-over date'), paid: paise(opening.paid_total ?? 0, 'Amount already paid', { min: 0 }) } : undefined)
          if (Array.isArray(agP.guarantors)) saveGuarantors(agreementId, f.guarantors)
          if (opening) postOpening(agreementId, vv.customer_id, opening.cutover_date)
          else postDisbursement(agreementId, vv.customer_id, f, from)
          acc.accrueDue()
          syncAgreementStatus(agreementId)
          acc.audit('agreement', agreementId, 'create', null, f)
        }
      }
      return { id: vid, agreement_id: agreementId, file_no: fileNo }
    })
  }
  const agParse = (a: any): a is Row => !!a && typeof a === 'object'

  h['vehicles:archive'] = (p) => {
    const rows = vehicleRows('WHERE v.id=?', [p.id])
    if (!rows.length) fail('Vehicle not found')
    if (rows.some((v) => (v.outstanding ?? 0) > 0)) fail('This vehicle still has an outstanding balance and cannot be removed.')
    run(`UPDATE vehicles SET status='archived' WHERE id=?`, p.id)
    acc.audit('vehicle', p.id, 'archive', null, null)
    return { archived: true }
  }
  h['agreements:setStatus'] = (p) => {
    if (!['Active', 'Defaulted'].includes(p.status)) fail('Status can be set to Active or Defaulted (Closed is automatic)')
    const a = get('SELECT * FROM finance_agreements WHERE id=?', p.id) ?? fail('Agreement not found')
    if (a.status === 'Closed') fail('A closed agreement cannot be changed')
    run('UPDATE finance_agreements SET status=? WHERE id=?', p.status, p.id)
    acc.audit('agreement', p.id, 'status', { status: a.status }, { status: p.status })
    return { ok: true }
  }

  // ===== EMI & late fees =====
  h['emi:list'] = (p) => {
    const t = today()
    const params: any[] = []
    let where = `WHERE v.status='active' AND c.status='active'`
    if (p?.vehicleId) { where += ' AND v.id=?'; params.push(p.vehicleId) }
    if (p?.agreementId) { where += ' AND a.id=?'; params.push(p.agreementId) }
    if (p?.customerId) { where += ' AND c.id=?'; params.push(p.customerId) }
    const q = str(p?.search, 'search', { required: false })
    if (q) { where += ` AND (v.reg_no LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR c.mobile LIKE ? ESCAPE '\\' OR a.agreement_no LIKE ? ESCAPE '\\')`; params.push(like(q), like(q), like(q), like(q)) }
    const rows = all(
      `SELECT x.*, a.agreement_no, v.id vehicle_id, v.reg_no, c.id customer_id, c.name customer_name, c.mobile customer_mobile
       FROM (${EMI_SELECT}) x JOIN finance_agreements a ON a.id=x.agreement_id JOIN vehicles v ON v.id=a.vehicle_id JOIN customers c ON c.id=v.customer_id
       ${where} ORDER BY x.due_date, x.emi_no LIMIT 5000`, ...params).map((r) => emiStatus(r, t))
    return p?.status && p.status !== 'All' ? rows.filter((r) => r.status === p.status) : rows
  }
  h['emi:addLateFee'] = (p) => {
    const amount = paise(p.amount, 'Late fee')
    const reason = str(p.reason, 'Reason', { required: false, max: 200 })
    const date = reqDate(p.charge_date ?? today(), 'Date')
    return tx(() => {
      const e = get(`SELECT e.*, a.customer_id, a.agreement_no, a.status astatus FROM emi_schedule e JOIN finance_agreements a ON a.id=e.agreement_id WHERE e.id=?`, p.emi_id) ?? fail('EMI not found')
      const row = agreementEmis(e.agreement_id).find((x) => x.id === e.id)!
      if (row.remaining <= 0) fail('This EMI is already fully paid')
      const r = run('INSERT INTO late_charges(emi_id,agreement_id,amount,charge_date,reason) VALUES(?,?,?,?,?)', e.id, e.agreement_id, amount, date, reason)
      const id = Number(r.lastInsertRowid)
      acc.post({ date, type: 'Charge', narration: `Late fee - ${e.agreement_no} EMI ${e.emi_no}${reason ? ': ' + reason : ''}`, source: { type: 'late_charge', id },
        lines: [{ ledger_id: sys('receivables'), debit: amount, customer_id: e.customer_id, agreement_id: e.agreement_id }, { ledger_id: sys('late'), credit: amount, customer_id: e.customer_id, agreement_id: e.agreement_id }] })
      syncAgreementStatus(e.agreement_id)
      acc.audit('late_charge', id, 'add', null, { emi_id: e.id, amount, reason })
      return { id }
    })
  }
  h['emi:waiveLateFee'] = (p) => {
    const reason = str(p.reason, 'Reason', { max: 200 })
    return tx(() => {
      const c = get('SELECT * FROM late_charges WHERE id=?', p.charge_id) ?? fail('Charge not found')
      if (c.status !== 'valid') fail('This charge is already waived')
      const row = agreementEmis(c.agreement_id).find((x) => x.id === c.emi_id)!
      if (row.paid > row.total_due - c.amount) fail('This late fee has already been paid (in part or full). Void the payment first.')
      run(`UPDATE late_charges SET status='waived', waive_reason=? WHERE id=?`, reason, c.id)
      acc.reverseBySource('late_charge', c.id, 'late fee waived: ' + reason)
      syncAgreementStatus(c.agreement_id)
      acc.audit('late_charge', c.id, 'waive', { amount: c.amount }, null, reason)
      return { ok: true }
    })
  }

  // ===== Payments =====
  // customer / vehicle / agreement details printed on a receipt (Aadhaar: only the last four digits are stored)
  const RECEIPT_COLS = `c.name customer_name, c.mobile customer_mobile, c.customer_code, c.address customer_address, c.aadhaar_last4 customer_aadhaar_last4,
    v.reg_no, v.make_model, v.make, v.model, a.agreement_no, a.file_no, a.agreement_date, a.emi_amount`
  const receiptData = (paymentId: number) => {
    const p = get(
      `SELECT p.*, ${RECEIPT_COLS}, bl.name bank_name, af.name agent_name FROM payments p
       JOIN customers c ON c.id=p.customer_id JOIN vehicles v ON v.id=p.vehicle_id JOIN finance_agreements a ON a.id=p.agreement_id
       LEFT JOIN agents af ON af.id=COALESCE(p.agent_id, a.agent_id)
       LEFT JOIN bank_accounts b ON b.id=p.bank_account_id LEFT JOIN ledgers bl ON bl.id=b.ledger_id WHERE p.id=?`, paymentId) ?? fail('Payment not found')
    const allocs = all(`SELECT e.emi_no, e.due_date, e.amount_due, pa.amount FROM payment_allocations pa JOIN emi_schedule e ON e.id=pa.emi_id WHERE pa.payment_id=? ORDER BY e.emi_no`, paymentId)
    // balance as it stood when this receipt was recorded: payments recorded up to and including it, and the late
    // fees charged by then (later receipts do not change what this receipt printed). Not shown for a voided receipt.
    let balance: { outstanding_before: number; outstanding_after: number } | null = null
    if (p.status === 'valid') {
      const a = get<{ total_payable: number }>('SELECT total_payable FROM finance_agreements WHERE id=?', p.agreement_id)!
      const paidThrough = get<{ s: number }>(
        `SELECT COALESCE(SUM(pa.amount),0) + (SELECT COALESCE(SUM(opening_paid),0) FROM emi_schedule WHERE agreement_id=?) s
         FROM payment_allocations pa JOIN payments q ON q.id=pa.payment_id WHERE q.agreement_id=? AND q.status='valid' AND q.id<=?`, p.agreement_id, p.agreement_id, p.id)!.s
      const fees = get<{ s: number }>(`SELECT COALESCE(SUM(amount),0) s FROM late_charges WHERE agreement_id=? AND status='valid' AND created_at<=?`, p.agreement_id, p.created_at)!.s
      const after = a.total_payable + fees - paidThrough
      balance = { outstanding_before: after + p.amount, outstanding_after: after }
    }
    return { payment: p, allocations: allocs, ...agreementTotals(p.agreement_id), balance, settings: settingsAll(), info: companyInfo() }
  }
  h['payments:list'] = (p) => {
    const params: any[] = []
    let where = 'WHERE 1=1'
    if (!p?.includeVoided) where += ` AND p.status='valid'`
    if (p?.from) { where += ' AND p.payment_date>=?'; params.push(p.from) }
    if (p?.to) { where += ' AND p.payment_date<=?'; params.push(p.to) }
    if (p?.customerId) { where += ' AND p.customer_id=?'; params.push(p.customerId) }
    if (p?.agreementId) { where += ' AND p.agreement_id=?'; params.push(p.agreementId) }
    const q = str(p?.search, 'search', { required: false })
    if (q) {
      where += ` AND (c.name LIKE ? ESCAPE '\\' OR c.mobile LIKE ? ESCAPE '\\' OR v.reg_no LIKE ? ESCAPE '\\' OR p.receipt_no LIKE ? ESCAPE '\\' OR p.txn_ref LIKE ? ESCAPE '\\')`
      params.push(like(q), like(q), like(q), like(q), like(q))
    }
    return all(
      `SELECT p.*, c.name customer_name, c.customer_code, v.reg_no, a.agreement_no, l.name account_name, COALESCE(p.agent_id, a.agent_id) financier_id, af.name agent_name,
        (SELECT group_concat(e.emi_no, ', ') FROM (SELECT e.emi_no FROM payment_allocations pa JOIN emi_schedule e ON e.id=pa.emi_id WHERE pa.payment_id=p.id ORDER BY e.emi_no) e) emi_nos
       FROM payments p JOIN customers c ON c.id=p.customer_id JOIN vehicles v ON v.id=p.vehicle_id JOIN finance_agreements a ON a.id=p.agreement_id
       LEFT JOIN agents af ON af.id=COALESCE(p.agent_id, a.agent_id)
       LEFT JOIN bank_accounts b ON b.id=p.bank_account_id LEFT JOIN ledgers l ON l.id=b.ledger_id
       ${where} ORDER BY p.payment_date DESC, p.id DESC LIMIT 2000`, ...params)
  }
  h['payments:receipt'] = (p) => receiptData(p.id)
  /** the checks Save (payments:record) runs on the entered payment */
  const paymentInput = (p: any) => {
    const agr = p.agreement_id
      ? get('SELECT a.id agreement_id, a.vehicle_id, a.customer_id FROM finance_agreements a WHERE a.id=?', p.agreement_id)
      : get(`SELECT a.id agreement_id, a.vehicle_id, a.customer_id FROM finance_agreements a WHERE a.vehicle_id=? ORDER BY CASE WHEN a.status IN ('Active','Defaulted') THEN 0 ELSE 1 END, a.id DESC LIMIT 1`, p.vehicle_id)
    if (!agr) fail('Select a vehicle with a finance agreement')
    const vehicle = { id: agr!.vehicle_id as number, customer_id: agr!.customer_id as number, agreement_id: agr!.agreement_id as number }
    const amount = paise(p.amount, 'Payment amount')
    const date = reqDate(p.payment_date, 'Payment date')
    if (date > today()) fail('Payment date cannot be in the future')
    const mode = str(p.mode, 'Payment mode')
    if (!(PAYMENT_MODES as readonly string[]).includes(mode)) fail('Invalid payment mode')
    const txn_ref = str(p.txn_ref, 'Transaction reference', { required: false, max: 80 })
    const notes = str(p.notes, 'Notes', { required: false, max: 500 })
    // Financier (v12): an agreement that has a financier can only be credited to that financier's ledger; for an
    // agreement without one (direct / older finance) the receipt may name a financier, or none.
    const agrAgent = get<{ agent_id: number | null }>('SELECT agent_id FROM finance_agreements WHERE id=?', vehicle.agreement_id)!.agent_id
    let agentId: number | null = p.agent_id ? Number(p.agent_id) : agrAgent
    if (agentId != null) {
      const ag = get('SELECT id, name, status FROM agents WHERE id=?', agentId) ?? fail('Financier not found')
      if (agrAgent != null && agentId !== agrAgent) fail(`This agreement belongs to financier ${get('SELECT name FROM agents WHERE id=?', agrAgent)?.name ?? ''}. A receipt can only be credited to the agreement's own financier.`)
      if (agrAgent == null && ag.status !== 'active') fail('The selected financier is inactive')
      agentId = ag.id
    }
    return { vehicle, amount, date, mode, txn_ref, notes, agentId }
  }
  /** where the money lands: the Cash ledger, or the chosen bank account */
  const paymentAccount = (mode: string, bankAccountId: any) => {
    if (mode === 'Cash') return { bankAccountId: null as number | null, moneyLedger: sys('cash'), bankName: null as string | null }
    const b = bankAccountId ? get('SELECT * FROM bank_accounts WHERE id=?', bankAccountId) : get(`SELECT * FROM bank_accounts WHERE status='active' ORDER BY id LIMIT 1`)
    if (!b) fail('No active bank account found. Add a bank account under Accounts → Bank Accounts first.')
    if (b!.status !== 'active') fail('The selected bank account is inactive')
    return { bankAccountId: b!.id as number, moneyLedger: b!.ledger_id as number, bankName: (get('SELECT name FROM ledgers WHERE id=?', b!.ledger_id)?.name ?? null) as string | null }
  }
  /** which EMIs the amount pays: oldest unpaid first (or from a chosen EMI onwards); partial payments allowed */
  const paymentPlan = (agreementId: number, amount: number, emiId?: number) => {
    const emis = agreementEmis(agreementId)
    const open = emis.filter((e) => e.remaining > 0)
    const totalRemaining = open.reduce((s, e) => s + e.remaining, 0)
    if (totalRemaining <= 0) fail('This finance agreement is already fully paid')
    if (amount > totalRemaining) fail('Payment exceeds the outstanding balance of this finance agreement')
    let ordered = open
    if (emiId) {
      const start = emis.find((e) => e.id === emiId) ?? fail('Selected EMI does not belong to this agreement')
      if (start.remaining <= 0) fail('Selected EMI is already fully paid')
      ordered = [...open.filter((e) => e.emi_no >= start.emi_no), ...open.filter((e) => e.emi_no < start.emi_no)]
    }
    const parts: { emi: (typeof open)[number]; amount: number }[] = []
    let left = amount
    for (const e of ordered) {
      if (left <= 0) break
      const part = Math.min(left, e.remaining)
      parts.push({ emi: e, amount: part })
      left -= part
    }
    if (left !== 0) throw new Error('Allocation mismatch') // safety net, rolls back
    return parts
  }
  h['payments:record'] = (p) => {
    const { vehicle, amount, date, mode, txn_ref, notes, agentId } = paymentInput(p)
    const token = typeof p.client_token === 'string' && p.client_token ? p.client_token.slice(0, 64) : null

    return tx(() => {
      if (token) {
        const ex = get('SELECT id FROM payments WHERE client_token=?', token)
        if (ex) return { id: ex.id, duplicate: true }
      }
      const { bankAccountId, moneyLedger } = paymentAccount(mode, p.bank_account_id)
      if (txn_ref && get(`SELECT 1 x FROM payments WHERE mode=? AND txn_ref=? AND status='valid'`, mode, txn_ref)) fail('A payment with this mode and transaction reference is already recorded')
      const same = get(`SELECT receipt_no FROM payments WHERE agreement_id=? AND amount=? AND payment_date=? AND mode=? AND status='valid'`, vehicle.agreement_id, amount, date, mode)
      if (same && !p.confirmDuplicate) fail(`CONFIRM:A payment of the same amount, date and mode was already recorded (${same.receipt_no}). Record again?`)

      const parts = paymentPlan(vehicle.agreement_id, amount, p.emi_id)
      const r = run(`INSERT INTO payments(customer_id,vehicle_id,agreement_id,amount,payment_date,mode,txn_ref,notes,client_token,bank_account_id,agent_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
        vehicle.customer_id, vehicle.id, vehicle.agreement_id, amount, date, mode, txn_ref, notes, token, bankAccountId, agentId)
      const pid = Number(r.lastInsertRowid)
      run('UPDATE payments SET payment_code=?, receipt_no=? WHERE id=?', 'PAY-' + pad(pid, 6), 'RCP-' + pad(pid, 6), pid)
      const insA = db.prepare('INSERT INTO payment_allocations(payment_id,emi_id,amount) VALUES(?,?,?)')
      for (const { emi: e, amount: part } of parts) {
        insA.run(pid, e.id, part)
        acc.accrueEmi(e.id, e.due_date < date ? e.due_date : date) // interest for this EMI is earned by now
      }
      const ag = get('SELECT agreement_no FROM finance_agreements WHERE id=?', vehicle.agreement_id)!
      acc.post({ date, type: 'Receipt', narration: `EMI receipt RCP-${pad(pid, 6)} - ${ag.agreement_no}`, source: { type: 'payment', id: pid },
        lines: [{ ledger_id: moneyLedger, debit: amount }, { ledger_id: sys('receivables'), credit: amount, customer_id: vehicle.customer_id, agreement_id: vehicle.agreement_id }] })
      syncAgreementStatus(vehicle.agreement_id)
      return { id: pid }
    })
  }
  h['payments:void'] = (p) => {
    const reason = str(p.reason, 'Reason', { max: 300 })
    return tx(() => {
      const pay = get('SELECT * FROM payments WHERE id=?', p.id) ?? fail('Payment not found')
      if (pay.status === 'void') fail('Payment is already voided')
      run(`UPDATE payments SET status='void', void_reason=?, voided_at=datetime('now') WHERE id=?`, reason, pay.id)
      acc.reverseBySource('payment', pay.id, reason)
      syncAgreementStatus(pay.agreement_id)
      acc.audit('payment', pay.id, 'void', { receipt_no: pay.receipt_no, amount: pay.amount }, null, reason)
      return { ok: true }
    })
  }

  // ===== Cash / bank book =====
  const bookRows = (ledgerId: number, p: any) => {
    const params: any[] = [ledgerId]
    let where = 'WHERE jl.ledger_id=?'
    if (p?.from) { where += ' AND e.entry_date>=?'; params.push(p.from) }
    if (p?.to) { where += ' AND e.entry_date<=?'; params.push(p.to) }
    if (p?.type === 'PLUS') where += ' AND jl.debit>0'
    if (p?.type === 'MINUS') where += ' AND jl.credit>0'
    if (!p?.includeVoided) where += ` AND e.status='valid' AND e.voucher_type<>'Reversal'`
    const q = str(p?.search, 'search', { required: false })
    if (q) { where += ` AND (e.narration LIKE ? ESCAPE '\\' OR e.entry_no LIKE ? ESCAPE '\\' OR ct.category LIKE ? ESCAPE '\\' OR ct.reference LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')`; params.push(like(q), like(q), like(q), like(q), like(q)) }
    const rows = all(
      `SELECT jl.id line_id, e.id entry_id, e.entry_no txn_code, e.entry_date txn_date, CASE WHEN jl.debit>0 THEN 'PLUS' ELSE 'MINUS' END type, jl.debit+jl.credit amount,
         e.narration description, e.status estatus, e.voucher_type, e.source_type, ct.id ct_id, ct.counter_ledger_id ct_counter, ct.category, ct.reference, ct.void_reason, ct.customer_id ct_customer, jl.customer_id, c.name customer_name,
         (SELECT group_concat(DISTINCT l2.name) FROM journal_lines j2 JOIN ledgers l2 ON l2.id=j2.ledger_id WHERE j2.entry_id=e.id AND j2.ledger_id<>jl.ledger_id) counter
       FROM journal_lines jl JOIN journal_entries e ON e.id=jl.entry_id LEFT JOIN cash_transactions ct ON (e.source_type='cash_txn' AND ct.id=e.source_id)
       LEFT JOIN customers c ON c.id=COALESCE(ct.customer_id, jl.customer_id)
       ${where} ORDER BY e.entry_date DESC, e.id DESC LIMIT 3000`, ...params)
    return rows.map((r) => {
      const manual = r.source_type === 'cash_txn'
      const isVoid = r.estatus === 'reversed' || r.voucher_type === 'Reversal'
      return {
        id: manual ? r.ct_id : r.entry_id, entry_id: r.entry_id, txn_code: r.txn_code, txn_date: r.txn_date, type: r.type, amount: r.amount, description: r.description,
        category: r.category || r.counter || '', customer_id: r.ct_customer ?? r.customer_id, customer_name: r.customer_name, reference: r.reference || '',
        source: manual ? 'manual' : r.source_type === 'payment' ? 'payment' : 'system', voucher_type: r.voucher_type, status: isVoid ? 'void' : 'valid', void_reason: r.void_reason || (isVoid ? 'Reversed' : null),
        counter: r.counter, counter_ledger_id: r.ct_counter,
      }
    })
  }
  const bookList = (ledgerId: number, p: any) => {
    if (!isCashOrBank(ledgerId)) fail('Select a cash or bank account')
    const led = get('SELECT * FROM ledgers WHERE id=?', ledgerId)!
    const rows = bookRows(ledgerId, p)
    const tot = get<{ dr: number; cr: number }>(
      `SELECT COALESCE(SUM(jl.debit),0) dr, COALESCE(SUM(jl.credit),0) cr FROM journal_lines jl JOIN journal_entries e ON e.id=jl.entry_id WHERE jl.ledger_id=? AND e.status='valid' AND e.voucher_type<>'Reversal'`, ledgerId)!
    const opening = led.opening_side === 'Dr' ? led.opening_balance : -led.opening_balance
    const sel = rows.filter((r) => r.status === 'valid').reduce((a, r) => ({ credits: a.credits + (r.type === 'PLUS' ? r.amount : 0), debits: a.debits + (r.type === 'MINUS' ? r.amount : 0) }), { credits: 0, debits: 0 })
    return { rows, opening_balance: opening, total_credits: tot.dr, total_debits: tot.cr, balance: opening + tot.dr - tot.cr, filtered: sel, account: { id: led.id, name: led.name } }
  }
  h['cash:list'] = (p) => bookList(p?.account_id ?? sys('cash'), p)
  h['bank:book'] = (p) => bookList(p.account_id ?? fail('Select a bank account'), p)

  h['cash:save'] = (p) => {
    const type = p.type
    if (type !== 'PLUS' && type !== 'MINUS') fail('Select Plus or Minus')
    const amount = paise(p.amount, 'Amount')
    const date = reqDate(p.txn_date, 'Date')
    const description = str(p.description, 'Description', { max: 200 })
    const category = str(p.category, 'Category', { required: false, max: 60 })
    const reference = str(p.reference, 'Payment reference', { required: false, max: 80 })
    const customer_id = p.customer_id || null
    if (customer_id) get('SELECT id FROM customers WHERE id=?', customer_id) ?? fail('Linked customer not found')
    const account = p.account_id ?? sys('cash')
    if (!isCashOrBank(account)) fail('Select a cash or bank account')
    const counter = p.counter_ledger_id ?? (type === 'PLUS' ? sys('otherIncome') : sys('expenses'))
    if (counter === account) fail('The other account must be different from the cash/bank account')
    if (counter === sys('receivables')) fail('Customer EMI receipts must be recorded from the Payments screen so the EMI schedule stays correct')
    const token = typeof p.client_token === 'string' && p.client_token ? p.client_token.slice(0, 64) : null
    const mkLines = (ct: number | null) => type === 'PLUS'
      ? [{ ledger_id: account, debit: amount, customer_id: ct }, { ledger_id: counter, credit: amount, customer_id: ct }]
      : [{ ledger_id: counter, debit: amount, customer_id: ct }, { ledger_id: account, credit: amount, customer_id: ct }]
    return tx(() => {
      if (p.id) {
        const cur = get('SELECT * FROM cash_transactions WHERE id=?', p.id) ?? fail('Transaction not found')
        if (cur.source === 'payment') fail('This entry was created automatically from an EMI payment. Void the payment to correct it.')
        if (cur.status === 'void') fail('A voided entry cannot be edited')
        run(`UPDATE cash_transactions SET txn_date=?, type=?, amount=?, description=?, category=?, customer_id=?, reference=?, account_ledger_id=?, counter_ledger_id=?, updated_at=datetime('now') WHERE id=?`, date, type, amount, description, category, customer_id, reference, account, counter, cur.id)
        const en = get(`SELECT id FROM journal_entries WHERE source_type='cash_txn' AND source_id=?`, cur.id)
        if (en) acc.rewrite(en.id, { date, narration: description, lines: mkLines(customer_id) })
        else acc.post({ date, type: 'Cash', narration: description, source: { type: 'cash_txn', id: cur.id }, lines: mkLines(customer_id) })
        return { id: cur.id }
      }
      if (token) {
        const ex = get('SELECT id FROM cash_transactions WHERE client_token=?', token)
        if (ex) return { id: ex.id, duplicate: true }
      }
      const dup = get(`SELECT txn_code FROM cash_transactions WHERE txn_date=? AND type=? AND amount=? AND description=? COLLATE NOCASE AND account_ledger_id=? AND status='valid'`, date, type, amount, description, account)
      if (dup && !p.confirmDuplicate) fail(`CONFIRM:An identical entry already exists (${dup.txn_code}). Add it again?`)
      const r = run(`INSERT INTO cash_transactions(txn_date,type,amount,description,category,customer_id,reference,client_token,account_ledger_id,counter_ledger_id) VALUES(?,?,?,?,?,?,?,?,?,?)`, date, type, amount, description, category, customer_id, reference, token, account, counter)
      const id = Number(r.lastInsertRowid)
      run('UPDATE cash_transactions SET txn_code=? WHERE id=?', 'TXN-' + pad(id, 6), id)
      acc.post({ date, type: 'Cash', narration: description, source: { type: 'cash_txn', id }, lines: mkLines(customer_id) })
      return { id }
    })
  }
  h['cash:void'] = (p) => {
    const reason = str(p.reason, 'Reason', { max: 300 })
    return tx(() => {
      const cur = get('SELECT * FROM cash_transactions WHERE id=?', p.id) ?? fail('Transaction not found')
      if (cur.source === 'payment') fail('This entry belongs to an EMI payment. Void the payment instead.')
      if (cur.status === 'void') fail('Already voided')
      run(`UPDATE cash_transactions SET status='void', void_reason=?, updated_at=datetime('now') WHERE id=?`, reason, p.id)
      acc.reverseBySource('cash_txn', p.id, reason)
      acc.audit('cash_txn', p.id, 'void', { amount: cur.amount, description: cur.description }, null, reason)
      return { ok: true }
    })
  }

  // ===== Financier transactions (v11): Transactions → Other Transaction and Settlement Entry =====
  // Each entry is stored once in financier_txns and posted once (source fin_txn) in the double-entry books:
  //   Credit (money received for the financier):  Dr Cash / bank account      Cr Financier Accounts
  //   Debit  (money paid out for the financier):  Dr Financier Accounts       Cr Cash / bank account
  // A settlement is always a Credit. The same client_token returns the entry already saved, so a repeated Save or a
  // retry after an interrupted save never stores or posts it twice.
  const FIN_KIND = { other: { prefix: 'OT-', voucher: 'Other Transaction', label: 'transaction' }, settlement: { prefix: 'ST-', voucher: 'Settlement', label: 'settlement' } } as const
  const finSave = (kind: keyof typeof FIN_KIND, p: any) => {
    const description = str(p.description, kind === 'other' ? 'Transaction details' : 'Narration', { required: kind === 'other', max: 200 })
    const amount = paise(p.amount, kind === 'other' ? 'Amount' : 'Settlement amount')
    const date = reqDate(p.txn_date ?? today(), 'Transaction date')
    if (date > today()) fail('Transaction date cannot be in the future')
    const direction = kind === 'settlement' ? 'Credit' : p.direction
    if (direction !== 'Credit' && direction !== 'Debit') fail('Select Credit or Debit')
    const mode = str(p.mode, 'Payment mode')
    if (!(PAYMENT_MODES as readonly string[]).includes(mode)) fail('Invalid payment mode')
    // Other Transaction: as in EMI Receipt, Cash goes to the cash book and every other mode through a bank account.
    // Settlement: chosen separately as Cash / By Account.
    const account = kind === 'other' ? (mode === 'Cash' ? 'Cash' : 'By Account') : p.account
    if (account !== 'Cash' && account !== 'By Account') fail('Select Cash or By Account')
    const agentId = Number(p.agent_id)
    if (!Number.isInteger(agentId) || agentId <= 0) fail('Select the financier')
    const ag = get('SELECT id, name, status FROM agents WHERE id=?', agentId) ?? fail('Financier not found')
    if (ag.status !== 'active') fail('The selected financier is inactive')
    let veh: Row | undefined
    if (kind === 'settlement') {
      const vid = Number(p.vehicle_id)
      if (!Number.isInteger(vid) || vid <= 0) fail('Select the vehicle number')
      veh = get(`SELECT v.id, v.reg_no, v.customer_id,
          (SELECT a.id FROM finance_agreements a WHERE a.vehicle_id=v.id ORDER BY CASE WHEN a.status IN ('Active','Defaulted') THEN 0 ELSE 1 END, a.id DESC LIMIT 1) agreement_id
        FROM vehicles v WHERE v.id=?`, vid) ?? fail('Vehicle not found')
    }
    const token = typeof p.client_token === 'string' && p.client_token ? p.client_token.slice(0, 64) : null
    const txn_ref = str(p.txn_ref, 'Transaction reference', { required: false, max: 80 })
    return tx(() => {
      if (token) {
        const ex = get('SELECT id, ref_no FROM financier_txns WHERE client_token=?', token)
        if (ex) return { id: ex.id, ref_no: ex.ref_no, duplicate: true }
      }
      if (txn_ref) {
        const same = get(`SELECT ref_no FROM financier_txns WHERE mode=? AND txn_ref=? AND status='valid'`, mode, txn_ref)
        if (same) fail(`This ${mode} transaction reference is already recorded on ${same.ref_no}`)
      }
      let moneyLedger = sys('cash'), bankId: number | null = null
      if (account === 'By Account') {
        if (!p.bank_account_id) fail('Select the bank account')
        const b = get('SELECT * FROM bank_accounts WHERE id=?', Number(p.bank_account_id)) ?? fail('Bank account not found')
        if (b.status !== 'active') fail('The selected bank account is inactive')
        moneyLedger = b.ledger_id; bankId = b.id
      }
      const dup = get(`SELECT ref_no FROM financier_txns WHERE kind=? AND agent_id=? AND txn_date=? AND amount=? AND direction=? AND COALESCE(vehicle_id,0)=? AND status='valid'`, kind, agentId, date, amount, direction, veh?.id ?? 0)
      if (dup && !p.confirmDuplicate) fail(`CONFIRM:A ${FIN_KIND[kind].label} with the same financier, date and amount was already saved (${dup.ref_no}). Save it again?`)
      const r = run(`INSERT INTO financier_txns(kind,txn_date,agent_id,direction,amount,mode,account,bank_account_id,vehicle_id,customer_id,agreement_id,description,client_token,txn_ref) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        kind, date, agentId, direction, amount, mode, account, bankId, veh?.id ?? null, veh?.customer_id ?? null, veh?.agreement_id ?? null, description, token, txn_ref)
      const id = Number(r.lastInsertRowid)
      // each kind has its own series (OT-000001…, ST-000001…); rows are never deleted, so the count is the serial
      const ref = FIN_KIND[kind].prefix + pad(get<{ n: number }>('SELECT COUNT(*) n FROM financier_txns WHERE kind=? AND id<=?', kind, id)!.n, 6)
      run('UPDATE financier_txns SET ref_no=? WHERE id=?', ref, id)
      const narration = kind === 'other' ? `${ref} ${ag.name} - ${description}` : `Settlement ${ref} - ${veh!.reg_no} - ${ag.name}${description ? ' - ' + description : ''}`
      const ct = veh?.customer_id ?? null
      const lines = direction === 'Credit'
        ? [{ ledger_id: moneyLedger, debit: amount, customer_id: ct }, { ledger_id: sys('financiers'), credit: amount, customer_id: ct }]
        : [{ ledger_id: sys('financiers'), debit: amount, customer_id: ct }, { ledger_id: moneyLedger, credit: amount, customer_id: ct }]
      acc.post({ date, type: FIN_KIND[kind].voucher, narration, source: { type: 'fin_txn', id }, lines })
      acc.audit('fin_txn', id, 'create', null, { ref_no: ref, kind, direction, amount, agent_id: agentId, vehicle_id: veh?.id ?? null })
      return { id, ref_no: ref }
    })
  }
  h['fintxn:saveOther'] = (p) => finSave('other', p)
  h['fintxn:saveSettlement'] = (p) => finSave('settlement', p)
  h['fintxn:list'] = (p) => {
    const kind = p?.kind === 'settlement' ? 'settlement' : 'other'
    return all(`SELECT t.*, ag.name agent_name, ag.company agent_company, v.reg_no, c.name customer_name, bl.name bank_name
      FROM financier_txns t JOIN agents ag ON ag.id=t.agent_id LEFT JOIN vehicles v ON v.id=t.vehicle_id LEFT JOIN customers c ON c.id=t.customer_id
      LEFT JOIN bank_accounts b ON b.id=t.bank_account_id LEFT JOIN ledgers bl ON bl.id=b.ledger_id
      WHERE t.kind=? ORDER BY t.txn_date DESC, t.id DESC LIMIT ?`, kind, Math.min(Number(p?.limit) || 20, 500))
  }

  /** Reports → Financial Ledger: one financier's account over a period, read from the stored records (nothing is
   *  copied). Credits: customer receipts on the financier's agreements, settlements, Other Transactions marked
   *  Credit. Debits: finance disbursed on the financier's agreements and Other Transactions marked Debit.
   *  Balance = credits - debits (a positive balance is a Cr balance). Voided receipts and reversed disbursements
   *  are left out; each record comes from exactly one source, so nothing can appear twice. */
  h['financier:ledger'] = (p) => {
    const agentId = Number(p?.agent_id)
    if (!Number.isInteger(agentId) || agentId <= 0) fail('Select the financier')
    const ag = get('SELECT id, agent_code, name, company, mobile FROM agents WHERE id=?', agentId) ?? fail('Financier not found')
    const from = reqDate(p.from, 'From date'), to = reqDate(p.to, 'To date')
    if (from > to) fail('From date must not be after To date')
    const fileLbl = `CASE WHEN a.file_no IS NOT NULL THEN 'MK ' || substr('0000' || a.file_no, -4) ELSE a.agreement_no END`
    // every row: src, src_id, date, type, ref_no, description, debit, credit, customer_name, reg_no, mode, bank_name, txn_ref
    const cash = sys('cash'), suspense = sys('suspense')
    const rows = all(
      `SELECT * FROM (
        SELECT 'receipt' src, p.id src_id, p.payment_date date, 'Customer Receipt' type, p.receipt_no ref_no,
          'EMI receipt - ' || c.name || ' · ' || v.reg_no || ' · ' || ${fileLbl} description, 0 debit, p.amount credit,
          c.name customer_name, v.reg_no, p.mode, COALESCE(bl.name,'') bank_name, p.txn_ref, ${fileLbl} file_lbl, '' kind, '' note
        FROM payments p JOIN finance_agreements a ON a.id=p.agreement_id JOIN customers c ON c.id=p.customer_id JOIN vehicles v ON v.id=p.vehicle_id
          LEFT JOIN bank_accounts b ON b.id=p.bank_account_id LEFT JOIN ledgers bl ON bl.id=b.ledger_id
        WHERE COALESCE(p.agent_id, a.agent_id)=? AND p.status='valid'
        UNION ALL
        SELECT 'disbursement', d.id, d.entry_date, 'Finance Disbursement', ${fileLbl},
          'Finance disbursed - ' || c.name || ' · ' || v.reg_no, d.amount, 0, c.name, v.reg_no,
          CASE d.lid WHEN ${cash} THEN 'Cash' WHEN ${suspense} THEN 'Not recorded' ELSE 'Bank Account' END,
          CASE WHEN d.lid IN (${cash}, ${suspense}) THEN '' ELSE lg.name END, '', ${fileLbl}, '', ''
        FROM (SELECT e.id, e.entry_date, e.source_id, SUM(l.credit) amount, MAX(l.ledger_id) lid
              FROM journal_entries e JOIN journal_lines l ON l.entry_id=e.id
              WHERE e.source_type LIKE 'agreement%' AND e.voucher_type='Disbursement' AND e.status='valid' AND l.credit>0 AND l.ledger_id<>?
              GROUP BY e.id) d
          JOIN finance_agreements a ON a.id=d.source_id JOIN customers c ON c.id=a.customer_id JOIN vehicles v ON v.id=a.vehicle_id JOIN ledgers lg ON lg.id=d.lid
        WHERE a.agent_id=?
        UNION ALL
        SELECT 'fin_txn', t.id, t.txn_date, CASE WHEN t.kind='settlement' THEN 'Settlement' ELSE 'Other Transaction' END, t.ref_no,
          CASE WHEN t.kind='settlement' THEN 'Settlement - ' || COALESCE(v.reg_no,'') || COALESCE(' · ' || c.name,'') || CASE WHEN t.description<>'' THEN ' - ' || t.description ELSE '' END ELSE t.description END,
          CASE WHEN t.direction='Debit' THEN t.amount ELSE 0 END, CASE WHEN t.direction='Credit' THEN t.amount ELSE 0 END,
          COALESCE(c.name,''), COALESCE(v.reg_no,''), t.mode, COALESCE(bl.name,''), t.txn_ref, CASE WHEN a.id IS NULL THEN '' ELSE ${fileLbl} END, t.kind, t.description
        FROM financier_txns t LEFT JOIN vehicles v ON v.id=t.vehicle_id LEFT JOIN customers c ON c.id=t.customer_id LEFT JOIN finance_agreements a ON a.id=t.agreement_id
          LEFT JOIN bank_accounts b ON b.id=t.bank_account_id LEFT JOIN ledgers bl ON bl.id=b.ledger_id
        WHERE t.agent_id=? AND t.status='valid'
      ) ORDER BY date, CASE src WHEN 'disbursement' THEN 0 WHEN 'receipt' THEN 1 ELSE 2 END, src_id`,
      agentId, sys('charges'), agentId, agentId)
    const opening = rows.filter((r) => r.date < from).reduce((s, r) => s + r.credit - r.debit, 0)
    // register remark: what the entry is, then its own number, the agreement's file number and the payment reference
    const remark = (r: Row) => {
      const ref = r.txn_ref ? `Ref ${r.txn_ref}` : ''
      const mode = r.mode === 'Bank' ? 'Bank Account' : r.mode // receipts saved before v12 stored 'Bank'
      const parts =
        r.src === 'receipt' ? ['EMI Receipt', r.ref_no, r.file_lbl, mode, ref]
        : r.src === 'disbursement' ? ['Finance Disbursement', r.file_lbl, r.customer_name]
        : r.kind === 'settlement' ? ['Settlement', r.ref_no, r.file_lbl, mode, ref, r.note]
        : [r.credit > 0 ? 'Other Credit' : 'Other Debit', r.ref_no, r.note, mode, ref]
      return parts.filter(Boolean).join(' · ')
    }
    let bal = opening
    const entries: Row[] = rows.filter((r) => r.date >= from && r.date <= to).map((r) => ({ ...r, remarks: remark(r), balance: (bal += r.credit - r.debit) }))
    const sum = (f: (r: Row) => boolean, k: 'debit' | 'credit') => entries.filter(f).reduce((s, r) => s + r[k], 0)
    const total_receipts = sum((r) => r.type === 'Customer Receipt', 'credit')
    const total_settlements = sum((r) => r.type === 'Settlement', 'credit')
    const other_credits = sum((r) => r.type === 'Other Transaction', 'credit')
    const total_credit = sum(() => true, 'credit'), total_debit = sum(() => true, 'debit')
    return {
      financier: ag, from, to, opening, entries, total_receipts, total_settlements, other_credits, total_credit, total_debit,
      closing: opening + total_credit - total_debit, settings: settingsAll(), info: companyInfo(),
    }
  }

  // ===== Ledger groups, ledgers, bank accounts =====
  h['groups:list'] = () => all(`SELECT g.*, p.name parent_name, (SELECT COUNT(*) FROM ledgers l WHERE l.group_id=g.id) ledgers FROM ledger_groups g LEFT JOIN ledger_groups p ON p.id=g.parent_id ORDER BY g.nature, g.name`)
  h['groups:save'] = (p) => {
    const name = str(p.name, 'Group name', { max: 80 })
    const nature = str(p.nature, 'Nature')
    if (!['Asset', 'Liability', 'Equity', 'Income', 'Expense'].includes(nature)) fail('Invalid nature')
    const parent = p.parent_id ? Number(p.parent_id) : null
    if (parent) { const pg = get('SELECT nature FROM ledger_groups WHERE id=?', parent) ?? fail('Parent group not found'); if (pg!.nature !== nature) fail('A sub-group must have the same nature as its parent') }
    if (get('SELECT id FROM ledger_groups WHERE name=? COLLATE NOCASE AND id<>?', name, p.id ?? 0)) fail('A group with this name already exists')
    if (p.id) {
      const g = get('SELECT * FROM ledger_groups WHERE id=?', p.id) ?? fail('Group not found')
      if (g.system && (g.name !== name || g.nature !== nature)) fail('System groups cannot be renamed or changed')
      if (!g.system && g.nature !== nature && get('SELECT 1 x FROM ledgers WHERE group_id=?', p.id)) fail('The nature cannot be changed while the group has ledgers')
      if (parent === p.id) fail('A group cannot be its own parent')
      run('UPDATE ledger_groups SET name=?, nature=?, parent_id=? WHERE id=?', name, nature, parent, p.id)
      return { id: p.id }
    }
    return { id: Number(run('INSERT INTO ledger_groups(name,nature,parent_id) VALUES(?,?,?)', name, nature, parent).lastInsertRowid) }
  }
  h['ledgers:list'] = (p) => {
    const asOf = today()
    const bal = new Map(acc.ledgerBalances(asOf).map((r) => [r.id, r]))
    const q = str(p?.search, 'search', { required: false }).toLowerCase()
    return all(`SELECT l.*, g.name group_name, g.nature FROM ledgers l JOIN ledger_groups g ON g.id=l.group_id ORDER BY g.nature, g.name, l.name`)
      .filter((l) => (p?.includeInactive || l.status === 'active') && (!p?.groupId || l.group_id === p.groupId) && (!q || l.name.toLowerCase().includes(q)))
      .map((l) => ({ ...l, balance: bal.get(l.id)?.net ?? 0 }))
  }
  h['ledgers:save'] = (p) => {
    const name = str(p.name, 'Ledger name', { max: 100 })
    const group_id = Number(p.group_id)
    const grp = get('SELECT * FROM ledger_groups WHERE id=?', group_id) ?? fail('Select a ledger group')
    const side = p.opening_side === 'Cr' ? 'Cr' : 'Dr'
    const opening = paise(p.opening_balance ?? 0, 'Opening balance', { min: 0 })
    if (get('SELECT id FROM ledgers WHERE name=? COLLATE NOCASE AND id<>?', name, p.id ?? 0)) fail('A ledger with this name already exists')
    return tx(() => {
      if (p.id) {
        const l = get('SELECT * FROM ledgers WHERE id=?', p.id) ?? fail('Ledger not found')
        if (l.system && (l.name !== name || l.group_id !== group_id)) fail('System ledgers cannot be renamed or moved')
        if (l.opening_balance !== opening || l.opening_side !== side) acc.audit('ledger', l.id, 'opening_balance', { amount: l.opening_balance, side: l.opening_side }, { amount: opening, side })
        run('UPDATE ledgers SET name=?, group_id=?, opening_balance=?, opening_side=?, notes=? WHERE id=?', name, group_id, opening, side, str(p.notes, 'Notes', { required: false, max: 300 }), l.id)
        return { id: l.id }
      }
      if (grp!.name === 'Cash-in-Hand' || grp!.name === 'Bank Accounts') fail('Create bank accounts under Accounts → Bank Accounts')
      const r = run('INSERT INTO ledgers(name,group_id,opening_balance,opening_side,notes) VALUES(?,?,?,?,?)', name, group_id, opening, side, str(p.notes, 'Notes', { required: false, max: 300 }))
      const id = Number(r.lastInsertRowid)
      run('UPDATE ledgers SET ledger_code=? WHERE id=?', 'LDG-' + pad(id, 4), id)
      return { id }
    })
  }
  h['ledgers:setStatus'] = (p) => {
    const l = get('SELECT * FROM ledgers WHERE id=?', p.id) ?? fail('Ledger not found')
    if (!p.active) {
      if (l.system) fail('System ledgers cannot be deactivated')
      const bal = acc.ledgerBalances(today()).find((r) => r.id === l.id)
      if (bal && bal.net !== 0) fail('A ledger with a balance cannot be deactivated')
    }
    run('UPDATE ledgers SET status=? WHERE id=?', p.active ? 'active' : 'inactive', p.id)
    return { ok: true }
  }
  h['bank:list'] = (p) => {
    const bal = new Map(acc.ledgerBalances(today()).map((r) => [r.id, r]))
    return all(`SELECT b.*, l.name, l.opening_balance, l.opening_side, l.ledger_code FROM bank_accounts b JOIN ledgers l ON l.id=b.ledger_id ORDER BY b.id`)
      .filter((b) => p?.includeInactive || b.status === 'active').map((b) => ({ ...b, balance: bal.get(b.ledger_id)?.net ?? 0 }))
  }
  h['bank:save'] = (p) => {
    const name = str(p.name, 'Account name', { max: 100 })
    const opening = paise(p.opening_balance ?? 0, 'Opening balance', { min: 0 })
    const side = p.opening_side === 'Cr' ? 'Cr' : 'Dr'
    const extra = { bank_name: str(p.bank_name, 'Bank name', { required: false, max: 80 }), account_no: str(p.account_no, 'Account number', { required: false, max: 30 }), ifsc: str(p.ifsc, 'IFSC', { required: false, max: 15 }).toUpperCase(), branch: str(p.branch, 'Branch', { required: false, max: 80 }) }
    return tx(() => {
      if (get('SELECT id FROM ledgers WHERE name=? COLLATE NOCASE AND id<>?', name, p.id ? (get('SELECT ledger_id FROM bank_accounts WHERE id=?', p.id)?.ledger_id ?? 0) : 0)) fail('An account with this name already exists')
      if (p.id) {
        const b = get('SELECT * FROM bank_accounts WHERE id=?', p.id) ?? fail('Bank account not found')
        const l = get('SELECT * FROM ledgers WHERE id=?', b.ledger_id)!
        if (l.opening_balance !== opening || l.opening_side !== side) acc.audit('ledger', l.id, 'opening_balance', { amount: l.opening_balance, side: l.opening_side }, { amount: opening, side })
        run('UPDATE ledgers SET name=?, opening_balance=?, opening_side=? WHERE id=?', name, opening, side, b.ledger_id)
        run('UPDATE bank_accounts SET bank_name=?, account_no=?, ifsc=?, branch=? WHERE id=?', extra.bank_name, extra.account_no, extra.ifsc, extra.branch, b.id)
        return { id: b.id }
      }
      const gid = get<{ id: number }>(`SELECT id FROM ledger_groups WHERE name='Bank Accounts'`)!.id
      const lr = run('INSERT INTO ledgers(name,group_id,opening_balance,opening_side) VALUES(?,?,?,?)', name, gid, opening, side)
      run('UPDATE ledgers SET ledger_code=? WHERE id=?', 'LDG-' + pad(Number(lr.lastInsertRowid), 4), lr.lastInsertRowid)
      const br = run('INSERT INTO bank_accounts(ledger_id,bank_name,account_no,ifsc,branch) VALUES(?,?,?,?,?)', lr.lastInsertRowid, extra.bank_name, extra.account_no, extra.ifsc, extra.branch)
      return { id: Number(br.lastInsertRowid) }
    })
  }
  h['bank:setStatus'] = (p) => {
    const b = get('SELECT * FROM bank_accounts WHERE id=?', p.id) ?? fail('Bank account not found')
    if (!p.active) {
      const bal = acc.ledgerBalances(today()).find((r) => r.id === b.ledger_id)
      if (bal && bal.net !== 0) fail('A bank account with a balance cannot be deactivated. Transfer the balance out first.')
      if (get(`SELECT COUNT(*) n FROM bank_accounts WHERE status='active'`)!.n <= 1) fail('At least one bank account must stay active')
    }
    run('UPDATE bank_accounts SET status=? WHERE id=?', p.active ? 'active' : 'inactive', p.id)
    run('UPDATE ledgers SET status=? WHERE id=?', p.active ? 'active' : 'inactive', b.ledger_id)
    return { ok: true }
  }
  h['transfer:save'] = (p) => {
    const from = Number(p.from_ledger_id), to = Number(p.to_ledger_id)
    if (!isCashOrBank(from) || !isCashOrBank(to)) fail('Transfers are between cash and bank accounts')
    if (from === to) fail('Choose two different accounts')
    const amount = paise(p.amount, 'Amount')
    const date = reqDate(p.date, 'Date')
    const narration = str(p.narration || 'Account transfer', 'Narration', { max: 200 })
    return tx(() => {
      const dup = get(`SELECT e.entry_no FROM journal_entries e JOIN journal_lines a ON a.entry_id=e.id AND a.ledger_id=? AND a.credit=? JOIN journal_lines b ON b.entry_id=e.id AND b.ledger_id=? AND b.debit=? WHERE e.voucher_type='Transfer' AND e.entry_date=? AND e.status='valid'`, from, amount, to, amount, date)
      if (dup && !p.confirmDuplicate) fail(`CONFIRM:An identical transfer already exists (${dup.entry_no}). Add it again?`)
      return { id: acc.post({ date, type: 'Transfer', narration, lines: [{ ledger_id: to, debit: amount }, { ledger_id: from, credit: amount }] }) }
    })
  }

  // ===== Journal entries =====
  h['journal:list'] = (p) => {
    const params: any[] = []
    let where = 'WHERE 1=1'
    if (p?.from) { where += ' AND e.entry_date>=?'; params.push(p.from) }
    if (p?.to) { where += ' AND e.entry_date<=?'; params.push(p.to) }
    if (p?.type) { where += ' AND e.voucher_type=?'; params.push(p.type) }
    if (!p?.includeReversed) where += ` AND e.status='valid' AND e.voucher_type<>'Reversal'`
    const q = str(p?.search, 'search', { required: false })
    if (q) { where += ` AND (e.narration LIKE ? ESCAPE '\\' OR e.entry_no LIKE ? ESCAPE '\\')`; params.push(like(q), like(q)) }
    return all(
      `SELECT e.*, (SELECT SUM(debit) FROM journal_lines WHERE entry_id=e.id) amount,
        (SELECT group_concat(l.name, ', ') FROM (SELECT DISTINCT l.name FROM journal_lines jl JOIN ledgers l ON l.id=jl.ledger_id WHERE jl.entry_id=e.id AND jl.debit>0) l) debit_ledgers,
        (SELECT group_concat(l.name, ', ') FROM (SELECT DISTINCT l.name FROM journal_lines jl JOIN ledgers l ON l.id=jl.ledger_id WHERE jl.entry_id=e.id AND jl.credit>0) l) credit_ledgers
       FROM journal_entries e ${where} ORDER BY e.entry_date DESC, e.id DESC LIMIT 2000`, ...params)
  }
  h['journal:get'] = (p) => {
    const e = get('SELECT * FROM journal_entries WHERE id=?', p.id) ?? fail('Entry not found')
    const lines = all(`SELECT jl.*, l.name ledger_name, c.name customer_name FROM journal_lines jl JOIN ledgers l ON l.id=jl.ledger_id LEFT JOIN customers c ON c.id=jl.customer_id WHERE jl.entry_id=? ORDER BY jl.id`, p.id)
    return { entry: e, lines }
  }
  const cleanJournal = (p: any) => {
    const lines = (Array.isArray(p.lines) ? p.lines : []).filter((l: any) => l && (l.debit || l.credit)).map((l: any) => ({ ledger_id: Number(l.ledger_id), debit: l.debit ? paise(l.debit, 'Debit') : 0, credit: l.credit ? paise(l.credit, 'Credit') : 0, narration: str(l.narration, 'Line narration', { required: false, max: 200 }) }))
    if (lines.some((l: any) => l.ledger_id === sys('receivables'))) fail('The Customer Receivables ledger can only change through agreements, payments and late fees, so EMI balances stay correct')
    return { date: reqDate(p.date, 'Date'), narration: str(p.narration, 'Narration', { max: 300 }), lines }
  }
  h['journal:save'] = (p) => {
    const j = cleanJournal(p)
    return tx(() => {
      if (p.id) {
        const e = get('SELECT * FROM journal_entries WHERE id=?', p.id) ?? fail('Entry not found')
        if (e.voucher_type !== 'Journal') fail('Only manual journal vouchers can be edited here')
        acc.rewrite(e.id, j)
        return { id: e.id }
      }
      const sig = JSON.stringify(j.lines.map((l: any) => [l.ledger_id, l.debit, l.credit]))
      const dup = all(`SELECT e.id, e.entry_no FROM journal_entries e WHERE e.voucher_type='Journal' AND e.status='valid' AND e.entry_date=? AND e.narration=?`, j.date, j.narration)
        .find((e) => JSON.stringify(all('SELECT ledger_id,debit,credit FROM journal_lines WHERE entry_id=? ORDER BY id', e.id).map((l) => [l.ledger_id, l.debit, l.credit])) === sig)
      if (dup && !p.confirmDuplicate) fail(`CONFIRM:An identical journal entry already exists (${dup.entry_no}). Add it again?`)
      return { id: acc.post({ date: j.date, type: 'Journal', narration: j.narration, lines: j.lines }) }
    })
  }
  h['journal:reverse'] = (p) => {
    const reason = str(p.reason, 'Reason', { max: 300 })
    const e = get('SELECT * FROM journal_entries WHERE id=?', p.id) ?? fail('Entry not found')
    if (!['Journal', 'Transfer'].includes(e.voucher_type)) fail('This entry belongs to a payment, agreement or cash book voucher. Correct it from that screen.')
    return { id: acc.reverse(e.id, reason) }
  }

  // ===== Reports =====
  h['reports:period'] = (p) => {
    const from = reqDate(p.from, 'Start date'), to = reqDate(p.to, 'End date')
    if (from > to) fail('Start date must not be after end date')
    const ledgerId = p.account_id ?? sys('cash')
    if (!isCashOrBank(ledgerId)) fail('Select a cash or bank account')
    const s = acc.statement(ledgerId, from, to)
    const live = s.entries.filter((e) => e.status === 'valid' && e.voucher_type !== 'Reversal')
    let bal = s.opening
    const entries = live.map((e) => ({ id: e.line_id, txn_date: e.entry_date, txn_code: e.entry_no, description: e.narration, customer_name: e.customer_name, type: e.debit > 0 ? 'PLUS' : 'MINUS', amount: e.debit + e.credit, balance: (bal += e.debit - e.credit) }))
    const credits = entries.reduce((a, e) => a + (e.type === 'PLUS' ? e.amount : 0), 0), debits = entries.reduce((a, e) => a + (e.type === 'MINUS' ? e.amount : 0), 0)
    const nonCash = ledgerId === sys('cash') ? get<{ s: number }>(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE status='valid' AND mode<>'Cash' AND payment_date BETWEEN ? AND ?`, from, to)!.s : 0
    return { from, to, account: s.ledger.name, opening: s.opening, credits, debits, closing: s.opening + credits - debits, entries, non_cash_collected: nonCash, settings: settingsAll() }
  }
  h['reports:customer'] = (p) => {
    const d = h['customers:get']({ id: p.id })
    const vehicles = d.vehicles.map((v: Row) => ({ ...v, emis: v.agreement_id ? agreementEmis(v.agreement_id) : [] }))
    return { ...d, vehicles, generated_on: today(), settings: settingsAll() }
  }
  h['reports:trial'] = (p) => ({ ...acc.trialBalance(reqDate(p?.as_of ?? today(), 'Date')), settings: settingsAll() })
  h['reports:pl'] = (p) => ({ ...acc.profitLoss(p.from, p.to), settings: settingsAll() })
  h['reports:bs'] = (p) => ({ ...acc.balanceSheet(reqDate(p?.as_of ?? today(), 'Date')), settings: settingsAll() })
  h['reports:ledger'] = (p) => { acc.accrueDue(); return { ...acc.statement(Number(p.ledger_id), p.from, p.to, { customerId: p.customer_id }), settings: settingsAll() } }
  h['reports:integrity'] = () => { acc.accrueDue(); return acc.integrity() }
  h['audit:list'] = (p) => all(`SELECT * FROM audit_log ${p?.entity ? 'WHERE entity=?' : ''} ORDER BY id DESC LIMIT 500`, ...(p?.entity ? [p.entity] : []))

  // ===== Dashboard =====
  // ---- Master screens: full-record get, extra (v3) fields, group status ----
  const MASTER_TABLE: Record<string, string> = { customers: 'customers', agents: 'agents', catalogue: 'vehicle_catalogue', guarantors: 'guarantors', groups: 'ledger_groups', ledgers: 'ledgers', banks: 'bank_accounts' }
  /** extra (v3/v4) columns that hold names, numbers, PIN codes or emails: validated with the central rules */
  const EXTRA_RULES: Record<string, Record<string, [Rule, string]>> = {
    customers: { spouse_name: ['name', 'Spouse name'], emergency_contact: ['name', 'Emergency contact name'], emergency_phone: ['mobile', 'Emergency contact number'], bank_holder: ['name', 'Account holder name'] },
    guarantors: { father_name: ['name', 'Father / Spouse name'], pin_code: ['pin', 'PIN code'] },
    bank_accounts: { account_holder: ['name', 'Account holder name'] },
  }
  const EXTRA_LABEL: Record<string, string> = { pan: 'PAN', ifsc: 'IFSC', bank_ifsc: 'IFSC', dob: 'Date of birth', gst_no: 'GST number', cheque_no: 'Cheque number' }
  /** Customer Master edits only its Bank Details extras; older extra columns (type, gender, DOB, structured address,
   *  emergency contact, PAN / licence / voter / passport / GST, other details …) stay in the database untouched. */
  const CUSTOMER_EXTRAS = ['bank_name', 'bank_branch', 'bank_holder', 'bank_account', 'bank_ifsc', 'cheque_no']
  const applyExtras = (table: string, id: number, p: any) => {
    const cols = [...(V3_COLUMNS[table] ?? []), ...(V4_COLUMNS[table] ?? []), ...(V6_COLUMNS[table] ?? [])]
      .filter((c) => c !== 'status' && p[c] !== undefined && (table !== 'customers' || CUSTOMER_EXTRAS.includes(c)))
    if (!cols.length) return
    const vals = cols.map((c) => {
      const xr = EXTRA_RULES[table]?.[c]
      if (xr) return checked(xr[0], p[c], xr[1])
      let v = str(p[c], EXTRA_LABEL[c] ?? c.replace(/_/g, ' '), { required: false, max: 300 })
      if (c === 'pan' || c === 'bank_ifsc') v = v.toUpperCase()
      if (c === 'pan' && v && !/^[A-Z]{5}\d{4}[A-Z]$/.test(v)) fail('PAN must look like ABCDE1234F')
      if (c === 'bank_ifsc' && v && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(v)) fail('IFSC must look like HDFC0001234')
      if (c === 'dob' && v) reqDate(v, 'Date of birth')
      if (c === 'cheque_no' && v && !/^\d{6}$/.test(v)) fail('Cheque number must contain exactly 6 digits.')
      if (c === 'summary_detail' && v && !['Summary', 'Detail'].includes(v)) fail('Classification must be Summary or Detail')
      return v
    })
    run(`UPDATE ${table} SET ${cols.map((c) => c + '=?').join(', ')} WHERE id=?`, ...vals, id)
  }
  h['master:get'] = (p) => {
    const t = MASTER_TABLE[p?.kind] ?? fail('Unknown master')
    if (p.kind === 'banks') return get(`SELECT b.*, l.name, l.opening_balance, l.opening_side, l.ledger_code FROM bank_accounts b JOIN ledgers l ON l.id=b.ledger_id WHERE b.id=?`, p.id) ?? fail('Record not found')
    return hideHash(get(`SELECT * FROM ${t} WHERE id=?`, p.id) ?? fail('Record not found'))
  }
  h['groups:setStatus'] = (p) => {
    const g = get('SELECT * FROM ledger_groups WHERE id=?', p.id) ?? fail('Group not found')
    if (!p.active) {
      if (g.system) fail('System groups cannot be deactivated')
      if (get(`SELECT 1 x FROM ledgers WHERE group_id=? AND status='active'`, g.id)) fail('This group still has active ledgers. Deactivate or move them first.')
      if (get(`SELECT 1 x FROM ledger_groups WHERE parent_id=? AND status='active'`, g.id)) fail('This group still has active sub-groups.')
    }
    run('UPDATE ledger_groups SET status=? WHERE id=?', p.active ? 'active' : 'inactive', g.id)
    acc.audit('ledger_group', g.id, p.active ? 'activate' : 'deactivate', { status: g.status }, null)
    return { ok: true }
  }
  // ---- Masters landing page: live record counts + guarantor master ----
  h['masters:summary'] = () => {
    const n = (sql: string) => (get(sql) as Row).n as number
    return {
      customers: { total: n(`SELECT COUNT(*) n FROM customers`), active: n(`SELECT COUNT(*) n FROM customers WHERE status='active'`) },
      catalogue: { total: n(`SELECT COUNT(*) n FROM vehicle_catalogue`), active: n(`SELECT COUNT(*) n FROM vehicle_catalogue WHERE status='active'`) },
      agreements: { total: n(`SELECT COUNT(*) n FROM finance_agreements`), active: n(`SELECT COUNT(*) n FROM finance_agreements WHERE status IN ('Active','Defaulted')`) },
      agents: { total: n(`SELECT COUNT(*) n FROM agents`), active: n(`SELECT COUNT(*) n FROM agents WHERE status='active'`) },
      guarantors: { total: n(`SELECT COUNT(*) n FROM guarantors`), active: n(`SELECT COUNT(*) n FROM guarantors`) },
      banks: { total: n(`SELECT COUNT(*) n FROM bank_accounts`), active: n(`SELECT COUNT(*) n FROM bank_accounts WHERE status='active'`) },
      groups: { total: n(`SELECT COUNT(*) n FROM ledger_groups`), active: n(`SELECT COUNT(*) n FROM ledger_groups WHERE status='active'`) },
      ledgers: { total: n(`SELECT COUNT(*) n FROM ledgers`), active: n(`SELECT COUNT(*) n FROM ledgers WHERE status='active'`) },
    }
  }
  h['guarantors:list'] = (p) => {
    const q = str(p?.search, 'search', { required: false })
    const params: any[] = []
    let where = 'WHERE 1=1'
    if (q) { where += ` AND (g.name LIKE ? ESCAPE '\\' OR g.mobile LIKE ? ESCAPE '\\' OR a.agreement_no LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')`; params.push(like(q), like(q), like(q), like(q)) }
    return all(`SELECT g.*, a.agreement_no, a.status agreement_status, c.name customer_name, v.reg_no FROM guarantors g JOIN finance_agreements a ON a.id=g.agreement_id JOIN customers c ON c.id=a.customer_id JOIN vehicles v ON v.id=a.vehicle_id ${where} ORDER BY a.agreement_no, g.slot`, ...params)
  }
  h['guarantors:save'] = (p) => {
    const agreement_id = Number(p?.agreement_id)
    const cur = p?.id ? (get('SELECT * FROM guarantors WHERE id=?', p.id) ?? fail('Guarantor not found')) : null
    const agr = get('SELECT id FROM finance_agreements WHERE id=?', cur ? cur.agreement_id : agreement_id) ?? fail('Select an agreement')
    const rec = {
      name: checked('name', p.name, 'Guarantor name', true), relation: str(p.relation, 'Relation', { required: false, max: 40 }),
      mobile: cleanMobile(p.mobile, 'Guarantor mobile', false), address: str(p.address, 'Guarantor address', { required: false, max: 300 }), notes: str(p.notes, 'Guarantor notes', { required: false, max: 300 }),
    }
    return tx(() => {
      if (cur) {
        run('UPDATE guarantors SET name=?, relation=?, mobile=?, address=?, notes=? WHERE id=?', rec.name, rec.relation, rec.mobile, rec.address, rec.notes, cur.id)
        acc.audit('guarantor', cur.id, 'edit', cur, rec)
        return { id: cur.id }
      }
      const used = (all('SELECT slot FROM guarantors WHERE agreement_id=?', agr.id) as Row[]).map((r) => r.slot)
      const slot = [1, 2].find((s) => !used.includes(s)) ?? fail('This agreement already has two guarantors (the maximum)')
      const id = run('INSERT INTO guarantors(agreement_id,slot,name,relation,mobile,address,notes) VALUES(?,?,?,?,?,?,?)', agr.id, slot, rec.name, rec.relation, rec.mobile, rec.address, rec.notes).lastInsertRowid
      acc.audit('guarantor', Number(id), 'create', null, { agreement_id: agr.id, ...rec })
      return { id: Number(id) }
    })
  }
  h['guarantors:remove'] = (p) => {
    const g = get('SELECT * FROM guarantors WHERE id=?', p?.id) ?? fail('Guarantor not found')
    tx(() => { run('DELETE FROM guarantors WHERE id=?', g.id); acc.audit('guarantor', g.id, 'remove', g, null, str(p?.reason, 'reason', { required: false }) || 'Removed from agreement') })
    return { ok: true }
  }
  for (const [ch, table] of [['customers:save', 'customers'], ['catalogue:save', 'vehicle_catalogue'], ['guarantors:save', 'guarantors'], ['groups:save', 'ledger_groups'], ['ledgers:save', 'ledgers'], ['bank:save', 'bank_accounts']] as const) {
    const orig = h[ch]
    if (!orig) continue
    h[ch] = (p) => tx(() => { const r = orig(p); applyExtras(table, r.id, p); return r })
  }
  h['dashboard:get'] = () => {
    acc.accrueDue()
    const t = today()
    const one = (sql: string, ...a: any[]) => (get<{ n: number }>(sql, ...a)?.n ?? 0)
    const payable = one('SELECT COALESCE(SUM(total_payable),0) n FROM finance_agreements')
    const fees = one(`SELECT COALESCE(SUM(amount),0) n FROM late_charges WHERE status='valid'`)
    const opening = one('SELECT COALESCE(SUM(opening_paid),0) n FROM emi_schedule')
    const emi = all(`SELECT x.amount_due, x.late_fee, x.paid, x.due_date FROM (${EMI_SELECT}) x JOIN finance_agreements a ON a.id=x.agreement_id JOIN vehicles v ON v.id=a.vehicle_id WHERE v.status='active'`)
    const open = emi.filter((e) => e.amount_due + e.late_fee > e.paid)
    const cash = bookList(sys('cash'), {})
    const months: { month: string; total: number }[] = []
    const now = new Date()
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1)
      const key = `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}`
      months.push({ month: key, total: one(`SELECT COALESCE(SUM(amount),0) n FROM payments WHERE status='valid' AND substr(payment_date,1,7)=?`, key) })
    }
    return {
      customers: one(`SELECT COUNT(*) n FROM customers WHERE status='active'`),
      vehicles: one(`SELECT COUNT(*) n FROM vehicles WHERE status='active'`),
      finance_issued: one('SELECT COALESCE(SUM(finance_amount),0) n FROM finance_agreements'),
      emi_collected: one(`SELECT COALESCE(SUM(amount),0) n FROM payments WHERE status='valid'`),
      outstanding: payable + fees - opening - one(`SELECT COALESCE(SUM(pa.amount),0) n FROM payment_allocations pa JOIN payments p ON p.id=pa.payment_id WHERE p.status='valid'`),
      cash_balance: cash.balance,
      pending_emis: open.filter((e) => e.due_date >= t).length,
      overdue_emis: open.filter((e) => e.due_date < t).length,
      overdue_amount: open.filter((e) => e.due_date < t).reduce((s, e) => s + e.amount_due + e.late_fee - e.paid, 0),
      recent_transactions: cash.rows.slice(0, 6),
      recent_payments: all(`SELECT p.id, p.receipt_no, p.amount, p.payment_date, p.mode, c.name customer_name, v.reg_no FROM payments p JOIN customers c ON c.id=p.customer_id JOIN vehicles v ON v.id=p.vehicle_id WHERE p.status='valid' ORDER BY p.payment_date DESC, p.id DESC LIMIT 6`),
      recent_customers: all(`SELECT id, customer_code, name, mobile, registered_on FROM customers WHERE status='active' ORDER BY id DESC LIMIT 5`),
      monthly: months,
      // ---- added for the redesigned dashboard (read-only; same records as above) ----
      today_collection: one(`SELECT COALESCE(SUM(amount),0) n FROM payments WHERE status='valid' AND payment_date=?`, t),
      today_receipts: one(`SELECT COUNT(*) n FROM payments WHERE status='valid' AND payment_date=?`, t),
      month_collection: one(`SELECT COALESCE(SUM(amount),0) n FROM payments WHERE status='valid' AND substr(payment_date,1,7)=?`, t.slice(0, 7)),
      active_agreements: one(`SELECT COUNT(*) n FROM finance_agreements a JOIN vehicles v ON v.id=a.vehicle_id WHERE v.status='active' AND a.status IN ('Active','Defaulted')`),
      pending_amount: open.filter((e) => e.due_date >= t).reduce((s, e) => s + e.amount_due + e.late_fee - e.paid, 0),
      overdue_agreements: one(`SELECT COUNT(DISTINCT x.agreement_id) n FROM (${EMI_SELECT}) x JOIN finance_agreements a ON a.id=x.agreement_id JOIN vehicles v ON v.id=a.vehicle_id
        WHERE v.status='active' AND x.due_date<? AND x.amount_due + x.late_fee > x.paid`, t),
      upcoming: all(`SELECT x.agreement_id, x.emi_no, x.due_date, x.amount_due + x.late_fee - x.paid remaining, a.file_no, a.agreement_no, c.name customer_name, v.reg_no
        FROM (${EMI_SELECT}) x JOIN finance_agreements a ON a.id=x.agreement_id JOIN vehicles v ON v.id=a.vehicle_id JOIN customers c ON c.id=a.customer_id
        WHERE v.status='active' AND x.due_date>=? AND x.due_date<=date(?, '+30 day') AND x.amount_due + x.late_fee > x.paid ORDER BY x.due_date, a.id LIMIT 8`, t, t),
      recent_agreements: all(`SELECT a.id agreement_id, a.file_no, a.agreement_no, a.agreement_date, a.finance_amount, c.name customer_name, v.reg_no, v.make_model
        FROM finance_agreements a JOIN vehicles v ON v.id=a.vehicle_id JOIN customers c ON c.id=a.customer_id ORDER BY a.id DESC LIMIT 5`),
      recent_updates: all(`SELECT l.id, l.at, l.entity, l.action,
          CASE l.entity WHEN 'customer' THEN (SELECT name FROM customers WHERE id=l.entity_id) WHEN 'agreement' THEN (SELECT agreement_no FROM finance_agreements WHERE id=l.entity_id)
            WHEN 'payment' THEN (SELECT receipt_no FROM payments WHERE id=l.entity_id) WHEN 'journal' THEN (SELECT entry_no FROM journal_entries WHERE id=l.entity_id)
            WHEN 'vehicle' THEN (SELECT reg_no FROM vehicles WHERE id=l.entity_id) WHEN 'agent' THEN (SELECT name FROM agents WHERE id=l.entity_id) ELSE NULL END label
        FROM audit_log l ORDER BY l.id DESC LIMIT 6`),
    }
  }

  // ===== Import (opening balances / existing agreements) =====
  h['import:template'] = () => {
    const sample = ['Ramesh Gowda', '9845012345', '12 Main Rd', 'Mysuru', 'KA09EQ1234', 'Honda Activa 6G', 'Two Wheeler', 'ME4JF50XXXXXXXXXX', 'JF50EXXXXXXXXX', '15-03-2024', 'AGR-OLD-001', '15-03-2024', 'Suresh', 'HDFC Bank',
      '60000', '15000', '9600', '0', '69600', '2900', '24', '05-04-2024', '5', '40600', 'Mahesh', '9845099999', '', '']
    return IMPORT_COLUMNS.join(',') + '\r\n' + sample.join(',') + '\r\n'
  }
  const importRun = (p: { csv: string; cutover_date?: string; commit?: boolean; file_name?: string }) => {
    const cutover = reqDate(p.cutover_date ?? today(), 'Cut-over date')
    const text = typeof p.csv === 'string' ? p.csv : fail('No file content received')
    const hash = createHash('sha256').update(text).digest('hex')
    if (get('SELECT imported_at FROM import_batches WHERE file_hash=?', hash)) fail('This exact file has already been imported. Importing it again would duplicate the data.')
    const grid = parseCsv(text)
    if (grid.length < 2) fail('The file has no data rows')
    const header = grid[0].map((x) => x.trim().toLowerCase().replace(/\s+/g, '_'))
    const miss = ['customer_name', 'mobile', 'vehicle_reg_no', 'finance_amount', 'emi_amount', 'emi_count', 'first_due_date'].filter((c) => !header.includes(c))
    if (miss.length) fail('Missing required column(s): ' + miss.join(', '))
    if (grid.length - 1 > 5000) fail('Too many rows (maximum 5000 per file)')
    const errors: { row: number; message: string }[] = []
    const sum = { rows: grid.length - 1, imported: 0, customers_created: 0, customers_matched: 0, agents_created: 0, vehicles: 0, finance_total: 0, payable_total: 0, paid_total: 0, outstanding_total: 0 }
    const seenReg = new Set<string>(), seenAgr = new Set<string>()
    const imported: number[] = []
    let result: any
    try {
      db.transaction(() => {
        for (let i = 1; i < grid.length; i++) {
          const rowNo = i + 1
          const cell = (k: string) => (grid[i][header.indexOf(k)] ?? '').trim()
          try {
            db.transaction(() => {
              const reg = upperId(cell('vehicle_reg_no'), 'Vehicle registration number', 20)
              if (!reg) throw new UserError('Vehicle registration number is required')
              if (seenReg.has(reg)) throw new UserError(`Registration ${reg} appears twice in this file`)
              seenReg.add(reg)
              const agrNo = upperId(cell('agreement_no'), 'Agreement number', 30)
              if (agrNo) { if (seenAgr.has(agrNo)) throw new UserError(`Agreement number ${agrNo} appears twice in this file`); seenAgr.add(agrNo) }
              const mobile = cleanMobile(cell('mobile'), 'Mobile number', true)
              const name = checked('name', cell('customer_name'), 'Customer name', true)
              let cust = get('SELECT id FROM customers WHERE mobile=? AND name=? COLLATE NOCASE AND status=\'active\'', mobile, name)
              if (cust) sum.customers_matched++
              else { cust = { id: h['customers:save']({ name, mobile, address: cell('address'), city: cell('city'), confirmDuplicate: true, fromImport: true }).id }; sum.customers_created++ }
              let agentId: number | null = null
              const agentName = cell('agent_name')
              if (agentName) {
                agentId = get<{ id: number }>('SELECT id FROM agents WHERE name=? COLLATE NOCASE', agentName)?.id ?? null
                if (!agentId) { agentId = h['agents:save']({ name: agentName, mobile: '0000000000', agent_type: 'Agent', notes: 'Created by import - please complete details', confirmDuplicate: true }).id; sum.agents_created++ }
              }
              const finance = rupeesToPaise(cell('finance_amount'), 'Finance amount')
              const interest = rupeesToPaise(cell('interest_amount'), 'Interest amount', true)
              const charges = rupeesToPaise(cell('additional_charges'), 'Additional charges', true)
              const totalCell = cell('total_payable')
              const total = totalCell ? rupeesToPaise(totalCell, 'Total payable') : finance + interest + charges
              const paidSoFar = rupeesToPaise(cell('amount_paid_so_far'), 'Amount paid so far', true)
              const firstDue = parseDateFlexible(cell('first_due_date'), 'First due date')
              const dueDay = cell('due_day') ? Number(cell('due_day')) : Number(firstDue.slice(8))
              const guarantors = [1, 2].map((n) => ({ name: cell(`guarantor${n}_name`), mobile: cell(`guarantor${n}_mobile`) }))
              const agPayload = {
                agreement_no: agrNo, agreement_date: cell('agreement_date') ? parseDateFlexible(cell('agreement_date'), 'Agreement date') : firstDue, agent_id: agentId, finance_company: cell('finance_company'),
                finance_amount: finance, down_payment: rupeesToPaise(cell('down_payment'), 'Down payment', true), interest_amount: total - finance - charges, additional_charges: charges, total_payable: total,
                emi_amount: rupeesToPaise(cell('emi_amount'), 'EMI amount'), emi_count: Number(cell('emi_count')), start_date: firstDue, due_day: dueDay, guarantors, opening: { cutover_date: cutover, paid_total: paidSoFar },
              }
              void interest
              const cat = cell('vehicle_category') || 'Two Wheeler'
              const r = h['vehicles:save']({
                customer_id: cust.id, reg_no: reg, make_model: cell('make_model') || 'Unknown', vehicle_type: cat, chassis_no: cell('chassis_no'), engine_no: cell('engine_no'),
                registration_date: cell('registration_date') ? parseDateFlexible(cell('registration_date'), 'Registration date') : undefined, agreement: agPayload,
              })
              const t = agreementTotals(r.agreement_id)
              sum.vehicles++; sum.imported++; sum.finance_total += finance; sum.payable_total += total; sum.paid_total += paidSoFar; sum.outstanding_total += t.outstanding
              imported.push(r.agreement_id)
            })()
          } catch (e: any) { errors.push({ row: rowNo, message: e instanceof UserError ? e.message : /UNIQUE/.test(e.message) ? 'Duplicate value (registration, chassis, engine or agreement number already exists)' : e.message }) }
        }
        const integrity = acc.integrity()
        const receivable = imported.length ? get<{ s: number }>(`SELECT COALESCE(SUM(debit-credit),0) s FROM journal_lines WHERE ledger_id=? AND agreement_id IN (${imported.join(',')})`, sys('receivables'))!.s : 0
        const unaccrued = imported.length ? get<{ s: number }>(`SELECT COALESCE(SUM(interest_part),0) s FROM emi_schedule WHERE accrued=0 AND agreement_id IN (${imported.join(',')})`)!.s : 0
        result = { ...sum, errors, can_commit: errors.length === 0 && sum.imported > 0 && integrity.ok, ledger_receivable: receivable, unearned_interest: unaccrued,
          reconciled: receivable + unaccrued === sum.outstanding_total, integrity_ok: integrity.ok, cutover_date: cutover }
        if (p.commit && result.can_commit && result.reconciled) {
          run('INSERT INTO import_batches(file_hash,file_name,cutover_date,rows_imported) VALUES(?,?,?,?)', hash, (p.file_name ?? '').slice(0, 200), cutover, sum.imported)
          acc.audit('import', null, 'commit', null, { file: p.file_name, rows: sum.imported, outstanding: sum.outstanding_total })
          result.committed = true
        } else throw new Rollback() // preview (or errors): nothing is kept
      })()
    } catch (e) { if (!(e instanceof Rollback)) throw e }
    return result
  }
  h['import:run'] = (p) => importRun(p)

  return { handlers: h, db, acc }
}
