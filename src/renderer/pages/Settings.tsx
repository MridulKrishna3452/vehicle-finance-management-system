import React, { useEffect, useRef, useState } from 'react'
import { ImagePlus, Plus, Save, Trash2, UserPlus } from 'lucide-react'
import { call } from '../api'
import { PageHeader, useAction, useUI } from '../ui'
import { ruleProblem, ruleProps } from '../ruleInput'

const MAX_CONTACTS = 3
const DESIGNATIONS = ['Owner', 'Manager', 'Contact Staff', 'Accountant']

type Contact = { key: number; name: string; designation: string; phone: string }
type Info = { key: number; label: string; value: string }
let uid = 0
const nextKey = () => ++uid

function Row({ label, req, children, hint }: { label: string; req?: boolean; children: React.ReactNode; hint?: string }) {
  return (
    <div className="grid grid-cols-[200px_1fr] gap-3 items-start">
      <label className="text-[13px] text-slate-600 font-semibold pt-2">{label}{req && <span className="text-red-600"> *</span>}</label>
      <div>{children}{hint && <div className="text-[11px] text-slate-400 mt-1">{hint}</div>}</div>
    </div>
  )
}
function Section({ title, note, children, action }: { title: string; note?: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="border-b border-slate-200 last:border-b-0">
      <div className="flex items-center gap-3 px-5 pt-4 pb-2">
        <h3 className="text-[11px] font-bold uppercase tracking-wider text-brand-700">{title}</h3>
        {note && <span className="text-[11px] text-slate-400">{note}</span>}
        <span className="h-px flex-1 bg-slate-200" />{action}
      </div>
      <div className="px-5 pb-5">{children}</div>
    </section>
  )
}
const Err = ({ m }: { m?: string }) => (m ? <div className="text-[11px] text-red-600 mt-1 animate-fade" role="alert">{m}</div> : null)

