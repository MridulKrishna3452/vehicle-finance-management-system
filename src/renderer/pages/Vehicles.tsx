import React, { useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { call, fdate, fmt, fromPaise, maskAadhaar, today, toPaise } from '../api'
import { Badge, Empty, Field, Modal, MoneyInput, PageHeader, SearchBox, useAction, useDebounced, useLoad, useUI, Th } from '../ui'
import { SearchSelect, type Opt } from '../SearchSelect'
import { RC_OWNER_MSG, VEHICLE_FORM_CATEGORIES, stripRcOwner, toVehicleId, validateDateRange, validateRcOwner, validateRcWith, validateVehicleId } from '../../shared/validate'
import { rememberAgreement } from './AgreementDetails'

/** how a customer is told apart in the Hirer / Guarantor lists: masked Aadhaar, mobile, father's name */
const custSub = (c: any) => [c.aadhaar_last4 ? 'Aadhaar ' + maskAadhaar(c.aadhaar_last4) : 'No Aadhaar on file', c.mobile, c.father_name && 'Father: ' + c.father_name].filter(Boolean).join(' · ')
const custOpt = (c: any): Opt => ({ id: String(c.id), label: c.name, sub: custSub(c) })
/** file number label, e.g. MK 0001 */
export const fileNoLabel = (n: number | null | undefined) => (n == null ? '' : 'MK ' + String(n).padStart(4, '0'))
const ALL: Opt = { id: '', label: 'All Customers' }

const rowKey = (v: any) => (v.agreement_id ? 'a' + v.agreement_id : 'v' + v.vehicle_id)
const fileText = (v: any) => (v.file_no != null ? fileNoLabel(v.file_no) : v.agreement_no ?? '')
// table cells for this screen (design-system classes)
const TH = 'th sticky top-0 z-[1]'
const TD = 'td whitespace-nowrap'

/** Finance Agreement (navigation): the agreement list with its customer / financier filters and search.
 *  The selected agreement's full record is shown in Agreement Listing and on the Dashboard (shared component). */
export default function Vehicles() {
  const { params, refresh } = useUI()
  const [search, setSearch] = useState('')
  const [cust, setCust] = useState<Opt>(ALL)
  const [agentId, setAgentId] = useState('')
  const q = useDebounced(search)
  const { data: rows } = useLoad(() => call<any[]>('vehicles:list', { search: q, customerId: cust.id ? Number(cust.id) : undefined, agentId: agentId && agentId !== 'direct' ? Number(agentId) : undefined }), [q, cust.id, agentId])
  const { data: financiers } = useLoad(() => call<any[]>('agents:list', {}), [])
  const shown = agentId === 'direct' ? rows?.filter((r) => r.agreement_id && !r.agent_id) : rows
  const [edit, setEdit] = useState<any | null>(null)
  const [selKey, setSelKey] = useState<string | null>(params?.agreement_id ? 'a' + params.agreement_id : null)
  useEffect(() => { if (params?.add) setEdit({ customer_id: params.customer_id }) }, [params])
  const searchCust = async (s: string) => [...(s ? [] : [ALL]), ...(await call<any[]>('customers:list', { search: s })).map(custOpt)]
  // keep the selection while it is still in the list; otherwise select the first row
  useEffect(() => { if (shown && !shown.some((r) => rowKey(r) === selKey)) setSelKey(shown[0] ? rowKey(shown[0]) : null) }, [shown])
  const sel = shown?.find((r) => rowKey(r) === selKey) ?? null
  // the selected agreement is remembered, so Agreement Listing and the Dashboard open on it
  useEffect(() => { if (sel?.agreement_id) rememberAgreement(sel.agreement_id) }, [sel?.agreement_id])
  const tbody = useRef<HTMLTableSectionElement>(null)
  // opened for one agreement (global search, dashboard): bring its row into view
  useEffect(() => { if (params?.agreement_id && shown) { const i = shown.findIndex((r) => r.agreement_id === params.agreement_id); (tbody.current?.children[i] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' }) } }, [shown === undefined])
  const move = (d: number) => {
    if (!shown?.length) return
    const i = Math.max(0, Math.min(shown.length - 1, shown.findIndex((r) => rowKey(r) === selKey) + d))
    setSelKey(rowKey(shown[i])); (tbody.current?.children[i] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest' })
  }
  const agreements = shown?.filter((r) => r.agreement_id).length ?? 0
  return (
    <div className="flex flex-col h-full min-h-[480px]">
      <PageHeader title="New Agreement" subtitle="All finance agreements. Double-click one to edit it; its full record opens in Agreement Listing."
        actions={<button className="btn-primary" onClick={() => setEdit({ customer_id: cust.id || undefined })}><Plus size={15} /> Add Vehicle & Finance</button>} />

      <div className="flex items-center gap-2.5 mb-3 shrink-0 flex-wrap">
        <div className="w-64 shrink-0"><SearchSelect id="al-customer" value={cust.id} selected={cust} search={searchCust} placeholder="All Customers" emptyText="No customer matches"
          onChange={(_, o) => setCust(o ?? ALL)} /></div>
        <select id="al-financier" className="input w-52 shrink-0" value={agentId} onChange={(e) => setAgentId(e.target.value)} aria-label="Financier">
          <option value="">All financiers</option><option value="direct">Direct (no financier)</option>{financiers?.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        <SearchBox value={search} onChange={setSearch} placeholder="File no., customer name, registration…" />
        <span className="ml-auto text-[12.5px] text-slate-500 whitespace-nowrap">{agreements} agreement{agreements === 1 ? '' : 's'}{cust.id ? ` for ${cust.label}` : ''}</span>
      </div>

      {/* agreement list (fills the screen) */}
      <div className="card overflow-auto flex-1 min-h-[240px] outline-none focus-visible:ring-2 focus-visible:ring-brand-500/30" tabIndex={0} aria-label="Agreements"
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); move(1) } if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) } if (e.key === 'Enter' && sel) setEdit(sel) }}>
        <table className="w-full border-collapse" id="al-table">
          <thead><tr>{['Hirer Name', 'Reg. No.', 'Make & Model', 'Chassis No.', 'Engine No.', 'File No.', 'Folio No.', 'Financier', 'Agr. Date', 'Status'].map((h) => <th key={h} className={TH}>{h}</th>)}</tr></thead>
          <tbody ref={tbody}>{shown?.map((v) => {
            const on = rowKey(v) === selKey
            return (
              <tr key={rowKey(v)} onClick={() => setSelKey(rowKey(v))} onDoubleClick={() => setEdit(v)} aria-selected={on} title="Double-click to edit"
                className={`cursor-default ${on ? 'row-sel' : ''}`}>
                <td className={TD + ' font-medium'}>{v.customer_name}</td>
                <td className={TD + ' font-mono text-[12.5px]'}>{v.reg_no}</td>
                <td className={TD + ' text-slate-600'}>{v.make_model}</td>
                <td className={TD + ' font-mono text-[12.5px] text-slate-600'}>{v.chassis_no || ''}</td>
                <td className={TD + ' font-mono text-[12.5px] text-slate-600'}>{v.engine_no || ''}</td>
                <td className={TD + ' font-mono text-[12.5px] font-semibold text-brand-700'}>{v.agreement_id ? fileText(v) : <span className="font-sans font-normal text-slate-400">No agreement</span>}</td>
                <td className={TD} />
                <td className={TD}>{v.agent_name || (v.agreement_id ? <span className="text-slate-500">Direct</span> : '')}</td>
                <td className={TD}>{v.agreement_id ? fdate(v.agreement_date) : ''}</td>
                <td className={TD}>{v.agreement_id ? <Badge s={v.finance_status} /> : ''}</td>
              </tr>)
          })}</tbody>
        </table>
        {shown && !shown.length && <Empty text={cust.id ? `No agreements for ${cust.label}.` : 'No agreements found. Add a customer first, then use Add Vehicle & Finance.'} />}
      </div>

      {edit && <VehicleForm initial={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); refresh() }} />}
    </div>
  )
}

