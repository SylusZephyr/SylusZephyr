// Shared sheets: meal logging, sleep logging, breathing session, weekly check-ins, weigh-in.
import * as S from '../store.js';
import * as UI from '../ui.js';
import * as G from '../gamify.js';
import { RECIPE, DELIVERY } from '../data/recipes.js';
import { CHECKINS, scoreCheckin } from '../data/content.js';
import * as Region from '../region.js';
import * as Native from '../native.js';
import { currentSlot, SLOT_LABEL, SLOT_EMOJI, sleepTargets, sleepDurationMin } from '../plan.js';
import { searchLocal, searchOnline, forPortion, lookupBarcode } from '../nutrition.js';
import { scanBarcode } from '../scanner.js';
import { tr } from '../i18n.js';
import { art } from './cook.js';

const QUICK = [
  { name: 'Light snack', kcal: 200, protein: 5, e: '' },
  { name: 'Small meal', kcal: 400, protein: 15, e: '' },
  { name: 'Normal meal', kcal: 650, protein: 30, e: '' },
  { name: 'Big meal', kcal: 900, protein: 40, e: '' },
];

// A meal logged for an earlier day (forgotten yesterday) gets the slot's usual time, not the clock's.
const SLOT_TIME = { breakfast: '09:00', lunch: '13:00', dinner: '19:00', snack: '16:00' };
export function logMeal(entry, ev, k = S.dayKey()) {
  const d = S.day(k);
  d.meals.push({ id: S.uid(), time: k === S.dayKey() ? S.hm() : SLOT_TIME[entry.slot] || '12:00', ...entry });
  if (['breakfast', 'lunch', 'dinner'].includes(entry.slot)) G.setEssential(entry.slot, true, ev, k);
  G.award(`meal_${d.meals.length}`, 10, ev, { k, silent: ['breakfast', 'lunch', 'dinner'].includes(entry.slot) });
  S.save();
}

// Correct a logged meal (portion, time or slot) without deleting and logging it again.
/** @param {string} id @param {() => void} [onDone] @param {string} [k] the day the meal is on */
/** @type {Array<[number, string]>} */
const PORTIONS = [[0.5, '½×'], [0.75, '¾×'], [1, '1×'], [1.5, '1½×'], [2, '2×']];

export function editMealSheet(id, onDone, k = S.dayKey()) {
  const d = S.day(k); const m = d.meals.find((x) => x.id === id); if (!m) return;
  const slots = ['breakfast', 'lunch', 'dinner', 'snack']; let slot = m.slot || 'snack'; const from = slot;
  // Built-in names are stored in English and shown translated; keep the stored name unless it was changed.
  const shown = tr(m.name);
  UI.openSheet(`<h2>Edit meal</h2>
    <div class="field"><label for="em-name">Name</label><input id="em-name" value="${UI.esc(shown)}"></div>
    <div class="seg mb12" role="group" aria-label="Meal">${slots.map((s) => `<button data-emslot="${s}" class="${s === slot ? 'on' : ''}">${SLOT_LABEL[s]}</button>`).join('')}</div>
    <div class="field"><label>Portion</label><div class="seg" role="group" aria-label="Portion">${PORTIONS.map(([f, l]) => `<button data-emportion="${f}" class="${f === 1 ? 'on' : ''}"><span dir="ltr">${l}</span></button>`).join('')}</div></div>
    <div class="grid2">
      <div class="field"><label for="em-kcal">kcal</label><input id="em-kcal" type="number" inputmode="numeric" min="1" max="5000" value="${m.kcal}"></div>
      <div class="field"><label for="em-p">Protein (g)</label><input id="em-p" type="number" inputmode="numeric" min="0" max="300" value="${m.protein ?? 0}"></div>
    </div>
    <div class="field"><label for="em-time">Time</label><input id="em-time" type="time" value="${m.time || S.hm()}"></div>
    <button class="btn primary block mt8" id="em-save">Save</button>`, {
    onMount: (el, close) => {
      el.querySelectorAll('[data-emslot]').forEach((b) => b.onclick = () => { slot = b.dataset.emslot; el.querySelectorAll('[data-emslot]').forEach((x) => x.classList.toggle('on', x === b)); });
      // Portion scales what was logged ("I only ate half"), so the numbers don't have to be worked out by hand.
      el.querySelectorAll('[data-emportion]').forEach((b) => b.onclick = () => {
        const f = +b.dataset.emportion; el.querySelectorAll('[data-emportion]').forEach((x) => x.classList.toggle('on', x === b));
        el.querySelector('#em-kcal').value = String(Math.max(1, Math.round(m.kcal * f))); el.querySelector('#em-p').value = String(Math.round((m.protein ?? 0) * f));
      });
      el.querySelector('#em-save').onclick = (ev) => {
        const kcal = parseInt(el.querySelector('#em-kcal').value, 10); const protein = parseInt(el.querySelector('#em-p').value, 10);
        if (!(kcal >= 1 && kcal <= 5000)) { UI.toast('Enter calories between 1 and 5000', ''); el.querySelector('#em-kcal').focus(); return; }
        const time = el.querySelector('#em-time').value;
        Object.assign(m, { name: ((v) => (!v || v === shown ? m.name : v))(el.querySelector('#em-name').value.trim()), kcal, protein: protein >= 0 && protein <= 300 ? protein : m.protein, slot, time: /^\d{2}:\d{2}$/.test(time) ? time : m.time });
        const MAIN = ['breakfast', 'lunch', 'dinner'];
        // Moved out of the only breakfast, lunch or dinner: that meal is no longer done.
        if (from !== slot && MAIN.includes(from) && d.checks[from] && !d.meals.some((x) => x.slot === from)) G.setEssential(from, false, null, k);
        if (MAIN.includes(slot)) G.setEssential(slot, true, ev, k);
        S.save(); UI.toast('Saved', ''); close(); onDone && onDone();
      };
    },
  });
}

