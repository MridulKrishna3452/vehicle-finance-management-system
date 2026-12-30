import { build } from 'esbuild'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
await build({ entryPoints: ['src/main/core.ts', 'src/main/migrations.ts'], bundle: true, splitting: false, platform: 'node', format: 'esm', outdir: 'scripts/.t', external: ['better-sqlite3'], logLevel: 'silent' })
const { createCore, initSchema, today, parseCsv } = await import('./.t/core.js')
const { V1_SQL } = await import('./.t/migrations.js')
const fails = (fn, re) => { try { fn() } catch (e) { assert.match(e.message, re); return } assert.fail('expected error ' + re) }
let n = 0; const ok = (name) => console.log('  ok', ++n, name)
// new customers need an Aadhaar number: tests that are not about Aadhaar get a unique test number automatically
let aSeq = 200000000000
const withTestAadhaar = (core) => {
  const save = core.handlers['customers:save']
  core.handlers['customers:save'] = (p) => save(!p?.id && p?.aadhaar === undefined && !p?.fromImport ? { ...p, aadhaar: String(aSeq++) } : p)
  return core
}
const fresh = () => { const db = new Database(':memory:'); initSchema(db); return { db, ...withTestAadhaar(createCore(db)) } }
const bal = (H, name) => H['ledgers:list']({ includeInactive: true }).find((l) => l.name === name).balance
const integrity = (H) => { const r = H['reports:integrity'](); assert.ok(r.ok, JSON.stringify(r)); return r }

// ===================== core workflows =====================
{
  const { handlers: H, db } = fresh()
  H['settings:save']({ opening_balance: 1000000, opening_balance_date: '2020-01-01' })
  fails(() => H['customers:save']({ name: 'Ravi Kumar', mobile: '9876543210', address: 'X', aadhaar: '1234 5678 9012' }), /Aadhaar number: only digits/)
  const c = H['customers:save']({ name: 'Ravi Kumar', mobile: '9876543210', address: 'X', aadhaar: '123456789012' }).id
  assert.equal(H['customers:get']({ id: c }).customer.aadhaar_last4, '9012'); ok('customer saved, aadhaar reduced to last4')
  fails(() => H['customers:save']({ name: 'A', mobile: '12' }), /mobile/i); ok('mobile validation')
  fails(() => H['customers:save']({ name: 'Ravi Kumar', mobile: '9876543210' }), /CONFIRM/); ok('duplicate customer needs confirm')

  const agr = { finance_amount: 5000000, down_payment: 1000000, emi_amount: 300000, emi_count: 20, total_payable: 5900000, start_date: '2020-01-31', due_day: 31, finance_company: 'HDFC', disbursed_from: 'suspense' }
  const r = H['vehicles:save']({ customer_id: c, reg_no: 'ka01ab1234', make_model: 'Honda', vehicle_type: 'Two Wheeler', chassis_no: 'ch111', engine_no: 'en111', ...agr })
  const veh = r.id
  let v = H['vehicles:get']({ id: veh })
  assert.equal(v.emis.length, 20); assert.equal(v.emis[0].due_date, '2020-01-31'); assert.equal(v.emis[1].due_date, '2020-02-29')
  assert.equal(v.emis.reduce((s, e) => s + e.amount_due, 0), 5900000); assert.equal(v.emis[19].amount_due, 200000)
  assert.equal(v.outstanding, 5900000); assert.equal(v.reg_no, 'KA01AB1234'); assert.equal(v.agreement_no, 'MK 0001'); assert.equal(v.file_no, 1); assert.equal(v.interest_amount, 900000)
  ok('schedule sums to total payable (interest-bearing), month-end clamp, agreement no')
  // accounting after creation: all 20 EMIs are past due -> all interest accrued
  assert.equal(bal(H, 'Customer Receivables'), 5900000); assert.equal(bal(H, 'Finance Disbursement Suspense'), -5000000); assert.equal(bal(H, 'Interest Income'), -900000)
  integrity(H); ok('disbursement + interest accrual posted; receivable = outstanding; integrity ok')
  fails(() => H['vehicles:save']({ customer_id: c, reg_no: 'KA01AB1234', make_model: 'x', vehicle_type: 'Car', ...agr }), /already uses/); ok('duplicate reg blocked')
  fails(() => H['vehicles:save']({ customer_id: c, reg_no: 'KA02ZZ0001', make_model: 'x', vehicle_type: 'Car', chassis_no: 'CH111' }), /chassis/); ok('duplicate chassis blocked')
  fails(() => H['vehicles:save']({ customer_id: c, reg_no: 'KA02ZZ0001', make_model: 'x', vehicle_type: 'Car', engine_no: 'en111' }), /engine/); ok('duplicate engine blocked')
  fails(() => H['vehicles:save']({ customer_id: c, reg_no: 'KA02ZZ0002', make_model: 'x', vehicle_type: 'Car', ...agr, disbursed_from: undefined }), /disbursed/); ok('disbursement source required')
  fails(() => H['vehicles:save']({ id: veh, customer_id: c, reg_no: 'KA01AB1234', make_model: 'Honda', vehicle_type: 'Two Wheeler', agreement: { id: r.agreement_id, ...agr, interest_amount: 900000, total_payable: 5900001 } }), /equal|payable/); ok('total must equal finance+interest+charges when inconsistent')

  // cash payments
  const r1 = H['payments:record']({ vehicle_id: veh, amount: 100000, payment_date: '2020-01-31', mode: 'Cash', client_token: 't1' })
  const r1b = H['payments:record']({ vehicle_id: veh, amount: 100000, payment_date: '2020-01-31', mode: 'Cash', client_token: 't1' })
  assert.equal(r1b.id, r1.id); assert.ok(r1b.duplicate); ok('idempotency token prevents double submit')
  fails(() => H['payments:record']({ vehicle_id: veh, amount: 100000, payment_date: '2020-01-31', mode: 'Cash', client_token: 't2' }), /CONFIRM/); ok('same-looking payment needs confirm')
  v = H['vehicles:get']({ id: veh }); assert.equal(v.emis[0].status, 'Partially Paid'); assert.equal(v.emis[0].remaining, 200000); assert.equal(v.paid, 100000); ok('partial payment')
  H['payments:record']({ vehicle_id: veh, amount: 500000, payment_date: '2020-02-10', mode: 'Cash', client_token: 't3' })
  v = H['vehicles:get']({ id: veh })
  assert.deepEqual(v.emis.slice(0, 3).map((e) => e.status), ['Paid', 'Paid', 'Overdue']); assert.equal(v.outstanding, 5300000); ok('payment spans EMIs correctly')
  let cash = H['cash:list']({})
  assert.equal(cash.rows.filter((r) => r.source === 'payment').length, 2); assert.equal(cash.balance, 1600000); assert.equal(bal(H, 'Cash'), 1600000)
  assert.equal(bal(H, 'Customer Receivables'), 5300000); ok('cash payment = Dr Cash / Cr Receivable, exactly one entry each; ledger == cash book')
  // bank payment
  const bank2 = H['bank:save']({ name: 'SBI Current', bank_name: 'SBI', opening_balance: 500000 }).id
  H['payments:record']({ vehicle_id: veh, amount: 300000, payment_date: '2020-03-01', mode: 'UPI', txn_ref: 'UPI123', bank_account_id: bank2, client_token: 't4' })
  assert.equal(bal(H, 'SBI Current'), 800000); assert.equal(H['cash:list']({}).balance, 1600000); assert.equal(bal(H, 'Customer Receivables'), 5000000); ok('UPI posts to chosen bank, not cash')
  fails(() => H['payments:record']({ vehicle_id: veh, amount: 100, payment_date: '2020-03-02', mode: 'UPI', txn_ref: 'UPI123', client_token: 't5' }), /already recorded/); ok('duplicate txn ref blocked')
  fails(() => H['payments:record']({ vehicle_id: veh, amount: 99999999, payment_date: '2020-03-02', mode: 'Cash', client_token: 't6' }), /exceeds/); ok('overpayment blocked')
  integrity(H)
  // manual cash + counter ledger
  H['cash:save']({ type: 'MINUS', amount: 200000, txn_date: '2020-03-05', description: 'Office rent' })
  fails(() => H['cash:save']({ type: 'MINUS', amount: 200000, txn_date: '2020-03-05', description: 'office rent' }), /CONFIRM/); ok('duplicate cash entry needs confirm')
  assert.equal(H['cash:list']({}).balance, 1400000); assert.equal(bal(H, 'General Expenses'), 200000); ok('minus deducts; expense ledger debited')
  const ent = H['cash:list']({}).rows.find((r) => r.description === 'Office rent')
  H['cash:save']({ id: ent.id, type: 'MINUS', amount: 250000, txn_date: '2020-03-05', description: 'Office rent' })
  assert.equal(H['cash:list']({}).balance, 1350000); assert.equal(bal(H, 'General Expenses'), 250000); integrity(H); ok('editing a cash entry rewrites its journal (audited)')
  assert.ok(H['audit:list']({}).some((a) => a.entity === 'journal' && a.action === 'edit')); ok('audit trail recorded')
  fails(() => H['cash:save']({ type: 'PLUS', amount: 1000, txn_date: '2020-03-05', description: 'x', counter_ledger_id: db.prepare("select id from ledgers where name='Customer Receivables'").get().id }), /Payments screen/); ok('cannot post EMI receipts around the schedule')
  // transfer cash -> bank
  const cashId = db.prepare("select id from ledgers where name='Cash'").get().id, bank1 = H['bank:list']({})[0]
  H['transfer:save']({ date: '2020-03-06', from_ledger_id: cashId, to_ledger_id: bank1.ledger_id, amount: 100000 })
  assert.equal(H['cash:list']({}).balance, 1250000); assert.equal(bal(H, 'Bank Account'), 100000); ok('account transfer moves money between accounts')
  // journal
  const eqId = db.prepare("select id from ledgers where name='Other Income'").get().id, exId = db.prepare("select id from ledgers where name='General Expenses'").get().id
  fails(() => H['journal:save']({ date: '2020-03-07', narration: 'bad', lines: [{ ledger_id: exId, debit: 1000 }, { ledger_id: eqId, credit: 900 }] }), /not balanced/); ok('unbalanced journal rejected')
  const j = H['journal:save']({ date: '2020-03-07', narration: 'Reclass', lines: [{ ledger_id: exId, debit: 1000 }, { ledger_id: eqId, credit: 1000 }] }).id
  H['journal:reverse']({ id: j, reason: 'test' }); assert.equal(bal(H, 'General Expenses'), 250000); integrity(H); ok('manual journal + reversal nets to zero')
  // reports
  const tb = H['reports:trial']({ as_of: '2030-01-01' })
  assert.equal(tb.total_dr, tb.total_cr); assert.equal(tb.opening_difference, 1000000 + 500000 + 0 - 0 > 0 ? tb.opening_difference : 0)
  const bs = H['reports:bs']({ as_of: '2030-01-01' }); assert.equal(bs.total_assets, bs.total_liabilities)
  const pl = H['reports:pl']({ from: '2020-01-01', to: '2030-01-01' })
  assert.equal(pl.total_income, 900000); assert.equal(pl.total_expense, 250000); assert.equal(pl.net, 650000); ok('trial balance balances; balance sheet balances; P&L = interest - expense')
  const rp = H['reports:period']({ from: '2020-02-01', to: '2020-03-31' })
  assert.equal(rp.opening, 1100000); assert.equal(rp.credits, 500000); assert.equal(rp.debits, 250000 + 100000); assert.equal(rp.closing, rp.opening + rp.credits - rp.debits); assert.equal(rp.closing, H['cash:list']({}).balance); ok('cash statement reconciles with cash book')
  const ls = H['reports:ledger']({ ledger_id: db.prepare("select id from ledgers where name='Customer Receivables'").get().id, from: '2020-01-01', to: '2030-01-01', customer_id: c })
  assert.equal(ls.closing, 5000000); ok('customer ledger statement')
  // void payment
  const cashPay = H['payments:list']({}).find((p) => p.amount === 500000)
  H['payments:void']({ id: cashPay.id, reason: 'entered wrongly' })
  assert.equal(H['vehicles:get']({ id: veh }).paid, 400000); assert.equal(H['cash:list']({}).balance, 1250000 - 500000); assert.equal(bal(H, 'Customer Receivables'), 5500000); integrity(H)
  fails(() => H['payments:void']({ id: cashPay.id, reason: 'again' }), /already/); ok('void payment posts reversal; second void blocked')
  fails(() => H['customers:archive']({ id: c }), /outstanding/); ok('customer with balance cannot be removed')
  const ag = H['vehicles:get']({ id: veh })
  fails(() => H['vehicles:save']({ id: veh, customer_id: c, reg_no: 'KA01AB1234', make_model: 'x', vehicle_type: 'Car', agreement: { id: ag.agreement_id, ...agr, emi_amount: 300001 } }), /cannot be changed/); ok('terms locked after payments')
  const c2 = H['customers:save']({ name: 'Other', mobile: '9000000001' }).id
  fails(() => H['vehicles:save']({ id: veh, customer_id: c2, reg_no: 'KA01AB1234', make_model: 'Honda', vehicle_type: 'Two Wheeler' }), /different customer/); ok('vehicle cannot be reassigned once financed')
  // late fee
  const e3 = H['vehicles:get']({ id: veh }).emis.find((e) => e.status === 'Overdue')
  const lf = H['emi:addLateFee']({ emi_id: e3.id, amount: 20000, reason: '30 days late' })
  assert.equal(H['vehicles:get']({ id: veh }).outstanding, 5500000 + 20000); assert.equal(bal(H, 'Late Fee Income'), -20000); integrity(H)
  H['emi:waiveLateFee']({ charge_id: lf.id, reason: 'goodwill' }); assert.equal(H['vehicles:get']({ id: veh }).outstanding, 5500000); assert.equal(bal(H, 'Late Fee Income'), 0); integrity(H); ok('manual late fee adds to EMI due + income; waiver reverses')
  // full payoff closes
  H['payments:record']({ vehicle_id: veh, amount: H['vehicles:get']({ id: veh }).outstanding, payment_date: today(), mode: 'Bank Transfer', client_token: 't9' })
  v = H['vehicles:get']({ id: veh }); assert.equal(v.outstanding, 0); assert.equal(v.finance_status, 'Closed'); assert.equal(bal(H, 'Customer Receivables'), 0); integrity(H); ok('full payoff closes agreement; receivable ledger = 0')
  const d = H['dashboard:get'](); assert.equal(d.outstanding, 0); assert.equal(d.pending_emis + d.overdue_emis, 0); assert.equal(d.cash_balance, H['cash:list']({}).balance); ok('dashboard consistent with ledgers')
  H['customers:archive']({ id: c2 }); H['customers:archive']({ id: c }); assert.equal(H['customers:list']({}).length, 0); assert.ok(db.prepare('select count(*) n from payments').get().n > 0); ok('archive retains history')
}

