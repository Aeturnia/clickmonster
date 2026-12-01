// Kingdoms K-2, stage K2-4: the admin console's resource-ledger arithmetic (#84; K2-1-Q3). A ledger
// amount is a bigint sent as decimal text; totals are summed as BigInt and shown from their digits,
// never through a Number. The browser tests (tests/ui/admin-kingdom-economy.test.mjs) show them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bigText, sumAmounts, checkLedger, ledgerTotals, isAmount } from '../public/js/admin-kingdom-economy.js';

test('the ledger sums exactly past the safe range, and shows every digit', () => {
  const t = sumAmounts(['9007199254740991', '2']);
  assert.equal(t, 9007199254740993n);
  assert.equal(bigText(t), '9,007,199,254,740,993');
  assert.equal(bigText(-1234567n), '−1,234,567');
  assert.equal(bigText(0n), '0');
  assert.equal(bigText(999n), '999');
  // The largest bigint, and its sum with itself: still exact.
  assert.equal(bigText(sumAmounts(['9223372036854775807', '9223372036854775807'])), '18,446,744,073,709,551,614');
});

test('only decimal text is an amount: a number (already rounded by JSON) is refused', () => {
  for (const ok of ['0', '-10', '9007199254740993', '-9223372036854775808']) assert.equal(isAmount(ok), true, ok);
  for (const bad of [9007199254740992, '1.5', '1e3', '', ' 1', '0x10', null, '123456789012345678901']) assert.equal(isAmount(bad), false, String(bad));
});

test('a ledger answer is taken whole or not at all', () => {
  const row = { day: '2026-11-30', source: 'production', resource: 'ore', amount: '5', count: 1 };
  const win = { days: 14, since: '2026-11-17', until: '2026-11-30' };
  assert.deepEqual(checkLedger({ ...win, rows: [row] }), { ...win, rows: [row] });
  assert.equal(checkLedger({ ...win, rows: [row, { ...row, day: '2026-11-29', amount: 5 }] }), null, 'one amount as a number');
  assert.equal(checkLedger({ ...win, rows: [{ ...row, source: 'gold' }] }), null, 'an unknown source');
  assert.equal(checkLedger({ ...win, rows: [{ ...row, resource: 'gems' }] }), null, 'an unknown resource');
  assert.equal(checkLedger({ ...win, rows: [{ ...row, count: -1 }] }), null, 'a negative count');
  assert.equal(checkLedger({ rows: [] }), null, 'no window');
  assert.equal(checkLedger(null), null);
});

// K2-ADM03: the window, and the table's key.
test('a ledger answer is refused when its window is wrong, a day falls outside it, or a row repeats', () => {
  const row = { day: '2026-11-30', source: 'production', resource: 'ore', amount: '5', count: 1 };
  const win = { days: 14, since: '2026-11-17', until: '2026-11-30' };
  assert.ok(checkLedger({ ...win, rows: [row, { ...row, day: '2026-11-17' }] }), 'both ends included');
  assert.ok(checkLedger({ days: 1, since: '2026-11-30', until: '2026-11-30', rows: [row] }), 'a one-day window');
  // A row dated after the window (tomorrow), or before it.
  assert.equal(checkLedger({ ...win, rows: [row, { ...row, day: '2026-12-01' }] }), null, 'a later day');
  assert.equal(checkLedger({ ...win, rows: [{ ...row, day: '2026-11-16' }] }), null, 'an earlier day');
  // The same (day, source, resource) twice: a total would count it twice.
  assert.equal(checkLedger({ ...win, rows: [row, { ...row, amount: '7' }] }), null, 'a repeated key');
  assert.ok(checkLedger({ ...win, rows: [row, { ...row, resource: 'food' }, { ...row, source: 'refund' }, { ...row, day: '2026-11-29' }] }), 'another resource, source or day is another row');
  // The window itself.
  assert.equal(checkLedger({ ...win, until: undefined, rows: [] }), null, 'no last day');
  assert.equal(checkLedger({ ...win, since: undefined, rows: [] }), null, 'no first day');
  assert.equal(checkLedger({ ...win, until: '2026-11-29', rows: [] }), null, 'a span that isn\'t the days reported');
  assert.equal(checkLedger({ ...win, since: '2026-12-01', until: '2026-11-18', rows: [] }), null, 'backwards');
  assert.equal(checkLedger({ days: 0, since: '2026-11-30', until: '2026-11-29', rows: [] }), null, 'no days');
  assert.equal(checkLedger({ days: 32, since: '2026-10-30', until: '2026-11-30', rows: [] }), null, 'more than 31 days');
  // Days that aren't real UTC dates.
  for (const bad of ['2026-11-31', '2026-2-03', '2026-11-30T00:00:00Z', 20261130, '']) {
    assert.equal(checkLedger({ ...win, rows: [{ ...row, day: bad }] }), null, `day ${bad}`);
  }
  assert.equal(checkLedger({ days: 14, since: '2026-11-17', until: '2026-11-31', rows: [] }), null, 'a last day that doesn\'t exist');
});

test('totals by source and by day, each resource apart', () => {
  const rows = [
    { day: '2026-11-30', source: 'production', resource: 'ore', amount: '9007199254740991', count: 1 },
    { day: '2026-11-29', source: 'production', resource: 'ore', amount: '2', count: 1 },
    { day: '2026-11-29', source: 'construction', resource: 'ore', amount: '-10', count: 1 },
    { day: '2026-11-29', source: 'construction', resource: 'wood', amount: '-3', count: 1 },
  ];
  const t = ledgerTotals(rows);
  assert.deepEqual(t.bySource.map((x) => x.source), ['production', 'construction'], 'in the sources\' order');
  assert.equal(t.bySource[0].totals.ore, 9007199254740993n);
  assert.deepEqual(t.bySource[1].totals, { ore: -10n, food: 0n, wood: -3n, material: 0n });
  assert.deepEqual(t.byDay.map((x) => x.day), ['2026-11-30', '2026-11-29'], 'newest first');
  assert.deepEqual(t.byDay[1].totals, { ore: -8n, food: 0n, wood: -3n, material: 0n });
});
