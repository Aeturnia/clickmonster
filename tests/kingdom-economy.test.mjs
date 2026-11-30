// Kingdoms K-2, stage K2-2: the economy's configuration, settlement, construction and the material
// roll, in the shared engine (#84; docs/kingdoms-k2-plan.md 2.1 to 2.4, 3.1; the report, section 2).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  SHIPPED_ECONOMY, TEST_ECONOMY, UNLIMITED, HOUR_MS, MAX_BUILD_SECONDS, validateEconomy, economyOpen,
  testEconomyFrom, setEconomyConfig, economyConfig,
} from '../public/js/data/kingdom-economy.js';
import { TEST_CONFIG, SHIPPED_CONFIG, setKingdomConfig, KINGDOM_ZONE_ID } from '../public/js/data/kingdoms.js';
import {
  readEconomy, settle, startConstruction, cancelConstruction, addMaterial, projectEconomy, emptyEconomy,
  KingdomRefusal, KINGDOM_MALFORMED,
} from '../public/js/engine/kingdom-economy.js';
import { releaseKingdom, economyReady } from '../public/js/engine/kingdom.js';
import { battleAction } from '../public/js/engine/battle.js';
import { startHuntBattle, huntExchange } from '../public/js/engine/hunt.js';
import { createCharacter } from '../public/js/engine/character.js';
import { setWorld } from '../public/js/engine/world-config.js';

afterEach(() => { setKingdomConfig(null); setEconomyConfig(null); setWorld(null); });

const clone = (v) => structuredClone(v);
const params = (change = () => {}) => { const p = clone(TEST_ECONOMY); change(p); return p; };
const H = HOUR_MS;
const T0 = 1_800_000_000_000; // a fixed server time
const ID = '11111111-2222-4333-8444-555555555555';
const ID2 = '66666666-7777-4888-8999-aaaaaaaaaaaa';

// A settled Kingdom with the given changes to the empty state.
function kingdom(change = {}, clock = T0) {
  const e = emptyEconomy();
  return {
    plot: { x: 3, y: 4 }, claimedAt: 1,
    stock: { ...e.stock, ...(change.stock || {}) },
    levels: { ...e.levels, ...(change.levels || {}) },
    rem: { ...e.rem, ...(change.rem || {}) },
    clock, construction: change.construction ?? null, rev: change.rev ?? 0,
  };
}
const hero = (k, gold = 1000) => ({ gold, kingdom: k, loc: { zone: KINGDOM_ZONE_ID, x: 1, y: 1 }, battle: null });

// ------------------------------------------------------------------ the configuration (plan 2.1)
test('as shipped, the economy is closed: the switch off and every parameter unset', () => {
  assert.equal(SHIPPED_ECONOMY.on, false);
  assert.equal(economyOpen(), false);
  const problems = validateEconomy(SHIPPED_ECONOMY);
  assert.equal(problems.length, 9, problems.join('\n'));
  assert.ok(problems.every((x) => / is unset\.$/.test(x)));
});

test('the test economy is valid, and opens only with Kingdoms open and its switch on', () => {
  assert.deepEqual(validateEconomy(TEST_ECONOMY), []);
  assert.equal(economyOpen(TEST_ECONOMY, TEST_CONFIG), true);
  assert.equal(economyOpen(TEST_ECONOMY, SHIPPED_CONFIG), false, 'Kingdoms closed: closed');
  assert.equal(economyOpen({ ...clone(TEST_ECONOMY), on: false }, TEST_CONFIG), false, 'its switch off: closed');
});

test('the test economy applies only with both test switches and the local gateway', () => {
  const kong = 'http://kong:8000';
  assert.equal(testEconomyFrom('1', '1', kong), TEST_ECONOMY);
  assert.equal(testEconomyFrom(undefined, '1', kong), null, 'no economy switch: Kingdoms may open, the economy stays closed');
  assert.equal(testEconomyFrom('1', undefined, kong), null, 'no Kingdoms test configuration');
  assert.equal(testEconomyFrom('1', '1', 'https://janiqspmhkbsyemkknpv.supabase.co'), null, 'not the local gateway');
  assert.equal(testEconomyFrom('true', '1', kong), null);
});

test('a malformed or incomplete configuration keeps the economy closed: each kind of fault', () => {
  const faults = {
    'a parameter unset': (p) => { p.MATERIAL_CAP = null; },
    'a wrong type': (p) => { p.MATERIAL_CHANCE = '0.5'; },
    'a probability out of its domain': (p) => { p.MATERIAL_CHANCE = 1.5; },
    'a level table of the wrong length': (p) => { p.MATERIAL_AMOUNT = [null, 1, 2]; },
    'a fractional amount': (p) => { p.MATERIAL_AMOUNT = 1.5; },
    "'unlimited' where it isn't allowed": (p) => { p.MATERIAL_AMOUNT = UNLIMITED; },
    "MAX_BUILDING_LEVEL 'unlimited' without K-3's rule": (p) => { p.MAX_BUILDING_LEVEL = UNLIMITED; },
    'a fractional maximum level': (p) => { p.MAX_BUILDING_LEVEL = 2.5; },
    'a missing table row': (p) => { p.BUILD_COST.mine.pop(); },
    'a missing building': (p) => { delete p.BUILD_TIME.storehouse; },
    'index 0 used': (p) => { p.OUTPUT.mine[0] = 5; },
    'a cost missing a key': (p) => { delete p.BUILD_COST.farm[2].wood; },
    'a cost with an extra key': (p) => { p.BUILD_COST.farm[2].gems = 1; },
    'a negative cost': (p) => { p.BUILD_COST.farm[2].gold = -1; },
    'an unsafe output': (p) => { p.OUTPUT.mine[3] = 2 ** 53; },
    'a construction too long to schedule safely': (p) => { p.BUILD_TIME.mine[1] = MAX_BUILD_SECONDS + 1; },
    'a construction of no time': (p) => { p.BUILD_TIME.mine[1] = 0; },
    'a storage cap of 0': (p) => { p.STORAGE_CAP.ore[0] = 0; },
    'an unknown table entry': (p) => { p.OUTPUT.storehouse = [null, 1, 1, 1]; },
    'an unknown parameter': (p) => { p.MATERIAL_CHANCES = 1; },
    'a bad variant effect': (p) => { p.MATERIAL_VARIANT_EFFECT = 0.5; },
  };
  for (const [name, change] of Object.entries(faults)) {
    const p = params(change);
    const problems = validateEconomy(p);
    assert.ok(problems.length > 0, `${name}: reported`);
    assert.equal(economyOpen(p, TEST_CONFIG), false, `${name}: the economy stays closed`);
  }
});