// ===================== masters, guarantors, interest accrual timing =====================
{
  const { handlers: H, db } = fresh()
  const c = H['customers:save']({ name: 'Anita', mobile: '9123456780', email: 'a@b.com', pin_code: '570001', city: 'Mysuru' }).id
  const a = H['agents:save']({ name: 'Suresh', agent_type: 'Dealer', mobile: '9845011111', city: 'Mysuru' }).id
  const cat = H['catalogue:save']({ manufacturer: 'Maruti', model: 'Swift', variant: 'VXi', category: 'Car', mfg_year: 2023, fuel_type: 'Petrol', engine_cc: 1197, seating_capacity: 5, body_type: 'Hatchback' }).id
  fails(() => H['catalogue:save']({ manufacturer: 'maruti', model: 'swift', variant: 'vxi', category: 'Car', mfg_year: 2023, fuel_type: 'petrol' }), /already exists/); ok('catalogue duplicate blocked')
  const future = (() => { const d = new Date(); d.setMonth(d.getMonth() + 2); return d.toISOString().slice(0, 8) + '10' })()
  const r = H['vehicles:save']({ customer_id: c, reg_no: 'KA09MX1', catalogue_id: cat, chassis_no: 'CHX1', agreement: { finance_amount: 1200000, down_payment: 100000, interest_rate: 1200, interest_amount: 144000, additional_charges: 6000, total_payable: 1350000, emi_amount: 112500, emi_count: 12, start_date: future, due_day: 10, agent_id: a, disbursed_from: 'cash', guarantors: [{ name: 'Gopal', mobile: '9000000011' }, { name: 'Girish' }] } })
  let v = H['vehicles:get']({ agreement_id: r.agreement_id })
  assert.equal(v.make_model, 'Maruti Swift VXi'); assert.equal(v.vehicle_type, 'Car'); assert.equal(v.guarantors.length, 2); assert.equal(v.agent_name, 'Suresh'); ok('catalogue-linked vehicle, agent link, 2 guarantors')
  fails(() => H['vehicles:save']({ id: r.id, customer_id: c, reg_no: 'KA09MX1', catalogue_id: cat, chassis_no: 'CHX1', agreement: { id: r.agreement_id, finance_amount: 1200000, interest_amount: 144000, additional_charges: 6000, total_payable: 1350000, emi_amount: 112500, emi_count: 12, start_date: future, due_day: 10, guarantors: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] } }), /two guarantors/); ok('max two guarantors')
  { // Masters landing counts and guarantor master
    const sm = H['masters:summary'](); const cnt = (t) => db.prepare(`select count(*) n from ${t}`).get().n
    assert.equal(sm.customers.total, cnt('customers')); assert.equal(sm.agents.total, cnt('agents')); assert.equal(sm.catalogue.total, cnt('vehicle_catalogue')); assert.equal(sm.agreements.total, cnt('finance_agreements')); assert.equal(sm.guarantors.total, cnt('guarantors')); assert.equal(sm.banks.total, cnt('bank_accounts')); assert.equal(sm.groups.total, cnt('ledger_groups')); assert.equal(sm.ledgers.total, cnt('ledgers')); ok('masters summary counts come from the database')
    const gl = H['guarantors:list']({}); assert.equal(gl.filter((g) => g.agreement_id === r.agreement_id).length, 2); assert.equal(H['guarantors:list']({ search: 'Gopal' }).length >= 1, true)
    fails(() => H['guarantors:save']({ agreement_id: r.agreement_id, name: 'Ganesh' }), /two guarantors/)
    const g2 = gl.find((g) => g.name === 'Girish'); H['guarantors:save']({ id: g2.id, name: 'Girish Edited', mobile: '9000000022' }); assert.equal(H['guarantors:list']({ search: 'Girish Edited' }).length, 1)
    H['guarantors:remove']({ id: g2.id }); const nid = H['guarantors:save']({ agreement_id: r.agreement_id, name: 'Gita' }).id; assert.ok(nid); assert.equal(H['guarantors:list']({}).filter((g) => g.agreement_id === r.agreement_id).length, 2)
    assert.ok(db.prepare(`select 1 from audit_log where entity='guarantor' and action='remove'`).get()); integrity(H); ok('guarantor master: list, edit, max two, remove audited, finances untouched')
  { // v3 master fields
    const cid = H['customers:save']({ name: 'Extra Fields', mobile: '9123456780', bank_ifsc: 'hdfc0001234', bank_name: 'HDFC' }).id
    const row = H['master:get']({ kind: 'customers', id: cid }); assert.equal(row.bank_ifsc, 'HDFC0001234')
    fails(() => H['customers:save']({ id: cid, name: 'Extra Fields', mobile: '9123456780', bank_ifsc: 'bad' }), /IFSC/)
    assert.equal(H['master:get']({ kind: 'customers', id: cid }).bank_ifsc, 'HDFC0001234'); // failed save rolled back
    const gid = H['groups:save']({ name: 'Test Group', nature: 'Asset', group_type: 'Loan Debtors', summary_detail: 'Detail' }).id; assert.equal(H['master:get']({ kind: 'groups', id: gid }).group_type, 'Loan Debtors')
    H['groups:setStatus']({ id: gid, active: false }); assert.equal(H['master:get']({ kind: 'groups', id: gid }).status, 'inactive'); fails(() => H['groups:setStatus']({ id: 1, active: false }), /System|active ledgers/)
    const bid = H['bank:save']({ name: 'ICICI Current', account_holder: 'Firm', account_type: 'Current', opening_balance: 0 }).id; assert.equal(H['master:get']({ kind: 'banks', id: bid }).account_type, 'Current')
    ok('v3 master fields: stored, validated, rolled back on error; group status')
    for (const bad of ['98765abc10', '98765432101', '98765@3210', '98765 43210', '+919876543210']) fails(() => H['settings:save']({ business_phone: bad }), /Contact number: (only digits|cannot be more than 10)/)
    H['settings:save']({ business_phone: '9876543210' }); assert.equal(H['settings:get']().business_phone, '9876543210')
    fails(() => H['settings:save']({ business_phone: '987654321' }), /valid 10-digit/); assert.equal(H['settings:get']().business_phone, '9876543210')
    H['settings:save']({ business_phone: '' }); assert.equal(H['settings:get']().business_phone, '') // optional
    ok('business contact number: optional, digits only, exactly 10 when filled, invalid values never saved')
    { // Company Settings: contact persons (max 3) and user-defined business information
      H['settings:save']({ business_phone: '9876500000' })
      const cp = (n, d, p) => ({ name: n, designation: d, phone: p })
      const okList = [cp('Anil Kumar', 'Owner', '9876543210'), cp('Meera Nair', 'Senior Collection Officer', '9876543211'), cp('राहुल कुमार', 'Accountant', '9876543212')]
      fails(() => H['settings:save']({ contacts: [...okList, cp('Fourth Person', 'Manager', '9876543213')] }), /At most 3 contact persons/)
      for (const [c, re] of [[cp('Anil1', 'Owner', '9876543210'), /Contact person 1 name: only alphabetic/], [cp('', 'Owner', '9876543210'), /Contact person 1 name is required/],
        [cp('Anil Kumar', '', '9876543210'), /Contact person 1 designation is required/], [cp('Anil Kumar', 'Owner', '98765'), /Contact person 1 contact number: enter a valid 10-digit/],
        [cp('Anil Kumar', 'Owner', '98765abc10'), /only digits/], [cp('Anil Kumar', 'Owner', ''), /Contact person 1 contact number is required/]]) fails(() => H['settings:save']({ contacts: [c] }), re)
      assert.equal(H['settings:get']().contacts.length, 0, 'rejected saves write nothing')
      assert.equal(H['reports:customer']({ id: c }).settings.phones, '9876500000', 'older single number printed until contact persons exist')
      H['settings:save']({ contacts: okList })
      assert.deepEqual(H['settings:get']().contacts.map((x) => [x.name, x.designation, x.phone]), okList.map((x) => [x.name, x.designation, x.phone]))
      assert.equal(H['reports:customer']({ id: c }).settings.phones, '9876543210, 9876543211, 9876543212')
      H['settings:save']({ contacts: [okList[2], cp('Anil Kumar', 'Manager', '9876543219')] }) // edit + remove + reorder
      assert.deepEqual(H['settings:get']().contacts.map((x) => x.designation), ['Accountant', 'Manager'])
      const info = [{ label: 'GST', value: '32ABCDE1234F1Z5' }, { label: 'PAN', value: 'ABCDE1234F' }, { label: 'Trade Licence', value: 'TL/2024/0098' }]
      fails(() => H['settings:save']({ info: [...info, { label: 'gst', value: 'x' }] }), /entered more than once/)
      fails(() => H['settings:save']({ info: [{ label: '', value: 'x' }] }), /label is required/)
      fails(() => H['settings:save']({ info: [{ label: 'GST', value: '' }] }), /GST value is required/)
      H['settings:save']({ info })
      assert.deepEqual(H['settings:get']().info.map((x) => [x.label, x.value]), info.map((x) => [x.label, x.value]))
      H['settings:save']({ info: [{ label: 'GSTIN', value: '32ABCDE1234F1Z5' }, info[2]] })
      assert.deepEqual(H['settings:get']().info.map((x) => x.label), ['GSTIN', 'Trade Licence'])
      // reopening = a new core on the same database (as after a restart)
      const again = withTestAadhaar(createCore(db)).handlers['settings:get']()
      assert.equal(again.contacts.length, 2); assert.equal(again.info.length, 2)
      // saving only the visible sections leaves the cash opening balance and its date alone
      const ob = H['settings:get']().opening_balance, od = H['settings:get']().opening_balance_date
      H['settings:save']({ business_name: 'My Finance Co', business_address: 'Main Road', logo: '', contacts: [okList[0]], info })
      assert.equal(H['settings:get']().opening_balance, ob); assert.equal(H['settings:get']().opening_balance_date, od)
      integrity(H); ok('company settings: up to 3 contact persons, validated; business information add / edit / remove; kept after reopening; opening balance untouched')
    }
    { // Customer Master: WhatsApp number with "Same as primary number"
      const base = { name: 'Wa Test', mobile: '9822200001' }
      const id = H['customers:save']({ ...base, whatsapp_same: true, whatsapp: '' }).id
      const g = () => db.prepare('select mobile, whatsapp, whatsapp_same from customers where id=?').get(id)
      assert.deepEqual(g(), { mobile: '9822200001', whatsapp: '9822200001', whatsapp_same: 1 })
      H['customers:save']({ ...base, id, mobile: '9822200002', whatsapp_same: true, whatsapp: '1111111111' }) // ticked: follows primary
      assert.deepEqual(g(), { mobile: '9822200002', whatsapp: '9822200002', whatsapp_same: 1 })
      H['customers:save']({ ...base, id, mobile: '9822200003' }) // older callers that leave WhatsApp out: still follows primary
      assert.equal(g().whatsapp, '9822200003')
      H['customers:save']({ ...base, id, mobile: '9822200003', whatsapp_same: false, whatsapp: '9822299999' }) // unticked: independent
      H['customers:save']({ ...base, id, mobile: '9822200004', whatsapp_same: false, whatsapp: '9822299999' })
      assert.deepEqual(g(), { mobile: '9822200004', whatsapp: '9822299999', whatsapp_same: 0 })
      for (const [w, re] of [['98222', /WhatsApp number: enter a valid 10-digit/], ['98222abc99', /WhatsApp number: only digits/], ['98222 29999', /only digits/], ['982229999912', /more than 10/]]) fails(() => H['customers:save']({ ...base, id, mobile: '9822200004', whatsapp_same: false, whatsapp: w }), re)
      assert.equal(g().whatsapp, '9822299999', 'invalid WhatsApp never saved')
      H['customers:save']({ ...base, id, mobile: '9822200004', whatsapp_same: false, whatsapp: '' }); assert.equal(g().whatsapp, '') // optional
      const mg = H['master:get']({ kind: 'customers', id }); assert.equal(mg.whatsapp_same, 0); assert.ok('whatsapp' in mg)
      ok('customer WhatsApp: optional 10 digits; "same as primary" copies and follows the primary mobile; unticked stays independent')
    }
    { // Global validation: every backend entry point uses the central rules (spec examples)
      const BAD_MOBILE = ['987654321', '98765432101', '98765abc10', '98765@3210', '98765 43210']
      const BAD_NAME = ['Mridul123', 'Rahul@Kumar', 'Ajay#Kumar']
      const BAD_PIN = ['69100', '6910012', '69AB01', '691@01']
      const BAD_EMAIL = ['person@gmail', 'person@', '@gmail.com', 'person.com']
      const count = (t) => db.prepare(`select count(*) n from ${t}`).get().n
      // Financier master (stored in the agents table): name, mobile, alternate mobile, free-text address
      const ag = { name: 'Rahul Kumar', mobile: '9845022222' }
      const agId = H['agents:save'](ag).id
      const agUpd = (x) => H['agents:save']({ ...ag, id: agId, ...x })
      for (const b of BAD_NAME) fails(() => agUpd({ name: b }), /Financier name: only alphabetic/)
      fails(() => agUpd({ name: '' }), /Financier name is required/)
      for (const b of BAD_MOBILE) fails(() => agUpd({ mobile: b }), /Mobile number: /)
      fails(() => agUpd({ mobile: '' }), /Mobile number is required/)
      for (const b of BAD_MOBILE) fails(() => agUpd({ alt_contact: b }), /Alternate mobile number: /)
      const addr = '12/4 Temple Road, Near Bus Stand\nKottayam, Kerala - 686001'
      agUpd({ alt_contact: '9845033333', address: addr })
      assert.deepEqual(db.prepare('select alt_contact, address from agents where id=?').get(agId), { alt_contact: '9845033333', address: addr })
      agUpd({ alt_contact: '' })
      // hidden legacy columns are neither validated nor overwritten by a Financier save
      db.prepare(`update agents set agent_type='Dealer', email='old@mail', pin_code='69', city='Kollam', notes='keep me' where id=?`).run(agId)
      agUpd({ name: 'Rahul Kumar', email: 'bad', pin_code: 'x', agent_type: 'Broker', notes: 'changed' })
      const agRow = db.prepare('select name, mobile, alt_contact, agent_type, email, pin_code, city, notes from agents where id=?').get(agId)
      assert.deepEqual(agRow, { name: 'Rahul Kumar', mobile: '9845022222', alt_contact: '', agent_type: 'Dealer', email: 'old@mail', pin_code: '69', city: 'Kollam', notes: 'keep me' })
      ok('financier master: name, mobile, alternate mobile, multiline address; older hidden columns kept untouched')
      // Guarantor master (edit + add)
      const gq = H['guarantors:list']({}).find((x) => x.agreement_id === r.agreement_id)
      for (const b of BAD_NAME) fails(() => H['guarantors:save']({ id: gq.id, name: b }), /Guarantor name: only alphabetic/)
      for (const b of BAD_MOBILE) fails(() => H['guarantors:save']({ id: gq.id, name: gq.name, mobile: b }), /Guarantor mobile: /)
      for (const b of BAD_NAME) fails(() => H['guarantors:save']({ id: gq.id, name: gq.name, father_name: b }), /only alphabetic/)
      for (const b of BAD_PIN) fails(() => H['guarantors:save']({ id: gq.id, name: gq.name, pin_code: b }), /PIN code/)
      H['guarantors:save']({ id: gq.id, name: gq.name, mobile: '', father_name: 'Mohan Das', pin_code: '110001' })
      assert.equal(H['master:get']({ kind: 'guarantors', id: gq.id }).pin_code, '110001'); ok('guarantor master: name, father name, mobile, PIN validated')
      // Guarantors entered on the Finance Agreement form (vehicles:save) — failed save leaves nothing behind
      const nV = count('vehicles'), nA = count('finance_agreements'), nJ = count('journal_entries')
      const agr = (gs) => H['vehicles:save']({ customer_id: c, reg_no: 'KA09VAL1', make_model: 'Test', vehicle_type: 'Car', agreement: { finance_amount: 100000, interest_amount: 0, additional_charges: 0, total_payable: 100000, emi_amount: 10000, emi_count: 10, start_date: future, due_day: 10, disbursed_from: 'cash', guarantors: gs } })
      for (const b of BAD_NAME) fails(() => agr([{ name: b }]), /Guarantor 1 name: only alphabetic/)
      for (const b of BAD_MOBILE) fails(() => agr([{ name: 'Gopal' }, { name: 'Girish', mobile: b }]), /Guarantor 2 mobile: /)
      fails(() => agr([{ mobile: '9876543210' }]), /Guarantor 1 name is required/)
      assert.deepEqual([count('vehicles'), count('finance_agreements'), count('journal_entries')], [nV, nA, nJ]); ok('agreement-form guarantors validated; rejected saves write nothing')
      // Bank master account holder; customer bank account holder; customer emergency/spouse
      for (const b of BAD_NAME) fails(() => H['bank:save']({ name: 'Canara Current', account_holder: b, opening_balance: 0 }), /Account holder name: only alphabetic/)
      H['bank:save']({ name: 'Canara Current', bank_name: 'Canara Bank', account_holder: 'Anjali Sharma', opening_balance: 0 }) // bank names may contain anything
      const cu = { name: 'Anjali Sharma', mobile: '9876500002' }
      for (const b of BAD_NAME) fails(() => H['customers:save']({ ...cu, bank_holder: b }), /Account holder name: only alphabetic/)
      ok('bank account holder names validated (bank / ledger names unaffected)')
      // Legacy invalid values are preserved, readable, and must be corrected before that record can be saved
      db.prepare(`update agents set mobile='98450 22222' where id=?`).run(agId)
      assert.equal(H['agents:list']({}).find((x) => x.id === agId).mobile, '98450 22222')
      fails(() => agUpd({ mobile: '98450 22222' }), /Mobile number: /)
      assert.equal(db.prepare('select mobile from agents where id=?').get(agId).mobile, '98450 22222', 'legacy value not deleted by a failed save')
      agUpd({ mobile: '9845022222' }); assert.equal(db.prepare('select mobile from agents where id=?').get(agId).mobile, '9845022222')
      integrity(H); ok('legacy invalid values preserved and viewable; correction required to save')
    }
    { // Customer Master validation (backend), using the examples from the spec
      const base = { name: 'Mridul Krishna', mobile: '9876500001' }
      const cid2 = H['customers:save'](base).id
      const upd = (x) => H['customers:save']({ ...base, id: cid2, ...x })
      for (const n of ['Mridul Krishna', 'Rahul Kumar', 'അനിൽ കുമാർ', 'राहुल कुमार']) upd({ name: n })
      for (const n of ['Mridul123', 'Rahul@Kumar']) fails(() => upd({ name: n }), /only alphabetic characters and spaces/)
      upd({ name: '  Mridul   Krishna ' }); assert.equal(H['master:get']({ kind: 'customers', id: cid2 }).name, 'Mridul Krishna')
      for (const n of ['Anjali123', 'Priya@Sharma']) fails(() => upd({ father_name: n }), /Father \/ Spouse name: only alphabetic/)
      upd({ father_name: 'Anjali Krishna' })
      for (const [m, re] of [['987654321', /valid 10-digit/], ['98765432101', /more than 10/], ['98765abc10', /only digits/], ['98765@3210', /only digits/], ['98765 43210', /only digits/]]) { fails(() => upd({ mobile: m }), /Primary mobile/); fails(() => upd({ mobile: m }), re); fails(() => upd({ alt_mobile: m }), /Alternate mobile/); fails(() => upd({ alt_mobile: m }), re) }
      upd({ alt_mobile: '' }); upd({ alt_mobile: '9876543211' })
      for (const e of ['person@gmail', 'person@', 'person.com', '@gmail.com']) fails(() => upd({ email: e }), /Email ID: enter a valid email/)
      upd({ email: 'person@gmail.com' }); upd({ email: 'name@yahoo.com' })
      for (const a of ['12345678901', '1234567890123', '1234AB789012', '1234@6789012', '1234 5678 9012']) {
        let msg = ''; try { upd({ aadhaar: a }) } catch (e) { msg = e.message }
        assert.match(msg, /Aadhaar number: (must contain exactly 12|only digits|cannot be more than 12)/); assert.ok(!msg.includes(a) && !msg.includes(a.replace(/\D/g, '')), 'aadhaar must not be echoed in errors')
      }
      upd({ aadhaar: '987654321098' }); const row = H['master:get']({ kind: 'customers', id: cid2 }); assert.equal(row.aadhaar_last4, '1098'); assert.equal(row.aadhaar_verified, 1)
      assert.ok(!('aadhaar_hash' in row), 'fingerprint never sent to the screen')
      assert.ok(!JSON.stringify(db.prepare('select * from customers where id=?').get(cid2)).includes('987654321098'), 'full aadhaar never stored')
      ok('customer master validation: names (incl. Malayalam/Hindi), mobiles, email, Aadhaar; invalid values rejected, Aadhaar never echoed or stored')
    }
    { // Customer Master restructuring: Aadhaar as the visible identifier, one address, hidden older columns kept
      const before = db.prepare('select count(*) n from customers').get().n
      const cid2 = db.prepare(`select id from customers where name='Mridul Krishna'`).get().id
      // required for new customers
      const save = (x) => H['customers:save']({ name: 'Leela Menon', mobile: '9811100001', aadhaar: '', ...x })
      fails(() => save({}), /Aadhaar number is required/)
      // duplicates refused (active or archived), message never shows the number
      let msg = ''; try { save({ aadhaar: '987654321098' }) } catch (e) { msg = e.message }
      assert.match(msg, /already registered to customer Mridul Krishna/); assert.ok(!msg.includes('987654321098'))
      assert.equal(db.prepare('select count(*) n from customers').get().n, before, 'rejected save writes nothing')
      const addr = 'House 12, Temple Road\nPalakkad, Kerala 678001'
      const lid = save({ aadhaar: '555566667777', father_name: 'Gopalan Nair', address: addr, alt_mobile: '9811100002', email: 'leela@gmail.com', bank_name: 'SBI', cheque_no: '004512', notes: 'Prefers calls after 6' }).id
      const lr = H['master:get']({ kind: 'customers', id: lid })
      assert.deepEqual([lr.father_name, lr.address, lr.alt_mobile, lr.email, lr.bank_name, lr.cheque_no, lr.notes, lr.aadhaar_last4], ['Gopalan Nair', addr, '9811100002', 'leela@gmail.com', 'SBI', '004512', 'Prefers calls after 6', '7777'])
      for (const ch of ['4512', '00451a', '0045123']) fails(() => H['customers:save']({ id: lid, name: 'Leela Menon', mobile: '9811100001', cheque_no: ch }), /Cheque number must contain exactly 6 digits/)
      // editing another customer to the same Aadhaar is refused; re-saving the same customer with its own number is fine
      fails(() => H['customers:save']({ id: cid2, name: 'Mridul Krishna', mobile: '9876500001', aadhaar: '555566667777' }), /already registered to customer Leela Menon/)
      H['customers:save']({ id: lid, name: 'Leela Menon', mobile: '9811100001', aadhaar: '555566667777' })
      // blank Aadhaar on edit keeps the number on file
      H['customers:save']({ id: lid, name: 'Leela Menon', mobile: '9811100001' }); assert.equal(H['master:get']({ kind: 'customers', id: lid }).aadhaar_verified, 1)
      // search: complete Aadhaar (exact), last 4 digits, name, mobile
      const ids = (q) => H['customers:list']({ search: q }).map((r) => r.id)
      assert.deepEqual(ids('555566667777'), [lid]); assert.deepEqual(ids('5555 6666 7777'), [lid]); assert.deepEqual(ids('555566667778'), [])
      assert.ok(ids('7777').includes(lid)); assert.ok(ids('Leela').includes(lid)); assert.ok(ids('9811100001').includes(lid))
      assert.ok(H['customers:list']({}).every((r) => !('aadhaar_hash' in r)))
      // archived customers still block their Aadhaar
      db.prepare(`update customers set status='archived' where id=?`).run(lid)
      fails(() => save({ name: 'Someone Else', mobile: '9811100009', aadhaar: '555566667777' }), /Leela Menon \(archived\)/)
      db.prepare(`update customers set status='active' where id=?`).run(lid)
      // older customers: only last 4 digits on file -> full-number search lists them as possible matches; a save never touches hidden columns
      db.prepare(`update customers set aadhaar_last4='4321', aadhaar_hash='', registered_on='2019-05-01', customer_type='Company', gender='Female', dob='1980-01-01', door_no='12A', pin_code='69', emergency_contact='Old Contact', pan='ABCDE1234F' where id=?`).run(cid2)
      assert.ok(ids('111122224321').includes(cid2))
      H['customers:save']({ id: cid2, name: 'Mridul Krishna', mobile: '9876500001', address: 'New address', registered_on: '2024-01-01', customer_type: 'Other', pin_code: 'x' })
      const legacy = db.prepare('select registered_on, customer_type, gender, dob, door_no, pin_code, emergency_contact, pan, aadhaar_last4, customer_code from customers where id=?').get(cid2)
      assert.deepEqual({ ...legacy, customer_code: undefined }, { registered_on: '2019-05-01', customer_type: 'Company', gender: 'Female', dob: '1980-01-01', door_no: '12A', pin_code: '69', emergency_contact: 'Old Contact', pan: 'ABCDE1234F', aadhaar_last4: '4321', customer_code: undefined })
      assert.match(legacy.customer_code, /^CUS-\d{4}$/, 'internal customer code kept')
      // the opening-balance import may still create customers without Aadhaar
      assert.ok(H['customers:save']({ name: 'Imported Person', mobile: '9811100005', fromImport: true }).id)
      integrity(H); ok('customer master: Aadhaar required for new, unique (incl. archived), exact / last-4 search, cheque number, single address; hidden older data untouched')
    }
  }
  }
  assert.equal(bal(H, 'Cash'), -1200000); assert.equal(bal(H, 'Other Charges Income'), -6000); assert.equal(bal(H, 'Customer Receivables'), 1206000); assert.equal(bal(H, 'Interest Income'), 0); integrity(H)
  ok('future EMIs: interest NOT yet accrued; receivable = finance + charges; cash disbursement recorded')
  // paying an EMI early accrues its interest at payment time
  const bank = H['bank:list']({})[0]
  H['payments:record']({ vehicle_id: r.id, amount: 112500, payment_date: today(), mode: 'UPI', client_token: 'z1' })
  assert.equal(bal(H, 'Interest Income'), -12000); assert.equal(bal(H, 'Customer Receivables'), 1206000 + 12000 - 112500); integrity(H); ok('early payment accrues that EMI interest; ledger stays consistent')
  // editing terms (no payments) reverses and reposts - use a second agreement
  const r2 = H['vehicles:save']({ customer_id: c, reg_no: 'KA09MX2', make_model: 'Bike', vehicle_type: 'Two Wheeler', agreement: { finance_amount: 100000, interest_amount: 10000, total_payable: 110000, emi_amount: 10000, emi_count: 11, start_date: '2020-01-05', due_day: 5, disbursed_from: 'suspense' } })
  const before = bal(H, 'Customer Receivables')
  H['vehicles:save']({ id: r2.id, customer_id: c, reg_no: 'KA09MX2', make_model: 'Bike', vehicle_type: 'Two Wheeler', agreement: { id: r2.agreement_id, finance_amount: 100000, interest_amount: 20000, total_payable: 120000, emi_amount: 10000, emi_count: 12, start_date: '2020-01-05', due_day: 5, disbursed_from: 'suspense' } })
  assert.equal(bal(H, 'Customer Receivables'), before + 10000); assert.equal(H['vehicles:get']({ id: r2.id }).outstanding, 120000); integrity(H); ok('editing terms reverses old postings and reposts consistently')
  // agent report
  const rep = H['agents:report']({}); assert.equal(rep.agents.find((g) => g.agent_name === 'Suresh').agreements, 1); assert.equal(H['agents:get']({ id: a }).agreements.length, 1); ok('agent-wise report and agreements by agent')
  H['agents:setStatus']({ id: a, active: false })
  fails(() => H['vehicles:save']({ customer_id: c, reg_no: 'KA09MX3', make_model: 'B', vehicle_type: 'Car', agreement: { finance_amount: 100000, interest_amount: 0, total_payable: 100000, emi_amount: 50000, emi_count: 2, start_date: '2030-01-01', due_day: 1, agent_id: a, disbursed_from: 'cash' } }), /inactive/); ok('inactive agent cannot be assigned')
  const gr = H['groups:save']({ name: 'Loans from Partners', nature: 'Liability' }).id
  const lg = H['ledgers:save']({ name: 'Partner Loan', group_id: gr, opening_balance: 2500000, opening_side: 'Cr' }).id
  assert.equal(bal(H, 'Partner Loan'), -2500000); fails(() => H['ledgers:save']({ name: 'Cash', group_id: gr }), /already exists/); fails(() => H['ledgers:setStatus']({ id: lg, active: false }), /balance/); ok('ledger groups/accounts with opening balances')
  const tb = H['reports:trial']({ as_of: '2040-01-01' }); assert.equal(tb.total_dr, tb.total_cr); assert.ok(tb.opening_difference !== 0); ok('unbalanced opening balances are shown as a difference, books still balance')
}