// The meal someone usually has in a slot: the same entry on at least 2 of the last 14 days.
// Today offers it as a one-tap log ("Egg paratha again?").
export function usualMeal(slot, today = S.dayKey()) {
  const st = S.get(); const counts = new Map();
  for (let i = 1; i <= 14; i++) {
    const d = st.days[S.addDays(today, -i)]; if (!d) continue;
    const seenToday = new Set();
    for (const m of d.meals || []) {
      if (m.slot !== slot || !m.name) continue; const key = m.name.toLowerCase(); if (seenToday.has(key)) continue; seenToday.add(key);
      const c = counts.get(key) || { n: 0, last: m }; c.n++; counts.set(key, c);
    }
  }
  const best = [...counts.values()].filter((c) => c.n >= 2).sort((a, b) => b.n - a.n)[0];
  if (!best) return null;
  const { name, kcal, protein, recipeId, grams } = best.last;
  return { name, kcal, protein, recipeId, grams, slot };
}

// Distinct recent entries across all days, newest first — the fastest way to log a repeat meal.
function recentEntries(limit = 8) {
  const st = S.get(); const seen = new Set(); const out = [];
  const keys = Object.keys(st.days).sort().reverse().slice(0, 30);
  for (const k of keys) for (const m of [...(st.days[k].meals || [])].reverse()) {
    const key = (m.name || '').toLowerCase(); if (!key || seen.has(key)) continue;
    seen.add(key); out.push({ name: m.name, kcal: m.kcal, protein: m.protein, recipeId: m.recipeId, grams: m.grams });
    if (out.length >= limit) return out;
  }
  return out;
}

// Many people eat the same few things most days, so a day that is still empty can take the day before's
// meals in one tap. For today only meals already past on the clock are copied, so a morning tap doesn't log
// dinner ahead of time. Returns null when there is nothing to copy.
/** @param {string} k the day being filled */
export function sameAsDayBefore(k = S.dayKey()) {
  const st = S.get(); if ((st.days[k]?.meals || []).length) return null;
  const prev = st.days[S.addDays(k, -1)]?.meals || [];
  // Clock times compared from the day's rollover hour, so at 00:30 (still "today") the evening counts as past.
  const since = (/** @type {string} */ t) => { const [h, mi] = t.split(':').map(Number); return ((h - S.DAY_ROLLOVER_HOUR) * 60 + mi + 1440) % 1440; };
  const now = since(S.hm()); const meals = k === S.dayKey() ? prev.filter((m) => !m.time || since(m.time) <= now) : prev;
  if (!meals.length) return null;
  return { meals, kcal: meals.reduce((t, m) => t + (+m.kcal || 0), 0) };
}
/** @param {string} k @param {Event} [ev] @param {() => void} [onDone] */
export function copyDayBefore(k, ev, onDone) {
  const src = sameAsDayBefore(k); if (!src) return;
  const d = S.day(k); const ticked = { ...d.checks };
  for (const m of src.meals) { const copy = { ...m }; delete copy.id; logMeal(copy, ev, k); }
  const added = d.meals.map((m) => m.id);
  onDone && onDone();
  UI.undoToast(src.meals.length === 1 ? '1 meal copied' : `${src.meals.length} meals copied`, () => {
    d.meals = d.meals.filter((m) => !added.includes(m.id));
    for (const s of ['breakfast', 'lunch', 'dinner']) if (!ticked[s]) G.setEssential(s, false, null, k);
    S.save(); onDone && onDone();
  });
}

