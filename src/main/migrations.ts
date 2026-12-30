// Versioned schema migrations. v1 = original schema, v2 = accounting + masters expansion.
import type Database from 'better-sqlite3'
import { randomBytes } from 'node:crypto'
import { createAccounting } from './accounting'

type DB = Database.Database

export const V1_SQL = `
CREATE TABLE IF NOT EXISTS customers(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_code TEXT UNIQUE,
  name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  aadhaar_last4 TEXT,
  notes TEXT NOT NULL DEFAULT '',
  registered_on TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN('active','archived')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_cust_name ON customers(name);
CREATE INDEX IF NOT EXISTS ix_cust_mobile ON customers(mobile);

CREATE TABLE IF NOT EXISTS vehicles(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_code TEXT UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  reg_no TEXT NOT NULL,
  make_model TEXT NOT NULL,
  vehicle_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN('active','archived')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_veh_cust ON vehicles(customer_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_veh_reg ON vehicles(reg_no) WHERE status='active';

CREATE TABLE IF NOT EXISTS finance_agreements(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  vehicle_id INTEGER NOT NULL UNIQUE REFERENCES vehicles(id),
  finance_company TEXT NOT NULL DEFAULT '',
  finance_amount INTEGER NOT NULL CHECK(finance_amount >= 0),
  down_payment INTEGER NOT NULL DEFAULT 0 CHECK(down_payment >= 0),
  total_payable INTEGER NOT NULL CHECK(total_payable > 0),
  emi_amount INTEGER NOT NULL CHECK(emi_amount > 0),
  emi_count INTEGER NOT NULL CHECK(emi_count > 0),
  start_date TEXT NOT NULL,
  due_day INTEGER NOT NULL CHECK(due_day BETWEEN 1 AND 31),
  status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN('Active','Closed','Defaulted')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS emi_schedule(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agreement_id INTEGER NOT NULL REFERENCES finance_agreements(id),
  emi_no INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  amount_due INTEGER NOT NULL CHECK(amount_due > 0),
  UNIQUE(agreement_id, emi_no)
);
CREATE INDEX IF NOT EXISTS ix_emi_due ON emi_schedule(due_date);

CREATE TABLE IF NOT EXISTS payments(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_code TEXT UNIQUE,
  receipt_no TEXT UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
  agreement_id INTEGER NOT NULL REFERENCES finance_agreements(id),
  amount INTEGER NOT NULL CHECK(amount > 0),
  payment_date TEXT NOT NULL,
  mode TEXT NOT NULL,
  txn_ref TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  client_token TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'valid' CHECK(status IN('valid','void')),
  void_reason TEXT,
  voided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_pay_cust ON payments(customer_id);
CREATE INDEX IF NOT EXISTS ix_pay_agr ON payments(agreement_id);
CREATE INDEX IF NOT EXISTS ix_pay_date ON payments(payment_date);
CREATE UNIQUE INDEX IF NOT EXISTS ux_pay_ref ON payments(mode, txn_ref) WHERE txn_ref <> '' AND status='valid';

CREATE TABLE IF NOT EXISTS payment_allocations(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL REFERENCES payments(id),
  emi_id INTEGER NOT NULL REFERENCES emi_schedule(id),
  amount INTEGER NOT NULL CHECK(amount > 0),
  UNIQUE(payment_id, emi_id)
);
CREATE INDEX IF NOT EXISTS ix_alloc_emi ON payment_allocations(emi_id);

CREATE TABLE IF NOT EXISTS cash_transactions(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  txn_code TEXT UNIQUE,
  txn_date TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN('PLUS','MINUS')),
  amount INTEGER NOT NULL CHECK(amount > 0),
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  customer_id INTEGER REFERENCES customers(id),
  reference TEXT NOT NULL DEFAULT '',
  payment_id INTEGER UNIQUE REFERENCES payments(id),
  source TEXT NOT NULL DEFAULT 'manual' CHECK(source IN('manual','payment')),
  status TEXT NOT NULL DEFAULT 'valid' CHECK(status IN('valid','void')),
  void_reason TEXT,
  client_token TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_cash_date ON cash_transactions(txn_date);

CREATE TABLE IF NOT EXISTS business_settings(
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`

