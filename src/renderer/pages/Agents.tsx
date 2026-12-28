import { useEffect, useState } from 'react'
import { Plus, Eye, Pencil, Power } from 'lucide-react'
import { call, fmt } from '../api'
import { Badge, Empty, Field, Modal, PageHeader, SearchBox, useAction, useDebounced, useLoad, useUI, Th } from '../ui'

export default function Agents() {
  const { params, refresh, toast } = useUI()
  const [search, setSearch] = useState('')
  const [inactive, setInactive] = useState(false)
  const q = useDebounced(search)
  const { data: rows } = useLoad(() => call<any[]>('agents:list', { search: q, includeInactive: inactive }), [q, inactive])
  const [edit, setEdit] = useState<any | null>(null)
  const [view, setView] = useState<number | null>(null)
  useEffect(() => { if (params?.add) setEdit({}) }, [params])
  const toggle = async (a: any) => { try { await call('agents:setStatus', { id: a.id, active: a.status !== 'active' }); toast(a.status === 'active' ? 'Agent deactivated' : 'Agent activated'); refresh() } catch (e: any) { toast(e.message, 'err') } }
  return (
    <div>
      <PageHeader title="Agents" subtitle="Agent master and agent-wise agreements" actions={<button className="btn-primary" onClick={() => setEdit({})}><Plus size={15} /> Add Agent</button>} />
      <div className="flex items-center gap-4 mb-3">
        <SearchBox value={search} onChange={setSearch} placeholder="Search name, mobile, ID or city" />
        <label className="flex items-center gap-2 text-slate-600"><input type="checkbox" checked={inactive} onChange={(e) => setInactive(e.target.checked)} /> Show inactive</label>
      </div>
      <div className="card overflow-hidden">
        <table className="w-full"><thead><tr>{['ID', 'Name', 'Type', 'Mobile', 'City', 'Agreements', 'Status', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
          <tbody>{rows?.map((a) => (
            <tr key={a.id} className="hover:bg-slate-50"><td className="td font-mono text-xs">{a.agent_code}</td><td className="td font-medium">{a.name}</td><td className="td">{a.agent_type}</td><td className="td">{a.mobile}</td><td className="td">{a.city || '—'}</td><td className="td">{a.agreements}</td>
              <td className="td"><Badge s={a.status === 'active' ? 'Active' : 'archived'} /></td>
              <td className="td text-right whitespace-nowrap"><button className="btn-ghost btn-sm mr-1" onClick={() => setView(a.id)}><Eye size={13} /> Agreements</button><button className="btn-ghost btn-sm mr-1" onClick={() => setEdit(a)}><Pencil size={13} /></button><button className="btn-ghost btn-sm" onClick={() => toggle(a)}><Power size={13} /> {a.status === 'active' ? 'Deactivate' : 'Activate'}</button></td></tr>))}</tbody></table>
        {rows && !rows.length && <Empty text="No agents yet. Add an agent to link agreements to them." />}
      </div>
      {edit && <AgentForm initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
      {view && <AgentView id={view} onClose={() => setView(null)} />}
    </div>
  )
}

function AgentForm({ initial, onClose, onSaved }: { initial: any; onClose: () => void; onSaved: () => void }) {
  const run = useAction()
  const { toast } = useUI()
  const [f, setF] = useState<any>({ name: initial.name ?? '', agent_type: initial.agent_type ?? 'Agent', mobile: initial.mobile ?? '', alt_contact: initial.alt_contact ?? '', email: initial.email ?? '', address: initial.address ?? '', city: initial.city ?? '', district: initial.district ?? '', pin_code: initial.pin_code ?? '', notes: initial.notes ?? '' })
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value })
  const save = async () => { const r = await run((confirmDuplicate) => call('agents:save', { ...f, id: initial.id, confirmDuplicate })); if (r) { toast(initial.id ? 'Agent updated' : 'Agent added'); onSaved() } }
  return (
    <Modal title={initial.id ? `Edit ${initial.agent_code}` : 'Add Agent'} onClose={onClose} width="max-w-3xl" footer={<><button className="btn-ghost" onClick={onClose}>Cancel</button><button className="btn-primary" onClick={save}>Save Agent</button></>}>
      <div className="grid grid-cols-3 gap-4">
        <Field label="Agent name *"><input className="input" value={f.name} onChange={set('name')} autoFocus /></Field>
        <Field label="Agent type"><input className="input" list="agent-types" value={f.agent_type} onChange={set('agent_type')} /><datalist id="agent-types">{['Agent', 'Dealer', 'Broker', 'Sub-agent', 'Direct'].map((t) => <option key={t} value={t} />)}</datalist></Field>
        <Field label="Mobile number *"><input className="input" value={f.mobile} onChange={set('mobile')} maxLength={13} /></Field>
        <Field label="Alternate contact"><input className="input" value={f.alt_contact} onChange={set('alt_contact')} /></Field>
        <Field label="Email" span={2}><input className="input" value={f.email} onChange={set('email')} /></Field>
        <Field label="Address" span={3}><input className="input" value={f.address} onChange={set('address')} /></Field>
        <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
        <Field label="District"><input className="input" value={f.district} onChange={set('district')} /></Field>
        <Field label="PIN code"><input className="input" value={f.pin_code} onChange={set('pin_code')} maxLength={6} inputMode="numeric" /></Field>
        <Field label="Notes" span={3}><textarea className="input" rows={2} value={f.notes} onChange={set('notes')} /></Field>
      </div>
    </Modal>
  )
}

function AgentView({ id, onClose }: { id: number; onClose: () => void }) {
  const { data: d } = useLoad(() => call('agents:get', { id }), [id])
  if (!d) return null
  const rows = d.agreements.filter((r: any) => r.agreement_id)
  const sum = (k: string) => rows.reduce((s: number, r: any) => s + (r[k] ?? 0), 0)
  return (
    <Modal title={`${d.agent.name} · ${d.agent.agent_code}`} onClose={onClose} width="max-w-4xl" footer={<button className="btn-primary" onClick={onClose}>Close</button>}>
      <div className="grid grid-cols-4 gap-3 mb-4">
        {[['Agreements', String(rows.length)], ['Finance issued', fmt(sum('finance_amount'))], ['Collected', fmt(sum('paid'))], ['Outstanding', fmt(sum('outstanding'))]].map(([k, v]) => <div key={k} className="rounded-lg bg-slate-50 border border-slate-200 p-3"><div className="text-xs text-slate-500">{k}</div><div className="font-bold">{v}</div></div>)}
      </div>
      <table className="w-full"><thead><tr>{['Agreement', 'Customer', 'Vehicle', 'Finance', 'Paid', 'Outstanding', 'Status'].map((h) => <Th key={h} h={h} />)}</tr></thead>
        <tbody>{rows.map((r: any) => <tr key={r.agreement_id}><td className="td">{r.agreement_no}</td><td className="td">{r.customer_name}</td><td className="td">{r.reg_no}</td><td className="td num">{fmt(r.finance_amount)}</td><td className="td num">{fmt(r.paid)}</td><td className="td num font-semibold">{fmt(r.outstanding)}</td><td className="td"><Badge s={r.finance_status} /></td></tr>)}
          {!rows.length && <tr><td colSpan={7}><Empty text="No agreements linked to this agent yet" /></td></tr>}</tbody></table>
    </Modal>
  )
}
