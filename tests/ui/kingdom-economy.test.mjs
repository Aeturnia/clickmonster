// Kingdoms K-2, stage K2-2: what ships to the browser with the economy closed (#84;
// docs/kingdoms-k2-plan.md 2.8, 2.9, 3.1 Q7). MULT_KEYS gains `materials` in K2-2, and Netlify
// publishes it on merge while the deployed admin function (v9) doesn't know it. So, in this change:
//   - the players' banner leaves the material's multiplier out while the economy is closed;
//   - the console offers it only when the admin function reports the economy's capability, and with
//     v9 (or v8) it is shown disabled and never sent.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { setup, signIn, settle, FakeBackend, makeHero, axe, ADMIN_CHAT, ADMIN_REPORTS } from './harness.mjs';

let env;
before(async () => { env = await setup(); });
after(async () => { await env?.close(); });

async function done(ctx) {
  assert.deepEqual(ctx.page.nativeDialogs, [], 'no native confirm/prompt/alert');
  assert.deepEqual(ctx.backend.unexpected, [], 'no request may leave the fake backend');
  assert.deepEqual(ctx.page.errors, [], 'no page errors');
  await ctx.context.close();
}
const noAxe = async (page, label) => assert.deepEqual((await axe(page, { minImpact: 'minor' })).map((v) => `${v.id}:${v.impact}`), [], label);
const calls = (backend, action) => backend.calls.filter((c) => c.fn === 'admin' && c.action === action);
const inHours = (h) => new Date(Date.now() + h * 3600000 + 60000).toISOString();

// ------------------------------------------------------------------ the players' banner
test('K2-E1 the players\' banner leaves out the Kingdom material while the economy is closed', async () => {
  const worldEvents = [
    { id: 'ev-1', name: 'Harvest Moon', until: inHours(2), xp: 2, materials: 3 },
    { id: 'ev-2', name: 'Essence Week', until: inHours(26), materials: 5 }, // nothing else to show
  ];
  for (const [w, h, where] of [[1440, 900, '#summary'], [390, 844, '#main']]) {
    const backend = new FakeBackend({ hero: makeHero({ y: 4 }), worldEvents });
    const ctx = await env.page({ backend, viewport: { width: w, height: h }, mobile: w < 900 });
    await signIn(ctx.page, env.url, 'player');
    await ctx.page.waitForSelector('[data-a="move"]', { timeout: 15000 });
    await settle(ctx.page);
    await ctx.page.waitForFunction((sel) => /Harvest Moon/.test(document.querySelector(sel).textContent), where);
    const text = await ctx.page.evaluate((sel) => document.querySelector(sel).textContent.replace(/\s+/g, ' '), where);
    assert.match(text, /Harvest Moon: Experience x2\. 2h \d+m left\./, `${w}px: the event, with what it changes`);
    assert.doesNotMatch(text, /Kingdom materials|Essence/, `${w}px: no material multiplier, and no event with nothing else to show`);
    await done(ctx);
  }
});

// ------------------------------------------------------------------ the console's multipliers
async function console_({ adminKingdoms = 'closed', adminEconomy = null, who = 'admin' } = {}) {
  const backend = new FakeBackend({ hero: makeHero(), chat: structuredClone(ADMIN_CHAT), reports: ADMIN_REPORTS, adminKingdoms, adminEconomy });
  const ctx = await env.page({ backend, viewport: { width: 1440, height: 900 }, mobile: false });
  await signIn(ctx.page, env.url, who, '/admin.html');
  await ctx.page.waitForSelector('.a-nav', { timeout: 15000 });
  await ctx.page.waitForTimeout(300);
  await ctx.page.click('[data-a="tab"][data-v="world"]');
  await ctx.page.waitForSelector('#ev-title');
  return ctx;
}
async function sendBoth(page) {
  await page.fill('#ev-name', 'Harvest Festival');
  await page.fill('#m-xp', '2');
  await page.click('#event [type="submit"]');
  await page.waitForFunction(() => /Event started/.test(document.getElementById('toast').textContent));
  await page.fill('#b-gold', '1.5');
  await page.click('#base [type="submit"]');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('toast').textContent));
  await settle(page);
}
const field = (page, id) => page.evaluate((i) => {
  const el = document.getElementById(i);
  return el && { disabled: el.disabled, hint: document.getElementById(`${i}-hint`)?.textContent || null, label: document.querySelector(`label[for="${i}"]`)?.textContent };
}, id);

