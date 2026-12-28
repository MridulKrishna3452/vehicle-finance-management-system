import { useState } from 'react'
import { Database, DatabaseBackup, FolderOpen, RotateCcw, ShieldCheck, CheckCircle2, AlertTriangle, RefreshCw } from 'lucide-react'
import { call, fdate } from '../api'
import { PageHeader, useLoad, useUI } from '../ui'

const kb = (n: number) => (n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : (n / 1024).toFixed(1) + ' KB')
type Msg = { ok: boolean; text: string; detail?: string } | null

function Section({ title, icon: I, children }: { title: string; icon: any; children: React.ReactNode }) {
  return (
    <div className="card overflow-hidden">
      <div className="panel-title flex items-center gap-2"><I size={15} className="text-brand-700" />{title}</div>
      <div className="p-5">{children}</div>
    </div>
  )
}
function Result({ m }: { m: Msg }) {
  if (!m) return null
  return (
    <div role="status" className={`mt-3 flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm animate-fade ${m.ok ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-red-300 bg-red-50 text-red-800'}`}>
      {m.ok ? <CheckCircle2 size={14} className="mt-px shrink-0" /> : <AlertTriangle size={14} className="mt-px shrink-0" />}
      <div><div>{m.text}</div>{m.detail && <div className="break-all text-[11px] opacity-80">{m.detail}</div>}</div>
    </div>
  )
}
const Info = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div className="grid grid-cols-[180px_1fr] gap-3 items-center"><span className="text-[13px] text-slate-600 font-medium">{k}</span><div className="input bg-slate-50 hover:border-slate-300 break-all">{v}</div></div>
)

/** Utilities → Data Management: database information, backup, restore and consistency check.
 *  Re-uses the existing main-process handlers (backup:create, backup:restore, app:showDb, reports:integrity). */
export default function DataManagement() {
  const { confirm, refresh } = useUI()
  const { data: info, reload } = useLoad(() => call<any>('app:dbInfo'), [])
  const [busy, setBusy] = useState('')
  const [bk, setBk] = useState<Msg>(null)
  const [rs, setRs] = useState<Msg>(null)
  const [ic, setIc] = useState<{ m: Msg; r?: any }>({ m: null })

  const backup = async () => {
    setBusy('backup'); setBk(null)
    try { const r = await call<any>('backup:create'); if (r) { setBk({ ok: true, text: `Backup created and verified (${kb(r.size)}).`, detail: r.file }); reload() } }
    catch (e: any) { setBk({ ok: false, text: 'Backup failed. Your data was not changed.', detail: e.message }) }
    finally { setBusy('') }
  }
  const restore = async () => {
    if (!(await confirm({ title: 'Restore database from backup', danger: true, confirmText: 'Choose backup file…', message: 'Restoring REPLACES all current data (customers, agreements, EMIs, payments, cash and bank books, accounts and settings) with the contents of the backup file. A safety copy of the current database is saved first, and if the restore fails your current data is put back automatically. Continue?' }))) return
    setBusy('restore'); setRs(null)
    try {
      const r = await call<any>('backup:restore', { confirm: true })
      if (r) { setRs({ ok: true, text: 'Restore complete. Integrity check passed on the restored database.', detail: `Restored from ${r.restored}. Safety copy of the previous data: ${r.safety}` }); reload(); refresh() }
    } catch (e: any) { setRs({ ok: false, text: 'Restore did not complete.', detail: e.message }) }
    finally { setBusy('') }
  }
  const check = async () => {
    setBusy('check')
    try {
      const r = await call<any>('reports:integrity')
      setIc({ r, m: r.ok ? { ok: true, text: 'No problems found. All accounting entries are balanced, every payment is posted exactly once, and customer receivables match the EMI schedules.' } : { ok: false, text: 'Problems were found. See the details below.' } })
    } catch (e: any) { setIc({ m: { ok: false, text: 'The check could not be run.', detail: e.message } }) }
    finally { setBusy('') }
  }
  const issues: [string, any[]][] = ic.r ? [['Unbalanced journal entries', ic.r.unbalanced], ['Journal entries without lines', ic.r.empty_entries ?? []], ['Payments without an accounting entry', ic.r.unposted_payments], ['Voided payments still posted', ic.r.voided_but_posted], ['Agreements whose receivable does not match the EMI schedule', ic.r.receivable_mismatch]] : []

  return (
    <div className="max-w-5xl space-y-4">
      <PageHeader title="Data Management" subtitle="Database information, backup and restore, and the accounting consistency check." />
      <Section title="Database Information" icon={Database}>
        {info ? <div className="space-y-1.5">
          <Info k="Connection status" v={<span className={info.connected ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'}>{info.connected ? 'Connected' : 'Not connected'}</span>} />
          <Info k="Database file" v={info.path} />
          <Info k="Size on disk" v={kb(info.size)} />
          <Info k="Last modified" v={`${fdate(info.modified.slice(0, 10))} ${new Date(info.modified).toLocaleTimeString()}`} />
          <Info k="Schema version" v={`${info.schema_version} (SQLite ${info.sqlite}, ${String(info.journal_mode).toUpperCase()} journal)`} />
        </div> : <div className="text-slate-400">Loading…</div>}
        <div className="flex gap-1.5 mt-2.5">
          <button className="btn-ghost" onClick={() => call('app:showDb')}><FolderOpen size={13} /> Open database folder</button>
          <button className="btn-ghost" onClick={reload}><RefreshCw size={13} /> Refresh</button>
        </div>
      </Section>

      <Section title="Backup Database" icon={DatabaseBackup}>
        <p className="text-slate-600 mb-2">Saves a complete copy of the database to a folder you choose (for example a pen drive). The copy is checked for integrity before success is reported. Take a backup regularly.</p>
        <button className="btn-primary" onClick={backup} disabled={!!busy}><DatabaseBackup size={13} /> {busy === 'backup' ? 'Backing up…' : 'Backup to folder…'}</button>
        <Result m={bk} />
      </Section>

      <Section title="Restore Database" icon={RotateCcw}>
        <p className="text-slate-600 mb-2">Replaces the current data with a backup file. The file is validated first, a safety copy of the current database is kept in the data folder, and the restored database is integrity-checked; on any failure the previous data is put back.</p>
        <button className="btn-ghost text-red-700" onClick={restore} disabled={!!busy}><RotateCcw size={13} /> {busy === 'restore' ? 'Restoring…' : 'Restore from backup…'}</button>
        <Result m={rs} />
      </Section>

      <Section title="Database Integrity Check" icon={ShieldCheck}>
        <p className="text-slate-600 mb-2">Checks that the books are consistent: balanced journals, every payment posted exactly once, and customer receivables matching the EMI schedules. Nothing is changed.</p>
        <button className="btn-ghost" onClick={check} disabled={!!busy}><ShieldCheck size={13} /> {busy === 'check' ? 'Checking…' : 'Run integrity check'}</button>
        <Result m={ic.m} />
        {ic.r && !ic.r.ok && <table className="w-full mt-3 border border-slate-200"><thead><tr><th className="th">Check</th><th className="th text-right">Problems</th></tr></thead>
          <tbody>{issues.map(([k, v]) => <tr key={k}><td className="td">{k}</td><td className={`td text-right font-semibold ${v.length ? 'text-red-700' : 'text-emerald-700'}`}>{v.length}</td></tr>)}</tbody></table>}
      </Section>
    </div>
  )
}
