// Kingdoms K-2, stage K2-4: the admin console's Kingdom economy (#84; docs/kingdoms-k2-plan.md 2.6,
// 2.8; docs/kingdoms-k2-report.md, section 4). On the fake backend, whose admin function mirrors
// supabase/functions/admin/index.ts: the economy's capability in meta (absent for admin v9, then
// 'closed' or 'open'), the economy on the player and plot records, the correction with the Kingdom it
// names, and the resource ledger's read. The real function and database are tested on the local stack
// (tests/db/kingdom-economy-api.test.mjs, KE-24 to KE-26).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, signIn, settle, FakeBackend, makeHero, axe, adminTab, ACCOUNTS } from './harness.mjs';

let env;
before(async () => { env = await setup(); });
after(async () => { await env?.close(); });

const MAX = Number.MAX_SAFE_INTEGER;
const PLOT_ID = 101; // the first plot seeded: the player's hero's, at 9, 3
const day = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

// The hero's Kingdom, with an economy: some stock, settled a moment ago. No mine or farm, so the Ore and
// Food shown don't move while a test runs (the woodcutter's Wood does).
function kingdom({ stock = {}, levels = {}, construction = null, rev = 3, clockAgo = 1000 } = {}) {
  const now = Date.now();
  return {
    plot: { x: 9, y: 3 }, claimedAt: 1,
    stock: { ore: 12, food: 30, wood: 5, material: 4, ...stock },
    levels: { mine: 0, farm: 0, woodcutter: 2, storehouse: 0, ...levels },
    rem: { ore: 0, food: 0, wood: 0 },
    clock: now - clockAgo, construction: typeof construction === 'function' ? construction(now) : construction, rev,
  };
}
const farmUnderWay = (now) => ({ id: '31111111-2222-4333-8444-555555555555', building: 'farm', toLevel: 1, startedAt: now - 2000, finishAt: now + 3600_000, paid: { gold: 60, ore: 10, food: 0, wood: 0, material: 0 } });

async function console_({ who = 'admin', economy = 'open', k = kingdom(), ledger = null, width = 1440, height = 900, hash = '#player/char-player' } = {}) {
  const hero = makeHero();
  hero.kingdom = k;
  const backend = new FakeBackend({
    hero, adminKingdoms: 'open', adminEconomy: economy, resourceLedger: ledger,
    kingdoms: { plots: [{ x: 9, y: 3, status: 'claimed', character_id: 'char-player' }, { x: 3, y: 2, status: 'claimed', name: 'Alda' }] },
  });
  const ctx = await env.page({ backend, viewport: { width, height }, mobile: width < 900 });
  await signIn(ctx.page, env.url, who, `/admin.html${hash}`);
  await ctx.page.waitForSelector('.a-nav', { timeout: 15000 });
  if (hash.startsWith('#player/')) await ctx.page.waitForSelector('#player-title', { timeout: 15000 });
  await ctx.page.waitForTimeout(300);
  await settle(ctx.page);
  return ctx;
}
async function done(ctx) {
  assert.deepEqual(ctx.backend.unexpected, [], 'no request may leave the fake backend');
  assert.deepEqual(ctx.page.errors, [], 'no page errors');
  assert.deepEqual(ctx.page.nativeDialogs, [], 'no native dialogs');
  await ctx.context.close();
}
const noAxe = async (page, label) => assert.deepEqual((await axe(page, { minImpact: 'minor' })).map((v) => `${v.id}:${v.impact}`), [], label);
const adminCalls = (backend, action) => backend.calls.filter((c) => c.fn === 'admin' && c.action === action);
const corrections = (backend) => backend.adminCorrections || [];
const text = (page) => page.textContent('#admin');
// Whether an element is there, as a boolean: an element handle in a failed assertion would be printed whole.
const has = async (page, sel) => !!(await page.$(sel));
// A table's body rows, as text, found by its caption (dataTable() labels each table with one).
const tableRows = (page, caption) => page.$$eval('table', (ts, cap) => {
  const t = ts.find((x) => x.caption?.textContent === cap);
  return t ? [...t.tBodies[0].rows].map((tr) => [...tr.cells].map((c) => c.textContent.trim())) : null;
}, caption);
async function showPlot(page, x, y) {
  await adminTab(page, 'kingdoms');
  await page.waitForSelector('#kp-x');
  await page.fill('#kp-x', String(x));
  await page.fill('#kp-y', String(y));
  await page.click('#kp-find button[type=submit]');
  await page.waitForFunction((t) => document.querySelector('#kp-title')?.textContent === t && !document.querySelector('[aria-busy="true"]'), `Plot ${x}, ${y}`);
  await settle(page);
}
async function economyTab(page) {
  await adminTab(page, 'economy');
  await page.waitForFunction(() => !document.querySelector('#admin [aria-busy="true"]') && !/Loading/.test(document.querySelector('#admin')?.textContent || ''));
  await settle(page);
}
async function submitCorrection(page) {
  await page.click('#kcorrect button[type=submit]');
  await page.waitForFunction(() => !document.querySelector('#kcorrect [aria-busy="true"]'));
  await settle(page);
}

