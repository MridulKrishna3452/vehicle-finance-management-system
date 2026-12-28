import { useState } from 'react'
import { CheckCircle2, AlertTriangle, Download, Upload } from 'lucide-react'
import { call, fmt, today } from '../api'
import { PageHeader, useUI } from '../ui'

export default function Import() {
  const { toast, confirm, refresh, nav } = useUI()
  const [csv, setCsv] = useState('')
  const [fileName, setFileName] = useState('')
  const [cutover, setCutover] = useState(today())
  const [res, setRes] = useState<any>(null)
  const [busy, setBusy] = useState(false)

  const template = async () => {
    try { const text = await call<string>('import:template'); const p = await call('file:saveText', { name: 'agreements-import-template.csv', text }); if (p) toast('Template saved to ' + p) } catch (e: any) { toast(e.message, 'err') }
  }
  const pick = async (f?: File) => {
    if (!f) return
    if (f.size > 8_000_000) return toast('File is too large', 'err')
    setCsv(await f.text()); setFileName(f.name); setRes(null)
  }
  const go = async (commit: boolean) => {
    if (commit && !(await confirm({ title: 'Finalize import', confirmText: 'Import now', message: `Import ${res.imported} agreement(s) as opening balances at ${cutover}? Outstanding ${fmt(res.outstanding_total)} will be carried into the books. No payment records or cash entries are created for historical amounts. This cannot be undone except by restoring a backup.` }))) return
    setBusy(true)
    try {
      const r = await call('import:run', { csv, cutover_date: cutover, commit, file_name: fileName })
      setRes(r)
      if (r.committed) { toast(`Imported ${r.imported} agreement(s)`); setCsv(''); setFileName(''); refresh() }
      else if (commit) toast('Nothing was imported. Fix the problems listed and validate again.', 'err')
    } catch (e: any) { toast(e.message, 'err') } finally { setBusy(false) }
  }
  return (
    <div className="max-w-5xl">
      <PageHeader title="Import & Opening Balances" subtitle="Bring existing customers, vehicles and finance agreements into the software" />
      <div className="card p-5 mb-4">
        <h3 className="font-semibold mb-2">How migration works</h3>
        <ol className="list-decimal pl-5 space-y-1 text-slate-600">
          <li>Download the CSV template (it opens in Excel — save as <b>CSV UTF-8</b> when finished) and fill one row per finance agreement. Amounts are in rupees.</li>
          <li>Set the <b>cut-over date</b>: the date the balances are as of. EMIs due up to that date are treated as already in the books.</li>
          <li><b>Validate</b> to see a reconciliation without saving anything. Then import once everything is correct.</li>
        </ol>
        <p className="mt-3 text-slate-600">Each row creates (or matches by name + mobile) the customer, the vehicle and the agreement with its full EMI schedule. <b>Amount paid so far</b> is applied to the oldest EMIs as an opening balance — it does <u>not</u> create payment records or cash-book entries, so nothing is counted twice.</p>
        <div className="flex gap-3 mt-4"><button className="btn-ghost" onClick={template}><Download size={15} /> Download CSV template</button></div>
      </div>
      <div className="card p-5 mb-4">
        <div className="grid grid-cols-3 gap-4 items-end">
          <div className="col-span-2"><label className="label">CSV file</label>
            <label className="input flex items-center gap-2 cursor-pointer text-slate-500"><Upload size={15} /> {fileName || 'Choose file…'}<input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => pick(e.target.files?.[0])} /></label></div>
          <div><label className="label">Cut-over date (balances as of)</label><input type="date" className="input" value={cutover} onChange={(e) => { setCutover(e.target.value); setRes(null) }} /></div>
        </div>
        <div className="flex gap-3 mt-4">
          <button className="btn-ghost" disabled={!csv || busy} onClick={() => go(false)}>Validate (no changes made)</button>
          <button className="btn-primary" disabled={!res?.can_commit || !res?.reconciled || busy} onClick={() => go(true)}>Import</button>
        </div>
      </div>
      {res && (
        <div className="card p-5">
          <div className={`flex items-center gap-2 font-semibold mb-3 ${res.committed ? 'text-emerald-700' : res.can_commit && res.reconciled ? 'text-emerald-700' : 'text-red-700'}`}>
            {res.committed ? <><CheckCircle2 size={18} /> Import completed</> : res.can_commit && res.reconciled ? <><CheckCircle2 size={18} /> Validation passed — ready to import</> : <><AlertTriangle size={18} /> Problems found — nothing will be imported</>}
          </div>
          <div className="grid grid-cols-4 gap-3 mb-4">
            {[['Rows in file', String(res.rows)], ['Agreements ready', String(res.imported)], ['New customers', String(res.customers_created)], ['Existing customers matched', String(res.customers_matched)],
              ['Finance amount', fmt(res.finance_total)], ['Total payable', fmt(res.payable_total)], ['Already paid (opening)', fmt(res.paid_total)], ['Outstanding carried in', fmt(res.outstanding_total)]].map(([k, v]) => <div key={k} className="rounded-lg bg-slate-50 border border-slate-200 p-3"><div className="text-xs text-slate-500">{k}</div><div className="font-bold">{v}</div></div>)}
          </div>
          <div className="rounded-lg border border-slate-200 p-3 mb-4 text-slate-600">
            <div className="font-semibold text-slate-800 mb-1">Reconciliation {res.reconciled && res.integrity_ok ? <span className="text-emerald-600">✓ matched</span> : <span className="text-red-600">✗ does not match</span>}</div>
            Outstanding per agreements {fmt(res.outstanding_total)} = Receivable booked in ledgers {fmt(res.ledger_receivable)} + Interest not yet due {fmt(res.unearned_interest)}. Interest on future EMIs is recognised as each EMI falls due.
          </div>
          {res.errors.length > 0 && <table className="w-full"><thead><tr><th className="th w-24">Row</th><th className="th">Problem</th></tr></thead><tbody>{res.errors.map((e: any, i: number) => <tr key={i}><td className="td">{e.row}</td><td className="td text-red-700">{e.message}</td></tr>)}</tbody></table>}
          {res.committed && <div className="mt-3 flex gap-3"><button className="btn-ghost" onClick={() => nav('vehicles')}>View agreements</button><button className="btn-ghost" onClick={() => nav('accounts')}>Check trial balance</button></div>}
        </div>
      )}
      <div className="card p-5 mt-4 text-slate-600">
        <h3 className="font-semibold text-slate-800 mb-1">Other opening balances</h3>
        Opening cash is set under <button className="text-brand-600 underline" onClick={() => nav('settings')}>Settings</button>. Bank account and other ledger opening balances are entered under <button className="text-brand-600 underline" onClick={() => nav('accounts')}>Accounts</button> (Bank Accounts / Ledgers). Any difference between debit and credit openings is shown on the trial balance.
      </div>
    </div>
  )
}
