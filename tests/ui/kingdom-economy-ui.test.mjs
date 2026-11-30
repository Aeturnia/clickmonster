// Kingdoms K-2, stage K2-3: the player's interface to the Kingdom economy (#84;
// docs/kingdoms-k2-plan.md 2.7, 2.9; the report, section 3). Kingdoms and their economy are opened in
// the browser (kingdomsOn(), economyOn()) and in the fake backend (new FakeBackend({ kingdoms, economy:
// true })), which runs the real engine on the economy's test values.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, signIn, settle, FakeBackend, makeHero, axe, kingdomsOn, economyOn, ACCOUNTS } from './harness.mjs';
import { KINGDOM_ZONE_ID } from '../../public/js/data/kingdoms.js';
import { TEST_ECONOMY } from '../../public/js/data/kingdom-economy.js';

let env;
before(async () => { env = await setup(); });
after(async () => { await env?.close(); });

const GATE = { zone: KINGDOM_ZONE_ID, x: 1, y: 1 };
const PLOT = { x: 3, y: 4 };
const COST = TEST_ECONOMY.BUILD_COST;
const ID = '11111111-2222-4333-8444-555555555555';

// A hero at the gate holding plot (3, 4), with the given economic state (settled a moment ago).
function economy({ stock = {}, levels = {}, construction = null, rev = 0 } = {}) {
  const now = Date.now();
  return {
    plot: { ...PLOT }, claimedAt: 1,
    stock: { ore: 0, food: 0, wood: 0, material: 0, ...stock },
    levels: { mine: 0, farm: 0, woodcutter: 0, storehouse: 0, ...levels },
    rem: { ore: 0, food: 0, wood: 0 },
    clock: now - 1000, construction: typeof construction === 'function' ? construction(now - 1000) : construction, rev,
  };
}
async function game({ kingdom = economy(), hero = {}, open = true, econ = true, skewMs = 0, viewport, mobile = true } = {}) {
  const h = makeHero({ ...GATE, gold: 1000, ...hero });
  if (kingdom) h.kingdom = kingdom;
  const plots = kingdom ? [{ ...PLOT, status: 'claimed', character_id: 'char-player' }] : [];
  const backend = new FakeBackend({ hero: h, kingdoms: open ? { plots } : null, economy: econ });
  const ctx = await env.page({ backend, viewport, mobile });
  // The device's wall clock, off by skewMs from the start, and changeable later through window.__skew.
  await ctx.page.addInitScript((off) => { const real = Date.now.bind(Date); window.__skew = off; Date.now = () => real() + window.__skew; }, skewMs);
  if (open) await kingdomsOn(ctx.page);
  if (open && econ) await economyOn(ctx.page);
  await signIn(ctx.page, env.url);
  await ctx.page.waitForSelector('#main .place, #main .pad, #dock .pad, #log', { timeout: 15000 });
  await settle(ctx.page);
  return ctx;
}
async function openSheet(page) {
  await page.click('[data-a="kmanage"]');
  await page.waitForSelector('#sheet-title');
  await page.waitForFunction(() => !document.querySelector('#sheet [aria-busy="true"], dialog [aria-busy="true"]'));
  await settle(page);
}
const sheetText = (page) => page.evaluate(() => (document.querySelector('dialog[open]') || document.body).textContent.replace(/\s+/g, ' '));
const gameCalls = (backend, action) => backend.calls.filter((c) => c.fn === 'game' && (!action || c.action === action));
function clean(ctx) {
  assert.deepEqual(ctx.backend.unexpected, [], 'no request may leave the fake backend');
  assert.deepEqual(ctx.page.errors, [], 'no page errors');
  assert.deepEqual(ctx.page.nativeDialogs, [], 'no native dialogs');
}
const noAxe = async (page, label) => assert.deepEqual((await axe(page, { minImpact: 'minor' })).map((v) => `${v.id}:${v.impact}`), [], label);

