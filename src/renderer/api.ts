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
export const MODES = ['Cash', 'UPI', 'Bank Transfer', 'Cheque', 'Card', 'Other']
export const VEHICLE_TYPES = ['Two Wheeler', 'Three Wheeler', 'Car', 'Commercial', 'Tractor', 'Other']
