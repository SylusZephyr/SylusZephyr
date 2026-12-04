// End-to-end checks in a real browser: the main journeys, all three languages,
// accessibility (axe-core, WCAG 2 A/AA) and random-tap stability.
// usage: npm run test:e2e
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chromium, devices } from 'playwright';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '') || 'index.html';
  if (path.startsWith('..')) { res.writeHead(403); res.end(); return; }
  try { const body = await readFile(join(ROOT, path)); res.writeHead(200, { 'content-type': TYPES[extname(path)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, r));
const BASE = `http://127.0.0.1:${server.address().port}/`;
const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js');

const browser = await chromium.launch();
const results = [];
// E2E_GREP=<regex> runs only the matching tests, for quick checks while working on one area.
const only = process.env.E2E_GREP ? new RegExp(process.env.E2E_GREP, 'i') : null;
async function test(name, fn, { allowErrors = false } = {}) {
  if (only && !only.test(name)) return;
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 1 });
  const page = await ctx.newPage(); const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|ERR_|net::|vibrate/.test(m.text())) errors.push(m.text()); });
  try { await fn(page); if (!allowErrors) assert.deepEqual(errors, [], `page errors: ${errors.join(' | ')}`); results.push(['ok', name]); }
  // Keep the diff: a CI log is often the only place a failure can be read.
  catch (e) { results.push(['FAIL', name, e.message.split('\n').filter((l) => l.trim()).slice(0, 25).join('\n      ')]); }
  await ctx.close();
}
const clear = (p) => p.evaluate(() => document.querySelectorAll('#overlay-root > *, .toast').forEach((e) => e.remove()));
async function ready(page, patch = {}) {
  await page.goto(BASE); await page.waitForFunction(() => window.__revive);
  await page.evaluate((patch) => {
    const S = window.__revive.S; const st = S.get();
    Object.assign(st, { onboarded: true }); st.game.reviewed = S.weekKey(); st.game.recapSeen = '9999-01';
    if (patch.locale) st.settings.locale = patch.locale;
    S.saveNow();
  }, patch);
  await page.reload(); await page.waitForSelector('#screen'); await page.waitForTimeout(300); await clear(page);
}
const go = async (page, hash) => { await page.evaluate((h) => { location.hash = h; }, hash); await page.waitForTimeout(250); await clear(page); };

await test('Language: picking Chinese on the first screen, or later in Settings, sticks after the reload', async (p) => {
  await p.goto(BASE); await p.waitForSelector('#ob-next');
  await Promise.all([p.waitForEvent('load'), p.click('[data-lang="zh"]')]);
  await p.waitForSelector('#ob-next');
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'zh', 'the first-screen choice was lost on reload');
  assert.match(await p.textContent('#ob-next'), /[\u4e00-\u9fff]/);
  // Back to English from Settings, after onboarding.
  await p.evaluate(() => { const S = window.__revive.S; S.get().onboarded = true; S.saveNow(); });
  await p.reload(); await p.waitForFunction(() => window.__revive);
  await p.evaluate(() => { location.hash = 'me/settings'; }); await p.waitForSelector('[data-lang="en"]');
  await Promise.all([p.waitForEvent('load'), p.click('[data-lang="en"]')]);
  await p.waitForFunction(() => window.__revive);
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'en');
});

await test('onboarding reaches Today', async (p) => {
  await p.goto(BASE); await p.waitForSelector('#ob-next');
  for (let i = 0; i < 10 && await p.$('#ob-next, [data-pr]'); i++) {
    // The prayer step has no Continue: picking an answer moves on.
    if (await p.$('[data-pr="0"]')) { await p.click('[data-pr="0"]'); await p.waitForTimeout(150); continue; }
    if (await p.$('#ob-ack')) {
      assert.equal(await p.$eval('#ob-next', (b) => b.disabled), true, 'Continue waits for "I understand"');
      await p.check('#ob-ack');
    }
    await p.click('#ob-next'); await p.waitForTimeout(150);
  }
  await p.click('#ob-skip'); await p.waitForSelector('.t-head');
  assert.equal(await p.evaluate(() => window.__revive.S.get().onboarded), true);
});

await test('Today: water with undo, essentials, meal and drink logging', async (p) => {
  await ready(p);
  await p.click('[data-water]'); assert.equal(await p.evaluate(() => window.__revive.S.day().waterMl), 250);
  await p.click('.undo-btn'); assert.equal(await p.evaluate(() => window.__revive.S.day().waterMl), 0);
  await clear(p); await p.click('[data-ess="outdoors"]'); await p.waitForTimeout(350);
  assert.equal(await p.evaluate(() => window.__revive.S.day().checks.outdoors), true);
  await p.click('[data-logmeal]'); await p.click('[data-quick="2"]'); await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => window.__revive.S.day().meals.length), 1);
  // One tap logs the usual cup; "Change" swaps it for another drink; Undo removes it.
  await clear(p); await p.click('[data-drinks]'); await p.waitForTimeout(150);
  assert.equal(await p.evaluate(() => window.__revive.S.day().coffee.length), 1);
  await p.click('.toast [data-extra]'); await p.click('[data-mg="40"]'); await p.waitForTimeout(200);
  assert.deepEqual(await p.evaluate(() => window.__revive.S.day().coffee.map((c) => c.split('@')[1])), ['40']);
  assert.ok(await p.$('.caf-card'), 'caffeine card shows after a drink');
  await clear(p); await p.click('[data-drinks]'); await p.waitForTimeout(150);
  assert.match(await p.evaluate(() => window.__revive.S.day().coffee[1]), /@40$/, 'the next tap repeats the last drink');
  await p.click('.toast [data-undo]'); await p.waitForTimeout(150);
  assert.equal(await p.evaluate(() => window.__revive.S.day().coffee.length), 1);
});

await test('Last night and the usual meal log in one tap from Today, with undo', async (p) => {
  await p.clock.install({ time: new Date('2026-11-24T10:40:00') });
  await p.goto(BASE); await p.waitForFunction(() => window.__revive);
  await p.evaluate(() => {
    const S = window.__revive.S; const st = S.get(); Object.assign(st, { onboarded: true }); st.game.reviewed = S.weekKey(); st.game.recapSeen = '9999-01';
    for (const back of [1, 2, 4]) S.day(S.addDays(S.dayKey(), -back)).meals.push({ id: 'm' + back, slot: 'breakfast', name: 'Egg paratha', kcal: 520, protein: 20, time: '10:30' });
    S.saveNow();
  });
  await p.reload(); await p.waitForSelector('#screen'); await clear(p);
  // Last night as planned, one tap, undoable
  await p.click('[data-usual="sleep"]'); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => window.__revive.S.day().sleep.wake), '10:00');
  assert.equal(await p.evaluate(() => window.__revive.S.day().checks.sleep), true);
  await p.click('.undo-btn'); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => window.__revive.S.day().sleep.wake), null);
  assert.equal(await p.evaluate(() => window.__revive.S.day().checks.sleep), false);
  await clear(p);
  assert.match(await p.textContent('.nx-row[data-key="nx-breakfast"]'), /Egg paratha/);
  await p.click('[data-usual="breakfast"]'); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => window.__revive.S.day().meals.length), 1);
  assert.equal(await p.evaluate(() => window.__revive.S.day().checks.breakfast), true);
  await p.click('.undo-btn'); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => window.__revive.S.day().meals.length), 0);
  assert.equal(await p.evaluate(() => window.__revive.S.day().checks.breakfast), false);
});

await test('A full phone never loses entries silently', async (p) => {
  await ready(p);
  await p.evaluate(() => {
    const real = Storage.prototype.setItem; window.__realSet = real;
    Storage.prototype.setItem = function (k, v) { if (k === 'revive.v1') throw new DOMException('full', 'QuotaExceededError'); return real.call(this, k, v); };
  });
  await p.click('[data-water]'); await p.waitForTimeout(400);
  assert.match(await p.textContent('#overlay-root'), /storage is full/i, 'asks for a backup when saving fails');
  assert.ok(await p.$('[data-backup-now]'));
  await p.evaluate(() => { Storage.prototype.setItem = window.__realSet; }); await clear(p);
  await p.click('[data-water]'); await p.waitForTimeout(400);
  assert.equal(await p.evaluate(() => JSON.parse(localStorage.getItem('revive.v1')).days[window.__revive.S.dayKey()].waterMl), 500, 'both entries saved once space is back');
});

await test('Re-rendering updates in place: nodes, focus and handlers survive', async (p) => {
  await ready(p);
  const before = await p.evaluate(() => { window.__keep = document.querySelector('#screen .card'); return !!window.__keep; });
  assert.ok(before);
  for (let i = 0; i < 5; i++) await p.evaluate(() => window.__revive.render({ keepScroll: true }));
  assert.equal(await p.evaluate(() => window.__keep.isConnected), true, 'unchanged cards are kept, not rebuilt');
  await p.click('[data-water]'); await clear(p);
  assert.equal(await p.evaluate(() => window.__revive.S.day().waterMl), 250, 'one tap logs once after repeated renders');
  await go(p, 'cook/pantry');
  await p.click('#pan-q'); await p.keyboard.type('chick', { delay: 30 });
  assert.equal(await p.evaluate(() => document.activeElement?.id), 'pan-q', 'search keeps focus while results update');
  assert.equal(await p.inputValue('#pan-q'), 'chick');
});

await test('Cook: filters, categories, recipe and cook mode', async (p) => {
  await ready(p); await go(p, 'cook');
  await p.click('[data-filters]'); await p.click('[data-feel="tired"]'); await p.click('[data-apply]'); await p.waitForTimeout(250);
  assert.match(await p.textContent('[data-filters]'), /1/);
  await p.click('[data-cat="ramadan"]'); await p.waitForTimeout(200);
  assert.ok((await p.$$('#rgrid .rcard')).length >= 8);
  await go(p, 'cook/r/iftar_pakora'); await p.click('[data-cook]'); await p.waitForSelector('.cookmode');
});

await test('Train: guided session starts and closes', async (p) => {
  await ready(p); await go(p, 'train'); await p.click('[data-pf]'); await p.waitForSelector('.trainer');
  await p.click('.trainer [data-x]'); assert.equal(await p.$('.trainer'), null);
});

