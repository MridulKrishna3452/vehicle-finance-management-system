import { useEffect, useRef, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'

export type Opt = { id: string; label: string; sub?: string }

/** Searchable dropdown (combobox). Closed: shows the selected record. Open: type to search; ↑/↓ to move,
 *  Enter to pick, Esc to close the list (the surrounding dialog stays open). `search` is asked again for every
 *  query, so it can search on the server (e.g. by full Aadhaar number, which only the server can match). */
export function SearchSelect({ id, value, selected, search, onChange, placeholder, disabled, invalid, emptyText = 'No matches', clearable = true }: {
  id: string; value: string; selected: Opt | null; search: (q: string) => Promise<Opt[]>; onChange: (id: string, opt: Opt | null) => void
  placeholder: string; disabled?: boolean; invalid?: boolean; emptyText?: string; clearable?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [opts, setOpts] = useState<Opt[] | null>(null)
  const [hi, setHi] = useState(0)
  const seq = useRef(0)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const my = ++seq.current
    const t = setTimeout(() => { search(q.trim()).then((r) => { if (my === seq.current) { setOpts(r.slice(0, 50)); setHi(0) } }).catch(() => { if (my === seq.current) setOpts([]) }) }, q ? 200 : 0)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, open])
  useEffect(() => { listRef.current?.querySelector(`[data-i="${hi}"]`)?.scrollIntoView({ block: 'nearest' }) }, [hi])

  const close = () => { setOpen(false); setQ(''); setOpts(null) }
  const pick = (o: Opt) => { onChange(o.id, o); close() }
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); else setHi((h) => Math.min(h + 1, (opts?.length ?? 1) - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)) }
    else if (e.key === 'Enter' && open && opts?.[hi]) { e.preventDefault(); pick(opts[hi]) }
    else if (e.key === 'Escape' && open) { e.stopPropagation(); close() }
  }
  const shown = open ? q : selected ? selected.label + (selected.sub ? '  ·  ' + selected.sub : '') : ''
  return (
    <div className="relative">
      <input id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-invalid={!!invalid} autoComplete="off" spellCheck={false}
        className={`input pr-14 ${invalid ? 'input-err' : ''} ${disabled ? 'bg-slate-50 text-slate-600' : ''}`} disabled={disabled}
        placeholder={open && selected ? selected.label : placeholder} value={shown}
        onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={close} onKeyDown={key}
        onChange={(e) => { setOpen(true); setQ(e.target.value) }} />
      <div className="absolute inset-y-0 right-2 flex items-center gap-1 text-slate-400">
        {clearable && value && !disabled && <button type="button" tabIndex={-1} aria-label="Clear selection" className="rounded p-0.5 hover:text-slate-700 hover:bg-slate-100" onMouseDown={(e) => { e.preventDefault(); onChange('', null); close() }}><X size={13} /></button>}
        <ChevronDown size={14} className="pointer-events-none" />
      </div>
      {open && !disabled && (
        <div ref={listRef} id={`${id}-list`} role="listbox" className="absolute z-20 mt-1 w-full max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-surface shadow-lg">
          {opts == null ? <div className="px-3 py-2 text-[12px] text-slate-400">Searching…</div>
            : !opts.length ? <div className="px-3 py-2 text-[12px] text-slate-400">{emptyText}</div>
            : opts.map((o, i) => (
              <div key={o.id} data-i={i} role="option" aria-selected={o.id === value}
                className={`px-3 py-1.5 cursor-pointer ${i === hi ? 'bg-brand-50' : ''} ${o.id === value ? 'font-semibold' : ''}`}
                onMouseEnter={() => setHi(i)} onMouseDown={(e) => { e.preventDefault(); pick(o) }}>
                <div className="text-[13px] text-slate-800">{o.label}</div>
                {o.sub && <div className="text-[11px] text-slate-500">{o.sub}</div>}
              </div>))}
        </div>)}
    </div>
  )
}