test("'unlimited' is allowed for the material's cap and storage caps", () => {
  const p = params((x) => { x.MATERIAL_CAP = UNLIMITED; x.STORAGE_CAP.ore = [UNLIMITED, UNLIMITED, UNLIMITED, UNLIMITED]; });
  assert.deepEqual(validateEconomy(p), []);
});

test('Q4: the bootstrap check needs a first building payable from nothing, with the material obtainable and keepable', () => {
  const noEntry = params((p) => { for (const k of ['mine', 'farm', 'woodcutter']) p.BUILD_COST[k][1].ore = 5; });
  assert.match(validateEconomy(noEntry).join(), /can be built from nothing/, 'every first level needs a produced resource');
  const unkeepable = params((p) => { p.BUILD_COST.mine[1].material = 60; for (const k of ['farm', 'woodcutter']) p.BUILD_COST[k][1].ore = 5; });
  assert.match(validateEconomy(unkeepable).join(), /within its cap/, 'the material needed is above its cap');
  const unobtainable = params((p) => { p.MATERIAL_CHANCE = 0; for (const k of ['farm', 'woodcutter']) p.BUILD_COST[k][1].ore = 5; });
  assert.match(validateEconomy(unobtainable).join(), /obtainable/, 'the material never drops');
  const nothingMade = params((p) => { for (const k of ['mine', 'farm', 'woodcutter']) p.OUTPUT[k][1] = 0; });
  assert.match(validateEconomy(nothingMade).join(), /must produce something/, 'K2-ENG02: an affordable first building that makes nothing');
  const onlyMineMakes = params((p) => { p.OUTPUT.mine[1] = 0; for (const k of ['farm', 'woodcutter']) p.BUILD_COST[k][1].ore = 5; });
  assert.match(validateEconomy(onlyMineMakes).join(), /must produce something/, 'K2-ENG02: the only affordable one makes nothing');
  const goldOnly = params((p) => { p.MATERIAL_CHANCE = 0; p.BUILD_COST.mine[1].material = 0; });
  assert.deepEqual(validateEconomy(goldOnly), [], 'a first level costing only gold needs no material');
  const unlimitedCap = params((p) => { p.MATERIAL_CAP = UNLIMITED; p.BUILD_COST.mine[1].material = 10_000; });
  assert.deepEqual(validateEconomy(unlimitedCap), [], 'an unlimited cap keeps any amount');
});

// ------------------------------------------------------------------ the state (plan 2.2, Q3)
test('K2-ENG03: only a real K-1 Kingdom reads as empty; any other shape is refused', () => {
  for (const [name, k] of Object.entries({
    'an array': [{ x: 1, y: 1 }],
    'no plot': { claimedAt: 1 },
    'a plot as an array': { plot: [1, 1], claimedAt: 1 },
    'a fractional plot': { plot: { x: 1.5, y: 1 }, claimedAt: 1 },
    'a plot with an extra key': { plot: { x: 1, y: 1, z: 1 }, claimedAt: 1 },
    'a claim time that isn\'t a number': { plot: { x: 1, y: 1 }, claimedAt: '1' },
    'an unknown field': { plot: { x: 1, y: 1 }, claimedAt: 1, gold: 5 },
  })) {
    assert.ok(readEconomy(k).malformed, `${name}: refused`);
    const before = clone(k);
    assert.ok(settle(k, T0, TEST_ECONOMY).malformed, `${name}: not settled`);
    assert.deepEqual(k, before, `${name}: unchanged`);
  }
});

test('Q3: a K-1 Kingdom reads as empty; its first settlement starts its clock and owes nothing', () => {
  const k = { plot: { x: 2, y: 2 }, claimedAt: 5 };
  const read = readEconomy(k);
  assert.equal(read.fresh, true);
  assert.deepEqual(read.state, emptyEconomy());
  const r = settle(k, T0, TEST_ECONOMY);
  assert.deepEqual(r.produced, { ore: 0, food: 0, wood: 0 });
  assert.equal(k.clock, T0);
  assert.deepEqual(readEconomy(k).state, { ...emptyEconomy(), clock: T0 });
  assert.deepEqual(k.plot, { x: 2, y: 2 }, "K-1's fields are kept");
});