await test('Train: timing follows the clock and pauses when the app is hidden', async (p) => {
  await p.clock.install({ time: new Date('2026-11-24T12:00:00') });
  await ready(p); await go(p, 'train'); await p.click('[data-pf]'); await p.waitForSelector('.trainer');
  const left = () => p.textContent('#tr-left');
  const start = await left();
  await p.clock.runFor(3000);
  const after3 = await left(); assert.notEqual(after3, start, 'counts down');
  // Leave the app: the session pauses and the time left stays put
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  const paused = await left();
  await p.clock.runFor(20000);
  assert.equal(await left(), paused, 'no time passes while hidden');
  assert.match(await p.textContent('#tr-label'), /Paused/);
  await p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: false, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.click('.trainer [data-p]'); await p.clock.runFor(2000);
  assert.notEqual(await left(), paused, 'resumes after play');
  await p.click('.trainer [data-x]');
});

await test('Track and Me screens render', async (p) => {
  await ready(p);
  for (const h of ['track', 'me', 'me/medical', 'me/summary', 'me/settings', 'me/prayer', 'me/saved', 'me/badges', 'cook/plan', 'cook/shop', 'cook/pantry', 'cook/delivery']) {
    await go(p, h); assert.equal(await p.$('[data-crash-home]'), null, `${h} crashed`);
  }
  await go(p, 'track'); for (const t of ['food', 'sleep', 'body', 'checkins']) { await p.click(`[data-tab="${t}"]`); await p.waitForTimeout(120); }
});

await test('Track: the 6-month heatmap and its "% of days active" agree', async (p) => {
  await ready(p);
  // 14 days logged before the install date (restored backup, sync, or last night's sleep on day one).
  await p.evaluate(() => { const S = window.__revive.S; const st = S.get(); st.createdAt = Date.now();
    for (let i = 1; i <= 14; i++) S.day(S.addDays(S.dayKey(), -i)).checks.breakfast = true; S.saveNow(); });
  await go(p, 'track'); await p.reload(); await p.waitForSelector('.yheat'); await clear(p);
  const r = await p.evaluate(() => ({ green: document.querySelectorAll('.yheat i.l1, .yheat i.l2, .yheat i.l3, .yheat i.l4').length,
    caption: [...document.querySelectorAll('.yheat ~ .row .tiny')].map((e) => e.textContent).join(' ') }));
  assert.equal(r.green, 14);
  assert.match(r.caption, /^93% of days active/, r.caption);
});

await test('How you feel: saving with nothing chosen awards nothing; a rating awards once', async (p) => {
  await ready(p);
  const xp = () => p.evaluate(() => window.__revive.S.get().game.xp);
  await go(p, 'track'); const start = await xp();
  await p.click('#screen [data-journal]'); await p.waitForSelector('.sheet'); await p.click('#en-save'); await p.waitForTimeout(300);
  assert.equal(await xp(), start, 'empty save');
  await p.click('#screen [data-journal]'); await p.waitForSelector('.sheet');
  await p.click('.sheet [data-scale="energy"] button >> nth=3'); await p.click('#en-save'); await p.waitForTimeout(300);
  assert.equal(await xp(), start + 10);
  assert.equal(await p.evaluate(() => window.__revive.S.day().energy), 3);
});

await test('Impossible numbers are refused: custom meal calories and profile', async (p) => {
  await ready(p);
  const meals = () => p.evaluate(() => window.__revive.S.day().meals.length);
  await go(p, 'today'); const start = await meals();
  for (const v of ['', '-300', '99999']) {
    await p.click('#screen [data-logmeal]'); await p.waitForSelector('#cust-kcal');
    await p.fill('#cust-name', 'Test'); await p.fill('#cust-kcal', v); await p.click('#cust-add'); await p.waitForTimeout(200);
    assert.equal(await meals(), start, `kcal "${v}" was logged`);
    await clear(p);
  }
  await p.click('#screen [data-logmeal]'); await p.waitForSelector('#cust-kcal');
  await p.fill('#cust-name', 'Test'); await p.fill('#cust-kcal', '650'); await p.click('#cust-add'); await p.waitForTimeout(300);
  assert.equal(await meals(), start + 1);
  await clear(p);
  await go(p, 'me/settings'); await p.waitForSelector('#p-age');
  const before = await p.evaluate(() => window.__revive.S.get().profile.age);
  await p.fill('#p-age', '-5'); await p.click('[data-saveprofile]'); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => window.__revive.S.get().profile.age), before);
  await p.fill('#p-age', '30'); await p.click('[data-saveprofile]'); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => window.__revive.S.get().profile.age), 30);
  // Onboarding: the start weight step won't continue with an impossible weight.
  await p.evaluate(() => { const S = window.__revive.S; S.get().onboarded = false; S.saveNow(); }); await p.reload();
  await p.click('main button.primary'); await p.waitForSelector('#ob-kg');
  await p.fill('#ob-kg', '500'); await p.click('#ob-next'); await p.waitForTimeout(200);
  assert.ok(await p.locator('#ob-kg').count(), 'onboarding moved on with 500 kg');
  await p.fill('#ob-kg', '63'); await p.click('#ob-next'); await p.waitForTimeout(200);
  assert.equal(await p.locator('#ob-kg').count(), 0);
});

await test('A logged meal can be edited from Track: portion, slot and time; moving the only breakfast unticks it', async (p) => {
  await ready(p);
  await p.evaluate(() => { const S = window.__revive.S; S.day().meals.push({ id: 'em1', slot: 'snack', name: 'Egg paratha', kcal: 620, protein: 28, time: '10:40' }); S.saveNow(); });
  await go(p, 'track'); await p.click('#screen .seg [data-tab="food"]').catch(() => {}); await p.waitForSelector('#screen [data-editmeal="em1"]');
  await p.click('#screen [data-editmeal="em1"]'); await p.waitForSelector('.sheet #em-kcal');
  await p.fill('#em-kcal', '-1'); await p.click('#em-save'); await p.waitForTimeout(200);
  assert.ok(await p.locator('.sheet #em-kcal').count(), 'saved an impossible value');
  await p.fill('#em-kcal', '450'); await p.fill('#em-p', '20'); await p.fill('#em-time', '09:15'); await p.click('.sheet [data-emslot="breakfast"]');
  await p.click('#em-save'); await p.waitForTimeout(300);
  const m = await p.evaluate(() => window.__revive.S.day().meals.find((x) => x.id === 'em1'));
  assert.deepEqual([m.name, m.kcal, m.protein, m.time, m.slot], ['Egg paratha', 450, 20, '09:15', 'breakfast']);
  assert.equal(await p.evaluate(() => !!window.__revive.S.day().checks.breakfast), true, 'breakfast essential ticked');
  // Half a portion halves what was logged; moving the only breakfast to lunch unticks breakfast.
  await p.click('#screen [data-editmeal="em1"]'); await p.waitForSelector('.sheet [data-emportion="0.5"]');
  await p.click('.sheet [data-emportion="0.5"]');
  assert.deepEqual([await p.inputValue('#em-kcal'), await p.inputValue('#em-p')], ['225', '10']);
  await p.click('.sheet [data-emslot="lunch"]'); await p.click('#em-save'); await p.waitForTimeout(300);
  const after = await p.evaluate(() => { const d = window.__revive.S.day(); const x = d.meals.find((y) => y.id === 'em1'); return [x.kcal, x.protein, x.slot, !!d.checks.breakfast, !!d.checks.lunch]; });
  assert.deepEqual(after, [225, 10, 'lunch', false, true]);
});

await test('Track › Food: a forgotten meal can be logged on an earlier day', async (p) => {
  await ready(p);
  await go(p, 'track'); await p.click('#screen [data-tab="food"]'); await p.waitForSelector('#screen [data-fdprev]');
  assert.ok(await p.locator('#screen [data-fdnext]').isDisabled(), 'can go forward from today');
  await p.click('#screen [data-fdprev]'); await p.waitForTimeout(200);
  await p.locator('#screen [data-logmeal]').first().click(); await p.waitForSelector('#cust-kcal');
  await p.click('.sheet [data-slot="dinner"]'); await p.fill('#cust-name', 'Late dinner'); await p.fill('#cust-kcal', '700'); await p.click('#cust-add'); await p.waitForTimeout(300);
  const r = await p.evaluate(() => { const S = window.__revive.S; const y = S.get().days[S.addDays(S.dayKey(), -1)];
    return { y: y.meals.map((m) => [m.name, m.time]), dinner: !!y.checks.dinner, today: (S.get().days[S.dayKey()]?.meals || []).length }; });
  assert.deepEqual(r, { y: [['Late dinner', '19:00']], dinner: true, today: 0 });
  assert.ok(await p.locator('#screen [data-editmeal]').count(), 'yesterday’s meal is listed');
  for (let i = 0; i < 8; i++) await p.click('#screen [data-fdprev]:not([disabled])').catch(() => {});
  assert.ok(await p.locator('#screen [data-fdprev]').isDisabled(), 'stops a week back');
});

await test('Night: no "Log last night" before the night is over; wind-down says when bedtime has passed', async (p) => {
  // Default plan: bed 3:30, wake 10:00. Page and test share the container's time zone.
  const at = async (hhmm, day = '2026-12-02') => { await p.clock.setSystemTime(new Date(`${day}T${hhmm}:00`)); await p.reload(); await p.waitForSelector('#screen'); await p.waitForTimeout(300);
    return p.evaluate(() => ({ log: document.querySelector('#screen').innerText.includes('Log last night'), past: document.querySelector('#screen').innerText.includes('Past your bedtime') })); };
  await p.clock.install({ time: new Date('2026-12-01T12:00:00') });
  await ready(p);
  assert.deepEqual(await at('05:00'), { log: false, past: true }, '05:00');
  assert.deepEqual(await at('09:00'), { log: true, past: false }, '09:00');
  assert.deepEqual(await at('03:00'), { log: false, past: false }, '03:00 (before bed)');
});

await test('Meal search with no match is not a dead end, and says when you are offline', async (p) => {
  await ready(p);
  await p.context().setOffline(true);
  await go(p, 'today'); await p.click('#screen [data-logmeal]'); await p.waitForSelector('#food-q');
  await p.fill('#food-q', 'snickers'); await p.waitForTimeout(800);
  const r = await p.evaluate(() => ({ msg: document.querySelector('#food-res').innerText, rest: getComputedStyle(document.querySelector('#meal-rest')).display, name: document.querySelector('#cust-name').value }));
  await p.context().setOffline(false);
  assert.match(r.msg, /offline/);
  assert.notEqual(r.rest, 'none', 'quick sizes and custom entry are shown');
  assert.equal(r.name, 'snickers', 'the search text becomes the custom meal name');
});

