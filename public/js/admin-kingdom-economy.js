// The admin console's view of the Kingdom economy (K-2, stage K2-4; docs/kingdoms-k2-plan.md 2.6,
// 2.8; docs/kingdoms-k2-report.md, section 4): a Kingdom's economy on the player and plot records,
// the correction form's fields, and the resource ledger's tables. Rendering and arithmetic only: the
// requests, and when any of this is shown, are admin-kingdoms.js's, behind the `admin` function's
// economy capability. Nothing here reads the economy's parameters or its switch: the console has
// neither in production, and the server's answer decides (as in K1-4).
import { RESOURCES, BUILDINGS, RESOURCE_NAME, BUILDING_NAME } from './data/kingdom-economy.js';

// The resource ledger's sources (plan 2.6), as staff read them.
export const LEDGER_SOURCES = ['production', 'material_drop', 'refund', 'construction', 'admin_correction', 'forfeit_release'];
export const SOURCE_LABEL = {
  production: 'Production',
  material_drop: 'Essence from monsters',
  refund: 'Refunded on cancel',
  construction: 'Paid for construction',
  admin_correction: 'Staff corrections',
  forfeit_release: 'Given up on release',
};

// ---------------------------------------------------------------- exact totals (K2-1-Q3)
// A ledger amount is a bigint, sent as decimal text, and a total can pass JavaScript's safe range, so
// it's summed as a BigInt and shown from its digits. It is never made a Number.
const DIGITS = /^-?\d{1,20}$/;
export const isAmount = (v) => typeof v === 'string' && DIGITS.test(v);
export function sumAmounts(list) {
  let t = 0n;
  for (const v of list) t += BigInt(v);
  return t;
}
// Grouped by threes, with a minus sign where negative: exact for any size.
export function bigText(n) {
  const neg = n < 0n;
  const digits = (neg ? -n : n).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return neg ? `−${grouped}` : grouped;
}

// The ledger's rows, checked: anything not in the shape the function promises is refused whole, so
// a wrong total is never shown.
// The window too (the review's K2-ADM03): its first and last days, both included, as real UTC dates,
// exactly `days` apart (1 to 31); every row's day inside it; and each (day, source, resource), the
// table's primary key, at most once.
const DAY_MS = 86400000;
const LEDGER_DAYS_MAX = 31;
const dayOf = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? t : null;
};
export function checkLedger(r) {
  if (!r || !Array.isArray(r.rows) || !Number.isInteger(r.days) || r.days < 1 || r.days > LEDGER_DAYS_MAX) return null;
  const since = dayOf(r.since);
  const until = dayOf(r.until);
  if (since == null || until == null || (until - since) / DAY_MS !== r.days - 1) return null;
  const seen = new Set();
  for (const x of r.rows) {
    if (!x || !LEDGER_SOURCES.includes(x.source) || !RESOURCES.includes(x.resource)
      || !isAmount(x.amount) || !Number.isInteger(x.count) || x.count < 0) return null;
    const t = dayOf(x.day);
    if (t == null || t < since || t > until) return null;
    const key = `${x.day}|${x.source}|${x.resource}`;
    if (seen.has(key)) return null;
    seen.add(key);
  }
  return { days: r.days, since: r.since, until: r.until, rows: r.rows };
}

// Totals by source and resource, and the net change by day and resource.
export function ledgerTotals(rows) {
  const cell = (pick) => Object.fromEntries(RESOURCES.map((res) => [res, sumAmounts(rows.filter((x) => pick(x) && x.resource === res).map((x) => x.amount))]));
  const sources = LEDGER_SOURCES.filter((src) => rows.some((x) => x.source === src));
  const days = [...new Set(rows.map((x) => x.day))].sort().reverse();
  return {
    bySource: sources.map((src) => ({ source: src, totals: cell((x) => x.source === src) })),
    byDay: days.map((day) => ({ day, totals: cell((x) => x.day === day) })),
  };
}

// ---------------------------------------------------------------- the ledger's section
// K2-1-Q4: what a day's totals mean. Production counts on the day its settlement was saved, not the
// days it built up over; and the ledger is best effort: nothing uncommitted or counted twice is
// recorded, but an entry of either sign can be missing.
export function ledgerSection({ ledger, error, unsupported, open, esc, dataTable }) {
  const head = '<h2 id="kl-title">Kingdom resources</h2>';
  const notes = `<p class="note">Production is counted on the day it was settled and saved, not the days it built up over: a Kingdom left alone for three days shows three days’ production on one day.</p>
    <p class="note">The ledger is best effort. Nothing that wasn’t saved, and nothing twice, is recorded, but an entry can be missing, of either sign, so a total can be off in either direction. Revocations and deleted heroes aren’t recorded.</p>`;
  const wrap = (body) => `<section class="box" aria-labelledby="kl-title">${head}${body}</section>`;
  if (unsupported) return wrap('<p class="note">The server doesn’t offer the resource ledger.</p>');
  if (error) return wrap(`<p class="field-msg bad" role="alert">${esc(error)}</p><button type="button" class="btn sm" data-a="kpLedger">Try again</button>`);
  if (!ledger) return wrap('<p class="note" aria-busy="true">Loading the resource ledger.</p>');
  const t = ledgerTotals(ledger.rows);
  const cols = (lead) => [{ label: lead, lead: true }, ...RESOURCES.map((res) => ({ label: RESOURCE_NAME[res], num: true }))];
  return wrap(`${open ? '' : '<p class="note">The Kingdom economy is closed, so nothing is recorded while it stays closed.</p>'}
    <p class="small">The last ${ledger.days} days, ${esc(ledger.since)} to ${esc(ledger.until)} (UTC days).</p>
    ${notes}
    <h3>By source</h3>${dataTable({
      label: 'Kingdom resources by source', empty: 'Nothing recorded.',
      cols: cols('Source'),
      rows: t.bySource.map(({ source, totals }) => [esc(SOURCE_LABEL[source]), ...RESOURCES.map((res) => bigText(totals[res]))]),
    })}
    <h3>Net change by day</h3>${dataTable({
      label: 'Kingdom resources by day', empty: 'Nothing recorded.',
      cols: cols('Day'),
      rows: t.byDay.map(({ day, totals }) => [esc(day), ...RESOURCES.map((res) => bigText(totals[res]))]),
    })}`);
}

