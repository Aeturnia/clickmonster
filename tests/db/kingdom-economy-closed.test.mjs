// Kingdoms K-2, stage K2-2: Kingdoms open with the economy closed, through the REAL functions (plan
// 3.1, the switches row: K-1 may be activated without K-2). OPT-IN: it runs only with
// KINGDOM_ECONOMY_EXPECT_CLOSED=1, against a local stack started with supabase/functions/.env holding
// KINGDOMS_TEST=1 but NOT KINGDOM_ECONOMY_TEST=1. It is skipped otherwise, including in CI, whose
// functions run with both open. The report records each run.
//
// With the economy closed, a claimed Kingdom stays exactly K-1's: nothing settles it, nothing is
// produced, no material drops, construction and corrections are refused, and the console's capability
// says closed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { KINGDOM_ZONE_ID, KINGDOM_GATE } from '../../public/js/data/kingdoms.js';

const SKIP = process.env.KINGDOM_ECONOMY_EXPECT_CLOSED === '1' ? false
  : 'opt-in: set KINGDOM_ECONOMY_EXPECT_CLOSED=1, with the stack started with KINGDOMS_TEST=1 only';
let API, ANON, SERVICE;
const RUN = `t${Date.now()}`;
const letters = (s) => String(s).replace(/\d/g, (d) => 'abcdefghij'[d]);
const users = {};
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const headers = (token, key = ANON) => ({ apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
const service = (p, opts = {}) => fetch(`${API}${p}`, { ...opts, headers: { ...headers(SERVICE, SERVICE), ...(opts.headers || {}) } });
async function call(fn, who, action, args = {}) {
  await pause(200);
  const res = await fetch(`${API}/functions/v1/${fn}`, { method: 'POST', headers: headers(users[who].token), body: JSON.stringify({ action, args }) });
  return { status: res.status, body: await res.json() };
}
async function heroRow(who) {
  return (await (await service(`/rest/v1/characters?id=eq.${users[who].charId}&select=id,version,data`)).json())[0];
}
async function setHero(who, mutate) {
  const row = await heroRow(who);
  mutate(row.data);
  const res = await service(`/rest/v1/characters?id=eq.${row.id}&version=eq.${row.version}`, {
    method: 'PATCH', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ data: row.data, version: row.version + 1, zone: row.data.loc.zone, x: row.data.loc.x, y: row.data.loc.y, level: row.data.level }),
  });
  assert.equal((await res.json()).length, 1);
}
const resourceRows = async () => (await (await service('/rest/v1/resource_ledger?select=source,resource,amount,count')).json());
const [PX, PY] = [55, 57];

before(async () => {
  if (SKIP) return;
  const out = execFileSync(npx, ['--no-install', 'supabase', 'status', '-o', 'json'], { encoding: 'utf8', shell: process.platform === 'win32' });
  const s = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
  assert.match(s.API_URL, /^http:\/\/127\.0\.0\.1:\d+$/, 'local stack only');
  API = s.API_URL; ANON = s.ANON_KEY; SERVICE = s.SERVICE_ROLE_KEY;
  for (const who of ['p', 'admin']) {
    const email = `${RUN}-econclosed-${who}@example.test`;
    const password = 'local-econclosed-password-1';
    const made = await (await service('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) })).json();
    const tok = await (await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: headers(ANON), body: JSON.stringify({ email, password }) })).json();
    users[who] = { id: made.id, token: tok.access_token };
  }
  assert.equal((await service('/rest/v1/staff', { method: 'POST', body: JSON.stringify({ user_id: users.admin.id, role: 'admin' }), headers: { Prefer: 'return=minimal' } })).status, 201);
  const created = await call('game', 'p', 'create', { name: `Econclosed ${letters(String(Date.now()).slice(-6))}`, race: 'human' });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  users.p.charId = (await (await service(`/rest/v1/characters?user_id=eq.${users.p.id}&select=id`)).json())[0].id;
});

after(async () => {
  if (SKIP || !SERVICE) return;
  if (users.p?.charId) await service(`/rest/v1/characters?id=eq.${users.p.charId}`, { method: 'DELETE' });
  for (const u of Object.values(users)) await service(`/auth/v1/admin/users/${u.id}`, { method: 'DELETE' });
  await service(`/rest/v1/kingdom_plots?x=eq.${PX}&y=eq.${PY}`, { method: 'DELETE' });
});