await test('Track › Body: one weight rate on the card, and its label matches the target band', async (p) => {
  await ready(p);
  await p.evaluate(() => { const S = window.__revive.S; const k = (n) => S.addDays(S.dayKey(), -n);
    S.get().weights = [[35, 61.2], [28, 61.6], [21, 62], [14, 61.8], [7, 62.5]].map(([n, kg]) => ({ date: k(n), kg })); S.saveNow(); });
  await go(p, 'track'); await p.click('#screen [data-tab="body"]'); await p.waitForTimeout(300);
  const t = await p.evaluate(() => document.querySelector('#screen').innerText);
  const rates = [...t.matchAll(/(\d+\.\d+) kg(?:\/week| a week)/g)].map((m) => parseFloat(m[1]));
  assert.ok(rates.length >= 2, t);
  assert.ok(rates.every((r) => r === rates[0]), `rates differ: ${rates}`);
  assert.ok(rates[0] > 0.25 && !/right on track/.test(t), 'a rate above 0.25 is not "right on track"');
});

await test('Weekly check-in: after each part, the list comes back with what is left', async (p) => {
  await ready(p);
  await p.evaluate(() => { const S = window.__revive.S; const st = S.get(); st.weights = []; st.checkins = {}; S.saveNow(); });
  await go(p, 'today'); await p.reload(); await p.waitForSelector('#screen [data-weekly]');
  await p.click('#screen [data-weekly]'); await p.waitForSelector('.sheet [data-w]');
  assert.equal(await p.locator('.sheet [data-w]').count(), 4);
  await p.click('.sheet [data-w="weigh"]'); await p.waitForSelector('.sheet #wkg');
  await p.fill('#wkg', '62.4'); await p.click('#wsave');
  await p.waitForFunction(() => document.querySelectorAll('.sheet [data-w]').length === 3, null, { timeout: 3000 });
  assert.equal(await p.locator('.sheet [data-w="weigh"]').count(), 0, 'weigh-in is done');
});

await test('Small phone: the selected Track tab stays in view, left to right and right to left', async (p) => {
  await p.setViewportSize({ width: 320, height: 568 });
  for (const locale of ['en', 'ur']) {
    await ready(p, { locale });
    await go(p, 'track'); await p.locator('#screen [data-tab="checkins"]').scrollIntoViewIfNeeded(); await p.click('#screen [data-tab="checkins"]'); await p.waitForTimeout(300);
    // Leave and come back: Track remembers the tab, but the strip is drawn fresh, scrolled to its start.
    await go(p, 'today'); await go(p, 'track'); await p.waitForTimeout(300);
    const r = await p.evaluate(() => { const seg = document.querySelector('#screen .seg'); const on = seg.querySelector('.on'); const a = seg.getBoundingClientRect(); const b = on.getBoundingClientRect();
      return { overflows: seg.scrollWidth > seg.clientWidth, visible: b.left >= a.left - 1 && b.right <= a.right + 1, tab: on.dataset.tab }; });
    assert.equal(r.tab, 'checkins');
    if (locale === 'en') assert.ok(r.overflows, 'the English tabs should overflow at 320 px for this test to mean anything');
    assert.ok(r.visible, `${locale}: the selected tab is scrolled out of view`);
  }
});

await test('Doctor summary in the doctor’s language: card and printed copy, whatever the app’s language', async (p) => {
  await ready(p);
  await go(p, 'me/summary'); await p.waitForSelector('[data-doclang]');
  const read = () => p.evaluate(() => ({ card: document.querySelector('.summary-doc').innerText, print: document.querySelector('#print-html').textContent, title: document.querySelector('.h-sub').textContent }));
  await p.click('[data-doclang="zh"]'); await p.waitForTimeout(600);
  let r = await read();
  assert.match(r.card, /患者摘要/); assert.match(r.print, /患者摘要/);
  assert.doesNotMatch(r.print, /patient summary|December/, 'print copy is fully Chinese');
  assert.equal(r.title, 'Doctor summary', 'the app itself stays in English');
  await p.click('[data-doclang="ur"]'); await p.waitForTimeout(600);
  r = await read();
  assert.match(r.print, /مریض کا خلاصہ/, 'print copy follows the new choice');
  assert.doesNotMatch(r.print, /患者摘要/);
});

await test('Lab results outside the typical range are flagged; empty or future entries are refused', async (p) => {
  await ready(p);
  await p.evaluate(() => { const S = window.__revive.S; const m = S.get().medical; m.visits = [];
    m.labs = [{ id: 'a', name: 'Vitamin D (25-OH)', value: '32', unit: 'nmol/L', date: S.dayKey() },
      { id: 'b', name: 'TSH', value: '2.1', unit: 'mIU/L', date: S.dayKey() },
      { id: 'c', name: 'Blood pressure', value: '135/85', unit: 'mmHg', date: S.dayKey() },
      { id: 'd', name: 'Vitamin D (25-OH)', value: '32', unit: 'ng/mL', date: S.dayKey() }]; S.saveNow(); });
  await go(p, 'me/medical'); await p.reload(); await p.waitForSelector('[data-dellab]');
  const tags = await p.evaluate(() => [...document.querySelectorAll('[data-dellab]')].map((b) => b.closest('.list-item').querySelector('.pill')?.textContent || '-'));
  assert.deepEqual(tags.sort(), ['-', '-', 'Above typical range', 'Below typical range'].sort(), 'low vitamin D and high BP only; other units are not judged');
  await p.click('#screen [data-addvisit]'); await p.waitForSelector('#v-save'); await p.click('#v-save'); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => window.__revive.S.get().medical.visits.length), 0, 'an empty visit was saved');
  await p.fill('#v-who', 'Urology'); await p.click('#v-save'); await p.waitForTimeout(200);
  assert.equal(await p.evaluate(() => window.__revive.S.get().medical.visits.length), 1);
});

await test('Cook mode timer keeps real time when the app is in the background', async (p) => {
  await p.clock.install({ time: new Date('2026-12-01T12:00:00') });
  await ready(p);
  await go(p, 'cook/r/egg_paratha'); await p.click('#screen >> text=Start cooking'); await p.waitForSelector('[data-tt]');
  const first = await p.evaluate(() => document.querySelector('.timer').textContent);
  await p.click('[data-tt]');
  // A throttled tab or locked phone: five minutes pass, but the interval gets to run only once.
  await p.clock.fastForward(300000); await p.waitForTimeout(100);
  const r = await p.evaluate(() => ({ timer: document.querySelector('.timer')?.textContent, button: document.querySelector('[data-tt]')?.textContent }));
  assert.equal(first, '5:00');
  assert.equal(r.timer, '0s', `timer fell behind real time: ${r.timer}`);
  assert.equal(r.button, 'Start timer', 'the timer stopped when it ran out');
});

await test('Train: moving the program week keeps the plan advancing every week after', async (p) => {
  await p.clock.install({ time: new Date('2026-12-01T12:00:00') });
  await ready(p);
  const week = () => p.evaluate(() => document.querySelector('.num-cell')?.textContent);
  // First session a week ago: week 2. One tap forward, because the user feels ready.
  await p.evaluate(() => { const S = window.__revive.S; const st = S.get(); st.pf.sessions = [{ date: S.addDays(S.dayKey(), -7), at: 0, week: 1 }]; S.saveNow(); });
  await go(p, 'train'); assert.equal(await week(), '2');
  await p.click('[data-wk="1"]'); assert.equal(await week(), '3');
  // Two weeks later the plan has moved on by two weeks, not stayed where it was set.
  await p.clock.setSystemTime(new Date('2026-12-15T12:00:00'));
  await go(p, 'today'); await go(p, 'train');
  assert.equal(await week(), '5', 'the program froze at the week the stepper set');
  // A week pinned by an older version becomes the same kind of shift.
  await p.evaluate(() => { const S = window.__revive.S; const st = S.get(); delete st.pf.weekShift; st.pf.manualWeek = 8; S.saveNow(); });
  await go(p, 'today'); await go(p, 'train'); assert.equal(await week(), '8');
  await p.clock.setSystemTime(new Date('2026-12-22T12:00:00'));
  await go(p, 'today'); await go(p, 'train');
  assert.equal(await week(), '9');
});

await test('Train: undoing a walk takes back its points, the outdoors tick and a level-up; control practice needs a choice', async (p) => {
  await p.clock.install({ time: new Date('2026-12-04T12:00:00') }); // a Friday
  await ready(p);
  // Cleared for exercise at level 1 (10 min a day), on target Monday to Thursday: today's walk is the fifth day.
  await p.evaluate(() => { const S = window.__revive.S; const st = S.get(); st.medical.exerciseCleared = true; st.walkPlan = { level: 1, weeks: {} };
    for (let i = 0; i < 4; i++) S.day(S.addDays(S.weekKey(), i)).walkMin = 20;
    const d = S.day(); d.walkMin = 0; d.checks.outdoors = false; S.saveNow(); });
  const xp0 = await p.evaluate(() => window.__revive.S.get().game.xp);
  await go(p, 'train'); await p.click('[data-walk="10"]');
  const mid = await p.evaluate(() => ({ level: window.__revive.S.get().walkPlan.level, out: window.__revive.S.day().checks.outdoors }));
  assert.equal(mid.level, 2, 'five days on target should level up'); assert.equal(mid.out, true);
  await p.click('[data-undo]'); await p.waitForTimeout(100);
  const r = await p.evaluate(() => { const S = window.__revive.S; const st = S.get(); return { level: st.walkPlan.level, out: !!S.day().checks.outdoors, xp: st.game.xp, min: S.day().walkMin, weeks: Object.keys(st.walkPlan.weeks).length }; });
  assert.deepEqual(r, { level: 1, out: false, xp: xp0, min: 0, weeks: 0 });
  // Control practice: saving with nothing chosen logs nothing.
  await p.click('[data-control]'); await p.waitForSelector('.sheet [data-save]');
  await p.click('.sheet [data-save]');
  assert.equal(await p.evaluate(() => window.__revive.S.get().pf.control.length), 0);
  await p.click('[data-scale="cyc"] button >> nth=2'); await p.click('.sheet [data-save]');
  const c = await p.evaluate(() => window.__revive.S.get().pf.control);
  assert.equal(c.length, 1); assert.equal(c[0].cycles, 3);
});

