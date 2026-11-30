// Kingdoms K-2: the economy's switch and parameters (#84; docs/kingdoms-k2-plan.md 2.1;
// docs/kingdoms-scope.md 5.6 to 5.9). Shared by the browser and the edge functions, like the rest of
// public/js/data.
//
// The economy is OPEN only when Kingdoms are open, its own switch is on, AND every parameter passes
// validateEconomy() (economyOpen()). The switch ships off and every parameter unset, so the economy
// is closed everywhere. Its numbers come from #86 and K-3's reviewed PR; none is chosen here.
//
// Two "no value" states, never confused:
//   - null is unset: the economy can't open while any parameter is null;
//   - 'unlimited' is a deliberate absence of a limit, allowed only for MATERIAL_CAP, STORAGE_CAP's
//     entries and MAX_BUILDING_LEVEL (and refused for MAX_BUILDING_LEVEL until K-3 gives a rule for
//     the levels after the last row).
import { kingdomsOpen, kingdomConfig, testConfigFrom } from './kingdoms.js';

export const KINGDOM_ECONOMY = false;

export const BUILDINGS = Object.freeze(['mine', 'farm', 'woodcutter', 'storehouse']);
// The buildings that produce, and what each produces.
export const PRODUCES = Object.freeze({ mine: 'ore', farm: 'food', woodcutter: 'wood' });
export const PRODUCED = Object.freeze(['ore', 'food', 'wood']);
// The stock keys. `material` is the monster material's key, whatever players call it.
export const RESOURCES = Object.freeze(['ore', 'food', 'wood', 'material']);
export const COST_KEYS = Object.freeze(['gold', 'ore', 'food', 'wood', 'material']);
// OD-4's working name for the material. The display names are final before K2-3.
export const RESOURCE_NAME = Object.freeze({ ore: 'Ore', food: 'Food', wood: 'Wood', material: 'Essence' });
export const BUILDING_NAME = Object.freeze({ mine: 'Mine', farm: 'Farm', woodcutter: 'Woodcutter', storehouse: 'Storehouse' });

export const UNLIMITED = 'unlimited';
export const HOUR_MS = 3600000;
export const MONSTER_LEVELS = 100; // MATERIAL_CHANCE and MATERIAL_AMOUNT tables are indexed 1 to this
// The longest construction: about 31 years. It keeps every finish time far inside the safe range.
export const MAX_BUILD_SECONDS = 1e9;

const PARAMS = Object.freeze(['MATERIAL_CHANCE', 'MATERIAL_VARIANT_EFFECT', 'MATERIAL_AMOUNT', 'MATERIAL_CAP',
  'MAX_BUILDING_LEVEL', 'BUILD_COST', 'BUILD_TIME', 'OUTPUT', 'STORAGE_CAP']);

// As shipped: the switch off, and nothing set.
export const SHIPPED_ECONOMY = Object.freeze({
  on: KINGDOM_ECONOMY,
  MATERIAL_CHANCE: null, // a probability, or a table by monster level (1 to 100)
  MATERIAL_VARIANT_EFFECT: null, // 'drop' (the variant's own drop factor), or a number >= 1
  MATERIAL_AMOUNT: null, // a whole number >= 1, or a table by monster level (1 to 100)
  MATERIAL_CAP: null, // a whole number >= 1, or 'unlimited'
  MAX_BUILDING_LEVEL: null, // a whole number >= 1 ('unlimited' needs K-3's rule)
  BUILD_COST: null, // { kind: [null, { gold, ore, food, wood, material } for each level built to] }
  BUILD_TIME: null, // { kind: [null, seconds for each level built to] }
  OUTPUT: null, // { mine | farm | woodcutter: [null, units per hour at each level from 1] }
  STORAGE_CAP: null, // { ore | food | wood: [cap at storehouse level 0, 1, ...] }
});

const deepFreeze = (o) => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); }
  return o;
};
const cost = (gold, ore, food, wood, material) => ({ gold, ore, food, wood, material });