export function mealSheet(onDone, preset = {}) {
  let slot = preset.slot || currentSlot();
  const st = S.get(); st.myMeals = st.myMeals || [];
  const day = preset.day || S.dayKey(); const same = sameAsDayBefore(day);
  const recents = recentEntries();
  const recent = [...new Set(Object.values(st.days).flatMap((d) => d.meals.map((m) => m.recipeId)).filter(Boolean))].slice(-6).reverse();
  const favs = st.favorites;
  const picks = [...new Set([...favs, ...recent, 'egg_paratha', 'chicken_cheese_wrap', 'airfryer_chicken_curry', 'shaker_smoothie'])].slice(0, 10).map((id) => RECIPE[id]).filter(Boolean);
  const entryRow = (m, attr) => `<button class="list-item" ${attr}><div class="grow min0"><b class="ellipsis db">${UI.esc(m.name)}</b><div class="muted small">${m.kcal} kcal · ${m.protein} g protein</div></div><span class="add-dot" aria-hidden="true">${UI.ICON.plus}</span></button>`;
  const html = () => `<h2>Log a meal</h2>
    <div class="seg mt12" id="slotseg">${Object.keys(SLOT_LABEL).map((s) => `<button data-slot="${s}" class="${s === slot ? 'on' : ''}">${SLOT_LABEL[s].split(' ')[0]}</button>`).join('')}</div>
    <div class="row mt12 gap8"><label class="searchbar grow">${UI.ICON.search}<input id="food-q" type="search" placeholder="Search food — naan, 鸡蛋, Snickers…" autocomplete="off"></label>
      <button class="icon-btn sz44" id="scan-btn" aria-label="Scan a barcode">${UI.ICON.barcode}</button></div>
    <div id="food-res"></div>
    <div id="meal-rest">
    ${same ? `<button class="list-item card tight mt16 m0" data-sameday><div class="li-ico">${UI.ICON.meal}</div><div class="grow min0"><b>${day === S.dayKey() ? 'Same as yesterday' : 'Same as the day before'}</b><div class="muted small"><span>${same.meals.length === 1 ? '1 meal' : `${same.meals.length} meals`}</span> · <span>${same.kcal} kcal</span></div></div><span class="add-dot" aria-hidden="true">${UI.ICON.plus}</span></button>` : ''}
    ${st.myMeals.length ? `<div class="kicker mt16">My meals</div><div class="card tight m0">${st.myMeals.map((m, i) => entryRow(m, `data-my="${i}"`)).join('')}</div>` : ''}
    ${recents.length ? `<div class="kicker mt16">Recent</div><div class="card tight m0">${recents.map((m, i) => entryRow(m, `data-recent="${i}"`)).join('')}</div>` : ''}
    <div class="kicker mt16">Your recipes</div>
    <div class="carousel mini">${picks.map((r) => `<button class="ccard" data-rec="${r.id}"><div class="ph-wrap ${art(r).cls}" style="${art(r).style}">${art(r).emoji}</div><div class="cc-body"><div class="cc-name">${UI.esc(r.name)}</div><div class="cc-meta">${r.kcal} kcal · ${r.protein} g</div></div></button>`).join('')}</div>
    <div class="kicker mt16">Quick estimate</div>
    <div class="grid2">${QUICK.map((q, i) => `<button class="btn quick-est" data-quick="${i}"><span>${q.name}</span><span class="muted small">${q.kcal} kcal</span></button>`).join('')}</div>
    ${Region.inChina() ? `<div class="kicker mt16">Delivery (Meituan 清真)</div>
    <div class="chips">${DELIVERY.map((d) => `<button class="chip" data-del="${d.id}">${UI.esc(d.name)}</button>`).join('')}</div>` : ''}
    <div class="kicker mt16">Something else</div>
    <div class="field mt0"><input id="cust-name" placeholder="e.g. Lamb samsa ×2"></div>
    <div class="grid2 mt8"><input id="cust-kcal" type="number" inputmode="numeric" min="1" max="5000" placeholder="kcal"><input id="cust-p" type="number" inputmode="numeric" placeholder="protein g (optional)"></div>
    <label class="row mt12 gap10"><input type="checkbox" id="cust-save" class="sz20"><span class="small">Save to My meals</span></label>
    <button class="btn block mt12" id="cust-add">Add</button></div>`;
  UI.openSheet(html(), {
    onMount: (sh, close) => {
      const wire = () => {
        sh.querySelectorAll('[data-slot]').forEach((b) => b.onclick = () => { slot = b.dataset.slot; sh.querySelectorAll('[data-slot]').forEach((x) => x.classList.toggle('on', x === b)); });
        const finish = (entry, ev) => { logMeal({ slot, ...entry }, ev, preset.day); close(); UI.toast(`${SLOT_LABEL[slot]} logged`, SLOT_EMOJI[slot]); onDone && onDone(); };
        sh.querySelectorAll('[data-quick]').forEach((b) => b.onclick = (ev) => { const q = QUICK[b.dataset.quick]; finish({ name: q.name, kcal: q.kcal, protein: q.protein }, ev); });
        sh.querySelector('[data-sameday]')?.addEventListener('click', (ev) => { close(); copyDayBefore(day, ev, onDone); });
        sh.querySelectorAll('[data-recent]').forEach((b) => b.onclick = (ev) => finish({ ...recents[+b.dataset.recent] }, ev));
        sh.querySelectorAll('[data-my]').forEach((b) => b.onclick = (ev) => { const m = st.myMeals[+b.dataset.my]; finish({ name: m.name, kcal: m.kcal, protein: m.protein }, ev); });
        sh.querySelector('#scan-btn').onclick = async () => {
          const code = await scanBarcode(); if (!code) return;
          res.innerHTML = '<p class="small muted mt12">Looking up ' + UI.esc(code) + '…</p>'; rest.style.display = 'none';
          const f = await lookupBarcode(code);
          if (f) portion(f);
          else { res.innerHTML = `<div class="card tight mt12"><b>Not found</b><p class="small muted mt8">${navigator.onLine ? 'This product isn’t in Open Food Facts yet.' : 'You’re offline.'} Enter it below as “Something else”.</p></div>`; rest.style.display = ''; }
        };
        sh.querySelectorAll('[data-rec]').forEach((b) => b.onclick = (ev) => { const r = RECIPE[b.dataset.rec]; finish({ name: r.name, recipeId: r.id, kcal: r.kcal, protein: r.protein }, ev); });
        sh.querySelectorAll('[data-del]').forEach((b) => b.onclick = (ev) => { const r = DELIVERY.find((x) => x.id === b.dataset.del); finish({ name: r.name, delivery: true, kcal: r.kcal, protein: r.protein }, ev); });
        // Food search
        const q = sh.querySelector('#food-q'), res = sh.querySelector('#food-res'), rest = sh.querySelector('#meal-rest');
        let found = [], timer = null, seq = 0;
        const row = (f, i) => `<button class="rwide" data-food="${i}"><div class="thumb thumb-sm">${f.image ? `<img src="${UI.esc(f.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" class="img-cover">` : UI.ICON.meal.replace("<svg", "<svg width=\"22\" height=\"22\" class=\"faint\"")}</div>
          <div class="grow min0"><div class="ellipsis fw7">${UI.esc(f.name)}</div><div class="muted small ellipsis">${f.brand ? `<span>${UI.esc(f.brand)}</span> · ` : ''}<span>${forPortion(f, f.portionG).kcal} kcal</span> · <span>${UI.esc(f.portionLabel)}</span></div></div>
          <span class="pill ${f.source === 'Revive' ? 'amber' : 'blue'}">${f.source === 'Revive' ? 'Built-in' : 'Online'}</span></button>`;
        const paint = (loading) => {
          const term = q.value.trim(); const none = term && !found.length && !loading;
          // Nothing found: say why when offline, and show the quick sizes and custom entry right here (no dead end).
          const why = navigator.onLine ? 'No match. Log it with a quick size or as your own meal below.' : 'You’re offline, so packaged foods can’t be looked up. Log it with a quick size or as your own meal below.';
          res.innerHTML = found.length ? found.map(row).join('') + (loading ? '<p class="tiny muted mt8">Searching online…</p>' : '') : (term ? (loading ? '<p class="small muted">Searching…</p>' : `<p class="small muted">${why}</p>`) : '');
          rest.style.display = term && !none ? 'none' : '';
          const cn = /** @type {HTMLInputElement} */ (sh.querySelector('#cust-name')); if (none && !cn.value) cn.value = term;
          res.querySelectorAll('[data-food]').forEach((b) => b.onclick = () => portion(found[+b.dataset.food]));
        };
        q.addEventListener('input', () => {
          clearTimeout(timer); const term = q.value; const my = ++seq;
          found = searchLocal(term); paint(term.trim().length >= 2);
          if (term.trim().length < 2) return;
          timer = setTimeout(async () => { const online = await searchOnline(term); if (my !== seq) return; found = [...found, ...online.filter((o) => !found.some((f) => f.name.toLowerCase() === o.name.toLowerCase()))].slice(0, 25); paint(false); }, 550);
        });
        const portion = (f) => {
          let grams = f.portionG;
          const draw = () => { const n = forPortion(f, grams); return `<div class="card tight mt12"><div class="row">${f.image ? `<img src="${UI.esc(f.image)}" alt="" referrerpolicy="no-referrer" class="img-44">` : ''}<div class="grow"><b>${UI.esc(f.name)}</b><div class="muted small">${f.kcal100} kcal · ${f.protein100} g protein per 100 g</div></div></div>
            <div class="chips mt12"><span class="muted small">${UI.esc(f.portionLabel)}</span>${PORTIONS.filter(([m]) => m !== 0.75).map(([m, l]) => `<button class="chip ${Math.abs(grams - f.portionG * m) < 0.5 ? 'on' : ''}" data-mult="${m}"><span dir="ltr">${l}</span></button>`).join('')}</div>
            <div class="row mt12"><input id="food-g" type="number" inputmode="decimal" value="${Math.round(grams)}" class="w110"><span class="muted">grams</span><div class="grow te"><span dir="auto"><b class="fs-lg">${n.kcal}</b> ${tr('kcal')} · <b>${n.protein}</b> ${tr('g')}</span></div></div>
            <label class="row mt12 gap10"><input type="checkbox" id="food-save" class="sz20"><span class="small">Save to My meals</span></label>
            <div class="grid2 mt12"><button class="btn" data-back>Back</button><button class="btn primary" data-logfood>Log it</button></div></div>`; };
          const mount = () => {
            res.innerHTML = draw();
            res.querySelectorAll('[data-mult]').forEach((b) => b.onclick = () => { grams = f.portionG * +b.dataset.mult; mount(); });
            res.querySelector('#food-g').onchange = (e) => { grams = Math.min(3000, Math.max(1, +(/** @type {HTMLInputElement} */ (e.target)).value || f.portionG)); mount(); };
            res.querySelector('[data-back]').onclick = () => paint(false);
            res.querySelector('[data-logfood]').onclick = (ev) => {
              const n = forPortion(f, grams);
              if (res.querySelector('#food-save').checked) { const nm = `${f.name} (${Math.round(grams)} g)`; if (!st.myMeals.some((m) => m.name === nm)) { st.myMeals.unshift({ id: S.uid(), name: nm, kcal: n.kcal, protein: n.protein }); st.myMeals = st.myMeals.slice(0, 12); } }
              finish({ name: f.name, kcal: n.kcal, protein: n.protein, grams: Math.round(grams), food: f.source }, ev);
            };
          };
          mount();
        };
        sh.querySelector('#cust-add').onclick = (ev) => {
          const name = sh.querySelector('#cust-name').value.trim() || 'Meal'; const kcal = parseInt(sh.querySelector('#cust-kcal').value, 10);
          // A blank or impossible number must not land in the day's totals (the quick sizes cover "about this much").
          if (!(kcal >= 1 && kcal <= 5000)) { UI.toast('Enter calories between 1 and 5000', ''); sh.querySelector('#cust-kcal').focus(); return; }
          const pv = parseInt(sh.querySelector('#cust-p').value, 10); const protein = pv >= 0 && pv <= 300 ? pv : Math.round(kcal * 0.04);
          if (sh.querySelector('#cust-save').checked && !st.myMeals.some((m) => m.name.toLowerCase() === name.toLowerCase())) { st.myMeals.unshift({ id: S.uid(), name, kcal, protein }); st.myMeals = st.myMeals.slice(0, 12); }
          finish({ name, kcal, protein }, ev);
        };
      };
      wire();
    },
  });
}