await test('Train: a day\'s walking minutes can be corrected after the undo toast is gone', async (p) => {
  await p.clock.install({ time: new Date('2026-12-02T12:00:00') }); // a Wednesday
  await ready(p);
  await p.evaluate(() => { const S = window.__revive.S; S.day().walkMin = 0; S.saveNow(); });
  await go(p, 'train'); await p.click('[data-walk="15"]'); // meant 5
  await p.clock.fastForward(6000); await p.waitForTimeout(100);
  assert.equal(await p.$('[data-undo]'), null, 'the undo toast should be gone');
  // Today and earlier days open an editor; later days in the week don't.
  assert.equal(await p.$$eval('.walk-week [data-walkday]', (b) => b.length), 3);
  await p.click('.walk-week [data-walkday="2026-12-02"]'); await p.waitForSelector('#walk-min');
  assert.equal(await p.inputValue('#walk-min'), '15');
  await p.fill('#walk-min', '-3'); await p.click('.sheet [data-save]');
  assert.ok(await p.$('#walk-min'), 'an invalid value keeps the editor open');
  await p.fill('#walk-min', '5'); await p.click('.sheet [data-save]'); await p.waitForTimeout(150);
  assert.equal(await p.evaluate(() => window.__revive.S.day().walkMin), 5);
  assert.match(await p.textContent('.walk-week [data-walkday="2026-12-02"]'), /5 min/);
});

await test('Today: undo takes back what the tap changed (water points, a usual meal\'s points, the coffee-cutoff tick)', async (p) => {
  await p.clock.install({ time: new Date('2026-12-02T07:30:00') });
  await ready(p);
  const xp = () => p.evaluate(() => window.__revive.S.get().game.xp);
  const undo = async () => { await p.click('[data-undo]'); await p.waitForTimeout(150); };
  // Oats for breakfast on two of the last days makes it the usual breakfast.
  await p.evaluate(() => { const S = window.__revive.S; for (const i of [1, 2]) S.day(S.addDays(S.dayKey(), -i)).meals = [{ id: `o${i}`, slot: 'breakfast', name: 'Oats', kcal: 350, time: '07:30' }];
    const d = S.day(); d.meals = []; d.checks = {}; d.coffee = []; d.waterMl = 0; S.saveNow(); });
  await go(p, 'today');
  let before = await xp(); await p.click('[data-water]'); assert.ok(await xp() > before); await undo();
  assert.equal(await xp(), before, 'water undo kept its points');
  await p.waitForSelector('[data-usual="breakfast"]');
  before = await xp(); await p.click('[data-usual="breakfast"]'); assert.ok(await xp() > before); await undo();
  assert.equal(await xp(), before, 'meal undo kept its points');
  // After the 14:00 cutoff, with the essential ticked: a coffee unticks it, undo ticks it again.
  await p.clock.setSystemTime(new Date('2026-12-02T15:00:00'));
  await p.evaluate(() => { const S = window.__revive.S; S.get().profile.caffeineCutoff = '14:00'; window.__revive.G.setEssential('caffeine', true); S.saveNow(); });
  await go(p, 'track'); await go(p, 'today');
  before = await xp(); await p.click('[data-drinks]');
  assert.equal(await p.evaluate(() => !!window.__revive.S.day().checks.caffeine), false);
  await undo();
  const r = await p.evaluate(() => ({ caf: !!window.__revive.S.day().checks.caffeine, n: window.__revive.S.day().coffee.length }));
  assert.deepEqual(r, { caf: true, n: 0 }); assert.equal(await xp(), before);
});

await test('Track: removing the last breakfast unticks it, and a 30-minute sleep shift can be undone', async (p) => {
  await p.clock.install({ time: new Date('2026-12-02T12:00:00') });
  await ready(p);
  const st = (f) => p.evaluate(f);
  await st(() => { const S = window.__revive.S; const d = S.day(); d.meals = [{ id: 'b1', slot: 'breakfast', name: 'Oats', kcal: 350, time: '08:00' }]; d.checks.breakfast = true; S.saveNow(); });
  await go(p, 'track'); await p.click('[data-tab="food"]'); await p.click('[data-delmeal="b1"]');
  assert.equal(await st(() => !!window.__revive.S.day().checks.breakfast), false, 'breakfast stayed done with no breakfast logged');
  await p.click('[data-undo]'); await p.waitForTimeout(150);
  assert.deepEqual(await st(() => { const d = window.__revive.S.day(); return [d.meals.length, !!d.checks.breakfast]; }), [1, true]);
  // Bedtime target reached and five nights on the 07:30 anchor: the card offers a 30-minute shift.
  await st(() => { const S = window.__revive.S; const s = S.get(); Object.assign(s.profile, { wakeAnchor: '07:30', sleepNeedMin: 480, currentBedtime: '23:30', bedShiftStartedOn: undefined });
    for (let i = 1; i <= 5; i++) S.day(S.addDays(S.dayKey(), -i)).sleep = { bed: '23:30', wake: '07:30' }; S.saveNow(); });
  await go(p, 'today'); await go(p, 'track'); await p.click('[data-tab="sleep"]');
  const xp = await st(() => window.__revive.S.get().game.xp);
  await p.click('[data-earlier]');
  assert.equal(await st(() => window.__revive.S.get().profile.wakeAnchor), '07:00');
  await p.click('[data-undo]'); await p.waitForTimeout(150);
  const r = await st(() => { const s = window.__revive.S.get(); return [s.profile.wakeAnchor, s.profile.currentBedtime, s.game.xp]; });
  assert.deepEqual(r, ['07:30', '23:30', xp]);
});

await test('Weigh-in: a missed day can be logged, and a correction is compared with the weight before it', async (p) => {
  await p.clock.install({ time: new Date('2026-12-02T09:00:00') });
  await ready(p);
  await p.evaluate(() => { const S = window.__revive.S; S.get().weights = [{ date: '2026-11-18', kg: 72 }]; S.saveNow(); });
  await go(p, 'track'); await p.click('[data-tab="body"]');
  // A badge or milestone screen can follow a save: dismiss it before the next weigh-in.
  const open = async () => { await p.waitForTimeout(800); await clear(p); await p.click('[data-weigh]'); await p.waitForSelector('#wdate'); await p.waitForTimeout(400); };
  // Toasts queue, so wait for the one expected rather than reading whatever is showing.
  const sawToast = (text) => p.waitForFunction((t) => (document.querySelector('#toast-root')?.textContent || '').includes(t), text, { timeout: 8000 }).then(() => true, () => false);
  // Forgot last Wednesday's weigh-in: log it for that day.
  await open(); await p.fill('#wdate', '2026-11-25'); await p.fill('#wkg', '71.5'); await p.click('#wsave');
  assert.ok(await sawToast('Down 0.5 kg since last time'));
  // Today's weight, then a correction to it: compared with 25 Nov, not with today's first entry.
  await open(); await p.fill('#wkg', '71'); await p.click('#wsave');
  await open(); assert.equal(await p.inputValue('#wkg'), '71', "today's weight is shown for correction");
  await p.fill('#wkg', '70.8'); await p.click('#wsave');
  assert.ok(await sawToast('Down 0.7 kg since last time'), 'the correction was compared with 25 Nov');
  assert.deepEqual(await p.evaluate(() => window.__revive.S.get().weights), [{ date: '2026-11-18', kg: 72 }, { date: '2026-11-25', kg: 71.5 }, { date: '2026-12-02', kg: 70.8 }]);
  // A future date is refused.
  await open(); await p.fill('#wdate', '2026-12-09'); await p.click('#wsave');
  assert.ok(await p.$('#wdate'), 'a future date keeps the sheet open');
});

await test('Shopping list: remove one item with undo; bought actions only when something is ticked', async (p) => {
  await ready(p);
  await p.evaluate(() => { const S = window.__revive.S; S.get().shopping = [{ id: 'eggs', done: false }, { id: 'milk', done: false }]; S.saveNow(); });
  await go(p, 'cook/shop');
  const ids = () => p.evaluate(() => window.__revive.S.get().shopping.map((x) => `${x.id}${x.done ? '+' : ''}`).join(','));
  // Nothing bought yet: no "Move bought to pantry" to tap for free points.
  assert.equal(await p.$('[data-shopstock]'), null); assert.equal(await p.$('[data-shopclear]'), null);
  await p.click('[data-unshop="milk"]'); assert.equal(await ids(), 'eggs');
  await p.click('[data-undo]'); await p.waitForTimeout(150); assert.equal(await ids(), 'eggs,milk');
  await clear(p);
  await p.click('[data-shop="eggs"]'); await p.click('[data-shopclear]'); assert.equal(await ids(), 'milk');
  await p.click('[data-undo]'); await p.waitForTimeout(150); assert.equal(await ids(), 'eggs+,milk');
});

await test('Outside China: no yuan prices, budget, Chinese shop names or Meituan; China unchanged', async (p) => {
  await ready(p);
  const china = async () => {
    await go(p, 'cook'); const cook = await p.textContent('#screen');
    await go(p, 'cook/r/egg_paratha'); const recipe = await p.textContent('#screen');
    await go(p, 'cook/shop'); const shop = await p.textContent('#screen');
    await go(p, 'me/settings'); const budget = !!(await p.$('#p-b'));
    return { cook, recipe, shop, budget };
  };
  await p.evaluate(() => { const S = window.__revive.S; const st = S.get(); st.prayer = { enabled: true, city: 'beijing' }; st.shopping = [{ id: 'eggs', done: false }]; S.saveNow(); });
  let r = await china();
  assert.match(r.cook, /¥/); assert.match(r.cook, /Meituan/); assert.match(r.recipe, /¥/); assert.match(r.shop, /¥/); assert.match(r.shop, /Hema/); assert.ok(r.budget);
  // Lahore: prices in yuan and Chinese apps would mislead, so they are left out.
  await p.evaluate(() => { const S = window.__revive.S; S.get().prayer = { enabled: true, city: 'lahore' }; S.saveNow(); });
  r = await china();
  for (const [where, text] of Object.entries({ cook: r.cook, recipe: r.recipe, shop: r.shop })) {
    assert.doesNotMatch(text, /¥|Meituan|Hema|Taobao|鸡蛋/, `${where} still assumes China`);
  }
  assert.match(r.shop, /10 pcs/, 'the unit still shows'); assert.equal(r.budget, false);
  // The profile still saves without the budget field.
  await p.fill('#p-age', '31'); await p.click('[data-saveprofile]');
  assert.equal(await p.evaluate(() => window.__revive.S.get().profile.age), 31);
});

