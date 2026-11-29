# Kingdoms K-2: report (#84)

**The plan is [`docs/kingdoms-k2-plan.md`](kingdoms-k2-plan.md):** revision 2, accepted and merged as PR #125 (`a31e9a0`, 2026-11-28). `main`'s CI run 46176347600 passed on that commit.
- **The design baseline** is [`docs/kingdoms-scope.md`](kingdoms-scope.md) (K-0, with amendment 1), and K-1 as built ([`docs/kingdoms-k1-report.md`](kingdoms-k1-report.md)).
- **The owner's decisions OD-1 to OD-5** are ratified (plan section 4).
- **The stages:** five, each with its own authorization and review gate (plan section 3). K2-2's acceptance conditions, Q1 to Q7, are in plan 3.1.
- **The plan document isn't edited.** Its section 9 describes the plan at its review gate; the current status is here, on #84 and in `CLAUDE.md`.

## 1. K2-1: the database (authorized by the owner, 2026-11-28)

**Status: accepted and merged** as PR #126 (`83215b6`, 2026-11-29), after its final independent review at `3f8e6ce` with zero outstanding findings. `main`'s CI run 46304505329 passed (engine 116, browser 365, pgTAP 360, API 88 with 4 skipped). The review corrections are in 1.7 and 1.9. The owner authorized K2-1 on the verified merge of the plan ("PR 125 authorized for merge and then K2-1 is authorized pending the verified merge"). The review of `4229232` accepted the architecture and the seven decisions in 1.2, and asked for three corrections, K2-DB01 to K2-DB03. The owner authorized them, with the test-run lock the review recommended (2026-11-29).
- **Nothing calls the new function** until K2-2.
- **Local only:** applied to the local stack, and run in CI. No production migration and no deploy (that's K2-5).
- **Not authorized:** K2-2 and the later stages, any production step, activation and balancing values. Kingdoms stay closed.

### 1.1 What it adds

**`supabase/migrations/20261128120000_resource_ledger.sql`**, as plan 2.6:

- **`public.resource_ledger`:** daily totals.

  | Column | Type | |
  |---|---|---|
  | `day` | `date` | `current_date`, the server's date, as the gold ledger |
  | `source` | `text` | one of plan 2.6's six sources |
  | `resource` | `text` | `ore`, `food`, `wood` or `material` |
  | `amount` | `bigint` | the day's total for that source and resource |
  | `count` | `int` | the number of requests that recorded a non-zero amount for it |

  - **The primary key** `resource_ledger_pkey`: `(day, source, resource)`.
  - **The CHECKs:**
    - `resource_ledger_source`: exactly `production`, `material_drop`, `construction`, `refund`, `admin_correction` and `forfeit_release`. **There's no `forfeit_delete`:** deletion forfeits aren't recorded (K2-B03a);
    - `resource_ledger_resource`: exactly the four stock keys;
    - `resource_ledger_sign`: `production`, `material_drop` and `refund` totals at least 0; `construction` and `forfeit_release` at most 0; `admin_correction` either;
    - `resource_ledger_count`: at least 0.
  - **Access:** RLS on, with no policy. Everything is revoked from PUBLIC, `anon`, `authenticated` and `service_role`; then `service_role` is granted SELECT only, for the admin function's reads (K2-4). **Nobody writes the table except the function.**

- **`public.resource_ledger_add(p_entries jsonb) returns integer`:** `security definer`, `search_path` fixed to `public`. Execute is revoked from PUBLIC, `anon` and `authenticated` by name (Supabase's default privileges grant it to the last two), and granted to `service_role`.
  - **Its argument:** one request's entries, as a JSON array of up to 24 objects, each exactly `{ "source", "resource", "amount" }`:
    - `source` and `resource` are strings from the lists above;
    - `amount` is a JSON number (a string such as `"5"` is refused), whole, within JavaScript's safe integers (±9,007,199,254,740,991, plan 2.1), with its source's sign.
  - **It records all of them, or none.** Anything else (not an array, more than 24 entries, an entry that isn't an object, a missing or extra key, a wrong type, an unknown source or resource, a fraction, an amount out of range, the wrong sign, or two entries for the same source and resource) raises **`MRARG`** (`bad_arguments`), and nothing is recorded.
  - **Each non-zero amount** is added to today's row for its source and resource, whose `count` rises by 1. **A zero amount records nothing,** and an empty array is accepted and records nothing.
  - **It returns** the number of rows it changed.
  - **The rows are written in one statement, in a fixed order,** so two requests adding to the same rows lock them in the same order.

**The checks,** in `supabase/checks/`, all read-only:
- **`resource_ledger_precheck.sql`:** 7 rows:
  - no table and no `resource_ledger_*` function yet (rows 2 and 3, expected `none`);
  - the gold ledger, `public.ledger`, exists (row 4), **with no CHECK constraint** (row 5, expected `none`);
  - the migration history (rows 6 and 7).
- **`resource_ledger_verify.sql`:** 26 rows, each with an `ok` (19 in the first version; revised for K2-DB01 and K2-DB02, 1.7):
  - the table, RLS on, and no policy;
  - **the schema, exactly as reviewed:** each constraint's definition, so the primary key's columns and each CHECK's rule (row 4); each column's type, NOT NULL and default (row 5); no trigger (row 6);
  - **what each role can do,** at table and column level (as K-1's K1-DB03), `MAINTAIN` included: `service_role` reads every column and writes none; `authenticated` and `anon` have nothing; PUBLIC has nothing in the table's or the columns' ACLs;
  - **the access lists themselves:** besides the owner, the table's is exactly `service_role SELECT` and the function's exactly `service_role EXECUTE`, neither with grant option; no column has one. So a grant to any role is reported, not only to the four named;
  - **no grant option** for `service_role`, on the table, any column or the function;
  - the function: its signature, only one of that name, `integer`, `security definer`, `search_path`, **its definition's md5** (`6613f79f…`, row 19), and execute for `service_role` only;
  - the history entry.
  - **Every row fails when the table or the function is missing,** except the history row.
  - It needs PostgreSQL 17 or later, for `MAINTAIN`. Production and the local stack are 17.11.
- **`resource_ledger_state.sql`:** one row: the table, its row count, the function, the md5 of its definition, its owner, and the history.

**The rollback,** `supabase/rollback/20261128120000_resource_ledger_down.sql`, drops the function and the table.
- **Only while no deployed `game` or `admin` function calls the function.** Once K2-2's functions are deployed (K2-5, Gate C), their previous versions are redeployed first.
- **It deletes every ledger row.** While the economy has never opened, the table is empty: `resource_ledger_state.sql` shows `ledger_rows` 0. Rows present mean the economy has run, and the rollback is then a stop for review.

**The gold ledger isn't changed.** Its `kingdom` source already exists: K-1 writes a claim's cost (`game`) and a revoke's refund (`admin`) to it. K2-2 adds building costs and cancel refunds under it, with no database change. The precheck's row 5 and a pgTAP test establish that nothing constrains its source.

**Kept unchanged** (plan 2.6): `kingdom_claim()`, `kingdom_release()`, `kingdom_revoke()`, `save_hero_with_rewards()`, and every K-1 table and function.

### 1.2 Decisions made in K2-1

Plan 2.6 names the table and the function, following the gold ledger, but not the function's signature. These are K2-1's choices, for the review:

| Decision | Why |
|---|---|
| **One call per request, all or nothing** (a jsonb array), rather than the gold ledger's one call per entry | A request's entries are recorded together or not at all. A malformed or partial request records nothing, so the ledger keeps its contract: it can undercount, never overcount (plan 2.6) |
| **Two entries for the same source and resource are refused,** not summed | K2-2 totals a request's deltas by source (plan 2.6). A duplicate means a caller bug, which should fail loudly. It also gives `count` one meaning: the number of requests |
| **A zero amount records nothing,** and isn't counted | A request that settles with nothing produced shouldn't inflate `count` |
| **The resource key is `material`,** not a display name | The stock key of plan 2.2. OD-4's "Essence" is a working name, settled before K2-3; the name players see can change with no migration |
| **`service_role` reads the table and can't write it** | Stricter than the gold ledger, which keeps Supabase's default grants for `service_role`. Writes go only through the function, with its checks |
| **The sign and source rules are also table CHECKs** | Defence in depth: a write that bypassed the function still couldn't record a negative production or an unknown source |
| **The day is `current_date`** | As the gold ledger: the database server's date (UTC on Supabase) |

**A total past its type's range:** a daily total past `bigint`'s range, or a `count` past `int`'s, fails the call (`22003`). At safe-integer amounts that needs about a thousand maximal entries in one day. **The call then fails whole** (tested, K2-DB03): rows the statement had already updated are left as they were, and it is logged and lost like any failed ledger write.

### 1.3 The tests

**pgTAP, 138,** `supabase/tests/resource_ledger.test.sql` (87 in the first version; 1.7). One transaction, rolled back. It empties the ledger at the start, so totals are exact. **Every refused write or call is followed at once by a check that the ledger is exactly as it was** (its whole contents, compared as one value). A refused read changes nothing, so it isn't followed by one.

| Area | What is tested |
|---|---|
| **The table** | It exists; its columns and types; each column NOT NULL, and the two defaults; the primary key; RLS on, no policy; `anon` and `authenticated` with nothing on the table or any column, `MAINTAIN` included; `service_role` reads every column and writes none, with no grant option; PUBLIC has nothing; **the access list, besides the owner, exactly `service_role SELECT`,** and no column access lists |
| **Its CHECKs, written directly as the owner** | An unknown source (`forfeit_delete`), an unknown resource (`gold`), a negative production total, a positive construction total, a negative count: each refused (`23514`), each followed by the ledger still empty |
| **The function's declaration** | Its signature and `integer` return, only one of that name, `security definer` with `search_path` public, execute for `service_role` only, **no grant option, and the access list exactly `service_role EXECUTE`** |
| **Roles** | `authenticated` and `anon`: calling it refused (`42501`), then the ledger unchanged; reading the table refused. `service_role`: calls it, reads the table, and can't insert, update or delete directly (`42501`), each followed by the ledger unchanged |
| **Recording** | An empty request records nothing. Producing 30 ore and spending 30 records both, not a net 0, with the material drop. A second request adds to the total and raises the count to 2, leaving the other rows alone. A zero records nothing and makes no row; beside a non-zero amount, only that one counts. A refund, a release's forfeit and corrections of either sign. All 24 sources and resources in one request: 24 rows. The safe-integer bounds, both signs, exactly |
| **Refusals (`MRARG`), 24** | Null; an object; a string; more than 24 entries; an entry that isn't an object; a missing amount; an extra key; a source or resource that isn't a string; an amount as a string, or null; `forfeit_delete`; `gold`; `essence` (a display name, not the key); a fraction; past each safe-integer bound; negative production, material drop and refund; positive construction and release forfeit; a duplicate, and a duplicate where one is zero. **After each of them, the ledger is exactly as it was** |
| **All or nothing, when the request is refused** | Good entries on both sides of a bad one: refused, and none of them recorded |
| **All or nothing, when a valid request fails as it runs** (K2-DB03) | A valid three-entry request whose ore total would pass `bigint`'s range fails (`22003`): the food row, updated before it in the statement, is back as it was, and the wood row after it was never made. A valid request whose count would pass `int`'s range fails the same way, leaving the row before it unchanged |
| **The gold ledger** | No CHECK on it; `ledger_add('kingdom', …)` records a cost and a refund, counted under `kingdom` |

**The check files, 25,** `tests/db/resource-ledger-checks.test.mjs` (13 in the first version, 24 in the second; 1.7, 1.9), run exactly as written on the local stack, as K-1's `kingdom-checks.test.mjs`:
- **the verify file:** all 26 rows ok on the migrated database;
- **20 departures from the reviewed migration,** each made for a moment and then undone. **Each is reported on exactly the rows given,** and all are ok again once it's undone:

  | Departure | Rows |
  |---|---|
  | SELECT to `authenticated` | 8, 11 |
  | a column SELECT to `anon` | 9, 12 |
  | a column INSERT to `service_role` | 7, 12 |
  | DELETE to `service_role` | 7, 11 |
  | **`MAINTAIN` to `service_role`** | 7, 11 |
  | **`MAINTAIN` to `anon`** | 9, 11 |
  | SELECT to PUBLIC | 8, 9, 10, 11 |
  | **`service_role`'s SELECT with grant option** | 11, 13 |
  | **SELECT to a role outside the four** | 11 |
  | EXECUTE to `anon` | 21, 24 |
  | EXECUTE to `authenticated` | 22, 24 |
  | EXECUTE to PUBLIC | 20, 21, 22, 24 |
  | **`service_role`'s EXECUTE with grant option** | 24, 25 |
  | a policy on the table | 3 |
  | **the sign CHECK replaced by `CHECK (true)`, keeping its name** | 4 |
  | **the primary key on `(day, source)` only, keeping its name** | 4 |
  | **`amount` made nullable** | 5 |
  | **`count`'s default changed** | 5 |
  | **a trigger on the table** | 6 |
  | **the function replaced without its sign rule,** keeping its signature and grants | 19 |

  The md5 row (19) is asserted where the checkout is LF, as CI's is; on a CRLF checkout it's reported, not asserted (K-1's report 1.3). **What the mutations put back** (the function's statement, the sign CHECK's rule) is cut from the migration as it is, whatever its line endings, and a test checks the cut on LF and CRLF text (1.9);
- **the state file:** the objects, the owner and the history, and two rows on a day of their own counted, then removed. The md5 is reported, not asserted (1.4);
- **the precheck:** on the migrated database it names the table and the function (rows 2 and 3), and row 5 is `none`; **a CHECK added to the gold ledger** is reported on row 5, then dropped.

**The shared helper.** `tests/db/local-db.mjs` holds the local-only query helper, moved from `kingdom-checks.test.mjs`. The move is pure: `connectLocal()` wraps the same local-URL check (and now takes the test-run lock), and `query()` refuses to run before it. **K-1's assertions are byte-identical,** and its four tests pass.

**The check-file tests change the local database for a moment.** Each grant, policy, constraint or trigger is undone in a `finally`. **Two runs at once interfered** in the first version's evidence (1.4), so the database tests now run under a lock (1.7), which fails closed (1.9). A run that's killed in between can still leave a change behind; both suites then fail loudly, and `npx supabase db reset` restores the database.

### 1.4 Evidence (local, the owner's laptop, 2026-11-28)

**The first version, at `4229232`.** The corrected head's evidence is in 1.8. Row numbers here are the first version's verify rows.

- **The migration from scratch:** `npx supabase db reset` applied every migration, `20261128120000_resource_ledger.sql` last, with no error.
- **`npm run test:db`, three clean runs.** Each run: pgTAP **309 of 309** (news 42, pending rewards 40, Kingdoms 140, the resource ledger 87), and API tests **76 passed** with the 4 opt-in tests skipped (63 before, plus the 13 check-file tests).
  - **Two earlier attempts at run 3 failed,** and neither failure was in the code. A run started before a session restart was never stopped. It went on in the background, and its check-file tests changed the database while the later attempts ran:
    - a brief DELETE grant to `service_role` failed 10 pgTAP tests;
    - a brief CHECK on the gold ledger failed 1.
  - **Both suites caught the interference, as they should.** Once that run had finished, nothing else was running. After a reset, run 3 passed clean.
- **The checks, on the migrated database:**
  - `resource_ledger_verify.sql`: all 19 rows `ok`;
  - `resource_ledger_precheck.sql`: rows 2 and 3 name the table and the function (they exist locally); row 4 `true`; row 5 `none`; row 7 records `20261128120000`;
  - `resource_ledger_state.sql`: the table present, 0 rows, the function present, owner `postgres`, history recorded, **definition md5 `6613f79f4c0ee9d6bc1d9fc6d39b1ce9`**, measured on the LF migration (all the new files are LF).

**Mutation checks** (local only, never committed). Each mutation replaced one rule in a copy of the migration. The copy was applied after the down file, through `psql` in the local database container, as one transaction. Then the ledger's pgTAP file ran, and the check-file test too for the four privilege mutations. Afterwards the down file and the original migration were applied again.

| Mutation | pgTAP tests that failed | Check-file tests that failed (of 13) |
|---|---|---|
| M1: the function allows negative production, material drops and refunds | 4: the three sign refusals, and the all-or-nothing request (the table's CHECK then raises `23514`, not `MRARG`) | not run |
| M2: duplicates not refused | 4: both duplicate refusals, and the ledger unchanged after the refusals and after the all-or-nothing request | not run |
| M3: zero amounts recorded | 3: a zero records nothing, makes no row, and isn't counted beside a non-zero amount | not run |
| M4: a repeat doesn't raise `count` | 1: the count rising to 2 | not run |
| M5: an amount written as a string accepted | 4: the string and null amounts, and the ledger unchanged after the refusals | not run |
| M6: no safe-integer bound | 4: both bounds, and the ledger unchanged | not run |
| M7: `authenticated` keeps execute | 2: the grants, and `authenticated`'s call refused | 7: every test before the one that grants `authenticated` execute. That test's revoke also removed the mutation's grant, so the tests after it passed |
| M8: `service_role` keeps Supabase's default table privileges | 12: its privileges, its direct insert, update and delete, and the totals after its delete | 10: every verify-based test; the state test and both precheck tests passed |
| M9: extra keys accepted | 3: the extra key, and the ledger unchanged | not run |
| M10: fractional amounts accepted (rounded) | 3: the fraction, and the ledger unchanged | not run |
| M11: no fixed `search_path` | 1: the declaration | 10: every verify-based test; the state test and both precheck tests passed |
| M12: the table's sign CHECK dropped | 9: the two direct inserts, the empty ledger after them, and the totals they then changed | not run |
| M13: `anon` keeps Supabase's default table privileges | 2: its privileges, and its read refused | 10: every verify-based test; the state test and both precheck tests passed |

**All 13 were caught. After the original was restored,** the pgTAP file and the check-file test passed again.
- **The method was fixed twice on the way,** and neither fix changed a result:
  - `supabase db query` runs one statement per file, so the first attempt applied nothing. It was switched to `psql`;
  - the failing tests' names were parsed from pgTAP's `# Failed test` lines, and the mutation's replacement text is inserted literally (JavaScript's `replace()` had turned M11's `$$` into `$`).
- **Atomicity wasn't a separate mutation in the first version.** A PL/pgSQL error aborts the whole call, so all or nothing holds wherever the insert sits. **Superseded** (K2-DB03, 1.7): M14 now swallows an overflow row by row, and the new overflow tests catch it.

**The rollback, rehearsed locally,** as the K-1 procedure applies a down file (one transaction):
1. **Before:** `resource_ledger_state.sql` showed the table and the function, 0 rows, and md5 `6613f79f…`.
2. **The down file,** through `psql -1`: `DROP FUNCTION`, `DROP TABLE`.
3. **`resource_ledger_state.sql`:** no table, no function. The local history still records `20261128120000`: the down file doesn't change the history, as K-1's doesn't.
4. **`resource_ledger_precheck.sql`:** rows 2 and 3 `none`; row 4 `true`; row 5 `none`.
5. **Re-applied from the LF migration:** the same md5, `6613f79f4c0ee9d6bc1d9fc6d39b1ce9`, 0 rows, and all 19 verify rows `ok`.

**The closed-state run** (plan section 6, as K-1's Q2): the stack was restarted without `supabase/functions/.env` and reset, then `KINGDOMS_EXPECT_CLOSED=1 npm run test:db` was run. pgTAP **309 of 309**; API tests **59 passed**, 21 skipped (the open-state tests), 0 failed. That included the closed-state checks and all 13 check-file tests. The file was restored afterwards.

**The engine and browser suites,** unaffected by K2-1 (no client, engine or function change), three times each on the laptop, with the stack stopped for the browser runs:
- engine **110 of 110**;
- browser **365 of 365**.

**axe and screens:** not applicable. K2-1 changes no page.

### 1.5 Not done in K2-1

- **No change to the `game` or `admin` function,** the engine or the client. Nothing calls the function until K2-2, which collects the entries and writes them after the hero's save commits (plan 2.6).
- **No concurrency test.** Two requests adding to the same row at once are K2-2's, through the real `game` function.
- **No production access:** no precheck, migration or verify there. That's K2-5.
- **The ledger's reads** (for #86 and staff) are K2-4's, behind the economy capability (plan 2.8).

### 1.6 Deviations from the plan

- **The function's signature and rules** (1.2) are K2-1's decisions: the plan says only "following the gold ledger". The interface differs from `ledger_add(text, bigint)` (one call for a request's entries), and its privileges are stricter (`service_role` reads only).
- **The precheck also checks the gold ledger** (its rows 4 and 5): the plan's claim that the `kingdom` source needs no database change, checked where Gate A reads it.
- **From the review corrections** (1.7), all authorized by the owner on 2026-11-29:
  - **`npm run test:db` runs through `tests/db/run.mjs`,** under the test-run lock. Its two steps are unchanged;
  - **the verify file needs PostgreSQL 17** (`MAINTAIN`), which production has (17.11).
- **None in substance.**

### 1.7 Review corrections (the review of `4229232`, 2026-11-29)

The review accepted the ledger's architecture, its SQL, the security model, and **all seven decisions in 1.2**. It found no critical or high finding. **It asked for three corrections, which the owner authorized, with the test-run lock it recommended.** The migration is unchanged: the corrections are to its verification and its evidence.

| Finding | What changed | Its evidence |
|---|---|---|
| **K2-DB01:** the verify file checked constraint names and column types, not what they say | **Row 4** compares each constraint's full definition (`pg_get_constraintdef()`) with the reviewed text, so the primary key's columns and each CHECK's rule. **Row 5** compares each column's type, NOT NULL and default. **New row 6:** no trigger. **New row 19:** the function's definition md5. pgTAP adds NOT NULL for each column and the two defaults. **Found in the corrected head's rollback rehearsal:** rows 3 (no policy), 6 (no trigger) and 12 (no column access lists) read ok with the table gone, so they, and the access-list rows 11 and 24, now report `no table` or `no function` when the object is missing | **The check-file test:** a CHECK replaced by `CHECK (true)` under its own name, the primary key on `(day, source)` under its own name, a nullable `amount`, a changed default, a trigger, and the function without its sign rule, each reported on its row. **Against the first version's verify file** (from `4229232`, on the same local database), the weakened CHECK, the narrowed primary key and the nullable column each gave **no row not ok**: the gap the review found |
| **K2-DB02:** the privilege checks didn't cover `MAINTAIN` or grant options | `MAINTAIN` in every table-privilege row and pgTAP assertion. **New rows:** the table's and the function's access lists, besides the owner, exactly `service_role SELECT` and `service_role EXECUTE`, without grant option (11, 24); no column access lists (12); `service_role` holds no grant option on the table, a column or the function (13, 25). The access-list rows report a grant to any role, not only the four named. The privilege model is unchanged | **The check-file test:** `MAINTAIN` to `service_role` and to `anon`, SELECT and EXECUTE with grant option to `service_role`, and SELECT to a role outside the four, each reported on its rows. **Against the first version's verify file,** `MAINTAIN` to `service_role` and both grant options each gave **no row not ok** |
| **K2-DB03:** the report said every refusal was followed by an unchanged-ledger check; the suite compared once, after the group | **Every refused write or call is now followed at once by the comparison:** the 24 `MRARG` refusals, the five refused direct inserts, the refused calls by `anon` and `authenticated`, and `service_role`'s refused direct writes. **New: a valid request that fails as it runs.** A three-entry request whose `bigint` total overflows, and a two-entry request whose `int` count overflows: each fails (`22003`), and the rows the statement had already updated are back as they were. The report (1.2 and 1.3) now says what the suite does | **M14,** the function swallowing an overflow row by row (a partial record), is caught by the overflow tests (1.8) |
| **The test-run lock** (recommended, non-blocking; **its acquisition superseded by K2-DB04, 1.9**) | **`tests/db/lock.mjs`:** a lock file holding its holder's process id. `npm run test:db` (`tests/db/run.mjs`) takes it for the whole run, and names itself to its children (`CLICKMONSTER_DB_LOCK`); a check-file test run directly takes it in `connectLocal()`. **A second run is refused at once,** naming the run that holds it. A lock whose holder has exited is stale, and is taken over. **Its limits:** a test process orphaned by a killed parent isn't detected, and a run killed between a change and its undo can still leave the change behind (`db reset` restores) | **`tests/db-lock.test.mjs`** (4, in `npm test`): taken, refused to a second process while held, released; a stale lock taken over; a test file under a holding parent proceeds, and one not under it, or naming a process that doesn't hold it, is refused; releasing never removes another holder's lock |

**Carried forward** (not K2-1 blockers; each to its stage's review):

| | Due | What the stage must show |
|---|---|---|
| **K2-1-Q1: concurrent aggregate writes** | K2-2 | Real-stack tests: simultaneous successful requests adding to the same aggregate; multi-resource batches in opposite input orders; exact final amounts and counts, with no lost increment; a failed hero commit recording nothing |
| **K2-1-Q2: ambiguous responses and retries** | K2-2 | Refusing duplicates within a batch doesn't make the call idempotent: the same batch sent twice counts twice. **A ledger write is never retried automatically** after an ambiguous answer. The contract is at most once, after the hero's commit succeeded |
| **K2-1-Q3: exact aggregate representation** | K2-4 | A daily `bigint` total can pass JavaScript's safe range even when every entry is safe. **Large totals stay exact** across the database, PostgREST, the function and the browser (decimal strings, or another exact form) |
| **K2-1-Q4: the accounting day** | K2-4 and #86 | Production is recorded on the day its settlement commits, not the days it accrued: three days offline can appear in one day's totals. And because entries of either sign can be omitted, the guarantee is that **nothing uncommitted or duplicated is recorded,** not that every signed total is below its true value. Staff and #86's analysis read them so |
| **K2-1-Q5: the production rollout and rollback** | K2-5 | K1-5's safeguards: the exact migration history and pinned migration bytes; the function's fingerprint and owner; the Kingdom and pending-rewards contracts preserved; the ledger empty while dormant; anonymous and authenticated privilege probes; separate authorization for applying, deploying and rolling back |

**A wording correction, from the review's Q4:** 1.2 and plan 2.6 say the ledger "can undercount, never overcount". With entries of either sign, an omitted entry can move a signed total either way. What holds is that nothing uncommitted or duplicated is recorded (K2-1-Q4).

### 1.8 Evidence for the corrected head (local, the owner's laptop, 2026-11-29)

- **The migration from scratch:** `npx supabase db reset`, with no error. **The migration is unchanged** from `4229232`.
- **`npm run test:db`, three clean runs** through `tests/db/run.mjs`. Each run: pgTAP **360 of 360** (news 42, pending rewards 40, Kingdoms 140, the resource ledger 138), and API tests **87 passed** with the 4 opt-in tests skipped (63, plus 24 check-file tests). The lock file was gone after each run.
  - **These three ran before the fail-closed fix to rows 3, 6, 12, 11 and 24** (below). That fix changes only what those rows report when the table or the function is missing. With both present, as in every run, their values are the same. The closed-state run and CI ran the fixed file.
- **The lock, shown working:** with run 1 holding it, a second `npm run test:db` was refused at once (exit 1). It named the holder, `npm run test:db (pid 27176, since 2026-11-29T15:47:26.933Z)`. Run 1 was unaffected.
- **The closed-state run,** with the fixed verify file: the stack was restarted without `supabase/functions/.env` and reset, then `KINGDOMS_EXPECT_CLOSED=1 npm run test:db` was run.
  - pgTAP **360 of 360**;
  - API tests **70 passed**, 21 skipped (the open-state tests), 0 failed. That included the three Q2 closed-state checks and all 24 check-file tests.

  The file was restored afterwards.
- **The checks, on the migrated database:** `resource_ledger_verify.sql` all 26 rows `ok`; `resource_ledger_state.sql` md5 `6613f79f4c0ee9d6bc1d9fc6d39b1ce9`, 0 rows.
- **The first version's verify file against the review's cases** (from `4229232`, on the same database). For each case, its not-ok rows, then the new file's:

  | Case | First version | Corrected |
  |---|---|---|
  | the sign CHECK replaced by `CHECK (true)`, same name | none | 4 |
  | the primary key on `(day, source)`, same name | none | 4 |
  | `amount` nullable | none | 5 |
  | `MAINTAIN` to `service_role` | none | 7, 11 |
  | SELECT with grant option to `service_role` | none | 11, 13 |
  | EXECUTE with grant option to `service_role` | none | 24, 25 |

  Both files were all ok again afterwards.
- **The rollback, rehearsed again,** with the 26-row verify file:
  1. **Before:** all 26 rows `ok`; md5 `6613f79f…`, 0 rows.
  2. **The down file** (`psql -1`): `DROP FUNCTION`, `DROP TABLE`.
  3. **The state file** showed no table and no function. **Precheck** rows 2 and 3 `none`, row 4 `true`, row 5 `none`.
  4. **The verify file, with nothing installed:** 22 rows not ok, and four ok:
     - row 26 is the history, which the down file doesn't change;
     - **rows 3, 6 and 12 read ok with no table.** They were fixed to report `no table`, along with the access-list rows 11 and 24.
     - **Rehearsed again after the fix:** 25 rows not ok, and only row 26 ok.
  5. **Re-applied from the LF migration:** the same md5, and all 26 rows `ok`.

**Mutation checks, on the corrected suites** (as in 1.4: each mutation applied after the down file through `psql`, then the ledger's pgTAP file, and the check-file test for the four privilege mutations; then the original restored). With a refusal followed at once by its own unchanged-ledger check, **a mutation that lets one refusal through now also fails the checks after the refusals that follow it.** The ledger it changed no longer matches.

| Mutation | pgTAP tests that failed (of 138) | Check-file tests that failed (of 24) |
|---|---|---|
| M1: the function allows negative production, material drops and refunds | 4: the three sign refusals, and the all-or-nothing request (the table's CHECK raises `23514`, not `MRARG`) | not run |
| M2: duplicates not refused | 4: both duplicate refusals, the ledger after the second, and after the all-or-nothing request | not run |
| M3: zero amounts recorded | 3 | not run |
| M4: a repeat doesn't raise `count` | 3: the count rising to 2, **and the new count-overflow test** (the count no longer rises, so nothing overflows) | not run |
| M5: an amount written as a string accepted | 18: the string and null amounts, and every unchanged-ledger check after them | not run |
| M6: no safe-integer bound | 12 | not run |
| M7: `authenticated` keeps execute | 9: the grants (36), the access list (38), `authenticated`'s call refused (39), the still-empty checks after the `authenticated` and `anon` calls (40, 43), and the totals after the call it made (54, 57, 60, 61) | 11: every test before the one that grants `authenticated` execute (its undo removes the mutation's grant) |
| M8: `service_role` keeps Supabase's default table privileges | 16: its privileges (11), the access list (14), each direct write and the ledger after it (48 to 53), and the totals after its delete (54 to 58, 60 to 62) | 21: every verify-based test |
| M9: extra keys accepted | 20 | not run |
| M10: fractional amounts accepted (rounded) | 12 | not run |
| M11: no fixed `search_path` | 1: the declaration | 20: every verify-based test before the function-replacement test (its undo restores the original function) |
| M12: the table's sign CHECK dropped | 13: the two direct inserts it no longer refuses (27, 29), the still-empty checks after them and after the refused negative count (28, 30, 32), the still-empty checks after the `authenticated` and `anon` calls (40, 43), and the totals after them (54, 55, 57, 60, 61, 62) | not run |
| M13: `anon` keeps Supabase's default table privileges | 3: its privileges (9), the access list (14), its read refused (44) | 21: every verify-based test |
| **M14: an aggregate overflow swallowed row by row** (a partial record) | **7: both overflow tests and their state checks** | not run |

**All 14 were caught,** and the original passed again afterwards (0 failing).

**The engine and browser suites,** three times each on the laptop, with the stack stopped for the browser runs:
- engine **114 of 114** (110, plus the 4 lock tests);
- browser **365 of 365** (no page changes).

**axe and screens:** not applicable.

### 1.9 Re-review corrections (the re-review of `f6fc992`, 2026-11-29)

The re-review **resolved K2-DB01 to K2-DB03,** and accepted the fail-closed fix to the missing-object rows and the disclosure about the three earlier local runs. It found the five qualifications correctly recorded, and the migration unchanged. **It found one new problem, in the test-run lock, and made one non-blocking observation.** The owner authorized both (2026-11-29). **The migration and the verify file are unchanged** from `f6fc992`.

| Finding | What changed | Its evidence |
|---|---|---|
| **K2-DB04:** two runs starting at once could both take the lock | **The previous lock had two gaps.** It created the file, then wrote the holder into it. A competing process could see the file empty in between, take it for stale, remove it, and take the lock too. Two processes taking over the same stale lock could also remove each other's. **Now the lock is created whole, and fails closed.** The holder's details are written to a file of the process's own, which is then hard-linked to the lock's name. The link fails if the lock exists, so exactly one process creates it, and it never exists half-written. **An existing lock always refuses a new run,** whether its holder is live, has exited, or the file can't be read. Nothing removes a lock but its holder: a lock left by a run that was killed outright is removed by hand, after checking that no database test process remains. The message names the holder and the file. The documented limits (an orphaned test process, an interrupted temporary change) are kept | **`tests/db-lock.test.mjs`, 6** (4 before): taken, refused while held, released; **a stale lock refused and left as it was**; **an unreadable lock refused and left as it was**; a test file under its holding parent proceeds; release never removes another holder's lock; and **8 processes starting at the same instant, in each of 6 rounds: exactly one takes the lock, the 7 others are refused, it's released, and no process's own file is left.** **Against the previous lock** (from `f6fc992`, by the same method, 30 rounds of 8): every round had more than one holder (2 or 3). **The new lock, 30 rounds:** exactly one in each, with no racer starting late |
| **CRLF checkouts** (non-blocking) | The check-file test cut the function's statement and the sign CHECK's rule from the migration with patterns that assumed LF, so on a CRLF checkout it failed before its md5 exception could apply. **The cut now works whatever the line endings, and takes the text as it is,** so what a mutation puts back is byte for byte what was applied. The migration isn't changed, and line endings aren't enforced | **A new check-file test** cuts LF and CRLF text: the CRLF statement is the LF one with CRLF endings, each is a verbatim slice, exactly one line is removed, and the sign rule is the same. **The old patterns, on CRLF text,** found neither the sign rule nor the sign CHECK. **A real CRLF run:** the migration was converted to CRLF locally and applied with `db reset`. The function's md5 was `1467c7f9319d2e3bffb76b740f95bbf6`, not the LF `6613f79f…`. All 25 check-file tests passed, with row 19 reported rather than asserted. The LF file was put back byte for byte (the same SHA-256, no diff), and `db reset` gave `6613f79f…` again |

### 1.10 Evidence for the re-review corrections (local, the owner's laptop, 2026-11-29)

- **`npm run test:db`, three clean runs** under the new lock. Each run: pgTAP **360 of 360**, and API tests **88 passed** with the 4 opt-in tests skipped (63, plus the 25 check-file tests). No lock was left after any run.
- **A stale lock refuses a run:** a lock file naming an exited process was left in place, and `npm run test:db` was refused (exit 1). The message named the holder and the file, and the lock was left as it was. It was then removed by hand, and the three runs above followed.
- **The race:**
  - `tests/db-lock.test.mjs`, 6 of 6. Its race test: 8 processes, 6 rounds, exactly one holder in each;
  - the control, by the same method, 30 rounds of 8 each: the previous lock gave more than one holder in **30 of 30** rounds, and the new one in **0 of 30**.
- **The CRLF run:** described in 1.9.
- **The engine and browser suites,** three times each, with the stack stopped:
  - engine **116 of 116** (the lock's tests are 6, from 4);
  - browser **365 of 365**.
- **Not run again:** the closed-state run, the mutation checks and the rollback rehearsal. The migration, the verify file and the pgTAP file are unchanged from `f6fc992`, and their evidence is in 1.8. The check-file test changed only in how it cuts the migration's text (1.9), and it ran in every database run above.
