import type React from 'react'
import { finalProblem, normalizeName, typingProblem, type Rule } from '../shared/validate'

/**
 * Shared input behaviour for every validated field in the app (masters, settings, agreement guarantors).
 *  - typing: invalid characters / extra digits are refused with a message (deleting is always allowed,
 *    so an old invalid value can be corrected)
 *  - paste: the resulting text is checked first; invalid pastes are not entered
 *  - blur: the complete value is checked (e.g. 9-digit mobile)
 * Saving must still call `ruleProblem` for each field; the backend checks again.
 */
export type RuleField = {
  rule: Rule
  label: string
  value: string
  required?: boolean
  setValue: (v: string) => void
  /** set (string) or clear (null) the field's message */
  setErr: (msg: string | null) => void
  hasErr?: boolean
}

/** Complete check used on blur and on save (names are compared after trimming extra spaces). */
export const ruleProblem = (rule: Rule, v: string, label: string, required = false) =>
  finalProblem(rule, rule === 'name' ? normalizeName(v ?? '') : v ?? '', label, required)

export function ruleProps(f: RuleField) {
  const digits = f.rule === 'mobile' || f.rule === 'pin' || f.rule === 'aadhaar'
  return {
    type: f.rule === 'email' ? 'email' : 'text',
    inputMode: (digits ? 'numeric' : f.rule === 'email' ? 'email' : undefined) as React.HTMLAttributes<HTMLInputElement>['inputMode'],
    autoComplete: 'off',
    'aria-invalid': !!f.hasErr,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      const v = e.target.value
      const p = typingProblem(f.rule, v, f.label)
      if (p && (!typingProblem(f.rule, f.value, f.label) || v.length > f.value.length)) { f.setErr(p); return }
      f.setValue(v)
      f.setErr(p)
    },
    onPaste: (e: React.ClipboardEvent<HTMLInputElement>) => {
      const el = e.currentTarget, t = e.clipboardData.getData('text')
      const next = el.value.slice(0, el.selectionStart ?? el.value.length) + t + el.value.slice(el.selectionEnd ?? el.value.length)
      const p = typingProblem(f.rule, next, f.label)
      if (p) { e.preventDefault(); f.setErr('Pasted text was not entered. ' + p) }
    },
    onBlur: () => {
      const p = ruleProblem(f.rule, f.value, f.label, f.required)
      if (p && !f.hasErr) f.setErr(p)
    },
  }
}
