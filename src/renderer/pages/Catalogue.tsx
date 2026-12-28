import { useEffect, useState } from 'react'
import { Plus, Pencil, Power } from 'lucide-react'
import { call } from '../api'
import { Badge, Empty, Field, Modal, PageHeader, SearchBox, useAction, useDebounced, useLoad, useUI, Th } from '../ui'

const CATS = ['Two Wheeler', 'Car', 'Commercial', 'Other']
const FUELS = ['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid', 'LPG']

export default function Catalogue() {
  const { refresh, toast, params } = useUI()
  const [search, setSearch] = useState('')
  const [cat, setCat] = useState('')
  const [inactive, setInactive] = useState(false)
  const q = useDebounced(search)
  const { data: rows } = useLoad(() => call<any[]>('catalogue:list', { search: q, category: cat || undefined, includeInactive: inactive }), [q, cat, inactive])
  const [edit, setEdit] = useState<any | null>(null)
  useEffect(() => { if (params?.add) setEdit({}) }, [params])
  const toggle = async (c: any) => { try { await call('catalogue:setStatus', { id: c.id, active: c.status !== 'active' }); refresh() } catch (e: any) { toast(e.message, 'err') } }
  return (
    <div>
      <PageHeader title="Vehicle Catalogue" subtitle="Reusable vehicle models, separate from individual registrations" actions={<button className="btn-primary" onClick={() => setEdit({})}><Plus size={15} /> Add Model</button>} />
      <div className="flex items-center gap-3 mb-3">
        <SearchBox value={search} onChange={setSearch} placeholder="Search manufacturer or model" />
        <select className="input w-44" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All categories</option>{CATS.map((c) => <option key={c}>{c}</option>)}</select>
        <label className="flex items-center gap-2 text-slate-600"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Show inactive</label>
      </div>
      <div className="card overflow-hidden">
        <table className="w-full"><thead><tr>{['Manufacturer', 'Model / variant', 'Category', 'Type', 'Year', 'Fuel', 'Engine', 'Seats', 'Body', 'Vehicles', 'Status', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
          <tbody>{rows?.map((c) => (
            <tr key={c.id} className="hover:bg-slate-50"><td className="td font-medium">{c.manufacturer}</td><td className="td">{c.model} {c.variant}</td><td className="td">{c.category}</td><td className="td">{c.vehicle_type || '—'}</td><td className="td">{c.mfg_year ?? '—'}</td><td className="td">{c.fuel_type || '—'}</td><td className="td">{c.engine_cc ? c.engine_cc + ' cc' : '—'}</td><td className="td">{c.seating_capacity ?? '—'}</td><td className="td">{c.body_type || '—'}</td><td className="td">{c.vehicles}</td><td className="td"><Badge s={c.status === 'active' ? 'Active' : 'archived'} /></td>
              <td className="td text-right whitespace-nowrap"><button className="btn-ghost btn-sm mr-1" onClick={() => setEdit(c)}><Pencil size={13} /></button><button className="btn-ghost btn-sm" onClick={() => toggle(c)}><Power size={13} /></button></td></tr>))}</tbody></table>
        {rows && !rows.length && <Empty text="No catalogue entries yet. Add models you finance often (e.g. Honda Activa, Maruti Swift, Tata Ace)." />}
      </div>
      {edit && <CatForm initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
    </div>
  )
}

function CatForm({ initial, onClose, onSaved }: { initial: any; onClose: () => void; onSaved: () => void }) {
  const run = useAction()
  const { toast } = useUI()
  const [f, setF] = useState<any>({ manufacturer: initial.manufacturer ?? '', model: initial.model ?? '', variant: initial.variant ?? '', category: initial.category ?? 'Two Wheeler', vehicle_type: initial.vehicle_type ?? '', mfg_year: initial.mfg_year ?? '', fuel_type: initial.fuel_type ?? '', engine_cc: initial.engine_cc ?? '', seating_capacity: initial.seating_capacity ?? '', body_type: initial.body_type ?? '', specs: initial.specs ?? '' })
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value })
  const num = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value.replace(/\D/g, '') })
  const save = async () => { const r = await run(() => call('catalogue:save', { ...f, id: initial.id, mfg_year: f.mfg_year === '' ? null : Number(f.mfg_year), engine_cc: f.engine_cc === '' ? null : Number(f.engine_cc), seating_capacity: f.seating_capacity === '' ? null : Number(f.seating_capacity) })); if (r) { toast('Catalogue saved'); onSaved() } }
  return (
    <Modal title={initial.id ? 'Edit Model' : 'Add Model'} onClose={onClose} width="max-w-3xl" footer={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Save</button></>}>
      <div className="grid grid-cols-3 gap-4">
        <Field label="Manufacturer *"><input className="input" value={f.manufacturer} onChange={set('manufacturer')} autoFocus /></Field>
        <Field label="Model *"><input className="input" value={f.model} onChange={set('model')} /></Field>
        <Field label="Variant"><input className="input" value={f.variant} onChange={set('variant')} /></Field>
        <Field label="Vehicle category *"><select className="input" value={f.category} onChange={set('category')}>{CATS.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Vehicle type" hint="e.g. Scooter, Motorcycle, Hatchback, SUV, Truck"><input className="input" value={f.vehicle_type} onChange={set('vehicle_type')} /></Field>
        <Field label="Manufacturing year"><input className="input" inputMode="numeric" maxLength={4} value={f.mfg_year} onChange={num('mfg_year')} /></Field>
        <Field label="Fuel type"><input className="input" list="fuels" value={f.fuel_type} onChange={set('fuel_type')} /><datalist id="fuels">{FUELS.map((x) => <option key={x} value={x} />)}</datalist></Field>
        <Field label="Engine capacity (cc)"><input className="input" inputMode="numeric" value={f.engine_cc} onChange={num('engine_cc')} /></Field>
        <Field label="Seating capacity"><input className="input" inputMode="numeric" value={f.seating_capacity} onChange={num('seating_capacity')} /></Field>
        <Field label="Body type"><input className="input" value={f.body_type} onChange={set('body_type')} /></Field>
        <Field label="Other specifications" span={2}><input className="input" value={f.specs} onChange={set('specs')} placeholder="Payload, axle, GVW, mileage, etc." /></Field>
      </div>
    </Modal>
  )
}