// ------------------------------------------------------------ the capability (plan 2.8)
test('K6-1 admin v9 (no economy in meta): nothing economic is shown, read or sent', async () => {
  const ctx = await console_({ economy: null });
  const { page, backend } = ctx;
  assert.match(await text(page), /Kingdom on plot 9, 3/, 'the Kingdom itself is shown, as in K1-4');
  assert.equal(await page.locator('#pk-econ-title, #kcorrect').count(), 0, 'no economy, and no correction form');
  await showPlot(page, 9, 3);
  assert.equal(await page.locator('#kp-econ-title').count(), 0, 'no economy on the plot record');
  await economyTab(page);
  assert.doesNotMatch(await text(page), /Kingdom resources/, 'no resource ledger');
  assert.equal(adminCalls(backend, 'resourceLedger').length, 0, 'never asked for');
  assert.deepEqual(corrections(backend), [], 'no correction sent');
  assert.ok(adminCalls(backend, 'update').every((c) => c.args?.patch?.kingdom == null), 'no economic field in any edit');
  await done(ctx);
});

test('K6-2 closed: the economy as stored, read-only; no correction offered; the ledger read and said to be closed', async () => {
  const ctx = await console_({ economy: 'closed', ledger: [] });
  const { page, backend } = ctx;
  assert.match(await page.textContent('#admin'), /The Kingdom economy is closed\. Shown as stored\./);
  assert.match(await text(page), /Corrections open with the Kingdom economy\./);
  assert.equal(await page.locator('#kcorrect').count(), 0, 'no form');
  // The stock as stored: not settled forward.
  const stock = await tableRows(page, 'Kingdom stock');
  assert.deepEqual(stock.find((r) => r[0] === 'Ore'), ['Ore', '12']);
  await showPlot(page, 9, 3);
  assert.equal(await page.locator('#kp-econ-title').count(), 1, 'the plot record shows it too');
  await economyTab(page);
  assert.match(await text(page), /Kingdom resources/);
  assert.match(await text(page), /The Kingdom economy is closed, so nothing is recorded while it stays closed\./);
  assert.equal(adminCalls(backend, 'resourceLedger').length, 1, 'read once');
  assert.deepEqual(corrections(backend), []);
  await done(ctx);
});

// ------------------------------------------------------------ corrections (plan 2.8; K2-4)
test('K6-3 open, an admin: a correction sends only the fields filled in, with the Kingdom as shown; applied and audited', async () => {
  const ctx = await console_();
  const { page, backend } = ctx;
  assert.match(await text(page), /worked out for this view\. Looking saves nothing\./);
  assert.equal(await page.inputValue('#kc-ore'), '', 'the fields start blank: blank keeps the value');
  assert.match(await page.textContent('#kc-ore-hint'), /^Now \d+\.$/);
  // Nothing filled in: nothing sent.
  await submitCorrection(page);
  assert.match(await page.textContent('#kcorrect-error'), /Fill in at least one value/);
  // A value that isn't a whole number: an inline error, nothing sent.
  await page.fill('#kc-food', '2.5');
  await submitCorrection(page);
  assert.equal(await page.getAttribute('#kc-food', 'aria-invalid'), 'true');
  assert.deepEqual(corrections(backend), []);
  await page.fill('#kc-food', '');
  await page.fill('#kc-ore', '40');
  await page.fill('#kc-farm', '1');
  const reads = adminCalls(backend, 'player').length;
  await submitCorrection(page);
  assert.deepEqual(corrections(backend).map((c) => c.patch), [{ kingdom: { plot: PLOT_ID, rev: 3, stock: { ore: 40 }, levels: { farm: 1 } } }]);
  assert.equal(backend.heroes[ACCOUNTS.player.id].kingdom.stock.ore, 40);
  assert.equal(backend.heroes[ACCOUNTS.player.id].kingdom.levels.farm, 1);
  assert.match(await page.textContent('#toast'), /Kingdom corrected\./);
  assert.equal(adminCalls(backend, 'player').length, reads + 1, 'the hero is read again');
  assert.equal(await page.inputValue('#kc-ore'), '', 'and the form shows fresh');
  assert.match(await page.textContent('#kc-ore-hint'), /^Now 40\.$/);
  const entry = backend.adminData().log.find((l) => l.action === 'edit');
  assert.deepEqual(entry.details, { 'kingdom.stock.ore': [12, 40], 'kingdom.levels.farm': [0, 1] });
  assert.equal(corrections(backend).length, 1, 'sent once');
  await done(ctx);
});

