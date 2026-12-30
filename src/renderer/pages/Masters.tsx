import { useMemo, useState } from 'react'
import { Plus, FolderOpen, Users, UserCheck, Landmark, FolderTree, BookText } from 'lucide-react'
import { call, fmt, maskAadhaar } from '../api'
import { Empty, Modal, PageHeader, SearchBox, useLoad, useUI, Th } from '../ui'
import MasterScreen, { InfoGrid, type MasterCfg } from './MasterScreen'
import AgreementMaster from './AgreementMaster'

const drcr = (n: number) => (n === 0 ? '—' : fmt(Math.abs(n)) + (n > 0 ? ' Dr' : ' Cr'))
const GROUP_TYPES = ['Assets', 'Liabilities', 'Income', 'Expenditure', 'Fixed Assets', 'Cash and Bank Balances', 'Loan Debtors', 'Loan Creditors', 'Proprietors Capital', 'Advance and Deposits', 'Suspense Accounts']
const groupOpts = async () => (await call<any[]>('groups:list')).filter((g) => g.status !== 'inactive').map((g) => [String(g.id), `${g.name} (${g.nature})`] as [string, string])

function LiveBalance({ kind, rec }: { kind: 'bank' | 'ledger'; rec: any }) {
  const { data: rows } = useLoad(() => call<any[]>(kind === 'bank' ? 'bank:list' : 'ledgers:list', { includeInactive: true }), [rec.id])
  const r = rows?.find((x) => x.id === rec.id)
  if (!r) return null
  return <InfoGrid items={[...(kind === 'ledger' ? [['Group', r.group_name], ['Nature', r.nature]] as [string, string][] : []), ['Opening balance', r.opening_balance ? `${fmt(r.opening_balance)} ${r.opening_side}` : '—'], ['Current balance', drcr(r.balance ?? 0)], ['Status', r.status]]} />
}