const V2_SQL = `
ALTER TABLE customers ADD COLUMN alt_mobile TEXT NOT NULL DEFAULT '';
ALTER TABLE customers ADD COLUMN email TEXT NOT NULL DEFAULT '';
ALTER TABLE customers ADD COLUMN father_name TEXT NOT NULL DEFAULT '';
ALTER TABLE customers ADD COLUMN occupation TEXT NOT NULL DEFAULT '';
ALTER TABLE customers ADD COLUMN city TEXT NOT NULL DEFAULT '';
ALTER TABLE customers ADD COLUMN district TEXT NOT NULL DEFAULT '';
ALTER TABLE customers ADD COLUMN pin_code TEXT NOT NULL DEFAULT '';

CREATE TABLE agents(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_code TEXT UNIQUE,
  name TEXT NOT NULL,
  agent_type TEXT NOT NULL DEFAULT 'Agent',
  mobile TEXT NOT NULL DEFAULT '',
  alt_contact TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  district TEXT NOT NULL DEFAULT '',
  pin_code TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN('active','inactive')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_agent_name ON agents(name);

CREATE TABLE vehicle_catalogue(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  manufacturer TEXT NOT NULL,
  model TEXT NOT NULL,
  variant TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  vehicle_type TEXT NOT NULL DEFAULT '',
  mfg_year INTEGER,
  fuel_type TEXT NOT NULL DEFAULT '',
  engine_cc INTEGER,
  seating_capacity INTEGER,
  body_type TEXT NOT NULL DEFAULT '',
  specs TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN('active','inactive')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX ux_catalogue ON vehicle_catalogue(manufacturer COLLATE NOCASE, model COLLATE NOCASE, variant COLLATE NOCASE, COALESCE(mfg_year,0), fuel_type COLLATE NOCASE);

ALTER TABLE vehicles ADD COLUMN catalogue_id INTEGER REFERENCES vehicle_catalogue(id);
ALTER TABLE vehicles ADD COLUMN chassis_no TEXT NOT NULL DEFAULT '';
ALTER TABLE vehicles ADD COLUMN engine_no TEXT NOT NULL DEFAULT '';
ALTER TABLE vehicles ADD COLUMN registration_date TEXT;
ALTER TABLE vehicles ADD COLUMN rc_number TEXT NOT NULL DEFAULT '';
ALTER TABLE vehicles ADD COLUMN rc_owner TEXT NOT NULL DEFAULT '';
ALTER TABLE vehicles ADD COLUMN rc_details TEXT NOT NULL DEFAULT '';
ALTER TABLE vehicles ADD COLUMN colour TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX ux_veh_chassis ON vehicles(chassis_no) WHERE chassis_no<>'' AND status='active';
CREATE UNIQUE INDEX ux_veh_engine ON vehicles(engine_no) WHERE engine_no<>'' AND status='active';

CREATE TABLE ledger_groups(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  nature TEXT NOT NULL CHECK(nature IN('Asset','Liability','Equity','Income','Expense')),
  parent_id INTEGER REFERENCES ledger_groups(id),
  system INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE ledgers(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ledger_code TEXT UNIQUE,
  name TEXT NOT NULL UNIQUE,
  group_id INTEGER NOT NULL REFERENCES ledger_groups(id),
  opening_balance INTEGER NOT NULL DEFAULT 0 CHECK(opening_balance >= 0),
  opening_side TEXT NOT NULL DEFAULT 'Dr' CHECK(opening_side IN('Dr','Cr')),
  system INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN('active','inactive')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE bank_accounts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ledger_id INTEGER NOT NULL UNIQUE REFERENCES ledgers(id),
  bank_name TEXT NOT NULL DEFAULT '',
  account_no TEXT NOT NULL DEFAULT '',
  ifsc TEXT NOT NULL DEFAULT '',
  branch TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN('active','inactive'))
);
CREATE TABLE journal_entries(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_no TEXT UNIQUE,
  entry_date TEXT NOT NULL,
  voucher_type TEXT NOT NULL,
  narration TEXT NOT NULL DEFAULT '',
  source_type TEXT,
  source_id INTEGER,
  status TEXT NOT NULL DEFAULT 'valid' CHECK(status IN('valid','reversed')),
  reversal_of INTEGER REFERENCES journal_entries(id),
  reversed_by INTEGER REFERENCES journal_entries(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX ux_je_source ON journal_entries(source_type, source_id) WHERE source_type IS NOT NULL;
CREATE INDEX ix_je_date ON journal_entries(entry_date);
CREATE TABLE journal_lines(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entry_id INTEGER NOT NULL REFERENCES journal_entries(id),
  ledger_id INTEGER NOT NULL REFERENCES ledgers(id),
  debit INTEGER NOT NULL DEFAULT 0,
  credit INTEGER NOT NULL DEFAULT 0,
  customer_id INTEGER REFERENCES customers(id),
  agreement_id INTEGER,
  narration TEXT NOT NULL DEFAULT '',
  CHECK((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0))
);
CREATE INDEX ix_jl_entry ON journal_lines(entry_id);
CREATE INDEX ix_jl_ledger ON journal_lines(ledger_id);
CREATE INDEX ix_jl_cust ON journal_lines(customer_id);
CREATE INDEX ix_jl_agr ON journal_lines(agreement_id);

CREATE TABLE audit_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  entity TEXT NOT NULL,
  entity_id INTEGER,
  action TEXT NOT NULL,
  old_json TEXT,
  new_json TEXT,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX ix_audit_entity ON audit_log(entity, entity_id);

CREATE TABLE import_batches(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_hash TEXT NOT NULL UNIQUE,
  file_name TEXT NOT NULL DEFAULT '',
  cutover_date TEXT NOT NULL,
  rows_imported INTEGER NOT NULL,
  imported_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE finance_agreements_new(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agreement_no TEXT UNIQUE,
  agreement_date TEXT NOT NULL,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
  agent_id INTEGER REFERENCES agents(id),
  finance_company TEXT NOT NULL DEFAULT '',
  finance_amount INTEGER NOT NULL CHECK(finance_amount >= 0),
  down_payment INTEGER NOT NULL DEFAULT 0 CHECK(down_payment >= 0),
  interest_rate INTEGER NOT NULL DEFAULT 0 CHECK(interest_rate >= 0),
  interest_amount INTEGER NOT NULL DEFAULT 0 CHECK(interest_amount >= 0),
  additional_charges INTEGER NOT NULL DEFAULT 0 CHECK(additional_charges >= 0),
  total_payable INTEGER NOT NULL CHECK(total_payable > 0),
  emi_amount INTEGER NOT NULL CHECK(emi_amount > 0),
  emi_count INTEGER NOT NULL CHECK(emi_count > 0),
  start_date TEXT NOT NULL,
  due_day INTEGER NOT NULL CHECK(due_day BETWEEN 1 AND 31),
  status TEXT NOT NULL DEFAULT 'Active' CHECK(status IN('Active','Closed','Defaulted')),
  legacy INTEGER NOT NULL DEFAULT 0,
  cutover_date TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK(total_payable = finance_amount + interest_amount + additional_charges)
);
INSERT INTO finance_agreements_new(id,agreement_no,agreement_date,customer_id,vehicle_id,finance_company,finance_amount,down_payment,interest_amount,total_payable,emi_amount,emi_count,start_date,due_day,status,legacy,created_at)
  SELECT a.id, 'AGR-' || printf('%06d', a.id), min(substr(a.created_at,1,10), a.start_date), v.customer_id, a.vehicle_id, a.finance_company, a.finance_amount, a.down_payment,
         a.total_payable - a.finance_amount, a.total_payable, a.emi_amount, a.emi_count, a.start_date, a.due_day, a.status, 1, a.created_at
  FROM finance_agreements a JOIN vehicles v ON v.id=a.vehicle_id;
DROP TABLE finance_agreements;
ALTER TABLE finance_agreements_new RENAME TO finance_agreements;
CREATE INDEX ix_agr_cust ON finance_agreements(customer_id);
CREATE INDEX ix_agr_vehicle ON finance_agreements(vehicle_id);
CREATE INDEX ix_agr_agent ON finance_agreements(agent_id);
CREATE UNIQUE INDEX ux_agr_vehicle_active ON finance_agreements(vehicle_id) WHERE status IN ('Active','Defaulted');

CREATE TABLE guarantors(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agreement_id INTEGER NOT NULL REFERENCES finance_agreements(id),
  slot INTEGER NOT NULL CHECK(slot IN (1,2)),
  name TEXT NOT NULL,
  relation TEXT NOT NULL DEFAULT '',
  mobile TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  UNIQUE(agreement_id, slot)
);

ALTER TABLE emi_schedule ADD COLUMN interest_part INTEGER NOT NULL DEFAULT 0;
ALTER TABLE emi_schedule ADD COLUMN accrued INTEGER NOT NULL DEFAULT 0;
ALTER TABLE emi_schedule ADD COLUMN opening_paid INTEGER NOT NULL DEFAULT 0;

CREATE TABLE late_charges(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  emi_id INTEGER NOT NULL REFERENCES emi_schedule(id),
  agreement_id INTEGER NOT NULL REFERENCES finance_agreements(id),
  amount INTEGER NOT NULL CHECK(amount > 0),
  charge_date TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'valid' CHECK(status IN('valid','waived')),
  waive_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX ix_late_emi ON late_charges(emi_id);

ALTER TABLE payments ADD COLUMN bank_account_id INTEGER REFERENCES bank_accounts(id);
ALTER TABLE cash_transactions ADD COLUMN account_ledger_id INTEGER REFERENCES ledgers(id);
ALTER TABLE cash_transactions ADD COLUMN counter_ledger_id INTEGER REFERENCES ledgers(id);
`

