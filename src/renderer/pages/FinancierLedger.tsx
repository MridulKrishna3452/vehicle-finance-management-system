import { useState } from 'react'
import { BookOpenCheck, Download, Printer } from 'lucide-react'
import { call, today } from '../api'
import { Field, useAction, useUI } from '../ui'
import { SearchSelect, type Opt } from '../SearchSelect'
import { DocModal, GenericDoc, type Spec } from '../docs'
import { genericPdf, ledgerPdf, savePdf } from '../pdf'
import { LedgerRegister } from '../registers'
import { financierLedgerSpec } from '../specs'

/** Reports → Financial Ledger: one financier's ledger for a period (financier:ledger in core.ts, the single place the
 *  ledger is worked out). The screen and the printout are both drawn from financierLedgerSpec, so they always match.
 *  Printing only reads the generated report; it never writes anything. */
const fyStart = () => { const d = today(); const y = Number(d.slice(0, 4)); return Number(d.slice(5, 7)) >= 4 ? `${y}-04-01` : `${y - 1}-04-01` }

function SpecView({ s }: { s: Spec }) {
  return (
    <div className="space-y-4">
      {s.sections.map((sec, i) => (
        <div key={i} className="rounded-lg border border-line overflow-hidden" data-section={sec.heading}>
          {sec.heading && <div className="px-4 py-2.5 bg-desk-panel border-b border-line text-[13px] font-semibold text-ink">{sec.heading}</div>}
          <div className={i === s.sections.length - 1 ? 'max-h-[460px] overflow-y-auto' : ''}>
            <table className="w-full">
              <thead className="sticky top-0 z-[1]"><tr>{sec.columns.map((c) => <th key={c.label} className={`th ${c.right ? 'num' : ''}`}>{c.label}</th>)}</tr></thead>
              <tbody>
                {sec.rows.map((r, ri) => <tr key={ri} className={sec.bold?.includes(ri) ? 'bg-desk-panel font-medium' : ''}>{r.map((v, ci) => <td key={ci} className={`td ${sec.columns[ci].right ? 'num whitespace-nowrap' : ''} ${ci === 0 ? 'whitespace-nowrap' : ''}`}>{v}</td>)}</tr>)}
                {!sec.rows.length && <tr><td colSpan={sec.columns.length} className="td text-center text-slate-500 py-4">No entries in this period</td></tr>}
                {sec.foot && <tr className="bg-desk-panel font-semibold text-ink">{sec.foot.map((v, ci) => <td key={ci} className={`td ${sec.columns[ci].right ? 'num whitespace-nowrap' : ''}`}>{v}</td>)}</tr>}
              </tbody>
            </table>
          </div>
        </div>))}
      {s.note && <p className="text-[11.5px] text-slate-500">{s.note}</p>}
    </div>
  )
}

