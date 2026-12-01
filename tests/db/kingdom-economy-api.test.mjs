// Kingdoms K-2, stage K2-2: the economy through the REAL `game` and `admin` edge functions on the LOCAL
// Supabase stack only (#84; docs/kingdoms-k2-plan.md 2.3 to 2.6, 3.1, section 5; the report, section 2).
//
// The functions must run with both switches open on their test values: supabase/functions/.env holds
// KINGDOMS_TEST=1 and KINGDOM_ECONOMY_TEST=1 when the stack starts (CI writes both; CLAUDE.md says how
// locally). The closed runs select other files instead: KINGDOMS_EXPECT_CLOSED=1 (both closed,
// kingdoms-closed.test.mjs) and KINGDOM_ECONOMY_EXPECT_CLOSED=1 (Kingdoms open, the economy closed,
// kingdom-economy-closed.test.mjs).
//
// It creates local accounts (six players and an admin) and removes them afterwards. A failing save is
// made deterministic with a test-only trigger, installed and dropped by the tests (never a migration).
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KINGDOM_ZONE_ID, KINGDOM_GATE } from '../../public/js/data/kingdoms.js';
import { TEST_ECONOMY, RESOURCES } from '../../public/js/data/kingdom-economy.js';

const SKIP = process.env.KINGDOMS_EXPECT_CLOSED === '1' ? 'KINGDOMS_EXPECT_CLOSED=1: the closed-state check runs instead'
  : process.env.KINGDOM_ECONOMY_EXPECT_CLOSED === '1' ? 'KINGDOM_ECONOMY_EXPECT_CLOSED=1: the economy-closed check runs instead' : false;
let API, ANON, SERVICE, DB_URL;
const RUN = `t${Date.now()}`;
const letters = (s) => String(s).replace(/\d/g, (d) => 'abcdefghij'[d]);
const users = {};
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const COST = TEST_ECONOMY.BUILD_COST;

const headers = (token, key = ANON) => ({ apikey: key, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });
const service = (p, opts = {}) => fetch(`${API}${p}`, { ...opts, headers: { ...headers(SERVICE, SERVICE), ...(opts.headers || {}) } });
async function game(who, action, args = {}, { wait = true } = {}) {
  if (wait) await pause(200); // the function refuses fast actions closer than 150 ms apart
  const res = await fetch(`${API}/functions/v1/game`, { method: 'POST', headers: headers(users[who].token), body: JSON.stringify({ action, args }) });
  return { status: res.status, body: await res.json() };
}
async function staffCall(action, args = {}) {
  const res = await fetch(`${API}/functions/v1/admin`, { method: 'POST', headers: headers(users.admin.token), body: JSON.stringify({ action, args }) });
  return { status: res.status, body: await res.json() };
}
function sql(statement) {
  const file = path.join(os.tmpdir(), `${RUN}-economy-test.sql`);
  fs.writeFileSync(file, statement);
  try {
    return execFileSync(npx, ['--no-install', 'supabase', 'db', 'query', '--db-url', DB_URL, '--file', file],
      { encoding: 'utf8', shell: process.platform === 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
  } finally { fs.rmSync(file, { force: true }); }
}
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
function dropTriggers() {
  sql(`do $do$ begin
    execute 'drop trigger if exists zz_test_skip_save on public.characters';
    execute 'drop function if exists public.zz_test_skip_save()';
  end $do$`);
}
// The hero's save updates no row: what a changed version produces (409).
function skipSaves(charId) {
  sql(`do $do$ begin
    execute 'create or replace function public.zz_test_skip_save() returns trigger language plpgsql as $f$ begin if new.id = ' || ${q(q(charId))} || '::uuid then return null; end if; return new; end $f$';
    execute 'create trigger zz_test_skip_save before update on public.characters for each row execute function public.zz_test_skip_save()';
  end $do$`);
}

async function heroRow(who) {
  const res = await service(`/rest/v1/characters?id=eq.${users[who].charId}&select=id,version,data`);
  return (await res.json())[0];
}
async function setHero(who, mutate) {
  const row = await heroRow(who);
  mutate(row.data);
  const res = await service(`/rest/v1/characters?id=eq.${row.id}&version=eq.${row.version}`, {
    method: 'PATCH', headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ data: row.data, version: row.version + 1, zone: row.data.loc.zone, x: row.data.loc.x, y: row.data.loc.y, level: row.data.level }),
  });
  assert.equal((await res.json()).length, 1, 'test setup saved the hero');
}
const plotOf = async (who) => (await (await service(`/rest/v1/kingdom_plots?character_id=eq.${users[who].charId}&select=id,x,y`)).json())[0] || null;
async function clearPlots(...coords) {
  for (const [x, y] of coords) await service(`/rest/v1/kingdom_plots?x=eq.${x}&y=eq.${y}`, { method: 'DELETE' });
}
const P = (n) => [60 + (n % 10), 60 + Math.floor(n / 10)];

// The ledgers, summed over every day (only this file writes them while it runs).
async function resourceLedger() {
  const rows = await (await service('/rest/v1/resource_ledger?select=source,resource,amount,count')).json();
  const out = {};
  for (const r of rows) {
    const k = `${r.source}:${r.resource}`;
    out[k] = { amount: (out[k]?.amount || 0) + Number(r.amount), count: (out[k]?.count || 0) + Number(r.count) };
  }
  return out;
}
const diff = (before, after) => {
  const out = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = after[k] || { amount: 0, count: 0 }, b = before[k] || { amount: 0, count: 0 };
    if (a.amount !== b.amount || a.count !== b.count) out[k] = { amount: a.amount - b.amount, count: a.count - b.count };
  }
  return out;
};
async function goldLedger(source) {
  const rows = await (await service(`/rest/v1/ledger?source=eq.${encodeURIComponent(source)}&select=amount,count`)).json();
  return rows.reduce((a, r) => ({ amount: a.amount + Number(r.amount), count: a.count + Number(r.count) }), { amount: 0, count: 0 });
}

// A hero at the Kingdom gate with a claimed plot, and (optionally) an economic state written directly.
async function owner(who, n, econ = null, { gold = 1000 } = {}) {
  await setHero(who, (c) => { c.loc = { zone: KINGDOM_ZONE_ID, x: KINGDOM_GATE.x, y: KINGDOM_GATE.y }; c.battle = null; c.gold = gold + 100; c.lastActionAt = 0; delete c.kingdom; });
  await clearPlots(P(n));
  await service(`/rest/v1/kingdom_plots?character_id=eq.${users[who].charId}`, { method: 'DELETE' }); // any plot the hero still holds
  const [x, y] = P(n);
  const claim = await game(who, 'kingdomClaim', { x, y });
  assert.equal(claim.status, 200, JSON.stringify(claim.body));
  if (econ) await setHero(who, (c) => { Object.assign(c.kingdom, econ(Date.now())); c.lastActionAt = 0; });
  return (await plotOf(who)).id;
}
// K2-4: a correction names the Kingdom as staff saw it, from the hero's record: its ownership
// instance and its settled revision. `seen` is a record read earlier, for a correction made from it.
async function correct(who, kingdom, seen = null) {
  const rec = seen || (await staffCall('player', { id: users[who].charId })).body;
  const rev = rec.economy?.state?.rev ?? (await heroRow(who)).data.kingdom.rev;
  return staffCall('update', { id: users[who].charId, patch: { kingdom: { plot: rec.kingdomPlot?.id, rev, ...kingdom } } });
}
const MAX = Number.MAX_SAFE_INTEGER;