/* ---------- master configurations ---------- */
export const CFG: Record<string, MasterCfg> = {
  customers: {
    key: 'customers', title: 'Customer Master', noun: 'Customer', kind: 'customers', save: 'customers:save',
    list: (q, inc) => call('customers:list', { search: q, includeArchived: inc }),
    // Aadhaar (masked) is the identifier users see; the internal customer id / code stays for links and receipts
    label: (r) => r.name, code: (r) => (r.aadhaar_last4 ? maskAadhaar(r.aadhaar_last4) : 'No Aadhaar'), sub: (r) => r.mobile,
    searchHint: 'Aadhaar, name or mobile (Ctrl+F)',
    filter: { label: 'Balance', options: [['out', 'With outstanding'], ['clear', 'No outstanding']], test: (r, v) => (v === 'out' ? r.outstanding > 0 : !(r.outstanding > 0)) },
    isActive: (r) => r.status !== 'archived', status: (r) => (r.status === 'archived' ? 'archived' : 'Active'),
    deactivate: { label: 'Deactivate', reLabel: 'Restore', message: (r) => `Deactivate ${r.name}? A customer with no history is deleted; otherwise the record is archived and all agreements, payments and accounts are kept. Customers with an outstanding balance cannot be deactivated.`, run: (r) => call('customers:archive', { id: r.id }), reactivate: (r) => call('customers:restore', { id: r.id }) },
    tabs: [
      { name: 'Main Details', fields: [
        { k: 'aadhaar', label: 'Aadhaar number', type: 'aadhaar', rule: 'aadhaar', reqNew: true, section: 'Personal / Customer Information', hint: '12 digits · shown masked; the full number is never stored' },
        { k: 'name', label: 'Customer name', req: true, rule: 'name', hint: 'Letters and spaces only' },
        { k: 'father_name', label: 'Father / Spouse name', rule: 'name', hint: 'Optional · letters and spaces only' },
        { k: 'address', label: 'Address', type: 'textarea', rows: 5, span: 2, max: 600, section: 'Address', hint: 'Complete address · printed on receipts and statements' },
        { k: 'mobile', label: 'Primary mobile', req: true, rule: 'mobile', section: 'Contact Information', hint: '10 digits' },
        { k: 'alt_mobile', label: 'Alternate mobile', rule: 'mobile', hint: 'Optional · 10 digits' },
        { k: 'whatsapp', label: 'WhatsApp number', rule: 'mobile', hint: 'Optional · 10 digits', sameAs: { flag: 'whatsapp_same', source: 'mobile', label: 'Same as primary number' } },
        { k: 'email', label: 'Email ID', rule: 'email', hint: 'Optional · e.g. name@gmail.com' }] },
      { name: 'Bank Details', fields: [
        { k: 'bank_name', label: 'Bank name', max: 80 }, { k: 'bank_branch', label: 'Branch', max: 80 }, { k: 'bank_holder', label: 'Account holder name', rule: 'name', hint: 'Optional · letters and spaces only' },
        { k: 'bank_account', label: 'Account number', max: 30, numeric: true }, { k: 'bank_ifsc', label: 'IFSC', upper: true, max: 11 },
        { k: 'cheque_no', label: 'Cheque number', digits: 6, max: 6, hint: 'Optional · 6 digits' }] },
      { name: 'Notes', fields: [{ k: 'notes', label: 'Notes', type: 'textarea', span: 2, max: 1000 }] },
    ],
  },
  catalogue: {
    key: 'catalogue', title: 'Vehicle Catalogue', noun: 'Catalogue entry', kind: 'catalogue', save: 'catalogue:save',
    list: (q, inc) => call('catalogue:list', { search: q, includeInactive: inc }),
    label: (r) => `${r.manufacturer} ${r.model} ${r.variant ?? ''}`.trim(), code: (r) => r.mfg_year ?? '', sub: (r) => [r.category, r.vehicle_type, r.fuel_type].filter(Boolean).join(' · '),
    filter: { label: 'Category', options: ['Two Wheeler', 'Car', 'Commercial', 'Other'].map((c) => [c, c]), test: (r, v) => r.category === v },
    isActive: (r) => r.status === 'active',
    deactivate: { label: 'Deactivate', message: (r) => `Deactivate ${r.manufacturer} ${r.model}? It will no longer be offered for new vehicles; existing vehicles keep their link.`, run: (r) => call('catalogue:setStatus', { id: r.id, active: false }), reactivate: (r) => call('catalogue:setStatus', { id: r.id, active: true }) },
    blank: { category: 'Two Wheeler' },
    tabs: [
      { name: 'Main Details', fields: [
        { k: 'model', label: 'Article / Model name', req: true, max: 80 }, { k: 'manufacturer', label: 'Manufacturer', req: true, max: 60 },
        { k: 'category', label: 'Category', type: 'select', req: true, opts: ['Two Wheeler', 'Car', 'Commercial', 'Other'] }, { k: 'vehicle_type', label: 'Vehicle type', max: 60, hint: 'e.g. Scooter, Sedan, Goods carrier' },
        { k: 'variant', label: 'Variant', max: 80 }, { k: 'body_type', label: 'Body type', max: 60 }, { k: 'mfg_year', label: 'Model year', max: 4, numeric: true }, { k: 'fuel_type', label: 'Fuel', type: 'select', opts: ['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid', 'LPG'] }] },
      { name: 'Specifications', fields: [
        { k: 'engine_cc', label: 'CC', max: 6, numeric: true }, { k: 'cylinders', label: 'Cylinders', max: 3, numeric: true }, { k: 'seating_capacity', label: 'Seating capacity', max: 3, numeric: true },
        { k: 'power_type', label: 'Power', max: 40, hint: 'e.g. 110 bhp / 85 kW' }, { k: 'wheelbase', label: 'Wheelbase (mm)', max: 10 }, { k: 'gvw', label: 'GVW (kg)', max: 10 },
        { k: 'laden_weight', label: 'Laden weight (kg)', max: 10 }, { k: 'unladen_weight', label: 'Unladen weight (kg)', max: 10 }, { k: 'specs', label: 'Other specifications', type: 'textarea', span: 2, max: 600 }] },
      { name: 'Valuation', fields: [
        { k: 'standard_value', label: 'Standard value (₹)', max: 20, hint: 'Reference only — not used in finance calculations' }, { k: 'depreciation_pct', label: 'Depreciation %', max: 6 }, { k: 'market_rate', label: 'Market rate (₹)', max: 20 }] },
    ],
  },
  agents: {
    // stored in the "agents" table: existing IDs and agreement links are unchanged
    key: 'agents', title: 'Financier Master', noun: 'Financier', kind: 'agents', save: 'agents:save',
    list: (q, inc) => call('agents:list', { search: q, includeInactive: inc }),
    label: (r) => r.name, sub: (r) => [r.mobile, (r.address ?? '').split('\n')[0]].filter(Boolean).join(' · '),
    isActive: (r) => r.status === 'active',
    deactivate: { label: 'Deactivate', message: (r) => `Deactivate ${r.name}? Existing agreements keep this financier; the financier can no longer be chosen for new agreements.`, run: (r) => call('agents:setStatus', { id: r.id, active: false }), reactivate: (r) => call('agents:setStatus', { id: r.id, active: true }) },
    tabs: [
      { name: 'Main Details', fields: [
        { k: 'company', label: 'Financier company', max: 120, span: 2, hint: 'Company or firm the financier belongs to' },
        { k: 'name', label: 'Financier name', req: true, rule: 'name', span: 2, hint: 'Letters and spaces only' },
        { k: 'mobile', label: 'Mobile number', req: true, rule: 'mobile', hint: '10 digits' }, { k: 'alt_contact', label: 'Alternate mobile number', rule: 'mobile', hint: 'Optional · 10 digits' },
        { k: 'address', label: 'Address', type: 'textarea', rows: 6, span: 2, max: 600, hint: 'Enter the complete address' }] },
    ],
  },
  guarantors: {
    key: 'guarantors', title: 'Guarantor Details', noun: 'Guarantor', kind: 'guarantors', save: 'guarantors:save',
    list: (q) => call('guarantors:list', { search: q }),
    label: (r) => r.name, code: (r) => 'G-' + String(r.id).padStart(4, '0'), sub: (r) => [r.agreement_no, r.customer_name].filter(Boolean).join(' · '),
    filter: { label: 'Agreement', options: [['Active', 'Active agreements'], ['Closed', 'Closed agreements']], test: (r, v) => r.agreement_status === v },
    isActive: () => true,
    deactivate: { label: 'Remove', removes: true, message: (r) => `Remove ${r.name} as guarantor on agreement ${r.agreement_no ?? ''}? The agreement, EMIs and payments are not affected; the removal is recorded in the audit log.`, run: (r) => call('guarantors:remove', { id: r.id }) },
    tabs: [
      { name: 'Main Details', fields: [
        { k: 'agreement_id', label: 'Agreement', type: 'select', req: true, lockOnEdit: true, optsFrom: async () => (await call<any[]>('vehicles:list', {})).filter((a) => a.agreement_id).map((a) => [String(a.agreement_id), `${a.agreement_no} · ${a.customer_name} · ${a.reg_no}`] as [string, string]), hint: 'At most two guarantors per agreement' },
        { k: 'relation', label: 'Relation to customer', max: 40 }, { k: 'name', label: 'Guarantor name', req: true, rule: 'name', hint: 'Letters and spaces only' }, { k: 'father_name', label: 'Father / Spouse name', rule: 'name', hint: 'Optional · letters and spaces only' },
        { k: 'mobile', label: 'Guarantor mobile', rule: 'mobile', hint: 'Optional · 10 digits' }, { k: 'occupation', label: 'Occupation', max: 100 }] },
      { name: 'Address', fields: [{ k: 'address', label: 'Address', type: 'textarea', span: 2, max: 300 }, { k: 'city', label: 'City', max: 80 }, { k: 'pin_code', label: 'PIN code', rule: 'pin', hint: 'Optional · 6 digits' }] },
      { name: 'Identification', fields: [{ k: 'id_details', label: 'ID details', max: 100, span: 2, hint: 'e.g. Voter ID / DL number. Do not enter full Aadhaar numbers.' }] },
      { name: 'Notes', fields: [{ k: 'notes', label: 'Notes', type: 'textarea', span: 2, max: 300 }] },
    ],
  },
  banks: {
    key: 'banks', title: 'Bank Master', noun: 'Bank account', kind: 'banks', save: 'bank:save',
    list: (_q, inc) => call<any[]>('bank:list', { includeInactive: true }).then((r) => r.filter((b) => (inc || b.status === 'active') && (!_q || `${b.name} ${b.bank_name} ${b.account_no}`.toLowerCase().includes(_q.toLowerCase())))),
    label: (r) => r.name, code: (r) => 'BNK-' + String(r.id).padStart(3, '0'), sub: (r) => [r.bank_name, r.account_no, drcr(r.balance ?? 0)].filter(Boolean).join(' · '),
    isActive: (r) => r.status === 'active',
    deactivate: { label: 'Deactivate', message: (r) => `Deactivate ${r.name}? Accounts with a balance cannot be deactivated. Past receipts and bank book entries stay unchanged.`, run: (r) => call('bank:setStatus', { id: r.id, active: false }), reactivate: (r) => call('bank:setStatus', { id: r.id, active: true }) },
    blank: { opening_side: 'Dr', account_type: 'Current' },
    tabs: [
      { name: 'Main Details', fields: [
        { k: 'ledger_code', label: 'Ledger code', type: 'readonly' }, { k: 'name', label: 'Account name', req: true, max: 100, hint: 'Shown in receipt and voucher dropdowns' },
        { k: 'bank_name', label: 'Bank name', max: 80 }, { k: 'branch', label: 'Branch', max: 80 }, { k: 'account_holder', label: 'Account holder name', rule: 'name', hint: 'Optional · letters and spaces only' },
        { k: 'account_no', label: 'Account number', max: 30 }, { k: 'ifsc', label: 'IFSC', upper: true, max: 11 }, { k: 'account_type', label: 'Account type', type: 'select', opts: ['Current', 'Savings', 'Cash Credit', 'Overdraft', 'Other'] }] },
      { name: 'Opening Balance', fields: [
        { k: 'opening_balance', label: 'Opening balance (₹)', type: 'money' }, { k: 'opening_side', label: 'Balance nature', type: 'select', opts: [['Dr', 'Debit (money in the account)'], ['Cr', 'Credit (overdrawn)']] }] },
      { name: 'Balance', existingOnly: true, render: (rec) => <LiveBalance kind="bank" rec={rec} /> },
    ],
  },
  groups: {
    key: 'groups', title: 'Ledger Group Master', noun: 'Ledger group', kind: 'groups', save: 'groups:save',
    list: (q, inc) => call<any[]>('groups:list').then((r) => r.filter((g) => (inc || g.status !== 'inactive') && (!q || g.name.toLowerCase().includes(q.toLowerCase())))),
    label: (r) => r.name, code: (r) => (r.system ? 'SYSTEM' : ''), sub: (r) => [r.nature, r.parent_name && `under ${r.parent_name}`, r.ledgers != null && `${r.ledgers} ledgers`].filter(Boolean).join(' · '),
    filter: { label: 'Nature', options: ['Asset', 'Liability', 'Equity', 'Income', 'Expense'].map((c) => [c, c]), test: (r, v) => r.nature === v },
    isActive: (r) => r.status !== 'inactive',
    deactivate: { label: 'Deactivate', message: (r) => `Deactivate group ${r.name}? Groups with active ledgers or sub-groups cannot be deactivated. Posted entries are unaffected.`, run: (r) => call('groups:setStatus', { id: r.id, active: false }), reactivate: (r) => call('groups:setStatus', { id: r.id, active: true }) },
    blank: { nature: 'Asset', summary_detail: 'Detail' },
    locked: (r) => (r.system ? ['name', 'nature'] : []),
    tabs: [{ name: 'Main Details', fields: [
      { k: 'name', label: 'Group name', req: true, max: 80 }, { k: 'parent_id', label: 'Parent group', type: 'select', optsFrom: groupOpts, hint: 'Must have the same nature' },
      { k: 'nature', label: 'Account nature', type: 'select', req: true, opts: ['Asset', 'Liability', 'Equity', 'Income', 'Expense'] }, { k: 'group_type', label: 'Group type', type: 'select', opts: GROUP_TYPES },
      { k: 'summary_detail', label: 'Classification', type: 'select', opts: ['Summary', 'Detail'] }] }],
  },
  ledgers: {
    key: 'ledgers', title: 'Ledger Account Master', noun: 'Ledger', kind: 'ledgers', save: 'ledgers:save',
    list: (q, inc) => call('ledgers:list', { search: q, includeInactive: inc }),
    label: (r) => r.name, code: (r) => r.ledger_code, sub: (r) => [r.group_name, drcr(r.balance ?? 0)].filter(Boolean).join(' · '),
    filter: { label: 'Nature', options: ['Asset', 'Liability', 'Equity', 'Income', 'Expense'].map((c) => [c, c]), test: (r, v) => r.nature === v },
    isActive: (r) => r.status === 'active',
    deactivate: { label: 'Deactivate', message: (r) => `Deactivate ledger ${r.name}? Ledgers with a balance or system ledgers cannot be deactivated. Posted entries stay in the books.`, run: (r) => call('ledgers:setStatus', { id: r.id, active: false }), reactivate: (r) => call('ledgers:setStatus', { id: r.id, active: true }) },
    blank: { opening_side: 'Dr' },
    locked: (r) => (r.system ? ['name', 'group_id'] : []),
    tabs: [
      { name: 'Main Details', fields: [
        { k: 'ledger_code', label: 'Ledger code', type: 'readonly', hint: 'Assigned automatically on save' }, { k: 'name', label: 'Ledger name', req: true, max: 100 },
        { k: 'group_id', label: 'Ledger group', type: 'select', req: true, optsFrom: groupOpts, hint: 'Choose a sub-group where one applies' }, { k: 'account_type', label: 'Account type', type: 'select', opts: ['General', 'Party', 'Income', 'Expense', 'Asset', 'Liability', 'Capital'] },
        { k: 'opening_balance', label: 'Opening balance (₹)', type: 'money' }, { k: 'opening_side', label: 'Debit / Credit', type: 'select', opts: [['Dr', 'Debit (Dr)'], ['Cr', 'Credit (Cr)']] }] },
      { name: 'Address & Notes', fields: [{ k: 'address', label: 'Address', type: 'textarea', span: 2, max: 300 }, { k: 'notes', label: 'Notes', type: 'textarea', span: 2, max: 300 }] },
      { name: 'Balance', existingOnly: true, render: (rec) => <LiveBalance kind="ledger" rec={rec} /> },
    ],
  },
}

