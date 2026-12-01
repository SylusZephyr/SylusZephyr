// Personal look: accent colour, background depth and text size. Applied as CSS variables.
import * as S from './store.js';

export const ACCENTS = [
  { id: 'ember', label: 'Ember', c1: '#ff7a45', c2: '#ff7a45', ink: '#0b0c0e', glow: 'transparent' },
  { id: 'ocean', label: 'Ocean', c1: '#3b9eff', c2: '#3b9eff', ink: '#0b0c0e', glow: 'transparent' },
  { id: 'jade', label: 'Jade', c1: '#2fd08a', c2: '#2fd08a', ink: '#0b0c0e', glow: 'transparent' },
  { id: 'violet', label: 'Violet', c1: '#9d7bff', c2: '#9d7bff', ink: '#0b0c0e', glow: 'transparent' },
  { id: 'gold', label: 'Gold', c1: '#f5b83d', c2: '#f5b83d', ink: '#0b0c0e', glow: 'transparent' },
];
export const BACKGROUNDS = [
  { id: 'midnight', label: 'Graphite', vars: {} },
  { id: 'oled', label: 'OLED black', vars: { '--bg': '#000000', '--bg2': '#050505', '--surface': '#0e0e12', '--surface2': '#16161c', '--surface3': '#202028' } },
  { id: 'slate', label: 'Navy', vars: { '--bg': '#0b0f1a', '--bg2': '#0f1422', '--surface': '#151b2b', '--surface2': '#1c2438', '--surface3': '#252f47' } },
];
export const SIZES = [
  { id: 'normal', label: 'Normal', zoom: 1 },
  { id: 'large', label: 'Large', zoom: 1.1 },
  { id: 'xl', label: 'Extra large', zoom: 1.22 },
];
const BG_KEYS = ['--bg', '--bg2', '--surface', '--surface2', '--surface3'];

export function current() {
  const t = S.get()?.settings?.theme || {};
  return {
    accent: t.accent === 'custom' && /^#[0-9a-f]{6}$/i.test(t.custom || '') ? 'custom' : ACCENTS.some((a) => a.id === t.accent) ? t.accent : 'ember',
    custom: /^#[0-9a-f]{6}$/i.test(t.custom || '') ? t.custom : '#ff7a45',
    bg: BACKGROUNDS.some((b) => b.id === t.bg) ? t.bg : 'midnight',
    size: SIZES.some((z) => z.id === t.size) ? t.size : 'normal',
  };
}

// The accent colours links and labels on dark surfaces. A custom pick that is too dark to read there
// (navy, maroon) is lightened, keeping its hue, until it reaches 4.5:1 against the lightest surface.
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
/** @param {string} hex */
export function readable(hex, on = '#252f47') {
  let out = hex;
  for (let t = 0.05; contrast(out, on) < 4.5 && t <= 1; t += 0.05) {
    out = '#' + [1, 3, 5].map((i) => { const v = parseInt(hex.slice(i, i + 2), 16); return Math.round(v + (255 - v) * t).toString(16).padStart(2, '0'); }).join('');
  }
  return out;
}

export function apply() {
  const c = current(); const root = document.documentElement.style;
  const a = c.accent === 'custom' ? ((x) => ({ c1: x, c2: x, ink: '#0b0c0e', glow: 'transparent' }))(readable(c.custom)) : ACCENTS.find((x) => x.id === c.accent);
  root.setProperty('--a1', a.c1); root.setProperty('--a2', a.c2); root.setProperty('--a-ink', a.ink); root.setProperty('--a-glow', a.glow);
  root.setProperty('--grad-warm', a.c1);
  root.setProperty('--accent', a.c1);
  const bg = BACKGROUNDS.find((x) => x.id === c.bg);
  BG_KEYS.forEach((k) => (bg.vars[k] ? root.setProperty(k, bg.vars[k]) : root.removeProperty(k)));
  root.setProperty('--zoom', String(SIZES.find((z) => z.id === c.size).zoom));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg.vars['--bg'] || '#0b0c0e');
}

export function set(patch) {
  const st = S.get(); st.settings.theme = { ...current(), ...patch }; S.save(); apply();
}