await test('Track: a new user\'s 6-month calendar marks the days before they started, and the heading claims nothing', async (p) => {
  await ready(p);
  await p.evaluate(() => { const S = window.__revive.S; const st = S.get(); st.createdAt = Date.now(); for (const k of Object.keys(st.days)) if (k < S.dayKey()) delete st.days[k]; S.saveNow(); });
  await go(p, 'track');
  const r = await p.evaluate(() => ({ before: document.querySelectorAll('.yheat i.before').length, plain: document.querySelectorAll('.yheat i:not(.before):not(.future):not(.today)').length, head: [...document.querySelectorAll('.kicker')].map((k) => k.textContent).find((t) => /month/.test(t)) }));
  assert.ok(r.before > 150, `days before the start should be marked: ${r.before}`);
  assert.equal(r.plain, 0, 'no day before today counts as missed on day one');
  assert.equal(r.head, 'Last 6 months');
});

await test('Sleep log: late at night "woke up" is the planned time, and an impossible night is refused', async (p) => {
  await p.clock.install({ time: new Date('2026-12-03T00:21:00') });
  await ready(p);
  await p.evaluate(() => { const S = window.__revive.S; const st = S.get(); st.profile.wakeAnchor = '10:00'; S.day().sleep = { bed: null, wake: null }; S.saveNow(); });
  await go(p, 'today'); await p.evaluate(() => { const b = document.querySelector('[data-sleep]'); b.click(); }); await p.waitForSelector('#sl-wake');
  assert.equal(await p.inputValue('#sl-wake'), '10:00', 'at 00:21 the wake-up time should not be "now"');
  await p.fill('#sl-bed', '03:30'); await p.fill('#sl-wake', '00:21'); await p.click('#sl-save');
  assert.ok(await p.$('#sl-save'), 'a 20-hour night is not saved');
  assert.equal(await p.evaluate(() => window.__revive.S.day().sleep.wake), null);
  await p.fill('#sl-wake', '10:00'); await p.click('#sl-save'); await p.waitForTimeout(150);
  assert.equal(await p.evaluate(() => window.__revive.S.day().sleep.wake), '10:00');
});

await test('Urdu cook mode: "Step 4 of 5" reads right to left like the step it labels', async (p) => {
  await ready(p, { locale: 'ur' });
  await go(p, 'cook/r/egg_paratha'); await p.click('[data-cook]'); await p.waitForSelector('#cm-num');
  const r = await p.evaluate(() => { const end = (el) => { const g = document.createRange(); g.selectNodeContents(el); return Math.round(g.getBoundingClientRect().right); }; const n = document.querySelector('#cm-num'); const t = document.querySelector('#cm-txt'); return { n: getComputedStyle(n).direction, nr: end(n), tr: end(t) }; });
  assert.equal(r.n, 'rtl'); assert.ok(Math.abs(r.nr - r.tr) <= 2, `counter ends at ${r.nr}, step text at ${r.tr}`);
});

await test('Prayer times line up in every language, even when a name wraps (Urdu "طلوع آفتاب")', async (p) => {
  for (const locale of ['en', 'zh', 'ur']) {
    await ready(p, { locale });
    await p.evaluate(() => { const S = window.__revive.S; S.get().prayer.enabled = true; S.saveNow(); });
    await go(p, 'today'); await p.waitForSelector('#screen .prayer-row .pr b');
    const tops = await p.$$eval('#screen .prayer-row .pr b', (b) => b.map((x) => Math.round(x.getBoundingClientRect().top)));
    assert.equal(new Set(tops).size, 1, `${locale}: prayer times at ${tops.join(', ')}`);
  }
});

await test('Wrapped Urdu text keeps a line height Nastaliq needs, including text styled by utility classes', async (p) => {
  await ready(p, { locale: 'ur' });
  const tight = () => p.evaluate(() => {
    const out = []; const w = document.createTreeWalker(document.querySelector('#screen'), NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) {
      const e = n.parentElement; if (!e || !/[؀-ۿ]/.test(n.textContent) || !e.getClientRects().length) continue;
      const cs = getComputedStyle(e); if (cs.lineHeight === 'normal') continue;
      const r = document.createRange(); r.selectNodeContents(n);
      const lines = new Set([...r.getClientRects()].map((x) => Math.round(x.top))).size;
      const ratio = parseFloat(cs.lineHeight) / parseFloat(cs.fontSize);
      if (lines > 1 && ratio < 1.75) out.push(`"${n.textContent.trim().slice(0, 24)}" in .${String(e.className).trim().replace(/\s+/g, '.')} at ${ratio.toFixed(2)}`);
    }
    return out;
  });
  for (const route of ['me/reminders', 'me/medical', 'me/install', 'me/prayer']) {
    await go(p, route);
    await p.waitForFunction(() => /[؀-ۿ]/.test(document.querySelector('#screen .card')?.textContent || ''));
    assert.deepEqual(await tight(), [], `ur ${route}`);
  }
});

await test('List rows show their chevron, and in Urdu their labels start at the right edge', async (p) => {
  const rows = () => p.evaluate(() => [...document.querySelectorAll('.list-item, .list-row, .card-row, .rwide')].filter((r) => r.getClientRects().length).map((r) => {
    const box = r.getBoundingClientRect(); const chev = r.querySelector('.chev svg')?.getBoundingClientRect();
    const g = r.querySelector('.grow'); const rg = document.createRange(); rg.selectNodeContents(g?.firstElementChild || g || r); const t = rg.getBoundingClientRect();
    return { name: r.textContent.trim().slice(0, 30), chev: chev ? Math.round(chev.width) : -1, gapRight: Math.round(box.right - t.right), gapLeft: Math.round(t.left - box.left) };
  }));
  for (const locale of ['en', 'ur']) {
    await ready(p, { locale });
    for (const route of ['today', 'cook', 'me']) {
      await go(p, route);
      for (const r of await rows()) {
        if (r.chev !== -1) assert.ok(r.chev >= 16, `${locale} ${route}: "${r.name}" chevron is ${r.chev}px wide`);
        // Each row leads with an icon, thumb or nothing; the label should sit beside it, within ~110px of the leading edge.
        if (locale === 'ur') assert.ok(r.gapRight <= 110, `ur ${route}: "${r.name}" label ends ${r.gapRight}px from the right edge`);
        else assert.ok(r.gapLeft <= 110, `en ${route}: "${r.name}" label starts ${r.gapLeft}px from the left edge`);
      }
    }
  }
});

await test('Reminders on the web: iPhone steps on an iPhone, calendar-file steps on a PC or Android', async (p) => {
  await ready(p); await go(p, 'me/reminders');
  assert.match(await p.textContent('#screen'), /Add to iPhone Calendar/); // the test browser is an iPhone
  // A Windows PC gets the calendar-file steps, with no iPhone or Safari in them.
  await p.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130' }); Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 0 }); });
  await go(p, 'today'); await go(p, 'me/reminders');
  const pc = await p.textContent('#screen');
  assert.match(pc, /Save calendar file/); assert.match(pc, /Outlook/); assert.doesNotMatch(pc, /iPhone|Safari/);
});

await test('Install page: the device in hand comes first, Android is covered, and the PC steps read whole', async (p) => {
  await ready(p); await go(p, 'me/install');
  const kick = () => p.$$eval('#screen .card .kicker', (els) => els.map((e) => e.textContent.trim()));
  assert.deepEqual((await kick()).slice(0, 3), ['iPhone', 'Android', 'Windows PC']); // the test browser is an iPhone
  const text = await p.textContent('#screen');
  assert.match(text, /a monitor with a down arrow\)/); assert.doesNotMatch(text, /with \)/);
  await p.evaluate(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/130 Mobile' }); Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 }); });
  await go(p, 'today'); await go(p, 'me/install');
  assert.equal((await kick())[0], 'Android');
});

await test('Doctor summary counts only days with something logged, and says so when a section is empty', async (p) => {
  await ready(p);
  // Opening the app on a day creates it empty; two such days plus one with breakfast ticked.
  await p.evaluate(() => { const S = window.__revive.S; const st = S.get(); st.weights = []; st.medical.questions = [];
    S.day(); S.day(S.addDays(S.dayKey(), -1)); S.day(S.addDays(S.dayKey(), -2)).checks.breakfast = true; S.saveNow(); });
  await go(p, 'me/summary'); await p.reload(); await p.waitForSelector('.summary-doc');
  const t = await p.evaluate(() => document.querySelector('.summary-doc').innerText);
  assert.match(t, /Days logged\s+1\b/);
  assert.doesNotMatch(t, /— L/);
  assert.match(t, /Weight\s+None yet/);
  assert.match(t, /Questions\s+None/);
});

// Every route, Track tab and sheet, in Chinese and Urdu: no English left on screen.
// Allowed: brand and product names, photo authors, URLs, and text already mixed with CJK/Arabic script.
const ROUTES = ['today', 'cook', 'cook/delivery', 'cook/pantry', 'cook/plan', 'cook/shop', 'cook/r/egg_paratha', 'cook/r/egg_muffins', 'train', 'track',
  'me', 'me/account', 'me/credits', 'me/medical', 'me/prayer', 'me/settings', 'me/summary', 'me/badges', 'me/saved', 'me/reminders', 'me/install'];
const SHEET_BUTTONS = ['[data-logmeal]', '[data-drinks]', '[data-filters]', '[data-search]', '[data-weigh]', '[data-logsleep]', '[data-ci]', '[data-recap]', '[data-sleepset]', '[data-errlog]',
  '[data-addq]', '[data-addvisit]', '[data-addlab]', '[data-clr="cleared"]', '[data-clear]', '[data-lock]', '[data-control]', '[data-feel]', '[data-weekly]', '[data-walkday]'];
const ALLOWED = 'Revive|Wajid|Supabase|iPhone|Windows|Android|OLED|ISNA|UTC|PHQ|XP|Face ID|Hello|Google|Meituan|Ele\\.me|Hema|CC BY|CC0|Public domain|Commons|Wikimedia|Open Food Facts|PIN|BMI|GitHub|JSON|ICS|PDF|Kegel|Safari|Microsoft Edge|^Esc$';
const untranslated = (p) => p.evaluate((allowed) => {
  const ok = new RegExp(allowed); const out = [];
  for (const root of [document.querySelector('#app'), document.querySelector('#overlay-root')]) {
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const t = w.currentNode.nodeValue.replace(/\s+/g, ' ').trim(); const el = w.currentNode.parentElement;
      if (!el || el.closest('script,style,svg,textarea,[data-no-tr],.chart')) continue;
      if (!el.offsetParent && getComputedStyle(el).position !== 'fixed') continue;
      // Lone capitals too: day initials (S M T…) are English letters if the locale data falls back.
      if ((/[A-Za-z]{3}/.test(t) || /^[A-Z]$/.test(t)) && !/[㐀-鿿؀-ۿ]/.test(t) && !ok.test(t) && !/^https?:/.test(t)) out.push(t);
    }
  }
  return out;
}, ALLOWED);