const econ = ({ stock = {}, levels = {}, rem = {}, construction = null, rev = 0 } = {}, clockAgo = 0) => (now) => ({
  stock: { ore: 0, food: 0, wood: 0, material: 0, ...stock },
  levels: { mine: 0, farm: 0, woodcutter: 0, storehouse: 0, ...levels },
  rem: { ore: 0, food: 0, wood: 0, ...rem },
  clock: now - clockAgo, construction: typeof construction === 'function' ? construction(now) : construction, rev,
});

before(async () => {
  if (SKIP) return;
  const out = execFileSync(npx, ['--no-install', 'supabase', 'status', '-o', 'json'], { encoding: 'utf8', shell: process.platform === 'win32' });
  const s = JSON.parse(out.slice(out.indexOf('{'), out.lastIndexOf('}') + 1));
  assert.match(s.API_URL, /^http:\/\/127\.0\.0\.1:\d+$/, 'local stack only');
  assert.match(s.DB_URL, /@127\.0\.0\.1:\d+\//, 'local database only');
  API = s.API_URL; ANON = s.ANON_KEY; SERVICE = s.SERVICE_ROLE_KEY; DB_URL = s.DB_URL;
  dropTriggers();
  for (const who of ['e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'admin']) {
    const email = `${RUN}-economy-${who}@example.test`;
    const password = 'local-economy-password-1';
    const made = await (await service('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) })).json();
    assert.ok(made.id, `create user: ${JSON.stringify(made).slice(0, 120)}`);
    const tok = await (await fetch(`${API}/auth/v1/token?grant_type=password`, { method: 'POST', headers: headers(ANON), body: JSON.stringify({ email, password }) })).json();
    users[who] = { id: made.id, token: tok.access_token };
    if (who === 'admin') {
      const st = await service('/rest/v1/staff', { method: 'POST', body: JSON.stringify({ user_id: made.id, role: 'admin' }), headers: { Prefer: 'return=minimal' } });
      assert.equal(st.status, 201);
      continue;
    }
    // Names are letters only, 2 to 18 of them: the hero's key digit and the time, as letters.
    const created = await game(who, 'create', { name: `Econ ${letters(who)} ${letters(String(Date.now()).slice(-6))}`, race: 'human' });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    users[who].charId = (await (await service(`/rest/v1/characters?user_id=eq.${made.id}&select=id`)).json())[0].id;
  }
  const meta = await staffCall('meta');
  assert.deepEqual(meta.body.kingdoms?.economy, { version: 1, open: true },
    'the economy is closed in the local functions: start the stack with supabase/functions/.env holding KINGDOMS_TEST=1 and KINGDOM_ECONOMY_TEST=1 (CLAUDE.md)');
});

afterEach(() => { if (!SKIP) dropTriggers(); });

after(async () => {
  if (SKIP || !SERVICE) return;
  try { dropTriggers(); } catch { /* the stack may be gone */ }
  for (const u of Object.values(users)) {
    if (u.charId) await service(`/rest/v1/characters?id=eq.${u.charId}`, { method: 'DELETE' });
    await service(`/auth/v1/admin/users/${u.id}`, { method: 'DELETE' });
  }
  await clearPlots(...Array.from({ length: 40 }, (_, n) => P(n)));
});

// ------------------------------------------------------------ the K-1 Kingdom, and reads (plan 2.5)
test('KE-1 a claim writes K-1\'s Kingdom; a read shows it settled, unsaved; the next save starts its clock', { skip: SKIP }, async () => {
  await owner('e1', 0);
  const claimed = await heroRow('e1');
  assert.deepEqual(Object.keys(claimed.data.kingdom).sort(), ['claimedAt', 'plot'], 'the claim writes only K-1\'s fields');
  const read = await game('e1', 'state');
  assert.equal(read.status, 200);
  assert.ok(Number.isSafeInteger(read.body.char.kingdom.clock), 'the reply is settled');
  assert.deepEqual(read.body.char.kingdom.stock, { ore: 0, food: 0, wood: 0, material: 0 });
  const after = await heroRow('e1');
  assert.equal(after.version, claimed.version, 'a read that doesn\'t save saves nothing');
  const saved = await game('e1', 'dismiss');
  assert.equal(saved.status, 200);
  const row = await heroRow('e1');
  assert.ok(Number.isSafeInteger(row.data.kingdom.clock), 'the next save stores the settled state');
  assert.equal(row.data.kingdom.rev, 0);
});

test('KE-2 production settles on an action and on a saving read, and is ledgered once; a non-saving read records nothing', { skip: SKIP }, async () => {
  await owner('e1', 1, econ({ levels: { mine: 1 } }, 20_000)); // 1 ore a second, 20 seconds ago
  const before = await resourceLedger();
  const quiet = await game('e1', 'state');
  assert.ok(quiet.body.char.kingdom.stock.ore >= 20, 'the reply shows what was produced');
  assert.deepEqual(diff(before, await resourceLedger()), {}, 'nothing recorded: nothing saved');
  const stored = await heroRow('e1');
  const act = await game('e1', 'dismiss');
  assert.equal(act.status, 200);
  const row = await heroRow('e1');
  const produced = row.data.kingdom.stock.ore - stored.data.kingdom.stock.ore;
  assert.ok(produced >= 20, `produced ${produced}`);
  assert.deepEqual(diff(before, await resourceLedger()), { 'production:ore': { amount: produced, count: 1 } }, 'exactly the production saved, once');
  // A read that saves anyway (a location correction, K1-B04) saves the settlement with it.
  await setHero('e1', (c) => { c.loc = { zone: KINGDOM_ZONE_ID, x: 5, y: 5 }; c.kingdom.clock -= 5000; });
  const mid = await resourceLedger();
  const fixed = await game('e1', 'state');
  assert.equal(fixed.status, 200);
  const r2 = await heroRow('e1');
  assert.deepEqual(r2.data.loc, { zone: KINGDOM_ZONE_ID, x: KINGDOM_GATE.x, y: KINGDOM_GATE.y });
  const d = diff(mid, await resourceLedger());
  assert.equal(d['production:ore'].count, 1);
  assert.equal(d['production:ore'].amount, r2.data.kingdom.stock.ore - row.data.kingdom.stock.ore, 'the saving read recorded what it saved');
});

// ------------------------------------------------------------ construction (plan 2.3)
test('KE-3 a start pays and is ledgered: gold under `kingdom`, the stock under `construction`; one request that produces and spends records both', { skip: SKIP }, async () => {
  const plotId = await owner('e2', 2, econ({ levels: { mine: 1 }, stock: { ore: 0, material: 3 } }, 30_000));
  const gold = await goldLedger('kingdom');
  const before = await resourceLedger();
  const start = await game('e2', 'kingdomStart', { plotId, building: 'farm', fromLevel: 0, rev: 0 }); // costs 60 gold and 10 ore
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const k = (await heroRow('e2')).data.kingdom;
  assert.equal(k.construction.building, 'farm');
  assert.equal(k.construction.finishAt - k.construction.startedAt, TEST_ECONOMY.BUILD_TIME.farm[1] * 1000, 'Q1: seconds, in milliseconds');
  assert.match(k.construction.id, /^[0-9a-f-]{36}$/);
  assert.equal(k.rev, 1);
  const produced = k.stock.ore + COST.farm[1].ore;
  assert.ok(produced >= 30);
  assert.deepEqual(diff(before, await resourceLedger()), {
    'production:ore': { amount: produced, count: 1 },
    'construction:ore': { amount: -COST.farm[1].ore, count: 1 },
  }, 'both: produced and spent, not a net amount');
  const g = await goldLedger('kingdom');
  assert.deepEqual([g.amount - gold.amount, g.count - gold.count], [-COST.farm[1].gold, 1]);
});

test('KE-4 a failed or refused save records nothing in either ledger', { skip: SKIP }, async () => {
  const plotId = await owner('e3', 3, econ({ levels: { mine: 1 }, stock: { ore: 30, wood: 20, material: 5 } }, 10_000));
  const gold = await goldLedger('kingdom');
  const before = await resourceLedger();
  const row = await heroRow('e3');
  skipSaves(users.e3.charId);
  const res = await game('e3', 'kingdomStart', { plotId, building: 'mine', fromLevel: 1, rev: 0 });
  assert.equal(res.status, 409, JSON.stringify(res.body));
  dropTriggers();
  assert.deepEqual(diff(before, await resourceLedger()), {}, 'no production, no construction entry');
  assert.deepEqual(await goldLedger('kingdom'), gold, 'no gold entry');
  assert.deepEqual((await heroRow('e3')).data, row.data, 'the hero is as it was');
  // A refused start (no food for the storehouse) records nothing either.
  const refused = await game('e3', 'kingdomStart', { plotId, building: 'storehouse', fromLevel: 0, rev: 0 });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /You need 20 Food/);
  assert.deepEqual(diff(before, await resourceLedger()), {});
});

test('KE-5 a doubled start, sent twice at once, starts once and charges once', { skip: SKIP }, async () => {
  const plotId = await owner('e4', 4, econ({ stock: { material: 10 } }));
  const gold = await goldLedger('kingdom');
  const args = { plotId, building: 'mine', fromLevel: 0, rev: 0 };
  await pause(200);
  const [a, b] = await Promise.all([game('e4', 'kingdomStart', args, { wait: false }), game('e4', 'kingdomStart', args, { wait: false })]);
  // One commits. The other loses the versioned save (409), or is refused as too fast (429): both
  // were read before either saved.
  const ok = [a, b].filter((r) => r.status === 200);
  const other = [a, b].find((r) => r.status !== 200);
  assert.equal(ok.length, 1, `${JSON.stringify(a.body)} ${JSON.stringify(b.body)}`);
  assert.ok([409, 429].includes(other.status), `the other: ${other.status} ${JSON.stringify(other.body)}`);
  const k = (await heroRow('e4')).data.kingdom;
  assert.equal(k.stock.material, 10 - COST.mine[1].material, 'charged once');
  assert.equal(k.rev, 1);
  const g = await goldLedger('kingdom');
  assert.deepEqual([g.amount - gold.amount, g.count - gold.count], [-COST.mine[1].gold, 1]);
});

test('KE-6 a cancel refunds exactly what was paid, once; a delayed duplicate of the start is then refused (K2-B02a)', { skip: SKIP }, async () => {
  const plotId = await owner('e5', 5, econ({ stock: { material: 10 } }));
  const confirmed = { plotId, building: 'mine', fromLevel: 0, rev: 0 };
  const start = await game('e5', 'kingdomStart', confirmed);
  assert.equal(start.status, 200);
  const started = (await heroRow('e5')).data;
  const gold = await goldLedger('kingdom');
  const before = await resourceLedger();
  const cancel = await game('e5', 'kingdomCancel', { plotId, constructionId: started.kingdom.construction.id });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  const after = (await heroRow('e5')).data;
  assert.equal(after.gold, started.gold + COST.mine[1].gold);
  assert.equal(after.kingdom.stock.material, 10);
  assert.equal(after.kingdom.construction, null);
  assert.equal(after.kingdom.rev, 2);
  assert.deepEqual(diff(before, await resourceLedger()), { 'refund:material': { amount: COST.mine[1].material, count: 1 } });
  const g = await goldLedger('kingdom');
  assert.deepEqual([g.amount - gold.amount, g.count - gold.count], [COST.mine[1].gold, 1]);
  const again = await game('e5', 'kingdomCancel', { plotId, constructionId: started.kingdom.construction.id });
  assert.equal(again.status, 409);
  assert.equal(again.body.reason, 'kingdom_changed', 'a doubled cancel refunds once');
  const replay = await game('e5', 'kingdomStart', confirmed);
  assert.equal(replay.status, 409);
  assert.equal(replay.body.reason, 'kingdom_changed', 'the start replayed after its cancel');
  assert.deepEqual((await heroRow('e5')).data.kingdom, after.kingdom, 'nothing charged');
  assert.equal((await heroRow('e5')).data.gold, after.gold);
});

test('KE-7 a cancel at or after the finish is refused: settled first, the construction has finished, once', { skip: SKIP }, async () => {
  const plotId = await owner('e1', 6, econ({ construction: (now) => ({ id: '11111111-2222-4333-8444-555555555555', building: 'mine', toLevel: 1, startedAt: now - 70_000, finishAt: now - 10_000, paid: COST.mine[1] }) }, 70_000));
  const res = await game('e1', 'kingdomCancel', { plotId, constructionId: '11111111-2222-4333-8444-555555555555' });
  assert.equal(res.status, 409);
  assert.equal(res.body.reason, 'kingdom_changed');
  // The refusal saved nothing, but the next save finishes it at its own time, signed in or not.
  await game('e1', 'dismiss');
  const k = (await heroRow('e1')).data.kingdom;
  assert.equal(k.levels.mine, 1);
  assert.equal(k.construction, null);
  assert.equal(k.rev, 1);
  assert.ok(k.stock.ore >= 10 && k.stock.ore <= 13, `10 seconds of level 1 since the finish, not 70: ${k.stock.ore}`);
});

test('KE-8 a start or cancel from outside the Kingdom Zone is refused', { skip: SKIP }, async () => {
  const plotId = await owner('e6', 7, econ({ stock: { material: 10 } }));
  const start = await game('e6', 'kingdomStart', { plotId, building: 'mine', fromLevel: 0, rev: 0 });
  assert.equal(start.status, 200);
  const id = (await heroRow('e6')).data.kingdom.construction.id;
  await setHero('e6', (c) => { c.loc = { zone: 'overworld', x: 4, y: 4 }; c.lastActionAt = 0; });
  const cancel = await game('e6', 'kingdomCancel', { plotId, constructionId: id });
  assert.equal(cancel.status, 400);
  assert.match(cancel.body.error, /Travel to the Kingdom Lands/);
  assert.equal((await heroRow('e6')).data.kingdom.construction.id, id, 'still under way');
  // Release is refused while it is (scope question 11).
  await setHero('e6', (c) => { c.loc = { zone: KINGDOM_ZONE_ID, x: 1, y: 1 }; c.lastActionAt = 0; });
  const rel = await game('e6', 'kingdomRelease', { plotId });
  assert.equal(rel.status, 400);
  assert.match(rel.body.error, /construction is under way/);
});

test('KE-9 a stale confirmation can\'t act on replacement state: after a release and reclaim, the old start is plot_changed', { skip: SKIP }, async () => {
  const oldPlot = await owner('e2', 8, econ({ stock: { material: 10 } }));
  const rel = await game('e2', 'kingdomRelease', { plotId: oldPlot });
  assert.equal(rel.status, 200, JSON.stringify(rel.body));
  const [x, y] = P(9);
  await clearPlots(P(9));
  assert.equal((await game('e2', 'kingdomClaim', { x, y })).status, 200);
  const newPlot = (await plotOf('e2')).id;
  assert.notEqual(newPlot, oldPlot);
  const before = await heroRow('e2');
  const stale = await game('e2', 'kingdomStart', { plotId: oldPlot, building: 'mine', fromLevel: 0, rev: 0 });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.reason, 'plot_changed');
  const after = await heroRow('e2');
  assert.equal(after.version, before.version, 'nothing saved');
});

test('KE-10 a release settles first, and ledgers the stock given up as forfeit_release', { skip: SKIP }, async () => {
  const plotId = await owner('e3', 10, econ({ levels: { mine: 1 }, stock: { ore: 5, food: 7, material: 3 } }, 5000));
  const before = await resourceLedger();
  const rel = await game('e3', 'kingdomRelease', { plotId });
  assert.equal(rel.status, 200, JSON.stringify(rel.body));
  const d = diff(before, await resourceLedger());
  const produced = d['production:ore'].amount;
  assert.ok(produced >= 5);
  assert.deepEqual(d, {
    'production:ore': { amount: produced, count: 1 },
    'forfeit_release:ore': { amount: -(5 + produced), count: 1 },
    'forfeit_release:food': { amount: -7, count: 1 },
    'forfeit_release:material': { amount: -3, count: 1 },
  });
  assert.equal((await heroRow('e3')).data.kingdom, undefined);
});

test('KE-11 a revoke during a construction started by kingdomStart refunds exactly its gold', { skip: SKIP }, async () => {
  const plotId = await owner('e4', 11, econ({ stock: { material: 10 } }));
  assert.equal((await game('e4', 'kingdomStart', { plotId, building: 'mine', fromLevel: 0, rev: 0 })).status, 200);
  const started = (await heroRow('e4')).data;
  const [x, y] = P(11);
  const revoke = await staffCall('kingdomRevoke', { x, y, plotId, characterId: users.e4.charId, reason: `${RUN} construction refund` });
  assert.equal(revoke.status, 200, JSON.stringify(revoke.body));
  assert.equal(revoke.body.refund, COST.mine[1].gold);
  const after = (await heroRow('e4')).data;
  assert.equal(after.gold, started.gold + COST.mine[1].gold);
  assert.equal(after.kingdom, undefined);
});

test('KE-12 a cancel racing a revoke refunds once, through whichever commits first', { skip: SKIP }, async () => {
  for (let round = 0; round < 3; round++) {
    const plotId = await owner('e5', 12 + round, econ({ stock: { material: 10 } }));
    assert.equal((await game('e5', 'kingdomStart', { plotId, building: 'mine', fromLevel: 0, rev: 0 })).status, 200);
    const started = (await heroRow('e5')).data;
    const [x, y] = P(12 + round);
    await pause(200);
    const [cancel, revoke] = await Promise.all([
      game('e5', 'kingdomCancel', { plotId, constructionId: started.kingdom.construction.id }, { wait: false }),
      staffCall('kingdomRevoke', { x, y, plotId, characterId: users.e5.charId, reason: `${RUN} race ${round}` }),
    ]);
    assert.equal(revoke.status, 200, JSON.stringify(revoke.body));
    const after = (await heroRow('e5')).data;
    assert.equal(after.gold, started.gold + COST.mine[1].gold, `round ${round}: refunded exactly once (cancel ${cancel.status}, revoke refund ${revoke.body.refund})`);
    assert.equal(after.kingdom, undefined);
    if (cancel.status === 200) assert.equal(revoke.body.refund, 0, 'the cancel committed first');
    else assert.equal(revoke.body.refund, COST.mine[1].gold, 'the revoke committed first');
  }
});

// ------------------------------------------------------------ the other persistence paths (plan 2.5)
test('KE-13 a duel\'s target is preserved: not settled, its economic fields exactly as stored', { skip: SKIP }, async () => {
  await owner('e6', 20, econ({ levels: { mine: 1 }, stock: { ore: 3 } }, 50_000));
  const where = (c) => { c.loc = { zone: 'duskhollow', x: 3, y: 3 }; c.level = 30; c.hp = 500; c.battle = null; c.lastActionAt = 0; };
  await setHero('e6', where);
  await setHero('e1', where);
  const target = (await heroRow('e6')).data.kingdom;
  const duel = await game('e1', 'attack', { targetId: users.e6.charId });
  assert.equal(duel.status, 200, JSON.stringify(duel.body));
  assert.deepEqual((await heroRow('e6')).data.kingdom, target, 'the target\'s Kingdom, unsettled');
});

test('KE-14 deleting a hero records no forfeit (K2-B03a)', { skip: SKIP }, async () => {
  await owner('e2', 21, econ({ stock: { ore: 9, material: 2 } }));
  const before = await resourceLedger();
  const del = await game('e2', 'delete');
  assert.equal(del.status, 200);
  assert.deepEqual(diff(before, await resourceLedger()), {});
  assert.equal(await plotOf('e2'), null, 'the plot is freed');
  delete users.e2.charId;
});

test('KE-15 admin: the projection settles for show only; other edits preserve the Kingdom', { skip: SKIP }, async () => {
  await owner('e3', 22, econ({ levels: { mine: 1 } }, 15_000));
  const stored = (await heroRow('e3')).data.kingdom;
  const [x, y] = P(22);
  const rec = await staffCall('kingdomPlot', { x, y });
  assert.equal(rec.status, 200);
  assert.equal(rec.body.economy.open, true);
  assert.ok(rec.body.economy.state.stock.ore >= 15, 'settled for show');
  const player = await staffCall('player', { id: users.e3.charId });
  assert.ok(player.body.economy.state.stock.ore >= 15);
  assert.deepEqual((await heroRow('e3')).data.kingdom, stored, 'never saved');
  const edit = await staffCall('update', { id: users.e3.charId, patch: { gold: 777 } });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.deepEqual((await heroRow('e3')).data.kingdom, stored, 'another edit leaves the Kingdom as stored');
});

test('KE-16 admin: a correction settles first, applies from the correction, and is ledgered', { skip: SKIP }, async () => {
  await owner('e4', 23, econ({ stock: { ore: 4 } }, 100_000)); // no mine yet; 100 seconds unsettled
  const before = await resourceLedger();
  const fix = await correct('e4', { stock: { ore: 40, food: 3 }, levels: { mine: 1 } });
  assert.equal(fix.status, 200, JSON.stringify(fix.body));
  const k = (await heroRow('e4')).data.kingdom;
  assert.deepEqual([k.stock.ore, k.stock.food, k.levels.mine], [40, 3, 1]);
  assert.deepEqual(diff(before, await resourceLedger()), {
    'admin_correction:ore': { amount: 36, count: 1 },
    'admin_correction:food': { amount: 3, count: 1 },
  }, 'no production: there was no mine before the correction');
  await pause(3000);
  await setHero('e4', (c) => { c.lastActionAt = 0; });
  await game('e4', 'dismiss');
  const later = (await heroRow('e4')).data.kingdom;
  assert.ok(later.stock.ore >= 43 && later.stock.ore < 50, `the corrected level applies from the correction, not the 100 seconds before: ${later.stock.ore}`);
  // Refused for a building under construction, and for a level above the maximum.
  await setHero('e4', (c) => { c.kingdom.construction = { id: '11111111-2222-4333-8444-555555555555', building: 'farm', toLevel: 1, startedAt: c.kingdom.clock, finishAt: c.kingdom.clock + 9e6, paid: COST.farm[1] }; });
  const busy = await correct('e4', { levels: { farm: 2 } });
  assert.equal(busy.status, 400);
  assert.match(busy.body.error, /under construction/);
  const high = await correct('e4', { levels: { mine: 4 } });
  assert.equal(high.status, 400);
});

// ------------------------------------------------------------ the material (plan 2.4)
test('KE-17 an owner\'s kill drops the material, ledgered as material_drop; a non-owner\'s doesn\'t', { skip: SKIP }, async () => {
  await owner('e5', 24, econ());
  const fightUntilWon = async (who) => {
    await setHero(who, (c) => { c.loc = { zone: 'ashford', x: 2, y: 2 }; c.hp = 5000; c.battle = null; c.lastActionAt = 0; c.level = Math.max(c.level, 10); });
    for (let tries = 0; tries < 10; tries++) {
      const here = (await game(who, 'state')).body.char;
      const f = await game(who, 'fight', { monsterId: 'ashford:field-rat' });
      if (f.status !== 200) throw new Error(`fight: ${JSON.stringify(f.body)} at ${JSON.stringify(here.loc)}`);
      for (let i = 0; i < 40; i++) {
        const hit = await game(who, 'melee');
        if (hit.body.char?.battle?.over) return hit.body.char;
      }
    }
    throw new Error('no victory');
  };
  const before = await resourceLedger();
  const won = await fightUntilWon('e5');
  assert.equal(won.battle.over, 'victory');
  assert.equal(won.battle.rewards.material, TEST_ECONOMY.MATERIAL_AMOUNT, 'the test economy\'s material always drops');
  assert.equal((await heroRow('e5')).data.kingdom.stock.material, TEST_ECONOMY.MATERIAL_AMOUNT);
  const d = diff(before, await resourceLedger());
  assert.deepEqual(d['material_drop:material'], { amount: TEST_ECONOMY.MATERIAL_AMOUNT, count: 1 });
  const mid = await resourceLedger();
  await setHero('e6', (c) => { delete c.kingdom; });
  await clearPlots(P(20));
  const plain = await fightUntilWon('e6');
  assert.equal(plain.battle.over, 'victory');
  assert.equal(plain.battle.rewards?.material, undefined);
  assert.equal(diff(mid, await resourceLedger())['material_drop:material'], undefined);
});

// ------------------------------------------------------------ K2-1-Q1 and Q2: the ledger under load
test('KE-18 K2-1-Q1: concurrent batches to the same aggregates, in opposite orders, give exact totals and counts', { skip: SKIP }, async () => {
  const before = await resourceLedger();
  const fwd = RESOURCES.map((r) => ({ source: 'admin_correction', resource: r, amount: 1 }));
  const rev = [...fwd].reverse().map((e) => ({ ...e, amount: 2 }));
  const call = (entries) => service('/rest/v1/rpc/resource_ledger_add', { method: 'POST', body: JSON.stringify({ p_entries: entries }) });
  const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => call(i % 2 ? rev : fwd)));
  assert.ok(answers.every((a) => a.status === 200), `every call committed: ${answers.map((a) => a.status)}`);
  const d = diff(before, await resourceLedger());
  for (const r of RESOURCES) assert.deepEqual(d[`admin_correction:${r}`], { amount: 10 * 1 + 10 * 2, count: 20 }, r);
  // And through the game function: two heroes' requests at once, each recording production.
  await owner('e1', 30, econ({ levels: { mine: 1 } }, 10_000));
  await owner('e6', 31, econ({ levels: { mine: 1 } }, 10_000));
  const s1 = (await heroRow('e1')).data.kingdom.stock.ore;
  const s6 = (await heroRow('e6')).data.kingdom.stock.ore;
  const mid = await resourceLedger();
  await pause(200);
  const [a, b] = await Promise.all([game('e1', 'dismiss', {}, { wait: false }), game('e6', 'dismiss', {}, { wait: false })]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  const p1 = (await heroRow('e1')).data.kingdom.stock.ore - s1;
  const p6 = (await heroRow('e6')).data.kingdom.stock.ore - s6;
  assert.deepEqual(diff(mid, await resourceLedger()), { 'production:ore': { amount: p1 + p6, count: 2 } }, 'no lost increment');
});

test('KE-19 K2-1-Q2: a ledger write that fails after the commit is lost, never retried, and the action stands', { skip: SKIP }, async () => {
  await owner('e1', 32, econ({ levels: { mine: 1 } }, 10_000));
  const before = await resourceLedger();
  sql('revoke execute on function public.resource_ledger_add(jsonb) from service_role');
  let res;
  try {
    res = await game('e1', 'dismiss');
  } finally {
    sql('grant execute on function public.resource_ledger_add(jsonb) to service_role');
  }
  assert.equal(res.status, 200, 'the action succeeded');
  assert.ok((await heroRow('e1')).data.kingdom.stock.ore >= 10, 'and its settlement was saved');
  await pause(1500);
  assert.deepEqual(diff(before, await resourceLedger()), {}, 'the entry was lost, and nothing wrote it later');
});

test('KE-20 Q6: under a clock that runs back, an admin correction applies at the stored clock and records no production', { skip: SKIP }, async () => {
  // The stored clock a minute ahead of the server's: what a server whose clock ran back would see.
  await owner('e3', 33, (now) => ({ ...econ({ levels: { mine: 1 }, stock: { ore: 7 } })(now), clock: now + 60_000 }));
  const stored = (await heroRow('e3')).data.kingdom;
  const before = await resourceLedger();
  const fix = await correct('e3', { stock: { ore: 40 }, levels: { farm: 1 } });
  assert.equal(fix.status, 200, JSON.stringify(fix.body));
  const k = (await heroRow('e3')).data.kingdom;
  assert.equal(k.clock, stored.clock, 'the clock is not moved back');
  assert.deepEqual([k.stock.ore, k.levels.farm, k.rem.ore], [40, 1, stored.rem.ore], 'corrected as of the stored clock, with nothing produced');
  assert.deepEqual(diff(before, await resourceLedger()), { 'admin_correction:ore': { amount: 33, count: 1 } }, 'only the correction: no production for the run-back');
});

// ------------------------------------------------------------ the review's corrections (report 2.7)
test('KE-21 K2-ENG01: a materials multiplier of 0, set by staff, stops the material dropping', { skip: SKIP }, async () => {
  await owner('e6', 34, econ());
  const set = await staffCall('setBase', { base: { materials: 0 } });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  try {
    await setHero('e6', (c) => { c.loc = { zone: 'ashford', x: 2, y: 2 }; c.hp = 5000; c.battle = null; c.lastActionAt = 0; c.level = Math.max(c.level, 10); });
    let won = null;
    for (let tries = 0; tries < 10 && !won; tries++) {
      assert.equal((await game('e6', 'fight', { monsterId: 'ashford:field-rat' })).status, 200);
      for (let i = 0; i < 40; i++) {
        const hit = await game('e6', 'melee');
        if (hit.body.char?.battle?.over) { won = hit.body.char; break; }
      }
    }
    assert.equal(won?.battle.over, 'victory');
    assert.equal(won.battle.rewards.material, undefined, 'no material, though the test economy\'s chance is 1');
    assert.equal((await heroRow('e6')).data.kingdom.stock.material, 0);
  } finally {
    const back = await staffCall('setBase', { base: { materials: 1 } });
    assert.equal(back.status, 200);
  }
});

test('KE-22 a stale cancel can\'t act on replacement state: after a release and reclaim, the old cancel is plot_changed', { skip: SKIP }, async () => {
  const oldPlot = await owner('e5', 35, econ({ stock: { material: 10 } }));
  assert.equal((await game('e5', 'kingdomStart', { plotId: oldPlot, building: 'mine', fromLevel: 0, rev: 0 })).status, 200);
  const oldId = (await heroRow('e5')).data.kingdom.construction.id; // the cancel the player confirmed
  assert.equal((await game('e5', 'kingdomCancel', { plotId: oldPlot, constructionId: oldId })).status, 200);
  assert.equal((await game('e5', 'kingdomRelease', { plotId: oldPlot })).status, 200);
  const [x, y] = P(36);
  await clearPlots(P(36));
  assert.equal((await game('e5', 'kingdomClaim', { x, y })).status, 200);
  const newPlot = (await plotOf('e5')).id;
  await setHero('e5', (c) => { c.kingdom.stock = { ore: 0, food: 0, wood: 0, material: 10 }; c.kingdom.levels = { mine: 0, farm: 0, woodcutter: 0, storehouse: 0 }; c.kingdom.rem = { ore: 0, food: 0, wood: 0 }; c.kingdom.clock = Date.now(); c.kingdom.construction = null; c.kingdom.rev = 0; c.lastActionAt = 0; });
  assert.equal((await game('e5', 'kingdomStart', { plotId: newPlot, building: 'mine', fromLevel: 0, rev: 0 })).status, 200);
  const before = await heroRow('e5');
  const stale = await game('e5', 'kingdomCancel', { plotId: oldPlot, constructionId: oldId });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.reason, 'plot_changed');
  const wrongConstruction = await game('e5', 'kingdomCancel', { plotId: newPlot, constructionId: oldId });
  assert.equal(wrongConstruction.status, 409);
  assert.equal(wrongConstruction.body.reason, 'kingdom_changed');
  const after = await heroRow('e5');
  assert.equal(after.version, before.version, 'nothing saved');
  assert.deepEqual(after.data.kingdom.construction, before.data.kingdom.construction, 'the new construction is untouched');
});

