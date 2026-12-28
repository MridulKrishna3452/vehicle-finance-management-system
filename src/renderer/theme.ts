/** Light / dark theme. Light is the default. The choice is kept by the main process in theme.json (the
 *  lasting copy, survives restarts) and mirrored in localStorage so the first paint already uses it. */
import { call } from './api'

export type Theme = 'light' | 'dark'
const KEY = 'vfm.theme'

export const savedTheme = (): Theme => { try { return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light' } catch { return 'light' } }

export function applyTheme(t: Theme, animate = false) {
  const root = document.documentElement
  if (animate) { root.classList.add('theme-anim'); window.setTimeout(() => root.classList.remove('theme-anim'), 320) }
  root.classList.toggle('dark', t === 'dark')
  try { localStorage.setItem(KEY, t) } catch { /* the file copy still holds it */ }
}

/** the lasting copy from the main process (authoritative after a restart) */
export const loadTheme = () => call<Theme>('app:themeGet')
export const storeTheme = (t: Theme) => call<Theme>('app:themeSet', { theme: t })