test('K5-1 the management view: the stock with its caps, the four buildings, and the price on each button', async () => {
  const ctx = await game({ kingdom: economy({ stock: { ore: 12, material: 3 }, levels: { mine: 1 } }) });
  const { page } = ctx;
  await openSheet(page);
  const text = await sheetText(page);
  assert.match(text, /Ore\s*1[2-9] of 100/, 'the stock, with its cap (the mine has made a little since)');
  assert.match(text, /Essence\s*3 of 50/);
  assert.match(text, /Mine level 1\s*Makes 3,600 Ore an hour\./);
  assert.match(text, /Storehouse level 0\s*Holds up to 100 Ore, 100 Food, 100 Wood\./);
  const buttons = await page.evaluate(() => [...document.querySelectorAll('[data-a="kbuild"]')].map((b) => ({ v: b.dataset.v, label: b.textContent, disabled: b.disabled })));
  assert.deepEqual(buttons.map((b) => b.v), ['mine', 'farm', 'woodcutter', 'storehouse']);
  assert.deepEqual(buttons[1], { v: 'farm', label: 'Build for 60 gold, 10 Ore', disabled: false });
  assert.equal(buttons[0].label, 'Upgrade to level 2 for 100 gold, 20 Ore, 10 Wood, 4 Essence');
  assert.equal(buttons[0].disabled, true, 'not enough to upgrade the mine');
  assert.match(text, /Takes 2m\. You need \d+ more Ore\./);
  assert.ok(await page.$('[data-a="krelease"]'), 'Release is offered: nothing is under way');
  assert.match(text, /Releasing gives up your plot, its buildings and its stock/);
  await noAxe(page, 'the management view');
  clean(ctx);
  await ctx.context.close();
});

test('K5-2 Build sends one request, with no dialog, naming what was on screen; then the construction shows, and Release is withheld', async () => {
  const ctx = await game({ kingdom: economy({ stock: { ore: 20 }, rev: 4 }) });
  const { page, backend } = ctx;
  await openSheet(page);
  const plotId = backend.plots.find((p) => p.x === PLOT.x && p.y === PLOT.y).id;
  await page.click('[data-a="kbuild"][data-v="farm"]');
  await page.waitForFunction(() => /Under construction/.test(document.body.textContent));
  await settle(page);
  const sent = gameCalls(backend, 'kingdomStart');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].args, { plotId, building: 'farm', fromLevel: 0, rev: 4 }, 'the ownership instance, the level and the revision shown');
  assert.equal(await page.$('dialog.confirm[open], [role="alertdialog"]'), null, 'no question: the price was on the button (tier 4)');
  const text = await sheetText(page);
  assert.match(text, /Farm, to level 1\. Finishes in (1m|5\ds)\./);
  assert.ok(await page.$('[data-a="kcancel"][data-v="farm"]'));
  assert.equal(await page.$('[data-a="krelease"]'), null, 'Release is withheld during a construction');
  assert.match(text, /Cancel the construction first/);
  assert.ok((await page.$$eval('[data-a="kbuild"]', (bs) => bs.every((b) => b.disabled))), 'every other start is unavailable: one at a time');
  assert.match(text, /A construction is under way\. One at a time\./);
  clean(ctx);
  await ctx.context.close();
});

test('K5-3 Cancel asks first (tier 3); keeping it sends nothing; cancelling refunds and names the construction shown', async () => {
  const c = (t) => ({ id: ID, building: 'mine', toLevel: 1, startedAt: t, finishAt: t + 60_000, paid: COST.mine[1] });
  const ctx = await game({ kingdom: economy({ construction: c, rev: 1 }), hero: { gold: 500 } });
  const { page, backend } = ctx;
  await openSheet(page);
  const plotId = backend.plots[0].id;
  await page.click('[data-a="kcancel"]');
  // The question opens over the management sheet: the topmost open dialog.
  await page.waitForFunction(() => document.querySelectorAll('dialog[open]').length >= 2);
  assert.match(await page.evaluate(() => [...document.querySelectorAll('dialog[open]')].pop().textContent), /Cancel the Mine’s construction\?.*Everything it cost is refunded: 50 gold, 2 Essence/s);
  assert.equal(await page.getAttribute('#confirm', 'data-tone'), 'normal', 'tier 3: a normal question, focus on its confirm button');
  await page.click('#confirm button:has-text("Keep building")');
  await settle(page);
  assert.equal(gameCalls(backend, 'kingdomCancel').length, 0, 'kept: nothing sent');
  await page.click('[data-a="kcancel"]');
  await page.click('#confirm button:has-text("Cancel and refund")');
  await page.waitForFunction(() => !/Under construction/.test(document.body.textContent));
  await settle(page);
  const sent = gameCalls(backend, 'kingdomCancel');
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].args, { plotId, constructionId: ID });
  assert.equal(backend.heroes[ACCOUNTS.player.id].gold, 550, 'refunded');
  assert.ok(await page.$('[data-a="krelease"]'), 'Release is offered again');
  clean(ctx);
  await ctx.context.close();
});