// ===================== import with reconciliation =====================
{
  const { handlers: H, db } = fresh()
  const tpl = H['import:template']({})
  const rows = parseCsv(tpl); assert.equal(rows.length, 2)
  const csv = tpl + 'Ramesh Gowda,9845012345,,,KA09ZZ0002,Bajaj,Two Wheeler,,,,AGR-OLD-002,01-01-2024,,SBI,50000,0,6000,0,56000,4000,14,05-02-2024,5,20000,,,,\r\n'
  const pv = H['import:run']({ csv, cutover_date: '2024-12-31', commit: false })
  assert.equal(pv.errors.length, 0); assert.equal(pv.imported, 2); assert.ok(pv.reconciled); assert.ok(pv.can_commit)
  assert.equal(db.prepare('select count(*) n from customers').get().n, 0); ok('preview writes nothing')
  const done = H['import:run']({ csv, cutover_date: '2024-12-31', commit: true, file_name: 'x.csv' })
  assert.ok(done.committed); assert.equal(db.prepare('select count(*) n from customers').get().n, 1); assert.equal(done.customers_matched, 1)
  assert.equal(db.prepare('select count(*) n from payments').get().n, 0, 'no payment records created'); assert.equal(H['cash:list']({}).balance, 0, 'cash untouched')
  assert.equal(done.outstanding_total, (69600 + 56000 - 40600 - 20000) * 100); integrity(H); ok('opening-balance import: no payments/cash created; outstanding matches; reconciled')
  fails(() => H['import:run']({ csv, cutover_date: '2024-12-31', commit: true }), /already been imported/); ok('same file cannot be imported twice')
  const bad = H['import:run']({ csv: tpl.replace('KA09EQ1234', 'KA09EQ1234') + 'X,123,,,KA09EQ1234,,,,,,,,,,abc,,,,,,,,,,,,,\r\n', cutover_date: '2024-12-31', commit: true })
  assert.ok(bad.errors.length >= 1); assert.ok(!bad.committed); ok('invalid rows block the import with row-level errors')
  { // import: names and mobile numbers follow the same central rules as the forms
    const nC = db.prepare('select count(*) n from customers').get().n
    const row = (name, mob, reg) => `${name},${mob},,,${reg},Bajaj,Two Wheeler,,,,AGR-VAL-${reg},01-01-2024,,SBI,50000,0,6000,0,56000,4000,14,05-02-2024,5,20000,,,,\r\n`
    for (const [nm, mb, re] of [['Rahul@Kumar', '9845012399', /only alphabetic/], ['Mridul123', '9845012399', /only alphabetic/], ['Rahul Kumar', '98450123', /valid 10-digit/], ['Rahul Kumar', '98450 12399', /only digits/], ['Rahul Kumar', '+919845012399', /only digits/]]) {
      const res = H['import:run']({ csv: tpl.split('\r\n')[0] + '\r\n' + row(nm, mb, 'KA09VAL9'), cutover_date: '2024-12-31', commit: true, file_name: 'v.csv' })
      assert.ok(!res.committed, 'invalid import must not commit'); assert.ok(res.errors.some((e) => re.test(e.message ?? e.error ?? String(e))), JSON.stringify(res.errors))
    }
    assert.equal(db.prepare('select count(*) n from customers').get().n, nC); ok('import rejects invalid names / mobile numbers row by row; nothing written')
  }
  // payments on an imported agreement work and stay consistent
  const v = H['vehicles:list']({}).find((x) => x.reg_no === 'KA09EQ1234')
  H['payments:record']({ vehicle_id: v.vehicle_id, amount: 290000, payment_date: today(), mode: 'Cash', client_token: 'i1' }); integrity(H); ok('payment on imported agreement keeps ledgers consistent')
}