export function sleepSheet(onDone) {
  const d = S.day(); const st = S.get();
  // "Woke up" starts at the time now only when it's plausibly the morning after (the window in which
  // Today offers "Log last night"); late at night that would record a 20-hour sleep.
  const dm = (min) => ((min - S.DAY_ROLLOVER_HOUR * 60) + 1440) % 1440;
  const anchor = S.minutesOf(st.profile.wakeAnchor); const now = S.minutesOf(S.hm());
  const wakeGuess = dm(now) >= dm(anchor) - 120 && dm(now) < dm(anchor) + 300 ? S.hm() : st.profile.wakeAnchor;
  // Bed time for "today" is stored on the day you woke up (last night's bedtime).
  UI.openSheet(`<h2>Log sleep</h2><p class="muted small">Last night’s bedtime and this morning’s wake-up.</p>
    <div class="grid2 mt12">
      <div class="field"><label>Fell asleep</label><input type="time" id="sl-bed" value="${d.sleep.bed || st.profile.currentBedtime}"></div>
      <div class="field"><label>Woke up</label><input type="time" id="sl-wake" value="${d.sleep.wake || wakeGuess}"></div>
    </div>
    <div class="field"><label>Sleep quality</label>${UI.scaleButtons('q', 5, d.sleep.q ?? null, ['', '', '', '', ''], true)}</div>
    <label class="row mt12 gap10"><input type="checkbox" id="sl-me" ${d.sleep.morningErection ? 'checked' : ''} class="sz22"><span>Morning erection noticed <span class="muted small">(private)</span></span></label>
    <button class="btn primary block mt16" id="sl-save">Save</button>`, {
    onMount: (sh, close) => {
      let q = d.sleep.q ?? null;
      sh.querySelectorAll('[data-scale="q"] button').forEach((b) => b.onclick = () => { q = +b.dataset.v; sh.querySelectorAll('[data-scale="q"] button').forEach((x) => x.classList.toggle('on', x === b)); });
      sh.querySelector('#sl-save').onclick = (ev) => {
        const bed = sh.querySelector('#sl-bed').value; const wake = sh.querySelector('#sl-wake').value;
        const mins = sleepDurationMin(bed, wake);
        if (mins == null) { UI.toast('Enter both times', ''); return; }
        if (mins < 60 || mins > 16 * 60) { UI.toast(`That would be ${Math.floor(mins / 60)} h ${mins % 60} min of sleep. Check the times.`, ''); return; }
        const onAnchor = saveSleep({ bed, wake, q, morningErection: sh.querySelector('#sl-me').checked }, ev);
        close(); onDone && onDone();
        UI.toast(onAnchor ? 'Woke up on time — sleep plan on track' : 'Sleep logged', '');
      };
    },
  });
}