test('Q3: a partial or malformed K-2 state is refused, never repaired', () => {
  setEconomyConfig(TEST_ECONOMY); // the configured maximum level is what makes a level too high
  const cases = {
    'only some economic fields': (k) => { delete k.rem; delete k.rev; },
    'a negative stock': (k) => { k.stock.ore = -1; },
    'a fractional stock': (k) => { k.stock.food = 1.5; },
    'a stock with an extra key': (k) => { k.stock.gold = 1; },
    'a remainder of an hour or more': (k) => { k.rem.ore = H; },
    'a level above the maximum': (k) => { k.levels.mine = 4; },
    'a clock that isn\'t a number': (k) => { k.clock = String(T0); },
    'a negative revision': (k) => { k.rev = -1; },
    'a construction for the wrong level': (k) => { k.construction = { id: ID, building: 'mine', toLevel: 3, startedAt: T0, finishAt: T0 + 1, paid: { gold: 1, ore: 0, food: 0, wood: 0, material: 0 } }; },
    'a construction with a bad id': (k) => { k.construction = { id: 'x', building: 'mine', toLevel: 1, startedAt: T0, finishAt: T0 + 1, paid: { gold: 1, ore: 0, food: 0, wood: 0, material: 0 } }; },
    'a construction finishing before it started': (k) => { k.construction = { id: ID, building: 'mine', toLevel: 1, startedAt: T0, finishAt: T0 - 1, paid: { gold: 1, ore: 0, food: 0, wood: 0, material: 0 } }; },
    'a construction without what was paid': (k) => { k.construction = { id: ID, building: 'mine', toLevel: 1, startedAt: T0, finishAt: T0 + 1 }; },
    // K2-ENG03: against the settled clock, and of no duration.
    'a construction started after the settled clock': (k) => { k.construction = { id: ID, building: 'farm', toLevel: 1, startedAt: T0 + 1, finishAt: T0 + 9, paid: { gold: 1, ore: 0, food: 0, wood: 0, material: 0 } }; },
    'a construction due at the settled clock, still pending': (k) => { k.construction = { id: ID, building: 'farm', toLevel: 1, startedAt: T0 - 9, finishAt: T0, paid: { gold: 1, ore: 0, food: 0, wood: 0, material: 0 } }; },
    'a construction due before the settled clock, still pending': (k) => { k.construction = { id: ID, building: 'farm', toLevel: 1, startedAt: T0 - 9, finishAt: T0 - 1, paid: { gold: 1, ore: 0, food: 0, wood: 0, material: 0 } }; },
    'a construction of no duration': (k) => { k.construction = { id: ID, building: 'farm', toLevel: 1, startedAt: T0, finishAt: T0, paid: { gold: 1, ore: 0, food: 0, wood: 0, material: 0 } }; },
    // K2-ENG04: no room for the construction's finish to raise the revision.
    'a construction pending at the last revision': (k) => { k.rev = Number.MAX_SAFE_INTEGER; k.construction = { id: ID, building: 'farm', toLevel: 1, startedAt: T0, finishAt: T0 + 9, paid: { gold: 1, ore: 0, food: 0, wood: 0, material: 0 } }; },
    // K2-ENG03: an ownership structure that isn't K-1's.
    'a plot that isn\'t a plot': (k) => { k.plot = [3, 4]; },
    'a plot off the map': (k) => { k.plot = { x: 0, y: 4 }; },
    'no claim time': (k) => { delete k.claimedAt; },
    'an unknown field': (k) => { k.extra = 1; },
  };
  for (const [name, change] of Object.entries(cases)) {
    const k = kingdom({ stock: { ore: 10 }, levels: { mine: 1 } });
    change(k);
    const before = clone(k);
    assert.ok(readEconomy(k, TEST_ECONOMY.MAX_BUILDING_LEVEL).malformed, `${name}: malformed`);
    assert.ok(settle(k, T0 + H, TEST_ECONOMY).malformed, `${name}: settlement refuses it`);
    assert.deepEqual(k, before, `${name}: and changes nothing`);
    const char = hero(k);
    assert.throws(() => startConstruction(char, { building: 'farm', fromLevel: 0, rev: 0 }, T0, TEST_ECONOMY, ID2), (e) => e.message === KINGDOM_MALFORMED, `${name}: no start`);
    assert.throws(() => releaseKingdom(char, TEST_CONFIG), (e) => e.message === KINGDOM_MALFORMED, `${name}: no release`);
    assert.deepEqual(char.kingdom, before, `${name}: still unchanged`);
  }
});

// ------------------------------------------------------------------ settlement (scope 5.9)
const tenAnHour = params((p) => { p.OUTPUT.mine[1] = 10; p.STORAGE_CAP.ore[0] = 100; });

test("scope 5.9's example: 10 ore an hour, a cap of 100, 100 hours give 100; spending 50 leaves 50, and an hour later 60", () => {
  const k = kingdom({ levels: { mine: 1 } });
  const r = settle(k, T0 + 100 * H, tenAnHour);
  assert.equal(k.stock.ore, 100);
  assert.equal(r.produced.ore, 100);
  assert.equal(k.rem.ore, 0, 'time at the cap isn\'t banked');
  k.stock.ore -= 50;
  settle(k, T0 + 101 * H, tenAnHour);
  assert.equal(k.stock.ore, 60, 'the other 900 never appear');
});

test('production keeps an exact whole-number remainder', () => {
  const p = params((x) => { x.OUTPUT.mine[1] = 1; });
  const k = kingdom({ levels: { mine: 1 } });
  settle(k, T0 + H / 2, p);
  assert.equal(k.stock.ore, 0);
  assert.equal(k.rem.ore, H / 2);
  settle(k, T0 + H, p);
  assert.equal(k.stock.ore, 1);
  assert.equal(k.rem.ore, 0);
});

test('production depends only on the server time it is given', () => {
  const a = kingdom({ levels: { mine: 1 } });
  const b = clone(a);
  settle(a, T0 + 3 * H, TEST_ECONOMY);
  settle(b, T0 + 3 * H, TEST_ECONOMY);
  assert.deepEqual(a, b);
});

test('across a construction\'s finish: the old output before it, the new after; the revision rises once', () => {
  const p = params((x) => { x.OUTPUT.mine[1] = 10; x.OUTPUT.mine[2] = 100; x.STORAGE_CAP.ore = [10_000, 10_000, 10_000, 10_000]; });
  const finishAt = T0 + H;
  const k = kingdom({ levels: { mine: 1 }, rev: 3, construction: { id: ID, building: 'mine', toLevel: 2, startedAt: T0 - H, finishAt, paid: { gold: 1, ore: 0, food: 0, wood: 0, material: 0 } } });
  const r = settle(k, T0 + 2 * H, p);
  assert.equal(r.finished, true);
  assert.equal(k.stock.ore, 10 + 100, 'one hour at level 1, then one at level 2');
  assert.equal(k.levels.mine, 2);
  assert.equal(k.construction, null);
  assert.equal(k.rev, 4);
  settle(k, T0 + 3 * H, p);
  assert.equal(k.rev, 4, 'a finish happens once');
  assert.equal(k.stock.ore, 210);
});