// The local test configuration (K-1's decision 9.1, extended: plan 2.1). Explicit, valid values that
// never ship as live ones, chosen so the tests can see each rule: a mine making 1 ore a second, small
// caps, a material that always drops. Only the edge functions can select it, and only on the local
// stack: see testEconomyFrom().
export const TEST_ECONOMY = deepFreeze({
  on: true,
  MATERIAL_CHANCE: 1,
  MATERIAL_VARIANT_EFFECT: 'drop',
  MATERIAL_AMOUNT: 2,
  MATERIAL_CAP: 50,
  MAX_BUILDING_LEVEL: 3,
  BUILD_COST: {
    mine: [null, cost(50, 0, 0, 0, 2), cost(100, 20, 0, 10, 4), cost(200, 60, 0, 30, 8)],
    farm: [null, cost(60, 10, 0, 0, 0), cost(120, 20, 0, 10, 0), cost(240, 60, 0, 30, 0)],
    woodcutter: [null, cost(60, 10, 0, 0, 0), cost(120, 20, 10, 0, 0), cost(240, 60, 30, 0, 0)],
    storehouse: [null, cost(80, 20, 20, 20, 0), cost(160, 40, 40, 40, 4), cost(320, 80, 80, 80, 8)],
  },
  BUILD_TIME: {
    mine: [null, 60, 120, 240],
    farm: [null, 60, 120, 240],
    woodcutter: [null, 60, 120, 240],
    storehouse: [null, 90, 180, 360],
  },
  OUTPUT: {
    mine: [null, 3600, 7200, 14400],
    farm: [null, 1800, 3600, 7200],
    woodcutter: [null, 1800, 3600, 7200],
  },
  STORAGE_CAP: {
    ore: [100, 200, 400, 800],
    food: [100, 200, 400, 800],
    wood: [100, 200, 400, 800],
  },
});

// The test economy, or null. Kingdoms' own test configuration must apply (KINGDOMS_TEST=1 and the
// local gateway, testConfigFrom()), and KINGDOM_ECONOMY_TEST must be exactly "1". So the local stack
// has three configurations: neither open; Kingdoms open with the economy closed; both open.
export function testEconomyFrom(economyTest, kingdomsTest, supabaseUrl) {
  if (economyTest !== '1') return null;
  return testConfigFrom(kingdomsTest, supabaseUrl) ? TEST_ECONOMY : null;
}

let current = SHIPPED_ECONOMY;
export function economyConfig() { return current; }
export function setEconomyConfig(config) { current = config || SHIPPED_ECONOMY; }

// ------------------------------------------------------------------ validation (fail closed)
const isSafeWhole = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
const isProbability = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

// A value, or a table by monster level: index 0 unused (null), then one entry for each level 1 to 100.
function checkLevelTable(problems, name, v, ok, what) {
  if (Array.isArray(v)) {
    if (v.length !== MONSTER_LEVELS + 1) { problems.push(`${name}: a table needs one entry for each monster level 1 to ${MONSTER_LEVELS}.`); return; }
    if (v[0] !== null) problems.push(`${name}[0] is unused and must be null.`);
    for (let l = 1; l <= MONSTER_LEVELS; l++) if (!ok(v[l])) { problems.push(`${name}[${l}] must be ${what}.`); return; }
  } else if (!ok(v)) problems.push(`${name} must be ${what}, or a table of them by monster level.`);
}