const GROUPS: [string, string, string | null][] = [
  ['Capital Account', 'Equity', null], ['Current Liabilities', 'Liability', null], ['Current Assets', 'Asset', null], ['Fixed Assets', 'Asset', null],
  ['Cash-in-Hand', 'Asset', 'Current Assets'], ['Bank Accounts', 'Asset', 'Current Assets'], ['Sundry Debtors', 'Asset', 'Current Assets'],
  ['Direct Income', 'Income', null], ['Indirect Income', 'Income', null], ['Direct Expenses', 'Expense', null], ['Indirect Expenses', 'Expense', null],
]
const LEDGERS: [string, string][] = [
  ['Cash', 'Cash-in-Hand'], ['Customer Receivables', 'Sundry Debtors'], ['Interest Income', 'Direct Income'], ['Other Charges Income', 'Direct Income'],
  ['Late Fee Income', 'Direct Income'], ['Other Income', 'Indirect Income'], ['General Expenses', 'Indirect Expenses'],
  ['Finance Disbursement Suspense', 'Current Liabilities'], ['Opening Balance Equity', 'Capital Account'],
]

export const LATEST_VERSION = 12

/** v12: financier on EMI receipts and a transaction reference on Other Transaction / Settlement Entry.
 *  - payments.agent_id: the financier chosen on the receipt. Existing receipts keep NULL and are read through their
 *    agreement's financier (no historical receipt is rewritten).
 *  - financier_txns.txn_ref: optional UPI / bank / cheque reference typed by the user.
 *  Purely additive. */