// ---------------------------------------------------------------- a Kingdom's economy
// `e` is the function's view: { malformed } or { state, at, open } (economyView in the admin function).
export function economyBlock(e, { esc, fmt, when, dataTable, idPrefix }) {
  if (!e) return '';
  const title = `<h3 id="${idPrefix}-econ-title">Kingdom economy</h3>`;
  if (e.malformed) {
    return `<section aria-labelledby="${idPrefix}-econ-title">${title}
      <p class="field-msg bad" role="alert">This Kingdom’s economic records are malformed (${esc(String(e.malformed))}). The game keeps them exactly as stored and refuses every economic change, release included, until they’re repaired.</p></section>`;
  }
  const s = e.state;
  if (!s) return '';
  const c = s.construction;
  const paid = c ? ['gold', ...RESOURCES].filter((k) => c.paid?.[k]).map((k) => `${fmt(c.paid[k])} ${k === 'gold' ? 'gold' : RESOURCE_NAME[k]}`).join(', ') : '';
  return `<section aria-labelledby="${idPrefix}-econ-title">${title}
    <p class="note">${e.open ? `As it stands at ${esc(when(e.at))}, worked out for this view. Looking saves nothing.` : 'The Kingdom economy is closed. Shown as stored.'}</p>
    <div class="cols">
      <div>${dataTable({
        label: 'Kingdom stock', cols: [{ label: 'Resource', lead: true }, { label: 'Stock', num: true }],
        rows: RESOURCES.map((r) => [esc(RESOURCE_NAME[r]), fmt(s.stock[r])]),
      })}</div>
      <div>${dataTable({
        label: 'Kingdom buildings', cols: [{ label: 'Building', lead: true }, { label: 'Level', num: true }],
        rows: BUILDINGS.map((b) => [esc(BUILDING_NAME[b]), String(s.levels[b])]),
      })}</div>
    </div>
    <p class="small">${c
      ? `Under construction: ${esc(BUILDING_NAME[c.building] || c.building)} to level ${c.toLevel}, finishing ${esc(when(c.finishAt))}. Paid ${esc(paid || 'nothing')}; a cancel refunds it all.`
      : 'No construction under way.'} Revision ${s.rev}.</p>
  </section>`;
}

// The correction form's fields: blank keeps the value, and only what staff type is sent. The hint
// says what it is now. A building under construction can't be corrected (plan 2.8).
export function correctionFields(e, { field, input, fmt }) {
  const s = e.state;
  const num = (name, hint, extra = '') => input(`name="${name}" type="number" min="0" step="1" inputmode="numeric" autocomplete="off"${extra}`);
  const stock = RESOURCES.map((r) => field({ id: `kc-${r}`, label: RESOURCE_NAME[r], hint: `Now ${fmt(s.stock[r])}.`, control: num(`stock.${r}`) })).join('');
  const levels = BUILDINGS.map((b) => {
    const busy = s.construction?.building === b;
    return field({
      id: `kc-${b}`, label: `${BUILDING_NAME[b]} level`,
      hint: busy ? `Now ${s.levels[b]}, under construction to ${s.construction.toLevel}. It can’t be corrected until that ends.` : `Now ${s.levels[b]}.`,
      control: num(`level.${b}`, '', busy ? ' disabled' : ''),
    });
  }).join('');
  return `<fieldset class="f-set"><legend>Stock</legend><div class="form-grid">${stock}</div></fieldset>
    <fieldset class="f-set gap-top"><legend>Building levels</legend><div class="form-grid">${levels}</div></fieldset>`;
}

// What the form asks for: only the fields filled in, each a whole number from 0. Returns
// { kingdom, errors }: errors by field id, for the inline messages.
export function readCorrection(form) {
  const kingdom = {};
  const errors = {};
  for (const el of form.querySelectorAll('input[name]')) {
    if (el.disabled) continue;
    const raw = el.value.trim();
    if (raw === '') continue;
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(n)) { errors[el.id] = 'Enter a whole number, 0 or more.'; continue; }
    const [group, key] = el.name.split('.');
    const into = group === 'stock' ? 'stock' : 'levels';
    (kingdom[into] ||= {})[key] = n;
  }
  return { kingdom, errors };
}
