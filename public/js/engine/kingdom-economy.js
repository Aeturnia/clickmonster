// Kingdoms K-2: settlement and construction (#84; docs/kingdoms-k2-plan.md 2.2, 2.3;
// docs/kingdoms-scope.md 5.8, 5.9). Shared by the browser and the edge functions; the server is
// authoritative. Every function here works on a hero's data.kingdom, at one server time `now`.
//
// The state, added to K-1's { plot, claimedAt }:
//   stock         { ore, food, wood, material }: whole numbers
//   levels        { mine, farm, woodcutter, storehouse }: from 0
//   rem           { ore, food, wood }: the production remainders, each 0 to HOUR_MS - 1
//   clock         server milliseconds, settled up to
//   construction  null, or { id, building, toLevel, startedAt, finishAt, paid: { gold, ore, food, wood, material } }
//   rev           the construction revision: rises by 1 on each start, cancel and finish (K2-B02a)
//
// A Kingdom with none of these (any K-1 claim) is empty: no stock, every level 0. A Kingdom with some
// but not all of them, or any of them malformed, is refused, never repaired (Q3).
import {
  BUILDINGS, PRODUCES, PRODUCED, RESOURCES, COST_KEYS, HOUR_MS, RESOURCE_NAME, storageCap,
} from '../data/kingdom-economy.js';
import { KINGDOM_SIZE } from '../data/kingdoms.js';

export const ECONOMY_KEYS = Object.freeze(['stock', 'levels', 'rem', 'clock', 'construction', 'rev']);
export const ECONOMY_CLOSED = 'The Kingdom’s economy isn’t open yet.';
export const KINGDOM_MALFORMED = 'This Kingdom’s records need a staff member’s attention, so nothing was changed.';

// A refusal the client acts on by its reason (plan 2.7): `kingdom_changed` reloads and asks again.
export class KingdomRefusal extends Error {
  constructor(message, reason = null) { super(message); this.reason = reason; }
}

const isWhole = (v) => Number.isSafeInteger(v) && v >= 0;
const exactKeys = (o, keys) => !!o && typeof o === 'object' && !Array.isArray(o)
  && Object.keys(o).length === keys.length && keys.every((k) => Object.hasOwn(o, k));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function emptyEconomy() {
  return {
    stock: { ore: 0, food: 0, wood: 0, material: 0 },
    levels: { mine: 0, farm: 0, woodcutter: 0, storehouse: 0 },
    rem: { ore: 0, food: 0, wood: 0 },
    clock: null, // set by the first settlement
    construction: null,
    rev: 0,
  };
}

const MAX_REV = Number.MAX_SAFE_INTEGER;
const KINGDOM_KEYS = ['plot', 'claimedAt', ...ECONOMY_KEYS];
const isPlotCoord = (v) => Number.isInteger(v) && v >= 1 && v <= KINGDOM_SIZE;

// The Kingdom's economic state: { state } (a copy, safe to change), or { malformed: why }.
// `max` is the configured highest level: a level above it can't be settled.
//
// K2-ENG03: what the construction lifecycle can never persist is malformed, never completed or
// repaired: a construction that started after the settled clock, one whose finish is at or before
// the settled clock (settlement would already have finished it), or one of no duration. And only a
// real K-1 Kingdom ({ plot: { x, y } on the map, claimedAt }) reads as empty: any other shape, an
// array included, is refused.
export function readEconomy(kingdom, max = Infinity) {
  if (!kingdom || typeof kingdom !== 'object' || Array.isArray(kingdom)) return { malformed: 'not a Kingdom' };
  const p = kingdom.plot;
  if (!p || typeof p !== 'object' || Array.isArray(p) || !exactKeys(p, ['x', 'y']) || !isPlotCoord(p.x) || !isPlotCoord(p.y)) return { malformed: 'plot' };
  if (!isWhole(kingdom.claimedAt)) return { malformed: 'claimedAt' };
  if (Object.keys(kingdom).some((k) => !KINGDOM_KEYS.includes(k))) return { malformed: 'unknown field' };
  const present = ECONOMY_KEYS.filter((k) => Object.hasOwn(kingdom, k));
  if (!present.length) return { state: emptyEconomy(), fresh: true };
  if (present.length !== ECONOMY_KEYS.length) return { malformed: `missing ${ECONOMY_KEYS.filter((k) => !present.includes(k)).join(', ')}` };
  const { stock, levels, rem, clock, construction: c, rev } = kingdom;
  if (!exactKeys(stock, RESOURCES) || !RESOURCES.every((r) => isWhole(stock[r]))) return { malformed: 'stock' };
  if (!exactKeys(levels, BUILDINGS) || !BUILDINGS.every((b) => isWhole(levels[b]) && levels[b] <= max)) return { malformed: 'levels' };
  if (!exactKeys(rem, PRODUCED) || !PRODUCED.every((r) => isWhole(rem[r]) && rem[r] < HOUR_MS)) return { malformed: 'rem' };
  if (!isWhole(clock)) return { malformed: 'clock' };
  // K2-ENG04: a construction's finish raises the revision once more, so it must have room for it.
  if (!isWhole(rev) || (c !== null && rev >= MAX_REV)) return { malformed: 'rev' };
  if (c !== null) {
    if (!exactKeys(c, ['id', 'building', 'toLevel', 'startedAt', 'finishAt', 'paid'])) return { malformed: 'construction' };
    if (typeof c.id !== 'string' || !UUID.test(c.id) || !BUILDINGS.includes(c.building)) return { malformed: 'construction' };
    if (c.toLevel !== levels[c.building] + 1 || c.toLevel > max) return { malformed: 'construction' };
    if (!isWhole(c.startedAt) || !isWhole(c.finishAt) || c.finishAt <= c.startedAt) return { malformed: 'construction' };
    if (c.startedAt > clock || c.finishAt <= clock) return { malformed: 'construction' };
    if (!exactKeys(c.paid, COST_KEYS) || !COST_KEYS.every((k) => isWhole(c.paid[k]))) return { malformed: 'construction' };
  }
  return {
    state: {
      stock: { ...stock }, levels: { ...levels }, rem: { ...rem }, clock, rev,
      construction: c === null ? null : { ...c, paid: { ...c.paid } },
    },
  };
}