test('KE-23 K2-ENG03: a malformed Kingdom is kept exactly as stored through ordinary play; every economic change is refused', { skip: SKIP }, async () => {
  const plotId = await owner('e1', 37, econ({ levels: { mine: 1 }, stock: { ore: 4, material: 6 } }, 30_000));
  // A construction due before the settled clock and still pending: what the lifecycle never stores.
  await setHero('e1', (c) => {
    c.kingdom.construction = { id: '11111111-2222-4333-8444-555555555555', building: 'farm', toLevel: 1, startedAt: c.kingdom.clock - 9000, finishAt: c.kingdom.clock - 1000, paid: COST.farm[1] };
  });
  const stored = (await heroRow('e1')).data.kingdom;
  const before = await resourceLedger();
  // Ordinary play goes on, and preserves it: an action, a read, and a fight won outside the Kingdom.
  assert.equal((await game('e1', 'dismiss')).status, 200);
  assert.deepEqual((await game('e1', 'state')).body.char.kingdom, stored, 'the reply shows it as stored');
  assert.deepEqual((await heroRow('e1')).data.kingdom, stored, 'saved exactly as it was: not settled, not finished');
  // Every economic change is refused, and nothing changes.
  for (const [action, args] of [
    ['kingdomStart', { plotId, building: 'mine', fromLevel: 1, rev: 0 }],
    ['kingdomCancel', { plotId, constructionId: stored.construction.id }],
    ['kingdomRelease', { plotId }],
  ]) {
    const res = await game('e1', action, args);
    assert.equal(res.status, 400, `${action}: ${JSON.stringify(res.body)}`);
    assert.match(res.body.error, /need a staff member’s attention/, action);
  }
  const fix = await correct('e1', { stock: { ore: 50 } });
  assert.equal(fix.status, 409);
  assert.match(fix.body.error, /need a staff member’s attention/);
  const [x, y] = P(37);
  const rec = await staffCall('kingdomPlot', { x, y });
  assert.equal(rec.body.economy.malformed, 'construction', 'staff see it as malformed');
  await setHero('e1', (c) => { c.loc = { zone: 'ashford', x: 2, y: 2 }; c.hp = 5000; c.battle = null; c.lastActionAt = 0; c.level = Math.max(c.level, 10); });
  let won = null;
  for (let tries = 0; tries < 10 && !won; tries++) {
    assert.equal((await game('e1', 'fight', { monsterId: 'ashford:field-rat' })).status, 200);
    for (let i = 0; i < 40; i++) {
      const hit = await game('e1', 'melee');
      if (hit.body.char?.battle?.over) { won = hit.body.char; break; }
    }
  }
  assert.equal(won?.battle.over, 'victory', 'a fight is won as usual');
  assert.equal(won.battle.rewards.material, undefined, 'with no material');
  assert.deepEqual((await heroRow('e1')).data.kingdom, stored, 'still exactly as stored');
  assert.deepEqual(diff(before, await resourceLedger()), {}, 'nothing recorded');
});