test('K5-4 a refusal as kingdom_changed or plot_changed reloads the view and sends nothing again', async () => {
  for (const reason of ['kingdom_changed', 'plot_changed']) {
    const ctx = await game({ kingdom: economy({ stock: { ore: 20 } }) });
    const { page, backend } = ctx;
    await openSheet(page);
    const states = gameCalls(backend, 'state').length;
    backend.failNext('kingdomStart', 409, 'Your Kingdom has changed since you looked. Check it and try again.', reason);
    await page.click('[data-a="kbuild"][data-v="farm"]');
    await page.waitForFunction(() => /changed since you looked/.test(document.body.textContent));
    await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
    await settle(page);
    await page.waitForTimeout(500);
    assert.equal(gameCalls(backend, 'kingdomStart').length, 1, `${reason}: sent once, never again`);
    assert.equal(gameCalls(backend, 'state').length, states + 1, `${reason}: the hero read again`);
    assert.equal(await page.$eval('[data-a="kbuild"][data-v="farm"]', (b) => b.disabled), false, `${reason}: the player can look and press again`);
    clean(ctx);
    await ctx.context.close();
  }
});

test('K5-5 a doubled press sends one start', async () => {
  const ctx = await game({ kingdom: economy({ stock: { ore: 20 } }) });
  const { page, backend } = ctx;
  await openSheet(page);
  const release = backend.holdOnce('kingdomStart');
  await page.click('[data-a="kbuild"][data-v="farm"]');
  await page.waitForTimeout(100);
  await page.click('[data-a="kbuild"][data-v="farm"]', { force: true }).catch(() => {});
  release();
  await page.waitForFunction(() => /Under construction/.test(document.body.textContent));
  await settle(page);
  assert.equal(gameCalls(backend, 'kingdomStart').length, 1);
  clean(ctx);
  await ctx.context.close();
});

test('K5-6 a start still on its way when the account changes shows nothing for the next account', async () => {
  const ctx = await game({ kingdom: economy({ stock: { ore: 20 } }) });
  const { page, backend } = ctx;
  backend.heroes[ACCOUNTS.fresh.id] = makeHero({ ...GATE, name: 'Mira Vale' });
  backend.charIds[ACCOUNTS.fresh.id] = 'char-fresh';
  await openSheet(page);
  const release = backend.holdOnce('kingdomStart');
  await page.click('[data-a="kbuild"][data-v="farm"]');
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await settle(page).catch(() => {});
  await page.click('[data-a="tab"][data-v="hero"]');
  await page.click('[data-a="signout"]');
  await page.waitForSelector('#authform');
  await page.fill('#email', ACCOUNTS.fresh.email);
  await page.fill('#password', ACCOUNTS.fresh.password);
  await page.click('#authform button[type=submit]');
  await page.waitForSelector('#main .place', { timeout: 15000 });
  await settle(page);
  release();
  await page.waitForTimeout(600);
  assert.match(await page.textContent('#top'), /Mira Vale/);
  assert.doesNotMatch(await page.textContent('body'), /construction started|Under construction/, 'the old answer is dropped');
  assert.equal(gameCalls(backend).filter((c) => c.action === 'kingdomStart').length, 1);
  clean(ctx);
  await ctx.context.close();
});

test('K5-7 construction times follow the server\'s clock, whatever the device\'s says', async () => {
  for (const skew of [3 * 3600_000, -3 * 3600_000]) {
    const c = (t) => ({ id: ID, building: 'farm', toLevel: 1, startedAt: t, finishAt: t + 120_000, paid: COST.farm[1] });
    const ctx = await game({ kingdom: economy({ construction: c, rev: 1 }), skewMs: skew });
    const { page } = ctx;
    await openSheet(page);
    assert.match(await sheetText(page), /Farm, to level 1\. Finishes in (2m|1m 5\ds)\./, `device clock ${skew > 0 ? 'ahead' : 'behind'} by 3 hours`);
    clean(ctx);
    await ctx.context.close();
  }
});