const CATS = [
  { key: 'customers', name: 'Customer Master', group: 'Parties', desc: 'Borrowers with address, contact, identity and bank details', icon: Users },
  { key: 'agents', name: 'Financier Master', group: 'Parties', desc: 'Financiers with mobile numbers and address', icon: UserCheck },
  { key: 'banks', name: 'Bank Master', group: 'Accounts', desc: 'Bank accounts used for receipts, payments and transfers', icon: Landmark },
  { key: 'groups', name: 'Ledger Group Master', group: 'Accounts', desc: 'Account groups, nature and classification', icon: FolderTree },
  { key: 'ledgers', name: 'Ledger Account Master', group: 'Accounts', desc: 'Ledger accounts with opening balances', icon: BookText },
]
// Vehicle Catalogue, Agreement Master and Guarantor screens are no longer listed in Masters; their records
// are untouched and the screens still open from links elsewhere (e.g. a customer's agreement "Open" button).

export default function Masters() {
  const { params } = useUI()
  if (params?.cat === 'agreements') return <AgreementMaster />
  const cfg = CFG[params?.cat]
  if (cfg) {
    const c = CATS.find((x) => x.key === cfg.key)
    return (
      <div className="flex flex-col h-full">
        <PageHeader title={c?.name ?? cfg.title} subtitle={c?.desc} />
        <div className="flex-1 min-h-0"><MasterScreen key={cfg.key} cfg={cfg} /></div>
      </div>)
  }
  return <Landing />
}

