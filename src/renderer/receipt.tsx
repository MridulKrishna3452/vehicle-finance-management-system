import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { amountInWords, fdate, fmt, maskAadhaar } from './api'

/** Data for one saved EMI receipt (`payments:receipt`). */
export type ReceiptData = {
  payment: any
  allocations: { emi_no: number; due_date: string; amount_due: number; amount: number }[]
  balance: { outstanding_before: number; outstanding_after: number } | null
  settings: Record<string, string>
  info?: { label: string; value: string }[]
}

export const receiptFileLabel = (p: any) => (p.file_no != null ? 'MK ' + String(p.file_no).padStart(4, '0') : p.agreement_no)
const emiLabel = (d: ReceiptData) =>
  d.allocations.length ? d.allocations.map((a) => `#${a.emi_no}${a.amount < a.amount_due ? ' (part)' : ''}`).join(', ') : ''
/** the business's own footer, and the standard disclaimer unless the footer already says it */
export function receiptFooter(s: Record<string, string>) {
  const footer = (s.receipt_footer ?? '').trim()
  const saysIt = /computer[\s-]?generated/i.test(footer)
  return { footer, disclaimer: saysIt ? '' : 'This is a computer-generated receipt.' }
}
/** one receipt as label / value groups: shared by the thermal receipt and its PDF so both always say the same */
export function receiptGroups(d: ReceiptData): { title: string; rows: [string, string][] }[] {
  const p = d.payment
  const bank = p.mode !== 'Cash' && p.bank_name ? p.bank_name : ''
  const keep = (rows: [string, string | null | undefined][]) => rows.filter(([, v]) => v != null && v !== '') as [string, string][]
  return [
    { title: 'Customer', rows: keep([['Name', p.customer_name], ['Aadhaar', p.customer_aadhaar_last4 ? maskAadhaar(p.customer_aadhaar_last4) : ''], ['Mobile', p.customer_mobile], ['Address', p.customer_address]]) },
    { title: 'Vehicle', rows: keep([['Reg. No.', p.reg_no], ...((p.make || p.model ? [['Make', p.make], ['Model', p.model]] : [['Make / Model', p.make_model]]) as [string, string][])]) },
    { title: 'Finance Agreement', rows: keep([['File / Agr. No.', receiptFileLabel(p)], ['Agreement Date', p.agreement_date ? fdate(p.agreement_date) : ''], ['Financier', p.agent_name], ['EMI No.', emiLabel(d)], ['EMI Amount', p.emi_amount ? fmt(p.emi_amount) : ''],
      ['Outstanding (before)', d.balance ? fmt(d.balance.outstanding_before) : '']]) },
    // the transaction reference is printed once, with the receipt number at the top
    { title: 'Payment', rows: keep([['Payment Date', fdate(p.payment_date)], ['Payment Mode', p.mode], ['Bank / Account', bank]]) },
  ]
}

/** Narrow (80 mm) thermal-style EMI payment receipt. Fixed colours (not the app theme): it is a piece of paper. */
export function ThermalReceipt({ d }: { d: ReceiptData }) {
  const p = d.payment
  const s = d.settings
  const { footer, disclaimer } = receiptFooter(s)
  const Row = ({ k, v, strong }: { k: string; v: React.ReactNode; strong?: boolean }) => (
    <div className={`tr-row${strong ? ' tr-strong' : ''}`}><span className="tr-k">{k}</span><span className="tr-v">{v}</span></div>
  )
  return (
    <div className="thermal" data-receipt={p.receipt_no}>
      <div className="tr-head tr-line">
        {s.logo && <img src={s.logo} alt="" className="tr-logo" />}
        {s.business_name && <div className="tr-biz">{s.business_name}</div>}
        {s.business_address && <div className="tr-small tr-pre">{s.business_address}</div>}
        {s.phones && <div className="tr-small">Phone: {s.phones}</div>}
        {(d.info ?? []).map((i, n) => <div key={n} className="tr-small">{i.label}: {i.value}</div>)}
      </div>
      <div className="tr-sep" />
      <div className="tr-title tr-line">EMI PAYMENT RECEIPT</div>
      {p.status === 'void' && <div className="tr-flag tr-void tr-line">*** VOIDED ***</div>}
      <div className="tr-line">
        <Row k="Receipt No." v={p.receipt_no} strong />
        <Row k="Receipt Date" v={fdate(p.payment_date)} />
        {p.txn_ref && <Row k="Txn Reference" v={p.txn_ref} />}
      </div>
      {receiptGroups(d).map((g) => g.rows.length > 0 && (
        <div key={g.title} className="tr-line">
          <div className="tr-sep" />
          <div className="tr-group">{g.title}</div>
          {g.rows.map(([k, v]) => <Row key={k} k={k} v={v} />)}
        </div>
      ))}
      <div className="tr-sep" />
      <div className="tr-amount tr-line">
        <div className="tr-amount-label">Amount Received</div>
        <div className="tr-amount-value">{fmt(p.amount)}</div>
        <div className="tr-words">{amountInWords(p.amount)}</div>
      </div>
      {d.balance && (
        <div className="tr-line">
          <div className="tr-group">Balance</div>
          <Row k="Previous Outstanding" v={fmt(d.balance.outstanding_before)} />
          <Row k="Amount Received" v={`− ${fmt(p.amount)}`} />
          <div className="tr-rule" />
          <Row k="Remaining Outstanding" v={fmt(d.balance.outstanding_after)} strong />
        </div>
      )}
      <div className="tr-sep" />
      <div className="tr-foot tr-line">
        <div className="tr-thanks">Received with thanks.</div>
        {footer && <div className="tr-small">{footer}</div>}
        <div className="tr-sign"><span>Authorised Signatory</span></div>
        {disclaimer && <div className="tr-small tr-muted">{disclaimer}</div>}
      </div>
    </div>
  )
}