test('K5-8 when a construction\'s finish comes, the hero is read once, quietly, and the new level shows', async () => {
  const c = (t) => ({ id: ID, building: 'farm', toLevel: 1, startedAt: t - 60_000, finishAt: t + 2500, paid: COST.farm[1] });
  const ctx = await game({ kingdom: economy({ construction: c, rev: 1 }) });
  const { page, backend } = ctx;
  await openSheet(page);
  const states = gameCalls(backend, 'state').length;
  await page.waitForFunction(() => /Farm level 1\s*Makes/.test(document.body.textContent.replace(/\s+/g, ' ')), null, { timeout: 15000 });
  await page.waitForTimeout(2500);
  assert.equal(gameCalls(backend, 'state').length, states + 1, 'one read, not a loop');
  assert.equal(await page.$('[aria-busy="true"]'), null, 'nothing held while it read');
  assert.ok(await page.$('[data-a="krelease"]'), 'Release offered again');
  clean(ctx);
  await ctx.context.close();
});

test('K5-9 the Hero tab\'s summary: the stock, the levels and the construction, with no Cancel; elsewhere too', async () => {
  const c = (t) => ({ id: ID, building: 'mine', toLevel: 2, startedAt: t, finishAt: t + 600_000, paid: COST.mine[2] });
  for (const where of [GATE, { zone: 'overworld', x: 4, y: 4 }]) {
    const ctx = await game({ kingdom: economy({ stock: { ore: 5, material: 1 }, levels: { mine: 1 }, construction: c, rev: 3 }), hero: where });
    const { page } = ctx;
    await page.click('[data-a="tab"][data-v="hero"]');
    await settle(page);
    const text = (await page.textContent('#main')).replace(/\s+/g, ' ');
    assert.match(text, /Stock: \d+ Ore, 0 Food, 0 Wood, 1 Essence\./);
    assert.match(text, /Buildings: Mine 1, Farm 0, Woodcutter 0, Storehouse 0\./);
    assert.match(text, /Mine, to level 2\. Finishes in (10m|9m \d+s)\./);
    assert.equal(await page.$('#main [data-a="kcancel"]'), null, 'no Cancel outside the management view (question 5)');
    clean(ctx);
    await ctx.context.close();
  }
});

test('K5-10 a kill by the owner: the outcome card lists the material, and the round doesn\'t repeat it', async () => {
  const ctx = await game({ kingdom: economy(), hero: { zone: 'bramblebrook', x: 5, y: 4 } });
  const { page } = ctx;
  // Everything said to screen readers during the fight.
  await page.evaluate(() => {
    window.__said = [];
    const sr = document.getElementById('sr-status');
    new MutationObserver(() => { if (sr.textContent) window.__said.push(sr.textContent); }).observe(sr, { childList: true, characterData: true, subtree: true });
  });
  for (let i = 0; i < 6 && !(await page.$('.outcome.win')); i++) {
    if (!(await page.$('[data-a="melee"]'))) { await page.click('[data-a="fight"]'); await settle(page); }
    for (let j = 0; j < 30 && !(await page.$('.outcome')); j++) { await page.click('[data-a="melee"]'); await page.waitForTimeout(280); }
    if (await page.$('.outcome:not(.win)')) { await page.click('[data-a="done"]').catch(() => {}); await settle(page); }
  }
  await settle(page);
  assert.match(await page.textContent('.outcome.win'), /Gathered 2 Essence/);
  const lastRound = await page.evaluate(() => [...document.querySelectorAll('#log .round:last-of-type li, #log li')].map((l) => l.textContent).join(' | '));
  assert.doesNotMatch(lastRound, /You gathered 2 Essence\./, 'the card lists it: the round doesn\'t repeat it');
  const said = (await page.evaluate(() => window.__said)).join(' | ');
  assert.equal((said.match(/You gathered 2 Essence\./g) || []).length, 1, `announced once to screen readers: ${said.slice(-300)}`);
  clean(ctx);
  await ctx.context.close();
});