test('K6-4 open, a moderator: the economy is shown, and no correction is offered', async () => {
  const ctx = await console_({ who: 'mod' });
  const { page, backend } = ctx;
  assert.equal(await page.locator('#pk-econ-title').count(), 1);
  assert.equal(await page.locator('#kcorrect').count(), 0);
  assert.deepEqual(corrections(backend), []);
  await done(ctx);
});

test('K6-5 a Kingdom that changed since it was seen: the correction is refused, the hero read again, and nothing sent again', async () => {
  const ctx = await console_();
  const { page, backend } = ctx;
  // A construction finished meanwhile (its revision moved on).
  backend.heroes[ACCOUNTS.player.id].kingdom.rev = 5;
  await page.fill('#kc-ore', '40');
  const reads = adminCalls(backend, 'player').length;
  await submitCorrection(page);
  assert.match(await page.textContent('#kcorrect-error'), /changed since you looked/);
  assert.equal(adminCalls(backend, 'player').length, reads + 1, 'read again');
  assert.equal(await page.getAttribute('#kcorrect', 'data-rev'), '5', 'the form now names the Kingdom as it is');
  assert.equal(await page.inputValue('#kc-ore'), '', 'what was typed for the old one is cleared');
  assert.equal(backend.heroes[ACCOUNTS.player.id].kingdom.stock.ore, 12, 'nothing applied');
  assert.equal(corrections(backend).length, 1, 'and nothing sent again');
  // Released and claimed again meanwhile (a new ownership instance): plot_changed, the same way.
  const pl = backend.plots.find((p) => p.character_id === 'char-player');
  pl.id = 777;
  backend.heroes[ACCOUNTS.player.id].kingdom.rev = 5;
  await page.fill('#kc-ore', '41');
  await submitCorrection(page);
  // The form named 101; the fake read the hero again after the refusal.
  assert.equal(corrections(backend)[1].patch.kingdom.plot, PLOT_ID);
  assert.match(await page.textContent('#kcorrect-error'), /changed since you looked/);
  assert.equal(await page.getAttribute('#kcorrect', 'data-plot'), '777');
  assert.equal(corrections(backend).length, 2);
  assert.equal(backend.heroes[ACCOUNTS.player.id].kingdom.stock.ore, 12);
  await done(ctx);
});

test('K6-6 a construction under way: its building can\'t be corrected, and the refund\'s headroom is kept (K2-2-Q1)', async () => {
  const ctx = await console_({ k: kingdom({ stock: { ore: 5 }, construction: farmUnderWay, rev: 4 }) });
  const { page, backend } = ctx;
  assert.match(await text(page), /Under construction: Farm to level 1/);
  assert.match(await text(page), /Paid 60 gold, 10 Ore; a cancel refunds it all\./);
  assert.equal(await page.isDisabled('#kc-farm'), true, 'the farm\'s level can\'t be corrected');
  assert.match(await page.textContent('#kc-farm-hint'), /under construction to 1/);
  await page.fill('#kc-ore', String(MAX - 10 + 1));
  await submitCorrection(page);
  assert.match(await page.textContent('#kcorrect-error'), /no room to refund the construction/);
  assert.equal(backend.heroes[ACCOUNTS.player.id].kingdom.stock.ore, 5, 'nothing applied');
  await page.fill('#kc-ore', String(MAX - 10));
  await submitCorrection(page);
  assert.equal(backend.heroes[ACCOUNTS.player.id].kingdom.stock.ore, MAX - 10, 'exactly the room: applied');
  assert.deepEqual(corrections(backend).map((c) => Object.keys(c.patch.kingdom).sort()), [['plot', 'rev', 'stock'], ['plot', 'rev', 'stock']], 'never a level');
  await done(ctx);
});