// ------------------------------------------------------------ K2-4: the admin console's server side
test('KE-24 K2-4: the player record names the plot held; a correction for a Kingdom that changed since it was seen is refused, and changes nothing', { skip: SKIP }, async () => {
  const first = await owner('e5', 41, econ({ stock: { ore: 10 } }));
  const seen = (await staffCall('player', { id: users.e5.charId })).body;
  assert.equal(seen.kingdomPlot.id, first, 'the record names the ownership instance');
  assert.deepEqual([seen.kingdomPlot.x, seen.kingdomPlot.y], P(41));
  // No identity at all: refused.
  const bare = await staffCall('update', { id: users.e5.charId, patch: { kingdom: { stock: { ore: 9 } } } });
  assert.equal(bare.status, 400, JSON.stringify(bare.body));
  // Released and claimed again since: the old view's correction is plot_changed.
  assert.equal((await game('e5', 'kingdomRelease', { plotId: first })).status, 200);
  await clearPlots(P(42));
  const [x, y] = P(42);
  assert.equal((await game('e5', 'kingdomClaim', { x, y })).status, 200);
  const before = await resourceLedger();
  const stored = (await heroRow('e5')).data.kingdom;
  const stale = await correct('e5', { stock: { ore: 9 } }, seen);
  assert.equal(stale.status, 409, JSON.stringify(stale.body));
  assert.equal(stale.body.reason, 'plot_changed');
  assert.deepEqual((await heroRow('e5')).data.kingdom, stored, 'nothing applied to the new Kingdom');
  // A construction started since: the old view's correction is kingdom_changed.
  await setHero('e5', (c) => { Object.assign(c.kingdom, econ({ stock: { ore: 10 } })(Date.now())); c.gold = 1000; c.lastActionAt = 0; });
  const seen2 = (await staffCall('player', { id: users.e5.charId })).body;
  const plotId = seen2.kingdomPlot.id;
  const start = await game('e5', 'kingdomStart', { plotId, building: 'farm', fromLevel: 0, rev: seen2.economy.state.rev });
  assert.equal(start.status, 200, JSON.stringify(start.body));
  const started = (await heroRow('e5')).data.kingdom;
  const moved = await correct('e5', { stock: { food: 7 } }, seen2);
  assert.equal(moved.status, 409, JSON.stringify(moved.body));
  assert.equal(moved.body.reason, 'kingdom_changed');
  assert.deepEqual((await heroRow('e5')).data.kingdom.stock, started.stock, 'nothing applied');
  assert.deepEqual(diff(before, await resourceLedger()), { 'construction:ore': { amount: -10, count: 1 } }, 'only the start was recorded');
  // Read again, the same correction applies.
  const fresh = await correct('e5', { stock: { food: 7 } });
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  assert.equal((await heroRow('e5')).data.kingdom.stock.food, 7);
});