test('K5-11 the economy closed: the view says so, nothing economic is sent, and the Hero tab has no summary', async () => {
  const ctx = await game({ kingdom: { plot: { ...PLOT }, claimedAt: 1 }, econ: false });
  const { page, backend } = ctx;
  await openSheet(page);
  const text = await sheetText(page);
  assert.match(text, /The Kingdom’s economy isn’t open yet\./);
  assert.equal(await page.$('[data-a="kbuild"], [data-a="kcancel"]'), null);
  assert.ok(await page.$('[data-a="krelease"]'), 'Release as in K-1');
  await page.keyboard.press('Escape');
  await page.click('[data-a="tab"][data-v="hero"]'); await settle(page);
  assert.doesNotMatch(await page.textContent('#main'), /Stock:/);
  assert.equal(gameCalls(backend).filter((c) => /^kingdom(Start|Cancel)$/.test(c.action)).length, 0);
  clean(ctx);
  await ctx.context.close();
});

test('K5-12 a malformed Kingdom: the view says so, offers no building, cancelling or releasing', async () => {
  const k = economy({ stock: { ore: 3 } });
  k.stock.ore = -1;
  const ctx = await game({ kingdom: k });
  const { page } = ctx;
  await openSheet(page);
  const text = await sheetText(page);
  assert.match(text, /records need a staff member’s attention/);
  assert.equal(await page.$('[data-a="kbuild"], [data-a="kcancel"], [data-a="krelease"]'), null);
  await noAxe(page, 'the malformed notice');
  clean(ctx);
  await ctx.context.close();
});

test('K5-13 the management view at a desktop width, and with a construction: axe', async () => {
  const c = (t) => ({ id: ID, building: 'storehouse', toLevel: 1, startedAt: t, finishAt: t + 90_000, paid: COST.storehouse[1] });
  const ctx = await game({ kingdom: economy({ stock: { ore: 40, food: 30, wood: 20, material: 9 }, levels: { mine: 2, farm: 1 }, construction: c, rev: 5 }), viewport: { width: 1440, height: 900 }, mobile: false });
  await openSheet(ctx.page);
  await noAxe(ctx.page, 'the management view with a construction, desktop');
  clean(ctx);
  await ctx.context.close();
});

test('K5-14 Cancel names the construction shown when it was pressed, even if it finishes while the question is open', async () => {
  const c = (t) => ({ id: ID, building: 'farm', toLevel: 1, startedAt: t - 60_000, finishAt: t + 3000, paid: COST.farm[1] });
  const ctx = await game({ kingdom: economy({ construction: c, rev: 1 }) });
  const { page, backend } = ctx;
  await openSheet(page);
  await page.click('[data-a="kcancel"]');
  await page.waitForFunction(() => document.querySelectorAll('dialog[open]').length >= 2);
  // The finish comes while the question is open: the quiet read replaces the hero.
  await page.waitForFunction(() => /Farm level 1\s*Makes/.test(document.body.textContent.replace(/\s+/g, ' ')), null, { timeout: 15000 });
  await page.click('#confirm button:has-text("Cancel and refund")');
  // Refused as kingdom_changed: the construction it names is no longer under way.
  await page.waitForFunction(() => /no construction under way|changed since you looked/.test(document.body.textContent));
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  await settle(page);
  const sent = gameCalls(backend, 'kingdomCancel');
  assert.equal(sent.length, 1, 'one request');
  assert.equal(sent[0].args.constructionId, ID, 'naming the construction that was on screen');
  assert.equal(backend.heroes[ACCOUNTS.player.id].kingdom.levels.farm, 1, 'nothing undone: it had finished');
  clean(ctx);
  await ctx.context.close();
});

test('K5-15 the finish read is made once for a construction: if it fails, it isn\'t retried on every redraw', async () => {
  const c = (t) => ({ id: ID, building: 'farm', toLevel: 1, startedAt: t - 60_000, finishAt: t + 2000, paid: COST.farm[1] });
  const ctx = await game({ kingdom: economy({ construction: c, rev: 1 }) });
  const { page, backend } = ctx;
  await openSheet(page);
  const states = gameCalls(backend, 'state').length;
  backend.failNext('state', 503, 'Unavailable.');
  await page.waitForFunction(() => /Finishing…/.test(document.body.textContent), null, { timeout: 15000 });
  await page.waitForTimeout(4500); // four or five redraws, one a second
  assert.equal(gameCalls(backend, 'state').length, states + 1, 'one read, and no retry loop');
  assert.match(await sheetText(page), /Finishing…/, 'it says so until the next answer');
  clean(ctx);
  await ctx.context.close();
});