function Landing() {
  const { nav } = useUI()
  const { data: stats } = useLoad(() => call<Record<string, { total: number; active: number }>>('masters:summary'), [])
  const [search, setSearch] = useState('')
  const [group, setGroup] = useState('')
  const [adding, setAdding] = useState(false)
  const rows = useMemo(() => CATS.filter((c) => (!group || c.group === group) && (!search || (c.name + ' ' + c.desc).toLowerCase().includes(search.toLowerCase()))), [search, group])
  return (
    <div>
    <PageHeader title="Masters" subtitle="Manage the core master records used across your finance business." actions={<button className="btn-primary" onClick={() => setAdding(true)}><Plus size={15} /> Add Master</button>} />
    <div className="card overflow-hidden">
      <div className="flex items-center gap-2 px-4 py-3 border-b border-line">
        <SearchBox value={search} onChange={setSearch} placeholder="Search masters" />
        <select className="input w-48" value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Filter categories"><option value="">All categories</option>{['Parties', 'Accounts'].map((g) => <option key={g}>{g}</option>)}</select>
      </div>
      <table className="w-full"><thead><tr>{['Master', 'Group', 'Description', 'Records', 'Active', ''].map((h) => <Th key={h} h={h} />)}</tr></thead>
        <tbody>{rows.map((c) => { const I = c.icon, st = stats?.[c.key]; return (
          <tr key={c.key} className="cursor-pointer group" onDoubleClick={() => nav('masters', { cat: c.key })}>
            <td className="td"><button className="flex items-center gap-2.5 font-semibold text-brand-900 hover:text-brand-600 whitespace-nowrap" onClick={() => nav('masters', { cat: c.key })}><span className="grid place-items-center h-8 w-8 rounded-lg bg-brand-50 text-brand-700 transition-transform duration-150 group-hover:scale-110 group-hover:bg-brand-100"><I size={16} /></span>{c.name}</button></td>
            <td className="td text-slate-600 whitespace-nowrap">{c.group}</td><td className="td text-slate-600">{c.desc}</td>
            <td className="td font-semibold text-right">{st ? st.total : '…'}</td><td className="td text-right text-slate-600">{st ? st.active : '…'}</td>
            <td className="td text-right whitespace-nowrap"><button className="btn-ghost btn-sm mr-1" onClick={() => nav('masters', { cat: c.key })}><FolderOpen size={12} /> Open</button><button className="btn-ghost btn-sm" onClick={() => nav('masters', { cat: c.key, add: true })}><Plus size={12} /> New</button></td>
          </tr>) })}</tbody></table>
      {!rows.length && <Empty text="No master categories match your search" />}
      {adding && <Modal title="Add Master Record" onClose={() => setAdding(false)} width="max-w-sm" footer={<button className="btn-ghost" onClick={() => setAdding(false)}>Cancel</button>}>
        <div className="grid gap-1.5">{CATS.map((c) => <button key={c.key} className="flex items-center gap-2.5 rounded-lg border border-line px-3 py-2.5 text-left hover:bg-brand-50 hover:border-brand-200" onClick={() => nav('masters', { cat: c.key, add: true })}><c.icon size={14} className="text-brand-700" /> {c.name}</button>)}</div></Modal>}
    </div>
    </div>
  )
}

