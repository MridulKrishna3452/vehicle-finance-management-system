/**
 * Central input validation for the whole application.
 * Used by every form (while typing, on paste, on blur, on save) and by the backend (on every save/import),
 * so the same rules and messages apply everywhere.
 *
 *  - validateMobileNumber : digits only, exactly 10
 *  - validatePersonName   : letters (any language) and single spaces
 *  - validatePinCode      : digits only, exactly 6
 *  - validateEmail        : local@domain.tld
 *  - validateAadhaar      : digits only, exactly 12 (value is never echoed in messages)
 *
 * Each validator returns an error message, or null when the value is acceptable.
 * Empty values are accepted unless `required` is set.
 */
export type Rule = 'name' | 'mobile' | 'pin' | 'aadhaar' | 'email'
export type Opts = { label?: string; required?: boolean }

export const DIGIT_LENGTH: Partial<Record<Rule, number>> = { mobile: 10, pin: 6, aadhaar: 12 }
const DEFAULT_LABEL: Record<Rule, string> = { name: 'Name', mobile: 'Mobile number', pin: 'PIN code', aadhaar: 'Aadhaar number', email: 'Email' }

// letters from any script, including the combining vowel signs used by Indian scripts; words separated by one space
const NAME_RE = /^[\p{L}\p{M}]+( [\p{L}\p{M}]+)*$/u
const NAME_CHARS_RE = /^[\p{L}\p{M} ]*$/u
// practical RFC-style check: local part of letters/digits and . _ % + - ; domain labels; TLD of 2+ letters
const EMAIL_RE = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/

export const normalizeName = (v: string) => v.trim().replace(/\s+/g, ' ')
const lbl = (rule: Rule, o?: Opts) => o?.label ?? DEFAULT_LABEL[rule]

export const MSG = {
  required: (l: string) => `${l} is required.`,
  digitsOnly: (l: string) => `${l}: only digits 0–9 are allowed (no letters, spaces or symbols).`,
  tooLong: (l: string, n: number) => `${l}: cannot be more than ${n} digits.`,
  mobile: (l: string) => `${l}: enter a valid 10-digit mobile number.`,
  pin: (l: string) => `${l} must contain exactly 6 digits.`,
  aadhaar: (l: string) => `${l}: must contain exactly 12 digits.`,
  name: (l: string) => `${l}: only alphabetic characters and spaces are allowed.`,
  email: (l: string) => `${l}: enter a valid email address (e.g. name@gmail.com).`,
  emailSpace: (l: string) => `${l}: spaces are not allowed in an email address.`,
}

/* ---------- partial checks: used while typing / pasting (incomplete values are fine) ---------- */
function digitsTyping(rule: Rule, v: string, o?: Opts) {
  const l = lbl(rule, o), n = DIGIT_LENGTH[rule]!
  if (/\D/.test(v)) return MSG.digitsOnly(l)
  if (v.length > n) return MSG.tooLong(l, n)
  return null
}
export function typingProblem(rule: Rule, v: string, label?: string): string | null {
  if (!v) return null
  const o = { label }
  if (rule === 'name') return NAME_CHARS_RE.test(v) ? null : MSG.name(lbl(rule, o))
  if (rule === 'email') return /\s/.test(v) ? MSG.emailSpace(lbl(rule, o)) : null
  return digitsTyping(rule, v, o)
}

/* ---------- complete checks: used on blur, on save, and by the backend ---------- */
const empty = (rule: Rule, v: string, o?: Opts) => (!v ? (o?.required ? MSG.required(lbl(rule, o)) : null) : undefined)

