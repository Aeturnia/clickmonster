// Live world settings, set by admins: base multipliers plus timed events.
// The server loads them from the database each request; the client loads them for display.
// `materials` (Kingdoms K-2, plan 2.4) scales the Kingdom material's drop chance. A configuration
// without it reads as 1. Where it's shown, it is guarded (Q7): the players' banner leaves it out while
// the economy is closed, and the console offers it only when the admin function supports it.
export const MULT_KEYS = ['xp', 'gold', 'drop', 'elite', 'mastery', 'materials'];
export const MULT_LABEL = { xp: 'Experience', gold: 'Gold', drop: 'Gem and relic drops', elite: 'Elite monsters', mastery: 'Mastery gain', materials: 'Kingdom materials' };
export const MULT_MAX = 10;

const state = { base: {}, events: [], effective: {} };

// A missing or unreadable value is 1. For the multipliers before K-2, 0 is also read as 1, as it always
// has been (changing that changes existing gameplay: tracked separately, not authorized here). The
// Kingdom material's multiplier reads 0 as 0, so staff can turn its drops off (K2-ENG01).
const ZERO_MEANS_ZERO = new Set(['materials']);
const clampMult = (v, k) => {
  const n = v === null || v === undefined || v === '' ? NaN : Number(v);
  if (ZERO_MEANS_ZERO.has(k)) return Number.isFinite(n) ? Math.max(0, Math.min(MULT_MAX, n)) : 1;
  return Math.max(0, Math.min(MULT_MAX, n || 1));
};

export function setWorld(cfg, now = Date.now()) {
  state.base = {};
  for (const k of MULT_KEYS) state.base[k] = clampMult(cfg?.base?.[k] ?? 1, k);
  state.events = (cfg?.events || []).filter((e) => e && e.until && new Date(e.until).getTime() > now);
  state.effective = {};
  for (const k of MULT_KEYS) {
    let m = state.base[k];
    for (const e of state.events) m *= clampMult(e[k] ?? 1, k);
    state.effective[k] = m;
  }
}

export function mult(key) {
  return state.effective[key] ?? 1;
}

export function activeEvents() {
  return state.events;
}

setWorld(null);
