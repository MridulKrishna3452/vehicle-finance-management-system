import { useState } from 'react'
import { FileText, Users, UserCheck } from 'lucide-react'
import { addDays, call, today } from '../api'
import { PageHeader, useAction, useLoad } from '../ui'
import { CustomerDoc, DocModal, GenericDoc, PeriodDoc } from '../docs'
import { customerPdf, genericPdf, periodPdf } from '../pdf'
import { agentSpec } from '../specs'
import FinancierLedger from './FinancierLedger'

export default function Reports() {
  const run = useAction()
  const [from, setFrom] = useState(addDays(today(), -9))
  const [to, setTo] = useState(today())
  const [cust, setCust] = useState('')
  const { data: customers } = useLoad(() => call<any[]>('customers:list', { includeArchived: true }), [])
  const { data: banks } = useLoad(() => call<any[]>('bank:list', {}), [])
  const { data: agents } = useLoad(() => call<any[]>('agents:list', { includeInactive: true }), [])
  const [acct, setAcct] = useState('')
  const [agent, setAgent] = useState('')
  const [doc, setDoc] = useState<{ kind: 'period' | 'cust' | 'agent'; d: any } | null>(null)
  const monthStart = today().slice(0, 8) + '01'
  const gen = async () => { const d = await run(() => call('reports:period', { from, to, account_id: acct ? Number(acct) : undefined })); if (d) setDoc({ kind: 'period', d }) }
  const genA = async () => { const d = await run(() => call('agents:report', { id: agent ? Number(agent) : undefined })); if (d) setDoc({ kind: 'agent', d }) }
  const genC = async () => { const d = await run(() => call('reports:customer', { id: Number(cust) })); if (d) setDoc({ kind: 'cust', d }) }
  return (
    <div>
      <PageHeader title="Financial Ledger" subtitle="Financier ledger for a period, plus cash, customer and financier-wise statements (preview, print or export as PDF)" />
      <FinancierLedger />
      <h2 className="eyebrow mt-6 mb-2">Other statements</h2>
      <div className="grid grid-cols-2 gap-4">
        <div className="card p-5">
          <h3 className="font-semibold flex items-center gap-2 mb-1"><FileText size={17} /> Cash statement for a period</h3>
          <p className="text-slate-500 mb-4">Opening balance, money received, money spent, every entry and the closing balance.</p>
          <label className="label">Account</label>
          <select className="input mb-3" value={acct} onChange={(e) => setAcct(e.target.value)}><option value="">Cash book</option>{banks?.map((b) => <option key={b.id} value={b.ledger_id}>Bank: {b.name}</option>)}</select>
          <div className="grid grid-cols-2 gap-3 mb-3">
            <div><label className="label">Start date</label><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
            <div><label className="label">End date</label><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></div>
          </div>
          <div className="flex gap-2 mb-4">
            <button className="btn-ghost btn-sm" onClick={() => { setFrom(addDays(today(), -9)); setTo(today()) }}>Last 10 days</button>
            <button className="btn-ghost btn-sm" onClick={() => { setFrom(addDays(today(), -29)); setTo(today()) }}>Last 30 days</button>
            <button className="btn-ghost btn-sm" onClick={() => { setFrom(monthStart); setTo(today()) }}>This month</button>
          </div>
          <button className="btn-primary" onClick={gen}>Generate Statement</button>
        </div>
        <div className="card p-5">
          <h3 className="font-semibold flex items-center gap-2 mb-1"><Users size={17} /> Customer statement</h3>
          <p className="text-slate-500 mb-4">Customer details, vehicles, finance, EMI history, amount paid and outstanding.</p>
          <label className="label">Customer</label>
          <select className="input mb-4" value={cust} onChange={(e) => setCust(e.target.value)}><option value="">Select customer…</option>{customers?.map((c) => <option key={c.id} value={c.id}>{c.customer_code} · {c.name} · {c.mobile}</option>)}</select>
          <button className="btn-primary" disabled={!cust} onClick={genC}>Generate Statement</button>
        </div>
      </div>
      <div className="card p-5 mt-4">
        <h3 className="font-semibold flex items-center gap-2 mb-1"><UserCheck size={17} /> Financier-wise report</h3>
        <p className="text-slate-500 mb-4">Agreements, finance issued, collections, outstanding and overdue EMIs for each financier.</p>
        <div className="flex gap-3"><select className="input max-w-xs" value={agent} onChange={(e) => setAgent(e.target.value)}><option value="">All financiers</option>{agents?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select><button className="btn-primary" onClick={genA}>Generate Report</button></div>
      </div>
      {doc?.kind === 'agent' && <DocModal title="Financier-wise Report" onClose={() => setDoc(null)} render={() => <GenericDoc d={agentSpec(doc.d)} />} makePdf={() => genericPdf(agentSpec(doc.d))} fileName="financier-wise-report.pdf" />}
      {doc?.kind === 'period' && <DocModal title="Cash Statement" onClose={() => setDoc(null)} render={() => <PeriodDoc d={doc.d} />} makePdf={() => periodPdf(doc.d)} fileName={`${doc.d.account === 'Cash' ? 'cash' : 'bank'}-statement-${doc.d.from}-to-${doc.d.to}.pdf`} />}
      {doc?.kind === 'cust' && <DocModal title="Customer Statement" onClose={() => setDoc(null)} render={() => <CustomerDoc d={doc.d} />} makePdf={() => customerPdf(doc.d)} fileName={`statement-${doc.d.customer.customer_code}.pdf`} />}
    </div>
  )
}