function migrateV12(db: DB) {
  db.transaction(() => {
    const cols = (t: string) => new Set((db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name))
    if (!cols('payments').has('agent_id')) db.exec(`ALTER TABLE payments ADD COLUMN agent_id INTEGER REFERENCES agents(id)`)
    db.exec(`CREATE INDEX IF NOT EXISTS ix_payment_agent ON payments(agent_id)`)
    if (!cols('financier_txns').has('txn_ref')) db.exec(`ALTER TABLE financier_txns ADD COLUMN txn_ref TEXT NOT NULL DEFAULT ''`)
    db.pragma('user_version = 12')
  })()
}

/** v11: Transactions → Other Transaction and Settlement Entry, and the Financier Ledger.
 *  - financier_txns: one row per Other Transaction / Settlement, linked to the financier (agents), and for a
 *    settlement to the vehicle, its customer and (when there is one) its agreement. client_token is unique, so a
 *    repeated Save can never store the same entry twice; ref_no is OT-nnnnnn / ST-nnnnnn.
 *  - "Financier Accounts" (Current Liabilities): the system ledger these entries post against in the double-entry
 *    books (the other side is Cash or the chosen bank account).
 *  Purely additive: no existing table, row or ledger is changed (a ledger that already has this exact name is taken
 *  over as the system ledger rather than duplicated, since ledger names are unique). */