test('K5-16 while a construction is under way, the sheet isn\'t rebuilt each second: its nodes, focus and scroll stay, and nothing more is read', async () => {
  const c = (t) => ({ id: ID, building: 'storehouse', toLevel: 1, startedAt: t, finishAt: t + 600_000, paid: COST.storehouse[1] });
  const ctx = await game({ kingdom: economy({ stock: { ore: 40 }, levels: { mine: 1 }, construction: c, rev: 2 }), viewport: { width: 390, height: 500 } });
  const { page, backend } = ctx;
  await openSheet(page);
  await page.focus('[data-a="kcancel"]');
  const before = await page.evaluate(() => {
    const b = document.querySelector('[data-a="kcancel"]');
    b.__probe = 1;
    const box = document.querySelector('dialog[open]');
    box.scrollTop = 120;
    return { scroll: box.scrollTop, countdown: document.body.textContent.match(/Finishes in [^.]+/)?.[0] };
  });
  const calls = backend.kingdomCalls.length;
  await page.waitForTimeout(2500);
  const after = await page.evaluate(() => {
    const b = document.querySelector('[data-a="kcancel"]');
    return {
      same: b?.__probe === 1, focused: document.activeElement === b, scroll: document.querySelector('dialog[open]').scrollTop,
      countdown: document.body.textContent.match(/Finishes in [^.]+/)?.[0],
    };
  });
  assert.notEqual(after.countdown, before.countdown, 'the countdown moved on');
  assert.equal(after.same, true, 'the same button node, not a rebuilt one');
  assert.equal(after.focused, true, 'focus stayed on it');
  assert.equal(after.scroll, before.scroll, 'the scroll position stayed');
  assert.equal(backend.kingdomCalls.length, calls, 'no Kingdom read was sent by the ticks');
  clean(ctx);
  await ctx.context.close();
});

test('K5-17 the plot changes hands behind the view (the plot check of the fake backend itself): the start is plot_changed, read again, never resent', async () => {
  const ctx = await game({ kingdom: economy({ stock: { ore: 20 } }) });
  const { page, backend } = ctx;
  await openSheet(page);
  const shown = backend.plots[0].id;
  backend.plots[0].id = shown + 1000; // released and claimed again elsewhere: a new ownership instance
  const states = gameCalls(backend, 'state').length;
  await page.click('[data-a="kbuild"][data-v="farm"]');
  await page.waitForFunction(() => /changed since you looked/.test(document.body.textContent));
  await page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  await settle(page);
  const sent = gameCalls(backend, 'kingdomStart');
  assert.equal(sent.length, 1, 'sent once');
  assert.equal(sent[0].args.plotId, shown, 'naming the instance that was on screen');
  assert.equal(gameCalls(backend, 'state').length, states + 1, 'the hero read again');
  assert.equal(backend.heroes[ACCOUNTS.player.id].kingdom.construction, null, 'nothing started');
  clean(ctx);
  await ctx.context.close();
});