test('a storehouse raises the caps only from its finish', () => {
  const p = params((x) => { x.OUTPUT.mine[1] = 100; x.STORAGE_CAP.ore = [50, 500, 500, 500]; });
  const k = kingdom({ levels: { mine: 1 }, construction: { id: ID, building: 'storehouse', toLevel: 1, startedAt: T0, finishAt: T0 + H, paid: { gold: 1, ore: 0, food: 0, wood: 0, material: 0 } } });
  settle(k, T0 + 2 * H, p);
  assert.equal(k.stock.ore, 50 + 100, 'capped at 50 for the first hour (nothing banked), then 100 more under the new cap');
});

test('Q6: a request whose time is at or before the clock changes nothing', () => {
  const k = kingdom({ levels: { mine: 1 }, stock: { ore: 5 } });
  const before = clone(k);
  assert.deepEqual(settle(k, T0, TEST_ECONOMY).produced, { ore: 0, food: 0, wood: 0 });
  assert.deepEqual(settle(k, T0 - 10 * H, TEST_ECONOMY).produced, { ore: 0, food: 0, wood: 0 });
  assert.deepEqual(k, before, 'nothing, not even the clock, goes back');
});

test('a stock above its cap (after a refund or a correction) is kept, and doesn\'t accrue until it\'s below', () => {
  const k = kingdom({ levels: { mine: 1 }, stock: { ore: 150 }, rem: { ore: 99 } });
  settle(k, T0 + 10 * H, tenAnHour);
  assert.equal(k.stock.ore, 150);
  assert.equal(k.rem.ore, 0);
  k.stock.ore = 90;
  settle(k, T0 + 11 * H, tenAnHour);
  assert.equal(k.stock.ore, 100);
});

test('Q2: a huge output over a long interval is exact, and nothing stored passes the safe range', () => {
  const out = 123_456_789_012_345;
  const dt = 7_777_777;
  const p = params((x) => { x.OUTPUT.mine[1] = out; x.STORAGE_CAP.ore = [UNLIMITED, UNLIMITED, UNLIMITED, UNLIMITED]; });
  const k = kingdom({ levels: { mine: 1 } });
  settle(k, T0 + dt, p);
  const n = BigInt(out) * BigInt(dt);
  assert.equal(BigInt(k.stock.ore), n / BigInt(H), 'exact, as a BigInt reference');
  assert.equal(BigInt(k.rem.ore), n % BigInt(H));
  // Ten years more at that rate: the stock stops at the largest safe integer, the ceiling of 'unlimited'.
  settle(k, T0 + dt + 10 * 365 * 24 * H, p);
  assert.equal(k.stock.ore, Number.MAX_SAFE_INTEGER);
  assert.equal(k.rem.ore, 0);
  const round = JSON.parse(JSON.stringify(k));
  assert.deepEqual(round, k, 'no BigInt is stored: the state survives JSON');
  for (const v of [...Object.values(k.stock), ...Object.values(k.rem), k.clock]) assert.ok(Number.isSafeInteger(v));
});

