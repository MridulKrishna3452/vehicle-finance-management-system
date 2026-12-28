export class UserError extends Error {}
export const fail = (m: string): never => { throw new UserError(m) }
export const pad = (n: number, w: number) => String(n).padStart(w, '0')
export function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}`
}
export const isDate = (s: any) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s
export const reqDate = (s: any, label: string) => { if (!isDate(s)) fail(`${label} must be a valid date`); return s as string }
