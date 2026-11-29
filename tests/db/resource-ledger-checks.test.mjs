// The resource ledger's deployment checks (#84, K2-1; docs/kingdoms-k2-report.md, section 1), run on
// the LOCAL Supabase stack only: npx supabase start, then npm run test:db.
//
// The check files in supabase/checks/ are read-only SELECTs meant for production. This file runs each
// one exactly as it is, and asserts what it reports:
//   - resource_ledger_verify.sql: every row ok on the migrated local database, and each guarded
//     privilege reported when it's granted (then revoked again);
//   - resource_ledger_state.sql: the objects, and the row count;
//   - resource_ledger_precheck.sql: on the migrated database it names what exists, and its row 5
//     reports a constraint on the gold ledger's source.
// Every change is made directly as the database owner, and undone in a `finally`.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { connectLocal, query, CHECKS } from './local-db.mjs';

const verify = () => query({ file: path.join(CHECKS, 'resource_ledger_verify.sql') });
const state = () => query({ file: path.join(CHECKS, 'resource_ledger_state.sql') })[0];
const precheck = () => query({ file: path.join(CHECKS, 'resource_ledger_precheck.sql') });
const notOk = (rows) => rows.filter((r) => r.ok !== true).map((r) => Number(r.n));

before(() => { connectLocal(); });

test('resource_ledger_verify.sql: every row is ok on the migrated local database', () => {
  const rows = verify();
  assert.equal(rows.length, 19);
  assert.deepEqual(notOk(rows), [], `rows not ok: ${JSON.stringify(rows.filter((r) => r.ok !== true))}`);
});

// Each grant the migration must not make, made for a moment: the verify file must report it, on the
// row that guards it, and be all ok again once it's revoked.
const GRANTS = [
  { grant: 'grant select on public.resource_ledger to authenticated', revoke: 'revoke select on public.resource_ledger from authenticated', rows: [7] },
  { grant: 'grant select (amount) on public.resource_ledger to anon', revoke: 'revoke select (amount) on public.resource_ledger from anon', rows: [8] },
  { grant: 'grant insert (amount) on public.resource_ledger to service_role', revoke: 'revoke insert (amount) on public.resource_ledger from service_role', rows: [6] },
  { grant: 'grant delete on public.resource_ledger to service_role', revoke: 'revoke delete on public.resource_ledger from service_role', rows: [6] },
  { grant: 'grant select on public.resource_ledger to public', revoke: 'revoke select on public.resource_ledger from public', rows: [7, 8, 9] },
  { grant: 'grant execute on function public.resource_ledger_add(jsonb) to anon', revoke: 'revoke execute on function public.resource_ledger_add(jsonb) from anon', rows: [16] },
  { grant: 'grant execute on function public.resource_ledger_add(jsonb) to authenticated', revoke: 'revoke execute on function public.resource_ledger_add(jsonb) from authenticated', rows: [17] },
  { grant: 'grant execute on function public.resource_ledger_add(jsonb) to public', revoke: 'revoke execute on function public.resource_ledger_add(jsonb) from public', rows: [15, 16, 17] },
];
for (const g of GRANTS) {
  test(`resource_ledger_verify.sql reports "${g.grant}" on row ${g.rows.join(', ')}`, () => {
    try {
      query({ sql: g.grant });
      assert.deepEqual(notOk(verify()), g.rows);
    } finally {
      query({ sql: g.revoke });
    }
    assert.deepEqual(notOk(verify()), [], 'all ok again once it is revoked');
  });
}

test('resource_ledger_verify.sql reports a policy on the table (row 3)', () => {
  try {
    query({ sql: 'create policy "K2-1 probe" on public.resource_ledger for select to authenticated using (true)' });
    assert.deepEqual(notOk(verify()), [3]);
  } finally {
    query({ sql: 'drop policy if exists "K2-1 probe" on public.resource_ledger' });
  }
  assert.deepEqual(notOk(verify()), []);
});

test('resource_ledger_state.sql: the objects, and the row count', () => {
  const s0 = state();
  assert.equal(s0.table_present, true);
  assert.equal(s0.function_present, true);
  assert.equal(s0.owner, 'postgres');
  assert.equal(s0.history_recorded, true);
  assert.match(s0.definition_md5, /^[0-9a-f]{32}$/, 'the md5 is reported; its LF value is in the report, not asserted here');
  // Rows on a day of their own, so nothing a test or the function writes today is touched.
  try {
    query({ sql: `insert into public.resource_ledger (day, source, resource, amount, count) values
      ('1999-12-31', 'production', 'ore', 5, 1), ('1999-12-31', 'construction', 'ore', -5, 1)` });
    assert.equal(Number(state().ledger_rows), Number(s0.ledger_rows) + 2, 'the two rows are counted');
  } finally {
    query({ sql: `delete from public.resource_ledger where day = '1999-12-31'` });
  }
  assert.equal(Number(state().ledger_rows), Number(s0.ledger_rows));
});

test('resource_ledger_precheck.sql: on the migrated database it names what exists', () => {
  const rows = Object.fromEntries(precheck().map((r) => [Number(r.n), r.value]));
  assert.equal(rows[2], 'resource_ledger', 'row 2 names the table');
  assert.equal(rows[3], 'resource_ledger_add(jsonb)', 'row 3 names the function');
  assert.equal(rows[4], 'true', 'row 4: the gold ledger exists');
  assert.equal(rows[5], 'none', 'row 5: nothing constrains the gold ledger');
  assert.match(rows[7], /(^|, )20261128120000(,|$)/, 'row 7: the history records this migration');
});

test('resource_ledger_precheck.sql row 5 reports a constraint on the gold ledger', () => {
  try {
    query({ sql: `alter table public.ledger add constraint k2_1_probe check (length(source) > 0)` });
    const row5 = precheck().find((r) => Number(r.n) === 5);
    assert.match(row5.value, /^k2_1_probe: CHECK \(\(length\(source\) > 0\)\)$/, row5.value);
  } finally {
    query({ sql: 'alter table public.ledger drop constraint if exists k2_1_probe' });
  }
  assert.equal(precheck().find((r) => Number(r.n) === 5).value, 'none');
});