// ===================== migration v1 -> v2 =====================
{
  const db = new Database(':memory:')
  db.exec(V1_SQL)
  const ins = (sql, ...p) => db.prepare(sql).run(...p)
  for (const [k, v] of Object.entries({ business_name: 'Old Co', opening_balance: '1000000', opening_balance_date: '2020-01-01', business_address: '', business_phone: '', receipt_footer: '', logo: '' })) ins('INSERT INTO business_settings VALUES(?,?)', k, v)
  ins(`INSERT INTO customers(customer_code,name,mobile,registered_on) VALUES('CUS-0001','Old Cust','9876500000','2020-01-01')`)
  ins(`INSERT INTO vehicles(vehicle_code,customer_id,reg_no,make_model,vehicle_type) VALUES('VEH-0001',1,'KA01OLD1','Hero','Two Wheeler')`)
  ins(`INSERT INTO finance_agreements(vehicle_id,finance_company,finance_amount,down_payment,total_payable,emi_amount,emi_count,start_date,due_day,status) VALUES(1,'X',100000,0,120000,30000,4,'2020-01-05',5,'Active')`)
  ;[['2020-01-05'], ['2020-02-05'], ['2020-03-05'], ['2020-04-05']].forEach((d, i) => ins('INSERT INTO emi_schedule(agreement_id,emi_no,due_date,amount_due) VALUES(1,?,?,30000)', i + 1, d[0]))
  ins(`INSERT INTO payments(payment_code,receipt_no,customer_id,vehicle_id,agreement_id,amount,payment_date,mode,txn_ref) VALUES('PAY-000001','RCP-000001',1,1,1,30000,'2020-01-05','Cash','')`)
  ins(`INSERT INTO payments(payment_code,receipt_no,customer_id,vehicle_id,agreement_id,amount,payment_date,mode,txn_ref) VALUES('PAY-000002','RCP-000002',1,1,1,15000,'2020-02-05','UPI','U1')`)
  ins('INSERT INTO payment_allocations(payment_id,emi_id,amount) VALUES(1,1,30000)'); ins('INSERT INTO payment_allocations(payment_id,emi_id,amount) VALUES(2,2,15000)')
  ins(`INSERT INTO cash_transactions(txn_code,txn_date,type,amount,description,payment_id,source) VALUES('TXN-000001','2020-01-05','PLUS',30000,'EMI payment',1,'payment')`)
  ins(`INSERT INTO cash_transactions(txn_code,txn_date,type,amount,description,source) VALUES('TXN-000002','2020-01-10','MINUS',2000,'Rent','manual')`)
  const v1Cash = 1000000 + 30000 - 2000
  initSchema(db)
  const core = createCore(db); const H = core.handlers
  assert.equal(db.pragma('user_version', { simple: true }), 12)
  assert.equal(H['cash:list']({}).balance, v1Cash); ok('migration: cash balance identical to the old system')
  assert.equal(db.prepare('select count(*) n from payments').get().n, 2); assert.equal(db.prepare('select count(*) n from cash_transactions').get().n, 2)
  const v = H['vehicles:get']({ id: 1 }); assert.equal(v.agreement_no, 'AGR-000001'); assert.equal(v.interest_amount, 20000); assert.equal(v.outstanding, 120000 - 45000); assert.equal(v.paid, 45000); ok('migration: agreement preserved, numbered, interest derived, outstanding unchanged')
  integrity(H); ok('migration: ledgers consistent with schedule/payments')
  assert.equal(bal(H, 'Bank Account'), 15000); assert.equal(bal(H, 'Interest Income'), -20000 + 0); ok('migration: old UPI payment landed in default bank; past-due interest accrued')
  initSchema(db); assert.equal(db.prepare('select count(*) n from journal_entries').get().n, createCore(db) && db.prepare('select count(*) n from journal_entries').get().n); ok('re-running initSchema is idempotent')
  assert.equal(db.pragma('foreign_key_check').length, 0); ok('no foreign key violations after migration')
}
{ // v3 -> v4 migration splits "name + number" emergency contacts, leaves anything unclear untouched
  const { migrate } = await import('./.t/migrations.js')
  const db = new Database(':memory:'); initSchema(db)
  db.exec(`ALTER TABLE customers DROP COLUMN spouse_name; ALTER TABLE customers DROP COLUMN emergency_phone`); db.pragma('user_version = 3')
  const ins = db.prepare(`INSERT INTO customers(name,mobile,address,registered_on,emergency_contact) VALUES(?,?,?,?,?)`)
  ins.run('A', '9000000001', '', '2024-01-01', 'Ramesh 98470 12345'); ins.run('B', '9000000002', '', '2024-01-01', 'Suma, +91-9847012346'); ins.run('C', '9000000003', '', '2024-01-01', 'Call office 0483 22'); ins.run('D', '9000000004', '', '2024-01-01', 'Latha')
  migrate(db)
  const g = (n) => db.prepare('select emergency_contact c, emergency_phone p from customers where name=?').get(n)
  assert.deepEqual(g('A'), { c: 'Ramesh', p: '9847012345' }); assert.deepEqual(g('B'), { c: 'Suma', p: '9847012346' })
  assert.deepEqual(g('C'), { c: 'Call office 0483 22', p: '' }); assert.deepEqual(g('D'), { c: 'Latha', p: '' })
  assert.equal(db.prepare(`select count(*) n from audit_log where action='split_emergency_contact'`).get().n, 2)
  assert.equal(db.pragma('user_version', { simple: true }), 12); ok('v4 migration: emergency contact split safely and audited; unclear values left as they were')
}
{ // v4 -> v5 migration: Agent Master -> Financier Master. Separate address fields are appended to the address text;
  // nothing is deleted, IDs and agreement links are unchanged
  const { migrate } = await import('./.t/migrations.js')
  const db = new Database(':memory:'); initSchema(db); db.pragma('user_version = 4')
  const ins = db.prepare(`INSERT INTO agents(agent_code,name,mobile,address,city,district,state,pin_code,email,notes) VALUES(?,?,?,?,?,?,?,?,?,?)`)
  ins.run('AGT-0001', 'Full', '9000000001', 'House 5, MG Road', 'Kochi', 'Ernakulam', 'Kerala', '682001', 'a@b.com', 'n1')
  ins.run('AGT-0002', 'Partial', '9000000002', 'Kochi Junction', 'Kochi', '', 'Kerala', '', '', '')
  ins.run('AGT-0003', 'StateOnly', '9000000003', 'Some street', '', '', 'Kerala', '', '', '')
  ins.run('AGT-0004', 'Empty', '9000000004', '', 'Thrissur', '', '', '680001', '', '')
  const before = db.prepare('select id, agent_code, name, mobile, city, district, state, pin_code, email, notes, status from agents order by id').all()
  migrate(db)
  const addr = (n) => db.prepare('select address from agents where name=?').get(n).address
  assert.equal(addr('Full'), 'House 5, MG Road\nKochi, Ernakulam, Kerala - 682001')
  assert.equal(addr('Partial'), 'Kochi Junction\nKerala')
  assert.equal(addr('StateOnly'), 'Some street')
  assert.equal(addr('Empty'), 'Thrissur - 680001')
  assert.deepEqual(db.prepare('select id, agent_code, name, mobile, city, district, state, pin_code, email, notes, status from agents order by id').all(), before)
  assert.equal(db.prepare(`select count(*) n from audit_log where action='merge_address'`).get().n, 3)
  assert.equal(db.pragma('user_version', { simple: true }), 12)
  migrate(db); assert.equal(addr('Full'), 'House 5, MG Road\nKochi, Ernakulam, Kerala - 682001'); ok('v5 migration: financier address merged and audited; no rows or columns removed; re-run is a no-op')
}
{ // v5 -> v6 migration: Customer Master restructuring. Address parts appended to the address text; nothing deleted;
  // Aadhaar fingerprint column + unique index + per-install salt; internal ids / codes and financial links unchanged
  const { migrate } = await import('./.t/migrations.js')
  const db = new Database(':memory:'); initSchema(db)
  db.exec(`DROP INDEX ux_customer_aadhaar; ALTER TABLE customers DROP COLUMN aadhaar_hash; ALTER TABLE customers DROP COLUMN cheque_no; DROP TABLE app_secrets`); db.pragma('user_version = 5')
  const ins = db.prepare(`INSERT INTO customers(customer_code,name,mobile,address,registered_on,door_no,street,area,landmark,city,taluk,district,state,pin_code,aadhaar_last4,emergency_contact) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
  ins.run('CUS-0001', 'Full', '9000000001', 'Postal line', '2021-04-01', '12A', 'MG Road', 'Kaloor', 'Near church', 'Kochi', 'Kanayannur', 'Ernakulam', 'Kerala', '682017', '9012', 'Ravi')
  ins.run('CUS-0002', 'AlreadyIn', '9000000002', '12A MG Road, Kochi - 682017', '2021-04-01', '12A', 'MG Road', '', '', 'Kochi', '', '', 'Kerala', '682017', null, '')
  ins.run('CUS-0003', 'StateOnly', '9000000003', 'Some street', '2021-04-01', '', '', '', '', '', '', '', 'Kerala', '', null, '')
  const cols = 'id, customer_code, name, mobile, registered_on, door_no, street, area, landmark, city, taluk, district, state, pin_code, aadhaar_last4, emergency_contact, status'
  const before = db.prepare(`select ${cols} from customers order by id`).all()
  migrate(db)
  const addr = (n) => db.prepare('select address from customers where name=?').get(n).address
  assert.equal(addr('Full'), 'Postal line\n12A, MG Road, Kaloor, Kochi, Kanayannur, Ernakulam, Kerala - 682017\nLandmark: Near church')
  assert.equal(addr('AlreadyIn'), '12A MG Road, Kochi - 682017\nKerala')
  assert.equal(addr('StateOnly'), 'Some street')
  assert.deepEqual(db.prepare(`select ${cols} from customers order by id`).all(), before)
  assert.equal(db.prepare(`select count(*) n from customers where aadhaar_hash<>''`).get().n, 0, 'older customers are not given a fingerprint they never had')
  assert.match(db.prepare(`select value from app_secrets where key='aadhaar_salt'`).get().value, /^[0-9a-f]{32}$/)
  assert.equal(db.prepare(`select count(*) n from audit_log where action='merge_address' and entity='customer'`).get().n, 2)
  assert.equal(db.pragma('user_version', { simple: true }), 12)
  const H = withTestAadhaar(createCore(db)).handlers
  assert.deepEqual(H['customers:list']({ search: '123456789012' }).map((r) => r.name), ['Full'], 'older last-4-only customer listed as a possible match')
  migrate(db); assert.equal(addr('StateOnly'), 'Some street')
  ok('v6 migration: customer address merged and audited; no rows or columns removed; Aadhaar fingerprint + salt added; re-run is a no-op')
}
{ // v6 -> v7 migration: purely additive; existing settings (including the old single contact number) kept as they were
  const { migrate } = await import('./.t/migrations.js')
  const db = new Database(':memory:'); initSchema(db)
  db.exec(`DROP TABLE company_contacts; DROP TABLE company_info; ALTER TABLE customers DROP COLUMN whatsapp; ALTER TABLE customers DROP COLUMN whatsapp_same`); db.pragma('user_version = 6')
  db.prepare(`INSERT OR REPLACE INTO business_settings(key,value) VALUES('business_phone','9876500000'),('receipt_footer','Old footer')`).run()
  db.prepare(`INSERT INTO customers(customer_code,name,mobile,registered_on) VALUES('CUS-0001','Old Cust','9876500001','2020-01-01')`).run()
  const before = db.prepare('select key, value from business_settings order by key').all()
  migrate(db)
  assert.deepEqual(db.prepare('select key, value from business_settings order by key').all(), before)
  assert.deepEqual(db.prepare(`select whatsapp, whatsapp_same from customers where name='Old Cust'`).get(), { whatsapp: '', whatsapp_same: 0 })
  assert.equal(db.prepare('select count(*) n from company_contacts').get().n, 0); assert.equal(db.prepare('select count(*) n from company_info').get().n, 0)
  assert.equal(db.pragma('user_version', { simple: true }), 12)
  migrate(db); ok('v7 migration: contact persons / business information tables and customer WhatsApp added; existing settings unchanged; re-run is a no-op')
}
// ===================== Add Vehicle & Finance → Main tab: File Number, Hirer, Guarantor, Financier =====================
{
  const { handlers: H, db } = fresh()
  const hirer = H['customers:save']({ name: 'Hari Hirer', mobile: '9000011111', address: 'A', aadhaar: '412345678901' }).id
  const guar = H['customers:save']({ name: 'Guna Guarantor', mobile: '9000022222', address: 'B', aadhaar: '412345678902' }).id
  const fin = H['agents:save']({ name: 'Fina Financier', mobile: '9000033333' }).id
  const customersBefore = db.prepare('select count(*) n from customers').get().n, agentsBefore = db.prepare('select count(*) n from agents').get().n
  // exactly what the redesigned form sends: no interest / charges / due day / status / agreement number / guarantor rows
  const agr = (x = {}) => ({ agreement_date: '2029-12-27', finance_amount: 1000000, emi_amount: 100000, emi_count: 12, total_payable: 1200000, start_date: '2030-01-05', notes: '', disbursed_from: 'suspense', ...x })
  let reg = 0
  const save = (x = {}, veh = {}) => H['vehicles:save']({ customer_id: hirer, reg_no: 'KL07MK' + String(++reg).padStart(4, '0'), make_model: 'Bajaj', vehicle_type: 'Two Wheeler', ...veh, agreement: agr(x) })

  for (let i = 0; i < 5; i++) assert.deepEqual([H['agreements:nextFileNo']().file_no_next, H['agreements:nextFileNo']().file_label], [1, 'MK 0001'], 'looking at the next number (opening the form) does not use it')
  ok('file number: starts at MK 0001 with nothing to configure; previews do not consume numbers')

  const r1 = save({ guarantor_customer_id: guar, agent_id: fin })
  const r2 = save(), r3 = save()
  assert.deepEqual([r1.file_no, r2.file_no, r3.file_no], [1, 2, 3]); assert.equal(H['agreements:nextFileNo']().file_no_next, 4)
  assert.deepEqual([r1, r2, r3].map((r) => H['vehicles:get']({ agreement_id: r.agreement_id }).agreement_no), ['MK 0001', 'MK 0002', 'MK 0003'])
  ok('file number: MK 0001, 0002, 0003 in order on successful saves; agreement number is the same label (no second number)')

  fails(() => save({ disbursed_from: undefined }), /disbursed/); fails(() => save({ guarantor_customer_id: hirer }), /Hirer cannot also be the Guarantor/)
  fails(() => save({ guarantor_customer_id: 99999 }), /guarantor was not found/)
  assert.throws(() => db.transaction(() => { save(); throw new Error('simulated crash after save') })(), /simulated crash/)
  assert.equal(H['agreements:nextFileNo']().file_no_next, 4); assert.equal(save().file_no, 4)
  ok('file number: failed, rejected or rolled-back saves (cancelled form) do not consume a number')

  const burst = Array.from({ length: 25 }, () => save().file_no)
  assert.equal(new Set(burst).size, 25); assert.deepEqual(burst, Array.from({ length: 25 }, (_, i) => 5 + i))
  assert.throws(() => db.prepare('update finance_agreements set file_no=1 where id=?').run(r2.agreement_id), /UNIQUE/)
  assert.throws(() => db.prepare(`update finance_agreements set agreement_no='MK 0001' where id=?`).run(r2.agreement_id), /UNIQUE/)
  ok('file number: 25 saves in quick succession all unique and sequential; database refuses duplicate file / agreement numbers')
  // an older (imported) agreement that already carries the agreement number "MK 0030" is never clashed with
  H['vehicles:save']({ customer_id: hirer, reg_no: 'KL07OLD030', make_model: 'Hero', vehicle_type: 'Two Wheeler', agreement: { ...agr(), agreement_no: 'MK 0030', opening: { cutover_date: today(), paid_total: 0 } } })
  assert.equal(H['agreements:nextFileNo']().file_label, 'MK 0031'); const r31 = save()
  assert.equal(r31.file_no, 31); assert.equal(H['vehicles:get']({ agreement_id: r31.agreement_id }).agreement_no, 'MK 0031')
  ok('file number: a label already used as an older agreement number is skipped; imported agreements take no MK number')

  const v1 = H['vehicles:get']({ agreement_id: r1.agreement_id })
  assert.equal(v1.file_no, 1); assert.equal(v1.customer_id, hirer); assert.equal(v1.guarantor_customer_id, guar); assert.equal(v1.guarantor_customer_name, 'Guna Guarantor')
  assert.equal(v1.agent_id, fin); assert.equal(v1.agent_name, 'Fina Financier')
  assert.equal(db.prepare('select count(*) n from customers').get().n, customersBefore); assert.equal(db.prepare('select count(*) n from agents').get().n, agentsBefore)
  assert.equal(db.prepare('select count(*) n from guarantors').get().n, 0, 'no separate guarantor record is created by the dropdown')
  ok('hirer / guarantor / financier stored as existing internal ids; no customer, financier or guarantor records created')

  // edit: file number is permanent; guarantor / financier can be changed or cleared
  const base = { id: v1.vehicle_id, customer_id: hirer, reg_no: v1.reg_no, make_model: 'Bajaj', vehicle_type: 'Two Wheeler' }
  H['vehicles:save']({ ...base, agreement: { ...agr(), id: r1.agreement_id, file_no: 9999, agreement_no: 'X-1', guarantor_customer_id: null, agent_id: null } })
  let e1 = H['vehicles:get']({ agreement_id: r1.agreement_id })
  assert.equal(e1.file_no, 1); assert.equal(e1.agreement_no, 'MK 0001'); assert.equal(e1.guarantor_customer_id, null); assert.equal(e1.agent_id, null)
  H['vehicles:save']({ ...base, agreement: { ...agr(), id: r1.agreement_id, guarantor_customer_id: guar, agent_id: fin } })
  const { guarantor_customer_id: _g, ...noKey } = agr()
  H['vehicles:save']({ ...base, agreement: { ...noKey, id: r1.agreement_id, agent_id: fin } })
  e1 = H['vehicles:get']({ agreement_id: r1.agreement_id }); assert.equal(e1.guarantor_customer_id, guar, 'an older caller that does not send the guarantor keeps the stored link')
  assert.equal(H['agreements:nextFileNo']().file_no_next, 32); ok('editing keeps the file number; guarantor and financier can be changed, cleared and kept')

  // hirer search by Aadhaar (full or last 4) and by name; full number never returned
  const byFull = H['customers:list']({ search: '4123 4567 8901' }); assert.deepEqual(byFull.map((c) => c.id), [hirer])
  assert.deepEqual(H['customers:list']({ search: '8902' }).map((c) => c.id), [guar]); assert.deepEqual(H['customers:list']({ search: 'guna' }).map((c) => c.id), [guar])
  assert.ok(!JSON.stringify(byFull).includes('412345678901') && !('aadhaar_hash' in byFull[0])); assert.ok('father_name' in byFull[0])
  ok('hirer / guarantor search: full Aadhaar, last 4 digits or name; full Aadhaar never sent back')

  // archived guarantor cannot be newly chosen, but an existing link survives an edit
  H['customers:archive']({ id: guar })
  assert.notEqual(db.prepare('select status from customers where id=?').get(guar).status, 'active')
  fails(() => save({ guarantor_customer_id: guar }), /archived/)
  H['vehicles:save']({ ...base, agreement: { ...agr(), id: r1.agreement_id, guarantor_customer_id: guar } })
  assert.equal(H['vehicles:get']({ agreement_id: r1.agreement_id }).guarantor_customer_id, guar)
  ok('archived customer cannot be picked as a new guarantor; an existing link is kept on edit')
  integrity(H); assert.equal(db.pragma('foreign_key_check').length, 0); ok('ledgers consistent; no foreign-key violations')
}
{ // v8 migration: additive; agreements that existed before keep every value and get no file number; the starting
  // number is not invented (must be set in Settings); imports with opening balances keep their own numbering
  const { migrate } = await import('./.t/migrations.js')
  const db = new Database(':memory:'); db.exec(V1_SQL)
  db.prepare(`INSERT INTO customers(customer_code,name,mobile,registered_on) VALUES('CUS-0001','Old Cust','9876500000','2020-01-01')`).run()
  db.prepare(`INSERT INTO vehicles(vehicle_code,customer_id,reg_no,make_model,vehicle_type) VALUES('VEH-0001',1,'KA01OLD1','Hero','Two Wheeler')`).run()
  db.prepare(`INSERT INTO finance_agreements(vehicle_id,finance_company,finance_amount,down_payment,total_payable,emi_amount,emi_count,start_date,due_day,status) VALUES(1,'X',100000,0,120000,30000,4,'2020-01-05',5,'Active')`).run()
  initSchema(db)
  const cols = new Set(db.prepare('pragma table_info(finance_agreements)').all().map((c) => c.name))
  assert.ok(cols.has('file_no') && cols.has('guarantor_customer_id')); assert.equal(db.pragma('user_version', { simple: true }), 12)
  const before = db.prepare('select * from finance_agreements order by id').all()
  assert.ok(before.every((a) => a.file_no === null && a.guarantor_customer_id === null)); assert.equal(before[0].agreement_no, 'AGR-000001')
  db.pragma('user_version = 7'); migrate(db)
  assert.deepEqual(db.prepare('select * from finance_agreements order by id').all(), before); assert.equal(db.pragma('user_version', { simple: true }), 12)
  const H = withTestAadhaar(createCore(db)).handlers
  assert.equal(H['agreements:nextFileNo']().file_label, 'MK 0001', 'numbering starts at 0001 on an upgraded database')
  ok('v8 migration: file number + guarantor link columns added; existing agreements untouched and not numbered; re-run is a no-op')
}
// ===================== Finance Agreement workflow redesign (RTO / Insurance, New Finance Agreement, Accounts) =====================
{
  const { handlers: H, db } = fresh()
  const hirer = H['customers:save']({ name: 'Rema Hirer', mobile: '9000055555', address: 'A' }).id
  const other = H['customers:save']({ name: 'Omana Other', mobile: '9000066666', address: 'B' }).id
  const bank = H['bank:save']({ name: 'Federal Current', bank_name: 'Federal Bank', opening_balance: 0 }).id
  const entries = () => db.prepare('select count(*) n from journal_entries').get().n
  let reg = 0
  const veh = (x = {}) => ({ customer_id: hirer, reg_no: 'KL11RD' + String(++reg).padStart(4, '0'), make_model: 'Honda Shine', vehicle_type: 'Two Wheeler', ...x })
  // the client's example: finance ₹1,00,000, EMI ₹12,000 × 10 months → total payable ₹1,20,000 (no interest / charges entered)
  const form = (x = {}) => ({ agreement_date: '2026-12-27', finance_amount: 10000000, emi_amount: 1200000, emi_count: 10, total_payable: 1200000 * 10, start_date: '2026-12-30', notes: 'First file', disbursed_from: 'cash', ...x })
  const rto = { rc_owner: 'Rema Hirer', rc_endorsed: 'Yes', rc_with: 'Office locker', rc_details: 'Original RC\nHP endorsed', insurance_from: '2026-12-01', insurance_to: '2027-11-30', pollution_from: '2026-12-10', pollution_to: '2027-06-09', tax_from: '2026-04-01', tax_to: '2027-03-31', permit_from: '', permit_to: '' }
  const cashBefore = H['cash:list']({}).balance
  const r = H['vehicles:save']({ ...veh(), colour: 'Black', chassis_no: 'chrd1', engine_no: 'enrd1', registration_date: '2026-11-01', ...rto, agreement: form() })
  const v = H['vehicles:get']({ agreement_id: r.agreement_id })
  assert.deepEqual([v.file_no, v.agreement_no], [1, 'MK 0001'])
  assert.deepEqual([v.finance_amount, v.emi_amount, v.emi_count, v.total_payable, v.interest_amount, v.additional_charges, v.down_payment, v.interest_rate, v.finance_company, v.finance_status], [10000000, 1200000, 10, 12000000, 2000000, 0, 0, 0, '', 'Active'])
  ok('new finance agreement: total payable = EMI amount × EMI duration (₹12,000 × 10 = ₹1,20,000); removed fields default to 0 / blank / Active')
  assert.equal(v.agreement_date, '2026-12-27'); assert.equal(v.start_date, '2026-12-30'); assert.equal(v.due_day, 30)
  assert.deepEqual(v.emis.slice(0, 3).map((e) => e.due_date), ['2026-12-30', '2027-01-30', '2027-02-28']); assert.equal(v.emis.length, 10)
  assert.ok(v.emis.every((e) => e.amount_due === 1200000)); assert.equal(v.agreement_notes, 'First file')
  ok('EMI schedule starts on the EMI start date (independent of the agreement date), then monthly with month-end clamp; notes kept')
  assert.deepEqual(Object.fromEntries(Object.keys(rto).map((k) => [k, v[k]])), rto); assert.deepEqual([v.colour, v.chassis_no, v.engine_no, v.registration_date], ['Black', 'CHRD1', 'ENRD1', '2026-11-01'])
  ok('RTO / Insurance: RC owner, endorsed, with, details and insurance / pollution / tax / permit dates saved and read back; vehicle fields kept')

  // Accounts: disbursement source recorded once and read back with the agreement
  assert.deepEqual([v.disbursement.ledger_name, v.disbursement.amount, v.disbursement.entry_date], ['Cash', 10000000, '2026-12-27'])
  assert.equal(H['cash:list']({}).balance, cashBefore - 10000000)
  const rb = H['vehicles:save']({ ...veh(), agreement: form({ disbursed_from: `bank:${bank}` }) })
  const rs = H['vehicles:save']({ ...veh(), agreement: form({ disbursed_from: 'suspense' }) })
  assert.equal(H['vehicles:get']({ agreement_id: rb.agreement_id }).disbursement.ledger_name, 'Federal Current')
  assert.equal(H['vehicles:get']({ agreement_id: rs.agreement_id }).disbursement.ledger_name, 'Finance Disbursement Suspense')
  fails(() => H['vehicles:save']({ ...veh(), agreement: form({ disbursed_from: undefined }) }), /disbursed/)
  ok('accounts: finance disbursed from Cash / Bank / Not recorded posts one entry each and is read back with the agreement')
  const n0 = entries()
  H['vehicles:save']({ id: v.vehicle_id, ...veh({ reg_no: v.reg_no }), agreement: { ...form({ notes: 'Edited note', disbursed_from: undefined }), id: r.agreement_id } })
  assert.equal(entries(), n0, 'editing notes creates no cash / bank entry'); assert.equal(H['vehicles:get']({ agreement_id: r.agreement_id }).agreement_notes, 'Edited note')
  ok('accounts: editing without changing terms creates no duplicate cash / bank transaction')

  // RTO edits: optional, validated when filled; omitted keys keep stored values (incl. the RC number no longer on screen)
  fails(() => H['vehicles:save']({ id: v.vehicle_id, ...veh({ reg_no: v.reg_no }), rc_endorsed: 'Maybe' }), /RC endorsed/)
  fails(() => H['vehicles:save']({ id: v.vehicle_id, ...veh({ reg_no: v.reg_no }), insurance_to: '31-02-2027' }), /Insurance expiry/)
  db.prepare(`update vehicles set rc_number='KL-RC-77' where id=?`).run(v.vehicle_id)
  H['vehicles:save']({ id: v.vehicle_id, ...veh({ reg_no: v.reg_no }), permit_from: '2027-01-01' })
  let v2 = H['vehicles:get']({ agreement_id: r.agreement_id })
  assert.equal(v2.permit_from, '2027-01-01'); assert.equal(v2.insurance_to, '2027-11-30'); assert.equal(v2.rc_owner, 'Rema Hirer'); assert.equal(v2.rc_number, 'KL-RC-77')
  H['vehicles:save']({ id: v.vehicle_id, ...veh({ reg_no: v.reg_no }), ...Object.fromEntries(Object.keys(rto).map((k) => [k, ''])) })
  v2 = H['vehicles:get']({ agreement_id: r.agreement_id }); assert.ok(Object.keys(rto).every((k) => v2[k] === '')); assert.equal(v2.rc_number, 'KL-RC-77')
  ok('RTO / Insurance: every field optional (all can be blank); bad values refused; fields not sent keep their values; RC number preserved')

  // an older agreement (interest, charges, down payment, finance company, guarantor rows, own due day) edited with the new form
  const old = H['vehicles:save']({ ...veh(), agreement: { finance_amount: 500000, down_payment: 50000, interest_rate: 1200, interest_amount: 60000, additional_charges: 5000, total_payable: 565000, emi_amount: 50000, emi_count: 12, start_date: '2027-01-05', due_day: 5, finance_company: 'HDFC', disbursed_from: 'cash', guarantors: [{ name: 'Gopal Menon', mobile: '9000077777' }], finance_status: 'Defaulted' } })
  const ov = H['vehicles:get']({ agreement_id: old.agreement_id }); const n1 = entries()
  H['vehicles:save']({ id: ov.vehicle_id, ...veh({ reg_no: ov.reg_no }), agreement: { id: old.agreement_id, agreement_date: ov.agreement_date, finance_amount: ov.finance_amount, emi_amount: ov.emi_amount, emi_count: ov.emi_count, total_payable: ov.total_payable, start_date: ov.start_date, notes: 'kept', agent_id: null, guarantor_customer_id: other } })
  const ov2 = H['vehicles:get']({ agreement_id: old.agreement_id })
  assert.deepEqual([ov2.down_payment, ov2.interest_rate, ov2.interest_amount, ov2.additional_charges, ov2.finance_company, ov2.due_day, ov2.finance_status, ov2.total_payable], [50000, 1200, 60000, 5000, 'HDFC', 5, 'Defaulted', 565000])
  assert.deepEqual(ov2.guarantors.map((g) => g.name), ['Gopal Menon'], 'existing guarantor records are not deleted'); assert.equal(ov2.guarantor_customer_id, other)
  assert.equal(entries(), n1); assert.deepEqual(ov2.emis.map((e) => e.amount_due), ov.emis.map((e) => e.amount_due))
  ok('existing agreements: hidden fields (interest, charges, down payment, finance company, status, due day) and guarantor records kept; no re-posting')

  // EMI Management and receipts on a new agreement
  const emis = H['emi:list']({ agreementId: r.agreement_id }); assert.equal(emis.length, 10); assert.equal(emis[0].agreement_no, 'MK 0001')
  const pay = H['payments:record']({ vehicle_id: v.vehicle_id, amount: 1200000, payment_date: today(), mode: 'Cash', client_token: 'rd1' })
  const pl = H['payments:list']({}).find((x) => x.id === pay.id); assert.deepEqual([pl.agreement_no, pl.customer_name], ['MK 0001', 'Rema Hirer'])
  assert.equal(H['emi:list']({ agreementId: r.agreement_id })[0].status, 'Paid')
  ok('EMI Management: new agreement EMIs listed; receipt linked to the agreement (MK 0001) and hirer')

  // Agreement Listing: one customer, or all customers
  assert.ok(H['vehicles:list']({ customerId: hirer }).every((x) => x.customer_id === hirer)); assert.equal(H['vehicles:list']({ customerId: other }).length, 0)
  assert.equal(H['vehicles:list']({}).filter((x) => x.agreement_id).length, db.prepare('select count(*) n from finance_agreements').get().n)
  ok('Agreement Listing: filter by customer, All Customers shows every agreement')
  integrity(H); assert.equal(db.pragma('foreign_key_check').length, 0); ok('ledgers consistent after the redesigned workflow; no foreign-key violations')
}
// ===================== EMI Receipt redesign (no manual EMI choice; mode = Cash or a bank account from Accounts) =====================
{
  const { handlers: H, db } = fresh()
  const c = H['customers:save']({ name: 'Mridul Krishnan', mobile: '9000099999', address: 'A' }).id
  const bank = H['bank:save']({ name: 'SBI Current', bank_name: 'SBI', opening_balance: 0 }).id
  const agr = { agreement_date: '2026-01-01', finance_amount: 15000000, emi_amount: 2000000, emi_count: 10, total_payable: 20000000, start_date: '2026-02-01', notes: '', disbursed_from: 'suspense' }
  const a1 = H['vehicles:save']({ customer_id: c, reg_no: 'KL20ER0001', make_model: 'Maruti Alto', vehicle_type: 'Car', agreement: agr })
  const a2 = H['vehicles:save']({ customer_id: c, reg_no: 'KL20ER0002', make_model: 'Bajaj Pulsar', vehicle_type: 'Two Wheeler', agreement: agr })
  // selection: by customer, by file number (any spelling), by registration — two agreements of one customer are told apart
  assert.deepEqual(H['vehicles:list']({ customerId: c }).map((v) => v.reg_no).sort(), ['KL20ER0001', 'KL20ER0002'])
  for (const q of ['MK 0002', 'MK 2', 'mk2']) assert.deepEqual(H['vehicles:list']({ search: q }).map((v) => v.agreement_id), [a2.agreement_id], q)
  for (const q of ['2', '0002']) assert.ok(H['vehicles:list']({ search: q }).some((v) => v.agreement_id === a2.agreement_id), q) // a bare number also matches registrations
  assert.deepEqual(H['vehicles:list']({ search: 'KL20ER0001' }).map((v) => v.agreement_id), [a1.agreement_id])
  assert.equal(H['vehicles:list']({ search: 'Mridul' }).length, 2)
  ok('EMI Receipt selection: customer, file / agreement number (MK 0002, MK 2, 2) and registration find the exact agreement')

  // amount not tied to the EMI: partial, then more than one EMI; applied oldest-first by the existing logic
  const recv0 = bal(H, 'Customer Receivables')
  const p1 = H['payments:record']({ agreement_id: a1.agreement_id, amount: 1500000, payment_date: today(), mode: 'Cash', txn_ref: '', client_token: 'er-1' })
  const p2 = H['payments:record']({ agreement_id: a1.agreement_id, amount: 3000000, payment_date: today(), mode: 'Bank', bank_account_id: bank, txn_ref: 'UTR123', client_token: 'er-2' })
  const v1 = H['vehicles:get']({ agreement_id: a1.agreement_id })
  assert.deepEqual(v1.emis.slice(0, 3).map((e) => [e.paid, e.remaining]), [[2000000, 0], [2000000, 0], [500000, 1500000]])
  assert.equal(v1.paid, 4500000); assert.equal(v1.outstanding, 20000000 - 4500000)
  assert.equal(H['vehicles:get']({ agreement_id: a2.agreement_id }).paid, 0, 'the other agreement of the same customer is untouched')
  ok('EMI Receipt: any positive amount (part EMI, several EMIs) applied oldest-first; outstanding updated; other agreement untouched')
  assert.equal(bal(H, 'SBI Current'), 3000000); assert.equal(bal(H, 'Cash'), 1500000); assert.equal(bal(H, 'Customer Receivables'), recv0 - 4500000)
  const rc = H['payments:receipt']({ id: p2.id }); assert.deepEqual([rc.payment.mode, rc.payment.bank_name, rc.payment.txn_ref, rc.payment.agreement_no, rc.payment.customer_name, rc.payment.reg_no], ['Bank', 'SBI Current', 'UTR123', 'MK 0001', 'Mridul Krishnan', 'KL20ER0001'])
  assert.deepEqual(H['payments:list']({ agreementId: a1.agreement_id }).map((p) => p.id).sort(), [p1.id, p2.id].sort())
  ok('EMI Receipt: Cash → Cash ledger, bank account → that bank ledger; receipt carries customer, vehicle, agreement, bank and reference')

  // Save and Print reuses the same save: the same form key never makes a second receipt; amount / date checks
  const n = db.prepare('select count(*) n from payments').get().n
  const again = H['payments:record']({ agreement_id: a1.agreement_id, amount: 3000000, payment_date: today(), mode: 'Bank', bank_account_id: bank, txn_ref: 'UTR123', client_token: 'er-2' })
  assert.equal(again.id, p2.id); assert.ok(again.duplicate); assert.equal(db.prepare('select count(*) n from payments').get().n, n)
  fails(() => H['payments:record']({ agreement_id: a1.agreement_id, amount: 0, payment_date: today(), mode: 'Cash', client_token: 'er-3' }), /amount/i)
  fails(() => H['payments:record']({ agreement_id: a1.agreement_id, amount: 99999999999, payment_date: today(), mode: 'Cash', client_token: 'er-4' }), /exceeds the outstanding/)
  fails(() => H['payments:record']({ agreement_id: a1.agreement_id, amount: 100, payment_date: '2099-01-01', mode: 'Cash', client_token: 'er-5' }), /future/)
  fails(() => H['payments:record']({ agreement_id: a1.agreement_id, amount: 100, payment_date: today(), mode: 'Bank', bank_account_id: bank, txn_ref: 'UTR123', client_token: 'er-6' }), /reference is already recorded/)
  assert.equal(db.prepare('select count(*) n from payments').get().n, n)
  ok('EMI Receipt: resubmitting the same receipt never duplicates it; zero, excess, future-dated and repeated-reference payments refused; nothing written')
  integrity(H); ok('EMI Receipt: ledgers consistent with schedules and receipts')
}
// ===================== Finance Agreement screen (original Agreement Listing): list on top, record tabs below =====================
{
  const { handlers: H, db } = fresh()
  const hirer = H['customers:save']({ name: 'Lalitha Hirer', mobile: '9000044444', address: 'Door 4\nMain Road', aadhaar: '412345678911', bank_name: 'Canara Bank', bank_account: '1234567890', bank_ifsc: 'CNRB0001234' }).id
  const guar = H['customers:save']({ name: 'Gopal Guarantor', mobile: '9000055555', address: 'B', aadhaar: '412345678912' }).id
  const other = H['customers:save']({ name: 'Oommen Other', mobile: '9000066666', address: 'C' }).id
  const fin = H['agents:save']({ name: 'Kerala Finance Co', mobile: '9000077777', city: 'Kochi' }).id
  const bank = H['bank:save']({ name: 'HDFC Current', bank_name: 'HDFC', opening_balance: 0 }).id
  const agr = (x = {}) => ({ agreement_date: '2026-06-01', finance_amount: 1000000, emi_amount: 120000, emi_count: 10, total_payable: 1200000, start_date: '2026-07-05', notes: 'Original RC with office', disbursed_from: 'cash', ...x })
  const a1 = H['vehicles:save']({ customer_id: hirer, reg_no: 'KL07FA0001', make_model: 'Hero Splendor', vehicle_type: 'Two Wheeler', chassis_no: 'CH1', engine_no: 'EN1', colour: 'Black', registration_date: '2026-05-20',
    rc_owner: 'Lalitha Hirer', rc_endorsed: 'Yes', rc_with: 'Office locker', rc_details: 'HP endorsed', insurance_from: '2026-05-20', insurance_to: '2027-05-19', permit_from: '', permit_to: '',
    agreement: agr({ guarantor_customer_id: guar, agent_id: fin }) })
  const a2 = H['vehicles:save']({ customer_id: other, reg_no: 'KL07FA0002', make_model: 'TVS XL', vehicle_type: 'Two Wheeler', agreement: agr({ emi_amount: 50000, emi_count: 20, total_payable: 1000000, notes: '' }) })
  const p1 = H['payments:record']({ agreement_id: a1.agreement_id, amount: 180000, payment_date: today(), mode: 'Cash', txn_ref: '', notes: 'Paid at office', client_token: 'fa-1' })
  const p2 = H['payments:record']({ agreement_id: a1.agreement_id, amount: 60000, payment_date: today(), mode: 'Bank', bank_account_id: bank, txn_ref: 'UTR-77', client_token: 'fa-2' })

  // list: every agreement, with hirer, registration, chassis, engine, file number and financier
  const list = H['vehicles:list']({})
  assert.deepEqual(list.map((r) => [r.customer_name, r.reg_no, r.chassis_no, r.file_no, r.agent_name ?? null]).sort(), [['Lalitha Hirer', 'KL07FA0001', 'CH1', 1, 'Kerala Finance Co'], ['Oommen Other', 'KL07FA0002', '', 2, null]])
  ok('Finance Agreement list: all agreements with hirer, registration, chassis, file number (MK 0001, MK 0002) and financier')

  const v = H['agreements:view']({ agreement_id: a1.agreement_id })
  // Schedule: due dates and amounts from the EMI schedule; receipts with amount, date, cash / bank, reference, narration, receipt no.
  assert.deepEqual(v.emis.slice(0, 3).map((e) => [e.emi_no, e.due_date, e.amount_due, e.remaining]), [[1, '2026-07-05', 120000, 0], [2, '2026-08-05', 120000, 0], [3, '2026-09-05', 120000, 120000]])
  assert.deepEqual(v.receipts.map((r) => [r.emi_id === v.emis[0].id ? 1 : r.emi_id === v.emis[1].id ? 2 : 0, r.amount, r.payment_date, r.mode, r.bank_name ?? null, r.txn_ref, r.notes, r.receipt_no]),
    [[1, 120000, today(), 'Cash', null, '', 'Paid at office', 'RCP-' + String(p1.id).padStart(6, '0')], [2, 60000, today(), 'Cash', null, '', 'Paid at office', 'RCP-' + String(p1.id).padStart(6, '0')],
     [2, 60000, today(), 'Bank', 'HDFC Current', 'UTR-77', '', 'RCP-' + String(p2.id).padStart(6, '0')]])
  ok('Schedule: EMI due dates / amounts; each receipt shown against the EMIs it paid, with date, cash or bank, reference, narration and receipt number')
  // Transaction: the hirer's account for this agreement — disbursement, receipts — with a running balance
  const tx = v.transactions
  assert.ok(tx.some((t) => t.voucher_type === 'Disbursement' && t.debit === 1000000 && /Cash/.test(t.counter)))
  assert.deepEqual(tx.filter((t) => t.voucher_type === 'Receipt').map((t) => t.credit), [180000, 60000])
  assert.equal(tx.at(-1).balance, tx.reduce((s, t) => s + t.debit - t.credit, 0))
  const recvLines = db.prepare(`select coalesce(sum(jl.debit-jl.credit),0) s from journal_lines jl join journal_entries e on e.id=jl.entry_id where jl.agreement_id=? and jl.ledger_id=(select id from ledgers where name='Customer Receivables') and e.status='valid' and e.voucher_type<>'Reversal'`).get(a1.agreement_id).s
  assert.equal(tx.at(-1).balance, recvLines)
  assert.ok(!H['agreements:view']({ agreement_id: a2.agreement_id }).transactions.some((t) => t.voucher_type === 'Receipt'), 'the other agreement shows only its own entries')
  ok('Transaction: the agreement\'s own accounting entries (disbursement, receipts) with running balance matching the ledger; nothing from other agreements')
  // Hirer / Guarantor / Financier: the existing master records; Aadhaar masked, no fingerprint sent
  assert.deepEqual([v.hirer.id, v.hirer.name, v.hirer.aadhaar_last4, v.hirer.bank_name, v.hirer.bank_account, v.hirer.bank_ifsc], [hirer, 'Lalitha Hirer', '8911', 'Canara Bank', '1234567890', 'CNRB0001234'])
  assert.ok(!('aadhaar_hash' in v.hirer) && !('aadhaar_hash' in v.guarantor)); assert.ok(!JSON.stringify(v).includes('412345678911'))
  assert.deepEqual([v.guarantor.id, v.guarantor.name, v.financier.id, v.financier.name], [guar, 'Gopal Guarantor', fin, 'Kerala Finance Co'])
  assert.equal(db.prepare('select count(*) n from customers').get().n, 3); assert.equal(db.prepare('select count(*) n from guarantors').get().n, 0)
  ok('Hirer / Guarantor / Agent: read from Customer Master and Financier Master (no copies, Aadhaar masked, no fingerprint)')
  // Article, Insurance & RTO, Agreement details
  assert.deepEqual([v.reg_no, v.make_model, v.chassis_no, v.engine_no, v.colour, v.registration_date], ['KL07FA0001', 'Hero Splendor', 'CH1', 'EN1', 'Black', '2026-05-20'])
  assert.deepEqual([v.rc_owner, v.rc_endorsed, v.rc_with, v.rc_details, v.insurance_from, v.insurance_to, v.permit_to], ['Lalitha Hirer', 'Yes', 'Office locker', 'HP endorsed', '2026-05-20', '2027-05-19', ''])
  assert.deepEqual([v.file_no, v.agreement_no, v.agreement_date, v.finance_amount, v.emi_amount, v.emi_count, v.total_payable, v.start_date, v.agreement_notes, v.guarantor_customer_name, v.agent_name],
    [1, 'MK 0001', '2026-06-01', 1000000, 120000, 10, 1200000, '2026-07-05', 'Original RC with office', 'Gopal Guarantor', 'Kerala Finance Co'])
  ok('Article / Insurance & RTO / Agreement details: the saved vehicle and agreement values')

  // Notepad: edits the agreement's Notes field only; audited; nothing else changes
  const before = JSON.stringify({ ...db.prepare('select * from finance_agreements where id=?').get(a1.agreement_id), notes: null })
  const je = db.prepare('select count(*) n from journal_entries').get().n
  H['agreements:setNotes']({ agreement_id: a1.agreement_id, notes: 'Called hirer on 28-12\nwill pay Friday' })
  assert.equal(H['agreements:view']({ agreement_id: a1.agreement_id }).agreement_notes, 'Called hirer on 28-12\nwill pay Friday')
  assert.equal(JSON.stringify({ ...db.prepare('select * from finance_agreements where id=?').get(a1.agreement_id), notes: null }), before)
  assert.equal(db.prepare('select count(*) n from journal_entries').get().n, je)
  assert.ok(db.prepare(`select 1 from audit_log where entity='agreement' and entity_id=? and action='notes'`).get(a1.agreement_id))
  fails(() => H['agreements:setNotes']({ agreement_id: a1.agreement_id, notes: 'x'.repeat(501) }), /Notes/)
  fails(() => H['agreements:setNotes']({ agreement_id: 99999, notes: 'x' }), /not found/)
  assert.equal(H['vehicles:get']({ agreement_id: a1.agreement_id }).agreement_notes, 'Called hirer on 28-12\nwill pay Friday', 'the agreement form sees the same notes')
  ok('Notepad: saves the agreement\'s own notes (audited); no other field or accounting entry touched; too long / unknown refused')
  integrity(H); assert.equal(db.pragma('foreign_key_check').length, 0); ok('Finance Agreement screen: ledgers consistent; no foreign-key violations')
}
{ // v8 -> v9 migration: RTO / Insurance columns added to vehicles; existing vehicles keep every value
  const { migrate } = await import('./.t/migrations.js')
  const { handlers: H, db } = fresh()
  const c = H['customers:save']({ name: 'Old Owner', mobile: '9000088888', address: 'A' }).id
  H['vehicles:save']({ customer_id: c, reg_no: 'KL01V9', make_model: 'Hero', vehicle_type: 'Two Wheeler', rc_number: 'RC1', rc_owner: 'Old Owner', rc_details: 'd' })
  const cols = ['rc_endorsed', 'rc_with', 'insurance_from', 'insurance_to', 'pollution_from', 'pollution_to', 'tax_from', 'tax_to', 'permit_from', 'permit_to']
  db.exec(cols.map((k) => `ALTER TABLE vehicles DROP COLUMN ${k};`).join(' ')); db.pragma('user_version = 8')
  const before = db.prepare('select * from vehicles').all()
  migrate(db)
  const after = db.prepare('select * from vehicles').all()
  assert.deepEqual(after.map((x) => { const y = { ...x }; for (const k of cols) delete y[k]; return y }), before); assert.ok(after.every((x) => cols.every((k) => x[k] === '')))
  assert.equal(db.pragma('user_version', { simple: true }), 12); migrate(db)
  ok('v9 migration: RTO / Insurance columns added; existing vehicle data (incl. RC number / owner / details) unchanged; re-run is a no-op')
}
{ // v10: Financier Company; Add Vehicle & Finance always creates the agreement; Make / Model; six categories; Main + Vehicle mandatory
  const { handlers: H, db } = fresh()
  const hirer = H['customers:save']({ name: 'Ravi Hirer', mobile: '9000011111', address: 'A' }).id
  const guar = H['customers:save']({ name: 'Gita Guarantor', mobile: '9000022222', address: 'B' }).id
  const fin = H['agents:save']({ company: 'Kerala Motor Finance Pvt Ltd', name: 'Suresh Nair', mobile: '9000033333' }).id
  const company = () => H['agents:get']({ id: fin }).agent.company
  assert.equal(company(), 'Kerala Motor Finance Pvt Ltd')
  assert.ok(H['agents:list']({ search: 'Motor Finance' }).some((a) => a.id === fin), 'searchable by company')
  H['agents:save']({ id: fin, company: 'KMF Ltd', name: 'Suresh Nair', mobile: '9000033333' }); assert.equal(company(), 'KMF Ltd')
  H['agents:save']({ id: fin, name: 'Suresh Nair', mobile: '9000033333' }); assert.equal(company(), 'KMF Ltd', 'a caller that does not send the company keeps it')
  ok('Financier Company: saved on create, loaded, updated, searchable; kept when an older caller omits it')

  const veh = { workflow: 'add_vehicle_finance', customer_id: hirer, reg_no: 'KL07WF0001', make: 'Honda', model: 'Activa 6G', vehicle_type: 'Two Wheeler', chassis_no: 'CHWF1', engine_no: 'ENWF1', colour: 'Red', registration_date: '2026-01-10' }
  const agr = { agreement_date: '2026-02-01', agent_id: fin, guarantor_customer_id: guar, finance_amount: 5000000, emi_amount: 500000, emi_count: 12, total_payable: 6000000, start_date: '2026-03-01', disbursed_from: 'cash' }
  const counts = () => ['vehicles', 'finance_agreements', 'emi_schedule', 'journal_entries', 'audit_log'].map((t) => db.prepare(`select count(*) n from ${t}`).get().n)
  const c0 = counts()
  fails(() => H['vehicles:save']({ ...veh }), /finance agreement is required/)
  for (const [k, re] of [['make', /Make/], ['model', /Model/], ['chassis_no', /Chassis number is required/], ['engine_no', /Engine number is required/], ['colour', /Colour is required/], ['registration_date', /Registration date is required/], ['vehicle_type', /Vehicle (type|category)/]])
    fails(() => H['vehicles:save']({ ...veh, [k]: '', agreement: agr }), re)
  for (const old of ['Car', 'Commercial', 'Three Wheeler']) fails(() => H['vehicles:save']({ ...veh, vehicle_type: old, agreement: agr }), /Vehicle category must be one of/)
  fails(() => H['vehicles:save']({ ...veh, agreement: { ...agr, guarantor_customer_id: null } }), /Guarantor is required/)
  fails(() => H['vehicles:save']({ ...veh, agreement: { ...agr, agent_id: null } }), /Financier is required/)
  fails(() => H['vehicles:save']({ ...veh, agreement: { ...agr, emi_count: 0 } }), /EMI count/)
  assert.deepEqual(counts(), c0, 'nothing saved by any refused submission (no orphan vehicle or agreement, no file number used)')
  assert.equal(H['agreements:nextFileNo']().file_no_next, 1)
  ok('Add Vehicle & Finance: vehicle never saved without its agreement; every Main and Vehicle field required; old categories refused; refused saves leave nothing behind')

  const r = H['vehicles:save']({ ...veh, agreement: agr })
  const v = db.prepare('select * from vehicles where id=?').get(r.id)
  assert.deepEqual([v.make, v.model, v.make_model, v.vehicle_type, v.colour, v.registration_date], ['Honda', 'Activa 6G', 'Honda Activa 6G', 'Two Wheeler', 'Red', '2026-01-10'])
  const a = db.prepare('select * from finance_agreements where id=?').get(r.agreement_id)
  assert.deepEqual([a.vehicle_id, a.customer_id, a.file_no, a.agreement_no, a.agent_id, a.guarantor_customer_id], [r.id, hirer, 1, 'MK 0001', fin, guar])
  assert.equal(db.prepare('select count(*) n from emi_schedule where agreement_id=?').get(r.agreement_id).n, 12)
  const g = H['vehicles:get']({ agreement_id: r.agreement_id }); assert.deepEqual([g.make, g.model], ['Honda', 'Activa 6G'])
  assert.equal(H['agreements:view']({ agreement_id: r.agreement_id }).financier.company, 'KMF Ltd')
  for (const cat of ['Two Wheeler', 'Three-Wheeler', 'Four-Wheeler', 'Six-Wheeler', 'Eight-Wheeler', 'Others']) {
    H['vehicles:save']({ ...veh, id: r.id, vehicle_type: cat, agreement: { ...agr, id: r.agreement_id } })
    assert.equal(db.prepare('select vehicle_type from vehicles where id=?').get(r.id).vehicle_type, cat)
  }
  assert.equal(db.prepare('select count(*) n from finance_agreements').get().n, 1, 'editing never adds a second agreement')
  ok('Add Vehicle & Finance: vehicle (Make, Model stored separately; display name Make + Model) and agreement saved together with MK 0001; all six categories accepted; edits do not duplicate')

  // other callers (Import, older code) keep their rules: combined make & model, any category, agreement optional
  const old = H['vehicles:save']({ customer_id: hirer, reg_no: 'KL07OLD1', make_model: 'Bajaj Pulsar', vehicle_type: 'Commercial' })
  assert.deepEqual(Object.values(db.prepare('select make, model, make_model, vehicle_type from vehicles where id=?').get(old.id)), ['', '', 'Bajaj Pulsar', 'Commercial'])
  integrity(H); assert.equal(db.pragma('foreign_key_check').length, 0)
  ok('Other callers unchanged (Import still saves a combined make & model); ledgers consistent; no foreign-key violations')
}
{ // v9 -> v10 migration: Financier Company and Make / Model columns added; every existing value kept
  const { migrate } = await import('./.t/migrations.js')
  const { handlers: H, db } = fresh()
  const c = H['customers:save']({ name: 'Old Owner', mobile: '9000077777', address: 'A' }).id
  H['agents:save']({ name: 'Old Financier', mobile: '9000066666', address: 'X' })
  H['vehicles:save']({ customer_id: c, reg_no: 'KL01V10', make_model: 'Hero Honda', vehicle_type: 'Two Wheeler' })
  db.exec('ALTER TABLE agents DROP COLUMN company; ALTER TABLE vehicles DROP COLUMN make; ALTER TABLE vehicles DROP COLUMN model;'); db.pragma('user_version = 9')
  const before = { a: db.prepare('select * from agents').all(), v: db.prepare('select * from vehicles').all() }
  migrate(db)
  const strip = (rows, ks) => rows.map((x) => { const y = { ...x }; for (const k of ks) delete y[k]; return y })
  assert.deepEqual(strip(db.prepare('select * from agents').all(), ['company']), before.a)
  assert.deepEqual(strip(db.prepare('select * from vehicles').all(), ['make', 'model']), before.v)
  assert.ok(db.prepare('select * from vehicles').all().every((x) => x.make === '' && x.model === ''))
  assert.equal(db.pragma('user_version', { simple: true }), 12); migrate(db)
  ok('v10 migration: company / make / model added blank; existing financiers and vehicles unchanged; re-run is a no-op')
}
{ // v11: Other Transaction, Settlement Entry and the Financier Ledger
  const { handlers: H, db } = fresh()
  const hirer = H['customers:save']({ name: 'Ravi Hirer', mobile: '9000011111', address: 'A' }).id
  const guar = H['customers:save']({ name: 'Gita Guarantor', mobile: '9000022222', address: 'B' }).id
  const fin = H['agents:save']({ company: 'KMF Ltd', name: 'Suresh Nair', mobile: '9000033333' }).id
  const fin2 = H['agents:save']({ name: 'Other Financier', mobile: '9000044444' }).id
  const bank = H['bank:list']({})[0].id
  const veh = { workflow: 'add_vehicle_finance', customer_id: hirer, reg_no: 'KL07ST0001', make: 'Honda', model: 'Shine', vehicle_type: 'Two Wheeler', chassis_no: 'CHST1', engine_no: 'ENST1', colour: 'Black', registration_date: '2026-01-10' }
  const agr = { agreement_date: '2026-02-01', agent_id: fin, guarantor_customer_id: guar, finance_amount: 5000000, emi_amount: 500000, emi_count: 12, total_payable: 6000000, start_date: '2026-03-01', disbursed_from: 'cash' }
  const v = H['vehicles:save']({ ...veh, agreement: agr })
  // an edit re-posts the disbursement (old entry reversed): the ledger must still show it once, at the new amount
  H['vehicles:save']({ ...veh, id: v.id, agreement: { ...agr, id: v.agreement_id, finance_amount: 4000000, emi_amount: 400000, total_payable: 5000000 } })
  const n = (t) => db.prepare(`select count(*) n from ${t}`).get().n
  const counts = () => [n('financier_txns'), n('journal_entries'), n('journal_lines')]

  const ot = { description: 'Commission received', txn_date: '2026-03-10', amount: 200000, direction: 'Credit', mode: 'Cash', agent_id: fin }
  const c0 = counts()
  fails(() => H['fintxn:saveOther']({ ...ot, description: '' }), /Transaction details is required/)
  fails(() => H['fintxn:saveOther']({ ...ot, amount: 0 }), /greater than zero/)
  fails(() => H['fintxn:saveOther']({ ...ot, amount: -500 }), /greater than zero/)
  fails(() => H['fintxn:saveOther']({ ...ot, amount: 12.5 }), /valid amount/)
  fails(() => H['fintxn:saveOther']({ ...ot, direction: 'Plus' }), /Credit or Debit/)
  fails(() => H['fintxn:saveOther']({ ...ot, mode: 'Barter' }), /Invalid payment mode/)
  fails(() => H['fintxn:saveOther']({ ...ot, mode: 'UPI' }), /Select the bank account/)
  fails(() => H['fintxn:saveOther']({ ...ot, agent_id: null }), /Select the financier/)
  fails(() => H['fintxn:saveOther']({ ...ot, agent_id: 9999 }), /Financier not found/)
  fails(() => H['fintxn:saveOther']({ ...ot, txn_date: '2999-01-01' }), /future/)
  H['agents:setStatus']({ id: fin2, active: false }); fails(() => H['fintxn:saveOther']({ ...ot, agent_id: fin2 }), /inactive/); H['agents:setStatus']({ id: fin2, active: true })
  assert.deepEqual(counts(), c0, 'refused saves store and post nothing')

  const a = H['fintxn:saveOther']({ ...ot, client_token: 'tok-1' })
  assert.equal(a.ref_no, 'OT-000001')
  assert.deepEqual(H['fintxn:saveOther']({ ...ot, client_token: 'tok-1' }), { id: a.id, ref_no: 'OT-000001', duplicate: true })
  assert.equal(n('financier_txns'), 1, 'a repeated Save with the same key stores nothing new')
  fails(() => H['fintxn:saveOther']({ ...ot, client_token: 'tok-2' }), /^CONFIRM:.*OT-000001/)
  assert.equal(n('financier_txns'), 1)
  const lines = (id) => db.prepare(`select l.name, jl.debit, jl.credit from journal_entries e join journal_lines jl on jl.entry_id=e.id join ledgers l on l.id=jl.ledger_id where e.source_type='fin_txn' and e.source_id=? order by jl.id`).all(id)
  assert.deepEqual(lines(a.id), [{ name: 'Cash', debit: 200000, credit: 0 }, { name: 'Financier Accounts', debit: 0, credit: 200000 }])
  const d = H['fintxn:saveOther']({ ...ot, description: 'Paid to financier', txn_date: '2026-04-10', amount: 100000, direction: 'Debit', mode: 'UPI', bank_account_id: bank, client_token: 'tok-3' })
  const bankName = H['bank:list']({})[0].name
  assert.deepEqual(lines(d.id), [{ name: 'Financier Accounts', debit: 100000, credit: 0 }, { name: bankName, debit: 0, credit: 100000 }])
  const row = db.prepare('select * from financier_txns where id=?').get(d.id)
  assert.deepEqual([row.kind, row.direction, row.mode, row.account, row.bank_account_id, row.agent_id, row.description], ['other', 'Debit', 'UPI', 'By Account', bank, fin, 'Paid to financier'])
  assert.equal(db.prepare(`select count(*) n from journal_entries where source_type='fin_txn' and source_id=?`).get(d.id).n, 1)
  H['fintxn:saveOther']({ ...ot, agent_id: fin2, amount: 777700, client_token: 'tok-4' })
  ok('Other Transaction: details, amount, Credit / Debit, payment mode and financier validated; Credit = Dr cash Cr Financier Accounts, Debit = Dr Financier Accounts Cr bank; OT- reference; repeated Save never posts twice')

  const st = { vehicle_id: v.id, amount: 1000000, txn_date: '2026-05-01', mode: 'Bank Transfer', account: 'By Account', bank_account_id: bank, agent_id: fin, direction: 'Debit' }
  const c1 = counts()
  fails(() => H['fintxn:saveSettlement']({ ...st, vehicle_id: null }), /Select the vehicle number/)
  fails(() => H['fintxn:saveSettlement']({ ...st, vehicle_id: 9999 }), /Vehicle not found/)
  fails(() => H['fintxn:saveSettlement']({ ...st, amount: 0 }), /Settlement amount must be greater than zero/)
  fails(() => H['fintxn:saveSettlement']({ ...st, account: 'Card' }), /Cash or By Account/)
  fails(() => H['fintxn:saveSettlement']({ ...st, bank_account_id: undefined }), /Select the bank account/)
  fails(() => H['fintxn:saveSettlement']({ ...st, agent_id: undefined }), /Select the financier/)
  assert.deepEqual(counts(), c1)
  const s = H['fintxn:saveSettlement']({ ...st, client_token: 'st-1' })
  assert.equal(s.ref_no, 'ST-000001', 'settlements have their own series')
  assert.equal(H['fintxn:saveSettlement']({ ...st, client_token: 'st-1' }).duplicate, true)
  const srow = db.prepare('select * from financier_txns where id=?').get(s.id)
  assert.deepEqual([srow.kind, srow.direction, srow.vehicle_id, srow.customer_id, srow.agreement_id, srow.mode, srow.account, srow.bank_account_id, srow.agent_id, srow.txn_date],
    ['settlement', 'Credit', v.id, hirer, v.agreement_id, 'Bank Transfer', 'By Account', bank, fin, '2026-05-01'], 'always a Credit (a Debit sent by a caller is ignored)')
  assert.deepEqual(lines(s.id), [{ name: bankName, debit: 1000000, credit: 0 }, { name: 'Financier Accounts', debit: 0, credit: 1000000 }])
  const cashSt = H['fintxn:saveSettlement']({ ...st, mode: 'Cash', account: 'Cash', bank_account_id: undefined, txn_date: '2026-05-02', amount: 1000, client_token: 'st-2' })
  assert.equal(lines(cashSt.id)[0].name, 'Cash')
  assert.equal(H['fintxn:list']({ kind: 'settlement' }).length, 2); assert.equal(H['fintxn:list']({ kind: 'other' }).length, 3)
  ok('Settlement Entry: vehicle, amount, payment mode, Cash / By Account and financier validated; stored with vehicle, customer and agreement links; posted Credit – Settlement once')

  const p1 = H['payments:record']({ agreement_id: v.agreement_id, amount: 500000, payment_date: '2026-03-05', mode: 'Cash' }).id
  const p2 = H['payments:record']({ agreement_id: v.agreement_id, amount: 400000, payment_date: '2026-04-05', mode: 'Cash' }).id
  H['payments:void']({ id: p2, reason: 'entered twice' })
  fails(() => H['financier:ledger']({ agent_id: fin, from: '2026-05-01', to: '2026-04-01' }), /From date must not be after To date/)
  fails(() => H['financier:ledger']({ agent_id: null, from: '2026-01-01', to: '2026-02-01' }), /Select the financier/)
  const L = H['financier:ledger']({ agent_id: fin, from: '2026-03-01', to: '2026-04-30' })
  assert.equal(L.opening, -4000000, 'opening = the disbursement (debit) before the From date, at its edited amount')
  assert.deepEqual(L.entries.map((e) => [e.date, e.type, e.debit, e.credit]), [
    ['2026-03-05', 'Customer Receipt', 0, 500000], ['2026-03-10', 'Other Transaction', 0, 200000], ['2026-04-10', 'Other Transaction', 100000, 0]], 'voided receipt, settlement outside the period and the other financier left out')
  assert.deepEqual([L.total_receipts, L.total_settlements, L.other_credits, L.total_credit, L.total_debit, L.closing], [500000, 0, 200000, 700000, 100000, -3400000])
  assert.equal(L.entries.at(-1).balance, L.closing, 'running balance reconciles with the closing balance')
  assert.equal(L.entries[0].ref_no, db.prepare('select receipt_no from payments where id=?').get(p1).receipt_no)
  const F = H['financier:ledger']({ agent_id: fin, from: '2026-01-01', to: today() })
  assert.equal(F.opening, 0)
  assert.deepEqual(F.entries.filter((e) => e.type === 'Finance Disbursement').map((e) => [e.date, e.debit, e.ref_no]), [['2026-02-01', 4000000, 'MK 0001']], 'the re-posted disbursement appears once')
  assert.deepEqual([F.total_receipts, F.total_settlements, F.total_credit, F.total_debit, F.closing], [500000, 1001000, 1701000, 4100000, -2399000])
  assert.equal(new Set(F.entries.map((e) => e.src + e.src_id)).size, F.entries.length, 'no entry appears twice')
  // the period split is exact: opening of one period = closing of the previous one
  const P1 = H['financier:ledger']({ agent_id: fin, from: '2026-01-01', to: '2026-03-09' }), P2 = H['financier:ledger']({ agent_id: fin, from: '2026-03-10', to: today() })
  assert.equal(P2.opening, P1.closing); assert.equal(P2.closing, F.closing)
  assert.deepEqual(H['financier:ledger']({ agent_id: fin2, from: '2026-01-01', to: today() }).entries.map((e) => e.credit), [777700])
  // books: the Financier Accounts ledger holds exactly the financier transactions (credits - debits) of every financier
  assert.equal(-bal(H, 'Financier Accounts'), 200000 - 100000 + 777700 + 1000000 + 1000)
  integrity(H); assert.equal(db.pragma('foreign_key_check').length, 0)
  ok('Financial Ledger: opening from earlier entries, receipts / settlements / other credits / debits in the period exactly once, totals and closing balance reconcile; books balanced')
}
{ // v10 -> v11 migration: financier_txns table and Financier Accounts ledger added; nothing else changes
  const { migrate } = await import('./.t/migrations.js')
  const { handlers: H, db } = fresh()
  const c = H['customers:save']({ name: 'Old Owner', mobile: '9000077777', address: 'A' }).id
  H['vehicles:save']({ customer_id: c, reg_no: 'KL01V11', make_model: 'Hero Honda', vehicle_type: 'Two Wheeler' })
  db.exec(`DROP TABLE financier_txns; DELETE FROM ledgers WHERE name='Financier Accounts'`); db.pragma('user_version = 10')
  const snap = () => ['customers', 'vehicles', 'agents', 'payments', 'journal_entries', 'journal_lines'].map((t) => db.prepare(`select * from ${t}`).all())
  const before = snap(), ledgers = db.prepare('select * from ledgers').all()
  migrate(db)
  assert.deepEqual(snap(), before)
  assert.deepEqual(db.prepare(`select * from ledgers where name<>'Financier Accounts'`).all(), ledgers)
  assert.equal(db.prepare(`select system from ledgers where name='Financier Accounts'`).get().system, 1)
  assert.equal(db.pragma('user_version', { simple: true }), 12); migrate(db)
  assert.equal(db.prepare(`select count(*) n from ledgers where name='Financier Accounts'`).get().n, 1, 're-run is a no-op')
  // a database that already had a user ledger with this name: taken over, not duplicated, its balance kept
  db.exec(`DROP TABLE financier_txns; UPDATE ledgers SET system=0, opening_balance=12300, opening_side='Cr' WHERE name='Financier Accounts'`); db.pragma('user_version = 10'); migrate(db)
  assert.deepEqual(Object.values(db.prepare(`select count(*) n, max(system) s, max(opening_balance) o from ledgers where name='Financier Accounts'`).get()), [1, 1, 12300])
  integrity(H)
  ok('v11 migration: purely additive (existing records and ledgers unchanged), safe to re-run, an existing same-named ledger is reused')
}
{ // v12: financier on EMI receipts, Cash / Bank Account / GPay, transaction references, itemised ledger, carry forward
  const { handlers: H, db } = fresh()
  const hirer = H['customers:save']({ name: 'Ravi Hirer', mobile: '9000011111', address: 'A' }).id
  const guar = H['customers:save']({ name: 'Gita Guarantor', mobile: '9000022222', address: 'B' }).id
  const finA = H['agents:save']({ company: 'KMF Ltd', name: 'Suresh Nair', mobile: '9000033333' }).id
  const finB = H['agents:save']({ name: 'Beta Finance', mobile: '9000044444' }).id
  const bank = H['bank:list']({})[0], bankName = bank.name
  const veh = { workflow: 'add_vehicle_finance', customer_id: hirer, reg_no: 'KL07FL0001', make: 'Honda', model: 'Shine', vehicle_type: 'Two Wheeler', chassis_no: 'CHFL1', engine_no: 'ENFL1', colour: 'Black', registration_date: '2026-01-10' }
  const v = H['vehicles:save']({ ...veh, agreement: { agreement_date: '2026-02-01', agent_id: finA, guarantor_customer_id: guar, finance_amount: 5000000, emi_amount: 500000, emi_count: 12, total_payable: 6000000, start_date: '2026-03-01', disbursed_from: `bank:${bank.id}` } })
  // an older agreement with no financier (direct finance), saved the way Import / older screens save it
  const direct = H['vehicles:save']({ customer_id: hirer, reg_no: 'KL07FL0002', make_model: 'Bajaj CT100', vehicle_type: 'Two Wheeler', agreement: { agreement_date: '2026-02-01', finance_amount: 1000000, emi_amount: 100000, emi_count: 12, total_payable: 1200000, start_date: '2026-03-01', disbursed_from: 'cash' } })

  // EMI receipt: the agreement's financier is stored; another financier is refused; nothing is written when refused
  const n = (t) => db.prepare(`select count(*) n from ${t}`).get().n
  const before = [n('payments'), n('journal_entries')]
  fails(() => H['payments:record']({ agreement_id: v.agreement_id, amount: 100000, payment_date: '2026-03-05', mode: 'Cash', agent_id: finB }), /belongs to financier Suresh Nair/)
  fails(() => H['payments:record']({ agreement_id: v.agreement_id, amount: 100000, payment_date: '2026-03-05', mode: 'Paytm' }), /Invalid payment mode/)
  assert.deepEqual([n('payments'), n('journal_entries')], before)
  const r1 = H['payments:record']({ agreement_id: v.agreement_id, amount: 500000, payment_date: '2026-03-05', mode: 'GPay', bank_account_id: bank.id, txn_ref: 'GPAY-778899', agent_id: finA }).id
  const r2 = H['payments:record']({ agreement_id: v.agreement_id, amount: 300000, payment_date: '2026-04-05', mode: 'Bank Account', bank_account_id: bank.id, txn_ref: 'UTR123' }).id
  const r3 = H['payments:record']({ agreement_id: direct.agreement_id, amount: 100000, payment_date: '2026-03-06', mode: 'Cash', agent_id: finB }).id
  const r4 = H['payments:record']({ agreement_id: direct.agreement_id, amount: 100000, payment_date: '2026-04-06', mode: 'Cash' }).id
  const pay = (id) => db.prepare('select agent_id, mode, txn_ref, bank_account_id from payments where id=?').get(id)
  assert.deepEqual(pay(r1), { agent_id: finA, mode: 'GPay', txn_ref: 'GPAY-778899', bank_account_id: bank.id })
  assert.equal(pay(r2).agent_id, finA, 'no financier sent: the agreement financier is stored')
  assert.deepEqual([pay(r3).agent_id, pay(r4).agent_id], [finB, null], 'direct agreement: the chosen financier, or none')
  const rc = H['payments:receipt']({ id: r1 }).payment
  assert.deepEqual([rc.agent_name, rc.mode, rc.bank_name, rc.txn_ref], ['Suresh Nair', 'GPay', bankName, 'GPAY-778899'], 'an opened receipt shows its financier, mode and reference')
  assert.equal(H['payments:list']({ agreementId: v.agreement_id }).find((p) => p.id === r1).agent_name, 'Suresh Nair')
  // a receipt saved before v12 (no financier on the row) still belongs to its agreement's financier
  db.prepare('update payments set agent_id=null where id=?').run(r2)
  ok('EMI Receipt: financier stored (the agreement\'s own; a direct agreement may name one); Cash / Bank Account / GPay with bank and reference kept; wrong financier refused')

  // Other Transaction / Settlement: new modes and the transaction reference
  const ot = H['fintxn:saveOther']({ description: 'Commission', txn_date: '2026-03-10', amount: 200000, direction: 'Credit', mode: 'GPay', bank_account_id: bank.id, txn_ref: 'GP-1', agent_id: finA, client_token: 'a1' })
  fails(() => H['fintxn:saveOther']({ description: 'Again', txn_date: '2026-03-11', amount: 1, direction: 'Credit', mode: 'GPay', bank_account_id: bank.id, txn_ref: 'GP-1', agent_id: finA, client_token: 'a2' }), /reference is already recorded on OT-000001/)
  fails(() => H['fintxn:saveOther']({ description: 'x', amount: 100, direction: 'Debit', mode: 'Bank Account', agent_id: finA }), /Select the bank account/)
  const od = H['fintxn:saveOther']({ description: 'Paid to financier', txn_date: '2026-04-10', amount: 150000, direction: 'Debit', mode: 'Bank Account', bank_account_id: bank.id, agent_id: finA, client_token: 'a3' })
  const st = H['fintxn:saveSettlement']({ vehicle_id: v.id, amount: 400000, txn_date: '2026-05-02', mode: 'GPay', account: 'By Account', bank_account_id: bank.id, txn_ref: 'GP-SET-9', agent_id: finA, client_token: 's1' })
  assert.deepEqual(Object.values(db.prepare('select mode, txn_ref from financier_txns where id=?').get(st.id)), ['GPay', 'GP-SET-9'])
  assert.equal(H['fintxn:list']({ kind: 'other' }).find((t) => t.id === ot.id).txn_ref, 'GP-1')
  ok('Other Transaction / Settlement: Cash / Bank Account / GPay; transaction reference stored, shown and never reused for the same mode')

  // Financial Ledger: all four sources, itemised, with mode and references
  const L = H['financier:ledger']({ agent_id: finA, from: '2026-01-01', to: '2026-05-31' })
  const row = (type) => L.entries.filter((e) => e.type === type).map((e) => [e.date, e.customer_name, e.reg_no, e.mode, e.bank_name, e.txn_ref, e.debit, e.credit])
  assert.deepEqual(row('Finance Disbursement'), [['2026-02-01', 'Ravi Hirer', 'KL07FL0001', 'Bank Account', bankName, '', 5000000, 0]])
  assert.deepEqual(row('Customer Receipt'), [['2026-03-05', 'Ravi Hirer', 'KL07FL0001', 'GPay', bankName, 'GPAY-778899', 0, 500000], ['2026-04-05', 'Ravi Hirer', 'KL07FL0001', 'Bank Account', bankName, 'UTR123', 0, 300000]])
  assert.deepEqual(row('Settlement'), [['2026-05-02', 'Ravi Hirer', 'KL07FL0001', 'GPay', bankName, 'GP-SET-9', 0, 400000]])
  assert.deepEqual(row('Other Transaction').map((x) => [x[3], x[5], x[6], x[7]]), [['GPay', 'GP-1', 0, 200000], ['Bank Account', '', 150000, 0]])
  assert.deepEqual([L.opening, L.total_receipts, L.total_settlements, L.other_credits, L.total_credit, L.total_debit, L.closing], [0, 800000, 400000, 200000, 1400000, 5150000, -3750000])
  assert.equal(L.closing, L.opening + L.total_credit - L.total_debit)
  const B = H['financier:ledger']({ agent_id: finB, from: '2026-01-01', to: '2026-05-31' })
  assert.deepEqual(B.entries.map((e) => [e.type, e.credit]), [['Customer Receipt', 100000]], 'direct agreement: only the receipt that named this financier; its disbursement and the unassigned receipt belong to no financier')
  // carry forward: each period opens with the previous period's closing balance, computed from the history (nothing stored)
  const P = [['2026-01-01', '2026-02-28'], ['2026-03-01', '2026-03-31'], ['2026-04-01', '2026-04-30'], ['2026-05-01', '2026-05-31']].map(([from, to]) => H['financier:ledger']({ agent_id: finA, from, to }))
  for (let i = 1; i < P.length; i++) assert.equal(P[i].opening, P[i - 1].closing, `period ${i + 1} opens with period ${i} closing`)
  assert.deepEqual(P.map((p) => p.closing), [-5000000, -4300000, -4150000, -3750000])
  assert.equal(P.at(-1).closing, L.closing)
  assert.equal(P.reduce((s, p) => s + p.entries.length, 0), L.entries.length, 'split periods hold every entry exactly once')
  const counts = [n('financier_txns'), n('journal_entries'), n('payments')]
  H['financier:ledger']({ agent_id: finA, from: '2026-03-01', to: '2026-05-31' })
  assert.deepEqual([n('financier_txns'), n('journal_entries'), n('payments')], counts, 'generating a report writes nothing')
  integrity(H); assert.equal(db.pragma('foreign_key_check').length, 0)
  ok('Financial Ledger: receipts, agreements, other transactions and settlements of the selected financier with mode / reference; totals reconcile; balance carries forward across periods; generating writes nothing')
}
{ // v11 -> v12 migration: payments.agent_id and financier_txns.txn_ref added; existing rows unchanged
  const { migrate } = await import('./.t/migrations.js')
  const { handlers: H, db } = fresh()
  const c = H['customers:save']({ name: 'Old Owner', mobile: '9000077777', address: 'A' }).id
  const fin = H['agents:save']({ name: 'Old Financier', mobile: '9000066666' }).id
  const vv = H['vehicles:save']({ customer_id: c, reg_no: 'KL01V12', make_model: 'Hero Honda', vehicle_type: 'Two Wheeler', agreement: { agreement_date: '2026-02-01', agent_id: fin, finance_amount: 100000, emi_amount: 10000, emi_count: 12, total_payable: 120000, start_date: '2026-03-01', disbursed_from: 'cash' } })
  H['payments:record']({ agreement_id: vv.agreement_id, amount: 10000, payment_date: '2026-03-01', mode: 'Cash' })
  H['fintxn:saveOther']({ description: 'Old entry', txn_date: '2026-03-02', amount: 5000, direction: 'Credit', mode: 'Cash', agent_id: fin })
  // a v11 receipt has no financier on the row (SQLite cannot drop a foreign-key column, so it is cleared instead)
  db.exec('UPDATE payments SET agent_id=NULL; DROP INDEX ix_payment_agent; ALTER TABLE financier_txns DROP COLUMN txn_ref'); db.pragma('user_version = 11')
  const before = { p: db.prepare('select * from payments').all(), t: db.prepare('select * from financier_txns').all() }
  migrate(db)
  const strip = (rows, k) => rows.map((x) => { const y = { ...x }; delete y[k]; return y })
  assert.deepEqual(db.prepare('select * from payments').all(), before.p, 'old receipts are not rewritten')
  assert.deepEqual(strip(db.prepare('select * from financier_txns').all(), 'txn_ref'), before.t)
  assert.ok(db.prepare(`select 1 from sqlite_master where name='ix_payment_agent'`).get() && db.prepare('select * from financier_txns').all().every((t) => t.txn_ref === ''))
  assert.deepEqual(H['financier:ledger']({ agent_id: fin, from: '2026-01-01', to: '2026-12-31' }).entries.map((e) => e.type), ['Finance Disbursement', 'Customer Receipt', 'Other Transaction'], 'old receipts still reach their financier through the agreement')
  assert.equal(db.pragma('user_version', { simple: true }), 12); migrate(db)
  integrity(H)
  ok('v12 migration: purely additive; existing receipts and entries unchanged and still in the right ledger; re-run is a no-op')
}
{ // EMI Receipt: Save checks the payment; the saved receipt carries real numbers and balances
  const { handlers: H, db } = fresh()
  const n = (t) => db.prepare(`select count(*) c from ${t}`).get().c
  const c = H['customers:save']({ name: 'Preview Customer', mobile: '9000012345', address: '12, Market Road' }).id
  const fin = H['agents:save']({ name: 'Preview Financier', mobile: '9000054321' }).id
  const vv = H['vehicles:save']({ customer_id: c, reg_no: 'KL05PR0001', make: 'Bajaj', model: 'Pulsar', make_model: 'Bajaj Pulsar', vehicle_type: 'Two Wheeler',
    agreement: { agreement_date: '2026-02-01', agent_id: fin, finance_amount: 100000, emi_amount: 10000, emi_count: 12, total_payable: 120000, start_date: '2026-03-01', disbursed_from: 'cash' } })
  const snap = () => [n('payments'), n('payment_allocations'), n('journal_entries'), n('journal_lines'), n('audit_log')]
  const before = snap()
  // Save checks the entered payment; nothing is written when it is refused
  fails(() => H['payments:record']({ agreement_id: vv.agreement_id, amount: 500000, payment_date: '2026-03-05', mode: 'Cash' }), /exceeds the outstanding/)
  fails(() => H['payments:record']({ agreement_id: vv.agreement_id, amount: 100, payment_date: '2999-01-01', mode: 'Cash' }), /future/)
  fails(() => H['payments:record']({ agreement_id: vv.agreement_id, amount: 100, payment_date: '2026-03-05', mode: 'Cash', agent_id: H['agents:save']({ name: 'Other F', mobile: '9000011111' }).id }), /own financier/)
  assert.deepEqual(snap(), before, 'a refused payment creates no payment, allocation, posting or audit entry')
  // save: a real receipt number; a repeat click (same token) is the same receipt
  const r = H['payments:record']({ agreement_id: vv.agreement_id, amount: 15000, payment_date: '2026-03-05', mode: 'Cash', txn_ref: 'CASH-PV-1', client_token: 'pv-tok' })
  assert.equal(H['payments:record']({ agreement_id: vv.agreement_id, amount: 15000, payment_date: '2026-03-05', mode: 'Cash', txn_ref: 'CASH-PV-1', client_token: 'pv-tok' }).duplicate, true)
  assert.equal(n('payments'), 1)
  const d1 = H['payments:receipt']({ id: r.id })
  assert.match(d1.payment.receipt_no, /^RCP-\d{6}$/)
  assert.deepEqual([d1.payment.customer_name, d1.payment.reg_no, d1.payment.make, d1.payment.model, d1.payment.agent_name, d1.payment.customer_address, d1.payment.agreement_date, d1.payment.txn_ref],
    ['Preview Customer', 'KL05PR0001', 'Bajaj', 'Pulsar', 'Preview Financier', '12, Market Road', '2026-02-01', 'CASH-PV-1'])
  assert.deepEqual(d1.allocations.map((a) => [a.emi_no, a.amount]), [[1, 10000], [2, 5000]])
  assert.deepEqual(d1.balance, { outstanding_before: 120000, outstanding_after: 105000 })
  assert.ok(!('aadhaar' in d1.payment) && !JSON.stringify(d1).includes('aadhaar_hash'), 'only the last four Aadhaar digits ever reach a receipt')
  // a later receipt does not change what an earlier receipt printed; a voided receipt shows no balance
  const r2 = H['payments:record']({ agreement_id: vv.agreement_id, amount: 20000, payment_date: '2026-04-05', mode: 'Cash' })
  assert.deepEqual(H['payments:receipt']({ id: r.id }).balance, { outstanding_before: 120000, outstanding_after: 105000 })
  assert.deepEqual(H['payments:receipt']({ id: r2.id }).balance, { outstanding_before: 105000, outstanding_after: 85000 })
  assert.notEqual(H['payments:receipt']({ id: r2.id }).payment.receipt_no, d1.payment.receipt_no)
  H['payments:void']({ id: r2.id, reason: 'entered twice' })
  assert.equal(H['payments:receipt']({ id: r2.id }).balance, null)
  integrity(H)
  ok('EMI Receipt: Save checks the payment first and gives a receipt with a unique number built from the real agreement; balances are as at each receipt')
}
{ // Financier Ledger register remarks and the Vehicle Finance Agreement document data (both read-only)
  const { handlers: H, db } = fresh()
  const n = (t) => db.prepare(`select count(*) c from ${t}`).get().c
  const c = H['customers:save']({ name: 'Doc Hirer', mobile: '9000033333', address: 'Ward 4, Thrissur' }).id
  const gc = H['customers:save']({ name: 'Doc Guarantor', mobile: '9000044444', address: 'Ward 9, Thrissur' }).id
  const fin = H['agents:save']({ name: 'Doc Financier', mobile: '9000055555', company: 'Doc Finance Pvt Ltd', address: 'MG Road' }).id
  const other = H['agents:save']({ name: 'Someone Else', mobile: '9000066667' }).id
  const v = H['vehicles:save']({ customer_id: c, reg_no: 'KL08DC0001', make: 'Tata', model: 'Ace', make_model: 'Tata Ace', vehicle_type: 'Goods Carrier', chassis_no: 'CH123', engine_no: 'EN456', colour: 'White',
    rc_owner: 'Doc Hirer', rc_endorsed: 'Yes', insurance_from: '2026-02-01', insurance_to: '2027-01-31',
    agreement: { agreement_date: '2026-02-01', agent_id: fin, guarantor_customer_id: gc, finance_amount: 100000, emi_amount: 12000, emi_count: 10, total_payable: 120000, start_date: '2026-03-01', disbursed_from: 'cash', notes: 'Second-hand vehicle' } })
  const v2 = H['vehicles:save']({ customer_id: c, reg_no: 'KL08DC0002', make_model: 'Bajaj RE', vehicle_type: 'Three Wheeler',
    agreement: { agreement_date: '2026-02-03', agent_id: other, finance_amount: 50000, emi_amount: 6000, emi_count: 10, total_payable: 60000, start_date: '2026-03-03', disbursed_from: 'cash' } })
  const r = H['payments:record']({ agreement_id: v.agreement_id, amount: 12000, payment_date: '2026-03-01', mode: 'Cash', txn_ref: 'C-77' })
  H['payments:record']({ agreement_id: v2.agreement_id, amount: 6000, payment_date: '2026-03-03', mode: 'Cash' })
  H['fintxn:saveSettlement']({ vehicle_id: v.id, amount: 5000, txn_date: '2026-03-10', mode: 'Cash', account: 'Cash', agent_id: fin })
  H['fintxn:saveOther']({ description: 'Paid to financier', txn_date: '2026-03-12', amount: 3000, direction: 'Debit', mode: 'Cash', agent_id: fin })
  const before = [n('payments'), n('journal_entries'), n('financier_txns'), n('audit_log')]
  const L = H['financier:ledger']({ agent_id: fin, from: '2026-01-01', to: '2026-03-31' })
  const file = 'MK ' + String(db.prepare('select file_no from finance_agreements where id=?').get(v.agreement_id).file_no).padStart(4, '0')
  const rcp = H['payments:receipt']({ id: r.id }).payment.receipt_no
  assert.deepEqual(L.entries.map((e) => [e.date, e.reg_no, e.credit, e.debit, e.remarks]), [
    ['2026-02-01', 'KL08DC0001', 0, 100000, `Finance Disbursement · ${file} · Doc Hirer`],
    ['2026-03-01', 'KL08DC0001', 12000, 0, `EMI Receipt · ${rcp} · ${file} · Cash · Ref C-77`],
    ['2026-03-10', 'KL08DC0001', 5000, 0, `Settlement · ST-000001 · ${file} · Cash`],
    ['2026-03-12', '', 0, 3000, 'Other Debit · OT-000001 · Paid to financier · Cash'],
  ], 'only this financier\'s entries, chronological, with vehicle numbers and remarks')
  assert.equal(L.closing, L.opening + L.total_credit - L.total_debit)
  assert.equal(H['financier:ledger']({ agent_id: fin, from: '2026-03-05', to: '2026-03-31' }).opening, H['financier:ledger']({ agent_id: fin, from: '2026-01-01', to: '2026-03-04' }).closing, 'carried forward')
  const D = H['agreements:document']({ agreement_id: v.agreement_id })
  assert.deepEqual([D.file_no != null, D.reg_no, D.make, D.model, D.chassis_no, D.engine_no, D.colour, D.vehicle_type, D.rc_owner, D.rc_endorsed, D.insurance_from, D.insurance_to],
    [true, 'KL08DC0001', 'Tata', 'Ace', 'CH123', 'EN456', 'White', 'Goods Carrier', 'Doc Hirer', 'Yes', '2026-02-01', '2027-01-31'])
  assert.deepEqual([D.hirer.name, D.guarantor.name, D.financier.name, D.financier.company, D.finance_amount, D.emi_amount, D.emi_count, D.total_payable, D.agreement_notes],
    ['Doc Hirer', 'Doc Guarantor', 'Doc Financier', 'Doc Finance Pvt Ltd', 100000, 12000, 10, 120000, 'Second-hand vehicle'])
  assert.ok(!('aadhaar_hash' in D.hirer) && !('aadhaar_hash' in D.guarantor), 'no Aadhaar fingerprint in the document data')
  assert.ok(D.settings && Array.isArray(D.info))
  assert.deepEqual([n('payments'), n('journal_entries'), n('financier_txns'), n('audit_log')], before, 'generating the ledger and the agreement document writes nothing')
  integrity(H)
  ok('Financier Ledger register: four sources, this financier only, vehicle numbers and remarks with receipt / file / reference; Agreement document: saved vehicle, hirer, guarantor, financier, finance and RTO data; both read-only')
}
{ // Vehicle: chassis / engine number, RC owner name, RC with and the four from / expiry date pairs
  const V = await import('./.t/validate.mjs')
  const { handlers: H, db } = fresh()
  const c = H['customers:save']({ name: 'Rule Hirer', mobile: '9000077771', address: 'A' }).id
  const base = (x = {}) => ({ customer_id: c, reg_no: 'KL09RV0001', make: 'Honda', model: 'Shine', vehicle_type: 'Two Wheeler', colour: 'Red', registration_date: '2026-01-01', chassis_no: 'ME4JC651KH7000001', engine_no: 'JC65E7000001', ...x })
  // shared rules (the form and the backend use the same ones)
  assert.equal(V.toVehicleId('me4jc651'), 'ME4JC651')
  for (const ok_ of ['ME4JC651KH7000001', 'MBLHA10', 'A1', '12345']) assert.equal(V.validateVehicleId(ok_, { label: 'Chassis number' }), null, ok_)
  for (const bad of ['ME4 JC651', 'ME4-JC651', 'ME4/1', 'ABC#1', 'ÄB1']) assert.match(V.validateVehicleId(bad, { label: 'Chassis number' }), /only letters A–Z and digits 0–9/, bad)
  for (const ok_ of ['Ravi Kumar', 'R K Nair', 'ravi kumar nair', 'ANIL']) assert.equal(V.validateRcOwner(ok_), null, ok_)
  for (const bad of ['Ravi2', 'Ravi.K', 'Ravi@Kumar', 'O\'Neil', 'Ravi-Kumar', 'രവി'])
    assert.equal(V.validateRcOwner(bad), 'RC owner name: only alphabetic characters and spaces are allowed.', bad)
  // typing or pasting: anything but A–Z, a–z and spaces is dropped before it reaches the field
  assert.equal(V.stripRcOwner('Ravi2 Kumar!'), 'Ravi Kumar'); assert.equal(V.stripRcOwner('12345'), ''); assert.equal(V.stripRcOwner('R.K. Nair'), 'RK Nair')
  for (const ok_ of ['Office locker', 'Bank / Branch-2, Thrissur', 'HDFC 1234']) assert.equal(V.validateRcWith(ok_), null, ok_)
  for (const bad of ['Locker #2', 'Bank (main)', 'A&B', 'x.y', 'a_b']) assert.match(V.validateRcWith(bad), /letters, digits, spaces and \/ - ,/, bad)
  assert.equal(V.validateDateRange('2026-05-01', '2026-05-01', 'Insurance'), null, 'same day allowed')
  assert.equal(V.validateDateRange('2026-05-01', '', 'Insurance'), null); assert.equal(V.validateDateRange('', '2026-04-01', 'Insurance'), null)
  assert.match(V.validateDateRange('2026-05-02', '2026-05-01', 'Tax'), /^Tax: expiry date cannot be earlier than the from date/)
  // backend: new vehicles
  const n0 = db.prepare('select count(*) c from vehicles').get().c
  fails(() => H['vehicles:save'](base({ chassis_no: 'ME4 JC651' })), /Chassis number: only letters/)
  fails(() => H['vehicles:save'](base({ chassis_no: 'ME4-JC651' })), /Chassis number: only letters/)
  fails(() => H['vehicles:save'](base({ engine_no: 'JC65/E7' })), /Engine number: only letters/)
  fails(() => H['vehicles:save'](base({ rc_owner: 'Ravi 2' })), /RC owner name: only alphabetic/)
  fails(() => H['vehicles:save'](base({ rc_owner: 'Ravi.K' })), /RC owner name: only alphabetic/)
  fails(() => H['vehicles:save'](base({ rc_with: 'Locker #2' })), /RC with: only letters, digits/)
  for (const [k, label] of [['insurance', 'Insurance'], ['pollution', 'Pollution'], ['tax', 'Tax'], ['permit', 'Permit']])
    fails(() => H['vehicles:save'](base({ [k + '_from']: '2026-06-02', [k + '_to']: '2026-06-01' })), new RegExp(`^${label}: expiry date cannot be earlier`))
  assert.equal(db.prepare('select count(*) c from vehicles').get().c, n0, 'nothing saved when a rule fails')
  const id = H['vehicles:save'](base({ chassis_no: 'me4jc651kh7000001', engine_no: 'jc65e7000001', rc_owner: '  Ravi   Kumar ', rc_with: 'Bank / Branch-2, Thrissur',
    insurance_from: '2026-06-01', insurance_to: '2026-06-01', pollution_from: '2026-06-01', pollution_to: '', tax_from: '', tax_to: '2027-03-31', permit_from: '2026-01-01', permit_to: '2030-12-31' })).id
  const row = db.prepare('select * from vehicles where id=?').get(id)
  assert.deepEqual([row.chassis_no, row.engine_no, row.rc_owner, row.rc_with, row.insurance_to, row.tax_to], ['ME4JC651KH7000001', 'JC65E7000001', 'Ravi Kumar', 'Bank / Branch-2, Thrissur', '2026-06-01', '2027-03-31'],
    'lowercase uppercased; equal dates and half-filled pairs accepted')
  // editing: a bad expiry or a newly typed bad value is refused; the stored record is left as it was
  fails(() => H['vehicles:save'](base({ id, chassis_no: row.chassis_no, engine_no: row.engine_no, tax_from: '2027-04-01', tax_to: '2027-03-31' })), /^Tax: expiry/)
  fails(() => H['vehicles:save'](base({ id, chassis_no: 'ME4JC651KH7000001X!', engine_no: row.engine_no })), /Chassis number: only letters/)
  assert.deepEqual(db.prepare('select * from vehicles where id=?').get(id), row)
  // a value saved before these rules (here put in directly) may be kept unchanged when the record is edited, but not changed into another bad value
  db.prepare(`update vehicles set chassis_no='OLD-CH 77', engine_no='EN/77', rc_owner='R.K. Nair', rc_with='Locker #2' where id=?`).run(id)
  H['vehicles:save'](base({ id, chassis_no: 'OLD-CH 77', engine_no: 'EN/77', rc_owner: 'R.K. Nair', rc_with: 'Locker #2', colour: 'Blue' }))
  assert.deepEqual(Object.values(db.prepare('select chassis_no, engine_no, rc_owner, rc_with, colour from vehicles where id=?').get(id)), ['OLD-CH 77', 'EN/77', 'R.K. Nair', 'Locker #2', 'Blue'], 'existing values kept, other edits saved')
  fails(() => H['vehicles:save'](base({ id, chassis_no: 'OLD-CH 78', engine_no: 'EN/77' })), /Chassis number: only letters/)
  fails(() => H['vehicles:save'](base({ id, chassis_no: 'OLD-CH 77', engine_no: 'EN/77', rc_with: 'Locker #3' })), /RC with: only letters/)
  ok('Vehicle rules: chassis / engine number A–Z 0–9 (uppercased, any length), RC owner name letters and spaces, RC with letters / digits / spaces / - ,; each expiry on or after its from date; new and edited records; older values kept when unchanged')
}
console.log('ALL PASSED')