test('KE-25 K2-2-Q1: no correction may leave too little room to refund the construction under way', { skip: SKIP }, async () => {
  // A storehouse under way, paid 80 gold and 20 of each resource; no producer, so nothing accrues.
  // (e4: e2 is deleted by KE-14.)
  const paid = COST.storehouse[1];
  await owner('e4', 43, econ({
    stock: { ore: MAX - paid.ore - 5 }, rev: 1,
    construction: (now) => ({ id: '21111111-2222-4333-8444-555555555555', building: 'storehouse', toLevel: 1, startedAt: now - 1000, finishAt: now + 9e6, paid }),
  }));
  await setHero('e4', (c) => { c.gold = MAX - paid.gold - 5; c.lastActionAt = 0; });
  const before = await resourceLedger();
  const gold0 = await goldLedger('admin');
  // One past the room: refused, and nothing changes.
  const over = await correct('e4', { stock: { ore: MAX - paid.ore + 1 } });
  assert.equal(over.status, 400, JSON.stringify(over.body));
  assert.match(over.body.error, /no room to refund/);
  const overGold = await staffCall('update', { id: users.e4.charId, patch: { gold: MAX - paid.gold + 1 } });
  assert.equal(overGold.status, 400, JSON.stringify(overGold.body));
  assert.match(overGold.body.error, /no room to refund/);
  assert.equal((await heroRow('e4')).data.kingdom.stock.ore, MAX - paid.ore - 5);
  assert.equal((await heroRow('e4')).data.gold, MAX - paid.gold - 5);
  // Gold already past the room (stored so), sent unchanged with another edit, as the hero editor
  // sends it: only a changed value is checked, so the edit goes through.
  await setHero('e4', (c) => { c.gold = MAX - paid.gold + 1; c.lastActionAt = 0; });
  const unchanged = await staffCall('update', { id: users.e4.charId, patch: { gold: MAX - paid.gold + 1, xp: 5 } });
  assert.equal(unchanged.status, 200, JSON.stringify(unchanged.body));
  await setHero('e4', (c) => { c.gold = MAX - paid.gold - 5; c.lastActionAt = 0; });
  // Exactly the room: accepted, and the cancel still refunds in full.
  assert.equal((await correct('e4', { stock: { ore: MAX - paid.ore } })).status, 200);
  assert.equal((await staffCall('update', { id: users.e4.charId, patch: { gold: MAX - paid.gold } })).status, 200);
  assert.deepEqual(diff(before, await resourceLedger()), { 'admin_correction:ore': { amount: 5, count: 1 } });
  assert.deepEqual(await goldLedger('admin'), { amount: gold0.amount + 5, count: gold0.count + 1 });
  const constructionId = (await heroRow('e4')).data.kingdom.construction.id;
  await setHero('e4', (c) => { c.lastActionAt = 0; });
  const cancel = await game('e4', 'kingdomCancel', { plotId: (await plotOf('e4')).id, constructionId });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  const after = (await heroRow('e4')).data;
  assert.deepEqual([after.kingdom.stock.ore, after.gold, after.kingdom.construction], [MAX, MAX, null], 'refunded in full, to the limit');
  await setHero('e4', (c) => { c.gold = 1000; c.kingdom.stock.ore = 0; });
});

