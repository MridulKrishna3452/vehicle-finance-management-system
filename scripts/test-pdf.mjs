import { build } from 'esbuild'
import Database from 'better-sqlite3'
import fs from 'node:fs'
const root = process.cwd(), out = root.replace(/\\/g,'/') + '/scripts/.tmp', pdfOut = process.argv[2]
await build({ entryPoints: [root + '/src/main/core.ts'], bundle: true, platform: 'node', format: 'esm', outfile: out + '/core.mjs', external: ['better-sqlite3'], logLevel: 'silent' })
await build({ entryPoints: [root + '/src/renderer/pdf.ts'], bundle: true, platform: 'node', format: 'esm', outfile: out + '/pdf.mjs', logLevel: 'silent', banner: { js: "import {createRequire} from 'module';const require=createRequire(import.meta.url);" } })
const { createCore, initSchema } = await import('file:///' + out + '/core.mjs')
const pdf = await import('file:///' + out + '/pdf.mjs')
const db = new Database(':memory:'); initSchema(db)
const { handlers: H } = createCore(db)
H['settings:save']({ opening_balance: 1000000 })
const c = H['customers:save']({ name: 'Ravi Kumar', mobile: '9876543210', address: 'Mysuru', aadhaar: '123456789012' }).id
const v = H['vehicles:save']({ customer_id: c, reg_no: 'KA09EQ1234', make_model: 'Activa', vehicle_type: 'Two Wheeler', finance_company: 'HDFC', finance_amount: 6000000, down_payment: 0, emi_amount: 300000, emi_count: 24, total_payable: 7200000, start_date: '2026-09-05', due_day: 5 }).id
const p = H['payments:record']({ vehicle_id: v, amount: 450000, payment_date: '2026-10-05', mode: 'Cash', client_token: 'x' }).id
fs.writeFileSync(pdfOut + '/receipt.pdf', Buffer.from(pdf.receiptPdf(H['payments:receipt']({ id: p })).output('arraybuffer')))
fs.writeFileSync(pdfOut + '/period.pdf', Buffer.from(pdf.periodPdf(H['reports:period']({ from: '2026-10-01', to: '2026-10-31' })).output('arraybuffer')))
fs.writeFileSync(pdfOut + '/customer.pdf', Buffer.from(pdf.customerPdf(H['reports:customer']({ id: c })).output('arraybuffer')))
console.log('pdfs ok')