// ------------------------------------------------------------ the review corrections (report 3.6)
test('K5-18 K2-UI01: the device’s clock changed after sign-in, either way, changes neither the countdown nor when the finish is read', async () => {
  const c = (t) => ({ id: ID, building: 'farm', toLevel: 1, startedAt: t, finishAt: t + 120_000, paid: COST.farm[1] });
  const ctx = await game({ kingdom: economy({ construction: c, rev: 1 }) });
  const { page, backend } = ctx;
  await openSheet(page);
  const states = gameCalls(backend, 'state').length;
  for (const skew of [3600_000, -3600_000]) {
    await page.evaluate((v) => { window.__skew = v; }, skew);
    await page.waitForTimeout(1500);
    assert.match(await sheetText(page), /Farm, to level 1\. Finishes in (2m|1m 5\ds)\./, `device clock moved ${skew > 0 ? 'ahead' : 'back'} an hour`);
  }
  assert.equal(gameCalls(backend, 'state').length, states, 'no early finish read');
  clean(ctx);
  await ctx.context.close();
  // A finish 3 seconds away, with the device's clock moved back an hour: it is still read on time.
  const soon = (t) => ({ id: ID, building: 'farm', toLevel: 1, startedAt: t - 60_000, finishAt: t + 3000, paid: COST.farm[1] });
  const ctx2 = await game({ kingdom: economy({ construction: soon, rev: 1 }) });
  await openSheet(ctx2.page);
  await ctx2.page.evaluate(() => { window.__skew = -3600_000; });
  await ctx2.page.waitForFunction(() => /Farm level 1\s*Makes/.test(document.body.textContent.replace(/\s+/g, ' ')), null, { timeout: 10_000 });
  clean(ctx2);
  await ctx2.context.close();
});

test('K5-19 K2-UI02: a finish read that finds the construction still pending allows a later check, which finishes it', async () => {
  const c = (t) => ({ id: ID, building: 'farm', toLevel: 1, startedAt: t - 60_000, finishAt: t + 2500, paid: COST.farm[1] });
  const ctx = await game({ kingdom: economy({ construction: c, rev: 1 }) });
  const { page, backend } = ctx;
  await openSheet(page);
  const states = gameCalls(backend, 'state').length;
  // The server's finish is later than the client expects (as when its clock is behind): the first
  // read finds the construction still under way.
  backend.heroes[ACCOUNTS.player.id].kingdom.construction.finishAt += 4000;
  await page.waitForFunction(() => /Farm level 1\s*Makes/.test(document.body.textContent.replace(/\s+/g, ' ')), null, { timeout: 15_000 });
  await page.waitForTimeout(1500);
  assert.equal(gameCalls(backend, 'state').length, states + 2, 'two reads: the early one, and the one at the real finish');
  clean(ctx);
  await ctx.context.close();
});

test('K5-20 K2-UI03: a Kingdom whose plot is missing or invalid: ordinary play and navigation work, the notice shows, nothing is read by its plot', async () => {
  for (const [name, kingdom] of [['no plot', { claimedAt: 1 }], ['a plot off the map', { plot: { x: 0, y: 500 }, claimedAt: 1 }]]) {
    for (const where of [GATE, { zone: 'overworld', x: 4, y: 4 }]) {
      const ctx = await game({ kingdom, hero: where });
      const { page, backend } = ctx;
      await page.click('[data-a="tab"][data-v="hero"]');
      await settle(page);
      assert.match(await page.textContent('#main'), /records need a staff member’s attention/, `${name}: the Hero tab says so`);
      assert.equal(await page.$('[data-a="kmanage"]'), null, `${name}: nothing to manage`);
      await page.click('[data-a="tab"][data-v="map"]');
      await settle(page);
      await page.click('[data-a="tab"][data-v="explore"]');
      await settle(page);
      // The hero's own plot is read as a window of one plot (kingdomPlots(x, y, 1)): never sent here.
      const ownReads = backend.kingdomCalls.filter((c) => c.kind === 'read' && OWN_PLOT_READ.test(c.query));
      assert.deepEqual(ownReads, [], `${name}: no read by its plot`);
      clean(ctx);
      await ctx.context.close();
    }
  }
});

// The hero's own plot is read as a window of one plot (kingdomPlots(x, y, 1)): its x bounds are equal.
const OWN_PLOT_READ = /(?:^|&)x=gte\.(\d+)&x=lte\.\1(?:&|$)/;
test('K5-20b the control for K5-20: with a valid plot, the own-plot read is sent and recognised', async () => {
  const ctx = await game({ kingdom: economy() });
  const { page, backend } = ctx;
  await page.click('[data-a="tab"][data-v="hero"]');
  await settle(page);
  const ownReads = backend.kingdomCalls.filter((c) => c.kind === 'read' && OWN_PLOT_READ.test(c.query));
  assert.ok(ownReads.length >= 1, `the own-plot read was recognised: ${JSON.stringify(backend.kingdomCalls.map((c) => c.query)).slice(0, 300)}`);
  clean(ctx);
  await ctx.context.close();
});
