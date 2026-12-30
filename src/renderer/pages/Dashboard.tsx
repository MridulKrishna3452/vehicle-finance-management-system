import { useState } from 'react'
import { UserPlus, FilePlus2, IndianRupee, ArrowRight } from 'lucide-react'
import { call, fdate, fmt } from '../api'
import { Empty, useLoad, useUI, Th } from '../ui'
import { AgreementDetails, AgreementSearch, lastAgreement } from './AgreementDetails'

const fileLbl = (x: any) => (x.file_no != null ? 'MK ' + String(x.file_no).padStart(4, '0') : x.agreement_no)
const ago = (iso: string) => {
  const t = new Date(iso.replace(' ', 'T') + 'Z').getTime(), s = Math.max(0, (Date.now() - t) / 1000)
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return fdate(new Date(t).toISOString().slice(0, 10))
}
const ENTITY: Record<string, string> = { customer: 'Customer', agreement: 'Agreement', payment: 'Receipt', journal: 'Journal entry', vehicle: 'Vehicle', agent: 'Financier', settings: 'Settings', ledger: 'Ledger', bank: 'Bank account' }

export default function Dashboard() {
  const { nav } = useUI()
  const { data: d } = useLoad(() => call<any>('dashboard:get'), [])
  const [feed, setFeed] = useState<'payments' | 'agreements' | 'customers' | 'updates'>('payments')
  const [agr, setAgr] = useState<number | null>(lastAgreement) // the agreement selected last (Finance Agreement / Agreement Listing)

  // the three quick actions open the existing workflows (the same screens and forms as the sidebar)
  const actions = [
    { id: 'customer', l: 'New Customer', d: 'Register a hirer or guarantor with contact and KYC details.', where: 'Customer Master', i: UserPlus, go: () => nav('customers', { add: true }) },
    { id: 'agreement', l: 'New Agreement', d: 'Add a vehicle with its finance agreement, RTO details and EMI schedule.', where: 'New Agreement', i: FilePlus2, go: () => nav('vehicles', { add: true }) },
    { id: 'emi', l: 'Collect EMI', d: 'Record an EMI payment against an agreement and issue the receipt.', where: 'EMI Receipt', i: IndianRupee, go: () => nav('receipt') },
  ]
  const today = new Date()

  return (
    <div className="max-w-[1480px] mx-auto">
      <div className="mb-5">
        <h1 className="text-[24px] leading-tight font-semibold tracking-[-0.01em] text-ink">Dashboard</h1>
        <p className="text-[13px] text-slate-500 mt-1">{today.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
      </div>

      {/* quick actions: the primary content of the dashboard */}
      <section className="card p-6 mb-5" id="dash-actions" aria-labelledby="dash-actions-title">
        <div className="mb-5">
          <h2 id="dash-actions-title" className="text-[17px] font-semibold text-ink">Quick actions</h2>
          <p className="text-[13px] text-slate-500 mt-0.5">Start the most common tasks in one click.</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {actions.map((a) => (
            <button key={a.id} id={`qa-${a.id}`} onClick={a.go}
              className="group flex flex-col text-left min-h-[200px] rounded-xl border border-line bg-surface p-5 transition-[border-color,box-shadow,background-color] duration-150 hover:border-brand-300 hover:bg-brand-50/40 hover:shadow-pop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40">
              <span className="h-12 w-12 rounded-xl bg-brand-50 text-brand-600 flex items-center justify-center transition-colors duration-150 group-hover:bg-brand-600 group-hover:text-white">
                <a.i size={22} strokeWidth={1.8} /></span>
              <span className="mt-5 text-[16px] font-semibold text-ink">{a.l}</span>
              <span className="mt-1.5 text-[13px] leading-relaxed text-slate-500">{a.d}</span>
              <span className="mt-auto pt-5 flex items-center gap-1.5 text-[12.5px] font-medium text-brand-600">
                Open {a.where}<ArrowRight size={14} className="transition-transform duration-150 group-hover:translate-x-0.5" /></span>
            </button>))}
        </div>
      </section>

      {/* agreement details: the same shared panel as Agreement Listing */}
      <section className="mb-5" id="dash-agreement" aria-label="Agreement details">
        <div className="flex items-end justify-between gap-4 mb-3">
          <div><h2 className="text-[17px] font-semibold text-ink">Agreement details</h2>
            <p className="text-[13px] text-slate-500 mt-0.5">Select an agreement to see its schedule, receipts and full record.</p></div>
          <div className="w-full max-w-md"><AgreementSearch id="dash-agr-search" value={agr} onChange={setAgr} /></div>
        </div>
        <AgreementDetails agreementId={agr} onDeleted={() => setAgr(null)} className="h-[520px]" />
      </section>

      {/* recent activity */}
      <div className="card" id="dash-recent">
        <div className="flex items-center justify-between px-5 border-b border-line">
          <h2 className="section-title py-3.5">Recent activity</h2>
          <div className="seg" role="group" aria-label="Activity type">
            {([['payments', 'EMI payments'], ['agreements', 'Agreements'], ['customers', 'Customers'], ['updates', 'Updates']] as const).map(([k, l]) => <button key={k} aria-pressed={feed === k} onClick={() => setFeed(k)}>{l}</button>)}
          </div>
        </div>
        {!d && <div className="px-5 py-6 text-[13px] text-slate-500">Loading…</div>}
        {d && feed === 'payments' && (d.recent_payments.length === 0 ? <Empty text="No payments recorded yet." /> :
          <table className="w-full"><thead><tr>{['Receipt', 'Date', 'Customer', 'Vehicle', 'Mode'].map((h) => <Th key={h} h={h} />)}<th className="th num">Amount</th></tr></thead>
            <tbody>{d.recent_payments.map((p: any) => <tr key={p.id}><td className="td font-mono text-[12.5px]">{p.receipt_no}</td><td className="td">{fdate(p.payment_date)}</td><td className="td">{p.customer_name}</td><td className="td">{p.reg_no}</td><td className="td">{p.mode}</td><td className="td num font-medium">{fmt(p.amount)}</td></tr>)}</tbody></table>)}
        {d && feed === 'agreements' && (d.recent_agreements.length === 0 ? <Empty text="No agreements yet." /> :
          <table className="w-full"><thead><tr>{['File no.', 'Agreement date', 'Hirer', 'Vehicle'].map((h) => <Th key={h} h={h} />)}<th className="th num">Finance amount</th></tr></thead>
            <tbody>{d.recent_agreements.map((a: any) => <tr key={a.agreement_id} className="cursor-pointer" onClick={() => nav('vehicles', { agreement_id: a.agreement_id })}><td className="td font-mono text-[12.5px]">{fileLbl(a)}</td><td className="td">{fdate(a.agreement_date)}</td><td className="td">{a.customer_name}</td><td className="td">{a.reg_no} <span className="text-slate-500">· {a.make_model}</span></td><td className="td num font-medium">{fmt(a.finance_amount)}</td></tr>)}</tbody></table>)}
        {d && feed === 'customers' && (d.recent_customers.length === 0 ? <Empty text="No customers yet." /> :
          <table className="w-full"><thead><tr>{['Customer', 'Code', 'Mobile', 'Registered'].map((h) => <Th key={h} h={h} />)}</tr></thead>
            <tbody>{d.recent_customers.map((c: any) => <tr key={c.id} className="cursor-pointer" onClick={() => nav('customers', { view: c.id })}><td className="td font-medium">{c.name}</td><td className="td font-mono text-[12.5px]">{c.customer_code}</td><td className="td">{c.mobile}</td><td className="td">{fdate(c.registered_on)}</td></tr>)}</tbody></table>)}
        {d && feed === 'updates' && (d.recent_updates.length === 0 ? <Empty text="No changes recorded yet." /> :
          <table className="w-full"><thead><tr>{['Record', 'Change', 'When'].map((h) => <Th key={h} h={h} />)}</tr></thead>
            <tbody>{d.recent_updates.map((u: any) => <tr key={u.id}><td className="td"><span className="text-slate-500">{ENTITY[u.entity] ?? u.entity}</span>{u.label ? <span className="font-medium"> · {u.label}</span> : ''}</td><td className="td">{u.action.replace(/_/g, ' ')}</td><td className="td text-slate-500">{ago(u.at)}</td></tr>)}</tbody></table>)}
      </div>
    </div>
  )
}
