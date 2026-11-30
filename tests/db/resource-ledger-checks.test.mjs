// The resource ledger's deployment checks (#84, K2-1; docs/kingdoms-k2-report.md, section 1), run on
// the LOCAL Supabase stack only: npx supabase start, then npm run test:db.
//
// The check files in supabase/checks/ are read-only SELECTs meant for production. This file runs each
// one exactly as it is, and asserts what it reports:
//   - resource_ledger_verify.sql: every row ok on the migrated local database, and each departure from
//     the reviewed migration (a privilege, a grant option, a weakened constraint that keeps its name, a
//     column's nullability or default, a trigger, the function's text) reported on exactly its rows,
//     then undone;
//   - resource_ledger_state.sql: the objects, and the row count;
//   - resource_ledger_precheck.sql: on the migrated database it names what exists, and its row 5
//     reports a constraint on the gold ledger's source.
// Every change is made directly as the database owner, and undone in a `finally`. The file holds the
// test-run lock (tests/db/lock.mjs) while it runs.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { connectLocal, query, CHECKS } from './local-db.mjs';

const verify = () => query({ file: path.join(CHECKS, 'resource_ledger_verify.sql') });
const state = () => query({ file: path.join(CHECKS, 'resource_ledger_state.sql') })[0];
const precheck = () => query({ file: path.join(CHECKS, 'resource_ledger_precheck.sql') });
const notOk = (rows) => rows.filter((r) => r.ok !== true).map((r) => Number(r.n));

// Row 19 compares the function's definition with the reviewed md5, measured on the LF migration. A
// checkout with CRLF line endings applies a different text locally (as K-1's report 1.3), so there it's
// reported, not asserted. CI checks out LF.
const MIGRATION = fs.readFileSync(path.resolve('supabase/migrations/20261128120000_resource_ledger.sql'), 'utf8');
const LOCAL_CRLF = MIGRATION.includes('\r');
const MD5_ROW = 19;
const asserted = (rows) => (LOCAL_CRLF ? rows.filter((n) => n !== MD5_ROW) : rows);
const notOkAsserted = (rows) => asserted(notOk(rows));

// From the migration's own text, whatever its line endings: the function's statement, to put back after
// a mutation replaces it, the same statement without its sign rule, and the sign CHECK's rule. Each is
// cut from the text as it is, so what's put back is byte for byte what was applied.
function extract(text) {
  const start = text.indexOf('create or replace function public.resource_ledger_add');
  const end = text.indexOf('end $$;', start) + 'end $$;'.length;
  assert.ok(start >= 0 && end > start, 'the migration has the function');
  const fn = text.slice(start, end);
  const signRule = /^ *or \(src in \('production', 'material_drop', 'refund'\) and v < 0\)\r?\n/m;
  assert.equal((fn.match(new RegExp(signRule.source, 'gm')) || []).length, 1, 'the function has its sign rule once');
  const sign = text.match(/constraint resource_ledger_sign check \(([\s\S]*?)\),\r?\n {2}constraint resource_ledger_count/);
  assert.ok(sign, 'the migration has the sign CHECK');
  return { fn, fnWithoutSignRule: fn.replace(signRule, () => ''), signCheck: sign[1] };
}
const { fn: FN_SQL, fnWithoutSignRule: FN_WITHOUT_SIGN_RULE, signCheck: SIGN_CHECK } = extract(MIGRATION);

test('the extraction works on LF and CRLF text alike, and cuts the text as it is', () => {
  const lf = MIGRATION.replace(/\r\n/g, '\n');
  const crlf = lf.replace(/\n/g, '\r\n');
  const a = extract(lf), b = extract(crlf);
  assert.equal(b.fn, a.fn.replace(/\n/g, '\r\n'), 'the CRLF function is the LF one with CRLF endings');
  assert.ok(crlf.includes(b.fn) && lf.includes(a.fn), 'each is a verbatim slice of its text');
  assert.equal(a.fn.split('\n').length - a.fnWithoutSignRule.split('\n').length, 1, 'LF: exactly one line removed');
  assert.equal(b.fn.split('\r\n').length - b.fnWithoutSignRule.split('\r\n').length, 1, 'CRLF: exactly one line removed');
  assert.equal(b.signCheck.replace(/\r\n/g, '\n'), a.signCheck, 'the sign CHECK is the same rule');
});

before(() => { connectLocal(); });

test('resource_ledger_verify.sql: every row is ok on the migrated local database', () => {
  const rows = verify();
  assert.equal(rows.length, 26);
  assert.deepEqual(notOkAsserted(rows), [], `rows not ok: ${JSON.stringify(rows.filter((r) => r.ok !== true))}`);
});