/** Save all data as a JSON file: the native share sheet on phones, a download elsewhere. */
export async function exportBackup() {
  const st = S.get(); st.lastExportAt = Date.now(); S.save();
  const name = `revive-${S.dayKey()}.json`;
  if (await Native.shareFile(name, S.exportJSON(), 'Revive data')) return;
  const blob = new Blob([S.exportJSON()], { type: 'application/json' }); const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
}

/** Record last night's sleep for today. Ticks the sleep essential when the wake-up is within 45 min
 *  of the anchor; returns whether it was. */
export function saveSleep({ bed, wake, q = null, morningErection = false }, ev) {
  const st = S.get(); const d = S.day();
  Object.assign(d.sleep, { bed, wake, q, morningErection });
  G.award('sleep_log', 15, ev);
  const diff = Math.abs(((S.minutesOf(wake) - S.minutesOf(st.profile.wakeAnchor) + 720 + 1440) % 1440) - 720);
  if (diff <= 45) G.setEssential('sleep', true, ev);
  S.save();
  return diff <= 45;
}

/** Last night as planned: yesterday's target bedtime and the wake anchor. */
export function plannedSleep() {
  return { bed: sleepTargets(S.addDays(S.dayKey(), -1)).bed, wake: S.get().profile.wakeAnchor };
}

