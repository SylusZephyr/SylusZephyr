// Tiny dependency-free SVG charts.
import { tr } from './i18n.js';

// SVG text-anchor follows the writing direction: in Urdu "start" is the right edge. Charts keep time running
// left to right in every language, so labels are placed by the side they hang from, not by start/end.
const rtl = () => typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
/** @param {'left'|'right'|'middle'} hang which side of x the text sits on */
export const anchor = (hang) => (hang === 'middle' ? 'middle' : (hang === 'right') !== rtl() ? 'start' : 'end');
// Width of a label in chart units at the 12 px chart font, so axis labels can be thinned before they collide.
// Han characters are a full em; Arabic-script letters run a little wider than Latin ones.
/** @param {string} s */
export const labelWidth = (s) => [...s].reduce((w, c) => w + (/[\u2E80-\u9FFF\uFF00-\uFFEF]/.test(c) ? 12 : /[\u0600-\u06FF]/.test(c) ? 7.5 : 6.8), 0);
/** @param {{ y: number, label?: string }[]} points @param {{ h?: number, color?: string, min?: number, max?: number, band?: number[], labels?: boolean, unit?: string, goal?: number, empty?: string }} [opts] */
export function lineChart(points, { h = 140, color = '#ffb547', min, max, band, labels = true, unit = '', goal, empty = 'Log a few days to see the trend here.' } = {}) {
  const W = 340; const H = h; const pl = 30, pr = 10, pt = 12, pb = 22;
  if (!points.length) return `<p class="small muted chart-empty">${empty}</p>`;
  const ys = points.map((p) => p.y);
  let lo = min ?? Math.min(...ys, band ? band[0] : Infinity, goal ?? Infinity); let hi = max ?? Math.max(...ys, band ? band[1] : -Infinity, goal ?? -Infinity);
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
  const n = points.length;
  const X = (i) => pl + (n === 1 ? (W - pl - pr) / 2 : (i * (W - pl - pr)) / (n - 1));
  const Y = (v) => pt + (1 - (v - lo) / (hi - lo)) * (H - pt - pb);
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`).join(' ');
  const area = `${path} L${X(n - 1)},${H - pb} L${X(0)},${H - pb} Z`;
  const ticks = [lo + pad, (lo + hi) / 2, hi - pad];
  const id = 'g' + Math.random().toString(36).slice(2, 7);
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".35"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs>
    ${band ? `<rect x="${pl}" y="${Y(band[1])}" width="${W - pl - pr}" height="${Math.max(0, Y(band[0]) - Y(band[1]))}" fill="rgba(52,211,153,0.10)" rx="4"/>` : ''}
    ${goal != null ? `<line x1="${pl}" x2="${W - pr}" y1="${Y(goal)}" y2="${Y(goal)}" stroke="rgba(52,211,153,.6)" stroke-dasharray="4 4"/>` : ''}
    ${ticks.map((t) => `<line x1="${pl}" x2="${W - pr}" y1="${Y(t)}" y2="${Y(t)}" stroke="rgba(255,255,255,.06)"/><text x="${pl - 4}" y="${Y(t) + 3}" text-anchor="${anchor('left')}">${fmt(t)}${unit}</text>`).join('')}
    <path d="${area}" fill="url(#${id})"/>
    <path d="${path}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    ${points.map((p, i) => `<circle cx="${X(i)}" cy="${Y(p.y)}" r="${i === n - 1 ? 4.5 : 2.5}" fill="${i === n - 1 ? color : '#0b0f1a'}" stroke="${color}" stroke-width="2"/>`).join('')}
    ${labels ? xLabels(points.map((p) => p.label ?? ''), X).map(({ i, hang }) => `<text x="${X(i)}" y="${H - 6}" text-anchor="${anchor(hang)}">${points[i].label}</text>`).join('') : ''}
  </svg>`;
}
// The x labels that fit without touching: the newest always, then the oldest, then the rest left to right
// wherever there is room. The end labels hang inwards so they stay inside the chart.
/** @param {string[]} texts @param {(i: number) => number} X @returns {{ i: number, hang: 'left'|'right'|'middle' }[]} */
function xLabels(texts, X) {
  const n = texts.length; const GAP = 8;
  /** @type {(i: number) => 'left'|'right'|'middle'} */
  const hangOf = (i) => (n > 1 && i === n - 1 ? 'left' : n > 1 && i === 0 ? 'right' : 'middle');
  const span = (i) => { const w = labelWidth(texts[i]), x = X(i), h = hangOf(i); return h === 'right' ? [x, x + w] : h === 'left' ? [x - w, x] : [x - w / 2, x + w / 2]; };
  const taken = [];
  for (const i of n > 1 ? [n - 1, 0, ...Array.from({ length: n - 2 }, (_, k) => k + 1)] : [0]) {
    if (!texts[i]) continue;
    const [a, b] = span(i);
    if (taken.every(({ i: j }) => { const [c, d] = span(j); return b + GAP <= c || d + GAP <= a; })) taken.push({ i, hang: hangOf(i) });
  }
  return taken.sort((p, q) => p.i - q.i);
}
const fmt = (v) => (Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10);