for (const loc of ['zh', 'ur']) {
  await test(`${loc === 'zh' ? 'Chinese' : 'Urdu'}: every screen and sheet is translated`, async (p) => {
    await ready(p, { locale: loc });
    // Every ingredient on the shopping list, so every unit ("10 pcs", "500 g", "jar") is checked.
    await p.evaluate(async () => { const { INGREDIENTS } = await import('./js/data/ingredients.js'); const S = window.__revive.S;
      S.get().shopping = INGREDIENTS.map((i) => ({ id: i.id, done: false })); S.get().pantry = INGREDIENTS.map((i) => i.id); S.saveNow(); });
    const left = new Map();
    // Units sit next to the Chinese name, which the general check lets through: check them on their own.
    await go(p, 'cook/shop');
    const units = await p.$$eval('.shop-row .zh span', (els) => els.map((e) => e.textContent).filter((t) => /[A-Za-z]{2}/.test(t)));
    assert.deepEqual([...new Set(units)], [], 'shopping-list units in English');
    // In Chinese the extra Chinese name under each ingredient would only repeat it.
    if (loc === 'zh') { await go(p, 'cook/r/egg_paratha'); assert.equal(await p.$$eval('.ing .zh', (e) => e.length), 0, 'Chinese name shown twice'); }
    const note = async (where) => { for (const t of await untranslated(p)) if (!left.has(t)) left.set(t, where); };
    for (const r of ROUTES) {
      await go(p, r); await note(r);
      if (r === 'track') for (const t of ['food', 'sleep', 'body', 'checkins']) { await p.click(`[data-tab="${t}"]`); await p.waitForTimeout(150); await note(`track/${t}`); }
      for (const sel of SHEET_BUTTONS) {
        const n = await p.$$eval(`#screen ${sel}`, (els) => els.length);
        for (let i = 0; i < n; i++) {
          await go(p, r); const el = (await p.$$(`#screen ${sel}`))[i]; if (!el) continue;
          await el.click(); await p.waitForTimeout(300); await note(`${r} ${sel}`); await clear(p);
        }
      }
    }
    assert.deepEqual([...left].map(([t, w]) => `${w}: ${t}`), []);
  });
}

// A fresh install hides most data-driven text (trends, patterns, the doctor summary's tables, ratings),
// so the crawl above never sees it. Three weeks of history bring it all on screen.
for (const loc of ['zh', 'ur']) {
  await test(`${loc === 'zh' ? 'Chinese' : 'Urdu'}: screens full of data are translated too`, async (p) => {
    await ready(p, { locale: loc });
    await p.evaluate(() => { const S = window.__revive.S; const st = S.get();
      for (let i = 0; i <= 20; i++) { const d = S.day(S.addDays(S.dayKey(), -i));
        d.energy = i % 2 ? 4 : 1; d.mood = i % 2 ? 3 : 2; d.checks.breakfast = !!(i % 2); d.waterMl = i % 2 ? 2000 : 500; d.pf = i % 2;
        d.meals.push({ id: 'm' + i, slot: 'breakfast', name: 'Egg', kcal: 520, protein: 20, time: '09:10' }); d.sleep = { bed: '01:30', wake: '09:00' }; }
      st.weights = [0, 7, 14].map((n, j) => ({ date: S.addDays(S.dayKey(), -n), kg: 62 + j * 0.3 }));
      st.medical.visits.push({ id: 'v1', date: S.dayKey(), who: 'Clinic', notes: 'Notes' });
      st.sxLog = [{ date: S.dayKey(), type: 1, firm: 2, kept: 1, time: 0, semen: 1, anxious: true }];
      st.recipeNotes = { egg_paratha: { rating: 1 } }; S.saveNow(); });
    const left = new Map(); const note = async (where) => { for (const t of await untranslated(p)) if (!/^(Egg|Clinic|Notes)$/.test(t) && !left.has(t)) left.set(t, where); };
    for (const r of ['today', 'track', 'train', 'cook/r/egg_paratha', 'me', 'me/medical', 'me/summary']) {
      await go(p, r); await note(r);
      if (r === 'track') for (const t of ['food', 'sleep', 'body', 'checkins']) { await p.click(`[data-tab="${t}"]`); await p.waitForTimeout(150); await note(`track/${t}`); }
    }
    await go(p, 'train'); await p.click('#screen [data-pf]'); await p.waitForTimeout(300); await note('trainer');
    assert.deepEqual([...left].map(([t, w]) => `${w}: ${t}`), []);
  });
}

// Most days look alike, so an empty day takes yesterday's meals in one tap. For today only meals already past
// are copied; times count from the 04:00 rollover, so 03:59 is the last minute of the day and never past yet.
await test('Log a meal: "Same as yesterday" copies the meals already past, ticks them, and Undo takes them back', async (p) => {
  await ready(p);
  await p.evaluate(() => { const S = window.__revive.S; const y = S.day(S.addDays(S.dayKey(), -1));
    y.meals.push({ id: 'y1', slot: 'breakfast', name: 'Egg paratha', kcal: 620, protein: 28, time: '04:00' },
      { id: 'y2', slot: 'lunch', name: 'Chicken wrap', kcal: 680, protein: 42, time: '04:01' },
      { id: 'y3', slot: 'dinner', name: 'Curry', kcal: 700, protein: 35, time: '03:59' }); S.saveNow(); });
  await go(p, 'today'); await p.click('#screen [data-logmeal]'); await p.waitForSelector('.sheet [data-sameday]');
  assert.match(await p.textContent('.sheet [data-sameday]'), /Same as yesterday\s*2 meals · 1300 kcal/);
  const state = () => p.evaluate(() => { const d = window.__revive.S.day(); return { names: d.meals.map((m) => m.name), times: d.meals.map((m) => m.time), b: !!d.checks.breakfast, l: !!d.checks.lunch, dn: !!d.checks.dinner }; });
  await p.click('.sheet [data-sameday]'); await p.waitForSelector('.toast [data-undo]');
  assert.deepEqual(await state(), { names: ['Egg paratha', 'Chicken wrap'], times: ['04:00', '04:01'], b: true, l: true, dn: false });
  // Undo removes exactly the copies and unticks what the copy ticked.
  await p.click('.toast [data-undo]'); await p.waitForTimeout(150);
  assert.deepEqual(await state(), { names: [], times: [], b: false, l: false, dn: false });
  // Copied again, the day has meals, so the sheet no longer offers it.
  await p.click('#screen [data-logmeal]'); await p.waitForSelector('.sheet [data-sameday]'); await p.click('.sheet [data-sameday]');
  await p.waitForTimeout(150); await clear(p);
  await p.click('#screen [data-logmeal]'); await p.waitForSelector('.sheet #food-q');
  assert.equal(await p.$('.sheet [data-sameday]'), null);
  // The offer reads in the person's language too.
  await ready(p, { locale: 'ur' });
  await p.evaluate(() => { const S = window.__revive.S; S.day().meals = [];
    S.day(S.addDays(S.dayKey(), -1)).meals = [{ id: 'y1', slot: 'breakfast', name: 'Egg', kcal: 620, protein: 28, time: '04:00' }]; S.saveNow(); });
  await go(p, 'today'); await p.click('#screen [data-logmeal]'); await p.waitForSelector('.sheet [data-sameday]'); await p.waitForTimeout(200);
  assert.deepEqual((await untranslated(p)).filter((t) => t !== 'Egg'), []);
});

// Screen readers speak aria-labels, and placeholders and tooltips are read too. Three ways they stayed English:
// the tab bar's "Main" was written back in English after every update; a screen update that reused an element
// rewrote its English label ("Back" going from the pantry to the plan); and a few labels had no entry at all.
await test('Chinese and Urdu: labels, placeholders and tooltips stay translated as you move between screens', async (p) => {
  for (const locale of ['zh', 'ur']) {
    await ready(p, { locale });
    await p.evaluate(() => { const S = window.__revive.S; const st = S.get();
      (st.medical.questions ||= []).push({ id: 'q1', q: 'Q', done: false });
      S.day(S.dayKey()).meals.push({ id: 'm1', slot: 'lunch', name: 'Egg', kcal: 500, protein: 20, time: '13:00' }); S.saveNow(); });
    const left = new Map();
    for (const r of ['today', 'cook', 'cook/pantry', 'cook/plan', 'cook/shop', 'cook/delivery', 'track', 'me', 'me/medical', 'me/settings', 'today']) {
      await go(p, r);
      if (r === 'track') { await p.click('[data-tab="food"]'); await p.waitForTimeout(150); }
      for (const t of await p.evaluate(() => [...document.querySelectorAll('[aria-label],[placeholder],[title]')].flatMap((e) => ['aria-label', 'placeholder', 'title']
        .map((a) => e.getAttribute(a)).filter((v) => v && /[A-Za-z]{3}/.test(v) && !/[\u3400-\u9fff\u0600-\u06ff]/.test(v) && !/@|^eyJ/.test(v))))) if (!left.has(t)) left.set(t, `${locale} ${r}`);
    }
    assert.deepEqual([...left].map(([t, w]) => `${w}: ${t}`), []);
  }
});