/** The receipt printer on the right of EMI Receipt. `job` changes (new key) start a print run with `job.d`.
 *  Idle: the printer waits with an empty slot. Printing: light on, roller turning, paper feeding out of the slot
 *  as the receipt is printed line by line. Done: the whole receipt stays visible. */
export function ReceiptPrinter({ job, onDone, scroller }: { job: { key: number; d: ReceiptData } | null; onDone?: (key: number) => void; scroller?: React.RefObject<HTMLElement | null> }) {
  const paper = useRef<HTMLDivElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<'idle' | 'printing' | 'done'>('idle')
  const [height, setHeight] = useState<number | 'auto'>(0)
  const [dur, setDur] = useState(0)

  useLayoutEffect(() => {
    if (!job) { setPhase('idle'); setHeight(0); return }
    const full = paper.current?.scrollHeight ?? 0
    const ms = Math.round(Math.min(2600, Math.max(1500, full * 2.1))) // short and steady: about 2 seconds
    setPhase('printing'); setDur(0); setHeight(0)
    let follow = 0
    const t1 = window.setTimeout(() => { // a beat for the light and roller to start, then the paper feeds
      setDur(ms); setHeight(full)
      const sc = scroller?.current
      if (sc && feed.current) { // keep the emerging edge in view while it prints
        const tick = () => {
          const f = feed.current
          if (f) {
            const edge = f.getBoundingClientRect().bottom - sc.getBoundingClientRect().top + sc.scrollTop
            const want = edge - sc.clientHeight + 28
            if (want > sc.scrollTop) sc.scrollTop = want
          }
          follow = requestAnimationFrame(tick)
        }
        follow = requestAnimationFrame(tick)
      }
    }, 380)
    const t2 = window.setTimeout(() => {
      cancelAnimationFrame(follow)
      setPhase('done'); setDur(0); setHeight('auto')
      scroller?.current?.scrollTo({ top: 0, behavior: 'smooth' }) // finish showing the receipt from its top
      onDone?.(job.key)
    }, 380 + ms + 120)
    return () => { clearTimeout(t1); clearTimeout(t2); cancelAnimationFrame(follow) }
  }, [job?.key])

  return (
    <div className={`rp rp-${phase}`} id="receipt-printer" data-phase={phase}>
      <div className="rp-machine" aria-hidden="true">
        <div className="rp-body">
          <div className="rp-panel">
            <span className="rp-led" />
            <span className="rp-status">{phase === 'printing' ? 'Printing' : phase === 'done' ? 'Ready' : 'Standby'}</span>
            <span className="rp-grille" />
          </div>
          <div className="rp-slot"><div className="rp-roller" /></div>
        </div>
      </div>
      <div className="rp-feed" ref={feed} style={{ height: height === 'auto' ? 'auto' : height, transitionDuration: `${dur}ms` }}>
        <div className="rp-paper" ref={paper}>{job && <ThermalReceipt d={job.d} />}<div className="rp-tear" /></div>
        {phase === 'printing' && <div className="rp-head-glow" />}
      </div>
      {phase === 'idle' && <div className="rp-hint" id="receipt-hint">Your receipt will appear here</div>}
    </div>
  )
}

/** a receipt printed on its own (thermal roll or A4): put it into #print-root and open the print dialog */
export function usePrintRoot() {
  const [node, setNode] = useState<HTMLElement | null>(null)
  useEffect(() => {
    let root = document.getElementById('print-root')
    if (!root) { root = document.createElement('div'); root.id = 'print-root'; document.body.appendChild(root) }
    setNode(root)
  }, [])
  return node
}