// Breathing session: in 4, hold 2 (optional), out 6.
/** @param {{ minutes?: number, onDone?: () => void }} [opts] */
export function breathing({ minutes = 2, onDone } = {}) {
  const total = minutes * 60; let t = 0; let timer = null; let running = true;
  const phases = [{ n: 'Breathe in', s: 4, cls: 'big' }, { n: 'Breathe out', s: 6, cls: 'small' }];
  UI.fullscreen(`<div class="trainer">
    <div class="row between w100"><button class="icon-btn" data-x>${UI.ICON.close}</button><div class="muted" id="br-left"></div><div class="w40"></div></div>
    <div class="orb-wrap"><div class="orb cool" id="orb"></div></div>
    <div class="phase" id="br-phase">Get comfortable</div>
    <div class="meta mt8">Belly breathing · in through the nose, slow out through the mouth</div>
  </div>`, {
    onMount: (w, close) => {
      const orb = w.querySelector('#orb'); const ph = w.querySelector('#br-phase'); const left = w.querySelector('#br-left');
      let pi = 0; let pt = 0;
      const step = () => {
        if (!running) return;
        const p = phases[pi];
        if (pt === 0) { ph.textContent = p.n; orb.style.setProperty('--t', p.s + 's'); orb.className = 'orb cool ' + p.cls; UI.haptic(10); }
        pt++; t++;
        left.textContent = `${Math.floor((total - t) / 60)}:${S.pad((total - t) % 60)}`;
        if (pt >= p.s) { pt = 0; pi = (pi + 1) % phases.length; }
        if (t >= total) { running = false; clearInterval(timer); close(); finish(); }
      };
      const finish = () => {
        const d = S.day(); d.breath = (d.breath || 0) + 1; S.save();
        G.award(`breath_${d.breath}`, 15, null); UI.toast('Breathing done — nervous system calmer', ''); onDone && onDone();
      };
      setTimeout(() => { timer = setInterval(step, 1000); step(); }, 800);
      w.querySelector('[data-x]').onclick = () => { running = false; clearInterval(timer); close(); };
    },
  });
}