test('K6-7 a malformed Kingdom: said so, on both records; no correction is offered', async () => {
  // A construction due before the clock and still pending: what the lifecycle never stores.
  const k = kingdom({ construction: (now) => ({ ...farmUnderWay(now), startedAt: now - 9000, finishAt: now - 5000 }) });
  const ctx = await console_({ k });
  const { page, backend } = ctx;
  assert.match(await text(page), /economic records are malformed \(construction\)/);
  assert.equal(await page.locator('#kcorrect').count(), 0);
  await showPlot(page, 9, 3);
  assert.match(await text(page), /economic records are malformed/);
  assert.deepEqual(corrections(backend), []);
  await done(ctx);
});

test('K6-8 a correction on its way: a second press sends nothing', async () => {
  const ctx = await console_();
  const { page, backend } = ctx;
  const release = backend.hold('update');
  await page.fill('#kc-ore', '40');
  await page.click('#kcorrect button[type=submit]');
  await page.waitForSelector('#kcorrect button[aria-busy="true"]');
  await page.click('#kcorrect button[type=submit]');
  await page.waitForTimeout(300);
  release();
  await page.waitForFunction(() => !document.querySelector('#kcorrect [aria-busy="true"]'));
  await settle(page);
  assert.equal(adminCalls(backend, 'update').length, 1);
  assert.equal(corrections(backend).length, 1);
  await done(ctx);
});

test('K6-12 values typed for one Kingdom are cleared when the hero is read again with another; kept for the same one', async () => {
  const ctx = await console_();
  const { page, backend } = ctx;
  const heal = async () => {
    await page.click('[data-a="quick"][data-v="heal"]');
    await page.waitForFunction(() => !document.querySelector('[data-a="quick"].pending'));
    await settle(page);
  };
  // The control: a quick fix reads the hero again, with the same Kingdom; what was typed stays.
  await page.fill('#kc-ore', '40');
  await heal();
  assert.equal(await page.getAttribute('#kcorrect', 'data-plot'), String(PLOT_ID));
  assert.equal(await page.inputValue('#kc-ore'), '40', 'kept for the same Kingdom');
  // Released and claimed again behind the console (another instance and revision); a quick fix reads
  // the hero again: the form now names the new Kingdom, and the 40 typed for the old one is gone.
  backend.plots.find((pl) => pl.character_id === 'char-player').id = 777;
  backend.heroes[ACCOUNTS.player.id].kingdom.rev = 5;
  await heal();
  assert.equal(await page.getAttribute('#kcorrect', 'data-plot'), '777');
  assert.equal(await page.getAttribute('#kcorrect', 'data-rev'), '5');
  assert.equal(await page.inputValue('#kc-ore'), '', 'cleared');
  await submitCorrection(page);
  assert.match(await page.textContent('#kcorrect-error'), /Fill in at least one value/);
  assert.deepEqual(corrections(backend), [], 'nothing was sent for the new Kingdom');
  await done(ctx);
});

