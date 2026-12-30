declare global { interface Window { api: { call: (ch: string, payload?: unknown) => Promise<{ ok: boolean; data?: any; error?: string }> } } }

export class ApiError extends Error {}
export async function call<T = any>(channel: string, payload?: unknown): Promise<T> {
  const r = await window.api.call(channel, payload)
  if (!r.ok) throw new ApiError(r.error || 'Unknown error')
  return r.data as T
}

// ---- money (integer paise) ----
export const fmt = (p: number | null | undefined) =>
  '₹' + ((p ?? 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const fmtPdf = (p: number | null | undefined) =>
  'Rs. ' + ((p ?? 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** "1234.5" -> 123450. Returns null if invalid. No floating point maths. */
export function toPaise(s: string): number | null {
  const t = s.trim().replace(/,/g, '')
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(t)) return null
  const [r, f = ''] = t.split('.')
  return Number(r) * 100 + Number((f + '00').slice(0, 2))
}
export const fromPaise = (p: number | null | undefined) => (p == null ? '' : (p / 100).toFixed(2))

// ---- dates ----
export const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
export const addDays = (iso: string, n: number) => {
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10)
}
export const fdate = (iso?: string | null) => {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  return `${d}-${m}-${y}`
}
export const uid = () => crypto.randomUUID()
export const maskAadhaar = (last4?: string | null) => (last4 ? `XXXX XXXX ${last4}` : '—')

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
const below100 = (n: number) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : ''))
const below1000 = (n: number) => [n >= 100 ? ONES[Math.floor(n / 100)] + ' Hundred' : '', below100(n % 100)].filter(Boolean).join(' ')
/** whole number in words, Indian system: 1,25,000 → "One Lakh Twenty Five Thousand" */
function intWords(n: number): string {
  if (n === 0) return 'Zero'
  const parts: string[] = []
  const crore = Math.floor(n / 1e7)
  if (crore) parts.push(intWords(crore) + ' Crore')
  const lakh = Math.floor((n % 1e7) / 1e5)
  if (lakh) parts.push(below100(lakh) + ' Lakh')
  const thousand = Math.floor((n % 1e5) / 1000)
  if (thousand) parts.push(below100(thousand) + ' Thousand')
  if (n % 1000) parts.push(below1000(n % 1000))
  return parts.join(' ')
}
/** amount in paise → "Rupees Twelve Thousand Five Hundred and Fifty Paise Only" */
export function amountInWords(paise: number): string {
  const r = Math.floor(paise / 100), p = paise % 100
  return `Rupees ${intWords(r)}${p ? ` and ${below100(p)} Paise` : ''} Only`
}
/** payment modes offered on the entry screens (older stored values such as UPI or Cheque still display as saved).
 *  Every mode other than Cash goes through one of the bank accounts. */
export const MODES = ['Cash', 'Bank Account', 'GPay']
export { VEHICLE_FORM_CATEGORIES as VEHICLE_TYPES } from '../shared/validate' // the six vehicle categories