export function checkinSheet(type, onDone) {
  const def = CHECKINS[type]; const wk = S.weekKey(); const st = S.get();
  const prev = st.checkins[wk]?.[type]?.answers || [];
  const answers = [...prev];
  const body = () => def.qs.map((q, i) => `<div class="card tight"><div class="mb8 fw7">${i + 1}. ${UI.esc(q.q)}</div>
    <div class="col gap6">${q.a.map((a, j) => `<button class="chip ${answers[i] === j ? 'on' : ''} chip-answer" data-q="${i}" data-a="${j}">${UI.esc(a)}</button>`).join('')}</div></div>`).join('');
  UI.openSheet(`<h2>${def.e} ${UI.esc(def.title)}</h2><p class="muted small mb12">${UI.esc(def.note)}</p><div id="ci-body">${body()}</div>
    <button class="btn primary block mt8" id="ci-save">Save check-in</button>`, {
    onMount: (sh, close) => {
      const wire = () => sh.querySelectorAll('[data-q]').forEach((b) => b.onclick = () => {
        answers[+b.dataset.q] = +b.dataset.a; UI.haptic(6);
        sh.querySelectorAll(`[data-q="${b.dataset.q}"]`).forEach((x) => x.classList.toggle('on', x === b));
      });
      wire();
      sh.querySelector('#ci-save').onclick = async (ev) => {
        if (answers.filter((a) => a != null).length < def.qs.length) { UI.toast('Answer every question', ''); return; }
        const score = scoreCheckin(type, answers);
        st.checkins[wk] = st.checkins[wk] || {}; st.checkins[wk][type] = { answers, score, at: Date.now() };
        S.save(); G.award(`checkin_${type}_${wk}`, 40, ev, { once: true }); G.checkBadges(); close();
        if (type === 'mood' && score.flag) {
          UI.openSheet(`<h2>Thanks for being honest </h2><p class="muted mt8">Your answers suggest worry or low mood has been bothering you a fair amount. That is common, and it is treatable — please mention it at your next doctor visit (it is already on your question list).</p>
            <div class="card mt12"><div class="kicker">If you ever feel unsafe or in crisis</div>${Region.region().crisis.map((c) => `<a class="list-item" href="tel:${c.num.replace(/[^0-9]/g, '')}"><div class="li-ico">${UI.ICON.phone}</div><div class="grow"><b>${c.num}</b><div class="muted small">${UI.esc(c.name)}</div></div></a>`).join('')}</div>
            <button class="btn block mt8" data-ok>OK</button>`, { onMount: (s2, c2) => s2.querySelector('[data-ok]').onclick = c2 });
        } else if (type === 'energy' && score.redFlag) {
          UI.openSheet(`<h2>Exertion symptoms noted </h2><p class="muted mt8">You reported dizziness, breathlessness or chest discomfort during effort this week. Please get this checked soon and avoid strenuous activity until you have. If you have chest pain or pressure now, fainting or severe breathlessness, call emergency services now.</p><a class="btn danger block mt16" href="tel:${Region.region().ambulance}">Call ${Region.region().ambulance}</a><button class="btn block mt8" data-ok>I understand</button>`, { onMount: (s2, c2) => s2.querySelector('[data-ok]').onclick = c2 });
        } else UI.toast('Check-in saved', def.e);
        onDone && onDone();
      };
    },
  });
}

// Private symptom log — factual, for the doctor. Never shown outside Track/summary.
export const SX = {
  type: ['Solo', 'With partner'],
  firm: ['Not firm', 'Larger, not hard', 'Hard, not enough', 'Hard enough', 'Fully firm'],
  kept: ['Lost it early', 'Lost it partway', 'Kept it'],
  time: ['< 1 min', '1–2 min', '2–5 min', '> 5 min', 'Did not ejaculate'],
  semen: ['Normal amount', 'Less than usual', 'None / dry'],
};
export function sxSheet(onDone) {
  const v = {};
  const row = (key, label) => `<div class="field"><label>${label}</label><div class="chips">${SX[key].map((a, i) => `<button class="chip" data-k="${key}" data-v="${i}">${a}</button>`).join('')}</div></div>`;
  UI.openSheet(`<h2>Private log</h2><p class="muted small">Quick facts for your doctor. Stays on this phone. No judgement — data helps find causes.</p>
    ${row('type', 'Type')}${row('firm', 'Firmness at best')}${row('kept', 'Kept the erection?')}${row('time', 'Time to ejaculation')}${row('semen', 'Semen')}
    <label class="row mt12 gap10"><input type="checkbox" id="sx-anx" class="sz22"><span>I felt anxious / under pressure</span></label>
    <button class="btn primary block mt16" id="sx-save">Save</button>`, {
    onMount: (sh, close) => {
      sh.querySelectorAll('[data-k]').forEach((b) => b.onclick = () => { v[b.dataset.k] = +b.dataset.v; sh.querySelectorAll(`[data-k="${b.dataset.k}"]`).forEach((x) => x.classList.toggle('on', x === b)); UI.haptic(6); });
      sh.querySelector('#sx-save').onclick = (ev) => {
        if (v.firm == null) { UI.toast('Pick firmness at least', ''); return; }
        const st = S.get(); st.sxLog = st.sxLog || []; st.sxLog.push({ date: S.dayKey(), ...v, anxious: sh.querySelector('#sx-anx').checked });
        S.save(); G.award('sx_' + st.sxLog.length, 10, ev); close(); UI.toast('Logged privately', ''); onDone && onDone();
      };
    },
  });
}