// K2-ADM02: after a correction, the record shown is replaced by a new read. If that read fails, the
// record is known to be out of date: no correction is offered on it until the hero is read again.
test('K6-13 a correction whose re-read fails: the form is withheld until the hero is read again', async () => {
  const ctx = await console_();
  const { page, backend } = ctx;
  const withheld = async () => {
    assert.equal(await has(page, '#kcorrect'), false, 'no form on the out-of-date record');
    assert.match(await text(page), /couldn’t be read again after the last correction/);
  };
  const reload = async () => {
    await page.click('[data-a="kpHeroReload"]');
    await page.waitForFunction(() => !document.querySelector('[data-a="kpHeroReload"][aria-busy="true"]'));
    await settle(page);
  };
  // Refused (the Kingdom changed since it was seen), and the read after it fails.
  backend.heroes[ACCOUNTS.player.id].kingdom.rev = 5;
  await page.fill('#kc-ore', '40');
  backend.failNext('player', 500, 'Server error.');
  await submitCorrection(page);
  await withheld();
  await noAxe(page, 'the withheld form, with Reload the hero');
  // Reload fails too: still withheld.
  backend.failNext('player', 500, 'Server error.');
  await reload();
  await withheld();
  // Reload succeeds: the form is back, for the Kingdom as it now is, and empty.
  await reload();
  assert.equal(await page.getAttribute('#kcorrect', 'data-rev'), '5');
  assert.equal(await page.inputValue('#kc-ore'), '');
  // Applied this time, but the read after it fails: the record shown is out of date as well.
  await page.fill('#kc-ore', '41');
  backend.failNext('player', 500, 'Server error.');
  await submitCorrection(page);
  assert.equal(backend.heroes[ACCOUNTS.player.id].kingdom.stock.ore, 41);
  await withheld();
  assert.equal(corrections(backend).length, 2, 'one for each correction sent, none from the withheld form');
  await done(ctx);
});