/** subsection heading with a divider, as used in the Masters forms */
const Sub = ({ t, span = 3 }: { t: string; span?: number }) => (
  <div className="flex items-center gap-2 pt-1" style={{ gridColumn: `span ${span} / span ${span}` }}>
    <span className="text-[11px] font-bold uppercase tracking-wider text-brand-700">{t}</span><span className="h-px flex-1 bg-slate-200" />
  </div>
)
export const RTO_DATES: [string, string][] = [['insurance', 'Insurance'], ['pollution', 'Pollution'], ['tax', 'Tax'], ['permit', 'Permit']]
type Tab = 'main' | 'vehicle' | 'rto' | 'finance' | 'accounts'
const TAB_OF: Record<string, Tab> = {
  hirer: 'main', guarantor: 'main', financier: 'main',
  reg_no: 'vehicle', make: 'vehicle', model: 'vehicle', vehicle_type: 'vehicle', chassis_no: 'vehicle', engine_no: 'vehicle', colour: 'vehicle', registration_date: 'vehicle',
  rc_owner: 'rto', rc_with: 'rto', insurance_to: 'rto', pollution_to: 'rto', tax_to: 'rto', permit_to: 'rto',
  agreement_date: 'finance', finance_amount: 'finance', emi_amount: 'finance', emi_count: 'finance', start_date: 'finance', total: 'finance', disb: 'accounts', bank: 'accounts',
}
const CATEGORIES = VEHICLE_FORM_CATEGORIES as readonly string[]
/** older vehicles kept only the combined "make & model": offer its first word as Make and the rest as Model (the user confirms on save) */
const splitMakeModel = (s: string) => { const t = (s ?? '').trim(); const i = t.indexOf(' '); return i < 0 ? [t, ''] : [t.slice(0, i), t.slice(i + 1).trim()] }

