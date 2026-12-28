import { useEffect, useRef, useState } from 'react'
import { Plus, Eye, Pencil, Trash2, FileText, RotateCcw } from 'lucide-react'
import { call, fdate, fmt, maskAadhaar, today } from '../api'
import { Badge, Empty, Field, Modal, PageHeader, SearchBox, useAction, useDebounced, useLoad, useUI, Th } from '../ui'
import { CustomerDoc, DocModal } from '../docs'
import { customerPdf } from '../pdf'

export default function Customers() {
  const { params, nav, toast, confirm, refresh } = useUI()
  const [search, setSearch] = useState('')
  const [arch, setArch] = useState(false)
  const q = useDebounced(search)
  const { data: rows } = useLoad(() => call<any[]>('customers:list', { search: q, includeArchived: arch }), [q, arch])
  const [edit, setEdit] = useState<any | null>(null)
  const [view, setView] = useState<number | null>(null)

  useEffect(() => { if (params?.add) setEdit({}); if (params?.view) setView(params.view) }, [params])

  const remove = async (c: any) => {
    if (!(await confirm({ title: 'Remove customer', danger: true, confirmText: 'Remove', message: `Remove ${c.name} (${c.customer_code})? Customers with no history are deleted; otherwise they are archived and all financial records are kept. Customers with an outstanding balance cannot be removed.` }))) return
    try { const r = await call('customers:archive', { id: c.id }); toast(r.deleted ? 'Customer deleted' : 'Customer archived (history retained)'); refresh() } catch (e: any) { toast(e.message, 'err') }
  }
  const restore = async (c: any) => { await call('customers:restore', { id: c.id }); toast('Customer restored'); refresh() }

  return (
    <div>
      <PageHeader title="Customers" subtitle="Register and manage customers" actions={<button className="btn-primary" onClick={() => setEdit({})}><Plus size={15} /> Add Customer</button>} />
      <div className="flex items-center gap-4 mb-3">
        <SearchBox value={search} onChange={setSearch} placeholder="Search name, mobile or customer ID" />
        <label className="flex items-center gap-2 text-slate-600"><input type="checkbox" checked={arch} onChange={(e) => setArch(e.target.checked)} /> Show archived</label>
      </div>
      <div className="card overflow-hidden">
        <table className="w-full">
          <thead><tr>{['ID', 'Name', 'Mobile', 'Aadhaar', 'Vehicles', 'Outstanding', 'Registered', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
          <tbody>
            {rows?.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50">
                <td className="td font-mono text-xs">{c.customer_code}</td>
                <td className="td font-medium">{c.name} {c.status === 'archived' && <Badge s="archived" />}</td>
                <td className="td">{c.mobile}</td>
                <td className="td text-slate-500">{maskAadhaar(c.aadhaar_last4)}</td>
                <td className="td">{c.vehicle_count}</td>
                <td className={`td num font-semibold ${c.outstanding > 0 ? 'text-orange-600' : ''}`}>{fmt(c.outstanding)}</td>
                <td className="td">{fdate(c.registered_on)}</td>
                <td className="td whitespace-nowrap text-right">
                  <button className="btn-ghost btn-sm mr-1" onClick={() => setView(c.id)}><Eye size={13} /> View</button>
                  {c.status === 'archived' ? <button className="btn-ghost btn-sm" onClick={() => restore(c)}><RotateCcw size={13} /> Restore</button> : <>
                    <button className="btn-ghost btn-sm mr-1" onClick={() => setEdit(c)}><Pencil size={13} /></button>
                    <button className="btn-ghost btn-sm text-red-600" onClick={() => remove(c)}><Trash2 size={13} /></button></>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows && !rows.length && <Empty text={q ? 'No customers match your search' : 'No customers yet. Click “Add Customer” to register the first one.'} />}
      </div>
      {edit && <CustomerForm initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
      {view && <Profile id={view} onClose={() => setView(null)} onAddVehicle={() => { setView(null); nav('vehicles', { add: true, customer_id: view }) }} />}
    </div>
  )
}

function CustomerForm({ initial, onClose, onSaved }: { initial: any; onClose: () => void; onSaved: () => void }) {
  const run = useAction()
  const { toast } = useUI()
  const [f, setF] = useState({ name: initial.name ?? '', mobile: initial.mobile ?? '', alt_mobile: '', father_name: '', email: '', occupation: '', address: initial.address ?? '', city: initial.city ?? '', district: '', pin_code: '', aadhaar: '', notes: initial.notes ?? '', registered_on: initial.registered_on ?? today() })
  const [busy, setBusy] = useState(false)
  const [full, setFull] = useState<any>(initial)
  useEffect(() => { if (initial.id) call('customers:get', { id: initial.id }).then((d) => setFull(d.customer)) }, [initial.id])
  useEffect(() => { if (initial.id && full?.notes !== undefined) setF((x) => ({ ...x, notes: full.notes, alt_mobile: full.alt_mobile ?? '', father_name: full.father_name ?? '', email: full.email ?? '', occupation: full.occupation ?? '', district: full.district ?? '', pin_code: full.pin_code ?? '', city: full.city ?? '' })) }, [full])
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value })
  const save = async () => {
    setBusy(true)
    const r = await run((confirmDuplicate) => call('customers:save', { ...f, id: initial.id, confirmDuplicate }))
    setBusy(false)
    if (r) { toast(initial.id ? 'Customer updated' : 'Customer added'); onSaved() }
  }
  return (
    <Modal title={initial.id ? `Edit ${initial.customer_code}` : 'Add Customer'} onClose={onClose} width="max-w-3xl"
      footer={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" disabled={busy} onClick={save}>Save Customer</button></>}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Customer name *"><input className="input" value={f.name} onChange={set('name')} autoFocus /></Field>
        <Field label="Mobile number *"><input className="input" value={f.mobile} onChange={set('mobile')} maxLength={13} /></Field>
        <Field label="Alternate mobile"><input className="input" value={f.alt_mobile} onChange={set('alt_mobile')} maxLength={13} /></Field>
        <Field label="Father / spouse name"><input className="input" value={f.father_name} onChange={set('father_name')} /></Field>
        <Field label="Email"><input className="input" value={f.email} onChange={set('email')} /></Field>
        <Field label="Occupation"><input className="input" value={f.occupation} onChange={set('occupation')} /></Field>
        <Field label="Address" span={2}><textarea className="input" rows={2} value={f.address} onChange={set('address')} /></Field>
        <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
        <Field label="District"><input className="input" value={f.district} onChange={set('district')} /></Field>
        <Field label="PIN code"><input className="input" value={f.pin_code} onChange={set('pin_code')} maxLength={6} inputMode="numeric" /></Field>
        <Field label="Aadhaar number" hint={initial.aadhaar_last4 ? `Stored: ${maskAadhaar(initial.aadhaar_last4)}. Leave blank to keep.` : 'Optional. Only the last 4 digits are stored.'}><input className="input" value={f.aadhaar} onChange={set('aadhaar')} maxLength={14} placeholder="12 digits" autoComplete="off" /></Field>
        <Field label="Registration date"><input type="date" className="input" value={f.registered_on} max={today()} onChange={set('registered_on')} /></Field>
        <Field label="Additional notes" span={2}><textarea className="input" rows={2} value={f.notes} onChange={set('notes')} /></Field>
      </div>
    </Modal>
  )
}

function Profile({ id, onClose, onAddVehicle }: { id: number; onClose: () => void; onAddVehicle: () => void }) {
  const { data: d } = useLoad(() => call('customers:get', { id }), [id])
  const [stmt, setStmt] = useState<any>(null)
  const open = async () => setStmt(await call('reports:customer', { id }))
  if (!d) return null
  const c = d.customer
  return (
    <Modal title={`${c.name} · ${c.customer_code}`} onClose={onClose} width="max-w-4xl"
      footer={<><button className="btn-ghost" onClick={onAddVehicle}><Plus size={15} /> Add Vehicle</button><button className="btn-ghost" onClick={open}><FileText size={15} /> Customer Statement</button><button className="btn-primary" onClick={onClose}>Close</button></>}>
      <div className="grid grid-cols-4 gap-3 mb-4">
        {[['Mobile', c.mobile], ['Aadhaar', maskAadhaar(c.aadhaar_last4)], ['Registered', fdate(c.registered_on)], ['Status', c.status]].map(([k, v]) => <div key={k}><div className="text-xs text-slate-500">{k}</div><div className="font-medium">{v}</div></div>)}
        <div className="col-span-4"><div className="text-xs text-slate-500">Address</div><div>{c.address || '—'}</div></div>
        {c.notes && <div className="col-span-4"><div className="text-xs text-slate-500">Notes</div><div>{c.notes}</div></div>}
      </div>
      <div className="grid grid-cols-4 gap-3 mb-4">
        {[['Finance amount', d.totals.finance], ['Total payable', d.totals.payable], ['Total paid', d.totals.paid], ['Outstanding', d.totals.outstanding]].map(([k, v]) => <div key={k as string} className="rounded-lg bg-slate-50 border border-slate-200 p-3"><div className="text-xs text-slate-500">{k}</div><div className="font-bold">{fmt(v as number)}</div></div>)}
      </div>
      <h4 className="font-semibold mb-2">Vehicles & finance</h4>
      <table className="w-full mb-4"><thead><tr>{['Vehicle', 'Finance', 'EMI', 'Paid / Pending', 'Outstanding', 'Status'].map((h) => <Th key={h} h={h} />)}</tr></thead>
        <tbody>{d.vehicles.map((v: any) => <tr key={v.agreement_id ?? v.vehicle_id}><td className="td"><b>{v.reg_no}</b><div className="text-xs text-slate-500">{v.make_model}{v.agreement_no ? ' · ' + v.agreement_no : ''}</div></td><td className="td num">{fmt(v.finance_amount)}<div className="text-xs text-slate-500">Payable {fmt(v.total_payable)}</div></td><td className="td num">{fmt(v.emi_amount)} × {v.emi_count}</td><td className="td">{v.emis_paid} / {v.emis_pending}</td><td className="td num font-semibold">{fmt(v.outstanding)}</td><td className="td"><Badge s={v.vehicle_status === 'archived' ? 'archived' : v.finance_status} /></td></tr>)}
          {!d.vehicles.length && <tr><td colSpan={6}><Empty text="No vehicles linked yet" /></td></tr>}</tbody></table>
      <h4 className="font-semibold mb-2">EMI payment history</h4>
      <table className="w-full"><thead><tr>{['Date', 'Receipt', 'Vehicle', 'Mode', 'Amount', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
        <tbody>{d.payments.map((p: any) => <tr key={p.id}><td className="td">{fdate(p.payment_date)}</td><td className="td">{p.receipt_no}</td><td className="td">{p.reg_no}</td><td className="td">{p.mode}</td><td className="td num font-semibold">{fmt(p.amount)}</td><td className="td">{p.status === 'void' && <Badge s="void" />}</td></tr>)}
          {!d.payments.length && <tr><td colSpan={6}><Empty text="No payments yet" /></td></tr>}</tbody></table>
      {stmt && <DocModal title="Customer Statement" onClose={() => setStmt(null)} render={() => <CustomerDoc d={stmt} />} makePdf={() => customerPdf(stmt)} fileName={`statement-${c.customer_code}.pdf`} />}
    </Modal>
  )
}