// K2-ADM02: the pending correction belongs to its sign-in. One answered after the next sign-in began
// leaves that sign-in's own correction pending.
test('K6-14 a correction answered after the next sign-in began leaves that sign-in\'s correction pending', async () => {
  const ctx = await console_();
  const { page, backend } = ctx;
  const updates = () => adminCalls(backend, 'update').length;
  const until = async (cond, what, ms = 8000) => {
    const end = Date.now() + ms;
    while (!cond()) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const releaseOld = backend.holdOnce('update');
  await page.fill('#kc-ore', '40');
  await page.click('#kcorrect button[type=submit]');
  await until(() => updates() === 1, 'the first correction');
  // Signed out and in again here; the address still opens the hero.
  await page.click('[data-a="signout"]');
  await page.waitForSelector('#login');
  await page.fill('#email', ACCOUNTS.admin.email);
  await page.fill('#password', ACCOUNTS.admin.password);
  await page.click('#login button[type=submit]');
  await page.waitForSelector('#kcorrect', { timeout: 15000 });
  await page.waitForTimeout(300); // not settle(): a pending carried over would never settle
  assert.equal(await has(page, '#kcorrect button[aria-busy="true"]'), false, 'the old correction isn\'t this sign-in\'s');
  const releaseNew = backend.holdOnce('update');
  await page.fill('#kc-food', '9');
  await page.click('#kcorrect button[type=submit]');
  await until(() => updates() === 2, 'the new sign-in\'s correction');
  await page.waitForSelector('#kcorrect button[aria-busy="true"]');
  releaseOld(); // the old sign-in's correction is answered now
  await page.waitForTimeout(500);
  assert.equal(await has(page, '#kcorrect button[aria-busy="true"]'), true, 'still pending');
  await page.click('#kcorrect button[type=submit]');
  await page.waitForTimeout(300);
  assert.equal(updates(), 2, 'a second press sends nothing');
  releaseNew();
  await page.waitForFunction(() => !document.querySelector('#kcorrect [aria-busy="true"]'));
  await settle(page);
  assert.equal(updates(), 2);
  await done(ctx);
});

// ------------------------------------------------------------ the resource ledger (K2-1-Q3, Q4)
test('K6-9 the ledger\'s totals are exact past the safe range, by source and by day, with what a day means', async () => {
  const ledger = [
    { day: day(0), source: 'production', resource: 'ore', amount: '9007199254740991', count: 3 },
    { day: day(1), source: 'production', resource: 'ore', amount: '2', count: 1 },
    { day: day(1), source: 'construction', resource: 'ore', amount: '-10', count: 1 },
    { day: day(1), source: 'material_drop', resource: 'material', amount: '4', count: 2 },
    { day: day(40), source: 'production', resource: 'food', amount: '99', count: 1 }, // outside the fortnight
  ];
  const ctx = await console_({ ledger });
  const { page, backend } = ctx;
  await economyTab(page);
  const rows = (label) => tableRows(page, label);
  const bySource = await rows('Kingdom resources by source');
  assert.deepEqual(bySource.find((r) => r[0] === 'Production'), ['Production', '9,007,199,254,740,993', '0', '0', '0'], 'exact: MAX_SAFE_INTEGER + 2');
  assert.deepEqual(bySource.find((r) => r[0] === 'Paid for construction'), ['Paid for construction', '−10', '0', '0', '0']);
  assert.deepEqual(bySource.find((r) => r[0] === 'Essence from monsters'), ['Essence from monsters', '0', '0', '0', '4']);
  const byDay = await rows('Kingdom resources by day');
  assert.deepEqual(byDay.map((r) => r[0]), [day(0), day(1)], 'the fortnight only, newest first');
  assert.deepEqual(byDay[1], [day(1), '−8', '0', '0', '4']);
  const t = await text(page);
  assert.match(t, /counted on the day it was settled and saved, not the days it built up over/);
  assert.match(t, /an entry can be missing, of either sign/);
  assert.doesNotMatch(t, /never overcount/i);
  assert.deepEqual(adminCalls(backend, 'resourceLedger').map((c) => c.args), [{ days: 14 }]);
  await done(ctx);
});

test('K6-10 a ledger answer in another form shows no totals; a failed read can be tried again', async () => {
  const ctx = await console_({ ledger: [{ day: day(0), source: 'production', resource: 'ore', amount: 9007199254740991, count: 1 }] });
  const { page, backend } = ctx;
  await economyTab(page);
  assert.match(await text(page), /couldn’t be read, so no totals are shown/);
  assert.equal(await tableRows(page, 'Kingdom resources by source'), null);
  backend.failNext('resourceLedger', 500, 'Server error.');
  await page.click('[data-a="kpLedger"]');
  await page.waitForFunction(() => /Server error\./.test(document.querySelector('#admin').textContent));
  backend.resourceLedger = [{ day: day(0), source: 'production', resource: 'ore', amount: '7', count: 1 }];
  await page.click('[data-a="kpLedger"]');
  await page.waitForFunction(() => [...document.querySelectorAll('caption')].some((c) => c.textContent === 'Kingdom resources by source'));
  await settle(page);
  assert.equal(adminCalls(backend, 'resourceLedger').length, 3, 'each read asked for once');
  await done(ctx);
});

// K2-ADM03: the same (day, source, resource) twice would be counted twice: the answer is refused whole.
// (A row outside the window can't come through the fake, which bounds it as the function does; the
// console's check of that is in tests/admin-kingdom-economy.test.mjs, and the function's in KE-26.)
test('K6-15 a ledger answer repeating a row shows no totals; the window is shown with both its days', async () => {
  const row = { day: day(0), source: 'production', resource: 'ore', amount: '7', count: 1 };
  const ctx = await console_({ ledger: [row, { ...row, amount: '5' }] });
  const { page, backend } = ctx;
  await economyTab(page);
  assert.match(await text(page), /couldn’t be read, so no totals are shown/);
  assert.equal(await tableRows(page, 'Kingdom resources by source'), null);
  backend.resourceLedger = [row];
  await page.click('[data-a="kpLedger"]');
  await page.waitForFunction(() => [...document.querySelectorAll('caption')].some((c) => c.textContent === 'Kingdom resources by source'));
  await settle(page);
  assert.match(await text(page), new RegExp(`The last 14 days, ${day(13)} to ${day(0)} \\(UTC days\\)`));
  assert.deepEqual(await tableRows(page, 'Kingdom resources by source'), [['Production', '7', '0', '0', '0']]);
  await done(ctx);
});

// ------------------------------------------------------------ layout and accessibility
test('K6-11 at 320 px and 1440 px: the records and the ledger fit, and axe finds nothing', async () => {
  for (const width of [320, 1440]) {
    const ledger = [{ day: day(0), source: 'production', resource: 'ore', amount: '9007199254740991', count: 3 }];
    const ctx = await console_({ width, height: 800, k: kingdom({ construction: farmUnderWay, rev: 4 }), ledger });
    const { page } = ctx;
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    assert.ok(await fits(), `${width}px: the player record fits`);
    await noAxe(page, `${width}px: the player record`);
    await showPlot(page, 9, 3);
    assert.ok(await fits(), `${width}px: the plot record fits`);
    await noAxe(page, `${width}px: the plot record`);
    await economyTab(page);
    assert.ok(await fits(), `${width}px: the ledger fits`);
    await noAxe(page, `${width}px: the Economy section`);
    await done(ctx);
  }
});
