import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Pencil, IndianRupee, X, Search } from 'lucide-react'
import { call, fdate, fmt } from '../api'
import { Badge, Empty, useLoad, useUI, Th } from '../ui'
import { VehicleForm, EmiTable } from './Vehicles'
import { PaymentModal } from './Payments'
import { InfoGrid } from './MasterScreen'

const TABS = ['Main Details', 'Customer', 'Vehicle', 'Finance Details', 'EMI Schedule', 'Financier', 'Guarantors', 'Charges', 'Notes'] as const
const keyOf = (r: any) => (r.agreement_id ? `a${r.agreement_id}` : `v${r.vehicle_id}`)

/** Agreement Master: record list + tabbed read view. Creating and editing use the existing,
 *  validated Vehicle & Finance form so EMI schedules and accounting postings stay consistent. */
export default function AgreementMaster() {
  const { params, nav } = useUI()
  const [search, setSearch] = useState('')
  const [fv, setFv] = useState('')
  const [arch, setArch] = useState(false)
  const { data: rows, reload } = useLoad(() => call<any[]>('vehicles:list', { search, includeArchived: arch }), [search, arch])
  const [sel, setSel] = useState<string | null>(params?.id ? `a${params.id}` : null)
  const [tab, setTab] = useState<(typeof TABS)[number]>('Main Details')
  const [form, setForm] = useState<any>(params?.add ? {} : null)
  const [pay, setPay] = useState<number | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const shown = useMemo(() => (rows ?? []).filter((r) => !fv || (fv === 'none' ? !r.agreement_id : r.finance_status === fv)).sort((a, b) => String(a.agreement_no ?? a.reg_no).localeCompare(String(b.agreement_no ?? b.reg_no))), [rows, fv])
  const row = shown.find((r) => keyOf(r) === sel) ?? rows?.find((r) => keyOf(r) === sel)
  const { data: d, reload: reloadD } = useLoad(() => (row ? call('vehicles:get', row.agreement_id ? { agreement_id: row.agreement_id } : { id: row.vehicle_id }) : Promise.resolve(null)), [row?.agreement_id, row?.vehicle_id])

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (document.querySelector('.fixed.inset-0')) return
      if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); setForm({}) }
      else if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); searchRef.current?.focus() }
      else if (e.key === 'Escape') nav('masters')
    }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  })
  const onListKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const i = shown.findIndex((r) => keyOf(r) === sel)
    const n = shown[Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]
    if (n) { setSel(keyOf(n)); listRef.current?.querySelector(`[data-id="${keyOf(n)}"]`)?.scrollIntoView({ block: 'nearest' }) }
  }
  const after = () => { setForm(null); reload(); reloadD() }
  const v: any = d

  const body = () => {
    if (!v) return null
    const ag = !!v.agreement_id
    if (!ag && tab !== 'Vehicle' && tab !== 'Customer') return <Empty text="This vehicle has no finance agreement. Use Edit to create one." />
    switch (tab) {
      case 'Main Details': return <InfoGrid items={[['Agreement number', v.agreement_no], ['Agreement date', fdate(v.agreement_date)], ['Status', <Badge s={v.finance_status} />], ['Finance company', v.finance_company], ['Customer', `${v.customer_name} (${v.customer_code})`], ['Vehicle', `${v.reg_no} · ${v.make_model}`], ['Total payable', fmt(v.total_payable)], ['Outstanding', fmt(v.outstanding)], ['Imported (opening)', v.cutover_date ? `Yes — cut-over ${fdate(v.cutover_date)}` : 'No']]} />
      case 'Customer': return <div className="space-y-3"><InfoGrid items={[['Customer ID', v.customer_code], ['Name', v.customer_name], ['Mobile', v.customer_mobile]]} /><button className="btn-ghost" onClick={() => nav('masters', { cat: 'customers', id: v.customer_id })}>Open in Customer Master</button></div>
      case 'Vehicle': return <InfoGrid items={[['Registration no.', v.reg_no], ['Vehicle ID', v.vehicle_code], ['Make / model', v.make_model], ['Vehicle type', v.vehicle_type], ['Chassis no.', v.chassis_no], ['Engine no.', v.engine_no], ['Registration date', v.registration_date ? fdate(v.registration_date) : ''], ['RC number', v.rc_number], ['RC owner', v.rc_owner], ['RC details', v.rc_details], ['Colour', v.colour]]} />
      case 'Finance Details': return <InfoGrid items={[['Finance amount', fmt(v.finance_amount)], ['Down payment', fmt(v.down_payment)], ['Interest rate', v.interest_rate != null ? (v.interest_rate / 100).toFixed(2) + ' %' : ''], ['Interest amount', fmt(v.interest_amount)], ['Additional charges', fmt(v.additional_charges)], ['Total payable', fmt(v.total_payable)], ['EMI amount', fmt(v.emi_amount)], ['EMI duration', `${v.emi_count} months`], ['First due date', fdate(v.start_date)], ['Due day', v.due_day], ['Paid', fmt(v.paid)], ['Outstanding', fmt(v.outstanding)]]} />
      case 'EMI Schedule': return <EmiTable emis={v.emis} onPay={() => setPay(v.agreement_id)} />
      case 'Financier': return <div className="space-y-3"><InfoGrid items={[['Financier', v.agent_name ?? 'No financier']]} />{v.agent_id && <button className="btn-ghost" onClick={() => nav('masters', { cat: 'agents', id: v.agent_id })}>Open in Financier Master</button>}</div>
      case 'Guarantors': return <div className="space-y-3"><table className="w-full border border-slate-200"><thead><tr>{['#', 'Name', 'Relation', 'Mobile', 'Address'].map((h) => <Th key={h} h={h} />)}</tr></thead><tbody>{v.guarantors.map((g: any) => <tr key={g.id}><td className="td">{g.slot}</td><td className="td">{g.name}</td><td className="td">{g.relation || '—'}</td><td className="td">{g.mobile || '—'}</td><td className="td">{g.address || '—'}</td></tr>)}</tbody></table>{!v.guarantors.length && <Empty text="No guarantors" />}<button className="btn-ghost" onClick={() => nav('masters', { cat: 'guarantors' })}>Manage in Guarantor Details</button></div>
      case 'Charges': return <><table className="w-full border border-slate-200"><thead><tr>{['Date', 'EMI', 'Amount', 'Reason', 'Status'].map((h) => <Th key={h} h={h} />)}</tr></thead><tbody>{(v.charges ?? []).map((c: any) => <tr key={c.id}><td className="td">{fdate(c.charge_date ?? c.created_at?.slice(0, 10))}</td><td className="td">{c.emi_no ?? '—'}</td><td className="td num">{fmt(c.amount)}</td><td className="td">{c.reason}</td><td className="td"><Badge s={c.status ?? 'valid'} /></td></tr>)}</tbody></table>{!(v.charges ?? []).length && <Empty text="No late fees or charges on this agreement" />}</>
      case 'Notes': return <div className="input bg-slate-50 min-h-[80px] whitespace-pre-wrap max-w-3xl">{v.agreement_notes || '—'}</div>
    }
  }

  return (
    <div className="card overflow-hidden flex h-full min-h-[480px]">
      <div className="w-80 shrink-0 flex flex-col border-r border-slate-200 bg-slate-50/60">
        <div className="panel-title flex justify-between">Agreement List <span className="font-normal text-slate-500">{shown.length}</span></div>
        <div className="p-3 space-y-2 border-b border-slate-200">
          <div className="relative"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" /><input ref={searchRef} className="input pl-9" placeholder="Agreement, reg. no., customer (Ctrl+F)" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search agreements" /></div>
          <div className="flex gap-1.5"><select className="input" value={fv} onChange={(e) => setFv(e.target.value)} aria-label="Status filter"><option value="">Status: All</option>{['Active', 'Defaulted', 'Closed'].map((s) => <option key={s}>{s}</option>)}<option value="none">No agreement</option></select>
            <button className="btn-primary shrink-0" onClick={() => setForm({})}><Plus size={13} /> New</button></div>
          <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer hover:text-slate-900"><input type="checkbox" checked={arch} onChange={(e) => setArch(e.target.checked)} /> Include archived vehicles</label>
        </div>
        <div ref={listRef} tabIndex={0} onKeyDown={onListKey} className="flex-1 overflow-y-auto outline-none p-1.5 focus:ring-2 focus:ring-inset focus:ring-brand-100" role="listbox" aria-label="Agreements">
          {shown.map((r) => <button key={keyOf(r)} data-id={keyOf(r)} role="option" aria-selected={sel === keyOf(r)} tabIndex={-1} onClick={() => setSel(keyOf(r))} className={`w-full text-left px-3 py-2 my-px rounded-lg border-l-[3px] ${sel === keyOf(r) ? 'bg-brand-50 border-brand-600 shadow-sm' : 'border-transparent hover:bg-surface hover:shadow-sm'}`}>
            <div className="flex gap-2 items-baseline"><span className="flex-1 font-mono text-[13px] font-semibold text-slate-800">{r.agreement_no ?? r.reg_no}</span>{r.finance_status && <span className="text-[11px] text-slate-500">{r.finance_status}</span>}</div>
            <div className="truncate text-xs text-slate-500 uppercase mt-0.5">{r.customer_name} · {r.reg_no}</div></button>)}
          {rows && !shown.length && <div className="p-6 text-center text-slate-400 text-sm">No agreements found</div>}
        </div>
      </div>
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="panel-title flex items-center gap-3">Agreement Master {v && <><span className="font-mono font-normal">{v.agreement_no ?? v.reg_no}</span><span className="font-normal text-slate-700">{v.customer_name}</span>{v.finance_status && <Badge s={v.finance_status} />}</>}</div>
        {!v ? <div className="flex-1 flex items-center justify-center text-slate-400 p-6">Select an agreement from the list, or click <b className="mx-1 text-slate-600">New</b> (Ctrl+N).</div> : <>
          <div className="tabbar" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={tab === t ? 'tab-on' : 'tab-off'}>{t}</button>)}</div>
          <div key={tab} className="flex-1 overflow-y-auto p-5 animate-fade">{body()}</div>
        </>}
        <div className="flex items-center gap-2 px-5 py-3 border-t border-slate-200 bg-slate-50">
          <button className="btn-ghost" onClick={() => setForm({})}><Plus size={13} /> New</button>
          {row && <button className="btn-primary" onClick={() => setForm(row)}><Pencil size={13} /> Edit</button>}
          {v?.agreement_id && v.outstanding > 0 && <button className="btn-ghost" onClick={() => setPay(v.agreement_id)}><IndianRupee size={13} /> Record Payment</button>}
          <span className="flex-1" /><button className="btn-ghost" onClick={() => nav('masters')}><X size={13} /> Close</button>
        </div>
      </div>
      {form && <VehicleForm initial={form} onClose={() => setForm(null)} onSaved={after} />}
      {pay && <PaymentModal agreementId={pay} onClose={() => setPay(null)} onDone={() => { setPay(null); reload(); reloadD() }} />}
    </div>
  )
}