function migrateV11(db: DB) {
  db.transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS financier_txns(
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref_no TEXT UNIQUE,
      kind TEXT NOT NULL CHECK(kind IN('other','settlement')),
      txn_date TEXT NOT NULL,
      agent_id INTEGER NOT NULL REFERENCES agents(id),
      direction TEXT NOT NULL CHECK(direction IN('Credit','Debit')),
      amount INTEGER NOT NULL CHECK(amount > 0),
      mode TEXT NOT NULL,
      account TEXT NOT NULL CHECK(account IN('Cash','By Account')),
      bank_account_id INTEGER REFERENCES bank_accounts(id),
      vehicle_id INTEGER REFERENCES vehicles(id),
      customer_id INTEGER REFERENCES customers(id),
      agreement_id INTEGER REFERENCES finance_agreements(id),
      description TEXT NOT NULL DEFAULT '',
      client_token TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'valid' CHECK(status IN('valid','void')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`)
    db.exec(`CREATE INDEX IF NOT EXISTS ix_fintxn_agent ON financier_txns(agent_id, txn_date)`)
    db.exec(`CREATE INDEX IF NOT EXISTS ix_fintxn_vehicle ON financier_txns(vehicle_id)`)
    const name = 'Financier Accounts'
    const ex = db.prepare('SELECT id, system FROM ledgers WHERE name=? COLLATE NOCASE').get(name) as { id: number; system: number } | undefined
    if (ex) { if (!ex.system) db.prepare('UPDATE ledgers SET system=1 WHERE id=?').run(ex.id) }
    else {
      const g = db.prepare(`SELECT id FROM ledger_groups WHERE name='Current Liabilities'`).get() as { id: number } | undefined
      const gid = g?.id ?? Number(db.prepare(`INSERT INTO ledger_groups(name,nature,system) VALUES('Current Liabilities','Liability',1)`).run().lastInsertRowid)
      const r = db.prepare('INSERT INTO ledgers(name,group_id,system) VALUES(?,?,1)').run(name, gid)
      db.prepare('UPDATE ledgers SET ledger_code=? WHERE id=?').run('LDG-' + String(r.lastInsertRowid).padStart(4, '0'), r.lastInsertRowid)
    }
    db.pragma('user_version = 11')
  })()
}

/** v10: Financier Master → Financier Company (agents.company), and Add Vehicle & Finance → separate Make and Model
 *  (vehicles.make, vehicles.model). Purely additive: existing rows start blank and keep every stored value; the
 *  combined vehicles.make_model stays the display value everywhere and is rebuilt from Make + Model when saved. */
function migrateV10(db: DB) {
  db.transaction(() => {
    const cols = (t: string) => new Set((db.prepare(`PRAGMA table_info(${t})`).all() as { name: string }[]).map((c) => c.name))
    if (!cols('agents').has('company')) db.exec(`ALTER TABLE agents ADD COLUMN company TEXT NOT NULL DEFAULT ''`)
    const v = cols('vehicles')
    if (!v.has('make')) db.exec(`ALTER TABLE vehicles ADD COLUMN make TEXT NOT NULL DEFAULT ''`)
    if (!v.has('model')) db.exec(`ALTER TABLE vehicles ADD COLUMN model TEXT NOT NULL DEFAULT ''`)
    db.pragma('user_version = 10')
  })()
}

/** v9: Add Vehicle & Finance → RTO / Insurance tab. RC owner name and RC details already live on vehicles; this adds
 *  RC endorsed (Yes / No), RC with, and from / expiry dates for insurance, pollution, tax and permit. All optional,
 *  purely additive; existing vehicles start blank. (rc_number stays stored, it is just no longer edited.) */
export const V9_VEHICLE_COLUMNS = ['rc_endorsed', 'rc_with', 'insurance_from', 'insurance_to', 'pollution_from', 'pollution_to', 'tax_from', 'tax_to', 'permit_from', 'permit_to'] as const
function migrateV9(db: DB) {
  db.transaction(() => {
    const have = new Set((db.prepare(`PRAGMA table_info(vehicles)`).all() as { name: string }[]).map((c) => c.name))
    for (const c of V9_VEHICLE_COLUMNS) if (!have.has(c)) db.exec(`ALTER TABLE vehicles ADD COLUMN ${c} TEXT NOT NULL DEFAULT ''`)
    db.pragma('user_version = 9')
  })()
}

/** v8: Add Vehicle & Finance → Main tab.
 *  - finance_agreements.file_no: numeric part of the "MK nnnn" file number, unique when present. Existing agreements
 *    keep NULL (they are never renumbered); new agreements get the next number inside their own save transaction.
 *  - finance_agreements.guarantor_customer_id: optional link to an existing Customer Master record.
 *  The serial starts at 0001 (MK 0001) and is always the highest used number + 1 (see core.ts fileNoState). */
function migrateV8(db: DB) {
  db.transaction(() => {
    const have = new Set((db.prepare(`PRAGMA table_info(finance_agreements)`).all() as { name: string }[]).map((c) => c.name))
    if (!have.has('file_no')) db.exec(`ALTER TABLE finance_agreements ADD COLUMN file_no INTEGER`)
    if (!have.has('guarantor_customer_id')) db.exec(`ALTER TABLE finance_agreements ADD COLUMN guarantor_customer_id INTEGER REFERENCES customers(id)`)
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_agreement_file_no ON finance_agreements(file_no) WHERE file_no IS NOT NULL`)
    db.exec(`CREATE INDEX IF NOT EXISTS ix_agreement_guarantor ON finance_agreements(guarantor_customer_id)`)
    db.pragma('user_version = 8')
  })()
}

/** v7: Company Settings — up to 3 contact persons and user-defined business information entries (label / value);
 *  Customer Master — WhatsApp number and its "same as primary number" flag. Purely additive: the old single
 *  business contact number, receipt footer and opening-balance date stay stored exactly as they are. */
function migrateV7(db: DB) {
  db.transaction(() => {
    db.exec(`CREATE TABLE IF NOT EXISTS company_contacts(
      id INTEGER PRIMARY KEY AUTOINCREMENT, sort INTEGER NOT NULL DEFAULT 0,
      name TEXT NOT NULL, designation TEXT NOT NULL, phone TEXT NOT NULL)`)
    db.exec(`CREATE TABLE IF NOT EXISTS company_info(
      id INTEGER PRIMARY KEY AUTOINCREMENT, sort INTEGER NOT NULL DEFAULT 0,
      label TEXT NOT NULL, value TEXT NOT NULL)`)
    const have = new Set((db.prepare(`PRAGMA table_info(customers)`).all() as { name: string }[]).map((c) => c.name))
    if (!have.has('whatsapp')) db.exec(`ALTER TABLE customers ADD COLUMN whatsapp TEXT NOT NULL DEFAULT ''`)
    if (!have.has('whatsapp_same')) db.exec(`ALTER TABLE customers ADD COLUMN whatsapp_same INTEGER NOT NULL DEFAULT 0`)
    db.pragma('user_version = 7')
  })()
}

/** v6: Customer Master uses Aadhaar as its visible identifier and keeps one free-text address.
 *  - aadhaar_hash: salted one-way fingerprint (scrypt) of the full number, used only for duplicate checks and exact
 *    search; the full number itself is never stored. Unique when present. Existing customers start without one.
 *  - cheque_no: new Bank Details field.
 *  - app_secrets: per-installation salt (never sent to the screen or included in reports).
 *  - door / street / area / landmark / city / taluk / district / PIN text is appended to the address text when not
 *    already in it, so it stays visible. The old columns keep their values; every change is audited. */