export default function Settings() {
  const { toast, refresh } = useUI()
  const run = useAction()
  const [s, setS] = useState<any>(null)
  const [contacts, setContacts] = useState<Contact[]>([])
  const [info, setInfo] = useState<Info[]>([])
  const [errs, setErrs] = useState<Record<string, string>>({})
  const rootRef = useRef<HTMLDivElement>(null)
  const load = (d: any) => {
    setS(d)
    setContacts((d.contacts ?? []).map((c: any) => ({ key: nextKey(), name: c.name, designation: c.designation, phone: c.phone })))
    setInfo((d.info ?? []).map((e: any) => ({ key: nextKey(), label: e.label, value: e.value })))
    setErrs({})
  }
  useEffect(() => { call('settings:get').then(load) }, [])
  if (!s) return null

  const setErr = (k: string, m: string | null) => setErrs((e) => { const n = { ...e }; if (m) n[k] = m; else delete n[k]; return n })
  const updC = (key: number, k: keyof Contact, v: string) => setContacts((l) => l.map((c) => (c.key === key ? { ...c, [k]: v } : c)))
  const updI = (key: number, k: keyof Info, v: string) => setInfo((l) => l.map((e) => (e.key === key ? { ...e, [k]: v } : e)))
  const dropErrs = (key: number) => setErrs((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith(`${key}.`))))
  const addContact = (phone = '') => {
    if (contacts.length >= MAX_CONTACTS) return toast(`At most ${MAX_CONTACTS} contact persons can be added.`, 'err')
    const key = nextKey(); setContacts((l) => [...l, { key, name: '', designation: '', phone }])
    setTimeout(() => document.getElementById(`cp-${key}-name`)?.focus(), 30)
  }
  const addInfo = () => { const key = nextKey(); setInfo((l) => [...l, { key, label: '', value: '' }]); setTimeout(() => document.getElementById(`bi-${key}-label`)?.focus(), 30) }

  const save = async () => {
    const e: Record<string, string> = {}
    if (!String(s.business_name ?? '').trim()) e.business_name = 'Business name is required.'
    contacts.forEach((c, i) => {
      const n = `Contact person ${i + 1}`
      const pn = ruleProblem('name', c.name, `${n} name`, true); if (pn) e[`${c.key}.name`] = pn
      if (!c.designation.trim()) e[`${c.key}.designation`] = `${n} designation is required.`
      const pp = ruleProblem('mobile', c.phone, `${n} contact number`, true); if (pp) e[`${c.key}.phone`] = pp
    })
    const seen = new Set<string>()
    info.forEach((x, i) => {
      const l = x.label.trim().toLowerCase()
      if (!l) e[`${x.key}.label`] = `Business information ${i + 1}: label is required.`
      else if (seen.has(l)) e[`${x.key}.label`] = `"${x.label.trim()}" is entered more than once.`
      if (!x.value.trim()) e[`${x.key}.value`] = `${x.label.trim() || `Business information ${i + 1}`}: value is required.`
      seen.add(l)
    })
    const keys = Object.keys(e)
    if (keys.length) {
      setErrs(e)
      setTimeout(() => (rootRef.current?.querySelector('[aria-invalid=true]') as HTMLElement | null)?.focus(), 30)
      return toast(keys.length === 1 ? e[keys[0]] : `Please correct ${keys.length} fields`, 'err')
    }
    const r = await run(() => call('settings:save', {
      business_name: s.business_name, business_address: s.business_address ?? '', logo: s.logo ?? '',
      contacts: contacts.map((c) => ({ name: c.name.trim().replace(/\s+/g, ' '), designation: c.designation.trim(), phone: c.phone })),
      info: info.map((x) => ({ label: x.label.trim(), value: x.value.trim() })),
    }))
    if (r) { load(r); toast('Company settings saved'); refresh() }
  }
  const logo = async () => { try { const l = await call('settings:chooseLogo'); if (l) setS({ ...s, logo: l }) } catch (er: any) { toast(er.message, 'err') } }
  const bad = (k: string) => (errs[k] ? 'input-err' : '')

  return (
    <div ref={rootRef} className="max-w-5xl" onKeyDown={(e) => { if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); save() } }}>
      <PageHeader title="Company Settings" subtitle="Business details, contact persons and the information printed on receipts and statements." />
      <div className="card overflow-hidden">

      <Section title="Business Details">
        <div className="space-y-4">
          <Row label="Business name" req>
            <input id="set-name" className={`input ${bad('business_name')}`} aria-invalid={!!errs.business_name} value={s.business_name ?? ''} maxLength={120} onChange={(e) => { setS({ ...s, business_name: e.target.value }); setErr('business_name', null) }} />
            <Err m={errs.business_name} />
          </Row>
          <Row label="Business address"><textarea className="input" rows={3} value={s.business_address ?? ''} onChange={(e) => setS({ ...s, business_address: e.target.value })} maxLength={400} /></Row>
          <Row label="Business logo" hint="PNG or JPEG, max 1 MB">
            <div className="flex items-center gap-2">
              {s.logo ? <img src={s.logo} className="h-14 w-14 object-contain rounded-lg border border-slate-200" /> : <div className="h-14 w-14 rounded-lg border border-dashed border-slate-300 text-slate-300 flex items-center justify-center"><ImagePlus size={18} /></div>}
              <button className="btn-ghost" onClick={logo}><ImagePlus size={13} /> Choose image</button>
              {s.logo && <button className="btn-ghost text-red-700" onClick={() => setS({ ...s, logo: '' })}><Trash2 size={13} /> Remove</button>}
            </div>
          </Row>
        </div>
      </Section>

      <Section title="Contact Persons" note={`${contacts.length} of ${MAX_CONTACTS}`}
        action={<button id="cp-add" className="btn-ghost btn-sm" onClick={() => addContact()} disabled={contacts.length >= MAX_CONTACTS} title={contacts.length >= MAX_CONTACTS ? `At most ${MAX_CONTACTS} contact persons` : 'Add contact person'}><UserPlus size={12} /> Add contact person</button>}>
        {s.business_phone && !contacts.length && !(s.contacts ?? []).length && (
          <div className="mb-3 flex items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-800">
            <span className="flex-1">An earlier contact number is on file: <b>{s.business_phone}</b>. It is still printed on receipts until a contact person is added.</span>
            <button className="btn-ghost btn-sm" onClick={() => addContact(String(s.business_phone).replace(/\D/g, '').slice(0, 10))}>Use as contact person</button>
          </div>)}
        {contacts.length ? (
          <table className="w-full no-hover">
            <thead><tr><th className="th w-8">#</th><th className="th">Name <span className="text-red-600">*</span></th><th className="th w-56">Designation <span className="text-red-600">*</span></th><th className="th w-48">Contact number <span className="text-red-600">*</span></th><th className="th w-12" /></tr></thead>
            <tbody>{contacts.map((c, i) => {
              const k = (f: string) => `${c.key}.${f}`
              const nameP = ruleProps({ rule: 'name', label: `Contact person ${i + 1} name`, value: c.name, hasErr: !!errs[k('name')], setValue: (v) => updC(c.key, 'name', v), setErr: (m) => setErr(k('name'), m) })
              const phoneP = ruleProps({ rule: 'mobile', label: `Contact person ${i + 1} contact number`, value: c.phone, hasErr: !!errs[k('phone')], setValue: (v) => updC(c.key, 'phone', v), setErr: (m) => setErr(k('phone'), m) })
              return (
                <tr key={c.key} className="align-top">
                  <td className="td text-slate-500 pt-4">{i + 1}</td>
                  <td className="td"><input id={`cp-${c.key}-name`} {...nameP} className={`input ${bad(k('name'))}`} value={c.name} maxLength={80} placeholder="e.g. Anil Kumar" aria-label={`Contact person ${i + 1} name`} /><Err m={errs[k('name')]} /></td>
                  <td className="td"><input id={`cp-${c.key}-designation`} list="designations" className={`input ${bad(k('designation'))}`} aria-invalid={!!errs[k('designation')]} value={c.designation} maxLength={60} placeholder="Choose or type" aria-label={`Contact person ${i + 1} designation`} onChange={(e) => { updC(c.key, 'designation', e.target.value); setErr(k('designation'), null) }} /><Err m={errs[k('designation')]} /></td>
                  <td className="td"><input id={`cp-${c.key}-phone`} {...phoneP} className={`input ${bad(k('phone'))}`} value={c.phone} placeholder="10 digits" aria-label={`Contact person ${i + 1} contact number`} /><Err m={errs[k('phone')]} /></td>
                  <td className="td text-right"><button className="btn-ghost btn-sm text-red-700" title="Remove contact person" aria-label={`Remove contact person ${i + 1}`} onClick={() => { setContacts((l) => l.filter((x) => x.key !== c.key)); dropErrs(c.key) }}><Trash2 size={12} /></button></td>
                </tr>)
            })}</tbody>
          </table>
        ) : <div className="text-[12px] text-slate-400 py-2">No contact persons yet. Click <b>Add contact person</b> (up to {MAX_CONTACTS}).</div>}
        {contacts.length >= MAX_CONTACTS && <div className="text-[11px] text-slate-500 mt-2">Maximum of {MAX_CONTACTS} contact persons reached. Remove one to add another.</div>}
        <datalist id="designations">{DESIGNATIONS.map((d) => <option key={d} value={d} />)}</datalist>
      </Section>

      <Section title="Business Information" note="Your own entries, e.g. GST, PAN, Trade Licence"
        action={<button id="bi-add" className="btn-ghost btn-sm" onClick={addInfo}><Plus size={12} /> Add entry</button>}>
        {info.length ? (
          <table className="w-full no-hover">
            <thead><tr><th className="th w-8">#</th><th className="th w-64">Label <span className="text-red-600">*</span></th><th className="th">Value <span className="text-red-600">*</span></th><th className="th w-12" /></tr></thead>
            <tbody>{info.map((x, i) => {
              const k = (f: string) => `${x.key}.${f}`
              return (
                <tr key={x.key} className="align-top">
                  <td className="td text-slate-500 pt-4">{i + 1}</td>
                  <td className="td"><input id={`bi-${x.key}-label`} className={`input ${bad(k('label'))}`} aria-invalid={!!errs[k('label')]} value={x.label} maxLength={60} placeholder="e.g. GST" aria-label={`Business information ${i + 1} label`} onChange={(e) => { updI(x.key, 'label', e.target.value); setErr(k('label'), null) }} /><Err m={errs[k('label')]} /></td>
                  <td className="td"><input id={`bi-${x.key}-value`} className={`input ${bad(k('value'))}`} aria-invalid={!!errs[k('value')]} value={x.value} maxLength={200} placeholder="e.g. 32ABCDE1234F1Z5" aria-label={`Business information ${i + 1} value`} onChange={(e) => { updI(x.key, 'value', e.target.value); setErr(k('value'), null) }} /><Err m={errs[k('value')]} /></td>
                  <td className="td text-right"><button className="btn-ghost btn-sm text-red-700" title="Remove entry" aria-label={`Remove business information ${i + 1}`} onClick={() => { setInfo((l) => l.filter((e) => e.key !== x.key)); dropErrs(x.key) }}><Trash2 size={12} /></button></td>
                </tr>)
            })}</tbody>
          </table>
        ) : <div className="text-[12px] text-slate-400 py-2">No entries yet. Click <b>Add entry</b> to record details such as GST, PAN or a trade licence number.</div>}
      </Section>

      <div className="flex items-center gap-3 px-5 py-3 border-t border-line bg-desk-panel sticky bottom-0">
        <button className="btn-primary" onClick={save} title="Ctrl+S"><Save size={13} /> Save Settings</button>
        <span className="text-[12px] text-slate-500">Changes to contact persons and business information are kept when you click Save. Database, backup and restore are under Utilities → Data Management.</span>
      </div>
      </div>
    </div>
  )
}