/**
 * @param {{ y: number, label?: string, color?: string, dim?: boolean }[]} bars
 * @param {{ h?: number, color?: string, max?: number, goal?: number, empty?: string, name?: string, values?: boolean }} [opts]
 * `values` prints each day's number above its bar; `name` gives screen readers a spoken summary.
 */
export function barChart(bars, { h = 120, color = '#5aa9ff', max, goal, empty, name, values = false } = {}) {
  const W = 340; const H = h; const pb = 20, pt = values ? 18 : 8;
  if (!bars.length) return '';
  // Nothing logged yet: say how to fill the chart instead of drawing empty axes.
  if (empty && bars.every((b) => !b.y)) return `<p class="small muted chart-empty">${empty}</p>`;
  const hi = max ?? Math.max(...bars.map((b) => b.y), goal ?? 0, 1);
  const bw = (W - 10) / bars.length;
  const Y = (v) => pt + (1 - v / hi) * (H - pt - pb);
  const summary = name ? `${tr(name)}: ${bars.map((b) => `${b.label ?? ''} ${fmt(b.y)}`).join(', ')}` : '';
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" ${summary ? `role="img" aria-label="${summary}"` : 'aria-hidden="true"'}>
    ${goal ? `<line x1="0" x2="${W}" y1="${Y(goal)}" y2="${Y(goal)}" stroke="rgba(52,211,153,.6)" stroke-dasharray="4 4"/>` : ''}
    ${bars.map((b, i) => { const y = Y(Math.min(hi, b.y)); return `<rect x="${5 + i * bw + bw * 0.18}" y="${y}" width="${bw * 0.64}" height="${Math.max(0, H - pb - y)}" rx="4" fill="${b.color || color}" opacity="${b.dim ? 0.35 : 1}"/>
      <text x="${5 + i * bw + bw / 2}" y="${H - 6}" text-anchor="middle">${b.label ?? ''}</text>
      ${values && b.y > 0 ? `<text class="bar-val" x="${5 + i * bw + bw / 2}" y="${y - 5}" text-anchor="middle">${fmt(b.y)}</text>` : ''}`; }).join('')}
  </svg>`;
}

// Sleep timeline: bars from bed to wake on a 18:00 → 14:00 axis.
/** @param {{ bed: number, wake: number, label: string }[]} nights @param {{ h?: number, target?: { bed: number, wake: number } }} [opts] */
export function sleepChart(nights, { h = 160, target } = {}) {
  const pl = 34, pr = 6, pt = 6, pb = 18; const W = 340;
  // Each night gets a row tall enough for its 12 px date label; two weeks makes the chart taller, not cramped.
  const H = Math.max(h, pt + pb + nights.length * 15);
  if (!nights.length) return `<p class="small muted chart-empty">Log a few nights to see your pattern here.</p>`;
  const AX0 = 18 * 60; const SPAN = 20 * 60; // 18:00 → 14:00
  const toAx = (hhmm) => ((((hhmm - AX0) % 1440) + 1440) % 1440);
  // Fixed row height: one night is a thin bar, not a blob that fills the chart.
  const rowH = (H - pt - pb) / Math.max(7, nights.length);
  const X = (m) => pl + (m / SPAN) * (W - pl - pr);
  const hours = [20, 0, 4, 8, 12];
  return `<svg class="chart" viewBox="0 0 ${W} ${H}">
    ${hours.map((hh) => { const x = X(toAx(hh * 60)); return `<line x1="${x}" x2="${x}" y1="${pt}" y2="${H - pb}" stroke="rgba(255,255,255,.06)"/><text x="${x}" y="${H - 5}" text-anchor="middle">${hh === 0 ? '12a' : hh === 12 ? '12p' : hh > 12 ? (hh - 12) + 'p' : hh + 'a'}</text>`; }).join('')}
    ${target ? `<rect x="${X(toAx(target.bed))}" y="${pt}" width="${Math.max(0, X(toAx(target.wake)) - X(toAx(target.bed)))}" height="${H - pt - pb}" fill="rgba(167,139,250,0.08)"/>` : ''}
    ${nights.map((n, i) => { const a = toAx(n.bed), b = toAx(n.wake); const y = pt + i * rowH + rowH * 0.2; const x1 = X(a), x2 = X(b >= a ? b : a); return `<text x="${pl - 4}" y="${y + rowH * 0.3 + 4}" text-anchor="${anchor('left')}">${n.label}</text><rect x="${x1}" y="${y}" width="${Math.max(2, x2 - x1)}" height="${rowH * 0.6}" rx="${Math.min(4, rowH * 0.3)}" fill="url(#sl)"/>`; }).join('')}
    <defs><linearGradient id="sl" x1="0" x2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#5aa9ff"/></linearGradient></defs>
  </svg>`;
}