// Every problem in a configuration, or none. The economy opens only when this finds nothing, so a
// wrong type, a missing row, a value out of its domain or an unsafe product keeps it closed.
export function validateEconomy(p) {
  const problems = [];
  if (!p || typeof p !== 'object') return ['The economy has no configuration.'];
  for (const k of Object.keys(p)) if (k !== 'on' && !PARAMS.includes(k)) problems.push(`Unknown parameter: ${k}.`);
  for (const k of PARAMS) if (p[k] === null || p[k] === undefined) problems.push(`${k} is unset.`);
  if (problems.length) return problems;

  checkLevelTable(problems, 'MATERIAL_CHANCE', p.MATERIAL_CHANCE, isProbability, 'a probability from 0 to 1');
  if (!(p.MATERIAL_VARIANT_EFFECT === 'drop' || (typeof p.MATERIAL_VARIANT_EFFECT === 'number' && Number.isFinite(p.MATERIAL_VARIANT_EFFECT) && p.MATERIAL_VARIANT_EFFECT >= 1))) {
    problems.push("MATERIAL_VARIANT_EFFECT must be 'drop' or a number of 1 or more.");
  }
  checkLevelTable(problems, 'MATERIAL_AMOUNT', p.MATERIAL_AMOUNT, (v) => isSafeWhole(v, 1), 'a whole number of 1 or more');
  if (!(p.MATERIAL_CAP === UNLIMITED || isSafeWhole(p.MATERIAL_CAP, 1))) problems.push("MATERIAL_CAP must be a whole number of 1 or more, or 'unlimited'.");

  const max = p.MAX_BUILDING_LEVEL;
  if (max === UNLIMITED) {
    problems.push("MAX_BUILDING_LEVEL 'unlimited' needs a rule for the levels after the tables, which K-3 defines.");
    return problems;
  }
  if (!isSafeWhole(max, 1) || max > 1000) { problems.push('MAX_BUILDING_LEVEL must be a whole number from 1 to 1000.'); return problems; }

  // The tables, complete to the maximum, indexed by the level built to (index 0 unused).
  const table = (name, kinds, entryOk, what, fromZero = false) => {
    const t = p[name];
    if (!t || typeof t !== 'object' || Array.isArray(t)) { problems.push(`${name} must have a table for each of ${kinds.join(', ')}.`); return; }
    for (const k of Object.keys(t)) if (!kinds.includes(k)) problems.push(`${name} has an unknown entry: ${k}.`);
    for (const k of kinds) {
      const rows = t[k];
      if (!Array.isArray(rows) || rows.length !== max + 1) { problems.push(`${name}.${k} must have ${max + 1} entries, ${fromZero ? 'levels 0' : 'index 0 unused, then levels 1'} to ${max}.`); continue; }
      if (!fromZero && rows[0] !== null) problems.push(`${name}.${k}[0] is unused and must be null.`);
      for (let l = fromZero ? 0 : 1; l <= max; l++) if (!entryOk(rows[l])) { problems.push(`${name}.${k}[${l}] must be ${what}.`); break; }
    }
  };
  const costOk = (c) => !!c && typeof c === 'object' && !Array.isArray(c) && Object.keys(c).length === COST_KEYS.length
    && COST_KEYS.every((k) => isSafeWhole(c[k]));
  table('BUILD_COST', BUILDINGS, costOk, '{ gold, ore, food, wood, material }, each a whole number of 0 or more');
  table('BUILD_TIME', BUILDINGS, (v) => isSafeWhole(v, 1) && v <= MAX_BUILD_SECONDS, `a whole number of seconds from 1 to ${MAX_BUILD_SECONDS}`);
  table('OUTPUT', Object.keys(PRODUCES), (v) => isSafeWhole(v), 'a whole number of units per hour, 0 or more');
  table('STORAGE_CAP', PRODUCED, (v) => v === UNLIMITED || isSafeWhole(v, 1), "a whole number of 1 or more, or 'unlimited'", true);
  if (problems.length) return problems;

  // The bootstrap check (plan 2.1, Q4): a new Kingdom has nothing but the hero's gold and the
  // material, so some producing building's first level must cost only those, and the material it
  // needs must be both obtainable (a drop chance above 0 somewhere) and keepable (within its cap).
  const chances = Array.isArray(p.MATERIAL_CHANCE) ? p.MATERIAL_CHANCE.slice(1) : [p.MATERIAL_CHANCE];
  const obtainable = chances.some((c) => c > 0);
  // K2-ENG02: and that building must produce something at its first level.
  const entry = Object.keys(PRODUCES).some((k) => {
    if (!(p.OUTPUT[k][1] > 0)) return false;
    const c = p.BUILD_COST[k][1];
    if (c.ore || c.food || c.wood) return false;
    if (!c.material) return true;
    return obtainable && (p.MATERIAL_CAP === UNLIMITED || c.material <= p.MATERIAL_CAP);
  });
  if (!entry) problems.push('No producing building can be built from nothing: its first level must produce something, and cost only gold and the material, with the material obtainable and within its cap.');
  return problems;
}

const validity = new WeakMap();
function valid(p) {
  if (!p || typeof p !== 'object') return false;
  if (!validity.has(p)) validity.set(p, validateEconomy(p).length === 0);
  return validity.get(p);
}

// The one predicate: Kingdoms open, the switch on, and a configuration with no problem.
export function economyOpen(econ = current, kingdoms = kingdomConfig()) {
  return kingdomsOpen(kingdoms) && !!econ && econ.on === true && valid(econ);
}

// ------------------------------------------------------------------ the parameters, read
const byLevel = (v, level) => (Array.isArray(v) ? v[Math.max(1, Math.min(MONSTER_LEVELS, Math.floor(level) || 1))] : v);
export const materialChance = (p, monsterLevel) => byLevel(p.MATERIAL_CHANCE, monsterLevel);
export const materialAmount = (p, monsterLevel) => byLevel(p.MATERIAL_AMOUNT, monsterLevel);
// A cap as a number: 'unlimited' is the largest safe integer, which no stock may pass (Q2).
export const capValue = (cap) => (cap === UNLIMITED ? Number.MAX_SAFE_INTEGER : cap);
export const storageCap = (p, resource, storehouseLevel) => (resource === 'material'
  ? capValue(p.MATERIAL_CAP)
  : capValue(p.STORAGE_CAP[resource][storehouseLevel]));