// Each departure from the reviewed migration, made for a moment: the verify file must report it on
// exactly the rows that guard it, and be all ok again once it's undone (K2-DB01, K2-DB02).
// A role belongs to the cluster, not the database, so `db reset` doesn't remove one a killed run left:
// the mutation drops it first.
const ROLE = 'k2_1_probe_role';
const TBL = 'public.resource_ledger';
const FN = 'function public.resource_ledger_add(jsonb)';
const MUTATIONS = [
  // Privileges the migration doesn't grant (rows 7 to 13, and 20 to 25).
  { name: 'SELECT granted to authenticated', apply: [`grant select on ${TBL} to authenticated`], undo: [`revoke select on ${TBL} from authenticated`], rows: [8, 11] },
  { name: 'a column SELECT granted to anon', apply: [`grant select (amount) on ${TBL} to anon`], undo: [`revoke select (amount) on ${TBL} from anon`], rows: [9, 12] },
  { name: 'a column INSERT granted to service_role', apply: [`grant insert (amount) on ${TBL} to service_role`], undo: [`revoke insert (amount) on ${TBL} from service_role`], rows: [7, 12] },
  { name: 'DELETE granted to service_role', apply: [`grant delete on ${TBL} to service_role`], undo: [`revoke delete on ${TBL} from service_role`], rows: [7, 11] },
  { name: 'MAINTAIN granted to service_role', apply: [`grant maintain on ${TBL} to service_role`], undo: [`revoke maintain on ${TBL} from service_role`], rows: [7, 11] },
  { name: 'MAINTAIN granted to anon', apply: [`grant maintain on ${TBL} to anon`], undo: [`revoke maintain on ${TBL} from anon`], rows: [9, 11] },
  { name: 'SELECT granted to PUBLIC', apply: [`grant select on ${TBL} to public`], undo: [`revoke select on ${TBL} from public`], rows: [8, 9, 10, 11] },
  { name: 'service_role given the grant option on SELECT', apply: [`grant select on ${TBL} to service_role with grant option`], undo: [`revoke grant option for select on ${TBL} from service_role`], rows: [11, 13] },
  { name: 'SELECT granted to a role outside the four', apply: [`drop role if exists ${ROLE}`, `create role ${ROLE} nologin`, `grant select on ${TBL} to ${ROLE}`], undo: [`revoke select on ${TBL} from ${ROLE}`, `drop role ${ROLE}`], rows: [11] },
  { name: 'EXECUTE granted to anon', apply: [`grant execute on ${FN} to anon`], undo: [`revoke execute on ${FN} from anon`], rows: [21, 24] },
  { name: 'EXECUTE granted to authenticated', apply: [`grant execute on ${FN} to authenticated`], undo: [`revoke execute on ${FN} from authenticated`], rows: [22, 24] },
  { name: 'EXECUTE granted to PUBLIC', apply: [`grant execute on ${FN} to public`], undo: [`revoke execute on ${FN} from public`], rows: [20, 21, 22, 24] },
  { name: 'service_role given the grant option on EXECUTE', apply: [`grant execute on ${FN} to service_role with grant option`], undo: [`revoke grant option for execute on ${FN} from service_role`], rows: [24, 25] },
  // The schema and the function (rows 3 to 6, and 19).
  { name: 'a policy on the table', apply: [`create policy "K2-1 probe" on ${TBL} for select to authenticated using (true)`], undo: [`drop policy if exists "K2-1 probe" on ${TBL}`], rows: [3] },
  { name: 'the sign CHECK weakened to CHECK (true), keeping its name',
    apply: [`alter table ${TBL} drop constraint resource_ledger_sign`, `alter table ${TBL} add constraint resource_ledger_sign check (true)`],
    undo: [`alter table ${TBL} drop constraint if exists resource_ledger_sign`, `alter table ${TBL} add constraint resource_ledger_sign check (${SIGN_CHECK})`], rows: [4] },
  // Widened rather than narrowed (K2-2): the ledger may already hold rows (the economy's API tests run
  // first), which a narrower key could reject. A key with an extra column still lets two rows share a
  // day, source and resource. The undo drops only a key that exists, so it can't fail halfway.
  { name: 'the primary key widened to (day, source, resource, amount), keeping its name',
    apply: [`alter table ${TBL} drop constraint resource_ledger_pkey`, `alter table ${TBL} add constraint resource_ledger_pkey primary key (day, source, resource, amount)`],
    undo: [`alter table ${TBL} drop constraint if exists resource_ledger_pkey`, `alter table ${TBL} add constraint resource_ledger_pkey primary key (day, source, resource)`], rows: [4] },
  { name: 'amount made nullable', apply: [`alter table ${TBL} alter column amount drop not null`], undo: [`alter table ${TBL} alter column amount set not null`], rows: [5] },
  { name: 'the default of count changed', apply: [`alter table ${TBL} alter column count set default 1`], undo: [`alter table ${TBL} alter column count set default 0`], rows: [5] },
  { name: 'a trigger on the table',
    apply: ['create function public.k2_1_probe_trigger() returns trigger language plpgsql as $$ begin return new; end $$',
            `create trigger k2_1_probe before insert on ${TBL} for each row execute function public.k2_1_probe_trigger()`],
    undo: [`drop trigger if exists k2_1_probe on ${TBL}`, 'drop function if exists public.k2_1_probe_trigger()'], rows: [6] },
  { name: 'the function replaced without its sign rule, keeping its signature and grants', apply: [FN_WITHOUT_SIGN_RULE], undo: [FN_SQL], rows: [19] },
];
for (const m of MUTATIONS) {
  test(`resource_ledger_verify.sql reports ${m.name}, on row ${m.rows.join(', ')}`, () => {
    try {
      for (const sql of m.apply) query({ sql });
      assert.deepEqual(notOkAsserted(verify()), asserted(m.rows));
    } finally {
      for (const sql of m.undo) query({ sql });
    }
    assert.deepEqual(notOkAsserted(verify()), [], 'all ok again once it is undone');
  });
}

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