export const V6_COLUMNS: Record<string, string[]> = { customers: ['cheque_no'] }
function migrateV6(db: DB) {
  db.transaction(() => {
    const have = new Set((db.prepare(`PRAGMA table_info(customers)`).all() as { name: string }[]).map((c) => c.name))
    for (const c of ['aadhaar_hash', ...V6_COLUMNS.customers]) if (!have.has(c)) db.exec(`ALTER TABLE customers ADD COLUMN ${c} TEXT NOT NULL DEFAULT ''`)
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_customer_aadhaar ON customers(aadhaar_hash) WHERE aadhaar_hash<>''`)
    db.exec(`CREATE TABLE IF NOT EXISTS app_secrets(key TEXT PRIMARY KEY, value TEXT NOT NULL)`)
    db.prepare(`INSERT OR IGNORE INTO app_secrets(key,value) VALUES('aadhaar_salt',?)`).run(randomBytes(16).toString('hex'))
    const rows = db.prepare(`SELECT id, address, door_no, street, area, landmark, city, taluk, district, state, pin_code FROM customers`).all() as Record<string, any>[]
    const upd = db.prepare('UPDATE customers SET address=? WHERE id=?')
    const log = db.prepare(`INSERT INTO audit_log(entity,entity_id,action,old_json,new_json,note) VALUES('customer',?,'merge_address',?,?,'schema v6 migration')`)
    for (const r of rows) {
      const addr = String(r.address ?? '').trim()
      const has = (s: string) => addr.toLowerCase().includes(s.toLowerCase())
      const t = (k: string) => String(r[k] ?? '').trim()
      if (!['door_no', 'street', 'area', 'landmark', 'city', 'taluk', 'district', 'pin_code'].some((k) => t(k))) continue // a lone state is only the form default
      const place = ['door_no', 'street', 'area', 'city', 'taluk', 'district', 'state'].map(t).filter((s) => s && !has(s)).join(', ')
      const pin = t('pin_code') && !has(t('pin_code')) ? t('pin_code') : ''
      const lm = t('landmark') && !has(t('landmark')) ? 'Landmark: ' + t('landmark') : ''
      const add = [[place, pin].filter(Boolean).join(' - '), lm].filter(Boolean).join('\n')
      if (!add) continue
      const next = addr ? `${addr}\n${add}` : add
      upd.run(next, r.id)
      log.run(r.id, JSON.stringify({ address: r.address }), JSON.stringify({ address: next }))
    }
    db.pragma('user_version = 6')
  })()
}

/** v5: Agent Master became the Financier Master, which keeps one free-text address.
 *  City / district / state / PIN typed into the old separate fields are appended to that address text
 *  so they stay visible. Nothing is deleted: the old columns keep their values, and every change is audited. */
function migrateV5(db: DB) {
  db.transaction(() => {
    const rows = db.prepare(`SELECT id, address, city, district, state, pin_code FROM agents`).all() as { id: number; address: string; city: string; district: string; state: string; pin_code: string }[]
    const upd = db.prepare('UPDATE agents SET address=? WHERE id=?')
    const log = db.prepare(`INSERT INTO audit_log(entity,entity_id,action,old_json,new_json,note) VALUES('agent',?,'merge_address',?,?,'schema v5 migration')`)
    for (const r of rows) {
      const addr = (r.address ?? '').trim()
      const has = (s: string) => addr.toLowerCase().includes(s.toLowerCase())
      const city = (r.city ?? '').trim(), district = (r.district ?? '').trim(), pin = (r.pin_code ?? '').trim()
      if (!city && !district && !pin) continue // the state on its own was only the form's default
      const place = [city, district, (r.state ?? '').trim()].filter((s) => s && !has(s)).join(', ')
      const line = [place, pin && !has(pin) ? pin : ''].filter(Boolean).join(' - ')
      if (!line) continue
      const next = addr ? `${addr}\n${line}` : line
      upd.run(next, r.id)
      log.run(r.id, JSON.stringify({ address: r.address }), JSON.stringify({ address: next }))
    }
    db.pragma('user_version = 5')
  })()
}

/** v3: additive, nullable-by-default master-data columns (no existing data is modified). */
export const V3_COLUMNS: Record<string, string[]> = {
  customers: ['customer_type', 'gender', 'dob', 'door_no', 'street', 'area', 'taluk', 'state', 'landmark', 'address_type', 'emergency_contact', 'pan', 'driving_licence', 'voter_id', 'passport_no', 'gst_no', 'bank_name', 'bank_branch', 'bank_holder', 'bank_account', 'bank_ifsc', 'other_details'],
  agents: ['state'],
  vehicle_catalogue: ['cylinders', 'power_type', 'wheelbase', 'gvw', 'laden_weight', 'unladen_weight', 'standard_value', 'depreciation_pct', 'market_rate'],
  guarantors: ['father_name', 'city', 'pin_code', 'id_details', 'occupation'],
  ledger_groups: ['group_type', 'summary_detail', 'status'],
  ledgers: ['account_type', 'address'],
  bank_accounts: ['account_holder', 'account_type'],
}
/** v4: separate spouse name and emergency contact number for customers. */
export const V4_COLUMNS: Record<string, string[]> = { customers: ['spouse_name', 'emergency_phone'] }
function migrateV4(db: DB) {
  db.transaction(() => {
    for (const c of V4_COLUMNS.customers) db.exec(`ALTER TABLE customers ADD COLUMN ${c} TEXT NOT NULL DEFAULT ''`)
    // split the old single "emergency contact" text into name + number, only when it splits cleanly;
    // anything else is left exactly as it was for the user to correct. Every change is recorded in the audit log.
    const rows = db.prepare(`SELECT id, emergency_contact FROM customers WHERE emergency_contact<>''`).all() as { id: number; emergency_contact: string }[]
    const upd = db.prepare('UPDATE customers SET emergency_contact=?, emergency_phone=? WHERE id=?')
    const log = db.prepare(`INSERT INTO audit_log(entity,entity_id,action,old_json,new_json,note) VALUES('customer',?,'split_emergency_contact',?,?,'schema v4 migration')`)
    for (const r of rows) {
      let digits = r.emergency_contact.replace(/\D/g, '')
      if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2)
      const name = r.emergency_contact.replace(/[\d+()\-.,:/]/g, ' ').trim().replace(/\s+/g, ' ')
      const nameOk = name === '' || /^[\p{L}\p{M}]+( [\p{L}\p{M}]+)*$/u.test(name)
      if (digits.length === 10 && nameOk) {
        upd.run(name, digits, r.id)
        log.run(r.id, JSON.stringify({ emergency_contact: r.emergency_contact }), JSON.stringify({ emergency_contact: name, emergency_phone: digits }))
      } else if (digits.length === 0 && nameOk) { /* already a plain name: nothing to do */ }
    }
    db.pragma('user_version = 4')
  })()
}
function migrateV3(db: DB) {
  db.transaction(() => {
    for (const [t, cols] of Object.entries(V3_COLUMNS)) for (const c of cols) {
      const def = c === 'status' ? `TEXT NOT NULL DEFAULT 'active'` : `TEXT NOT NULL DEFAULT ''`
      db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`)
    }
    db.pragma('user_version = 3')
  })()
}
const hasTable = (db: DB, n: string) => !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(n)
export const dbVersion = (db: DB) => db.pragma('user_version', { simple: true }) as number