test('K2-E2 with admin v9 or v8 (no economy capability) the material\'s multiplier is disabled and never sent', async () => {
  for (const shape of ['closed', 'v8']) {
    const ctx = await console_({ adminKingdoms: shape });
    const { page, backend } = ctx;
    for (const id of ['m-materials', 'b-materials']) {
      assert.deepEqual(await field(page, id), { disabled: true, hint: 'The server doesn’t support this yet, so it isn’t sent.', label: 'Kingdom materials' }, `${shape}: ${id}`);
    }
    assert.equal(await field(page, 'm-xp').then((f) => f.disabled), false, 'the others are as before');
    await sendBoth(page);
    const ev = calls(backend, 'startEvent');
    const base = calls(backend, 'setBase');
    assert.equal(ev.length, 1);
    assert.equal(base.length, 1);
    assert.deepEqual(ev[0].args.mults, { xp: 2 }, `${shape}: the event's body has no materials key`);
    // The base form is filled with the current settings, so it sends each multiplier it shows.
    assert.deepEqual(base[0].args.base, { xp: 1, gold: 1.5, drop: 1, elite: 1, mastery: 1 }, `${shape}: the base settings' body has no materials key`);
    if (shape === 'closed') await noAxe(page, 'the world settings with the disabled field');
    await done(ctx);
  }
});

test('K2-E3 with the economy capability, closed: editable, with its notice, and sent', async () => {
  const ctx = await console_({ adminEconomy: 'closed' });
  const { page, backend } = ctx;
  assert.deepEqual(await field(page, 'm-materials'), { disabled: false, hint: 'It has no effect until the Kingdom economy opens.', label: 'Kingdom materials' });
  await page.fill('#m-materials', '3');
  await page.fill('#b-materials', '2');
  await sendBoth(page);
  assert.deepEqual(calls(backend, 'startEvent')[0].args.mults, { xp: 2, materials: 3 });
  assert.deepEqual(calls(backend, 'setBase')[0].args.base, { xp: 1, gold: 1.5, drop: 1, elite: 1, mastery: 1, materials: 2 });
  await noAxe(page, 'the world settings with the dormant notice');
  await done(ctx);
});

test('K2-E4 with the economy open: editable, with no notice', async () => {
  const ctx = await console_({ adminKingdoms: 'open', adminEconomy: 'open' });
  const { page, backend } = ctx;
  assert.deepEqual(await field(page, 'b-materials'), { disabled: false, hint: null, label: 'Kingdom materials' });
  await page.fill('#b-materials', '4');
  await page.click('#base [type="submit"]');
  await page.waitForFunction(() => /Saved/.test(document.getElementById('toast').textContent));
  assert.equal(calls(backend, 'setBase')[0].args.base.materials, 4);
  // Out of range, as for any multiplier: refused in the form, and nothing sent.
  await page.fill('#b-materials', '11');
  await page.click('#base [type="submit"]');
  await page.waitForSelector('#b-materials-err');
  assert.equal(calls(backend, 'setBase').length, 1);
  await done(ctx);
});

test('K2-E5 a moderator\'s read-only line lists the material only when the server knows it', async () => {
  for (const [adminEconomy, shown] of [[null, false], ['closed', true]]) {
    const ctx = await console_({ adminEconomy, who: 'mod' });
    const text = await ctx.page.evaluate(() => [...document.querySelectorAll('.box')].find((b) => /Base settings/.test(b.textContent)).textContent);
    assert.match(text, /Experience x1/);
    assert.equal(/Kingdom materials/.test(text), shown, `capability ${adminEconomy}: ${text}`);
    await done(ctx);
  }
});