test('KE-26 K2-1-Q3: the ledger read gives exact daily totals past the safe range, as decimal text; K2-1-Q4 its days', { skip: SKIP }, async () => {
  const day = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const key = `day=eq.${day}&source=eq.refund&resource=eq.wood`;
  const old = (await (await service(`/rest/v1/resource_ledger?${key}&select=amount::text,count`)).json())[0] || null;
  sql(`insert into public.resource_ledger (day, source, resource, amount, count) values ('${day}', 'refund', 'wood', 9007199254740993, 2)
    on conflict (day, source, resource) do update set amount = excluded.amount, count = excluded.count`);
  try {
    const read = await staffCall('resourceLedger', { days: 3 });
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.equal(read.body.days, 3);
    const row = read.body.rows.find((r) => r.day === day && r.source === 'refund' && r.resource === 'wood');
    assert.deepEqual(row, { day, source: 'refund', resource: 'wood', amount: '9007199254740993', count: 2 }, 'exact, as text');
    assert.ok(read.body.rows.every((r) => typeof r.amount === 'string' && /^-?\d+$/.test(r.amount)), 'every amount as decimal text');
    // Two days back is outside a two-day window (today and yesterday).
    const near = await staffCall('resourceLedger', { days: 2 });
    assert.equal(near.body.rows.some((r) => r.day === day), false);
    // Out of range: the default fortnight.
    for (const days of [0, 32, 'x', -1]) assert.equal((await staffCall('resourceLedger', { days })).body.days, 14, String(days));
  } finally {
    sql(old
      ? `update public.resource_ledger set amount = ${old.amount}, count = ${old.count} where day = '${day}' and source = 'refund' and resource = 'wood'`
      : `delete from public.resource_ledger where day = '${day}' and source = 'refund' and resource = 'wood'`);
  }
});