test('switches apart: Kingdoms open, the economy closed — the capability says so', { skip: SKIP }, async () => {
  const meta = await call('admin', 'admin', 'meta');
  assert.deepEqual(meta.body.kingdoms, { version: 1, open: true, economy: { version: 1, open: false } });
});

test('switches apart: a claimed Kingdom stays K-1\'s; nothing settles, produces or drops; construction and corrections are refused', { skip: SKIP }, async () => {
  await setHero('p', (c) => { c.loc = { zone: KINGDOM_ZONE_ID, x: KINGDOM_GATE.x, y: KINGDOM_GATE.y }; c.gold = 1000; c.battle = null; c.lastActionAt = 0; });
  const ledger = await resourceRows();
  const claim = await call('game', 'p', 'kingdomClaim', { x: PX, y: PY });
  assert.equal(claim.status, 200, JSON.stringify(claim.body));
  const plotId = (await (await service(`/rest/v1/kingdom_plots?character_id=eq.${users.p.charId}&select=id`)).json())[0].id;
  // An action and a read: neither settles while the economy is closed.
  assert.equal((await call('game', 'p', 'dismiss')).status, 200);
  const read = await call('game', 'p', 'state');
  assert.deepEqual(Object.keys(read.body.char.kingdom).sort(), ['claimedAt', 'plot'], 'the reply: K-1\'s Kingdom');
  assert.deepEqual(Object.keys((await heroRow('p')).data.kingdom).sort(), ['claimedAt', 'plot'], 'stored: K-1\'s Kingdom');
  for (const [action, args] of [['kingdomStart', { plotId, building: 'mine', fromLevel: 0, rev: 0 }], ['kingdomCancel', { plotId, constructionId: 'x' }]]) {
    const res = await call('game', 'p', action, args);
    assert.equal(res.status, 400, `${action}: ${JSON.stringify(res.body)}`);
    assert.match(res.body.error, /economy isn’t open yet/);
  }
  // A correction is refused while closed, even naming the Kingdom exactly as seen (K2-4).
  const seen = await call('admin', 'admin', 'player', { id: users.p.charId });
  assert.equal(seen.body.kingdomPlot.id, plotId);
  const fix = await call('admin', 'admin', 'update', { id: users.p.charId, patch: { kingdom: { plot: plotId, rev: 0, stock: { ore: 5 } } } });
  assert.equal(fix.status, 409);
  assert.match(fix.body.error, /economy isn’t open yet/);
  // The ledger's read answers while closed: read-only, and the console shows it so (K2-4).
  const ledgerRead = await call('admin', 'admin', 'resourceLedger', { days: 14 });
  assert.equal(ledgerRead.status, 200, JSON.stringify(ledgerRead.body));
  assert.ok(Array.isArray(ledgerRead.body.rows));
  const rec = await call('admin', 'admin', 'kingdomPlot', { x: PX, y: PY });
  assert.equal(rec.body.economy.open, false);
  assert.deepEqual(rec.body.economy.state.stock, { ore: 0, food: 0, wood: 0, material: 0 }, 'shown as stored: empty');
  // A kill by the owner: no material.
  await setHero('p', (c) => { c.loc = { zone: 'ashford', x: 2, y: 2 }; c.hp = 5000; c.level = 10; c.battle = null; c.lastActionAt = 0; });
  let won = null;
  for (let tries = 0; tries < 10 && !won; tries++) {
    const f = await call('game', 'p', 'fight', { monsterId: 'ashford:field-rat' });
    assert.equal(f.status, 200, JSON.stringify(f.body));
    for (let i = 0; i < 40; i++) {
      const hit = await call('game', 'p', 'melee');
      if (hit.body.char?.battle?.over) { won = hit.body.char; break; }
    }
  }
  assert.equal(won?.battle.over, 'victory');
  assert.equal(won.battle.rewards.material, undefined);
  assert.deepEqual(Object.keys((await heroRow('p')).data.kingdom).sort(), ['claimedAt', 'plot']);
  assert.deepEqual(await resourceRows(), ledger, 'the resource ledger is untouched');
  // Release works as in K-1.
  await setHero('p', (c) => { c.loc = { zone: KINGDOM_ZONE_ID, x: KINGDOM_GATE.x, y: KINGDOM_GATE.y }; c.battle = null; c.lastActionAt = 0; });
  assert.equal((await call('game', 'p', 'kingdomRelease', { plotId })).status, 200);
});
