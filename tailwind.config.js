/** Premium ERP design tokens: one palette per theme, exposed as CSS variables.
 *  Every colour class (bg-surface, text-ink, border-line, slate-*, brand-*, red-*, …) reads a variable,
 *  so switching <html class="dark"> re-themes the whole app. Light is the default. */
const plugin = require('tailwindcss/plugin')

const STEPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950]
const scale = (hexes) => Object.fromEntries(STEPS.map((s, i) => [s, hexes[i]]))

const LIGHT = {
  surface: '#FFFFFF', ink: '#172033', 'ink-soft': '#64748B', line: '#E5E9F0', scrim: '#172033', shadow: '#172033',
  desk: { bg: '#F5F7FA', panel: '#F8FAFC', soft: '#EEF2F7', sel: '#F1F5FC' },
  // primary accent #3156A3, secondary accent #5B7CCB
  brand: scale(['#F1F5FC', '#E1E9F7', '#C4D3EF', '#9DB3E2', '#7895D6', '#5B7CCB', '#3156A3', '#284789', '#20396E', '#172A52', '#0F1C38']),
  // text / borders tuned to the palette (#172033 text, #64748B secondary, #E5E9F0 borders)
  slate: scale(['#F8FAFC', '#EEF2F7', '#E5E9F0', '#CBD5E1', '#94A3B8', '#64748B', '#475569', '#334155', '#1E293B', '#172033', '#020617']),
  red: scale(['#FEF2F2', '#FEE2E2', '#FECACA', '#FCA5A5', '#F87171', '#EF4444', '#DC2626', '#B91C1C', '#991B1B', '#7F1D1D', '#450A0A']),
  emerald: scale(['#ECFDF5', '#D1FAE5', '#A7F3D0', '#6EE7B7', '#34D399', '#10B981', '#059669', '#047857', '#065F46', '#064E3B', '#022C22']),
  amber: scale(['#FFFBEB', '#FEF3C7', '#FDE68A', '#FCD34D', '#FBBF24', '#F59E0B', '#D97706', '#B45309', '#92400E', '#78350F', '#451A03']),
  orange: scale(['#FFF7ED', '#FFEDD5', '#FED7AA', '#FDBA74', '#FB923C', '#F97316', '#EA580C', '#C2410C', '#9A3412', '#7C2D12', '#431407']),
}

// dark: deep navy workspace, lighter charcoal panels, off-white text; tint steps (50–300) become dark tints, text steps (600–900) become light
const DARK = {
  surface: '#161D2B', ink: '#E7EBF2', 'ink-soft': '#8D98AC', line: '#283245', scrim: '#05080E', shadow: '#000000',
  desk: { bg: '#0F1522', panel: '#1B2333', soft: '#212A3B', sel: '#1A2540' },
  brand: scale(['#1A2540', '#1F2D4E', '#2B3F6B', '#3E5791', '#5C7BC8', '#7491DA', '#4C70C4', '#A3B8EE', '#BCCBF3', '#D6E0F8', '#EBF0FC']),
  slate: scale(['#1B2333', '#212A3B', '#2A3446', '#3A4559', '#6B778D', '#8D98AC', '#A7B1C2', '#C0C8D5', '#D6DCE5', '#E7EBF2', '#F4F6FA']),
  red: scale(['#2B1619', '#3A1C21', '#5C2830', '#83343E', '#E46B73', '#EE5D66', '#D9464F', '#F08A90', '#F5ABAF', '#F9CDD0', '#FCE6E7']),
  emerald: scale(['#10251F', '#133126', '#1B4A39', '#23664E', '#2FA877', '#34C08A', '#34A877', '#6ED8AE', '#9AE5C7', '#C4F0DE', '#E3F8EF']),
  amber: scale(['#2A2111', '#372B14', '#56421A', '#7A5D20', '#D9A13A', '#E6AE45', '#EDB654', '#F3C877', '#F7D89D', '#FAE7C2', '#FDF3E1']),
  orange: scale(['#2B1D12', '#3A2616', '#5B391D', '#804F24', '#E08A4A', '#EC8F4C', '#F09A5A', '#F4B07D', '#F7C6A1', '#FADCC6', '#FDEEE3']),
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(' ')
/** flatten {brand:{50:'#..'}} → {'--c-brand-50': 'r g b'} */
const vars = (pal) => {
  const out = {}
  for (const [k, v] of Object.entries(pal)) {
    if (typeof v === 'string') out[`--c-${k}`] = rgb(v)
    else for (const [s, hex] of Object.entries(v)) out[`--c-${k}-${s}`] = rgb(hex)
  }
  return out
}
const ref = (name) => `rgb(var(--c-${name}) / <alpha-value>)`
const refScale = (k) => Object.fromEntries(Object.keys(LIGHT[k]).map((s) => [s, ref(`${k}-${s}`)]))

module.exports = {
  content: ['./src/renderer/**/*.{html,tsx,ts}'],
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: { sans: ['"Inter Variable"', 'Inter', '"Segoe UI"', 'system-ui', 'sans-serif'] },
      colors: {
        surface: ref('surface'),
        ink: { DEFAULT: ref('ink'), soft: ref('ink-soft') },
        line: ref('line'),
        scrim: ref('scrim'),
        desk: { ...refScale('desk'), head: ref('desk-panel'), hover: ref('desk-panel'), ribbon: ref('surface'), line: ref('line') },
        brand: refScale('brand'),
        slate: refScale('slate'),
        red: refScale('red'),
        emerald: refScale('emerald'),
        amber: refScale('amber'),
        orange: refScale('orange'),
      },
      boxShadow: {
        card: '0 1px 2px rgb(var(--c-shadow) / var(--sh-a1)), 0 1px 3px rgb(var(--c-shadow) / var(--sh-a1))',
        pop: '0 12px 32px -8px rgb(var(--c-shadow) / var(--sh-a2)), 0 2px 6px rgb(var(--c-shadow) / var(--sh-a1))',
      },
      keyframes: {
        pop: { '0%': { opacity: '0', transform: 'translateY(6px) scale(.985)' }, '100%': { opacity: '1', transform: 'none' } },
        fade: { '0%': { opacity: '0' }, '100%': { opacity: '1' } },
        slidein: { '0%': { opacity: '0', transform: 'translateX(16px)' }, '100%': { opacity: '1', transform: 'none' } },
        rise: { '0%': { opacity: '0', transform: 'translateY(4px)' }, '100%': { opacity: '1', transform: 'none' } },
      },
      animation: { pop: 'pop .16s cubic-bezier(.2,.8,.2,1)', fade: 'fade .14s ease-out', slidein: 'slidein .2s cubic-bezier(.2,.8,.2,1)', rise: 'rise .18s ease-out' },
    },
  },
  plugins: [
    plugin(({ addBase }) => {
      // printed / previewed documents (.paper, #print-root) always use the light palette: they represent paper
      addBase({
        ':root, .paper, #print-root': { ...vars(LIGHT), '--sh-a1': '.04', '--sh-a2': '.18', 'color-scheme': 'light' },
        'html.dark': { ...vars(DARK), '--sh-a1': '.25', '--sh-a2': '.5', 'color-scheme': 'dark' },
      })
    }),
  ],
}