// Axis labels used to be placed by count (every label up to eight points), so six weekly dates ran into each
// other, two weeks of sleep rows stacked their dates on top of one another, and in Urdu start/end anchors
// flipped and pushed the first and last dates off the chart.
await test('Chart labels never overlap, run off the chart or stay English, in English, Chinese and Urdu', async (p) => {
  for (const locale of ['en', 'zh', 'ur']) {
    await ready(p, { locale });
    await p.evaluate(() => { const S = window.__revive.S; const st = S.get();
      for (let i = 0; i <= 20; i++) { const d = S.day(S.addDays(S.dayKey(), -i)); d.waterMl = 500 + i * 50; d.coffee = [{ at: '08:00', mg: 80 }];
        d.meals.push({ id: 'm' + i, slot: 'lunch', name: 'Egg', kcal: 900 + i * 20, protein: 30, time: '13:00' }); d.sleep = { bed: '23:30', wake: '07:00' }; }
      st.weights = Array.from({ length: 8 }, (_, j) => ({ date: S.addDays(S.dayKey(), -7 * (7 - j)), kg: 60 + j * 0.2 })); S.saveNow(); });
    const bad = [];
    for (const r of ['today', 'track:food', 'track:sleep', 'track:body']) {
      const [h, tab] = r.split(':'); await go(p, h); if (tab) { await p.click(`[data-tab="${tab}"]`); await p.waitForTimeout(150); }
      bad.push(...(await p.evaluate(({ where, ur }) => [...document.querySelectorAll('#screen svg.chart')].flatMap((svg) => {
        const sb = svg.getBoundingClientRect(); const out = [];
        // Nastaliq's line box is about twice its letters, so Urdu rows are compared by the 12 px the letters use.
        const ts = [...svg.querySelectorAll('text')].filter((t) => t.textContent.trim()).map((t) => { const b = t.getBoundingClientRect(); const k = sb.width / svg.viewBox.baseVal.width; const mid = (b.top + b.bottom) / 2; const half = ur ? 6 * k : b.height / 2; return { t: t.textContent, l: b.left, r: b.right, top: mid - half, bot: mid + half }; });
        for (const a of ts) if (a.l < sb.left - 0.5 || a.r > sb.right + 0.5) out.push(`${where}: "${a.t}" runs off the chart`);
        ts.forEach((a, i) => ts.slice(i + 1).forEach((b) => { if (a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.top < b.bot - 0.5 && b.top < a.bot - 0.5) out.push(`${where}: "${a.t}" overlaps "${b.t}"`); }));
        // Chart text is drawn in SVG, which the translation pass skips, so English axis times ("8p", "6am") stayed.
        if (ur || where.startsWith('zh')) for (const t of ts) if (/[A-Za-z]/.test(t.t)) out.push(`${where}: "${t.t}" is English`);
        return out; }), { where: `${locale} ${r}`, ur: locale === 'ur' })));
    }
    assert.deepEqual(bad, []);
  }
});

// Runs as the phone app would: a Capacitor shell with no plugins, so nothing is really scheduled.
await test('Search results are translated: meal search and app-wide search', async (p) => {
  // The language crawl never types a query, so search results need their own check.
  // Online results are other people's product names, so only built-in results are checked.
  await p.route('**/*openfoodfacts.org/**', (r) => r.abort());
  for (const locale of ['zh', 'ur']) {
    await ready(p, { locale });
    await go(p, 'today'); await p.click('#screen [data-logmeal]'); await p.waitForSelector('.sheet #food-q');
    for (const q of ['chicken', 'egg', 'rice', 'milk']) {
      const before = await p.evaluate(() => document.querySelector('#food-res').innerHTML);
      await p.fill('#food-q', q);
      await p.waitForFunction((b) => { const r = document.querySelector('#food-res'); return r.innerHTML !== b && r.querySelector('[data-food]'); }, before);
      await p.waitForTimeout(150);
      assert.deepEqual(await untranslated(p), [], `${locale} "${q}"`);
    }
    // The portion step: picked food, portion chips and the running total.
    await p.click('.sheet [data-food]'); await p.waitForSelector('.sheet #food-g');
    // The card is translated by the pass that follows each change; wait for it, not for a fixed time.
    await p.waitForFunction(() => document.querySelector('.sheet [data-logfood]')?.textContent.trim() !== 'Log it', null, { timeout: 3000 }).catch(() => {});
    assert.deepEqual(await untranslated(p), [], `${locale} portion step`);
    await clear(p);
    // App-wide search: headings, recipe and food lines.
    await go(p, 'today'); await p.click('#screen [data-search]'); await p.waitForSelector('.sheet #gs-q');
    for (const q of ['chicken', 'egg', 'sleep', 'coffee']) {
      await p.fill('#gs-q', q); await p.waitForTimeout(450);
      assert.deepEqual(await untranslated(p), [], `${locale} search "${q}"`);
    }
    // Searching in the app's own language finds things too.
    const own = { zh: ['睡眠', '医生', '鸡蛋'], ur: ['نیند', 'ڈاکٹر', 'چکن'] }[locale];
    for (const q of own) {
      await p.fill('#gs-q', q); await p.waitForTimeout(450);
      assert.ok(await p.locator('.sheet [data-go], .sheet .list-item').count() > 0, `${locale} search "${q}" finds nothing`);
    }
    await clear(p);
    await go(p, 'today'); await p.click('#screen [data-logmeal]'); await p.waitForSelector('.sheet #food-q');
    await p.fill('#food-q', own[2]); await p.waitForSelector('#food-res [data-food]', { timeout: 3000 });
    await clear(p);
  }
});

await test('Today shows the next reminder only when notifications are on, in every language', async (p) => {
  await p.addInitScript(() => { window.Capacitor = { isNativePlatform: () => true, Plugins: {} }; });
  const set = async (patch) => { await p.evaluate((patch) => { const S = window.__revive.S; Object.assign(S.get(), patch); S.saveNow(); }, patch); await p.reload(); await p.waitForSelector('#screen'); await p.waitForTimeout(300); await clear(p); };
  await ready(p);
  assert.equal(await p.$('.nx-foot'), null, 'hidden while notifications are off');
  await set({ nativeReminders: true });
  assert.match(await p.textContent('.nx-foot'), /Next reminder · \S.*\d/);
  await p.click('.nx-foot'); await p.waitForTimeout(250);
  assert.equal(await p.evaluate(() => location.hash), '#me/reminders');
  for (const locale of ['zh', 'ur']) {
    await p.evaluate((l) => { location.hash = 'today'; window.__revive.S.get().settings.locale = l; }, locale); await set({});
    assert.ok(await p.$('.nx-foot'), `${locale}: shown`);
    assert.deepEqual(await untranslated(p), [], `${locale}: translated`);
  }
});

await test('Urdu switches to right-to-left', async (p) => {
  await ready(p, { locale: 'ur' });
  assert.equal(await p.evaluate(() => document.documentElement.dir), 'rtl');
  assert.match(await p.textContent('nav.tabbar'), /آج/);
});