/** Detects v1 databases created before versioning (tables exist, user_version 0). */
export function detectVersion(db: DB): number {
  const v = dbVersion(db)
  if (v > 0) return v
  return hasTable(db, 'customers') ? 1 : 0
}

export function migrate(db: DB) {
  let v = detectVersion(db)
  if (v > LATEST_VERSION) throw new Error('This database was created by a newer version of the software')
  if (v === 0) { db.exec(V1_SQL); v = 1; db.pragma('user_version = 1') }
  if (v < 2) { migrateV2(db); v = 2 }
  if (v < 3) { migrateV3(db); v = 3 }
  if (v < 4) { migrateV4(db); v = 4 }
  if (v < 5) { migrateV5(db); v = 5 }
  if (v < 6) { migrateV6(db); v = 6 }
  if (v < 7) { migrateV7(db); v = 7 }
  if (v < 8) { migrateV8(db); v = 8 }
  if (v < 9) { migrateV9(db); v = 9 }
  if (v < 10) { migrateV10(db); v = 10 }
  if (v < 11) { migrateV11(db); v = 11 }
  if (v < 12) migrateV12(db)
  db.pragma('foreign_keys = ON')
}

function migrateV2(db: DB) {
  db.pragma('foreign_keys = OFF') // required for the table rebuild; checked again below
  const tx = db.transaction(() => {
    db.exec(V2_SQL)
    const grp = db.prepare('INSERT INTO ledger_groups(name,nature,parent_id,system) VALUES(?,?,?,1)')
    const gid = (n: string) => (db.prepare('SELECT id FROM ledger_groups WHERE name=?').get(n) as any).id as number
    for (const [n, nat, parent] of GROUPS) grp.run(n, nat, parent ? gid(parent) : null)
    const led = db.prepare('INSERT INTO ledgers(name,group_id,system) VALUES(?,?,1)')
    for (const [n, g] of LEDGERS) { const r = led.run(n, gid(g)); db.prepare('UPDATE ledgers SET ledger_code=? WHERE id=?').run('LDG-' + String(r.lastInsertRowid).padStart(4, '0'), r.lastInsertRowid) }
    // default bank account (used for existing non-cash payments)
    const br = db.prepare('INSERT INTO ledgers(name,group_id,system) VALUES(?,?,0)').run('Bank Account', gid('Bank Accounts'))
    db.prepare('UPDATE ledgers SET ledger_code=? WHERE id=?').run('LDG-' + String(br.lastInsertRowid).padStart(4, '0'), br.lastInsertRowid)
    db.prepare('INSERT INTO bank_accounts(ledger_id,bank_name) VALUES(?,?)').run(br.lastInsertRowid, 'Default bank account')

    const acc = createAccounting(db)
    const cashId = acc.sys('cash')
    // opening cash balance setting -> Cash ledger opening
    const ob = Number((db.prepare(`SELECT value FROM business_settings WHERE key='opening_balance'`).get() as any)?.value ?? 0)
    db.prepare('UPDATE ledgers SET opening_balance=?, opening_side=? WHERE id=?').run(Math.abs(ob), ob >= 0 ? 'Dr' : 'Cr', cashId)

    // spread interest over EMIs of each existing agreement
    const ags = db.prepare('SELECT id, interest_amount, emi_count, customer_id, finance_amount, agreement_date, agreement_no FROM finance_agreements').all() as any[]
    const setPart = db.prepare('UPDATE emi_schedule SET interest_part=? WHERE agreement_id=? AND emi_no=?')
    for (const a of ags) {
      const base = Math.floor(a.interest_amount / a.emi_count)
      for (let i = 1; i <= a.emi_count; i++) setPart.run(i === a.emi_count ? a.interest_amount - base * (a.emi_count - 1) : base, a.id, i)
      // principal brought forward (legacy: the original disbursement was never recorded in the old system)
      if (a.finance_amount > 0) acc.post({ date: a.agreement_date, type: 'Opening', narration: `Legacy agreement ${a.agreement_no} - principal brought forward`, source: { type: 'agreement', id: a.id },
        lines: [{ ledger_id: acc.sys('receivables'), debit: a.finance_amount, customer_id: a.customer_id, agreement_id: a.id }, { ledger_id: acc.sys('equity'), credit: a.finance_amount, customer_id: a.customer_id, agreement_id: a.id }] })
    }
    // existing payments -> journals (valid only; voided payments net to zero and are skipped)
    const defBank = (db.prepare('SELECT ledger_id FROM bank_accounts ORDER BY id LIMIT 1').get() as any).ledger_id as number
    const defBankId = (db.prepare('SELECT id FROM bank_accounts ORDER BY id LIMIT 1').get() as any).id as number
    const pays = db.prepare(`SELECT p.*, a.agreement_no FROM payments p JOIN finance_agreements a ON a.id=p.agreement_id WHERE p.status='valid' ORDER BY p.id`).all() as any[]
    for (const p of pays) {
      if (p.mode !== 'Cash') db.prepare('UPDATE payments SET bank_account_id=? WHERE id=?').run(defBankId, p.id)
      acc.post({ date: p.payment_date, type: 'Receipt', narration: `EMI receipt ${p.receipt_no} - ${p.agreement_no}`, source: { type: 'payment', id: p.id },
        lines: [{ ledger_id: p.mode === 'Cash' ? cashId : defBank, debit: p.amount }, { ledger_id: acc.sys('receivables'), credit: p.amount, customer_id: p.customer_id, agreement_id: p.agreement_id }] })
    }
    // existing manual cash entries -> journals (auto entries are covered by the payment journals above)
    const manual = db.prepare(`SELECT * FROM cash_transactions WHERE source='manual' AND status='valid' ORDER BY id`).all() as any[]
    for (const t of manual) {
      const counter = t.type === 'PLUS' ? acc.sys('otherIncome') : acc.sys('expenses')
      acc.post({ date: t.txn_date, type: 'Cash', narration: t.description, source: { type: 'cash_txn', id: t.id },
        lines: t.type === 'PLUS' ? [{ ledger_id: cashId, debit: t.amount, customer_id: t.customer_id }, { ledger_id: counter, credit: t.amount, customer_id: t.customer_id }]
          : [{ ledger_id: counter, debit: t.amount, customer_id: t.customer_id }, { ledger_id: cashId, credit: t.amount, customer_id: t.customer_id }] })
      db.prepare('UPDATE cash_transactions SET account_ledger_id=?, counter_ledger_id=? WHERE id=?').run(cashId, counter, t.id)
    }
    // EMIs that already have payments must have their interest accrued (at the first payment date)
    const paidEmis = db.prepare(`SELECT e.id, MIN(p.payment_date) d FROM emi_schedule e JOIN payment_allocations pa ON pa.emi_id=e.id JOIN payments p ON p.id=pa.payment_id WHERE p.status='valid' GROUP BY e.id`).all() as any[]
    for (const e of paidEmis) {
      const due = (db.prepare('SELECT due_date FROM emi_schedule WHERE id=?').get(e.id) as any).due_date as string
      acc.accrueEmi(e.id, e.d < due ? e.d : due)
    }
    db.pragma('user_version = 2')
  })
  tx()
  const bad = db.pragma('foreign_key_check') as any[]
  if (bad.length) throw new Error('Migration produced foreign key violations')
  db.pragma('foreign_keys = ON')
}