export function weighSheet(onDone) {
  const st = S.get(); const today = S.dayKey();
  // The latest weight before a day: what a new entry is compared with (never the entry it replaces).
  const before = (k) => st.weights.filter((w) => w.date < k).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  const on = (k) => st.weights.find((w) => w.date === k);
  const start = on(today) || before(today);
  UI.openSheet(`<h2>Weekly weigh-in</h2><p class="muted small">Same day each week, morning, after the toilet, before food.</p>
    <div class="grid2"><div class="field"><label for="wkg">Weight (kg)</label><input id="wkg" type="number" inputmode="decimal" step="0.1" min="30" max="200" value="${start ? start.kg : st.profile.startKg}"></div>
    <div class="field"><label for="wdate">Date</label><input id="wdate" type="date" value="${today}" max="${today}"></div></div>
    <button class="btn primary block mt16" id="wsave">Save</button>`, {
    onMount: (sh, close) => {
      const dateIn = sh.querySelector('#wdate'); const kgIn = sh.querySelector('#wkg');
      // Picking a day that already has a weight shows it, so saving corrects it.
      dateIn.onchange = () => { const w = on(dateIn.value); if (w) kgIn.value = String(w.kg); };
      sh.querySelector('#wsave').onclick = (ev) => {
        const kg = parseFloat(kgIn.value); if (!kg || kg < 30 || kg > 200) { UI.toast('Enter a valid weight', ''); return; }
        const k = dateIn.value; if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || k > today) { UI.toast('Choose a date up to today', ''); return; }
        const prev = before(k);
        st.weights = st.weights.filter((w) => w.date !== k); st.weights.push({ date: k, kg }); st.weights.sort((a, b) => a.date.localeCompare(b.date));
        S.save(); G.award(`weigh_${S.weekKey(k)}`, 30, ev); G.checkBadges(); close();
        // Words rather than a sign, which Urdu would place on the far side of the number.
        const diff = prev ? Math.round((kg - prev.kg) * 10) / 10 : 0;
        UI.toast(!prev ? 'Weight saved' : diff > 0 ? `Up ${diff.toFixed(1)} kg since last time` : diff < 0 ? `Down ${(-diff).toFixed(1)} kg since last time` : 'Same as last time', '');
        onDone && onDone();
      };
    },
  });
}

export function energySheet(onDone) {
  const d = S.day();
  let energy = d.energy, mood = d.mood, appetite = d.appetite;
  UI.openSheet(`<h2>How are you right now?</h2>
    <div class="field"><label>Energy</label>${UI.scaleButtons('energy', 5, energy, ['', '', '', '', ''], true)}</div>
    <div class="field"><label>Mood</label>${UI.scaleButtons('mood', 5, mood, ['', '', '', '', ''], true)}</div>
    <div class="field"><label>Appetite</label>${UI.scaleButtons('appetite', 5, appetite, ['', '', '', '', ''], true)}</div>
    <div class="field"><label>Journal <span class="faint">(optional, private)</span></label><textarea id="en-note" rows="3" maxlength="600" placeholder="What helped today? What got in the way?">${UI.esc(d.notes || '')}</textarea></div>
    <button class="btn primary block mt16" id="en-save">Save</button>`, {
    onMount: (sh, close) => {
      sh.querySelectorAll('[data-scale] button').forEach((b) => b.onclick = () => {
        const n = b.parentElement.dataset.scale; const v = +b.dataset.v;
        if (n === 'energy') energy = v; if (n === 'mood') mood = v; if (n === 'appetite') appetite = v;
        b.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); UI.haptic(6);
      });
      sh.querySelector('#en-save').onclick = (ev) => { d.energy = energy; d.mood = mood; d.appetite = appetite; const note = sh.querySelector('#en-note').value.trim(); if (note && note !== d.notes) G.award('journal', 10, null, { silent: true }); d.notes = note; S.save(); if ([energy, mood, appetite].some((x) => x != null)) G.award('energy_log', 10, ev); close(); onDone && onDone(); };
    },
  });
}

// Story viewer