function writeEconomy(kingdom, s) {
  kingdom.stock = s.stock; kingdom.levels = s.levels; kingdom.rem = s.rem;
  kingdom.clock = s.clock; kingdom.construction = s.construction; kingdom.rev = s.rev;
}

const H = BigInt(HOUR_MS);

// Accrue from t0 to t1 at the levels and caps in force (scope 5.9). The product OUTPUT × (t1 − t0)
// is taken in BigInt, exactly, whatever its size, and only whole results within the safe range are
// written back (Q2). A stock at or above its cap adds nothing and loses its remainder; reaching the
// cap stops there, with no remainder: time at the cap isn't banked.
function accrue(s, t0, t1, p, produced) {
  if (t1 <= t0) return;
  for (const [kind, res] of Object.entries(PRODUCES)) {
    const level = s.levels[kind];
    if (level === 0) { s.rem[res] = 0; continue; }
    const cap = BigInt(storageCap(p, res, s.levels.storehouse));
    const stock = BigInt(s.stock[res]);
    if (stock >= cap) { s.rem[res] = 0; continue; }
    const n = BigInt(p.OUTPUT[kind][level]) * BigInt(t1 - t0) + BigInt(s.rem[res]);
    const units = n / H;
    if (stock + units >= cap) {
      produced[res] += Number(cap - stock);
      s.stock[res] = Number(cap);
      s.rem[res] = 0;
    } else {
      produced[res] += Number(units);
      s.stock[res] = Number(stock + units);
      s.rem[res] = Number(n % H);
    }
  }
}

// settle(kingdom, now, params): production accrues and a construction finishes, exactly as scope
// 5.9's six steps, and nowhere else. Returns { produced: { ore, food, wood }, finished }, or
// { malformed } with the Kingdom unchanged. Path-independent: settling to t1 and then to t2 gives the
// same state as settling straight to t2.
export function settle(kingdom, now, p) {
  const read = readEconomy(kingdom, p.MAX_BUILDING_LEVEL);
  if (read.malformed) return { malformed: read.malformed };
  const s = read.state;
  const produced = { ore: 0, food: 0, wood: 0 };
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('settle: a server time in milliseconds is needed.');
  // A Kingdom never settled (any K-1 claim): its clock starts now. Every level is 0, so nothing is owed.
  if (s.clock === null) { s.clock = now; writeEconomy(kingdom, s); return { produced, finished: false }; }
  // 1. Time never runs backwards (Q6).
  if (now <= s.clock) { writeEconomy(kingdom, s); return { produced, finished: false }; }
  const c = s.construction;
  const finished = !!c && c.finishAt <= now;
  // 2. to 5. Accrue to the finish at the old levels, apply it, then accrue at the new.
  const end = finished ? c.finishAt : now; // after the clock: readEconomy() refuses anything else
  accrue(s, s.clock, end, p, produced);
  if (finished) {
    s.levels[c.building] = c.toLevel;
    s.construction = null;
    s.rev += 1;
  }
  accrue(s, end, now, p, produced);
  // 6.
  s.clock = now;
  writeEconomy(kingdom, s);
  return { produced, finished };
}

// The settled state, for show only (the admin projection, plan 2.5): never written back.
export function projectEconomy(kingdom, now, p) {
  const copy = JSON.parse(JSON.stringify(kingdom));
  const r = settle(copy, now, p);
  if (r.malformed) return { malformed: r.malformed };
  const { stock, levels, rem, clock, construction, rev } = copy;
  return { state: { stock, levels, rem, clock, construction, rev }, at: now };
}