export function VehicleForm({ initial, onClose, onSaved }: { initial: any; onClose: () => void; onSaved: () => void }) {
  const run = useAction()
  const { toast } = useUI()
  const { data: customers } = useLoad(() => call<any[]>('customers:list', {}), [])
  const { data: banks } = useLoad(() => call<any[]>('bank:list', {}), [])
  const editingVehicle = !!initial.vehicle_id
  const editingAgr = !!initial.agreement_id && initial.finance_status !== 'Closed'
  const [tab, setTab] = useState<Tab>('main')
  // every vehicle goes through the finance agreement; only a vehicle whose agreement is already Closed is edited on its own
  const withAgr = editingAgr || !initial.agreement_id
  const [locked, setLocked] = useState(false)
  const [full, setFull] = useState<any>(null)
  const [errs, setErrs] = useState<Record<string, string>>({})
  const clearErr = (k: string) => setErrs((e) => { if (!e[k]) return e; const n = { ...e }; delete n[k]; return n })

  // ----- Main: File Number (preview only: the number is taken when the agreement is saved), Hirer, Guarantor, Financier
  const [fileNext, setFileNext] = useState<number | null>(null)
  const [hirerSel, setHirerSel] = useState<Opt | null>(initial.customer_id && initial.customer_name ? { id: String(initial.customer_id), label: initial.customer_name, sub: custSub({ aadhaar_last4: initial.customer_aadhaar_last4, mobile: initial.customer_mobile }) } : null)
  const [guarSel, setGuarSel] = useState<Opt | null>(editingAgr && initial.guarantor_customer_id ? { id: String(initial.guarantor_customer_id), label: initial.guarantor_customer_name, sub: custSub({ aadhaar_last4: initial.guarantor_aadhaar_last4, mobile: initial.guarantor_customer_mobile }) } : null)
  const [finSel, setFinSel] = useState<Opt | null>(editingAgr && initial.agent_id ? { id: String(initial.agent_id), label: initial.agent_name } : null)
  useEffect(() => { if (!editingAgr) call<any>('agreements:nextFileNo').then((s) => setFileNext(s.file_no_next)).catch(() => setFileNext(null)) }, [])
  useEffect(() => { // Hirer passed in by id only (e.g. from a customer): show who it is
    if (!hirerSel && initial.customer_id && customers) { const c = customers.find((x) => String(x.id) === String(initial.customer_id)); if (c) setHirerSel(custOpt(c)) }
  }, [customers])
  const searchCustomers = (exclude: string) => async (q: string) => (await call<any[]>('customers:list', { search: q })).filter((c) => String(c.id) !== exclude).map(custOpt)
  const searchFinanciers = async (q: string) => (await call<any[]>('agents:list', { search: q })).map((x) => ({ id: String(x.id), label: x.name, sub: [x.company, x.mobile, x.address?.split('\n')[0]].filter(Boolean).join(' · ') }))
  const fileText = editingAgr ? (initial.file_no != null ? fileNoLabel(initial.file_no) : '') : fileNoLabel(fileNext)

  // ----- Vehicle + RTO / Insurance (stored on the vehicle; RTO fields optional)
  const [v, setV] = useState<any>(() => {
    const [m0, m1] = initial.make ? [initial.make, initial.model ?? ''] : splitMakeModel(initial.make_model ?? '')
    const o: any = {
      customer_id: initial.customer_id ?? '', reg_no: initial.reg_no ?? '', make: m0, model: m1,
      vehicle_type: CATEGORIES.includes(initial.vehicle_type) ? initial.vehicle_type : '',
      chassis_no: initial.chassis_no ?? '', engine_no: initial.engine_no ?? '', registration_date: initial.registration_date ?? '', colour: initial.colour ?? '',
      rc_owner: initial.rc_owner ?? '', rc_endorsed: initial.rc_endorsed ?? '', rc_with: initial.rc_with ?? '', rc_details: initial.rc_details ?? '',
    }
    for (const [k] of RTO_DATES) { o[k + '_from'] = initial[k + '_from'] ?? ''; o[k + '_to'] = initial[k + '_to'] ?? '' }
    return o
  })
  const setVF = (k: string) => (e: any) => { setV((x: any) => ({ ...x, [k]: e.target.value })); clearErr(k) }
  // Chassis / engine number, RC owner name, RC with and the four from / expiry pairs are checked as they are typed and
  // again on Save (and by the backend). A value saved before these rules that is left unchanged is not flagged, so
  // older records can still be edited; a new or changed value must follow the rules.
  const kept = (k: string, val: string) => !!initial.vehicle_id && val === (initial[k] ?? '')
  const fieldProblem = (k: string, val: string): string | null => {
    if (kept(k, val)) return null
    if (k === 'chassis_no') return validateVehicleId(val, { label: 'Chassis number' })
    if (k === 'engine_no') return validateVehicleId(val, { label: 'Engine number' })
    if (k === 'rc_owner') return validateRcOwner(val)
    if (k === 'rc_with') return validateRcWith(val, { label: 'RC with' })
    return null
  }
  const setErrTo = (k: string, msg: string | null) => setErrs((x) => { const n = { ...x }; if (msg) n[k] = msg; else delete n[k]; return n })
  /** typed into a checked field: chassis / engine numbers are uppercased, then the value is checked at once */
  const setChecked = (k: string) => (e: any) => {
    const val = k === 'chassis_no' || k === 'engine_no' ? toVehicleId(e.target.value) : e.target.value
    setV((x: any) => ({ ...x, [k]: val })); setErrTo(k, fieldProblem(k, val))
  }
  /** RC owner name: letters and spaces only. Anything else typed or pasted never reaches the field: it is dropped,
   *  the caret stays where it was, and the warning is shown. */
  const setRcOwner = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = e.target, raw = el.value, clean = stripRcOwner(raw)
    if (clean === raw) { setV((x: any) => ({ ...x, rc_owner: raw })); setErrTo('rc_owner', fieldProblem('rc_owner', raw)); return }
    const before = raw.slice(0, el.selectionStart ?? raw.length) // text left of the caret, invalid characters included
    const caret = stripRcOwner(before).length
    setV((x: any) => ({ ...x, rc_owner: clean })); setErrTo('rc_owner', RC_OWNER_MSG)
    requestAnimationFrame(() => { if (document.activeElement === el) el.setSelectionRange(caret, caret) })
  }
  /** a from / expiry pair: changing either date re-checks the pair (the message sits beside the expiry date) */
  const setDate = (k: string, label: string, side: 'from' | 'to') => (e: any) => {
    const n = { ...v, [`${k}_${side}`]: e.target.value }
    setV(n); setErrTo(k + '_to', validateDateRange(n[k + '_from'], n[k + '_to'], label))
  }

  // ----- New Finance Agreement: Finance Amount, EMI Amount, EMI Duration → Total Payable = EMI Amount × EMI Duration
  const a0 = editingAgr ? initial : {}
  const [a, setA] = useState<any>({
    agreement_date: a0.agreement_date ?? today(), finance_amount: fromPaise(a0.finance_amount), emi_amount: fromPaise(a0.emi_amount), emi_count: String(a0.emi_count ?? ''),
    start_date: a0.start_date ?? today(), notes: a0.agreement_notes ?? '', agent_id: a0.agent_id ? String(a0.agent_id) : '', guarantor_customer_id: a0.guarantor_customer_id ? String(a0.guarantor_customer_id) : '',
  })
  const setAF = (k: string) => (e: any) => { setA((x: any) => ({ ...x, [k]: e.target.value })); clearErr(k); if (k === 'emi_amount' || k === 'emi_count') clearErr('total') }
  const setAM = (k: string) => (val: string) => { setA((x: any) => ({ ...x, [k]: val })); clearErr(k); clearErr('total') }
  const fa = toPaise(a.finance_amount || ''), emi = toPaise(a.emi_amount || ''), months = Number(a.emi_count)
  // an existing agreement whose EMI amount and duration are unchanged keeps its agreed total (its final EMI may differ)
  const sameTerms = editingAgr && emi === initial.emi_amount && months === initial.emi_count
  const total = emi != null && emi > 0 && Number.isInteger(months) && months > 0 ? (sameTerms ? initial.total_payable : emi * months) : null
  const termsChanged = editingAgr && (fa !== initial.finance_amount || total !== initial.total_payable || emi !== initial.emi_amount || months !== initial.emi_count || a.start_date !== initial.start_date || a.agreement_date !== initial.agreement_date)

  // ----- Accounts: where the finance money goes out from (one accounting entry, made when the agreement is saved)
  const [disb, setDisb] = useState<'' | 'cash' | 'bank' | 'suspense'>('')
  const [bankId, setBankId] = useState('')
  const needsDisb = withAgr && (!editingAgr || (!!full && !locked && termsChanged))
  const activeBanks = (banks ?? []).filter((b) => b.status !== 'inactive')

  useEffect(() => {
    if (editingAgr) call('vehicles:get', { agreement_id: initial.agreement_id }).then((d) => { setFull(d); setLocked(d.has_payments || !!d.cutover_date) })
  }, [])

  // ----- validation: Main and Vehicle are checked before moving on, everything again on Save (and by the backend)
  const checkMain = (e: Record<string, string>) => {
    if (!v.customer_id) e.hirer = 'Hirer is required. Search by Aadhaar number or name and select a customer.'
    if (withAgr) {
      if (!a.guarantor_customer_id) e.guarantor = 'Guarantor is required. Select a customer from Customer Master.'
      else if (a.guarantor_customer_id === String(v.customer_id)) e.guarantor = 'The Hirer cannot also be the Guarantor. Select a different customer.'
      if (!a.agent_id) e.financier = 'Financier is required. Select a financier from Financier Master.'
    }
  }
  const checkVehicle = (e: Record<string, string>) => {
    if (!v.reg_no.trim()) e.reg_no = 'Registration number is required.'
    if (!v.make.trim()) e.make = 'Make is required.'
    if (!v.model.trim()) e.model = 'Model is required.'
    if (!CATEGORIES.includes(v.vehicle_type)) e.vehicle_type = 'Choose the vehicle category.'
    if (!v.chassis_no.trim()) e.chassis_no = 'Chassis number is required.'
    else { const p = fieldProblem('chassis_no', v.chassis_no); if (p) e.chassis_no = p }
    if (!v.engine_no.trim()) e.engine_no = 'Engine number is required.'
    else { const p = fieldProblem('engine_no', v.engine_no); if (p) e.engine_no = p }
    if (!v.colour.trim()) e.colour = 'Colour is required.'
    if (!v.registration_date) e.registration_date = 'Registration date is required.'
    else if (v.registration_date > today()) e.registration_date = 'Registration date cannot be in the future.'
  }
  const checkRto = (e: Record<string, string>) => {
    for (const k of ['rc_owner', 'rc_with']) { const p = fieldProblem(k, v[k]); if (p) e[k] = p }
    for (const [k, label] of RTO_DATES) { const p = validateDateRange(v[k + '_from'], v[k + '_to'], label); if (p) e[k + '_to'] = p }
  }
  const report = (e: Record<string, string>) => {
    const keys = Object.keys(e)
    if (!keys.length) return true
    setErrs((x) => ({ ...x, ...e })); setTab(TAB_OF[keys[0]])
    toast(keys.length === 1 ? e[keys[0]] : `${e[keys[0]]} (${keys.length} fields need attention)`, 'err')
    return false
  }

  const save = async () => {
    const e: Record<string, string> = {}
    checkMain(e); checkVehicle(e); checkRto(e)
    if (withAgr) {
      if (!a.agreement_date) e.agreement_date = 'Agreement date is required.'
      if (fa == null || fa <= 0) e.finance_amount = 'Enter the finance amount.'
      if (emi == null || emi <= 0) e.emi_amount = 'Enter the EMI amount.'
      if (!Number.isInteger(months) || months < 1 || months > 360) e.emi_count = 'Enter the EMI duration in months (1 to 360).'
      if (!a.start_date) e.start_date = 'EMI start date is required.'
      if (total != null && fa != null && fa > 0 && total < fa) e.total = 'Total payable (EMI amount × EMI duration) cannot be less than the finance amount.'
      if (needsDisb && !disb) e.disb = 'Choose where the finance amount was paid from: Cash, Bank or Not recorded.'
      if (needsDisb && disb === 'bank' && !bankId) e.bank = 'Choose the bank account the finance amount was paid from.'
    }
    setErrs(e)
    if (!report(e)) return
    const payload: any = {
      id: initial.vehicle_id, workflow: 'add_vehicle_finance', ...v, make: v.make.trim(), model: v.model.trim(), customer_id: Number(v.customer_id),
      catalogue_id: initial.catalogue_id ?? null, registration_date: v.registration_date,
    }
    if (withAgr) payload.agreement = {
      id: editingAgr ? initial.agreement_id : undefined, agreement_date: a.agreement_date, agent_id: Number(a.agent_id),
      guarantor_customer_id: Number(a.guarantor_customer_id),
      finance_amount: fa, emi_amount: emi, emi_count: months, total_payable: total, start_date: a.start_date, notes: a.notes,
      disbursed_from: needsDisb ? (disb === 'bank' ? `bank:${bankId}` : disb) : undefined,
    }
    const r: any = await run(() => call('vehicles:save', payload))
    if (r) {
      toast(editingAgr || editingVehicle ? 'Saved' : `${r.file_no ? fileNoLabel(r.file_no) + ' — ' : ''}Vehicle, agreement and EMI schedule created`)
      onSaved()
    }
  }
  // steps of the workflow: Main → Vehicle → RTO / Insurance → New Finance Agreement → Accounts
  const steps: [Tab, string][] = [['main', 'Main'], ['vehicle', 'Vehicle'], ['rto', 'RTO / Insurance'], ...(withAgr ? [['finance', 'New Finance Agreement'], ['accounts', 'Accounts']] as [Tab, string][] : [])]
  const stepIdx = Math.max(0, steps.findIndex(([k]) => k === tab))
  /** moving forward needs Main (and, past the Vehicle step, Vehicle) complete; going back is always allowed */
  const goTo = (k: Tab) => {
    const to = steps.findIndex(([x]) => x === k)
    if (to > stepIdx) {
      const e: Record<string, string> = {}
      if (to > 0) checkMain(e)
      if (to > 1) checkVehicle(e)
      if (to > 2) checkRto(e)
      if (!report(e)) return
    }
    setTab(k)
  }
  const tabBtn = ([k, label]: [Tab, string], i: number) => {
    const bad = Object.keys(errs).some((x) => TAB_OF[x] === k), on = tab === k, done = i < stepIdx
    return (
      <React.Fragment key={k}>
        {i > 0 && <div className={`h-px flex-1 min-w-[16px] ${i <= stepIdx ? 'bg-brand-300' : 'bg-line'}`} />}
        <button id={`tab-${k}`} role="tab" aria-selected={on} onClick={() => goTo(k)} className={`flex items-center gap-2 shrink-0 rounded-lg px-2 py-1.5 text-[13px] ${on ? 'text-brand-700 font-semibold' : 'text-slate-600 hover:text-ink hover:bg-desk-panel'}`}>
          <span className={`h-6 w-6 rounded-full flex items-center justify-center text-[11.5px] font-semibold border ${bad ? 'border-red-500 bg-red-50 text-red-600' : on ? 'border-brand-600 bg-brand-600 text-white' : done ? 'border-brand-300 bg-brand-50 text-brand-700' : 'border-line bg-surface text-slate-500'}`}>{bad ? '!' : i + 1}</span>
          {label}{bad && <span className="sr-only">has errors</span>}
        </button>
      </React.Fragment>)
  }
  const ro = 'bg-desk-panel text-slate-700' // visibly read-only
  const inp = (k: string, extra = '') => `input ${extra} ${errs[k] ? 'input-err' : ''}`
  return (
    <Modal title={editingVehicle ? `Edit ${initial.reg_no}` : 'Add Vehicle & Finance'} onClose={onClose} width="max-w-5xl"
      footer={<>
        <span className="mr-auto text-[12px] text-slate-500 self-center">Step {stepIdx + 1} of {steps.length}</span>
        <button className="btn-ghost" onClick={onClose}>Cancel</button>
        {stepIdx > 0 && <button className="btn-ghost" onClick={() => setTab(steps[stepIdx - 1][0])}>Back</button>}
        {stepIdx < steps.length - 1 && <button id="veh-next" className="btn-ghost" onClick={() => goTo(steps[stepIdx + 1][0])}>Next</button>}
        <button id="veh-save" className="btn-primary" onClick={save}>Save</button></>}>
      <div className="flex items-center gap-1 mb-5 -mt-1 pb-4 border-b border-line" role="tablist" aria-label="Agreement steps">{steps.map(tabBtn)}</div>

      {tab === 'main' && <div className="grid grid-cols-3 gap-4">
        <Field label="File number *" hint={!withAgr ? 'This vehicle’s agreement is closed.'
          : editingAgr ? (initial.file_no != null ? 'Permanent file number of this agreement.' : 'This agreement was created before file numbering, so it has no file number.')
          : 'Generated automatically. The number is assigned when the agreement is saved.'}>
          <div className="flex">
            <input id="main-file-prefix" className={`input w-16 shrink-0 rounded-r-none text-center font-semibold ${ro}`} value="MK" readOnly tabIndex={-1} aria-label="File number prefix" />
            <input id="main-file-no" className={`input -ml-px rounded-l-none font-mono ${ro}`} readOnly aria-label="File number serial" aria-readonly="true"
              value={withAgr ? fileText.replace(/^MK /, '') : ''} placeholder="—" />
          </div>
        </Field>
        <div className="col-span-2" />
        <Field label="Hirer *" span={3} err={errs.hirer} hint={initial.agreement_id ? 'The Hirer of a vehicle with finance records cannot be changed.' : 'Search Customer Master by Aadhaar number (all 12 digits, or the last 4) or by name.'}>
          <SearchSelect id="main-hirer" value={String(v.customer_id ?? '')} selected={v.customer_id ? hirerSel : null} disabled={!!initial.agreement_id} invalid={!!errs.hirer} clearable={!initial.agreement_id}
            placeholder="Search Aadhaar number or customer name…" emptyText="No customer matches. Add the customer in Customer Master first."
            search={searchCustomers(a.guarantor_customer_id)} onChange={(id, o) => { setV((x: any) => ({ ...x, customer_id: id })); setHirerSel(o); clearErr('hirer') }} />
        </Field>
        <Field label="Guarantor *" span={3} err={errs.guarantor} hint={withAgr ? 'An existing Customer Master record; search by Aadhaar number or name. Must differ from the Hirer.' : 'Applies to an open finance agreement.'}>
          <SearchSelect id="main-guarantor" value={a.guarantor_customer_id} selected={a.guarantor_customer_id ? guarSel : null} disabled={!withAgr} invalid={!!errs.guarantor}
            placeholder="Search Aadhaar number or customer name…" emptyText="No customer matches. Add the person in Customer Master first."
            search={searchCustomers(String(v.customer_id ?? ''))} onChange={(id, o) => { setA((x: any) => ({ ...x, guarantor_customer_id: id })); setGuarSel(o); clearErr('guarantor') }} />
        </Field>
        <Field label="Financier *" span={3} err={errs.financier} hint={withAgr ? 'Select the financier from Financier Master.' : 'Applies to an open finance agreement.'}>
          <SearchSelect id="main-financier" value={String(a.agent_id ?? '')} selected={a.agent_id ? finSel : null} disabled={!withAgr} invalid={!!errs.financier}
            placeholder="Search financier name…" emptyText="No financier matches. Add one in Financier Master."
            search={searchFinanciers} onChange={(id, o) => { setA((x: any) => ({ ...x, agent_id: id })); setFinSel(o); clearErr('financier') }} />
        </Field>
      </div>}

      {tab === 'vehicle' && <div className="grid grid-cols-3 gap-4">
        <Field label="Registration number *" err={errs.reg_no}><input id="veh-reg" className={inp('reg_no', 'uppercase')} value={v.reg_no} maxLength={20} onChange={setVF('reg_no')} /></Field>
        <Field label="Make *" err={errs.make} hint="e.g. Honda, Maruti Suzuki"><input id="veh-make" className={inp('make')} value={v.make} maxLength={60} onChange={setVF('make')} /></Field>
        <Field label="Model *" err={errs.model} hint="e.g. Activa 6G, Swift VXi"><input id="veh-model" className={inp('model')} value={v.model} maxLength={60} onChange={setVF('model')} /></Field>
        <Field label="Vehicle category *" err={errs.vehicle_type}>
          <select id="veh-category" className={inp('vehicle_type')} value={v.vehicle_type} onChange={setVF('vehicle_type')}>
            <option value="">Choose…</option>{CATEGORIES.map((t) => <option key={t}>{t}</option>)}</select>
        </Field>
        <Field label="Chassis number *" err={errs.chassis_no}><input id="veh-chassis" className={inp('chassis_no', 'uppercase')} value={v.chassis_no} onChange={setChecked('chassis_no')} /></Field>
        <Field label="Engine number *" err={errs.engine_no}><input id="veh-engine" className={inp('engine_no', 'uppercase')} value={v.engine_no} onChange={setChecked('engine_no')} /></Field>
        <Field label="Colour *" err={errs.colour}><input id="veh-colour" className={inp('colour')} value={v.colour} maxLength={40} onChange={setVF('colour')} /></Field>
        <Field label="Registration date *" err={errs.registration_date}><input id="veh-regdate" type="date" className={inp('registration_date')} value={v.registration_date} max={today()} onChange={setVF('registration_date')} /></Field>
      </div>}

      {tab === 'rto' && <div className="space-y-4">
        <div className="grid grid-cols-3 gap-x-4 gap-y-3">
          <Sub t="RC Details" />
          <Field label="RC owner name" err={errs.rc_owner}><input id="rto-rc-owner" className={inp('rc_owner')} value={v.rc_owner} maxLength={100} onChange={setRcOwner} aria-invalid={!!errs.rc_owner} /></Field>
          <Field label="RC endorsed"><select id="rto-rc-endorsed" className="input" value={v.rc_endorsed} onChange={setVF('rc_endorsed')}><option value="">—</option><option>Yes</option><option>No</option></select></Field>
          <Field label="RC with" err={errs.rc_with}><input id="rto-rc-with" className={inp('rc_with')} value={v.rc_with} maxLength={200} placeholder="Who or where the RC is held" onChange={setChecked('rc_with')} aria-invalid={!!errs.rc_with} /></Field>
          <Field label="RC details / notes" span={3}><textarea id="rto-rc-details" className="input" rows={2} maxLength={500} value={v.rc_details} onChange={setVF('rc_details')} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-x-8 gap-y-3">
          {RTO_DATES.map(([k, label]) => (
            <div key={k} className="grid grid-cols-2 gap-x-3 gap-y-2">
              <Sub t={label} span={2} />
              <Field label="From date"><input id={`rto-${k}-from`} type="date" className="input" value={v[k + '_from']} onChange={setDate(k, label, 'from')} /></Field>
              <Field label="Expiry date" err={errs[k + '_to']}><input id={`rto-${k}-to`} type="date" className={inp(k + '_to')} value={v[k + '_to']} min={v[k + '_from'] || undefined} onChange={setDate(k, label, 'to')} aria-invalid={!!errs[k + '_to']} /></Field>
            </div>))}
        </div>
        <p className="text-[11px] text-slate-400">All fields on this tab are optional.</p>
      </div>}

      {tab === 'finance' && <div className="grid grid-cols-3 gap-4">
        {locked && <div className="col-span-3 text-[12px] text-amber-700">Finance terms are locked because payments or opening balances exist for this agreement.</div>}
        <Field label="Agreement number" hint={editingAgr ? (initial.file_no != null ? 'Same as the File number.' : 'Created before file numbering.') : 'Same as the File number in Main.'}>
          <input id="fin-agreement-no" className={`input font-mono ${ro}`} readOnly aria-readonly="true" value={editingAgr ? initial.agreement_no ?? '' : fileText} />
        </Field>
        <Field label="Agreement date *" err={errs.agreement_date}><input id="fin-agreement-date" type="date" className={`input ${errs.agreement_date ? 'input-err' : ''}`} value={a.agreement_date} onChange={setAF('agreement_date')} disabled={locked} /></Field>
        <Field label="EMI start date *" err={errs.start_date} hint="First EMI falls due on this date, then monthly"><input id="fin-start-date" type="date" className={`input ${errs.start_date ? 'input-err' : ''}`} value={a.start_date} onChange={setAF('start_date')} disabled={locked} /></Field>
        <Field label="Finance amount (₹) *" err={errs.finance_amount}><MoneyInput id="fin-amount" value={a.finance_amount} onChange={setAM('finance_amount')} disabled={locked} aria-invalid={!!errs.finance_amount} /></Field>
        <Field label="EMI amount (₹) *" err={errs.emi_amount}><MoneyInput id="fin-emi" value={a.emi_amount} onChange={setAM('emi_amount')} disabled={locked} aria-invalid={!!errs.emi_amount} /></Field>
        <Field label="EMI duration (months) *" err={errs.emi_count}><input id="fin-months" className={`input ${errs.emi_count ? 'input-err' : ''}`} inputMode="numeric" maxLength={3} value={a.emi_count} onChange={(e) => setAF('emi_count')({ target: { value: e.target.value.replace(/\D/g, '') } })} disabled={locked} /></Field>
        <Field label="Total payable (₹)" err={errs.total} hint={sameTerms && initial.total_payable !== (emi ?? 0) * months ? 'As originally agreed (the final EMI differs)' : 'EMI amount × EMI duration (calculated)'}>
          <input id="fin-total" className={`input font-semibold ${ro} ${errs.total ? 'input-err' : ''}`} readOnly tabIndex={-1} aria-readonly="true" value={total != null ? fromPaise(total) : ''} placeholder="—" />
        </Field>
        <Field label="Notes" span={2}><input id="fin-notes" className="input" value={a.notes} maxLength={500} onChange={setAF('notes')} /></Field>
      </div>}

      {tab === 'accounts' && <div className="grid grid-cols-3 gap-4">
        <Sub t="Finance Disbursement" />
        {needsDisb ? <>
          <Field label="Finance disbursed from *" err={errs.disb}>
            <select id="acc-disb" className={`input ${errs.disb ? 'input-err' : ''}`} value={disb} onChange={(e) => { setDisb(e.target.value as any); clearErr('disb'); clearErr('bank') }}>
              <option value="">Choose…</option><option value="cash">Cash</option><option value="bank">Bank</option><option value="suspense">Not recorded</option>
            </select>
          </Field>
          {disb === 'bank' ? <Field label="Bank account *" err={errs.bank} hint={activeBanks.length ? undefined : 'No bank account yet. Add one in Masters → Bank Master.'}>
            <select id="acc-bank" className={`input ${errs.bank ? 'input-err' : ''}`} value={bankId} onChange={(e) => { setBankId(e.target.value); clearErr('bank') }}>
              <option value="">Choose bank account…</option>{activeBanks.map((b) => <option key={b.id} value={b.id}>{b.name}{b.account_no ? ' · ' + b.account_no : ''}</option>)}
            </select></Field> : <div />}
          <Field label="Amount (₹)"><input className={`input ${ro}`} readOnly tabIndex={-1} value={fa != null ? fromPaise(fa) : ''} placeholder="—" /></Field>
          <div className="col-span-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[12px] text-slate-600">
            {disb === 'cash' ? 'Recorded as money paid out of Cash: it appears in the Cash Book and reduces the cash balance.'
              : disb === 'bank' ? 'Recorded as money paid out of the selected bank account: it appears in that account’s Bank Book.'
              : disb === 'suspense' ? 'No cash or bank entry is made now. The amount is held in the Finance Disbursement Suspense ledger until it is moved with a Journal Voucher.'
              : 'Choose where the finance amount was paid from.'}
            {' '}One accounting entry is made when the agreement is saved.
          </div>
        </> : <div className="col-span-3 text-[13px] text-slate-700">
          {full?.disbursement ? <>Recorded: <b>{fmt(full.disbursement.amount)}</b> from <b>{full.disbursement.ledger_name}</b> on {fdate(full.disbursement.entry_date)} <span className="text-slate-500">(entry {full.disbursement.entry_no})</span></>
            : full ? 'No disbursement entry: this agreement was brought in with opening balances.' : 'Loading…'}
          <div className="text-[11px] text-slate-400 mt-1">{locked ? 'Finance terms are locked, so the disbursement cannot change.' : 'If the finance amount or EMI terms are changed, you will be asked again where the money was paid from.'}</div>
        </div>}
      </div>}
    </Modal>
  )
}

/** EMI table used by the Agreement Master screen */
export function EmiTable({ emis, onPay }: { emis: any[]; onPay: (emiId: number) => void }) {
  return (
    <table className="w-full"><thead><tr>{['EMI #', 'Due date', 'Amount', 'Paid', 'Balance', 'Status', 'Payment date', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
      <tbody>{emis.map((e) => <tr key={e.id}><td className="td">{e.emi_no}</td><td className="td">{fdate(e.due_date)}</td><td className="td num">{fmt(e.total_due)}</td><td className="td num">{fmt(e.paid)}</td><td className="td num">{fmt(e.remaining)}</td><td className="td"><Badge s={e.status} /></td><td className="td">{fdate(e.last_paid_on)}</td>
        <td className="td text-right">{e.remaining > 0 && <button className="btn-ghost btn-sm" onClick={() => onPay(e.id)}>Pay</button>}</td></tr>)}</tbody></table>
  )
}