// The property test (scope 5.9): settling through any splits of an interval gives exactly the state
// of settling straight to its end, with and without caps, 'unlimited', and a construction's finish.
function prng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
test('path independence: 600 random splits, with caps, unlimited caps and constructions finishing', () => {
  const rng = prng(20261129);
  const int = (lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
  for (let trial = 0; trial < 600; trial++) {
    const unlimited = trial % 3 === 0;
    const p = params((x) => {
      x.OUTPUT.mine = [null, int(0, 50_000), int(0, 500_000), int(0, 5_000_000)];
      x.OUTPUT.farm = [null, int(0, 9000), int(0, 90_000), int(0, 900_000)];
      x.OUTPUT.woodcutter = [null, int(0, 3), int(0, 30), int(0, 300)];
      if (unlimited) x.STORAGE_CAP.ore = [UNLIMITED, UNLIMITED, UNLIMITED, UNLIMITED];
      else x.STORAGE_CAP.ore = [int(1, 500), int(500, 2000), int(2000, 9000), int(9000, 99_999)];
      x.STORAGE_CAP.food = [int(1, 300), int(300, 3000), int(3000, 30_000), int(30_000, 300_000)];
    });
    const span = int(1, 500 * H);
    const levels = { mine: int(0, 2), farm: int(0, 2), woodcutter: int(0, 2), storehouse: int(0, 2) };
    let construction = null;
    if (rng() < 0.6) {
      const building = ['mine', 'farm', 'woodcutter', 'storehouse'][int(0, 3)];
      const finishAt = T0 + int(1, span + 10 * H);
      construction = { id: ID, building, toLevel: levels[building] + 1, startedAt: T0 - 1, finishAt, paid: { gold: 1, ore: 0, food: 0, wood: 0, material: 0 } };
    }
    const start = kingdom({ levels, construction, stock: { ore: int(0, 300), food: int(0, 300), wood: int(0, 3) }, rem: { ore: int(0, H - 1), food: int(0, H - 1), wood: int(0, H - 1) } });
    const direct = clone(start);
    settle(direct, T0 + span, p);
    const stepped = clone(start);
    const cuts = Array.from({ length: int(1, 8) }, () => T0 + int(0, span)).sort((a, b) => a - b);
    if (construction && construction.finishAt <= T0 + span && rng() < 0.5) cuts.push(construction.finishAt); // a split exactly at the finish
    for (const t of [...cuts, T0 + span].sort((a, b) => a - b)) settle(stepped, t, p);
    assert.deepEqual(stepped, direct, `trial ${trial}: splits ${cuts.map((c) => c - T0).join(', ')}`);
  }
});

test('the admin projection settles a copy, and never the Kingdom itself', () => {
  const k = kingdom({ levels: { mine: 1 } });
  const before = clone(k);
  const proj = projectEconomy(k, T0 + 60_000, TEST_ECONOMY); // the test mine makes 1 ore a second
  assert.equal(proj.state.stock.ore, 60);
  assert.equal(proj.at, T0 + 60_000);
  assert.deepEqual(k, before);
});

// ------------------------------------------------------------------ construction (plan 2.3)
test('Q1: a start pays from the stock and carried gold, and finishes BUILD_TIME seconds later, in milliseconds', () => {
  const k = kingdom({ stock: { material: 5 } });
  const char = hero(k, 1000);
  const { paid } = startConstruction(char, { building: 'mine', fromLevel: 0, rev: 0 }, T0, TEST_ECONOMY, ID);
  assert.deepEqual(paid, TEST_ECONOMY.BUILD_COST.mine[1]);
  assert.equal(char.gold, 1000 - 50);
  assert.equal(k.stock.material, 5 - 2);
  assert.deepEqual(k.construction, { id: ID, building: 'mine', toLevel: 1, startedAt: T0, finishAt: T0 + 60 * 1000, paid: TEST_ECONOMY.BUILD_COST.mine[1] });
  assert.equal(k.rev, 1);
  assert.equal(k.levels.mine, 0, 'the new level applies when it finishes');
});

test('a start is refused, changing nothing, for each reason (plan 2.3)', () => {
  const cases = [
    ['an unknown building', { building: 'castle', fromLevel: 0, rev: 0 }, {}, /Choose a building/],
    ['a revision it didn\'t see', { building: 'mine', fromLevel: 0, rev: 7 }, {}, /changed since you looked/],
    ['a level it didn\'t see', { building: 'mine', fromLevel: 1, rev: 0 }, {}, /changed since you looked/],
    ['the highest level', { building: 'mine', fromLevel: 3, rev: 0 }, { levels: { mine: 3 } }, /highest level/],
    ['not enough of a resource', { building: 'farm', fromLevel: 0, rev: 0 }, {}, /You need 10 Ore/],
    ['not enough gold', { building: 'mine', fromLevel: 0, rev: 0 }, { gold: 10 }, /You need 50 gold/],
  ];
  for (const [name, args, setup, msg] of cases) {
    const k = kingdom({ stock: { material: 5 }, levels: setup.levels || {} });
    const char = hero(k, setup.gold ?? 1000);
    const before = clone(char);
    assert.throws(() => startConstruction(char, args, T0, TEST_ECONOMY, ID), (e) => e instanceof KingdomRefusal && msg.test(e.message), name);
    assert.deepEqual(char, before, `${name}: nothing changed`);
  }
  const k = kingdom({ stock: { material: 5 }, construction: { id: ID, building: 'farm', toLevel: 1, startedAt: T0, finishAt: T0 + 9, paid: { gold: 1, ore: 0, food: 0, wood: 0, material: 0 } } });
  assert.throws(() => startConstruction(hero(k), { building: 'mine', fromLevel: 0, rev: 0 }, T0, TEST_ECONOMY, ID2), /already under way/);
});

test('a doubled start starts once and charges once', () => {
  const k = kingdom({ stock: { material: 10 } });
  const char = hero(k, 1000);
  const args = { building: 'mine', fromLevel: 0, rev: 0 };
  startConstruction(char, args, T0, TEST_ECONOMY, ID);
  assert.throws(() => startConstruction(char, args, T0, TEST_ECONOMY, ID2), (e) => e.reason === 'kingdom_changed');
  assert.equal(char.gold, 950);
  assert.equal(k.stock.material, 8);
  assert.equal(k.construction.id, ID);
});

test('K2-ENG04: the revision never passes the safe range; a start without room for it is refused, changing nothing', () => {
  const MAX = Number.MAX_SAFE_INTEGER;
  // No room for the start and the finish: refused, nothing charged.
  for (const rev of [MAX, MAX - 1]) {
    const char = hero(kingdom({ stock: { material: 5 }, rev }), 1000);
    const before = clone(char);
    assert.throws(() => startConstruction(char, { building: 'mine', fromLevel: 0, rev }, T0, TEST_ECONOMY, ID), (e) => e.message === KINGDOM_MALFORMED);
    assert.deepEqual(char, before, `rev ${rev}: nothing charged or changed`);
  }
  // Room for both: the start, then the finish, end exactly at the largest safe integer.
  const k = kingdom({ stock: { material: 5 }, rev: MAX - 2 });
  const char = hero(k, 1000);
  startConstruction(char, { building: 'mine', fromLevel: 0, rev: MAX - 2 }, T0, TEST_ECONOMY, ID);
  assert.equal(k.rev, MAX - 1);
  assert.equal(readEconomy(k, 3).malformed, undefined, 'still well formed');
  settle(k, k.construction.finishAt, TEST_ECONOMY);
  assert.equal(k.rev, MAX);
  assert.ok(Number.isSafeInteger(k.rev));
  // Or the cancel, likewise.
  const k2 = kingdom({ stock: { material: 5 }, rev: MAX - 2 });
  const c2 = hero(k2, 1000);
  startConstruction(c2, { building: 'mine', fromLevel: 0, rev: MAX - 2 }, T0, TEST_ECONOMY, ID);
  cancelConstruction(c2, { constructionId: ID }, T0 + 1, TEST_ECONOMY);
  assert.equal(k2.rev, MAX);
  assert.deepEqual([c2.gold, k2.stock.material], [1000, 5]);
});

test('K2-B02a: a delayed duplicate of a start, after that construction was cancelled, is refused and charges nothing', () => {
  const k = kingdom({ stock: { material: 10 } });
  const char = hero(k, 1000);
  const confirmed = { building: 'mine', fromLevel: 0, rev: 0 };
  startConstruction(char, confirmed, T0, TEST_ECONOMY, ID);
  cancelConstruction(char, { constructionId: ID }, T0 + 1000, TEST_ECONOMY);
  assert.equal(char.gold, 1000);
  assert.equal(k.levels.mine, 0);
  assert.equal(k.rev, 2, 'the start and the cancel each raised the revision');
  assert.throws(() => startConstruction(char, confirmed, T0 + 2000, TEST_ECONOMY, ID2), (e) => e.reason === 'kingdom_changed');
  assert.equal(char.gold, 1000, 'nothing charged');
  assert.equal(k.construction, null);
});

test('a cancel refunds exactly what was paid, once; a doubled or stale cancel is refused', () => {
  const k = kingdom({ stock: { ore: 30, wood: 20, material: 9 }, levels: { mine: 1 } });
  const char = hero(k, 500);
  startConstruction(char, { building: 'mine', fromLevel: 1, rev: 0 }, T0, TEST_ECONOMY, ID);
  assert.deepEqual([char.gold, k.stock.ore, k.stock.wood, k.stock.material], [400, 10, 10, 5]);
  assert.throws(() => cancelConstruction(char, { constructionId: ID2 }, T0 + 1, TEST_ECONOMY), (e) => e.reason === 'kingdom_changed', 'another construction\'s id');
  const { refunded } = cancelConstruction(char, { constructionId: ID }, T0 + 1, TEST_ECONOMY);
  assert.deepEqual(refunded, TEST_ECONOMY.BUILD_COST.mine[2]);
  assert.deepEqual([char.gold, k.stock.ore, k.stock.wood, k.stock.material], [500, 30, 20, 9]);
  assert.throws(() => cancelConstruction(char, { constructionId: ID }, T0 + 2, TEST_ECONOMY), (e) => e.reason === 'kingdom_changed', 'a doubled cancel');
  assert.equal(char.gold, 500, 'refunded once');
});

test('a cancel at or after the finish time is refused: settled first, the construction has finished', () => {
  const k = kingdom({ stock: { material: 5 } });
  const char = hero(k, 1000);
  startConstruction(char, { building: 'mine', fromLevel: 0, rev: 0 }, T0, TEST_ECONOMY, ID);
  const finishAt = k.construction.finishAt;
  const justBefore = clone(char);
  settle(justBefore.kingdom, finishAt - 1, TEST_ECONOMY);
  cancelConstruction(justBefore, { constructionId: ID }, finishAt - 1, TEST_ECONOMY); // one millisecond before: refunded
  assert.equal(justBefore.gold, 1000);
  settle(k, finishAt, TEST_ECONOMY);
  assert.equal(k.levels.mine, 1, 'at exactly the finish time it has finished');
  assert.throws(() => cancelConstruction(char, { constructionId: ID }, finishAt, TEST_ECONOMY), (e) => e.reason === 'kingdom_changed');
  assert.equal(char.gold, 950);
});

test('Q6: under a clock that runs back, a start and a cancel apply at the stored clock, never earlier', () => {
  const k = kingdom({ stock: { material: 5 } }, T0);
  const char = hero(k, 1000);
  settle(k, T0 - 5000, TEST_ECONOMY);
  startConstruction(char, { building: 'mine', fromLevel: 0, rev: 0 }, T0 - 5000, TEST_ECONOMY, ID);
  assert.equal(k.construction.startedAt, T0, 'started at the clock, not 5 seconds before it');
  assert.equal(k.construction.finishAt, T0 + 60_000);
  // A cancel whose request time is before the clock applies at the clock: the construction is still
  // under way there, so it is cancelled, refunded once, and the revision rises.
  const k2 = kingdom({ construction: { id: ID, building: 'mine', toLevel: 1, startedAt: T0 - 60_000, finishAt: T0 + 10_000, paid: { gold: 50, ore: 0, food: 0, wood: 0, material: 2 } }, rev: 4 }, T0);
  const c2 = hero(k2, 100);
  settle(k2, T0 - 5000, TEST_ECONOMY);
  cancelConstruction(c2, { constructionId: ID }, T0 - 5000, TEST_ECONOMY);
  assert.deepEqual([c2.gold, k2.stock.material, k2.construction, k2.rev, k2.clock], [150, 2, null, 5, T0]);
});

test('a refund that would take a total past the safe range is refused, changing nothing', () => {
  const k = kingdom({ stock: { material: 5 } });
  const char = hero(k, 1000);
  startConstruction(char, { building: 'mine', fromLevel: 0, rev: 0 }, T0, TEST_ECONOMY, ID);
  char.gold = Number.MAX_SAFE_INTEGER - 10;
  const before = clone(char);
  assert.throws(() => cancelConstruction(char, { constructionId: ID }, T0 + 1, TEST_ECONOMY), /past what can be stored/);
  assert.deepEqual(char, before);
});

test('release is refused while a construction is under way, and otherwise returns the stock given up', () => {
  setKingdomConfig(TEST_CONFIG);
  const k = kingdom({ stock: { ore: 7, material: 5 } });
  const char = hero(k, 1000);
  startConstruction(char, { building: 'mine', fromLevel: 0, rev: 0 }, T0, TEST_ECONOMY, ID);
  assert.throws(() => releaseKingdom(char, TEST_CONFIG), /construction is under way/);
  assert.ok(char.kingdom, 'kept');
  cancelConstruction(char, { constructionId: ID }, T0 + 1, TEST_ECONOMY);
  assert.deepEqual(releaseKingdom(char, TEST_CONFIG).forfeited, { ore: 7, food: 0, wood: 0, material: 5 });
  assert.equal(char.kingdom, undefined);
  // A K-1 Kingdom gives up nothing.
  const k1 = { gold: 1, kingdom: { plot: { x: 1, y: 2 }, claimedAt: 1 }, loc: { zone: KINGDOM_ZONE_ID, x: 1, y: 1 }, battle: null };
  assert.deepEqual(releaseKingdom(k1, TEST_CONFIG).forfeited, emptyEconomy().stock);
});

test('starting and cancelling need Kingdoms and the economy open, the Kingdom Zone, no fight, and a Kingdom', () => {
  const char = hero(kingdom());
  assert.throws(() => economyReady(char, SHIPPED_CONFIG, TEST_ECONOMY), /Kingdoms aren’t open/);
  assert.throws(() => economyReady(char, TEST_CONFIG, SHIPPED_ECONOMY), /economy isn’t open/);
  assert.throws(() => economyReady({ ...char, loc: { zone: 'overworld', x: 4, y: 4 } }, TEST_CONFIG, TEST_ECONOMY), /Travel to the Kingdom Lands/);
  assert.throws(() => economyReady({ ...char, battle: { over: null } }, TEST_CONFIG, TEST_ECONOMY), /middle of a fight/);
  assert.throws(() => economyReady({ ...char, kingdom: undefined }, TEST_CONFIG, TEST_ECONOMY), /don’t have a Kingdom/);
  economyReady(char, TEST_CONFIG, TEST_ECONOMY);
});

// ------------------------------------------------------------------ the material (plan 2.4)
test('Q5: a material drop adds up to the cap, and never reduces a stock already above it', () => {
  const p = TEST_ECONOMY; // a cap of 50
  const k = kingdom({ stock: { material: 49 } });
  assert.deepEqual(addMaterial(k, 2, p), { added: 1, full: true });
  assert.equal(k.stock.material, 50);
  assert.deepEqual(addMaterial(k, 2, p), { added: 0, full: true });
  const over = kingdom({ stock: { material: 80 } });
  assert.deepEqual(addMaterial(over, 2, p), { added: 0, full: true });
  assert.equal(over.stock.material, 80, 'unchanged');
});

// A fight to a victory, with a counting random source: every draw is recorded.
function counting(seed) {
  const r = prng(seed);
  const draws = [];
  const rng = () => { const v = r(); draws.push(v); return v; };
  return { rng, draws };
}
function fightToVictory(char, seed, variant = null) {
  const { rng, draws } = counting(seed);
  char.battle = { monsterId: 'ashford:field-rat', variant, hp: 1, maxHp: 1, turn: 0, over: null, log: [], masteryUps: {} };
  for (let i = 0; i < 50 && !char.battle.over; i++) { char.hp = 10_000; battleAction(char, 'melee', rng); }
  assert.equal(char.battle.over, 'victory');
  return draws.length;
}
const fighter = (withKingdom) => {
  const c = createCharacter('Tester', 'human', T0);
  c.loc = { zone: 'ashford', x: 1, y: 1 };
  if (withKingdom) c.kingdom = kingdom();
  return c;
};
const loot = (c) => ({ gold: c.gold, gems: c.gems, inv: c.inventory.map((i) => i.base), xp: c.xp, rewards: { ...c.battle.rewards, material: undefined } });

test("non-owners' loot is draw for draw the same with the economy closed and open; so is an owner's while closed", () => {
  for (const seed of [1, 2, 3, 42, 777, 9001]) {
    const closed = fighter(false);
    const nClosed = fightToVictory(closed, seed);
    setKingdomConfig(TEST_CONFIG); setEconomyConfig(TEST_ECONOMY);
    const open = fighter(false);
    const nOpen = fightToVictory(open, seed);
    assert.equal(nOpen, nClosed, `seed ${seed}: no extra random number for a non-owner`);
    assert.deepEqual(loot(open), loot(closed), `seed ${seed}: identical loot`);
    setEconomyConfig(null);
    const owner = fighter(true);
    assert.equal(fightToVictory(owner, seed), nClosed, `seed ${seed}: an owner while the economy is closed rolls nothing more`);
    assert.equal(owner.kingdom.stock.material, 0);
    setKingdomConfig(null);
  }
});

test("owners' gem and relic chances are unchanged: the material is one further, independent draw", () => {
  for (const seed of [1, 2, 3, 42, 777, 9001]) {
    const plain = fighter(false);
    const n = fightToVictory(plain, seed);
    setKingdomConfig(TEST_CONFIG); setEconomyConfig(TEST_ECONOMY);
    const owner = fighter(true);
    assert.equal(fightToVictory(owner, seed), n + 1, `seed ${seed}: one draw more`);
    assert.deepEqual(loot(owner), loot(plain), `seed ${seed}: the same gold, gem, relic and XP`);
    assert.equal(owner.kingdom.stock.material, 2, 'the test economy\'s material always drops, 2 at a time');
    assert.equal(owner.battle.rewards.material, 2);
    assert.ok(owner.battle.log.some((l) => l.text === 'You gathered 2 Essence.'));
    setKingdomConfig(null); setEconomyConfig(null);
  }
});

test('a variant raises the material chance by its drop factor; the multiplier scales it', () => {
  setKingdomConfig(TEST_CONFIG);
  setEconomyConfig(params((p) => { p.MATERIAL_CHANCE = 0.05; }));
  // The material's draw is the last of the kill: give it 0.3, above 0.05 but below 0.05 x 10.
  const lastDraw = (char, variant) => {
    char.battle = { monsterId: 'ashford:field-rat', variant, hp: 1, maxHp: 1, turn: 0, over: null, log: [], masteryUps: {} };
    let calls = 0;
    const rng = () => { calls++; return calls === 1 ? 0 : 0.3; }; // the first draw hits; every other is 0.3
    char.hp = 10_000;
    battleAction(char, 'melee', rng);
    assert.equal(char.battle.over, 'victory');
    return char.kingdom.stock.material;
  };
  assert.equal(lastDraw(fighter(true), null), 0, 'a plain monster: 0.3 is above 0.05');
  assert.equal(lastDraw(fighter(true), 'fortunate'), 2, 'Fortunate (drop 10): 0.3 is below 0.5');
  setWorld({ base: { materials: 10 } });
  assert.equal(lastDraw(fighter(true), null), 2, 'the materials multiplier at 10: 0.3 is below 0.5');
});

test('a kill at the material\'s cap adds nothing and says the storage is full', () => {
  setKingdomConfig(TEST_CONFIG); setEconomyConfig(TEST_ECONOMY);
  const owner = fighter(true);
  owner.kingdom.stock.material = 50;
  fightToVictory(owner, 5);
  assert.equal(owner.kingdom.stock.material, 50);
  assert.equal(owner.battle.rewards.material, undefined);
  assert.ok(owner.battle.log.some((l) => /storage is full/.test(l.text)));
});

test('hunts give no materials', () => {
  setKingdomConfig(TEST_CONFIG); setEconomyConfig(TEST_ECONOMY);
  const owner = fighter(true);
  const hunt = { id: 'h1', zone: 'ashford', name: 'Old Tusk', level: 3, hp: 1, max_hp: 1, ends_at: new Date(T0 + H).toISOString() };
  startHuntBattle(owner, hunt);
  const logBefore = owner.battle.log.length;
  const r = prng(3);
  let exchanges = 0;
  for (let i = 0; i < 20; i++) { owner.hp = 10_000; try { huntExchange(owner, hunt, 'melee', r); exchanges++; } catch { break; } }
  assert.ok(exchanges >= 1 && owner.battle.log.length > logBefore, `the hunt's exchanges ran (${exchanges})`);
  assert.equal(owner.kingdom.stock.material, 0);
});

test('without a settled, well-formed Kingdom, no material is rolled', () => {
  setKingdomConfig(TEST_CONFIG); setEconomyConfig(TEST_ECONOMY);
  const plain = fighter(false);
  const n = fightToVictory(plain, 11);
  const unsettled = fighter(false);
  unsettled.kingdom = { plot: { x: 1, y: 1 }, claimedAt: 1 };
  assert.equal(fightToVictory(unsettled, 11), n, 'a K-1 Kingdom not yet settled: no draw');
  const bad = fighter(true);
  bad.kingdom.stock.ore = -1;
  assert.equal(fightToVictory(bad, 11), n, 'a malformed one: no draw');
  assert.deepEqual(economyConfig(), TEST_ECONOMY);
});

// The same fights in the engine before K2-2 (main at 83215b6), recorded: the number of random draws
// and the loot. A baseline independent of this change's code, so an extra draw common to every run of
// it would still be seen.
const BEFORE_K2_2 = {
  1: { draws: 7, gold: 35, xp: 10 }, 2: { draws: 12, gold: 30, xp: 10 }, 3: { draws: 7, gold: 34, xp: 10 },
  42: { draws: 7, gold: 31, xp: 10 }, 777: { draws: 7, gold: 33, xp: 10 }, 9001: { draws: 12, gold: 35, xp: 10 },
};
test("non-owners' fights match the engine before K2-2 draw for draw, with the economy closed and open", () => {
  for (const open of [false, true]) {
    if (open) { setKingdomConfig(TEST_CONFIG); setEconomyConfig(TEST_ECONOMY); }
    for (const [seed, want] of Object.entries(BEFORE_K2_2)) {
      const c = fighter(false);
      const draws = fightToVictory(c, Number(seed));
      assert.deepEqual({ draws, gold: c.gold, xp: c.xp }, want, `seed ${seed}, economy ${open ? 'open' : 'closed'}`);
      assert.deepEqual([c.gems, c.inventory.map((i) => i.base)], [{}, ['sword_1', 'body_1']]);
    }
  }
});

// ------------------------------------------------------------------ K2-ENG01: a materials multiplier of 0
test('K2-ENG01: a materials multiplier of 0 means 0, in the base settings and in events; the others read 0 as 1, as before', async () => {
  const { mult } = await import('../public/js/engine/world-config.js');
  const soon = new Date(Date.now() + H).toISOString();
  setWorld({ base: { materials: 0 } });
  assert.equal(mult('materials'), 0, 'base 0');
  setWorld({ base: { materials: 0.5 }, events: [{ until: soon, materials: 0 }] });
  assert.equal(mult('materials'), 0, 'an event of 0');
  setWorld({ base: { materials: 2 }, events: [{ until: soon, materials: 0.5 }] });
  assert.equal(mult('materials'), 1, '2 x 0.5');
  for (const missing of [undefined, null, '', 'x']) {
    setWorld({ base: { materials: missing } });
    assert.equal(mult('materials'), 1, `${JSON.stringify(missing)} reads as 1`);
  }
  setWorld({ base: { xp: 0, gold: 0, drop: 0, elite: 0, mastery: 0 } });
  for (const k of ['xp', 'gold', 'drop', 'elite', 'mastery']) assert.equal(mult(k), 1, `${k}: 0 still reads as 1 (unchanged; tracked separately)`);
});

test('K2-ENG01: with the materials multiplier at 0, an owner\'s kill drops no material', () => {
  setKingdomConfig(TEST_CONFIG); setEconomyConfig(TEST_ECONOMY); // a chance of 1
  setWorld({ base: { materials: 0 } });
  for (const seed of [1, 2, 3]) {
    const owner = fighter(true);
    fightToVictory(owner, seed);
    assert.equal(owner.kingdom.stock.material, 0, `seed ${seed}`);
    assert.equal(owner.battle.rewards.material, undefined);
  }
  setWorld({ base: { materials: 1 }, events: [{ until: new Date(Date.now() + H).toISOString(), materials: 0 }] });
  const owner = fighter(true);
  fightToVictory(owner, 4);
  assert.equal(owner.kingdom.stock.material, 0, 'an event of 0 too');
});