// K2-ADM03: the window ends today (UTC): a row dated later isn't in "the last N days".
test('KE-27 K2-ADM03: the ledger read is bounded at both ends, today included, a later day not', { skip: SKIP }, async () => {
  const today = new Date().toISOString().slice(0, 10);
  const later = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const key = (d) => `day = '${d}' and source = 'refund' and resource = 'food'`;
  const had = (await (await service(`/rest/v1/resource_ledger?day=eq.${later}&source=eq.refund&resource=eq.food&select=day`)).json()).length;
  assert.equal(had, 0, 'no row dated tomorrow before the test');
  sql(`insert into public.resource_ledger (day, source, resource, amount, count) values ('${later}', 'refund', 'food', 13, 1)`);
  try {
    const read = await staffCall('resourceLedger', { days: 3 });
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.equal(read.body.until, today, 'the last day is today');
    assert.equal(read.body.since, new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10), 'three days, both ends included');
    assert.equal(read.body.rows.some((r) => r.day === later), false, 'a later day is left out');
    assert.ok(read.body.rows.every((r) => r.day >= read.body.since && r.day <= read.body.until), 'every row inside the window');
  } finally {
    sql(`delete from public.resource_ledger where ${key(later)}`);
  }
});

// K2-ADM01: the player record's hero and plot are one snapshot. A transaction holds the plot table
// while the record is read, then commits a release and a claim of the same plot under a new
// instance, with the Kingdom emptied and its revision the same (0). The record's hero is read
// before that commit and its plot after it, so without the version read again, the record paired
// the old Kingdom's 100 Ore with the new instance, and a correction naming both would pass.
test('KE-28 K2-ADM01: a release and claim between the record\'s reads gives one Kingdom, never one\'s economy with another\'s instance', { skip: SKIP }, async () => {
  const first = await owner('e6', 44, econ({ stock: { ore: 100 } }));
  const [x, y] = P(44);
  const charId = users.e6.charId;
  const file = path.join(os.tmpdir(), `${RUN}-economy-race.sql`);
  // One command (the CLI runs a file as one statement), so one transaction: the lock is held to its end.
  fs.writeFileSync(file, `do $do$ begin
    lock table public.kingdom_plots in access exclusive mode;
    perform pg_sleep(8); -- long enough for the CLI's check (about 2.5 s each) to see it held
    delete from public.kingdom_plots where character_id = ${q(charId)};
    insert into public.kingdom_plots (x, y, status, character_id) values (${x}, ${y}, 'claimed', ${q(charId)});
    update public.characters set data = jsonb_set(data, '{kingdom,stock,ore}', '0'), version = version + 1 where id = ${q(charId)};
  end $do$`);
  // Settles with its error (or null), so a failure is reported where it's awaited.
  const swap = new Promise((resolve) => execFile(npx, ['--no-install', 'supabase', 'db', 'query', '--db-url', DB_URL, '--file', file],
    { encoding: 'utf8', shell: process.platform === 'win32' }, (e, out, err) => resolve(e ? `${e.message}\n${out}\n${err}` : null)));
  try {
    // Only once the table is held: the record's plot read then waits for the commit.
    const held = () => sql(`select 'HE' || 'LD' as s from pg_locks l join pg_class c on c.oid = l.relation
      where c.relname = 'kingdom_plots' and l.mode = 'AccessExclusiveLock' and l.granted`).includes('HELD');
    let ended = false;
    swap.then(() => { ended = true; });
    const end = Date.now() + 10000;
    while (!held()) {
      if (ended) assert.fail(`the transaction ended before the plot table was seen held: ${await swap}`);
      assert.ok(Date.now() < end, 'the plot table was held');
      await pause(50);
    }
    const t0 = Date.now();
    const rec = await staffCall('player', { id: charId });
    const waited = Date.now() - t0;
    assert.equal(await swap, null, 'the release and claim committed');
    assert.equal(rec.status, 200, JSON.stringify(rec.body));
    const now = await plotOf('e6');
    assert.notEqual(now.id, first, 'a new instance, at the same plot');
    assert.deepEqual([now.x, now.y], [x, y]);
    assert.ok(waited > 500, `the record's plot read waited for the commit (${waited} ms)`);
    // One Kingdom: the new instance with the new Kingdom's economy.
    assert.equal(rec.body.kingdomPlot.id, now.id);
    assert.equal(rec.body.player.data.kingdom.stock.ore, 0, 'the hero as of the same moment as the plot');
    assert.equal(rec.body.economy.state.stock.ore, 0);
    // A correction naming the record shown applies to the Kingdom shown.
    const fixed = await correct('e6', { stock: { ore: 5 } }, rec.body);
    assert.equal(fixed.status, 200, JSON.stringify(fixed.body));
    assert.equal((await heroRow('e6')).data.kingdom.stock.ore, 5);
  } finally {
    await swap;
    fs.rmSync(file, { force: true });
  }
});
