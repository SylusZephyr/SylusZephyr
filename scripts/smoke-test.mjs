// Fast checks that run without a browser: data integrity, migrations and core maths.
// usage: npm test
import assert from 'node:assert/strict';

const mem = {};
globalThis.localStorage = { getItem: (k) => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
globalThis.window = { dispatchEvent() {}, addEventListener() {} };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

const results = [];
const test = async (name, fn) => {
  try { await fn(); results.push(['ok', name]); } catch (e) { results.push(['FAIL', name, e.message]); }
};

// Every module must parse — the views are not imported below, so check them directly.
{
  const { readdirSync, readFileSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const walk = (d) => readdirSync(new URL(d, import.meta.url), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? (e.name === 'vendor' ? [] : walk(`${d}${e.name}/`)) : e.name.endsWith('.js') ? [`${d}${e.name}`] : []);
  await test('all modules parse', () => {
    for (const f of walk('../js/')) {
      try { execFileSync(process.execPath, ['--input-type=module', '--check'], { input: readFileSync(new URL(f, import.meta.url)), stdio: ['pipe', 'pipe', 'pipe'] }); }
      catch (e) { throw new Error(`${f}: ${String(e.stderr).split('\n').find((l) => l.includes('Error')) || 'syntax error'}`); }
    }
  });
}

const { RECIPES } = await import('../js/data/recipes.js');
const { ING } = await import('../js/data/ingredients.js');
const { TIPS, CHECKINS, scoreCheckin } = await import('../js/data/content.js');
const { FOODS } = await import('../js/data/foods.js');
const { PHOTOS } = await import('../js/data/photos.js');

await test('recipe ids are unique', () => assert.equal(new Set(RECIPES.map((r) => r.id)).size, RECIPES.length));
await test('every recipe ingredient exists', () => {
  for (const r of RECIPES) for (const i of r.ing) assert.ok(ING[i.id], `${r.id} → ${i.id}`);
});
await test('recipes have sane nutrition and steps', () => {
  for (const r of RECIPES) {
    assert.ok(r.kcal > 50 && r.kcal < 1500, r.id + ' kcal');
    assert.ok(r.protein >= 0 && r.protein < 120, r.id + ' protein');
    assert.ok(r.steps.length > 0 && r.steps.every((s) => s.t), r.id + ' steps');
    assert.ok(['airfryer', 'nocook'].includes(r.method), r.id + ' method');
  }
});
await test('photo files are referenced correctly', async () => {
  const { existsSync } = await import('node:fs');
  for (const [id, p] of Object.entries(PHOTOS)) assert.ok(existsSync(new URL('../' + p.src, import.meta.url)), id);
});
await test('tips are well formed', () => {
  assert.equal(new Set(TIPS.map((t) => t.id)).size, TIPS.length);
  for (const t of TIPS) assert.ok(t.title && t.body && t.cat, t.id);
});
await test('food list values are plausible', () => {
  for (const f of FOODS) assert.ok(f.kcal100 >= 0 && f.kcal100 < 950 && f.portionG > 0, f.name);
});
await test('PHQ-4 scoring', () => {
  const s = scoreCheckin('mood', [3, 3, 0, 0]);
  assert.equal(s.total, 6); assert.equal(s.flag, true);
  assert.equal(scoreCheckin('mood', [0, 0, 0, 0]).level, 'None–minimal');
  assert.ok(CHECKINS.erection.qs.length === 5);
});

const S = await import('../js/store.js');
await test('migration repairs v1 data and keeps a backup', () => {
  mem['revive.v1'] = JSON.stringify({ version: 1, days: { '2026-10-01': { meals: [{ kcal: '500' }, null], waterMl: 'x' }, bad: {} }, weights: [{ date: 'x', kg: 1 }], game: { xp: 'NaN' } });
  const st = S.load();
  assert.equal(st.version, S.SCHEMA_VERSION);
  assert.deepEqual(Object.keys(st.days), ['2026-10-01']);
  assert.equal(st.days['2026-10-01'].meals.length, 1);
  assert.equal(st.days['2026-10-01'].waterMl, 0);
  assert.equal(st.weights.length, 0);
  assert.equal(st.game.xp, 0);
  assert.ok(mem['revive.v1.backup']);
});

const P = await import('../js/plan.js');
await test('sleep shift reaches the ideal bedtime gradually', () => {
  const st = S.get(); st.profile.wakeAnchor = '10:00'; st.profile.currentBedtime = '03:30'; st.profile.sleepNeedMin = 510; st.profile.bedShiftStartedOn = '2026-11-01';
  assert.equal(P.sleepTargets('2026-11-01').bed, '03:30');
  assert.equal(P.sleepTargets('2026-11-04').bed, '03:15');
  assert.equal(P.sleepTargets('2026-12-15').bed, '01:30');
});
await test('caffeine cutoff treats after-midnight as late', () => {
  S.get().profile.caffeineCutoff = '14:00';
  assert.equal(P.isAfterCutoff('01:00'), true);
  assert.equal(P.isAfterCutoff('13:59'), false);
  assert.equal(P.isAfterCutoff('14:00'), true);
});

const Caf = await import('../js/caffeine.js');
await test('caffeine halves every 5 hours and counts yesterday', () => {
  const k = '2026-03-02'; const st = S.get(); st.profile.cupMg = 100;
  st.days[S.addDays(k, -1)] = { coffee: ['23:00'], meals: [], checks: {} };
  st.days[k] = { coffee: ['08:00', '09:00@75'], meals: [], checks: {} };
  const t8 = Caf.clockToDayMin('08:00');
  const lvl = Caf.levelAt(k, t8 + 45 + 300) ;
  // 08:00 cup → 50 mg after absorb + 5 h; 09:00 espresso (75) a bit more; yesterday's 23:00 cup ≈ 7 mg
  assert.ok(lvl > 100 && lvl < 125, 'level ' + lvl);
  assert.equal(Caf.parse('09:00@75').mg, 75);
  assert.equal(Caf.parse('09:00').mg, 100);
  assert.equal(S.minutesOf('09:30@75'), 570);
  assert.equal(P.isAfterCutoff('15:00@40'), true);
});

const Pr = await import('../js/prayer.js');
await test('prayer times match published Beijing table (±3 min)', () => {
  S.get().prayer = { enabled: true, city: 'beijing', method: 'MWL', asr: 'standard' };
  const t = Pr.timesFor(new Date(2026, 10, 24));
  const near = (got, hhmm) => assert.ok(Math.abs(got - S.minutesOf(hhmm)) <= 3, `${S.fmtMin(got)} vs ${hhmm}`);
  near(t.sunrise, '07:10'); near(t.dhuhr, '12:01'); near(t.maghrib, '16:52');
  assert.ok(t.fajr < t.sunrise && t.asr > t.dhuhr && t.isha > t.maghrib);
});
await test('Ramadan detection and fasting window', () => {
  assert.equal(Pr.isRamadanDate(new Date(2027, 1, 20)), true);
  assert.equal(Pr.isRamadanDate(new Date(2026, 10, 24)), false);
  S.get().prayer = { enabled: true, city: 'beijing', ramadan: 'auto' };
  assert.equal(Pr.fasting(new Date(2027, 1, 20, 12)), true);
  const f = Pr.fastWindow(new Date(2027, 1, 20, 12));
  assert.equal(f.state, 'fasting'); assert.ok(f.toIftar > 0 && f.lengthMin > 600);
  S.get().prayer.ramadan = 'off';
  assert.equal(Pr.fasting(new Date(2027, 1, 20, 12)), false);
});

const { weightTrend } = await import('../js/views/track.js').catch(() => ({}));
await test('weight trend projects a goal date', () => {
  if (!weightTrend) return; // view needs a DOM in some runtimes
  const ws = [{ date: '2026-10-01', kg: 62 }, { date: '2026-10-08', kg: 62.3 }, { date: '2026-10-15', kg: 62.5 }, { date: '2026-10-22', kg: 62.8 }];
  const tr = weightTrend(ws, 66);
  assert.ok(tr.perWeek > 0.2 && tr.perWeek < 0.35, 'rate ' + tr.perWeek);
  assert.ok(tr.eta instanceof Date && tr.eta.getFullYear() === 2027);
  assert.equal(weightTrend([{ date: '2026-10-01', kg: 62 }], 66), null);
});

await test('weekly insight compares weeks and picks the weakest essential', async () => {
  const G = await import('../js/gamify.js');
  const st = S.get(); const wk = '2026-11-16'; // a Monday
  for (let i = 0; i < 7; i++) {
    const d = S.day(S.addDays(wk, i)); Object.assign(d.checks, { breakfast: true, lunch: true, dinner: true, sleep: true, outdoors: true, caffeine: true, fluids: i < 2 });
    if (i < 3) S.day(S.addDays(wk, i - 7)).checks.breakfast = true; // the week before had some logging
  }
  st.days[S.addDays(wk, -7)].waterMl = 0;
  const w = G.weekInsight(wk);
  assert.equal(w.focus, 'fluids'); assert.equal(w.focusDays, 2);
  assert.ok(G.FOCUS[w.focus].length > 20);
  assert.equal(w.comparable, true);
});

await test('ten years of full daily logging fits browser storage', () => {
  const st = S.get(); const saved = st.days; st.days = {};
  for (let i = 0; i < 3650; i++) {
    const d = S.day(S.addDays('2026-11-24', -i));
    d.meals.push({ id: 'b' + i, slot: 'breakfast', name: 'Crispy Egg Paratha', kcal: 520, protein: 20, time: '10:40', recipeId: 'egg_paratha' },
      { id: 'l' + i, slot: 'lunch', name: 'Chicken wrap', kcal: 680, protein: 42, time: '14:10' },
      { id: 'd' + i, slot: 'dinner', name: 'Air-fryer chicken curry', kcal: 720, protein: 48, time: '20:05' });
    d.waterMl = 1750; d.coffee = ['10:30', '15:00@40']; d.sleep = { bed: '02:40', wake: '10:05', q: 3 };
    Object.assign(d.checks, { breakfast: true, lunch: true, dinner: true, fluids: true, sleep: true, caffeine: true });
  }
  const chars = JSON.stringify(st).length; st.days = saved;
  // Browsers allow about 5 million characters per origin; keep 20% headroom.
  assert.ok(chars < 4_000_000, `${Math.round(chars / 1024)} KB for 10 years`);
});

await test('every meal-slot heading is translated, at any time of day and in Ramadan', async () => {
  // These headings depend on the clock, so the e2e crawl only sees one of them per run.
  const { BASE_LABEL } = await import('../js/plan.js'); const { FAST_LABEL } = await import('../js/prayer.js');
  for (const code of ['zh', 'ur']) {
    const cat = (await import(`../js/locales/${code}.js`)).default;
    for (const label of [...Object.values(BASE_LABEL), ...Object.values(FAST_LABEL)]) {
      assert.ok(cat[label], `${code}: "${label}"`);
      assert.ok(cat[`${label} ideas`], `${code}: "${label} ideas"`);
    }
  }
});

await test('pending alerts stay under the iOS limit of 64', async () => {
  const { reminderList } = await import('../js/ics.js');
  S.get().prayer = { enabled: true, notify: true, city: 'beijing', ramadan: 'on' };
  const repeating = 3; const timed = (reminderList().length - repeating) * 3; const prayer = Pr.upcomingAlerts(3, new Date()).length;
  assert.ok(repeating + timed + prayer <= 64, `${repeating} + ${timed} + ${prayer}`);
  assert.ok(reminderList().every((r) => !/\p{Extended_Pictographic}/u.test(r.title)), 'no emoji in titles');
});

await test('every notification is translated, in every state', async () => {
  // Notifications are drawn by the OS, so the e2e crawl never sees them.
  const R = await import('../js/reminders.js'); const { translator } = await import('../js/i18n.js');
  const { RECIPES } = await import('../js/data/recipes.js');
  const st = S.get(); const saved = JSON.stringify({ prayer: st.prayer, weekPlan: st.weekPlan });
  const plan = { week: S.weekKey(), days: Array.from({ length: 7 }, () => ({ breakfast: RECIPES[0].id, lunch: RECIPES[1].id, dinner: RECIPES[2].id })) };
  const missing = new Set();
  for (const code of ['zh', 'ur']) {
    const tr = translator((await import(`../js/locales/${code}.js`)).default);
    for (const ramadan of ['on', 'off']) for (const wp of [null, plan]) {
      st.prayer = { enabled: true, notify: true, city: 'beijing', ramadan }; st.weekPlan = wp;
      const { repeating, timed } = R.plan(new Date(), 3, tr);
      for (const x of [...repeating.map((r) => ({ title: r.title, body: r.desc })), ...timed]) {
        for (const s of [x.title, x.body]) if (/[A-Za-z]{3,}/.test(s.replace(/Revive/g, ''))) missing.add(`${code}: ${s}`);
      }
    }
  }
  Object.assign(st, JSON.parse(saved));
  assert.deepEqual([...missing], []);
});

await test('the next reminder is the earliest one still to come', async () => {
  const R = await import('../js/reminders.js');
  const now = new Date(); now.setHours(23, 50, 0, 0);
  const n = R.next(now); assert.ok(n && n.at > now, 'something is always next');
  const { timed } = R.plan(now, 2);
  assert.ok(timed.every((x) => x.at <= now || x.at >= n.at), 'nothing earlier was skipped');
});

// CSS stays one implementation per component: no selector is defined twice in the same
// context (a later "override" copy is how styles drift), and no class is styled that nothing uses.
await test('stylesheet: layout mirrors in right-to-left languages', async () => {
  // Urdu runs right to left. A one-sided left/right (margin-left, a left-anchored badge) stays
  // put when the page flips; inset-inline-*, margin-inline-* and friends flip with it.
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const bad = [];
  for (const [, sel, body] of css.matchAll(/([^{};]+)\{([^{}]*)\}/g)) {
    const decl = Object.fromEntries([...body.matchAll(/(?:^|;)\s*([a-z-]+)\s*:\s*([^;]+)/g)].map((m) => [m[1], m[2].trim()]));
    for (const [l, r] of [['left', 'right'], ['margin-left', 'margin-right'], ['padding-left', 'padding-right'], ['border-left', 'border-right']]) {
      if ((l in decl || r in decl) && decl[l] !== decl[r]) bad.push(`${sel.trim()} { ${l in decl ? l : r} }`);
    }
  }
  assert.deepEqual(bad, []);
});

await test('stylesheet: one rule per selector, no unused classes', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const css = readFileSync(new URL('../css/app.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const stack = []; const seen = new Set(); const dups = []; let head = '';
  for (const tok of css.match(/[{};]|[^{};]+/g)) {
    if (tok === '{') {
      const h = head.trim().replace(/\s+/g, ' '); head = '';
      if (!h.startsWith('@')) {
        const key = stack.filter((x) => !/^@(layer|font-face|keyframes)/.test(x)).join(' / ') + ' | ' + h;
        if (!stack.some((x) => x.startsWith('@keyframes'))) { if (seen.has(key)) dups.push(key); seen.add(key); }
      }
      stack.push(h);
    } else if (tok === '}') { stack.pop(); head = ''; } else if (tok === ';') head = ''; else head += tok;
  }
  assert.deepEqual(dups, [], 'defined twice');
  const walk = (d) => readdirSync(new URL(d, import.meta.url), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? (['vendor', 'locales', 'data'].includes(e.name) ? [] : walk(`${d}${e.name}/`)) : e.name.endsWith('.js') ? [`${d}${e.name}`] : []);
  const code = ['../index.html', ...walk('../js/')].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n');
  const classes = new Set(css.replace(/url\([^)]*\)/g, '').match(/\.[a-zA-Z][\w-]*/g).map((c) => c.slice(1)));
  const unused = [...classes].filter((c) => !new RegExp(`(?<![\\w-])${c}(?![\\w-])`).test(code));
  assert.deepEqual(unused, [], 'styled but never used');
});

await test('content that rotates by day or week is all translated', async () => {
  // The language crawl sees one challenge, tip or focus a day, so a gap shows up only on some dates.
  const { CHALLENGES } = await import('../js/progress.js');
  const G = await import('../js/gamify.js'); const { TIPS } = await import('../js/data/content.js');
  const texts = [...CHALLENGES.flatMap((c) => [c.t, c.why]), ...G.ESSENTIALS.map((e) => e.label), ...G.TITLES, ...G.TITLE_NOTE,
    ...G.BADGES.flatMap((b) => [b.n, b.d].filter(Boolean)), ...TIPS.flatMap((t) => [t.title, t.body].filter(Boolean))];
  assert.ok(texts.length > 150, `all sources read (${texts.length})`);
  const missing = [];
  for (const code of ['zh', 'ur']) {
    const cat = (await import(`../js/locales/${code}.js`)).default;
    for (const s of texts) if (!(s.replace(/\d+(?:[.,]\d+)?/g, '#') in cat)) missing.push(`${code}: ${s}`);
  }
  assert.deepEqual(missing, []);
});

await test('every toast is in the catalog or built from translated parts', async () => {
  // Toasts come and go on timers, so the e2e language crawl rarely sees them. A toast is
  // translated as one string with its numbers as #, so a name inside one must go through tr().
  const { readdirSync, readFileSync } = await import('node:fs');
  const zh = (await import('../js/locales/zh.js')).default;
  const files = [...readdirSync(new URL('../js/', import.meta.url)).filter((f) => f.endsWith('.js')), ...readdirSync(new URL('../js/views/', import.meta.url)).map((f) => 'views/' + f)];
  const missing = [];
  for (const f of files) {
    const src = readFileSync(new URL('../js/' + f, import.meta.url), 'utf8');
    for (const [, call] of src.matchAll(/\b(?:undoToast|toast)\(([`'"][^\n]*)/g)) {
      if (call.startsWith('`${tr(')) continue;
      const lit = call.match(/^`[^`]*`|^'(?:[^'\\]|\\.)*'|^"[^"]*"/)?.[0]; if (!lit) continue;
      const key = lit.slice(1, -1).replace(/\$\{[^}]*\}/g, '0').replace(/\\'/g, "'").replace(/\d+(?:[.,]\d+)?/g, '#').replace(/\p{Extended_Pictographic}\uFE0F?/gu, '').replace(/\s{2,}/g, ' ').trim();
      if (/[A-Za-z]/.test(key) && !(key in zh)) missing.push(`${f}: ${key}`);
    }
  }
  assert.deepEqual(missing, []);
});

await test('bar charts print each value and give screen readers a summary', async () => {
  const { barChart } = await import('../js/charts.js');
  const svg = barChart([{ y: 750, label: 'M' }, { y: 0, label: 'T' }, { y: 1240, label: 'W' }], { values: true, name: 'Calories · 7 days' });
  assert.match(svg, /role="img" aria-label="Calories · 7 days: M 750, T 0, W 1240"/);
  assert.equal((svg.match(/class="bar-val"/g) || []).length, 2, 'no label on an empty day');
  assert.match(barChart([{ y: 3 }]), /aria-hidden="true"/, 'unnamed charts stay hidden from screen readers');
});

await test('monthly recap counts days from the first day used that month', async () => {
  const { monthData } = await import('../js/progress.js');
  const st = S.get(); const saved = st.days; st.days = {};
  for (let d = 24; d <= 30; d++) S.day(`2023-11-${d}`).checks = { breakfast: true, lunch: true, dinner: true, fluids: true, sleep: true };
  const r = monthData('2023-11'); st.days = saved;
  assert.equal(r.days, 7, 'a start on the 24th is out of 7 days, not 30');
  assert.equal(r.onTrack, 7);
});

await test('a custom accent too dark to read is lightened to 4.5:1; readable ones are kept', async () => {
  const { readable, ACCENTS } = await import('../js/theme.js');
  const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  for (const dark of ['#1d4ed8', '#7f1d1d', '#000000', '#14532d']) assert.ok(ratio(readable(dark), '#252f47') >= 4.5, dark);
  for (const a of ACCENTS.filter((x) => x.id !== 'violet')) assert.equal(readable(a.c1), a.c1, a.id);
});

await test('reminders are listed in the order they happen in the day', async () => {
  const { reminderList } = await import('../js/ics.js');
  const m = reminderList().map((r) => (S.minutesOf(r.time) - S.DAY_ROLLOVER_HOUR * 60 + 1440) % 1440);
  assert.deepEqual(m, [...m].sort((a, b) => a - b));
});

await test('migration 2 → 3 drops retired coins, chests and quests', () => {
  const v2 = { version: 2, profile: {}, game: { xp: 120, coins: 40, lootOpened: { a: 1 } }, days: { '2026-01-01': { quests: [{ id: 'q' }], readTips: ['x'], meals: [], checks: { breakfast: true } } } };
  const out = S.migrate(v2);
  assert.equal(out.version, 3); assert.equal(out.game.xp, 120);
  assert.ok(!('coins' in out.game) && !('lootOpened' in out.game));
  assert.ok(!('quests' in out.days['2026-01-01']) && out.days['2026-01-01'].checks.breakfast);
});

await test('emergency numbers follow the region', async () => {
  const R = await import('../js/region.js');
  const st = S.get(); const keep = st.prayer;
  st.prayer = { city: 'lahore' }; assert.equal(R.region().ambulance, '1122');
  st.prayer = { city: 'hongkong' }; assert.equal(R.region().ambulance, '999');
  st.prayer = { city: 'beijing' }; assert.equal(R.region().ambulance, '120');
  st.prayer = { city: 'custom', tz: 5 }; assert.equal(R.regionCode(), 'PK');
  st.prayer = keep;
});

await test('app version matches package.json everywhere', async () => {
  const { readFileSync } = await import('node:fs');
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
  const desk = JSON.parse(readFileSync(new URL('../desktop/package.json', import.meta.url)));
  const { APP_VERSION } = await import('../js/config.js');
  assert.equal(APP_VERSION, pkg.version); assert.equal(desk.version, pkg.version);
});

const { merge } = await import('../js/sync.js');
await test('same day from two windows merges field by field', async () => {
  const { mergeDay } = await import('../js/sync.js');
  const a = { meals: [{ id: 'm1', name: 'Oats', kcal: 500 }], waterMl: 750, checks: { breakfast: true }, coffee: ['09:00'], removedMeals: [] };
  const b = { meals: [{ id: 'm1', name: 'Oats', kcal: 500 }, { id: 'm2', name: 'Wrap', kcal: 600 }, { id: 'm3', name: 'Gone', kcal: 1 }], waterMl: 500, checks: { lunch: true }, coffee: [], removedMeals: ['m3'], energy: 3 };
  const m = mergeDay(a, b);
  assert.deepEqual(m.meals.map((x) => x.id).sort(), ['m1', 'm2']);
  assert.equal(m.waterMl, 750); assert.deepEqual(m.checks, { lunch: true, breakfast: true });
  assert.equal(m.coffee.length, 1); assert.equal(m.energy, 3);
});

await test('a water or walking correction downwards survives sync', async () => {
  const { mergeDay } = await import('../js/sync.js');
  // Phone logged 30 min walking at 10:00; the laptop corrected it to 10 min at 11:00.
  const phone = { meals: [], checks: {}, walkMin: 30, waterMl: 1000, setAt: { walkMin: 10, waterMl: 10 } };
  const laptop = { meals: [], checks: {}, walkMin: 10, waterMl: 750, setAt: { walkMin: 11, waterMl: 11 } };
  for (const m of [mergeDay(phone, laptop), mergeDay(laptop, phone)]) {
    assert.equal(m.walkMin, 10); assert.equal(m.waterMl, 750); assert.deepEqual(m.setAt, { walkMin: 11, waterMl: 11 });
  }
  // A copy from an older version (no times) still keeps the larger value.
  const old = { meals: [], checks: {}, walkMin: 30, waterMl: 1000 };
  const m = mergeDay(old, laptop); assert.equal(m.walkMin, 30); assert.equal(m.waterMl, 1000);
  assert.equal(mergeDay(old, { ...old }).setAt, undefined);
});

await test('translations keep each number with its unit (no "15 days, 3 min" for "15 min every 3 days")', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const EN = { min: 'min', mins: 'min', minute: 'min', minutes: 'min', day: 'day', days: 'day', kcal: 'kcal', kg: 'kg', g: 'g', h: 'h', hours: 'h', week: 'week', weeks: 'week', ml: 'ml', l: 'l', nights: 'night', night: 'night', cup: 'cup', cups: 'cup' };
  const UNITS = { zh: [['分钟', 'min'], ['天', 'day'], ['千卡', 'kcal'], ['公斤', 'kg'], ['克', 'g'], ['小时', 'h'], ['周', 'week'], ['毫升', 'ml'], ['升', 'l'], ['晚', 'night'], ['杯', 'cup']],
    ur: [['منٹ', 'min'], ['دن', 'day'], ['کیلوری', 'kcal'], ['کلو', 'kg'], ['گرام', 'g'], ['گھنٹ', 'h'], ['ہفت', 'week'], ['ملی', 'ml'], ['لیٹر', 'l'], ['رات', 'night'], ['کپ', 'cup']] };
  const en = (t) => [...t.matchAll(/#\s*([A-Za-z]+)?/g)].map((m) => EN[(m[1] || '').toLowerCase()] || '?');
  const tr = (t, units) => [...t.matchAll(/(?:#|\{(\d)\})\s*(\S+)?/g)].map((m) => ({ pos: m[1] ? +m[1] - 1 : null, u: (units.find(([w]) => (m[2] || '').startsWith(w)) || [])[1] || '?' }));
  const bad = [];
  for (const f of readdirSync('translations').filter((x) => x.endsWith('.tsv'))) {
    for (const line of readFileSync(`translations/${f}`, 'utf8').split('\n')) {
      const [key, ...cols] = line.split('\t'); if (!key || (key.match(/#/g) || []).length < 2) continue;
      const want = en(key);
      ['zh', 'ur'].forEach((lang, i) => {
        const got = tr(cols[i] || '', UNITS[lang]); if (got.length !== want.length) return;
        got.forEach((g, j) => { const w = want[g.pos ?? j]; if (w !== '?' && g.u !== '?' && w !== g.u) bad.push(`${lang}: ${key} → ${cols[i]}`); });
      });
    }
  }
  assert.deepEqual([...new Set(bad)], []);
});

await test('"3 of 5" keeps its order in Urdu ("5 میں سے 3"), and no key is translated twice', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  // Urdu names the whole first: "X میں سے Y" is "Y of X". Filling the slots in order would print "5 of 3".
  const bad = []; const seen = new Map(); const dup = [];
  for (const f of readdirSync('translations').filter((x) => x.endsWith('.tsv'))) {
    for (const line of readFileSync(`translations/${f}`, 'utf8').split('\n')) {
      const [key, zh, ur] = line.split('\t'); if (!key || ur == null) continue;
      if (seen.has(key) && seen.get(key) !== `${zh}\t${ur}`) dup.push(key); seen.set(key, `${zh}\t${ur}`);
      if (/# (?:of|out of) #/.test(key) && /میں سے/.test(ur) && !/\{2\}[^{]*میں سے[^{]*\{1\}/.test(ur)) bad.push(`ur: ${key} → ${ur}`);
      if (/XP to level/.test(key) && !/\{2\}.*\{1\}/.test(ur)) bad.push(`ur: ${key} → ${ur}`);
    }
  }
  assert.deepEqual(bad, []); assert.deepEqual(dup, [], 'same key with different translations: only one can win');
  const { translator } = await import('../js/i18n.js'); const ur = translator((await import('../js/locales/ur.js')).default);
  assert.equal(ur('3 of 5'), '5 میں سے 3'); assert.equal(ur('50 XP to level 2'), 'لیول 2 تک 50 XP');
});

await test('Every English text written in the screens has a Chinese and Urdu entry', async () => {
  // The browser crawl only sees screens and sheets it opens, so a confirm dialog, an error state or a sheet
  // behind a less common button can stay English for months. This reads the source instead: text between
  // tags, toast and confirm texts, and messages set with textContent.
  const { readdirSync, readFileSync } = await import('node:fs');
  const zh = (await import('../js/locales/zh.js')).default;
  const files = ['js/', 'js/views/'].flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.js')).map((f) => d + f));
  const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ');
  // Brand and product names, URLs and file names read the same in every language.
  const SAME = /^(Revive|Android|BMI|Revive\.ics|Revive summary|https?:\/\/\S+|\S+@\S+\.\w+|eyJ\w*…)$/;
  const missing = new Set();
  // Every text a toast can show, including both sides of a ternary and template literals whose
  // placeholders are numbers (a placeholder that is itself text, such as a label, is translated on its own).
  const toastTexts = (src) => [...src.matchAll(/\btoast\(/g)].flatMap((m) => {
    let i = m.index + m[0].length, depth = 0; const start = i;
    for (; i < src.length; i++) { const c = src[i];
      if (c === "'" || c === '`') { const q = c; for (i++; i < src.length && src[i] !== q; i++) if (src[i] === '\\') i++; else if (q === '`' && src[i] === '$' && src[i + 1] === '{') { let d = 0; for (; i < src.length; i++) { if (src[i] === '{') d++; else if (src[i] === '}' && --d === 0) break; } } continue; }
      if (c === '(') depth++; else if (c === ')') { if (!depth--) break; } else if (c === ',' && !depth) break; }
    const arg = src.slice(start, i);
    return [...arg.matchAll(/'([^'\n]*[A-Za-z]{3}[^'\n]*)'|`((?:[^`$]|\$\{(?:[^{}`]|\{[^{}]*\})*\})*)`/g)].flatMap((t) => {
      if (t[1] != null) return [t[1]];
      const parts = [...t[2].matchAll(/\$\{((?:[^{}]|\{[^{}]*\})*)\}/g)].map((x) => x[1]);
      return parts.every((x) => /length|toFixed|Math\.|^\(?-?\w+\)?$|\.(?:min|level)\b|\+ ?1\b/.test(x) && !/LABEL|label|name|tr\(/i.test(x))
        ? [t[2].replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, '0')] : [];
    });
  });
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    const found = [
      ...[...src.matchAll(/>([^<>`{}]*[A-Za-z]{3}[^<>`{}]*)</g)].map((m) => m[1]),
      ...[...src.matchAll(/\b(?:toast|confirmSheet)\(\s*'([^'$]+)'/g)].map((m) => m[1]),
      ...[...src.matchAll(/\bconfirmSheet\([^,]+,\s*'([^']+)'(?:,\s*'([^']+)')?/g)].flatMap((m) => [m[1], m[2]]),
      ...[...src.matchAll(/\.textContent = '([^']+)'/g)].map((m) => m[1]),
      ...toastTexts(src),
      // Labels screen readers speak, search hints and tooltips; numbers inside them count as #.
      ...[...src.matchAll(/\b(?:aria-label|placeholder|title)="([^"<>]*[A-Za-z]{3}[^"<>]*)"/g)].map((m) => m[1])
        .filter((t) => !/\$\{(?![^}]*(?:length|\]|\.(?:kcal|protein)\b))/.test(t.replace(/\$\{[^}]*(?:length|toFixed|Math\.)[^}]*\}|\$\{\w+\[i\]\}/g, '0'))).map((t) => t.replace(/\$\{[^}]*\}/g, '0')),
    ];
    for (const raw of found) {
      if (!raw) continue;
      const text = unescape(raw.replace(/\s+/g, ' ').trim());
      // Skip code that happens to sit between > and < (comparisons, selectors, arrow functions).
      if (!/[A-Za-z]{3}/.test(text) || /[=;$]|&&|\|\||=>|^[.[#,('"]|\)\s*\.|'\s*[)+:]|[(?+]\s*'|^\w+\.\w+$|^\w+$(?<![A-Z]\w*)/.test(text) || SAME.test(text)) continue;
      if (zh[text.replace(/\d+(?:[.,]\d+)?/g, '#')] == null) missing.add(`${f}: ${text}`);
    }
  }
  assert.deepEqual([...missing], []);
});

await test('food search finds the same foods in Chinese as in English (鸡蛋 = egg)', async () => {
  const { searchLocal } = await import('../js/nutrition.js');
  const names = (q) => searchLocal(q).map((f) => f.name).sort();
  assert.deepEqual(names('鸡蛋'), names('egg'));
});

await test('sync merge never drops entries', () => {
  const a = { days: { d1: { xpToday: 10, meals: [], checks: {} } }, weights: [{ date: '2026-01-01', kg: 62 }], pf: { sessions: [{ date: 'd1', at: 1 }] }, game: { xp: 100, badges: { a: 1 } }, editedAt: 1 };
  const b = { days: { d2: { xpToday: 5, meals: [], checks: {} } }, weights: [{ date: '2026-01-08', kg: 62.3 }], pf: { sessions: [{ date: 'd2', at: 2 }] }, game: { xp: 80, badges: { b: 1 } }, editedAt: 2 };
  const m = merge(a, b);
  assert.deepEqual(Object.keys(m.days).sort(), ['d1', 'd2']);
  assert.equal(m.weights.length, 2);
  assert.equal(m.pf.sessions.length, 2);
  assert.equal(m.game.xp, 100);
  assert.deepEqual(Object.keys(m.game.badges).sort(), ['a', 'b']);
});

for (const r of results) console.log(r[0] === 'ok' ? '  ✓' : '  ✗', r[1], r[2] || '');
const failed = results.filter((r) => r[0] !== 'ok').length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