export default function FinancierLedger() {
  const run = useAction()
  const { toast } = useUI()
  const [fin, setFin] = useState<Opt | null>(null)
  const [from, setFrom] = useState(fyStart())
  const [to, setTo] = useState(today())
  const [errs, setErrs] = useState<Record<string, string>>({})
  const [d, setD] = useState<any>(null)
  const [busy, setBusy] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [view, setView] = useState<'register' | 'itemised'>('register') // the ledger register, or the statement itemised by type

  const search = async (q: string) => (await call<any[]>('agents:list', { search: q, includeInactive: true }))
    .map((a) => ({ id: String(a.id), label: a.name, sub: [a.company, a.agent_code, a.status === 'inactive' ? 'Inactive' : ''].filter(Boolean).join(' · ') }))
  const gen = async () => {
    const e: Record<string, string> = {}
    if (!fin) e.fin = 'Select the financier.'
    if (!from) e.from = 'Select the From date.'
    if (!to) e.to = 'Select the To date.'
    if (from && to && from > to) e.to = 'To date must be on or after the From date.'
    setErrs(e)
    if (Object.keys(e).length) { toast(Object.values(e)[0], 'err'); return }
    setBusy(true)
    try { const r = await run(() => call('financier:ledger', { agent_id: Number(fin!.id), from, to })); if (r) setD(r) } finally { setBusy(false) }
  }
  const spec = d ? financierLedgerSpec(d) : null
  const pdfName = d ? `financier-ledger-${d.financier.agent_code}-${d.from}-to-${d.to}${view === 'register' ? '' : '-itemised'}.pdf` : ''
  const exportPdf = async () => {
    try { const p = await savePdf(view === 'register' ? ledgerPdf(d) : genericPdf(spec!), pdfName); if (p) toast('PDF saved to ' + p) } catch (e: any) { toast('Could not save PDF: ' + e.message, 'err') }
  }

  return (
    <div className="card p-5" id="fin-ledger">
      <h3 className="font-semibold flex items-center gap-2 mb-1"><BookOpenCheck size={17} /> Financier Ledger</h3>
      <p className="text-slate-500 mb-4">Customer receipts, finance agreements, other transactions and settlements of one financier, with the balance carried forward from earlier periods.</p>
      <div className="grid grid-cols-[2fr_1fr_1fr_auto] gap-3 items-start">
        <Field label="Financier *" err={errs.fin}>
          <SearchSelect id="fl-financier" value={fin?.id ?? ''} selected={fin} search={search} invalid={!!errs.fin} placeholder="Search financier…" emptyText="No financier matches" onChange={(_, o) => { setFin(o); setErrs((x) => ({ ...x, fin: '' })) }} />
        </Field>
        <Field label="From date *" err={errs.from}><input id="fl-from" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To date *" err={errs.to}><input id="fl-to" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <div className="pt-[22px] flex gap-2">
          <button id="fl-generate" className="btn-primary" disabled={busy} onClick={gen}>{busy ? 'Generating…' : 'Generate Ledger'}</button>
          {d && <button id="fl-print" className="btn-ghost" onClick={() => setPrinting(true)}><Printer size={14} /> Print Ledger</button>}
          {d && <button id="fl-pdf" className="btn-ghost" onClick={exportPdf}><Download size={14} /> Export PDF</button>}
        </div>
      </div>

      {d && <div className="mt-5 flex items-center gap-3">
        <div className="seg" role="group" aria-label="Ledger view">
          <button id="fl-view-register" aria-pressed={view === 'register'} onClick={() => setView('register')}>Ledger register</button>
          <button id="fl-view-itemised" aria-pressed={view === 'itemised'} onClick={() => setView('itemised')}>Itemised statement</button>
        </div>
        <span className="text-[12px] text-slate-500">Print Ledger and Export PDF use the view shown here.</span>
      </div>}

      {d && view === 'register' && <div className="mt-4 rounded-lg border border-line bg-desk-panel p-4 overflow-x-auto" id="fl-register">
        <div className="mx-auto max-w-[900px] shadow-card border border-line"><LedgerRegister d={d} /></div>
      </div>}

      {d && spec && view === 'itemised' && <div className="mt-5" id="fl-result">
        <div className="text-center mb-4">
          <div className="text-[15px] font-bold tracking-[.12em] text-ink">{spec.title}</div>
          <div className="text-[12.5px] text-slate-500 mt-0.5">{spec.subtitle}</div>
        </div>
        <div className="grid grid-cols-6 gap-2 mb-4" id="fl-summary">
          {spec.summary!.map(([k, v], i) => (
            <div key={k} className={`rounded-lg border border-line px-3 py-2 ${i === 0 || i === 5 ? 'bg-desk-panel' : ''}`}>
              <div className="text-[11px] text-slate-500">{k}</div><div className="text-[14px] font-semibold tabular-nums text-ink">{v}</div>
            </div>))}
        </div>
        <SpecView s={spec} />
      </div>}
      {printing && spec && (view === 'register'
        ? <DocModal title="Financier Ledger" onClose={() => setPrinting(false)} render={() => <LedgerRegister d={d} />} makePdf={() => ledgerPdf(d)} fileName={pdfName} />
        : <DocModal title="Financier Financial Ledger" onClose={() => setPrinting(false)} render={() => <GenericDoc d={spec} />} makePdf={() => genericPdf(spec)} fileName={pdfName} />)}
    </div>
  )
}