// axe-core, WCAG 2.1 A/AA: every route and the main sheets in English, and the five tabs in
// Chinese and Urdu (script, direction and font change contrast and layout).
await test('Accessibility: no WCAG 2.1 A/AA violations on any screen, sheet or language', async (p) => {
  const bad = [];
  const scan = async (where) => {
    await p.addScriptTag({ path: axePath });
    const v = await p.evaluate(async () => (await axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21aa'] })).violations.map((x) => `${x.id} (${x.nodes.length}): ${x.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(', ')}`));
    if (v.length) bad.push(`${where}: ${v.join(', ')}`);
  };
  await ready(p);
  for (const h of ROUTES) { await go(p, h); await scan(h); }
  for (const [h, sel] of [['today', '[data-logmeal]'], ['today', '[data-search]'], ['cook', '[data-filters]'], ['me/settings', '[data-errlog]']]) {
    await go(p, h); await p.click(`#screen ${sel}`); await p.waitForSelector('.sheet'); await scan(`${h} ${sel}`); await clear(p);
  }
  for (const loc of ['zh', 'ur']) {
    await ready(p, { locale: loc });
    for (const h of ['today', 'cook', 'train', 'track', 'me']) { await go(p, h); await scan(`${loc} ${h}`); }
  }
  assert.deepEqual(bad, []);
});

await test('Screen reader: every control is named, one heading per screen, sheets announce their title', async (p) => {
  await ready(p);
  const problems = [];
  const check = (where) => p.evaluate((w) => {
    const out = [];
    for (const el of document.querySelectorAll('#app button, #app a[href], #app input, #app select, #overlay-root button, #overlay-root a[href], #overlay-root input, #overlay-root select')) {
      if ((!el.offsetParent && getComputedStyle(el).position !== 'fixed') || el.type === 'hidden' || el.closest('[aria-hidden="true"]')) continue;
      const lab = el.id && document.querySelector(`label[for="${el.id}"]`);
      const n = (el.getAttribute('aria-label') || lab?.textContent || el.closest('label')?.textContent || el.textContent || el.getAttribute('placeholder') || el.title || '').replace(/\s+/g, ' ').trim();
      if (!n) out.push(`${w}: unnamed ${el.tagName.toLowerCase()} ${el.outerHTML.slice(0, 60)}`);
    }
    return out;
  }, where);
  for (const h of ['today', 'cook', 'cook/r/egg_paratha', 'cook/pantry', 'cook/plan', 'train', 'track', 'me', 'me/settings', 'me/medical']) {
    await go(p, h); await p.waitForTimeout(150);
    problems.push(...await check(h));
    const h1 = await p.$$eval('#screen h1', (els) => els.length);
    if (h1 !== 1) problems.push(`${h}: ${h1} h1 headings`);
  }
  for (const sel of ['[data-logmeal]', '[data-search]', '[data-drinks]']) {
    await go(p, 'today'); await p.click(sel); await p.waitForTimeout(350);
    if (sel === '[data-drinks]') { await p.click('.toast [data-extra]'); await p.waitForTimeout(350); }
    const d = await p.evaluate(() => { const x = [...document.querySelectorAll('[role="dialog"]')].at(-1); return x && { label: x.getAttribute('aria-label'), modal: x.getAttribute('aria-modal') }; });
    if (!d?.label || d.modal !== 'true') problems.push(`${sel}: dialog ${JSON.stringify(d)}`);
    problems.push(...await check(`sheet ${sel}`));
    await clear(p);
  }
  assert.deepEqual(problems, []);
});

await test('Hostile text in any field is shown as text, never run', async (p) => {
  await ready(p);
  const X = '<img src=x onerror="window.__xss=1"><b id="inj">x</b>';
  await p.evaluate((X) => {
    const S = window.__revive.S; const st = S.get(); const d = S.day();
    st.profile.name = X; d.notes = X; d.meals.push({ id: 'x', slot: 'lunch', name: X, kcal: 100, protein: 5, time: '12:00' });
    st.myMeals = [{ id: 'm', name: X, kcal: 100, protein: 5 }];
    st.medical.visits.push({ id: 'v', date: S.dayKey(), who: X, notes: X }); st.medical.labs.push({ id: 'l', date: S.dayKey(), name: X, value: X, unit: X, ref: X });
    st.medical.questions = [{ id: 'q', q: X, done: false }]; st.recipeNotes = { egg_paratha: { rating: 4, note: X } };
    st.prayer = { enabled: true, city: 'custom', lat: 39.9, lng: 116.4, tz: 8 }; S.saveNow();
  }, X);
  await p.reload(); await p.waitForSelector('#screen');
  for (const h of ['today', 'track', 'me', 'me/medical', 'me/summary', 'me/settings', 'cook/r/egg_paratha']) {
    await go(p, h); if (h === 'track') { await p.click('[data-tab="food"]'); await p.waitForTimeout(150); }
  }
  await go(p, 'today'); await p.click('[data-logmeal]'); await p.waitForTimeout(300);
  assert.equal(await p.evaluate(() => window.__xss), undefined, 'injected script ran');
  assert.equal(await p.$('#inj'), null, 'injected element was rendered');
});

await test('Imported backup files are validated', async (p) => {
  await ready(p);
  const bad = await p.evaluate(() => { try { window.__revive.S.importJSON('{"profile":5,"days":"x"}'); return 'accepted'; } catch (e) { return 'rejected'; } });
  assert.equal(bad, 'rejected');
  const odd = await p.evaluate(() => { const S = window.__revive.S; S.importJSON(JSON.stringify({ version: 2, profile: { name: 'A' }, days: { 'not-a-date': {}, '2026-01-02': { meals: [{ name: 'ok', kcal: 'NaN' }], waterMl: -5 } }, weights: [{ date: 'bad', kg: 'x' }, { date: '2026-01-02', kg: 63 }] })); const st = S.get(); return { days: Object.keys(st.days), water: st.days['2026-01-02'].waterMl, kcal: st.days['2026-01-02'].meals[0].kcal, weights: st.weights.length }; });
  assert.deepEqual(odd, { days: ['2026-01-02'], water: 0, kcal: 0, weights: 1 });
});

await test('Two windows open at once never lose each other’s entries', async (p) => {
  await ready(p);
  const q = await p.context().newPage(); await q.goto(BASE); await q.waitForSelector('#screen'); await q.waitForTimeout(300);
  await q.evaluate(() => document.querySelectorAll('#overlay-root > *, .toast').forEach((e) => e.remove()));
  await p.click('[data-water]'); await p.waitForTimeout(300);           // window A: water
  await q.click('[data-logmeal]'); await q.click('[data-quick="1"]');      // window B: a meal, saved after A
  await q.waitForTimeout(500); await p.waitForTimeout(300);
  for (const page of [p, q]) {
    const d = await page.evaluate(() => { const d = window.__revive.S.day(); return { water: d.waterMl, meals: d.meals.length }; });
    assert.deepEqual(d, { water: 250, meals: 1 });
  }
  const stored = await p.evaluate(() => { const d = Object.values(JSON.parse(localStorage.getItem('revive.v1')).days).pop(); return { water: d.waterMl, meals: d.meals.length }; });
  assert.deepEqual(stored, { water: 250, meals: 1 });
  await q.close();
});

await test('Stays fast with three years of history', async (p) => {
  await ready(p);
  const kb = await p.evaluate(() => { const S = window.__revive.S; const st = S.get(); st.createdAt = Date.now() - 1100 * 864e5;
    for (let i = 0; i < 1095; i++) { const d = S.day(S.addDays(S.dayKey(), -i)); d.meals = Array.from({ length: 5 }, (_, j) => ({ id: `${i}-${j}`, slot: 'lunch', name: 'Chicken wrap', kcal: 500, protein: 30, time: '13:00' })); d.checks = { breakfast: true, lunch: true, dinner: true }; d.energy = 3; d.mood = 3; d.sleep = { bed: '00:30', wake: '08:30' }; d.coffee = ['09:00']; d.waterMl = 2000; }
    S.saveNow(); return Math.round(localStorage.getItem('revive.v1').length / 1024); });
  assert.ok(kb < 2500, `stored ${kb} KB`);
  // A low-end phone: 4x CPU slowdown. Budgets are 1.5 s to first paint and 100 ms per tab switch;
  // the assertions allow 2x headroom for slower CI machines, so they catch regressions, not noise.
  const cdp = await p.context().newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await p.reload(); await p.waitForSelector('.t-head');
  const fcp = await p.evaluate(() => performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? 0);
  assert.ok(fcp > 0 && fcp < 3000, `first paint ${Math.round(fcp)} ms`);
  for (const h of ['cook', 'train', 'track', 'me', 'today']) {
    const times = [];
    for (let i = 0; i < 3; i++) {
      times.push(await p.evaluate(async (h) => { const t = performance.now(); location.hash = h; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return performance.now() - t; }, h));
      await p.evaluate(() => { location.hash = 'today'; }); await p.waitForTimeout(80);
    }
    const best = Math.min(...times);
    assert.ok(best < 200, `${h} took ${Math.round(best)} ms on a slow phone`);
  }
});

await test('A screen error shows recovery instead of a blank app', async (p) => {
  await ready(p);
  await p.evaluate(() => { window.__revive.S.day().meals = null; window.__revive.render(); });
  await p.waitForSelector('[data-crash-home]');
  await p.evaluate(() => { window.__revive.S.day().meals = []; }); await p.click('[data-crash-home]');
  await p.waitForSelector('.t-head');
  // The caught error is visible in Settings → Error log, and can be cleared
  await go(p, 'me/settings');
  assert.match(await p.textContent('[data-errlog]'), /recorded/);
  await p.click('[data-errlog]'); await p.waitForTimeout(300);
  assert.match(await p.textContent('#overlay-root'), /render:today/);
  await p.click('[data-errclear]'); await p.waitForTimeout(300);
  assert.match(await p.textContent('[data-errlog]'), /No errors recorded/);
}, { allowErrors: true });

// WCAG 1.4.4: text at 200% without loss. The app zooms the whole UI, so a 360 px phone at 2x
// has 180 px of layout width. Nothing may run off screen or be cut off by a card; regions that
// scroll sideways on purpose (data tables, carousels, chip rows) are allowed.
await test('Text at 200% on a narrow phone: nothing runs off screen or gets clipped', async (p) => {
  await p.setViewportSize({ width: 360, height: 740 });
  await ready(p);
  const off = [];
  for (const h of ['today', 'cook', 'cook/r/egg_paratha', 'cook/pantry', 'cook/plan', 'cook/shop', 'cook/delivery', 'train', 'track',
    'me', 'me/settings', 'me/medical', 'me/prayer', 'me/reminders', 'me/summary']) {
    await go(p, h);
    await p.evaluate(() => document.documentElement.style.setProperty('--zoom', '2'));
    await p.waitForTimeout(100);
    off.push(...(await p.evaluate((route) => {
      const vw = document.documentElement.clientWidth; const out = [];
      for (const el of document.querySelectorAll('#screen *')) {
        if (el.closest('svg, .carousel, .chips.scroll, .seg, .yheat') || el.children.length || !el.textContent.trim()) continue;
        if (getComputedStyle(el).textOverflow === 'ellipsis') continue;
        const r = el.getBoundingClientRect(); if (!r.width) continue;
        let bad = r.right > vw + 1 ? `off screen +${Math.round(r.right - vw)}px` : null;
        for (let a = el.parentElement; a && a.id !== 'screen'; a = a.parentElement) {
          const o = getComputedStyle(a).overflowX;
          if (o === 'auto' || o === 'scroll') { bad = null; break; }
          if (o !== 'visible') { const ar = a.getBoundingClientRect(); if (r.right > ar.right + 1 || r.left < ar.left - 1) bad = `clipped by .${a.classList[0]}`; break; }
        }
        if (bad) out.push(`${route}: "${el.textContent.trim().slice(0, 30)}" ${bad}`);
      }
      return out;
    }, h)));
  }
  assert.deepEqual(off, []);
});

// The desktop app in a narrow window uses the phone tab bar; the sidebar's keyboard hints and
// footer must not squeeze into it.
await test('Desktop app in a narrow window: tab bar fits, no sidebar extras', async () => {
  const ctx = await browser.newContext({ viewport: { width: 560, height: 800 } }); const p = await ctx.newPage();
  try {
    await ready(p);
    const r = await p.evaluate(() => {
      const vw = document.documentElement.clientWidth; const shown = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length).length;
      const over = [...document.querySelectorAll('nav.tabbar *')].filter((e) => e.getBoundingClientRect().right > vw + 1).length;
      return { kbd: shown('.tab kbd'), foot: shown('.side-foot'), over };
    });
    assert.deepEqual(r, { kbd: 0, foot: 0, over: 0 });
  } finally { await ctx.close(); }
});

// The app promises to work without a connection once it has been opened. After the first
// visit the service worker serves every screen, and the photos in view, with the network off.
await test('Works offline after the first visit', async (p) => {
  await ready(p);
  await p.waitForFunction(() => navigator.serviceWorker?.ready.then(() => true), null, { timeout: 15000 });
  await p.reload(); await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 });
  await p.context().setOffline(true);
  const failed = [];
  p.on('requestfailed', (r) => { if (r.url().startsWith(BASE)) failed.push(r.url().slice(BASE.length)); });
  for (const h of ['today', 'cook', 'cook/r/egg_paratha', 'train', 'track', 'me', 'me/settings']) {
    await p.goto(BASE + '#' + h); await p.waitForSelector('#screen h1', { timeout: 5000 });
    const broken = await p.evaluate(() => [...document.images].filter((i) => i.getBoundingClientRect().top < innerHeight && i.complete && i.naturalWidth === 0).map((i) => i.src));
    assert.deepEqual(broken, [], `${h}: images`);
  }
  await p.context().setOffline(false);
  assert.deepEqual(failed, [], 'requests that failed offline');
});

await test('Random taps across the app cause no errors', async (p) => {
  await ready(p);
  for (const h of ['today', 'cook', 'train', 'track', 'me', 'me/settings']) {
    await go(p, h);
    for (let i = 0; i < 25; i++) {
      const els = await p.$$('#screen button:not([data-reset]):not([data-lock]):not([data-lang]), .sheet button');
      if (!els.length) break;
      const el = els[Math.floor(Math.random() * els.length)];
      if (await el.isVisible().catch(() => false)) await el.click({ timeout: 1000 }).catch(() => {});
      if (Math.random() < 0.3) await p.evaluate(() => document.querySelectorAll('.cookmode, .trainer, .moment, .scanner').forEach((x) => (x.closest('#overlay-root > *') || x).remove()));
    }
  }
});

await browser.close(); server.close();
for (const r of results) console.log(r[0] === 'ok' ? '  ✓' : '  ✗', r[1], r[2] ? `— ${r[2]}` : '');
const failed = results.filter((r) => r[0] !== 'ok').length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