// The changes below need a Kingdom already settled: a never-settled one has no clock yet.
function settledState(kingdom, p) {
  const read = readEconomy(kingdom, p.MAX_BUILDING_LEVEL);
  if (read.malformed) throw new KingdomRefusal(KINGDOM_MALFORMED);
  if (read.fresh) throw new Error('Settle the Kingdom first.');
  return read.state;
}

const sumSafe = (a, b) => {
  const v = a + b;
  if (!Number.isSafeInteger(v)) throw new KingdomRefusal('That would take a total past what can be stored.');
  return v;
};

// Start building or upgrading (plan 2.3). The Kingdom must already be settled to `now`. `args` is
// what the player confirmed: { building, fromLevel, rev }. The ownership instance is the caller's
// check. Returns what was paid. `id` is a new random UUID, made by the server.
export function startConstruction(char, args, now, p, id) {
  const s = settledState(char.kingdom, p);
  const building = String(args?.building || '');
  if (!BUILDINGS.includes(building)) throw new KingdomRefusal('Choose a building.');
  if (args?.rev !== s.rev) throw new KingdomRefusal('Your Kingdom has changed since you looked. Check it and try again.', 'kingdom_changed');
  if (args?.fromLevel !== s.levels[building]) throw new KingdomRefusal('That building has changed since you looked. Check it and try again.', 'kingdom_changed');
  if (s.construction) throw new KingdomRefusal('A construction is already under way.');
  // K2-ENG04: the start and the construction's finish each raise the revision.
  if (s.rev > MAX_REV - 2) throw new KingdomRefusal(KINGDOM_MALFORMED);
  const toLevel = s.levels[building] + 1;
  if (toLevel > p.MAX_BUILDING_LEVEL) throw new KingdomRefusal('That building is at its highest level.');
  const cost = p.BUILD_COST[building][toLevel];
  for (const r of RESOURCES) if (s.stock[r] < cost[r]) throw new KingdomRefusal(`You need ${cost[r]} ${RESOURCE_NAME[r]} for that.`);
  if ((char.gold || 0) < cost.gold) throw new KingdomRefusal(`You need ${cost.gold} gold for that.`);
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw new Error('startConstruction: a construction id is needed.');
  // The Kingdom must be settled to the request's time first, or the construction would start after
  // its clock (a state readEconomy() refuses).
  if (now > s.clock) throw new Error('Settle the Kingdom first.');
  // Q6: a start applies at the settled clock, never at an earlier time. Q1: seconds to milliseconds.
  const at = Math.max(now, s.clock);
  const finishAt = at + p.BUILD_TIME[building][toLevel] * 1000;
  if (!Number.isSafeInteger(finishAt)) throw new KingdomRefusal('That construction can’t be scheduled.');
  for (const r of RESOURCES) s.stock[r] -= cost[r];
  char.gold -= cost.gold;
  s.construction = { id, building, toLevel, startedAt: at, finishAt, paid: { ...cost } };
  s.rev += 1;
  writeEconomy(char.kingdom, s);
  return { paid: { ...cost } };
}

// Cancel the construction under way, for a full refund of exactly what was paid (K-D19). The Kingdom
// must already be settled to `now`, so one whose finish time has come has already finished.
export function cancelConstruction(char, args, now, p) {
  const s = settledState(char.kingdom, p);
  const c = s.construction;
  if (!c) throw new KingdomRefusal('There’s no construction under way.', 'kingdom_changed');
  if (args?.constructionId !== c.id) throw new KingdomRefusal('That construction has changed since you looked. Check it and try again.', 'kingdom_changed');
  const at = Math.max(now, s.clock);
  if (c.finishAt <= at) throw new KingdomRefusal('That construction has already finished.', 'kingdom_changed');
  const stock = {};
  for (const r of RESOURCES) stock[r] = sumSafe(s.stock[r], c.paid[r]);
  const gold = sumSafe(char.gold || 0, c.paid.gold);
  s.stock = stock; // a refunded stock above its cap is kept (scope 5.8); accrual then pauses
  char.gold = gold;
  s.construction = null;
  s.rev += 1;
  writeEconomy(char.kingdom, s);
  return { refunded: { ...c.paid } };
}

// The material a kill adds (plan 2.4), within its cap. A stock already at or above the cap stays as
// it is (Q5). Returns { added, full }.
export function addMaterial(kingdom, amount, p) {
  const read = readEconomy(kingdom, p.MAX_BUILDING_LEVEL);
  if (read.malformed) return { added: 0, full: false, malformed: true };
  if (read.fresh) throw new Error('Settle the Kingdom first.');
  const s = read.state;
  const cap = storageCap(p, 'material', s.levels.storehouse);
  if (s.stock.material >= cap) return { added: 0, full: true };
  const added = Math.min(amount, cap - s.stock.material);
  s.stock.material += added;
  writeEconomy(kingdom, s);
  return { added, full: added < amount };
}