export function validateMobileNumber(v: string, o?: Opts): string | null {
  const e = empty('mobile', v, o); if (e !== undefined) return e
  return digitsTyping('mobile', v, o) ?? (v.length === 10 ? null : MSG.mobile(lbl('mobile', o)))
}
export function validatePinCode(v: string, o?: Opts): string | null {
  const e = empty('pin', v, o); if (e !== undefined) return e
  return digitsTyping('pin', v, o) ?? (v.length === 6 ? null : MSG.pin(lbl('pin', o)))
}
export function validateAadhaar(v: string, o?: Opts): string | null {
  const e = empty('aadhaar', v, o); if (e !== undefined) return e
  return digitsTyping('aadhaar', v, o) ?? (v.length === 12 ? null : MSG.aadhaar(lbl('aadhaar', o)))
}
export function validatePersonName(v: string, o?: Opts): string | null {
  const n = normalizeName(v)
  const e = empty('name', n, o); if (e !== undefined) return e
  return NAME_RE.test(n) ? null : MSG.name(lbl('name', o))
}
export function validateEmail(v: string, o?: Opts): string | null {
  const t = v.trim()
  const e = empty('email', t, o); if (e !== undefined) return e
  return EMAIL_RE.test(t) && t.length <= 254 ? null : MSG.email(lbl('email', o))
}

const VALIDATORS: Record<Rule, (v: string, o?: Opts) => string | null> = {
  mobile: validateMobileNumber, pin: validatePinCode, aadhaar: validateAadhaar, name: validatePersonName, email: validateEmail,
}
/** Full check of a value for a rule (empty = OK unless required). */
export function finalProblem(rule: Rule, v: string, label?: string, required = false): string | null {
  return VALIDATORS[rule](v ?? '', { label, required })
}

/* ---------- vehicle record (Vehicle and RTO / Insurance tabs); also checked by the backend on every save ---------- */
// chassis / engine number: capital letters and digits only, any length (old chassis numbers are shorter than a 17-character VIN)
const VEHICLE_ID_RE = /^[A-Z0-9]+$/
// RC with: letters (any script), digits, spaces and the separators / - ,
const RC_WITH_RE = /^[\p{L}\p{M}0-9 /,-]+$/u
/** chassis / engine number as typed: lowercase becomes uppercase (nothing else is changed, so mistakes stay visible) */
export const toVehicleId = (v: string) => (v ?? '').toUpperCase()
/** RC owner name: English letters A–Z / a–z and spaces only */
export const RC_OWNER_MSG = 'RC owner name: only alphabetic characters and spaces are allowed.'
const RC_OWNER_RE = /^[A-Za-z ]+$/
/** what may be typed or pasted into RC owner name: anything else is dropped */
export const stripRcOwner = (v: string) => (v ?? '').replace(/[^A-Za-z ]/g, '')
export function validateRcOwner(v: string, o?: Opts): string | null {
  const t = (v ?? '').trim()
  if (!t) return o?.required ? MSG.required('RC owner name') : null
  return RC_OWNER_RE.test(t) ? null : RC_OWNER_MSG
}
export function validateVehicleId(v: string, o?: Opts): string | null {
  const t = toVehicleId(v).trim(), l = o?.label ?? 'Number'
  if (!t) return o?.required ? MSG.required(l) : null
  return VEHICLE_ID_RE.test(t) ? null : `${l}: only letters A–Z and digits 0–9 are allowed (no spaces or symbols).`
}
export function validateRcWith(v: string, o?: Opts): string | null {
  const t = (v ?? '').trim(), l = o?.label ?? 'RC with'
  if (!t) return o?.required ? MSG.required(l) : null
  return RC_WITH_RE.test(t) ? null : `${l}: only letters, digits, spaces and / - , are allowed.`
}
/** an optional from / expiry pair: only checked when both dates are entered; the same day is allowed */
export function validateDateRange(from: string, to: string, label: string): string | null {
  return from && to && to < from ? `${label}: expiry date cannot be earlier than the from date.` : null
}

/** Add Vehicle & Finance → Vehicle category: the only choices offered for new and edited vehicles (exact labels) */
export const VEHICLE_FORM_CATEGORIES = ['Two Wheeler', 'Three-Wheeler', 'Four-Wheeler', 'Six-Wheeler', 'Eight-Wheeler', 'Others'] as const
