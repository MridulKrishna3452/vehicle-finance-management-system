import { useMemo, useState } from 'react'
import { call, fdate } from '../api'
import { Badge, Empty, PageHeader, SearchBox, Th, useDebounced, useLoad, useUI } from '../ui'

/** Reports → RC List: the RC (registration certificate) details already stored on each vehicle (Add Vehicle &
 *  Finance → Vehicle and RTO / Insurance tabs). Read-only; a row opens the agreement in Agreement Listing. */
const fileLbl = (r: any) => (r.agreement_id ? (r.file_no != null ? 'MK ' + String(r.file_no).padStart(4, '0') : r.agreement_no) : '—')

export default function RcList() {
  const { nav } = useUI()
  const [q, setQ] = useState('')
  const [endorsed, setEndorsed] = useState('')
  const dq = useDebounced(q)
  const { data } = useLoad(() => call<any[]>('vehicles:list', { search: dq }), [dq])
  const rows = useMemo(() => {
    const seen = new Set<number>() // one row per vehicle (its latest agreement)
    return (data ?? []).filter((r) => !seen.has(r.vehicle_id) && seen.add(r.vehicle_id))
      .filter((r) => !endorsed || (endorsed === 'none' ? !r.rc_endorsed : r.rc_endorsed === endorsed))
  }, [data, endorsed])
  const heads = ['File no.', 'Registration no.', 'Customer', 'Make & model', 'Category', 'Reg. date', 'RC owner', 'RC endorsed', 'RC with', 'Financier', 'Status']
  return (
    <div className="h-full flex flex-col">
      <PageHeader title="RC List" subtitle="Registration certificate details of every active vehicle." />
      <div className="flex items-center gap-3 mb-3">
        <SearchBox value={q} onChange={setQ} placeholder="Registration, file no., customer…" />
        <select id="rc-endorsed" className="input max-w-[200px]" value={endorsed} onChange={(e) => setEndorsed(e.target.value)} aria-label="RC endorsed filter">
          <option value="">RC endorsed: all</option><option value="Yes">RC endorsed: Yes</option><option value="No">RC endorsed: No</option><option value="none">RC endorsed: not entered</option>
        </select>
        <span className="ml-auto text-[12.5px] text-slate-500">{data ? `${rows.length} vehicle${rows.length === 1 ? '' : 's'}` : ''}</span>
      </div>
      <div className="card flex-1 min-h-0 overflow-auto" id="rc-list">
        {!data ? <div className="px-5 py-4 text-[12.5px] text-slate-500">Loading…</div> : !rows.length ? <Empty text={q || endorsed ? 'No vehicle matches.' : 'No vehicles yet.'} /> : (
          <table className="w-full">
            <thead className="sticky top-0 z-[1]"><tr>{heads.map((h) => <Th key={h} h={h} />)}</tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.vehicle_id} className={r.agreement_id ? 'cursor-pointer' : ''} onClick={() => r.agreement_id && nav('emi', { agreement_id: r.agreement_id })} title={r.agreement_id ? 'Open in Agreement Listing' : undefined}>
                <td className="td font-mono text-[12px] whitespace-nowrap">{fileLbl(r)}</td>
                <td className="td font-medium whitespace-nowrap">{r.reg_no}</td>
                <td className="td whitespace-nowrap">{r.customer_name}</td>
                <td className="td whitespace-nowrap">{r.make_model}</td>
                <td className="td whitespace-nowrap">{r.vehicle_type || '—'}</td>
                <td className="td whitespace-nowrap">{r.registration_date ? fdate(r.registration_date) : '—'}</td>
                <td className="td">{r.rc_owner || '—'}</td>
                <td className="td">{r.rc_endorsed ? <Badge s={r.rc_endorsed === 'Yes' ? 'Yes' : 'No'} /> : <span className="text-slate-400">—</span>}</td>
                <td className="td">{r.rc_with || '—'}</td>
                <td className="td whitespace-nowrap">{r.agent_name || '—'}</td>
                <td className="td">{r.finance_status ? <Badge s={r.finance_status} /> : <span className="text-slate-400">No agreement</span>}</td>
              </tr>))}</tbody>
          </table>)}
      </div>
    </div>
  )
}
