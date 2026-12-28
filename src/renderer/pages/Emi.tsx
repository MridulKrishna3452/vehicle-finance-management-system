import { useEffect, useState } from 'react'
import { call, fdate, fmt } from '../api'
import { Badge, Empty, PageHeader, SearchBox, useDebounced, useLoad, useUI, Th } from '../ui'
import { PaymentModal } from './Payments'

export default function Emi() {
  const { refresh, params } = useUI()
  const [status, setStatus] = useState('Overdue')
  const [search, setSearch] = useState('')
  const q = useDebounced(search)
  useEffect(() => { if (params?.status) setStatus(params.status) }, [params])
  const { data: rows } = useLoad(() => call<any[]>('emi:list', { status, search: q }), [status, q])
  const [pay, setPay] = useState<any>(null)
  const sum = rows?.reduce((s, r) => s + r.remaining, 0) ?? 0
  return (
    <div>
      <PageHeader title="EMI Management" subtitle="Track every instalment across all finance agreements" />
      <div className="flex gap-3 items-center mb-3">
        <div className="seg" role="group" aria-label="EMI status">
          {['Overdue', 'Pending', 'Partially Paid', 'Paid', 'All'].map((s) => <button key={s} onClick={() => setStatus(s)} aria-pressed={status === s}>{s}</button>)}
        </div>
        <SearchBox value={search} onChange={setSearch} placeholder="Search customer, mobile, vehicle" />
        <div className="ml-auto text-slate-500">{rows?.length ?? 0} EMIs · Balance <b className="text-slate-800">{fmt(sum)}</b></div>
      </div>
      <div className="card overflow-hidden">
        <table className="w-full"><thead><tr>{['Customer', 'Vehicle', 'EMI #', 'Due date', 'Amount', 'Paid', 'Balance', 'Status', 'Payment date', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
          <tbody>{rows?.map((e) => (
            <tr key={e.id} className="hover:bg-slate-50"><td className="td">{e.customer_name}<div className="text-xs text-slate-500">{e.customer_mobile}</div></td><td className="td">{e.reg_no}<div className="text-xs text-slate-500">{e.agreement_no}</div></td><td className="td">{e.emi_no}</td><td className="td">{fdate(e.due_date)}</td><td className="td num">{fmt(e.total_due)}{e.late_fee > 0 && <div className="text-[10px] text-red-600">incl. late fee {fmt(e.late_fee)}</div>}</td><td className="td num">{fmt(e.paid)}</td><td className="td num font-semibold">{fmt(e.remaining)}</td><td className="td"><Badge s={e.status} />{e.overdue && e.status !== 'Overdue' && <span className="text-[10px] text-red-600 ml-1">overdue</span>}</td><td className="td">{fdate(e.last_paid_on)}</td>
              <td className="td text-right">{e.remaining > 0 && <button className="btn-primary btn-sm" onClick={() => setPay(e)}>Record Payment</button>}</td></tr>))}</tbody></table>
        {rows && !rows.length && <Empty text={`No ${status === 'All' ? '' : status.toLowerCase() + ' '}EMIs found`} />}
      </div>
      {pay && <PaymentModal agreementId={pay.agreement_id} emiId={pay.id} onClose={() => setPay(null)} onDone={refresh} />}
    </div>
  )
}
