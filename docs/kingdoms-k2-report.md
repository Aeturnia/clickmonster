# Kingdoms K-2: report (#84)

**The plan is [`docs/kingdoms-k2-plan.md`](kingdoms-k2-plan.md):** revision 2, accepted and merged as PR #125 (`a31e9a0`, 2026-11-28). `main`'s CI run 46176347600 passed on that commit.
- **The design baseline** is [`docs/kingdoms-scope.md`](kingdoms-scope.md) (K-0, with amendment 1), and K-1 as built ([`docs/kingdoms-k1-report.md`](kingdoms-k1-report.md)).
- **The owner's decisions OD-1 to OD-5** are ratified (plan section 4).
- **The stages:** five, each with its own authorization and review gate (plan section 3). K2-2's acceptance conditions, Q1 to Q7, are in plan 3.1, and traced in 2.3.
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

## 2. K2-2: the engine and the functions (authorized by the owner, 2026-11-29)

**Status: accepted and merged** as PR #127 (`402ea09`, 2026-11-30), after its final independent re-review at `a829dca` with zero outstanding findings (the zero-duration check accepted as an equivalent mutant). `main`'s CI run 46413885148 passed (engine 156, browser 371, pgTAP 360, API 111 with 7 skipped). The review corrections are in 2.7. The owner authorized K2-2 on the verified merge of K2-1 ("Merge authorization granted and K2-2 is authorized to proceed pending the successful merge and CI"). `main`'s CI run 46304505329 passed on the merge, `83215b6`.
- **Everything ships dormant.** `KINGDOM_ECONOMY` is off and every parameter unset, so the economy is closed in the browser and in both functions as shipped. No balancing value is chosen.
- **No production step and no deploy.** Netlify publishes the site on merge (2.9 of the plan): the players' banner and the console's multiplier guard (Q7) ship with it, and both work with the deployed `game` v16 and `admin` v9.
- **Not authorized:** K2-3 and the later stages, any production step, activation and balancing values. Kingdoms stay closed.

### 2.1 What it adds

**`public/js/data/kingdom-economy.js`** (new), plan 2.1:
- **`KINGDOM_ECONOMY = false`,** and every parameter `null` (unset). `'unlimited'` is allowed only for `MATERIAL_CAP`, `STORAGE_CAP`'s entries and `MAX_BUILDING_LEVEL`, and refused for the last until K-3 gives a rule for the levels beyond the tables.
- **`validateEconomy(params)`** returns every problem it finds: an unset or unknown parameter; a wrong type; a value out of its domain; a table of the wrong length, or with index 0 used; a cost without exactly its five keys; an unsafe number; a construction longer than 10⁹ seconds (so every finish time stays far inside the safe range). **The bootstrap check (Q4):** some producing building's first level must cost only gold and the material, and the material it needs must be obtainable (a drop chance above 0 somewhere) and keepable (within `MATERIAL_CAP`).
- **`economyOpen()`,** the one predicate: Kingdoms open, the switch on, and no problem. The browser and both functions use it.
- **`TEST_ECONOMY`,** explicit test values chosen so the tests can see each rule (a mine making 1 ore a second, small caps, a material that always drops). It applies only with `KINGDOM_ECONOMY_TEST=1` **and** Kingdoms' own test configuration (`KINGDOMS_TEST=1` and the local gateway).

**`public/js/engine/kingdom-economy.js`** (new), plan 2.2 and 2.3:
- **`readEconomy()`:** a K-1 Kingdom (only `plot` and `claimedAt`) reads as empty. Any economic field present means all six must be, each well formed: otherwise it's malformed, refused and never repaired (Q3).
- **`settle(kingdom, now, params)`:** scope 5.9's six steps, exactly. A K-1 Kingdom's first settlement starts its clock and owes nothing. `now <= clock` changes nothing (Q6). A construction's finish splits the interval, applies the level and raises `rev`.
- **Exact arithmetic (Q2):** `OUTPUT × (t1 − t0) + rem` is taken in `BigInt`, so it is exact and can't overflow, whatever the interval or the cap. Only whole safe integers are written back: nothing `BigInt` is stored. `'unlimited'` is the largest safe integer, a ceiling that behaves as a cap, so path independence holds there too.
- **`startConstruction()`:** refused unless the building is one of the four, the `rev` and the level are what the player saw (K2-B02, K2-B02a), nothing is under way, the level is below the maximum, and the stock and carried gold suffice. It pays, records `paid`, a new random UUID, `startedAt` and `finishAt = at + BUILD_TIME × 1000` (Q1), and raises `rev`. `at` is the settled clock, never an earlier time (Q6).
- **`cancelConstruction()`:** the construction id must be the one under way; one whose finish has come has already finished (settled first); the refund is exactly `paid`, gold to carried gold (OD-2), and a refunded stock above its cap is kept. A refund that would pass the safe range is refused. `rev` rises.
- **`addMaterial()`:** adds up to the cap, and never reduces a stock already above it (Q5).
- **`projectEconomy()`:** the settled state of a copy, for show.

**`public/js/engine/kingdom.js`:** release is refused while a construction is under way (question 11), and for a malformed Kingdom; it returns the stock given up. `economyReady()` checks Kingdoms open, the economy open, the Kingdom Zone, no fight, and a Kingdom.

**`public/js/engine/battle.js`** (plan 2.4): the material's own roll, after the gem and relic roll, which is unchanged. **Only** while the economy is open, for a hero with a settled, well-formed Kingdom, on an ordinary kill. The chance is `MATERIAL_CHANCE(level) × the variant's effect × mult('materials')`. Everyone else's loot consumes no further random number. The log says what was gathered, or that the storage is full. `rollLoot()` gains one argument (`battleAction()` passes it), the only change to an existing engine signature.

**`public/js/engine/world-config.js`:** `MULT_KEYS` gains `materials` ("Kingdom materials"). A configuration without it reads as 1.

**The `game` function** (plan 2.5, 2.6):
- **Settlement** once per request, beside `applyRegen()`, at the request's one server time, only while the economy is open and for a hero with a Kingdom. A malformed Kingdom is logged and left as stored.
- **`kingdomStart { plotId, building, fromLevel, rev }`** and **`kingdomCancel { plotId, constructionId }`.** The ownership instance is checked against the plot the hero holds now, read in the request: a different one is `plot_changed` (409), and nothing is sent again. A changed `rev`, level or construction is `kingdom_changed` (409). Both join `FAST_ACTIONS`.
- **Release** settles first, and ledgers the settled stock as `forfeit_release`.
- **A kill's material** is ledgered as `material_drop`.
- **The ledgers:** a start's gold and a cancel's refund under the gold ledger's `kingdom` source; the resource entries, by source, collected as they happen. Both are written only after the hero's save commits. **The resource entries go in one `resource_ledger_add()` call, at most once, never retried** (K2-1-Q2).

**The `admin` function** (plan 2.5, 2.8):
- **`meta.kingdoms.economy = { version: 1, open }`.** `admin` v9 has no such key.
- **The hero editor's corrections** (`patch.kingdom: { stock, levels }`): refused while the economy is closed; the Kingdom is settled first, at the request's time, so a corrected level applies only from the correction; a building under construction keeps its level; a level is at most the maximum. Ledgered as `production` and `admin_correction`, after the save.
- **The plot record and the player view** carry `economy`: a settled projection while open, never saved; the state as stored while closed.
- **Other edits** don't settle, so they leave the Kingdom exactly as stored.

**The client (Q7),** in the same change as `MULT_KEYS`:
- **The players' banner** leaves out the `materials` multiplier while the economy is closed, and an event with nothing else to show isn't shown.
- **The console:** `loadCap()` reads the economy's capability. With none (`admin` v9 or v8), the `materials` field is shown disabled, saying the server doesn't support it yet, and it is never sent: disabled fields aren't in the form's data, and the multipliers sent are filtered by the capability too. With the capability, it's editable, with a notice while the economy is closed. A moderator's read-only line lists it only when the server knows it.

**The fake backend** (`tests/ui/harness.mjs`): `new FakeBackend({ adminEconomy: 'closed' | 'open' })` for `meta`'s economy shape; `kingdomStart` and `kingdomCancel`, refused while the economy is closed, as the server refuses them.

**CI and the local configuration:** CI's database job now writes `KINGDOM_ECONOMY_TEST=1` beside `KINGDOMS_TEST=1` (a workflow change). The local stack has three configurations: no `supabase/functions/.env` (both closed); `KINGDOMS_TEST=1` (Kingdoms open, the economy closed); both lines (both open).

### 2.2 Decisions made in K2-2, for the review

| Decision | Why |
|---|---|
| **A malformed K-2 state refuses the economy, not the hero.** Settlement leaves it exactly as stored (logged), and the economy's actions, corrections and release are refused; ordinary play goes on and preserves it | Plan 2.2 and Q3 say "refused". Refusing every request would lock the hero out of the game; repairing would guess. **A gap, stated:** such a Kingdom can't be released, corrected, or (if its construction is malformed) revoked, because K1-1's revoke raises `MRARG`. It can be removed only by a direct database repair under the owner's authorization. K1-1's functions are unchanged |
| **`BigInt` inside settlement**, nothing `BigInt` stored | Q2's alternative to splitting intervals: exact for any interval and any cap, including `'unlimited'`, and deterministic. Results are checked safe integers before they're written |
| **`'unlimited'` is a ceiling of `Number.MAX_SAFE_INTEGER`** | No stock may pass the safe range (Q2). The ceiling behaves as a cap, so path independence still holds |
| **`STORAGE_CAP` covers ore, food and wood; `MATERIAL_CAP` the material** | Plan 2.1 names both. The material isn't produced, so the storehouse doesn't raise its cap |
| **A K-1 claim still writes only `{ plot, claimedAt }`** | Plan 2.5: the Kingdom starts empty. Its fields appear at its first settlement, with the clock at that time |
| **The `materials` multiplier's variant effect:** with `'drop'`, the variant's own drop factor; with a number, that number for any variant and 1 for a plain monster | Plan 2.1's two forms |
| **The material log line** is written by the engine | The server needs it to award the drop. The battle's styling and the outcome card are K2-3's |
| **Refusal codes:** `kingdom_changed` (409) for a changed `rev`, level or construction; `plot_changed` (409) for another ownership instance | Plan 2.7: the client reloads on either and sends nothing more |
| **The three local configurations,** and `KINGDOM_ECONOMY_EXPECT_CLOSED=1` for the economy-closed run | Plan 3.1's switches row: K-1 may open without K-2 |
| **Bounds the plan didn't fix:** `MAX_BUILDING_LEVEL` at most 1000; `BUILD_TIME` at most 10⁹ seconds (about 31 years); the material's level tables read monster levels above 100 as 100 | The first two keep the tables finite and every finish time far inside the safe range (Q1, Q2), whatever K-3 chooses within them. The tables are indexed 1 to 100 (plan 2.1); a stronger monster uses the last row |

### 2.3 Traceability

Each condition K2-2's review checks (plan 3.1, section 5, and K2-1's carry-forwards), and where it is shown.
- **E** is `tests/kingdom-economy.test.mjs`, in `npm test`.
- **KE-n** is `tests/db/kingdom-economy-api.test.mjs`, the real functions with both switches open.
- **C0** is `tests/db/kingdoms-closed.test.mjs`, both closed.
- **C1** is `tests/db/kingdom-economy-closed.test.mjs`, Kingdoms open with the economy closed.
- **K2-En** is `tests/ui/kingdom-economy.test.mjs`.

| Condition | Where it's shown |
|---|---|
| **Q1** seconds to milliseconds | E: "Q1: a start pays … in milliseconds"; KE-3 (`finishAt − startedAt = BUILD_TIME × 1000`) |
| **Q2** safe arithmetic, `'unlimited'` included, and the revision (K2-ENG04) | E: "Q2: a huge output … exact" (a `BigInt` reference; the ceiling at the largest safe integer; the state survives JSON); the validator's unsafe output and over-long construction; "a refund that would take a total past the safe range is refused" |
| **Q3** a K-1 Kingdom told apart from a partial or malformed K-2 state | E: "Q3: a K-1 Kingdom reads as empty"; "Q3: a partial or malformed K-2 state is refused, never repaired" (21 shapes after K2-ENG03: no settlement, no start, no release, nothing changed); "only a real K-1 Kingdom reads as empty"; KE-1 (the claim writes K-1's fields; the first save adds the rest); **KE-23** (the server-side policy on the real functions) |
| **Q4** bootstrap, retention as well as cost | E: "Q4: the bootstrap check …" (no first building payable from nothing; one that makes nothing, K2-ENG02; the material above its cap; never dropping; gold only; an unlimited cap) |
| **Q5** a drop never reduces a stock above its cap | E: "Q5: a material drop adds up to the cap …"; "a kill at the material's cap adds nothing" |
| **Q6** a clock that runs back | E: "Q6: a request whose time is at or before the clock changes nothing"; "Q6: under a clock that runs back, a start and a cancel apply at the stored clock"; **KE-20** (an admin correction: applied as of the stored clock, the clock not moved back, no production recorded) |
| **Q7** the guard and the banner ship with `MULT_KEYS` | K2-E1 (the banner, desktop and phone); K2-E2 (v9 and v8: disabled, and the `startEvent` and `setBase` bodies have no `materials` key); K2-E3 (the capability, closed: editable, its notice, sent); K2-E4 (open); K2-E5 (the moderators' line) |
| **Switches** tested apart | C0 (both off: construction and corrections refused); C1 (Kingdoms open, the economy closed: the capability, a K-1 Kingdom never settled, no material, construction and corrections refused, release as in K-1); KE-* (both open) |
| **5:** production depends only on server time | E: "production depends only on the server time it is given"; settlement takes the request's `now` only |
| **5:** the cap example, 10 an hour, a cap of 100, 100 hours | E: "scope 5.9's example …" |
| **5:** production across a construction's finish | E: "across a construction's finish …", "a storehouse raises the caps only from its finish", the property test; KE-7 |
| **5:** path independence | E: the property test, 600 random splits, with caps, `'unlimited'` and finishes |
| **5:** every persistence path (plan 2.5) | KE-1 and KE-2 (a non-saving read, a saving read, an action); KE-13 (a duel's target); KE-10 (release); KE-14 (delete); KE-15 (the admin projection; other edits); KE-16 (corrections) |
| **5:** an admin level correction applies only from the correction | KE-16 |
| **5:** a cancel at or after `finishAt` is refused | E: "a cancel at or after the finish time is refused"; KE-7 |
| **5:** a cancel from outside the Kingdom Zone is refused | KE-8 |
| **5:** a stale confirmation can't act on replacement state | KE-9 (a start: `plot_changed`, nothing saved); **KE-22** (a cancel). The browser half is K2-3's |
| **5:** a doubled start starts and charges once, including two at once | E: "a doubled start starts once and charges once"; KE-5 |
| **5:** a doubled cancel refunds once, exactly what was paid | E; KE-6 |
| **5:** a delayed duplicate of a start after its cancel is refused | E: "K2-B02a: …"; KE-6 |
| **5:** a cancel racing a revoke refunds once | KE-12, three rounds |
| **5:** a revoke during a construction refunds exactly its gold (a real `kingdomStart`) | KE-11 |
| **5:** a refund above the cap is kept, and accrual pauses | E: "a stock above its cap … is kept, and doesn't accrue until it's below" |
| **5:** a construction finishes at its server time, once | E: "across a construction's finish" (`rev` rises once); KE-7 (a finish that passed while signed out) |
| **5:** hunts give no materials; a variant raises the chance | E: "hunts give no materials" (after asserting the hunt's exchanges ran); "a variant raises the material chance …" |
| **5:** non-owners' loot unchanged, draw for draw | E: "non-owners' fights match the engine before K2-2 draw for draw" (counts and loot recorded from `83215b6`); "non-owners' loot is draw for draw the same with the economy closed and open" |
| **5:** owners' gem and relic chances unchanged | E: "owners' gem and relic chances are unchanged …" |
| **5:** a failed or refused save writes no resource or `kingdom` gold entry | KE-4 |
| **5:** successful saves write the correct source totals | KE-3 (production and construction in one request); KE-2, KE-6, KE-10, KE-16, KE-17 |
| **5:** building costs and refunds under the gold ledger's `kingdom` | KE-3, KE-5, KE-6 |
| **5:** account isolation | K2-3's (there's no economy view in K2-2) |
| **5:** `KINGDOM_ECONOMY` off: no drops, production or construction | E (the closed runs of the loot tests; `economyReady`); C0; C1 |
| **5:** a malformed or incomplete configuration keeps it closed | E: "… each kind of fault" (21 kinds) |
| **5:** the admin capability: unsupported, supported but closed, open | K2-E2 to K2-E5; KE setup (`meta`); C1; C0 |
| **K2-1-Q1** concurrent aggregates, opposite orders, exact totals and counts; a failed commit recording nothing | KE-18 (20 batches at once, alternating orders, exact; two heroes' requests at once, no lost increment); KE-4 |
| **K2-1-Q2** at most once, never retried | `flushLedger()`: one call, no retry; KE-19 (the ledger function made to fail: the action stands, the entry is lost, nothing writes it later) |

### 2.4 Evidence (local, the owner's laptop, 2026-11-29)

**The suites:**
- **`npm run test:db`, both switches open, three clean runs** after a reset. Each: pgTAP **360 of 360**; API tests **107 passed**, 7 skipped. The skips are the 4 opt-in K-1 tests, the both-off check, and the 2 economy-closed checks. The 19 economy API tests are among the 107.
  - **A first attempt failed,** and left the local database without the resource ledger's primary key. K2-1's check-file mutation of that key assumed an empty ledger (2.6). After the fix and a reset, the three runs above were clean.
- **The economy-closed run (C1):** the stack was started with `KINGDOMS_TEST=1` only and reset, then `KINGDOM_ECONOMY_EXPECT_CLOSED=1 npm run test:db` was run. pgTAP **360**; API tests **90 passed**, 24 skipped, 0 failed, both of its checks included.
- **The both-closed run (C0):** the stack was started with no `.env` and reset, then `KINGDOMS_EXPECT_CLOSED=1 npm run test:db` was run. pgTAP **360**; API tests **72 passed**, 42 skipped, 0 failed. That included K-1's three Q2 checks and the new both-off check.
  - **A first attempt was stopped** by Claude Code when the laptop ran low on memory. It was rerun on the owner's go-ahead.
- **The engine suite,** three times: **152 of 152** (116, plus the 36 economy tests).
- **The browser suite,** three times, with the stack stopped: **370 of 370** (365, plus the 5 K2-2 tests).
- **Screens and axe, before and after:** the console's World settings, full page, at 320, 390, 768, 1024 and 1440, from `83215b6` and from this branch, with the deployed `admin` v9's `meta` (no economy capability: what ships). **axe: 0 violations of any impact, at every width, before and after;** no horizontal scroll.
  - **After:** "Kingdom materials" in both forms, disabled, with "The server doesn't support this yet, so it isn't sent." Kept with the local evidence (`Documents/monstra-regna-evidence/k2-2-2026-11-29/`, `before/` and `after/`).
  - **Also with axe:** K2-E2 (the field disabled) and K2-E3 (the dormant notice).
  - **The players' banner** only leaves things out: an event without `materials` is drawn exactly as before, so it has no new screen.

**Mutation checks** (local only, never committed). Each mutation replaced one rule, ran the tests aimed at it, and was restored.
- **For a function,** the edge runtime's container was restarted, so it served the edit.
- **The originals pass afterwards:** the economy's Node tests, its browser tests, and all 19 API tests.

| Mutation | Caught by |
|---|---|
| N1: settlement doesn't split at a construction's finish | 3: the finish, the storehouse's caps, the property test |
| N2: time at the cap is banked | 1: a stock above its cap doesn't accrue |
| N3: a run-back clock settles (Q6) | 2: both Q6 tests |
| N4: a cancel doesn't raise `rev` (K2-B02a) | 1: the delayed duplicate of a start |
| N5: a start doesn't check its confirmed level | 1: the start's refusals |
| N6: construction times not converted to milliseconds (Q1) | 3: Q1, K2-B02a, Q6 |
| N7: the material roll draws for every hero | 2: owners' gem and relic chances, and **non-owners against the engine before K2-2.** In the first run only the owners' test caught it: the non-owner test compared two runs of the same code. The baseline from `83215b6` was added so that it does |
| N8: a drop sets a stock above its cap down to the cap (Q5) | 1: Q5 |
| N9: a partial K-2 state read as empty (Q3) | 1: Q3's malformed states |
| N10: no bootstrap check (Q4) | 1: Q4 |
| N11: a cancel at exactly the finish allowed | 1: the cancel boundary |
| N12: release allowed during a construction | 1: release refused during a construction |
| B1: the console's capability filter removed | 1: K2-E5. The field stays disabled, so nothing is sent: two guards |
| B1b: both of the console's guards removed | 2: **K2-E2** (`materials` sent to `admin` v9), K2-E5 |
| B2: the banner shows `materials` while the economy is closed | 1: K2-E1 |
| S1: a start not checked against the ownership instance held now | KE-9 |
| S2: actions don't settle | KE-2, KE-3 |
| S3: a duel's target settled | KE-13 |
| S4: the ledgers written before the save commits | KE-4 |
| S5: a correction not settled first | KE-16 |
| S6: a release's forfeit not ledgered | KE-10 |

**Added after the runs above** (the advisor's last check before the PR):
- **KE-20**, Q6's admin-correction case. The three clean runs predate it; CI runs it (below).
- **The hunt test** now asserts its exchanges ran before it checks the stock.

- **KE-20's local run didn't finish.** A database run with it was stopped when the laptop ran out of memory: later test files couldn't start at all (`0xC0000142`), and the economy file failed from KE-12 on as memory ran out. The result isn't evidence either way. **On the owner's decision (2026-11-29), KE-20 is shown by CI's database job,** on its own runner, not locally. The run's numbers are in the PR's CI.

**The property test** ran 600 trials. It caught N1, and a mistake in its own first version: a split past the interval's end, fixed before any result was taken.

### 2.5 Not done in K2-2, and limits

- **No player interface or console view of the economy:** K2-3 and K2-4. So account isolation in the management view (plan section 5) and the console's economic fields are theirs.
- **No production step.** The dormant rollout is K2-5.
- **Reopening the economy after it ran and was closed** would credit the closed interval: settlement resumes from the old `clock`. Not designed for, and stated here for the review.
- **Monster levels above 100** read the tables' level-100 entry.
- **The material roll's statistics** (the realistic bootstrap path) are #86 and K-3.

### 2.6 Deviations from the plan

- **The product check (plan 2.1) is replaced.** The plan has the validator check the largest output times a bounded interval, and K2-2's tests state that bound. Instead, settlement takes `OUTPUT × (t1 − t0) + rem` in `BigInt`, exact for any interval, and the validator only bounds each output to a safe integer. Only whole safe integers are stored, and `'unlimited'` is a ceiling at the largest safe integer (2.2). Q2's tests show the exactness against a `BigInt` reference, and the ceiling.
- **Otherwise none from the plan's design.** The decisions it left open, and three bounds it didn't fix, are in 2.2.
- **Two existing assertions changed for the nested capability** (plan 2.8): `kingdoms-api.test.mjs`'s K-12 and `kingdoms-closed.test.mjs`'s `meta` check now expect `kingdoms.economy`. K-12 expects it open in CI's configuration and closed with `KINGDOM_ECONOMY_EXPECT_CLOSED=1`.
- **One of K2-1's check-file mutations changed** (`resource-ledger-checks.test.mjs`).
  - **What happened:** the primary key narrowed to `(day, source)` assumed an empty ledger. Once K2-2's API tests (which run first) left rows in it, the narrower key couldn't be created. The undo then failed too, and the table was left without its key. That failed four check-file tests in the first full run, and the next runs' pgTAP.
  - **The fix:** the mutation now widens the key to `(day, source, resource, amount)`, which still lets two rows share a day, source and resource, and always builds. The undo drops only a key or CHECK that exists. **The migration and the verify file are unchanged.** K2-1's record of the narrowed key (1.7, 1.8) describes the test as it was then.
- **CI's database job writes `KINGDOM_ECONOMY_TEST=1`** (`.github/workflows/ci.yml`), a workflow change.

### 2.7 Review corrections (the review of `1aa186e`, 2026-11-30)

The review accepted the economy's architecture, the settlement model, the persistence boundary, the construction identities and the ledger's integration. It accepted every decision in 2.2: the technical bounds as provisional implementation constraints, not balancing decisions. It also accepted `BigInt` as an improvement on the plan, and the change to K2-1's key mutation, and verified KE-20 in CI.

**It asked for four corrections, and a missing test.** The owner authorized them all (2026-11-30). For K2-ENG01, the other multipliers keep reading 0 as 1, as they always have.

| Finding | What changed | Its evidence |
|---|---|---|
| **K2-ENG01:** a `materials` multiplier of 0 read as 1 (`Number(v) \|\| 1`), while the admin function accepts 0 | **`world-config.js`:** `materials` reads 0 as 0, in the base settings and in events. A missing, empty or unreadable value is still 1. **The other multipliers are unchanged:** 0 still reads as 1, which changing would alter existing gameplay (tracked separately, not authorized). **The banner:** with the economy open, a `materials` of 0 is shown ("Kingdom materials x0"); the others' 0 is still not shown, because it changes nothing | **E:** "a materials multiplier of 0 means 0 …" (base, event, combinations, missing values, and the other five still reading 0 as 1); "with the materials multiplier at 0, an owner's kill drops no material" (base and event). **K2-E6:** the banner, both open, through the new `economyOn()` harness helper. **KE-21:** 0 set through the console's `setBase`; an owner's kill on the real functions drops nothing (the setting is restored after) |
| **K2-ENG02:** the bootstrap check accepted an affordable first producer that makes nothing | The first producer must also have a level-1 output above 0. Full reachability remains #86's and K-3's | **E (Q4):** every first producer making nothing; and the only affordable one making nothing. Both refused |
| **K2-ENG03:** the malformed-state check missed states the lifecycle never stores | **Malformed now also:** a construction started after the settled clock; one due at or before the settled clock and still pending; one of no duration; any ownership structure other than K-1's (`{ plot: { x, y } on the map, claimedAt }`, plus the economic fields), arrays and unknown fields included. **Settlement no longer completes an overdue construction**: it is refused, never finished or rewritten. A start whose time is past the settled clock is a programming error, refused before anything is written (the server always settles first) | **E (Q3):** 21 malformed shapes, each refused by settlement, start and release, and unchanged; "only a real K-1 Kingdom reads as empty" (7 shapes). **KE-23**, the whole server-side policy on the real functions: a Kingdom with an overdue construction is kept exactly as stored through an action, a read and a fight won (with no material); start, cancel and release are refused; the correction is refused; staff see `malformed: construction`; the ledger records nothing |
| **K2-ENG04:** `rev += 1` could pass the safe range from a valid state | **A start needs room for two:** its own revision and its finish's (`rev ≤ MAX_SAFE_INTEGER − 2`). Otherwise it's refused, before anything is charged. A construction pending at the last revision is malformed, so a finish never overflows. A cancel then always has room | **E:** "the revision never passes the safe range": at `MAX` and `MAX − 1`, the start is refused and nothing is charged or changed; at `MAX − 2`, start then finish, or start then cancel, end exactly at `MAX`. **E (Q3):** a construction pending at `MAX` is malformed |
| **The stale cancel** (plan section 5's criterion, beside KE-9's start) | A test | **KE-22:** a cancel confirmed on the old plot, after a release, a reclaim and a new construction, is `plot_changed`. A cancel naming the old construction on the new plot is `kingdom_changed`. Nothing saved; the new construction untouched |

**Mutation checks for the corrections** (local; each correction undone, the tests aimed at it run, then restored; the originals pass):

| Undone | Caught by |
|---|---|
| R1: `materials` reads 0 as 1 again | 2: both ENG01 engine tests |
| R2: the banner hides a `materials` 0 again | K2-E6 |
| R3: a first producer may make nothing | Q4 |
| R4: no check against the settled clock | Q3 |
| R5: a construction of no duration allowed | **Not separately caught, and can't be:** the clock checks already imply it (it must start at or before the settled clock and finish after it). The check is kept as a stated redundancy |
| R6: any object reads as a K-1 Kingdom | "only a real K-1 Kingdom …", and Q3 |
| R7: a start without room for the revision | ENG04 |
| R8: a construction at the last revision well formed | Q3 |

**Carried forward** (not K2-2 blockers):

| | Due | What it requires |
|---|---|---|
| **A reviewed exceptional-repair procedure** for malformed Kingdoms | Before activation | How staff keep I-1, determine a legitimate refund, keep evidence, and make a version-conscious repair under explicit authorization. No unrestricted repair bypass, and no automatic repair |
| **K2-2-Q1: refund headroom** | K-3 and K2-4 | A cancel whose full refund would pass the safe range is refused (tested). K-3 chooses costs and caps with headroom for refunds; K2-4 considers corrections made while a refund is owed. A full refund is never reinterpreted as a partial one without the owner's authorization |
| **K2-2-Q2: closing and reopening an activated economy** | Before activation | The switch is a release gate. Reopening after a closure would credit the closed interval (2.5). Before activation, decide whether it is also an operational pause, and what reopening means |
| **K2-2-Q3: the validation cache** | When configuration is loaded otherwise | `economyOpen()` caches by the configuration object. The shipped and test configurations are frozen; any future loading must keep configurations immutable or invalidate the cache |
| **The technical bounds** (2.2) | K-3 and #86 | `MAX_BUILDING_LEVEL ≤ 1000` is an implementation constraint, not a ratified maximum. #86 accounts for the level-100 material tables in high-level and procedural zones |

**The review's qualification of KE-19:** it shows a rejected ledger write handled, not a response lost after a successful commit. That the ledger write is never retried is shown by the code (`flushLedger()`, one call).

### 2.8 Evidence for the corrections (local, the owner's laptop, 2026-11-30)

- **The engine suite,** three times: **156 of 156** (152, plus 4).
- **`npm run test:db`, both switches open,** after a reset: pgTAP **360 of 360**; API tests **111 passed**, 7 opt-in skipped. KE-20 to KE-23 passed. **KE-20's first local run** (it had been shown only in CI, 2.4).
- **The browser suite:** three times, with the stack stopped: **371 of 371** (370, plus K2-E6).
- **Not run again:** the economy-closed and both-closed runs. The corrections change nothing they check: the new API tests are skipped there, as all the economy's open-state tests are.

## 3. K2-3: the player's interface (authorized by the owner, 2026-11-30)

**Status: accepted and merged** as PR #128 (`3a7aff2`, 2026-11-30), after its final independent re-review with no blocking findings. `main`'s CI run 46472088213 passed (engine 156, browser 392, pgTAP 360, API 111 with 7 skipped). The review corrections are in 3.6. The re-review's non-blocking observations carry forward: a real-device test of suspend and resume during a construction, before activation; the three bounded finish checks can all be used under a large server-clock regression; a test of the three-check ceiling itself could be added; and the two presentation notes in 3.5. The owner authorized K2-3 on the verified merge of K2-2 ("Following successful merge and green CI the K2-3 is authorized"). `main`'s CI run 46413885148 passed on the merge, `402ea09`.
- **The client only:** the browser's views and requests. The `game` and `admin` functions, the engine's rules and the database are unchanged.
- **Dormant:** the economy is closed as shipped, so players see "The Kingdom's economy isn't open yet." in the management view, and nothing else of it. With the economy closed, the views send nothing economic.
- **The names are final** (OD-4, the owner, 2026-11-30): **Ore, Food, Wood and Essence.**
- **Not authorized:** K2-4 and K2-5, any production step, activation and balancing values. Kingdoms stay closed.

### 3.1 What it adds (plan 2.7)

**The management view** (`kingdom-ui.js`, `sheetKingdom()`, in the existing sheet):
- **The stock,** each resource with its cap ("no limit" for `'unlimited'`), and when it's full, that production is paused.
- **The four buildings:** the level; what it makes an hour (the storehouse: what it holds); and the next level's cost and time.
- **Build or Upgrade, with the price on the button,** tier 4, no dialog ("Build for 60 gold, 10 Ore"; "Upgrade to level 2 for 100 gold, 20 Ore, 10 Wood, 4 Essence"). Unavailable, with the reason, during a construction, at the highest level, or short of something ("You need 7 more Ore.").
- **The construction under way:** the building and its level, when it finishes by the server's clock, a progress bar, and **Cancel**, tier 3: a normal question ("Cancel the Mine's construction? Everything it cost is refunded: …"), focus on its confirm button. It refunds in full and loses nothing.
- **Release is withheld while a construction is under way** ("Cancel the construction first."; question 11): the server refuses it. Its copy says the stock and buildings go too.
- **A malformed Kingdom:** the view says its records need a staff member's attention, and offers no building, cancelling or releasing.

**The identities through the confirmation** (K2-B02, K2-B02a). A button carries what the player saw, read when it's pressed: the ownership instance (`data-plot`, the hero's own plot row, loaded and checked as for Release), and the level and revision (`data-from`, `data-rev`), or the construction's id (`data-construction`). Cancel reads them before its question opens. **Their keys stay `kbuild` or `kcancel` and the building,** so a pending press survives redraws (the plan's `kingdom:<building>:<op>`).

**A refusal** as `kingdom_changed` or `plot_changed` (or K-1's) reads the hero again through `resyncHero()`, holding the screen, and sends nothing more (K1-UI01's path, extended to `kingdomStart` and `kingdomCancel`). The player looks, and presses again.

**Account isolation:** every request records `gameGen`, and an answer for another sign-in is dropped, as K1-3's.

**The server's clock.** The game function settles the Kingdom at the request's time, so a reply's `char.kingdom.clock` is the server's clock then. The view anchors it to the monotonic time the reply arrived at (`noteServerClock()`: `{ time, at: performance.now() }`, from fresh replies only, reset with the Kingdom's state), and the server's time now is that time plus the monotonic time elapsed (`serverNow()`). **The device's wall clock is never used,** so a clock changed during play changes nothing (K2-UI01, 3.6).

**When a construction's finish comes:** while one is under way, its countdown and progress bar are **updated in place each second** (`updateCountdowns()`: their text and value only), so the view's markup doesn't change and nothing is rebuilt. Its scroll, focus and nodes stay, and no Kingdom read is sent by the tick. At the finish, **one quiet read** of the hero is made: once per construction, numbered, for this sign-in only, never while another request is on its way. It holds nothing. Its answer is used only if no newer hero arrived. If it fails, the view says "Finishing…" until the next answer, and it isn't retried. **If it succeeds but finds the construction still under way** (the server's clock hadn't reached the finish), the fresh answer re-anchors the clock and one more check is allowed when the server's time reaches the finish: at most three in all for a construction (K2-UI02, 3.6).

**The Hero tab's summary:** the stock, the levels, and any construction with when it finishes, inside the Kingdom Lands or out. **No Cancel** (question 5).

**The battle:** the engine's material line (K2-2) is listed on the outcome card ("Gathered 2 Essence"), as a gem is, and the round doesn't repeat it (`cardLine()`). A line that says the storage is full stays in the log.

**The banner** (K2-2's guard) is unchanged.

**The fake backend** (`tests/ui/harness.mjs`) mirrors `game`: `new FakeBackend({ kingdoms, economy: true })` opens the economy on its test values, per request; settles on `state` and every action; runs start and cancel through the engine, with the plot check (`plot_changed`) and `kingdom_changed` as a 409 with its reason.

### 3.2 Decisions made in K2-3, for the review

| Decision | Why |
|---|---|
| **The server's time from `char.kingdom.clock`,** anchored to `performance.now()` | No change to either function (K2-3 is client-only). Settlement sets the clock to the request's time, so a fresh reply carries the server's clock; monotonic time measures what has elapsed since. **Its limits:** under a clock that runs back (Q6) the stored clock is ahead of the server's, so a countdown may read a little long, and a finish check may come early (then K2-UI02's later check applies); a malformed Kingdom's clock isn't used (no economy view) |
| **The finish read is its own quiet read,** not `resyncHero()` | `resyncHero()` is the refusal path: it holds the screen and withholds Claim and Release. A finish is expected, not a refusal |
| **The countdown is updated in place each second,** never by a redraw | A redraw each second (the first version) rebuilt the whole sheet each second, because the countdown changed its markup: its scroll, its focus and the node under a press could all be lost, against Phases 1–4's focus rule. The countdown and progress bar are drawn empty and filled in place, so the markup stays the same; the tick also checks for the finish read. Only while a construction is under way |
| **Release withheld during a construction,** with the reason | The server refuses it (question 11); offering it would only produce an error |
| **"Storage is full" stays in the log;** the card lists only what was gathered | The card lists rewards; a full store is a note |

### 3.3 Traceability (plan 2.7, section 5's browser criteria)

| Criterion | Test (`tests/ui/kingdom-economy-ui.test.mjs`) |
|---|---|
| The management view: the stock with its caps, the four buildings, each level's cost and time, the price on the button | K5-1 |
| Build and Upgrade are tier 4, no dialog; one request naming the ownership instance, the level and the revision shown | K5-2 |
| Cancel is tier 3; keeping it sends nothing; cancelling names the construction shown, and refunds | K5-3 |
| **A stale confirmation can't act on replacement state:** a refusal reloads, and nothing is sent again | K5-4 (`kingdom_changed` and `plot_changed`: one request, one read of the hero) |
| A doubled press sends one | K5-5 |
| **Account isolation:** a late answer can't affect another signed-in hero | K5-6 |
| **The clock shown is the server's** | K5-7 (the device's clock 3 hours ahead, and 3 hours behind, from the start); **K5-18** (the device's clock moved an hour either way after sign-in: the countdown holds, no early read, and a finish is read on time) |
| A construction finishes at its server time, signed in, once | K5-8; K5-15 (a failed finish read isn't retried); **K5-19** (a read that finds it still pending allows a later check, which finishes it) |
| **A malformed ownership** (a missing or invalid plot) doesn't break ordinary play: the notice shows, nothing is managed or read by its plot | **K5-20** (no plot, and a plot off the map; in the Kingdom Lands and out), with K5-20b, its control |
| **The view isn't rebuilt each second** while a construction counts down: its nodes, focus and scroll stay, and no read is sent | K5-16 (it failed on the first version, which redrew each second) |
| **The fake backend's own plot check**, not an injected refusal | K5-17 |
| The Hero tab's summary, with no Cancel | K5-9 (in the Kingdom Lands and out) |
| The battle: the material on the outcome card, not repeated by the round, **announced to screen readers once** | K5-10 |
| `KINGDOM_ECONOMY` off: the view says so, nothing economic is sent, no summary | K5-11 |
| A malformed Kingdom: no building, cancelling or releasing | K5-12 |
| Cancel's identity is what was on screen when it was pressed, not what is there after the question | K5-14 |
| axe | K5-1, K5-12, K5-13 (desktop, with a construction), and the screens (3.4) |

### 3.4 Evidence (local, the owner's laptop, 2026-11-30)

- **The browser suite,** three times, one run at a time: **388 of 388** (371, plus the 17 K2-3 tests). The first three runs, before K5-16 and K5-17, were 386 of 386 each.
- **The engine suite,** three times: **156 of 156** (unchanged).
- **`npm run test:db` wasn't run locally:** K2-3 changes nothing the functions import (`public/js/engine`, `public/js/data`) or the database. CI's database job runs it.
- **Screens and axe, before and after:** the management sheet and the Hero tab, full page, at 320, 390, 768, 1024 and 1440, from `402ea09` (K-1's sheet) and from this branch, with a Kingdom mid-construction. **axe: 0 violations of any impact, at every width, before and after;** no horizontal scroll. Kept with the local evidence (`Documents/monstra-regna-evidence/k2-3-2026-11-30/`, `before/` and `after/`).
- **Guard mutations** (local, never committed: each guard broken, the tests aimed at it run, then restored). Run one at a time, on the owner's instruction, after the laptop ran short of memory:

  | Guard broken | Caught by |
  |---|---|
  | G1: Cancel reads the construction after its question, from the hero then | K5-14 |
  | G2: a refused start doesn't read the hero again | K5-4 |
  | G3: an answer kept after the account changed | K5-6 |
  | G4: construction times from the device's clock | K5-7 |
  | G5: Release offered during a construction | K5-2 |
  | G6: the economy's buttons shown while it is closed | K5-11 |
  | G7: the finish read on every redraw, not once | **K5-15.** It survived K5-8: there the first read finishes the construction, so there's nothing to read again. K5-15 makes the read fail, and shows it isn't retried |

  - **A first run was stopped for low memory** in the middle of G5, which left its mutation in `kingdom-ui.js`. The file was restored from the last commit byte for byte before anything else ran, and the working tree checked clean.
- **Before the PR, the advisor's last check found two gaps,** fixed and tested:
  - **the sheet was rebuilt every second** while a construction counted down (the countdown changed its markup). **K5-16 failed on that code:** a button's node was replaced. The countdown is now filled in place (3.1, 3.2);
  - **the fake backend's plot check** was never reached by a test (K5-4 injects its refusal). K5-17 changes the plot's instance behind the view.

  **Also checked:** the material is announced to screen readers exactly once, through the log's new lines (K5-10). No change was needed.
- **The first versions of three tests** expected spaces the markup didn't have ("Ore13of 100"). **The markup now has them,** because a screen reader reads the text as it is.

### 3.5 Not done in K2-3, and limits

- **Not done, from the review's non-blocking observations:**
  - a material drop that fills the storage keeps its amount in the log line that says so, and the card lists it too;
  - the view doesn't explain a start refused because the construction revision is exhausted (K2-ENG04's boundary). The server refuses it, with its message.

- **No server change:** K2-2's actions and refusals are used as they are.
- **The admin console's economy** (the editor's corrections, the ledger's reads, the plot record's economy) is K2-4.
- **Real devices and screen readers** aren't verified, as for every stage: owed before activation.
- **The battle card** is checked by K5-10, not screened.

### 3.6 Review corrections (the review of `b02a9b8`, 2026-11-30)

The review accepted the interface's design:
- the confirmation tiers;
- the identities captured before a confirmation;
- the refusal path without resending;
- account isolation;
- the in-place countdown;
- Release withheld during a construction;
- the Hero tab's summary;
- the final names.

It corroborated Dot's finding (K2-UI01), and **asked for three corrections. The owner authorized them** (2026-11-30); the two non-blocking observations are left as they are (3.5).

| Finding | What changed | Its evidence |
|---|---|---|
| **K2-UI01:** the countdown depended on the device's wall clock (`Date.now() + offset`): a clock moved after sign-in moved every construction time, and could make the finish read early or late | **The server's time is anchored to `performance.now()`:** a fresh reply's `char.kingdom.clock` with the monotonic time it arrived at; the server's time now adds the monotonic time elapsed. The wall clock isn't used | **K5-18:** with the sheet open, the device's clock moved an hour ahead, then an hour back: the countdown still reads 2m, and no read is made early. A finish 3 seconds away, with the clock moved back an hour, is still read on time. **K5-7** (a clock off from the start) still passes |
| **K2-UI02:** the finish read was marked done before its answer, so an answer finding the construction still pending used it up, and the view could stay on "Finishing…" | **A successful answer that still shows the construction** re-anchors the clock and allows one more check when the server's time reaches the finish, **at most three in all** for a construction. A failed read is still never retried, and there's no polling | **K5-19:** the server's finish is later than the client expected. The first read finds the construction pending; a second read, at the real finish, completes it: two reads, then the new level. **K5-15** (a failed read, not retried) still passes |
| **K2-UI03:** several views assumed every Kingdom has a valid plot (`char.kingdom.plot.x`), so a missing plot could throw before the malformed-state notice could show | **`ownPlot()`:** the hero's plot only if it is a plot on the map. Used wherever the plot is read: the Explore screen and the desktop line at the gate, the Hero tab, the management sheet, the own-plot read, the plot map's window, My Kingdom, Release, and Delete's question. A malformed one shows "This Kingdom's records need a staff member's attention.", offers no management or release, and isn't read | **K5-20:** a Kingdom with no plot, and one with a plot off the map, in the Kingdom Lands and on the Overworld. The Hero tab shows the notice; nothing to manage; the map and Explore tabs work; no own-plot read is sent; no page error. **K5-20b,** its control: with a valid plot, the same filter does find the own-plot read |

**Mutation checks for the corrections** (local; each correction undone, the tests aimed at it run, then restored), **one at a time:**

| Undone | Caught by |
|---|---|
| C1 (UI01): times from the device's wall clock again | K5-18 |
| C2 (UI02): a pending answer uses up the finish read | K5-19 |
| C3 (UI03): the own-plot read by whatever plot is stored | K5-20 |
| C4 (UI03): the Hero tab without its guard | K5-20 |
| G7, rerun (the finish read's code changed around it): read on every redraw | K5-15 |

**A slip in the first K5-20,** found before any result was taken: a backreference lost in an edit left its "no own-plot read" check unable to match anything. The check now uses one shared pattern, and K5-20b shows it finds a real own-plot read.

**Evidence for the corrections** (local, the owner's laptop, 2026-11-30):
- **The K2-3 browser tests:** 21 of 21.
- **The browser suite,** three times, one run at a time: **392 of 392** (388, plus K5-18, K5-19, K5-20 and K5-20b).
- **The engine suite,** three times: **156 of 156** (unchanged).
- **`npm run test:db`** wasn't run locally: nothing the functions import changed. CI runs it.

## 4. K2-4: the admin console (authorized by the owner, 2026-11-30)

**Status: accepted and merged** as PR #129 (`1e16cdc`, 2026-12-01), after its final independent re-review at `ad2a783` with no outstanding merge blockers. `main`'s CI run 46667227849 passed (engine 161, browser 407, pgTAP 360, API 116 with 7 skipped). The review corrections are in 4.6. The carry-forwards are in 4.5 and the re-review's list (on #84): production's time zone, the pinned migration and functions, an empty dormant ledger and the permission probes at K2-5; settlement days, the provisional bounds and refund headroom across gameplay at #86 and K-3; and, before activation, a repair procedure for a malformed state, what suspending and reopening the economy mean, real devices and screen readers, and a server-first activation procedure.

**Before (2026-11-30): at its review gate.** The owner authorized K2-4 on the verified merge of K2-3 ("Merge authorized and pending green main CI K2-4 authorized"). `main`'s CI run 46472088213 passed on the merge, `3a7aff2`. The review of `5a155ff` accepted the architecture and the decisions in 4.2, and asked for three corrections, K2-ADM01 to K2-ADM03; the owner authorized them (2026-11-30). They are in 4.6.
- **The console, and a small, additive part of the `admin` function** (4.2, the first decision). The `game` function, the engine's rules and the database are unchanged.
- **Dormant:** everything economic in the console follows the `admin` function's economy capability (`meta.kingdoms.economy`). The deployed function, `admin` v9, has none, so with it the console shows, reads and sends nothing economic. K2-5 deploys the function that has it.
- **Not authorized:** K2-5, any production step, activation and balancing values. Kingdoms stay closed.

### 4.1 What it adds (plan 2.8)

**The player record** (`admin.js`, `viewPlayer()`; `admin-kingdoms.js`, `playerEconomy()`): with the capability, a Kingdom box under the hero's summary:
- **The economy,** as the function gives it (`economyView()`, K2-2): the stock of each resource, the four buildings' levels, any construction (the building and its level, when it finishes, what it paid, and that a cancel refunds it all), and the revision.
  - **Open:** settled for this view at the request's time; "Looking saves nothing."
  - **Closed:** "Shown as stored."
  - **Malformed:** says so, with the field the engine names, and that every economic change, release included, is refused until it's repaired.
- **For admins, while the economy is open: "Correct the Kingdom"** (`#kcorrect`).
  - Each stock and building level has a field. **The fields start blank: a blank field keeps its value, and only what is filled in is sent.** Each field's hint says what the value is now.
  - A building under construction can't be corrected (plan 2.8): its field is disabled, with the reason.
  - **The form carries the Kingdom as shown:** its ownership instance (`data-plot`, from the record's new `kingdomPlot`) and its settled revision (`data-rev`). The correction names both.
  - **What was typed belongs to the Kingdom shown.** Whenever the hero's record is read again (a quick fix, a sanction, an item or gems given, the hero editor saved), `setPlayer()` compares the Kingdom's ownership instance and revision with those shown before; if either changed, the form's typed values and errors are cleared, so a value typed for one Kingdom is never sent for another. The same Kingdom keeps what was typed.
  - **Sent once, never retried.** A refusal because the Kingdom changed (`plot_changed`, `kingdom_changed`) reads the hero again, so the record and the form show the Kingdom as it now is, and clears what was typed; the admin looks, and corrects again if they still mean it. Any other refusal stays in the form with its message.
  - **Single-flight:** a second press while it's on its way sends nothing (the form's pending key, as every admin form).
  - **The sign-in:** an answer that arrives after the sign-in ended is not followed up, as K1-4's changes.
- **While closed:** "Corrections open with the Kingdom economy." No form. **Moderators** see the economy, and no form.

**The plot record** (the Kingdoms section): with the capability, the same economy block under a claimed plot whose hero's record matches it.

**The Economy section:** with the capability, **"Kingdom resources"**, the resource ledger's last 14 days (UTC days):
- **By source:** each source's total of each resource (production, Essence from monsters, refunds, construction, staff corrections, forfeits on release).
- **Net change by day:** each day's total of each resource, newest first.
- **Exact (K2-1-Q3):** see 4.2.
- **What a day means (K2-1-Q4),** said on the page: production is counted on the day its settlement was saved, not the days it built up over (three days away show on one day); the ledger is best effort, so nothing unsaved or doubled is recorded, but an entry of either sign can be missing and a total can be off in either direction; revocations and deleted heroes aren't recorded.
- **While closed:** the ledger is read and shown, and the page says nothing is recorded while the economy stays closed.
- **A failed read** shows its message, with Try again. **An answer not in the promised form** (an amount that isn't decimal text, an unknown source or resource) is refused whole: no totals are shown. **"Unknown action."** says the server doesn't offer the ledger, and isn't retried.

**The `admin` function** (`supabase/functions/admin/index.ts`):
- **`resourceLedger`** (all staff): the resource ledger's rows for the last `days` (1 to 31; otherwise 14), as `{ days, since, rows }` (and `until`, with the window bounded at both ends, since 4.6). **`amount` is selected as `amount::text`,** so it leaves the database as decimal text and is never parsed by the function. A day has at most 24 rows (the primary key: 6 sources by 4 resources), so 31 days stay well inside PostgREST's row limit.
- **`player`** also returns `kingdomPlot`: the claimed plot the hero holds now (`id`, `x`, `y`), or `null`.
- **A correction names its Kingdom:** `patch.kingdom` must carry `plot` (the ownership instance) and `rev` (the settled revision). The function checks the plot the hero holds now, as `kingdomStart` does (`plot_changed`), settles, then compares the revision (`kingdom_changed`). Either is a 409 with its `reason`, and nothing is applied. Without both, the correction is refused (400).
- **Refund headroom (K2-2-Q1):** while a construction is under way, no stock correction may leave `stock + paid` past `Number.MAX_SAFE_INTEGER` for a resource, and no gold edit may leave `gold + paid.gold` past it. Only a changed value is checked: the hero editor sends the gold whether or not it changed, so an unchanged gold never blocks another edit. Otherwise the cancel's full refund would be refused (`sumSafe()`), so the construction couldn't be cancelled. Refused with "That leaves no room to refund the construction under way if it's cancelled…"; exactly the room is allowed.
- **`AdminError` carries an optional `reason`,** sent beside `error`.

**Shared:** `BUILDING_NAME` moves to `public/js/data/kingdom-economy.js`, beside `RESOURCE_NAME`, so the console doesn't import the game's views; `kingdom-ui.js` re-exports it.

**The fake backend** (`tests/ui/harness.mjs`) mirrors the function: with `adminEconomy`, the records carry `economy` and `kingdomPlot`, corrections are checked as the function checks them (closed, the identity, settled first, the building under construction, the headroom) and recorded in `adminCorrections`, and `resourceLedger` answers from `new FakeBackend({ resourceLedger })`, or "Unknown action." without the capability.

### 4.2 Decisions made in K2-4, for the review

| Decision | Why |
|---|---|
| **A new read-only `admin` action, `resourceLedger`,** in a stage the plan calls the console's | **Implied by the plan, but a server change:** the ledger's reads are K2-4's (plan 2.8, report 2.5), and `resource_ledger` is readable by `service_role` only (K2-1), so the console can only reach it through the `admin` function. It is additive (a new action, and `kingdomPlot` on `player`), read-only, for staff, and deploys with K2-5's Gate C like the rest of K2-2's `admin` |
| **The capability's version stays 1** | `meta.kingdoms.economy.version` 1 is reported only by the K2-2 function, which has never been deployed. No function reporting version 1 without `resourceLedger` and the correction's identity was ever live, so there's nothing for the console to tell apart |
| **Exact totals as decimal text and `BigInt`** (K2-1-Q3) | PostgREST sends a `bigint` as a JSON number, which JavaScript parses into a double: a total past `2^53` would be rounded silently in the function or the browser. `amount::text` keeps every digit to the browser, which sums with `BigInt` and groups the digits itself (`bigText()`), never through `Number` or `toLocaleString()` of a Number. `count` is an `int`, safe as it is |
| **A correction names its Kingdom, and is refused if it changed** | The values are absolute. Without an identity, a correction prepared against one Kingdom could be applied to the one the hero holds after a release and a new claim, or after a construction started or finished. The same pattern as `kingdomStart` (K2-B02, K1-DB01) |
| **The values are absolute, and replace what the Kingdom holds when saved** | Settled first (K2-2), so production up to the save counts, then the corrected stock replaces it; the difference is ledgered as `admin_correction`. The form says so. A delta would be ambiguous against a stock that keeps moving |
| **Blank fields keep their values** | The console keeps what was typed across redraws. A form pre-filled with the current values would, after the hero was read again (a quick fix, say), restore the older numbers over the newer ones, and a save would quietly undo the production since. Blank fields send only what the admin typed |
| **A re-read that shows another Kingdom clears what was typed** | Blank fields stop stale values; this stops a stale identity. The form's identity is read when it's sent, and typed values survive redraws, so without it a value typed for one Kingdom could be sent, with the new identity, for the Kingdom the hero holds after a release and new claim (found by the pre-PR check; K6-12). Only a change of instance or revision clears it, so an unrelated re-read keeps the admin's work |
| **No confirmation question** for a correction | The hero editor's other fields have none; a correction is admin-only, named, audited and ledgered. It changes nothing a player can't be given back the same way |
| **Refund headroom checks the stored construction, and gold edits too** | A Kingdom correction is settled first, so a construction that has finished is gone. A gold-only edit isn't settled (plan 2.5), so a construction past its finish but not yet settled still counts: the stricter reading, and it only refuses a value within `paid.gold` of the limit |
| **The ledger read answers while the economy is closed** | It is a read, and the ledger is empty while dormant (plan 2.9); the console shows it read-only and says so. Corrections stay refused while closed (K2-2) |
| **The economy box sits on the player record, not inside "Edit hero"** | Its own form, its own pending key and its own identity: an ordinary hero save never becomes a correction, and never settles a Kingdom (plan 2.5) |

### 4.3 Traceability (plan 2.8; K2-1-Q3, Q4; K2-2-Q1)

| Criterion | Test |
|---|---|
| **Admin v9 (no economy capability): nothing economic is shown, read or sent** | K6-1 (no economy on either record, no ledger, no `resourceLedger` request, no `patch.kingdom` in any edit) |
| **Closed:** shown as stored, read-only; no correction offered; the ledger read and said to be closed | K6-2; on the local stack, `kingdom-economy-closed.test.mjs` (a correction naming its Kingdom exactly is still refused while closed; the ledger read answers) |
| **Open, an admin:** only the fields filled in are sent, with the Kingdom as shown; applied, read again, audited | K6-3; on the local stack KE-16, KE-20, KE-23 (now naming their Kingdom), KE-24 |
| Moderators see the economy, and correct nothing | K6-4 |
| **A Kingdom changed since it was seen** (`kingdom_changed`, `plot_changed`): refused, read again, nothing sent again | K6-5; on the local stack **KE-24** (a release and new claim; a construction started; no identity at all) |
| A building under construction can't be corrected | K6-6; KE-16 |
| **K2-2-Q1, refund headroom:** one past the room refused, exactly the room accepted, and the cancel then refunds in full; an unchanged gold doesn't block another edit | K6-6; **KE-25** (stock and gold, then the cancel, to `Number.MAX_SAFE_INTEGER` exactly; a gold already past the room, sent unchanged with another field, is accepted) |
| A malformed Kingdom: said so on both records; no correction | K6-7; KE-23 |
| A second press while a correction is on its way sends nothing | K6-8 |
| **Values typed for one Kingdom are never sent for another:** cleared when a re-read shows another instance or revision, kept for the same one | **K6-12** (a quick fix after a release and new claim behind the console; its control, a quick fix with the same Kingdom) |
| **K2-1-Q3, exact totals:** past the safe range, across the database, PostgREST, the function and the browser | **KE-26** (a day's total of 9007199254740993 arrives as that text); K6-9 (9007199254740991 + 2 shown as 9,007,199,254,740,993); `tests/admin-kingdom-economy.test.mjs` (the arithmetic, to the largest `bigint` and beyond) |
| **K2-1-Q4, the accounting day and best effort,** said to staff | K6-9 (the page's notes; never "never overcount") |
| The ledger's window | KE-26 (3 days includes a row two days back; 2 days doesn't; out-of-range days give 14); K6-9 (a row 40 days back isn't shown) |
| An unreadable or failed ledger answer shows no totals; Try again | K6-10 |
| Layout at 320 and 1440 px, axe | K6-11 (the player record, the plot record and the Economy section), and the screens (4.4) |
| **K2-ADM01 (4.6): the player record's economy and ownership instance are one snapshot,** even with a release and claim of the same plot between its reads | **KE-28** |
| **K2-ADM02 (4.6): a correction whose re-read fails withholds the form** until the hero is read again; **the pending correction is its sign-in's own** | **K6-13** (with axe), **K6-14** |
| **K2-ADM03 (4.6): the ledger's window is bounded at both ends,** and an answer with a day outside it, an inconsistent window or a repeated key shows no totals | **KE-27**; `tests/admin-kingdom-economy.test.mjs`; **K6-15** |

### 4.4 Evidence (local, the owner's laptop, 2026-11-30)

**Before the PR, the advisor's last check found one gap and one smaller issue,** both fixed in `80cdb9e` and tested; every run below was repeated after them:
- **a value typed for one Kingdom could be sent for another** after an unrelated re-read of the hero (4.2): K6-12, with its control;
- **an unchanged gold, which the hero editor always sends,** was headroom-checked, so a hero whose gold was already within a construction's cost of the limit couldn't be edited at all: KE-25's new step.

**The results, at `80cdb9e`:**
- **The browser suite,** three times, one run at a time: **404 of 404** each time (392, plus the 12 K2-4 tests, K6-1 to K6-12). Before the fixes, three runs of 403 of 403.
- **The engine suite,** three times: **160 of 160** each time (156, plus the 4 tests of the ledger's arithmetic).
- **`npm run test:db`** with both switches open, three times, one run at a time: **pgTAP 360 of 360, and API tests 114 passed with 7 opt-in skipped,** each time (111, plus KE-24 to KE-26). Three earlier runs, before the fixes, gave the same.
  - **A run stopped for low memory:** the second run after the fixes was stopped by the laptop's memory pressure. Its test processes went on, orphaned, and had finished and released the test lock by the time they were checked; no database test process remained. It was then run again, with the third, one at a time, on the owner's word.
  - **A slip in the first run of all:** KE-25 used hero e2, which KE-14 deletes earlier in the file, so it failed there (it passed alone). It uses e4 now (`3e94c88`); the guard under test wasn't involved.
- **The economy-closed check** (`KINGDOMS_TEST=1` only, `KINGDOM_ECONOMY_EXPECT_CLOSED=1`), at `80cdb9e`: **pgTAP 360 of 360, and API tests 90 passed with 31 skipped** (the economy's open-state tests skip; the closed checks run, including the correction naming its Kingdom exactly and the ledger read).
- **The both-closed check** (no `.env`, `KINGDOMS_EXPECT_CLOSED=1`), at `80cdb9e`: **pgTAP 360 of 360, and API tests 72 passed with 49 skipped.** The `admin` function's changed paths (the player record's plot read, the correction's order) refuse while closed before anything else.
- **Afterwards** `supabase/functions/.env` was put back to both lines, and the stack stopped. The file is ignored by Git.
- **Mutation checks** (local, never committed: each guard undone, the tests aimed at it run, then restored from the commit), one at a time:

  | Undone | Caught by |
  |---|---|
  | M1 (console): the economy shown without the capability (admin v9) | K6-1 |
  | M2 (console): a blank field sent as 0 | K6-3 |
  | M3 (console): ledger totals summed as Numbers | K6-9 |
  | M4 (console): the correction sent without its Kingdom | K6-3 |
  | M5 (console): a `kingdom_changed` refusal not followed by a read of the hero | K6-5 |
  | S1 (`admin`): the ledger's amount selected as a number, not `amount::text` | KE-26 |
  | S2 (`admin`): a gold edit's refund headroom not checked | KE-25 |
  | S3 (`admin`): a stock correction's refund headroom not checked | KE-25 |
  | S4 (`admin`): the correction's ownership instance not checked | KE-24 |
  | S5 (`admin`): the correction's revision not checked | KE-24 |
  | M6 (console): a re-read showing another Kingdom doesn't clear what was typed | K6-12 |
  | S6 (`admin`): an unchanged gold headroom-checked again | KE-25 |
  | S2, rerun on the changed line | KE-25 |

  - **The server mutations run against the local stack,** whose edge runtime doesn't pick up a changed file by itself. **S1's first run "survived" for that reason:** the runtime was still serving the unchanged function. Each mutation since restarts the runtime's container before its tests, and again after the file is restored; S1 was then caught. The full `test:db` runs above came after the last restore.
  - **Not mutated, as equivalent:** the console's own refusal to submit a correction for a moderator (`canCorrect()`). The form is never drawn for one, and the function refuses them (`requireAdmin`).

- **Screens and axe:** the player record, the plot record and the Economy section, full page, at 320, 390, 768, 1024 and 1440, with the economy open, a construction under way and a ledger whose total passes the safe range. From `3a7aff2` (before: the console shows no economy) and from this branch (after, at `34a683e`; `80cdb9e` changes nothing that is drawn). **axe: 0 violations of any impact, on all 30 screens; no sideways scroll.** Kept with the local evidence (`Documents/monstra-regna-evidence/k2-4-2026-11-30/`, `before/` and `after/`, each with `summary.json`).

### 4.5 Not done in K2-4, and limits

- **No production step and no deploy.** The `admin` function's new action and checks deploy with K2-5's Gate C, which needs its own authorization.
- **Corrections can't touch a construction,** the plot, or whether there is a Kingdom (plan 2.8, I-1); the revoke stays K1-4's.
- **The ledger shows 14 days;** the function allows up to 31. A longer history, or exports for #86, would be a later change.
- **The ledger's days are the database's dates** (`current_date`, as the gold ledger's), UTC under Supabase's default time zone, and the function's window is counted in UTC days. The page says "UTC days"; production's time zone setting wasn't inspected, and should be at K2-5.
- **Real devices and screen readers** aren't verified, as for every stage: owed before activation.
- **The console's refund-headroom checks bound only staff corrections** (the review of `5a155ff`): production and play can still raise a stock or the gold after a correction, so K-3's refund-headroom qualification on balancing values stays binding.
- **The ledger's days are settlement days, not production days** (K2-1-Q4): #86 must not read them as a history of production by day.

### 4.6 Review corrections (the review of `5a155ff`, 2026-11-30)

The review accepted the architecture and every decision in 4.2: the staff-only `resourceLedger` read, the ownership instance on the player record, the correction naming its instance and revision, the capability staying at version 1, blank fields, absolute values, the separate form, no confirmation, the refund headroom, and exact decimal text with `BigInt`. It found K2-1-Q3, K2-1-Q4 and the K2-4 part of K2-2-Q1 satisfied, and the `admin` function's changes in scope, deployable only with K2-5.

It **asked for three corrections. The owner authorized them** (2026-11-30). **Its carry-forwards are recorded, not done:** production's time zone, checked at K2-5; K-3's refund-headroom qualification, still binding; and #86 telling settlement days from production days (all three in 4.5). The earlier qualifications (operations, real devices, activation) stand.

| Finding | What changed | Its evidence |
|---|---|---|
| **K2-ADM01 (medium):** `getPlayer()` read the hero, then (after the sanctions, the log and the email) the plot it holds, so a release and claim between the two reads could pair one Kingdom's economy with another's ownership instance. With the revisions equal, a correction naming both would pass both checks and change a Kingdom the admin hadn't seen | **One snapshot** (`heroWithPlot()`): the hero, its claimed plot, then the hero's `version` again. Every change of ownership (claim, release, revoke) saves the hero with a new version in the same transaction, so an unchanged version proves the two reads describe one Kingdom. If it moved, the three reads are made again, up to three times; then the record is refused (409, "The player just acted. Reload and try again."), as an edit is. The other reads come after. No migration | **KE-28,** on the local stack, deterministic: a transaction holds `kingdom_plots` (`lock table … in access exclusive mode`), then commits a release and a claim **of the same plot under a new instance,** with the Kingdom's 100 Ore emptied and the revision unchanged (0). The record is asked for while it's held, so its hero is read before the commit and its plot after (the request waits more than 500 ms). It must show the new instance with 0 Ore, and a correction naming it then applies. **On `5a155ff`'s function it failed: the new instance with the old 100 Ore** |
| **K2-ADM02 (medium):** if the read after a refused correction failed, the record known to be out of date stayed, and the form could be sent again from it. And the correction's pending key was in the console's shared `st.pendingForms`, deleted in a `finally` before the sign-in was checked, so an answer arriving after a new sign-in could release that sign-in's own correction | **A failed re-read marks that record out of date** (`staleRecord`, the record object itself): no form is drawn on it, but an alert and **"Reload the hero"**. A successful read (that button, or any other way the hero is read again) is another object, so the form comes back, for the Kingdom as it now is, and empty. This applies after an applied correction too: its record is also out of date. **The pending key is the sign-in's own** (`K().pending`, replaced at sign-in and sign-out, as K1-4's plot changes), so an old answer can't touch the next sign-in's | **K6-13:** refused (`kingdom_changed`) and the re-read fails: no form, the alert, axe 0; Reload fails too: still withheld; Reload succeeds: the form, at revision 5, empty; then an applied correction whose re-read fails: withheld again; two corrections sent in all. **K6-14:** a correction held; sign-out and sign-in; the new sign-in's form isn't pending; its own correction held; the old one answered: the new one is still pending, and a second press sends nothing. **On `5a155ff`'s console both failed:** the form was offered on the stale record, and the new sign-in's form started pending, carried over |
| **K2-ADM03 (low):** the ledger query had a first day but no last, so a row dated later would be counted in "the last 14 days" and could push real rows past the limit; and `checkLedger()` accepted a repeated `(day, source, resource)` and days outside the window | **The function bounds both ends,** `since` to `until` (today), UTC days, both included, and sends `until`. **`checkLedger()` refuses** an answer whose `days` isn't 1 to 31, whose `since` and `until` aren't real dates exactly `days` apart, with a row whose day isn't a real date inside the window, or repeating a key. The page shows both days. The arithmetic is unchanged | **KE-27,** on the local stack: a row dated tomorrow is left out; `until` is today and `since` two days back, for 3 days. **`tests/admin-kingdom-economy.test.mjs`:** a later and an earlier day, a repeated key (and its controls: another resource, source or day), a missing or inconsistent window, 0 and 32 days, impossible dates. **K6-15:** a repeated row shows no totals; once read correctly, the window shows both its days. **On `5a155ff`:** KE-27 failed (no `until`; tomorrow's row included), as did the unit test and K6-15 (totals shown) |

**Before, measured the same way:** each new test was run against `5a155ff`'s code: the browser tests with `UI_PUBLIC_DIR` pointing at an export of its `public/`, and KE-27 and KE-28 with its `admin/index.ts` served by the local stack (the edge runtime's container restarted after the swap, and again after the restore). All failed there, on their assertions, as described above.

**Mutation checks for the corrections** (local; each change undone alone, the tests aimed at it run, then restored; the edge runtime restarted around each server one):

| Undone | Caught by |
|---|---|
| A1 (`admin`, ADM01): the version not read again after the plot | KE-28 |
| A2 (`admin`, ADM03): no last day in the ledger query | KE-27 |
| A3 (console, ADM02): a failed re-read doesn't mark the record out of date | K6-13 |
| A4 (console, ADM02): the correction's guard reads the shared `st.pendingForms` again | K6-14 |
| A5 (console, ADM03): a repeated key accepted | the unit test; K6-15 |
| A6 (console, ADM03): a day outside the window accepted | the unit test |
| A7 (console, ADM03): a window not matching `days` accepted | the unit test |

**Slips, found before any result was taken:**
- **The first run of the new browser tests against the old code** crashed its test process: an assertion compared an element handle with `null`, and on the old code (where the element exists) Node tried to print the whole handle and ran out of memory, which also broke the next test. Those checks now compare a boolean (`has()`, as `admin-kingdoms.test.mjs` does). K6-14 also no longer settles the page before its first check, since a pending key carried over (the defect) never settles: the old code now fails on the assertion, not on a timeout.
- **KE-28's first form** sent its transaction as several statements, which `supabase db query` refuses (it runs a file as one statement), and then held the table for 2 s, less than one check of the lock takes through the CLI (about 2.5 s). It is now one `do` block holding the table for 8 s.

**Evidence for the corrections** (local, the owner's desktop, Node 22.23.5, 2026-12-01):
- **The engine suite,** three times: **161 of 161** each time (160, plus the window's unit test).
- **`npm run test:db`** with both switches open, three times, one run at a time: **pgTAP 360 of 360, and API tests 116 passed with 7 opt-in skipped,** each time (114, plus KE-27 and KE-28).
- **The economy-closed check** (`KINGDOMS_TEST=1` only): **pgTAP 360 of 360, and API tests 90 passed with 33 skipped.** **The both-closed check** (no `.env`): **pgTAP 360 of 360, and API tests 72 passed with 51 skipped.** The two new tests skip with the economy's other open-state tests. `.env` was then put back to both lines, and the stack stopped.
- **The browser suite,** one run at a time, with the stack stopped: **407 of 407** in three runs (404, plus K6-13, K6-14 and K6-15). **A fourth run was needed:** the first of the four had one failure, D-1 "width and type" (`desktop.test.mjs`), which timed out after 15 s waiting for the game screen to load, before any of its checks. That page uses nothing the corrections change. It started just after the local stack and Docker were stopped. `desktop.test.mjs` then passed 10 of 10 three times on its own, and the full suite passed in the next three runs. It is recorded here rather than left out.
- **Not measured again:** the screens. The only new state drawn is the withheld form (K6-13 runs axe on it, 0 violations); the layout of the records and the Economy section is unchanged apart from the window's line, which K6-11 still checks at 320 and 1440 px.

## 5. K2-5: the dormant production rollout procedure (proposed, for review; nothing in it has been done)

**Status: written for review** (2026-12-01), after K2-4 merged as PR #129 (`1e16cdc`) and `main`'s CI passed (run 46667227849). **Amended** (2026-12-02) for the review of `22721c0`, which accepted the architecture and asked for four operational amendments, K2-OPS01 to K2-OPS04; the owner authorized them. They are in 5.10.
- **The plan:** section 3, stage 5, and 2.9 (the publish order). **The precedent:** K1-5's procedure, accepted and run (`docs/kingdoms-k1-report.md`, sections 5 and 6), reused step by step, with K2-1-Q5's safeguards (1.7) and the K2-4 re-review's carry-forwards.
- **Authorization:** the owner authorized **preparing** this procedure (2026-12-01, "K2-5 prep authorized"). **That covers this document only.** Gate A's production reads, the migration, the deploys, any production setting and every rollback each need their own authorization, after the previous gate's evidence is independently reviewed.
- **Not done:** no production read, apply, history change, deploy or rollback. Everything below was rehearsed on the local stack only (5.7).
- **Nothing moves automatically from one gate to the next.**
- **What the rollout delivers is dormant:** the resource ledger (K2-1's table and function), empty, and `game` and `admin` with the economy's code (K2-2 to K2-4), closed: `KINGDOMS_OPEN` and `KINGDOM_ECONOMY` false, and every parameter `null`.
  - No balancing value is set, and nothing is opened.
  - **Activation is its own future gate,** with its own reviewed, server-first procedure (plan 2.9, K2-B05). **This procedure is not that one.**

### 5.1 The baseline, and what is pinned

**What production is expected to show,** from K-1's production record (`docs/kingdoms-k1-report.md`, 6.2 to 6.5, 2026-11-27). **This was not re-read: Gate A confirms it or stops.**
- **`game`:** version **16**, ACTIVE, `verify_jwt` false, updated 2026-11-27T18:33:40.804Z, `ezbr_sha256` **`540b84c194be423be4f15d852ff60ad66b34f761686028571f297ebde9e4fb86`**, deployed from `8eb471d`.
- **`admin`:** version **9**, ACTIVE, `verify_jwt` false, updated 2026-11-27T18:34:01.414Z, `ezbr_sha256` **`0c73f8b7d2e9deeab1ef892d5d43c9a67fc5859be412239ba8d6bb65462b4c0c`**, deployed from `8eb471d`.
- **No deploy since:** the one change merged since K-1 outside Kingdoms, PR #124 (#113), is client-only (`main.js`), and K2-1 to K2-4 had no production step.
- **The migration history:** exactly **`20261115090000, 20261123120000, 20261125120000`**. The six earlier versions are still deliberately unrecorded.
- **Postgres 17.11.** `resource_ledger_verify.sql` needs 17 or later (`MAINTAIN`).
- **K-1's contract:** `kingdoms_state.sql` true, **0** plots, 7 functions, md5 `afac33eeb3fb45123b4d18eb5300673b`, `postgres`, recorded; `kingdoms_deploy_verify.sql` 17 of 17; `kingdom_verify.sql` no rows.
- **R-1's contract:** `save_hero_with_rewards()` md5 `46cea39f9a83b467c847dc4916815ca2`, 1,329 characters, owner `postgres`; `pending_rewards_verify.sql` 10 of 10.
- **The secrets' names:** K-1's Gate A recorded seven, the platform's own (`SUPABASE_*`). No `KINGDOMS_TEST`, and no `KINGDOM_ECONOMY_TEST`: only those two names stop a gate (5.2).

**The migration:** `supabase/migrations/20261128120000_resource_ledger.sql`, taken with `git show 1e16cdc:<path>`.
- **Its LF bytes:** 5,675, with no carriage return. **SHA-256 `d9f7b359172a905decb90802fe960754c4175fea9b22ce83d7b8671ab80158c6`.**
- **Its history:** last changed in `3dbf730` (K2-1), the same bytes at K2-1's merge `83215b6` and at `1e16cdc`.
- **A CRLF copy** (this Windows checkout's: 5,778 bytes, SHA-256 `00bf85d1…`) installs a function whose md5 is `1467c7f9…`, not the reviewed one, so it is a stop (5.7).

**The expected installed state** (`resource_ledger_state.sql`), measured on the LF bytes (5.7):
- the table present, with **0** rows;
- the function present;
- definition md5 **`6613f79f4c0ee9d6bc1d9fc6d39b1ce9`** (K2-1's reviewed value, 1.8);
- owner **`postgres`**;
- the history recording `20261128120000`: exactly `20261115090000, 20261123120000, 20261125120000, 20261128120000`.

**The payloads,** from `tools/function-payload.mjs`, each from an LF checkout (`git -c core.autocrlf=false worktree add --detach`):

| Function | Pinned revision | Files | Payload hash | Use |
|---|---|---|---|---|
| `game` | `1e16cdc` | 29 | `0308e392d1cce72306be766a47bb8f05ff65bfafcf82acb74db8bd14d0baefd1` | the deploy |
| `admin` | `1e16cdc` | 29 | `4ac0bbcff928f1185934b810e53c0bfd9cb6366c663c7747917d33e15cde1b76` | the deploy |
| `game` | `8eb471d` | 27 | `d6a053f4baefdb53c4259e8a41a5c7578015340e6738b18f4e3eaf18665efa55` | the rollback: v16's own payload, as K1-5's Gate C deployed it |
| `admin` | `8eb471d` | 27 | `48c6259dd502d565ca596abda052250b2388336aa39a53455aee433eff7a991f` | the rollback: v9's own payload |

- **The rollback pins reproduce exactly:** both match the hashes K1-5 recorded before deploying v16 and v9 (`docs/kingdoms-k1-report.md`, 5.1), from an LF checkout. A rollback deploys their code; its `ezbr_sha256` may still differ from theirs.
- **`tools/deploy-functions.mjs`** (SHA-256 `697a409a…`) and **`tools/function-payload.mjs`** (`3f212e7e…`) are byte-identical at `8eb471d` and `1e16cdc`.
- **The pinned code is closed:** at `1e16cdc`, `KINGDOMS_OPEN = false`, `CLAIM_MIN_LEVEL` and `CLAIM_COST` `null`, `KINGDOM_ECONOMY = false`, and every economy parameter `null`. The only environment names it reads are `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `KINGDOMS_TEST` and `KINGDOM_ECONOMY_TEST`; the last two apply only with the local gateway (`testConfigFrom()`), and their names in production are still a stop.
- **A later `main`** may be used instead of `1e16cdc` only if the tool shows the same payload hash for both functions, and that is reviewed.

**Every executable input is pinned to `1e16cdc` too** (K2-OPS04). Each check file and the down file is taken with `git show 1e16cdc:<path>`, never from whatever `main` is at the time, and each tool runs from the pinned checkout. Documentation can move `main` on; nothing it changes reaches a gate. **Before each gate, each file used is checked against this table: a different size or SHA-256 is a stop.** All are LF, with no carriage return.

| File (at `1e16cdc`) | Bytes | SHA-256 | Last changed |
|---|---|---|---|
| `supabase/checks/resource_ledger_precheck.sql` | 2,225 | `69c89434b116df9e9116a325cbf4fb63534597fd80b9d2283d7863bdb211bff3` | `3dbf730` |
| `supabase/checks/resource_ledger_state.sql` | 2,018 | `788593a0aeb01b014e6a5dd55c69292f39e6813d0107b5ce7fa39bc989c90a06` | `3dbf730` |
| `supabase/checks/resource_ledger_verify.sql` | 10,908 | `fca1a0a9f724f5a4e4c1834b228f41e9f6b0d8f1a2e5a19d3b5214d9928b4f8b` | `e911f0a` |
| `supabase/checks/kingdoms_precheck.sql` | 4,915 | `811dca209cdbe0421240effb59251a3159499a38ea691b1f5f0cd5c49762efc2` | `bf0b504` |
| `supabase/checks/kingdoms_state.sql` | 2,703 | `795e9674fd053357519158f54a57f709b145dd4fe4886c0b51a9aeabef45e94e` | `bf0b504` |
| `supabase/checks/kingdoms_deploy_verify.sql` | 8,060 | `0114ecaaef8e7aca15bb9d91a4e18ab0f9c7f09bb20f72634531d2b7c8095b79` | `bf0b504` |
| `supabase/checks/kingdom_verify.sql` | 2,088 | `e9bdda9d9a7773a0dd0188f8c2e4a617e4ea4b4e038502c62c2560864499641f` | `4a9a56b` |
| `supabase/checks/pending_rewards_verify.sql` | 2,730 | `859ba226a9b16b6b26173df4119ef45ddf88bfe0d42380dc6965da76d3f0db4f` | `96f435e` |
| `supabase/checks/pending_rewards_state.sql` | 1,875 | `fb3d098d638f331518615a0f57b2977c9c29749b63ff7ecf3a04a9fd664dcc2b` | `31c1c10` |
| `supabase/rollback/20261128120000_resource_ledger_down.sql` | 1,024 | `f67286ca38b3621cf0ee8f47c991cd0805c61963b28f4a65b298a5e1ad4e86d0` | `3dbf730` |
| `tools/function-payload.mjs` | 4,473 | `3f212e7eadcec79ca845dc9317813b9961a69fc651b17bb8ee96f5c22c38cf85` | `31c1c10` |
| `tools/deploy-functions.mjs` | 2,611 | `697a409a3bd6e38b1fabdf5bd0781edbb01a0bc6d0c5e1cd93e07489fec60b4a` | `a613318` |

The SQL written out in this procedure (5.2) is pinned by being here: the time zone, the corrections audited, the three role probes and the rollback's guard.

### 5.2 How production is read

**As in K1-5** (5.2 of the K-1 report), unchanged, with the owner's access token, which is never printed or recorded:
- **`GET /v1/projects/janiqspmhkbsyemkknpv/functions`** for the functions;
- **`POST /v1/projects/janiqspmhkbsyemkknpv/database/query`** for the database. **Every read is one request:** `set transaction read only;` then the exact check file from `1e16cdc` (5.1's table);
- **the secrets' names,** with K1-5's exact command (the token from the environment). It maps each entry to its `name` before anything is printed; any other shape or status prints only the stop line. It was rehearsed against a mock in K1-5 and ran in K-1's three gates:

  ```
  node --input-type=module -e "const r = await fetch('https://api.supabase.com/v1/projects/janiqspmhkbsyemkknpv/secrets', { headers: { Authorization: 'Bearer ' + process.env.SUPABASE_ACCESS_TOKEN } }); const b = await r.json().catch(() => null); if (!r.ok || !Array.isArray(b) || !b.every((e) => e && typeof e.name === 'string')) { console.log('STOP: HTTP ' + r.status + ', not a list of named secrets; nothing else printed'); process.exit(1); } console.log(b.map((e) => e.name).sort().join('\n'));"
  ```

  **Every name is recorded.** A different set of the platform's own names is recorded, not a stop. **Only `KINGDOMS_TEST` or `KINGDOM_ECONOMY_TEST` is a stop,** and so is the stop line.
- **No CLI in Gate A.** The CLI is linked only in Gate B, for the history repair.

**Two reads are written out here, not in a check file,** each a single read-only `SELECT` in the same form:
- **the time zone** (Gate A, step 6; K2-1-Q4 and the K2-4 re-review's carry-forward). The ledger dates its rows with `current_date`, which follows the calling session's `TimeZone`; the `admin` function counts its window in UTC days (4.6). So it reads the server's default and **every per-database or per-role override,** not only the API session's own setting:

  ```
  select current_setting('TimeZone') as session_timezone,
    (select reset_val from pg_settings where name = 'TimeZone') as default_timezone,
    (select source from pg_settings where name = 'TimeZone') as default_source,
    coalesce((select string_agg(coalesce(r.rolname, 'every role') || ' in ' || coalesce(d.datname, 'every database') || ': ' || c, '; ' order by 1)
      from pg_db_role_setting s
      left join pg_roles r on r.oid = s.setrole
      left join pg_database d on d.oid = s.setdatabase
      cross join lateral unnest(s.setconfig) as c
      where c ilike 'timezone=%'), 'none') as timezone_overrides,
    (current_date = (now() at time zone 'UTC')::date) as current_date_is_utc
  ```

  **Expected:** `UTC`, `UTC`, any source (recorded), `none`, true.
- **the corrections audited** (Gate B's rollback): `select count(*) from public.admin_log where action = 'edit' and details::text like '%"kingdom.%';`. A Kingdom correction is audited as an `edit` whose changes name `kingdom.stock.*` or `kingdom.levels.*`; none is possible while the economy is closed.
- **the `authenticated` role probes** (the control alone at Gate A, step 8; all three at Gate B, step 7, and after Gate C's deploys; K2-OPS02): three requests, each in the same read-only form, each switching to the role for its transaction only:
  - **the control:** `set local role authenticated; select current_user as probe_role, session_user as login_role`. **It must return `authenticated`** (and the login role, recorded). This proves the switch happened, so the two refusals below are the role's own;
  - **the table:** `set local role authenticated; select day from public.resource_ledger limit 1`. **It must fail with `42501` "permission denied for table resource_ledger";**
  - **the function:** `set local role authenticated; select public.resource_ledger_add('"probe"'::jsonb)`. **It must fail with `42501` "permission denied for function resource_ledger_add".** The argument isn't an array, so even with execute wrongly granted the function refuses (`bad_arguments`) before writing, and the read-only transaction couldn't write anyway.
  - **The message matters, not only the code:** a role the session can't switch to also fails with `42501`, but as "permission denied to set role \"authenticated\"" (rehearsed, 5.7). That, or the control returning another role, is a stop: **the probe didn't run, and no other method is tried.** If the query endpoint can't switch roles at all, the gate stops and the procedure returns for review.
  - **What it is and isn't:** a database-role probe. It shows that the `authenticated` role, as PostgreSQL resolves it, can neither read the table nor call the function. It isn't an end-to-end request with a real player's session, which this procedure doesn't make (5.8).
- **the rollback's guard** (Gate B's rollback, step 4; K2-OPS03), sent in the same transaction as the down file, just before it:

  ```
  lock table public.resource_ledger in access exclusive mode;
  do $guard$ begin
    if exists (select 1 from public.resource_ledger) then
      raise exception 'STOP: the resource ledger has rows; nothing is dropped' using errcode = 'P0001';
    end if;
  end $guard$;
  ```

  The lock holds every other reader and writer off until the transaction ends, so the emptiness checked is the emptiness dropped. A row makes the whole transaction fail, and nothing is dropped.

### 5.3 Gate A: the read-only inspection (its own authorization)

1. **The functions:** `game` v16 and `admin` v9 as in 5.1: version, status, `verify_jwt`, update time and `ezbr_sha256`.
2. **`resource_ledger_state.sql`:** `table_present` false; `ledger_rows` empty; `function_present` false; no md5 and no owner; `history_recorded` false; `history_versions` exactly the three versions.
3. **`resource_ledger_precheck.sql`:**
   - row 1, 17.11;
   - **rows 2 and 3, `none`:** no ledger table, and no `resource_ledger_*` function;
   - row 4, true: the gold ledger exists;
   - **row 5, `none`:** nothing constrains the gold ledger's `source`, which K2-2's building costs and cancel refunds use;
   - row 6, true;
   - row 7, the three versions.
4. **K-1's contract,** which K-2 must not change:
   - `kingdoms_state.sql`: true, **0** plots, 7, `afac33ee…`, `postgres`, true, the three versions;
   - `kingdoms_deploy_verify.sql`: **17 of 17 `ok`.** Row 16 is `save_hero_with_rewards()`'s md5, `46cea39f…`. **No row is waived in production;**
   - `kingdom_verify.sql` (I-1): no rows.
5. **R-1's contract:** `pending_rewards_verify.sql`, 10 of 10; `pending_rewards_state.sql`, md5 `46cea39f…`, 1,329 characters, `postgres`.
6. **The time zone** (5.2): `UTC`, `UTC`, its source recorded, `none`, true.
7. **The secrets' names:** neither `KINGDOMS_TEST` nor `KINGDOM_ECONOMY_TEST`.
8. **The role switch's control** (5.2; K2-OPS02): `set local role authenticated; select current_user as probe_role, session_user as login_role`, in the read-only form. **It must return `authenticated`.** Nothing about the ledger is needed for it, so it shows **before anything is applied** whether the endpoint can run Gate B's role probes. A failed switch, or the login role coming back (as it would if the request weren't one transaction, so `set local` did nothing), is a stop.

**Stop conditions:** anything other than every expected value above. That includes:
- another function version or `ezbr_sha256`;
- another history entry;
- any ledger object already present, or a constraint on the gold ledger's `source`;
- any K-1 or R-1 difference, a plot, or an I-1 row;
- **a time zone other than UTC, anywhere it applies, or `current_date` not the UTC date.** The ledger's days and the console's "UTC days" would then disagree. **What to do about it is the owner's decision,** separately: this procedure changes no setting;
- either test name among the secrets;
- the role switch's control not returning `authenticated`.

**The response is the same in every case:** stop, record, and return the evidence for review. **There is no alternative route:** no `db push`, no `--include-all`, and no reconciling of the earlier history entries.

**At the end of Gate A:** independent review of the evidence, then the owner's decision on Gate B.

### 5.4 Gate B: the migration (the owner's authorization, after Gate A's review)

**Applying and verifying:**
1. **Re-read Gate A's steps 1 to 8.** They must be unchanged. **Check each file this gate uses against 5.1's table** (size and SHA-256).
2. **Take the file:** `git show 1e16cdc:supabase/migrations/20261128120000_resource_ledger.sql`. Check it has 5,675 bytes, no carriage return, and SHA-256 `d9f7b359…58c6`.
3. **Apply it** through the query endpoint as one request: `begin;`, the file's exact bytes, then `commit;`. Record the answer. Nothing else is applied.
4. **Verify what was installed, before the history is touched** (K2-OPS01), each read-only, **even if the apply answered success:**
   - **`resource_ledger_state.sql`:** true, **`0`**, true, `6613f79f4c0ee9d6bc1d9fc6d39b1ce9`, `postgres`, **false, exactly the three versions;**
   - **`resource_ledger_verify.sql`: rows 1 to 25 all `ok`, and row 26 not `ok`.** Row 26 is the history entry, which step 5 records; **it is expected false here only,** and not waived: after step 5 it must be `ok`.

   **Anything else is a stop, and the history isn't recorded.** An installed migration and an accepted one are different states: only this checkpoint lets step 5 start.
5. **Record only this version in the history:**
   - `npx supabase link --project-ref janiqspmhkbsyemkknpv`;
   - `npx supabase migration repair 20261128120000 --status applied --linked`;
   - `npx supabase unlink`.

   **Disclosed:** as in L-3, #102 and K1-5, the CLI may create its short-lived login role for this, and Gate B's authorization includes it. Record the outputs.
6. **Verify,** each read-only:
   - **`resource_ledger_verify.sql`: all 26 rows `ok`.** Row 19 is the function's md5, `6613f79f…`; rows 7 to 13 and 20 to 25 are the privileges of `service_role`, `authenticated`, `anon` and PUBLIC, and the exact access lists. **No row is waived;**
   - **`resource_ledger_state.sql`:** true, **`0`**, true, `6613f79f4c0ee9d6bc1d9fc6d39b1ce9`, `postgres`, true, and exactly the four versions. **The empty dormant ledger** is its `0`;
   - **K-1's contract:** `kingdoms_state.sql` true, **0** plots, 7, `afac33ee…`, `postgres`, true (its history now the four versions); `kingdoms_deploy_verify.sql` 17 of 17; `kingdom_verify.sql` no rows;
   - **R-1's:** `pending_rewards_verify.sql`, 10 of 10, with the md5 unchanged;
   - **the time zone,** unchanged;
   - **two refused requests with the publishable key** (as `apikey` and bearer), the `anon` role over the REST interface:
     - **`POST /rest/v1/rpc/resource_ledger_add`** with `{"p_entries":"probe"}`. **It must answer HTTP 401 with SQLSTATE `42501`.** The argument isn't an array, so even with execute wrongly granted, the function refuses with `MRARG` (400) before writing anything. The rehearsal showed exactly that. **A 400 is itself a stop;**
     - **`GET /rest/v1/resource_ledger?select=day&limit=1`.** **It must answer HTTP 401 with SQLSTATE `42501`.** With select wrongly granted, it answers 200 with no rows (rehearsed). **A 200, even empty, is a stop;**
   - **the functions:** `game` v16 and `admin` v9, unchanged.
7. **The `authenticated` role probes** (5.2; K2-OPS02): the control returns `authenticated`, and the table and the function each fail with `42501` and their own message. **A stop:** a failed switch; the control returning another role; **either probe answering instead of being refused** (a result, even with no rows); or `bad_arguments`.

**What covers each role:** `anon` by the REST probes and the verify rows; `authenticated` by the role probes and the verify rows (8 and 22, which count a role's memberships, so they cover any grant reaching it); PUBLIC and `service_role` by the verify rows. **No real player's session is used** (5.8).

**If a step fails, times out, or its answer is unclear:** read `resource_ledger_state.sql`, act only by this table, and **retry, re-apply, repair or roll back nothing automatically.** Each named row was rehearsed (5.7).

**A row matches only if every column matches,** including the row count and the exact history. "The three versions" means exactly `20261115090000, 20261123120000, 20261125120000`; "the four" means those plus `20261128120000`, nothing else.

| Table, rows, function, md5, owner | `history_recorded`, `history_versions` | Meaning | What happens |
|---|---|---|---|
| false, empty, false, none, none | false, the three | Not applied | **Stop.** A new apply needs a new authorization |
| true, 0, true, `6613f79f…`, `postgres` | false, the three | Applied; the history repair is incomplete | **At step 4, the expected checkpoint.** After step 5, a stop: repeating step 5 needs the owner's authorization |
| false, empty, false, none, none | true, the four | Inconsistent: recorded, not present | **Stop.** Investigate first |
| **true, 0, true, `6613f79f…`, `postgres`** | **true, the four** | **Applied and recorded, exactly as reviewed** | **Go on** with steps 6 and 7. **This is the only row that goes on** |
| true, any, true, with the md5 or owner not as expected | either | Not the reviewed migration (a CRLF copy gives `1467c7f9…`) | **Stop.** Compare the definition with the reviewed file, and report |
| true, **more than 0**, … | either | **The ledger isn't empty:** something wrote to it | **Stop.** Nothing should call the function while the economy is closed |
| **Anything else:** for example the table without the function, another history entry, or a missing, incomplete or malformed result from the check | | **Not a state this procedure expects** | **Stop** (K1-OPS02). Record it, and return it for review. Nothing authorizes an automatic apply, repair, rollback or retry |

**The table describes the migration's state, nothing more** (K2-OPS01). Its "go on" row allows the read-only checks of steps 6 and 7 to run; **it never outweighs one of them.** A verify row not `ok`, a probe not refused as written, or any other contract check failing is a stop, even with the state row exactly as reviewed. Installed and recorded is not accepted: Gate B is accepted only in independent review of every step's evidence.

**Rollback, separately authorized.** It enforces the down file's own prerequisites, written in its header (K1-OPS01's form). **Every prerequisite must hold before anything is dropped; any that doesn't is a stop for review.**
1. **The economy never ran.** Each of these must hold:
   - **the deployed functions** are ones whose code can't open it: `game` v16 and `admin` v9 (no economy code), or the closed pins (`1e16cdc`, `KINGDOM_ECONOMY` false), with the versions and `ezbr_sha256` recorded at their deploys;
   - **the secrets' names** include neither `KINGDOMS_TEST` nor `KINGDOM_ECONOMY_TEST`;
   - **no Kingdom correction has been audited:** the count in 5.2 is 0. (On a local database where the tests had made corrections, it gave 16: the read finds them. On a clean one, 0; 5.7.)
2. **The ledger is empty:** `resource_ledger_state.sql` shows `ledger_rows` 0. **Rows present are a stop:** they are the statistics #86 and staff read, and a drop can't be undone.
3. **Nothing deployed calls the function.** If Gate C has run, both functions are first rolled back to their previous pins (5.5's rollbacks, separately authorized and verified), then re-read: `game` and `admin` must both be running v16's and v9's code.
4. **Drop the objects, guarded, as one transaction** (K2-OPS03), through the query endpoint as one request:
   - `begin;`;
   - **the guard** (5.2): an exclusive lock on the ledger, then the check that it has no row;
   - **the down file's exact bytes,** `git show 1e16cdc:supabase/rollback/20261128120000_resource_ledger_down.sql`: **1,024 bytes, no carriage return, SHA-256 `f67286ca…86d0`** (5.1). Anything else is a stop;
   - `commit;`.

   Record the answer. **The guard makes step 2 hold at the moment of the drop,** not only when it was read: a row written in between makes the transaction fail with "STOP: the resource ledger has rows; nothing is dropped", and the table, its rows and the function stay as they were (rehearsed, 5.7). That failure is a stop for review, like any other.
5. **Then the history,** separately: `npx supabase migration repair 20261128120000 --status reverted --linked`, linked and unlinked as in Gate B's step 5.
6. **Verify,** read-only. **The original state, exactly:**
   - **`resource_ledger_state.sql`:** false, empty, false, none, none, false, and exactly the three versions;
   - **the precheck:** rows 2, 3 and 5 `none`, and row 7 the three versions;
   - **K-1's and R-1's checks** as in Gate A.

**If the drop or the history step fails, times out, or is unclear:** read `resource_ledger_state.sql`, and stop; record the answer and return it for review. **Nothing is re-run, repaired or re-applied automatically.** A state with the objects dropped and the history still recorded is the stop table's "recorded, not present" row; repairing the history then needs its own authorization.

**At the end of Gate B:** independent review of the installed contract, then the owner's decision on Gate C.

### 5.5 Gate C: the `game` and `admin` deploys (the owner's authorization, after Gate B's review)

**Before the deploys:**
1. **Re-read:**
   - the functions (`game` v16 and `admin` v9, with Gate A's `ezbr_sha256`);
   - the secrets' names (neither test name);
   - `resource_ledger_state.sql` (as at the end of Gate B, **0 rows**) and **`resource_ledger_verify.sql` (26 of 26):** the grants the new functions rely on, which could drift between gates;
   - `kingdoms_state.sql` (0 plots) and `kingdoms_deploy_verify.sql` (17 of 17);
   - **the zones: `kingdoms_precheck.sql` row 6 `none`.** `admin` v9's zone editor stays live between gates and could have changed them (as in K1-5);
   - `pending_rewards_verify.sql` (10 of 10);
   - the time zone;
   - **each file this gate uses, against 5.1's table** (size and SHA-256).

   **Anything else is a stop.**
2. **The pinned checkout,** outside the repository: `git -c core.autocrlf=false worktree add --detach ../cm-deploy-1e16cdc 1e16cdc`. `git status --porcelain` must be empty.
3. **The payload checks,** with `SUPABASE_PROJECT_REF` unset:
   - **`node tools/function-payload.mjs game --rev 1e16cdc --root ../cm-deploy-1e16cdc`:** 29 files, each `matches`, the production target, and payload `0308e392…efd1`;
   - **`… admin …`:** 29 files, each `matches`, and payload `4ac0bbcf…1b76`.
   - **Anything else is a stop.**

**`game` first, then `admin`.** Each deploy is checked before the next starts. A stop after the first leaves the second undeployed.

**A deploy is accepted, and the next step may start, only if all of these hold** (K1-OPS03):
- **the deploy script's answer** for that function is a success (`<slug> 201`, ACTIVE);
- **re-read with `GET …/functions`:** that function's version is exactly one more than before; ACTIVE; `verify_jwt` false; a new update time and `ezbr_sha256`; **all recorded;**
- **the other function is unchanged:** the same version, update time and `ezbr_sha256`;
- **its boot check passes.**

**A failed, timed-out or unclear deploy, or any of these not holding:** re-read the functions' metadata, read-only; record it; **stop.** No deploy is repeated, no other deploy starts, and nothing is rolled back without a new authorization.

**The boot check** is a request that changes nothing. **A 503** may be repeated **at most three more times, 30 seconds apart;** if it still isn't a pass, stop. **A 500, a platform error, or any other answer** is a stop, with rollback for the owner to decide.

4. **Deploy `game`:** `node tools/deploy-functions.mjs game`, run in the checkout, then check the criteria. The version is expected to be 17; it is read, not assumed. `admin` must still be v9.
5. **`game`'s boot check:** `POST https://janiqspmhkbsyemkknpv.supabase.co/functions/v1/game` with `{"action":"state"}` and no token. **It must answer 401 `{"error":"Please sign in again."}`.**
6. **The checkpoint between the deploys** (K2-OPS04), each read-only, **before `admin` is deployed:**
   - **the functions:** `game`'s deploy accepted as above (v17, its new `ezbr_sha256`, its boot check); **`admin` still v9,** with Gate A's update time and `ezbr_sha256`;
   - **`resource_ledger_state.sql`:** still true, **0 rows**, true, `6613f79f…`, `postgres`, true, the four versions;
   - **`kingdoms_state.sql`:** still **0 plots**, 7 functions, `afac33ee…`, `postgres`, and the four versions;
   - **`pending_rewards_state.sql`:** md5 `46cea39f…`, 1,329 characters, `postgres`;
   - **the secrets' names:** neither test name.

   **Anything else is a stop, and `admin` isn't deployed.** If the first deploy has caused any economic activity or drift in a contract, the second mustn't follow it. The full checks still come after both (step 9).
7. **Deploy `admin`:** `node tools/deploy-functions.mjs admin`, in the same checkout, then check the criteria. The version is expected to be 10. `game` must be unchanged since step 4.
8. **`admin`'s boot check:** `POST …/functions/v1/admin` with `{"action":"meta"}`, with the publishable key as `apikey` and bearer, and no sign-in. **It must answer 401 `{"error":"Please sign in."}`.** It shows only that the new version boots; the capability is checked in step 10.
9. **The database after both deploys:**
   - `resource_ledger_state.sql` unchanged: **0 rows**, and `resource_ledger_verify.sql` 26 of 26;
   - `kingdoms_state.sql` 0 plots; `kingdoms_deploy_verify.sql` 17 of 17; `kingdom_verify.sql` no rows;
   - `pending_rewards_verify.sql`, 10 of 10;
   - both publishable-key probes refused (401, `42501`), and the three `authenticated` role probes as in Gate B.
10. **The owner's live checks, with Kingdoms and the economy closed** (the post-deployment compatibility and regression criteria):
   - **the smoke check:** sign in and play normally (a fight, a move, the Gear tab), with no errors. **Loot is as before:** no Kingdom material appears in a fight's outcome (the material roll never runs while closed, and consumes no random number);
   - **nothing of Kingdoms for a player:** no "The Kingdom Lands" at the Crossroads, `(4, 4)` on the Overworld; no Kingdom section on the Hero tab; no "Kingdom materials" in the event banner;
   - **the admin console, as K-1 left it:** the Kingdoms section in the World group says "Kingdoms are closed"; the plots list is empty; a plot looked up by its coordinates is free, with no change offered;
   - **the admin console, what is new** (`admin`'s `meta` now reports `kingdoms: { version: 1, open: false, economy: { version: 1, open: false } }`, as the local closed run asserts):
     - **the Economy section's "Kingdom resources":** "The Kingdom economy is closed, so nothing is recorded while it stays closed."; both tables "Nothing recorded."; and "The last 14 days, *since* to *until* (UTC days).", with *until* today's UTC date;
     - **the World section's multipliers** show **"Kingdom materials"** with "It has no effect until the Kingdom economy opens." **It is looked at, not changed:** no multiplier, event or other production setting is saved during the checks;
     - **a hero's record** has no Kingdom box (no hero has a Kingdom).
   - **This is the one visible production change.** It's for staff, and read-only in effect.
   - **Afterwards:** `resource_ledger_state.sql` still **0 rows**; `kingdoms_state.sql` still **0 plots** and the four versions; `kingdom_verify.sql` no rows; and the corrections audited (5.2), still 0.
11. **Remove the pinned checkout.**

**Rollback, separately authorized, for each function on its own.** A rollback is itself a deploy, with the same acceptance criteria: the script's success; the re-read metadata (one version more: a rollback makes a **new** version), ACTIVE, `verify_jwt` false, a new update time and `ezbr_sha256`, all recorded; the other function unchanged; the boot check, with the same bounded retries. A failed or unclear rollback is a stop, in the same way.
- **`game`:** the LF checkout at `8eb471d`; the payload check, 27 files, each `matches`, payload `d6a053f4…fa55`; deploy `game`, and check the criteria; the boot check (401 "Please sign in again."). **Cost: none while closed.** v16 has no economy code, and no Kingdom can exist.
- **`admin`:** the LF checkout at `8eb471d`; the payload check, 27 files, each `matches`, payload `48c6259d…991f`; deploy `admin`, and check the criteria; the boot check (401 "Please sign in."). **Cost:** the console's economy capability goes: the ledger section and the "Kingdom materials" multiplier, as K2-4 designed for `admin` v9. K1-4's closed Kingdoms section stays.
- **The ledger stays** after either rollback. Nothing calls it, and it is empty. Removing it is Gate B's rollback, separately authorized, **after** both functions are rolled back.

**Every intermediate state works with the published site** (plan 2.9). The site has had K2-2 to K2-4 since their merges, all closed:

| Database | `game` | `admin` | When | Effect |
|---|---|---|---|---|
| no ledger | v16 | v9 | now; after Gate B's rollback | None |
| the ledger, empty | v16 | v9 | after Gate B | None. Nothing calls the function, and no role but `service_role` can reach the table |
| the ledger, empty | v17 (closed) | v9 | after `game`'s deploy; after `admin`'s rollback | None for players. The console is as K-1 left it |
| the ledger, empty | v16 | v10 (closed) | after `game`'s rollback | None for players. The console's ledger section reads the empty ledger; the "Kingdom materials" multiplier shows, dormant |
| the ledger, empty | v17 (closed) | v10 (closed) | after Gate C | The console's ledger section and the dormant multiplier. Nothing for players |
| **no ledger** | any | **v10** | **not allowed:** Gate B's rollback comes after both functions' | The console's ledger read would fail and say so. Nothing for players |

**At the end of Gate C:** independent review of the production evidence. **Kingdoms and the economy stay closed. Activation is a separate decision.**

### 5.6 The tools and checks

| File | What it does | Writes? |
|---|---|---|
| `supabase/checks/resource_ledger_precheck.sql` (K2-1) | No ledger table or functions, the gold ledger present and unconstrained, the history | No (one `SELECT`) |
| `supabase/checks/resource_ledger_state.sql` (K2-1) | One row: the table, its row count, the function, its md5 and owner, and the history | No |
| `supabase/checks/resource_ledger_verify.sql` (K2-1) | 26 rows: RLS, no policy, the exact constraints and columns, every role's privileges and the exact access lists, the function's signature, security and md5, and the history | No |
| `supabase/checks/kingdoms_state.sql`, `kingdoms_deploy_verify.sql`, `kingdoms_precheck.sql` (row 6), `kingdom_verify.sql` (K1-1) | K-1's contract, I-1 and the zones | No |
| `supabase/checks/pending_rewards_verify.sql`, `pending_rewards_state.sql` (#102) | R-1's function, unchanged | No |
| The time zone, the corrections audited and the three `authenticated` role probes (5.2) | Written out in this procedure | No |
| The rollback's guard (5.2) | Locks the ledger and refuses to go on if it has a row, in the drop's own transaction | Yes (rollback only; it writes nothing itself) |
| `supabase/rollback/20261128120000_resource_ledger_down.sql` (K2-1) | Drops the function and the table | Yes (rollback only) |
| `tools/function-payload.mjs` (#102) | What `deploy-functions.mjs <slug>` would upload, checked byte for byte against a pinned revision, with the target and a payload hash | No |
| `tools/deploy-functions.mjs` | The deploy, one slug at a time | Yes (Gate C only) |

**No new tool or check file.** The reads written out in 5.2 are single statements, each in the read-only form; the guard runs only inside the rollback's transaction. All are pinned by being in this procedure.

### 5.7 Rehearsed on the local stack (2026-12-01)

On the owner's desktop (Postgres 17.11), with the stack started **without** `supabase/functions/.env`, so both functions ran closed, as production will. The database was put in production's expected shape: the ledger dropped with its down file, and the history exactly the three versions. **Every read used the read-only form:** one transaction, `set transaction read only;`, then the check file's exact bytes from git.

| Rehearsal | Result |
|---|---|
| **Gate A's reads** | **State:** false, empty, false, none, none, false, the three versions. **Precheck:** 17.11; rows 2, 3 and 5 `none`; 4 and 6 true; 7 the three versions. **K-1:** 0 plots, 7 functions; `kingdom_verify.sql` no rows. **R-1:** 10 of 10. **The time zone:** `UTC`, `UTC`, "configuration file", `none`, true |
| **The read-only form with a write** | Refused ("cannot execute CREATE TABLE in a read-only transaction"); nothing created |
| **The apply:** `begin;`, `git show 1e16cdc:…`, `commit;` | 5,675 bytes, no carriage return, SHA-256 `d9f7b359…`. Applied. The state straight after: true, 0, true, **`6613f79f…`**, `postgres`, **false**, the three versions: the "applied, not recorded" row |
| **The history repair** (`--local`) | "Repaired migration history: [20261128120000] => applied"; the four versions |
| **Verification** | **State:** true, 0, true, `6613f79f…`, `postgres`, true, the four versions. **`resource_ledger_verify.sql`: 26 of 26.** Precheck row 7: the four. `kingdom_verify.sql`: no rows. `pending_rewards_verify.sql`: 10 of 10. `kingdoms_deploy_verify.sql`: 16 of 17, row 16 only (below) |
| **The probes** | Publishable key: **the call 401 `42501`** ("permission denied for function resource_ledger_add"); **the table 401 `42501`.** With execute and select wrongly granted to `anon`: **the call 400 `MRARG`,** nothing written (0 rows); **the table 200, no rows;** and verify rows 9, 11, 21 and 24 not `ok`. Revoked again: 401 and `42501` both, and 26 of 26 |
| **The rollback** | Prerequisites read: 0 rows; **the corrections-audited read gave 16** (the local tests' corrections): it finds them. The down file as one transaction, then `repair --status reverted`: false, empty, false, none, none, false, the three versions; precheck rows 2, 3 and 5 `none`, row 7 the three; K-1 and R-1 unchanged |
| **The stop table** | **Recorded, not present** (the down file before the history repair): false, empty, false, none, none, **true, the four.** **Not the reviewed migration** (this checkout's CRLF copy, 5,778 bytes): true, 0, true, **`1467c7f9…`**, `postgres`; verify row 19 not `ok`. Each row of 5.4's table is distinct |
| **The closed functions at this code** (`1e16cdc`'s, unchanged) | `KINGDOMS_EXPECT_CLOSED=1 npm run test:db`, on a fresh stack without `.env`: **pgTAP 360 of 360, and API tests 72 passed with 51 skipped,** as expected (the open-state ones). `admin`'s `meta` reports `kingdoms: { version: 1, open: false, economy: { version: 1, open: false } }` (`kingdoms-closed.test.mjs`) |
| **The boot checks** | `game`, no token: **401 `{"error":"Please sign in again."}`.** `admin`, with the publishable key: **401 `{"error":"Please sign in."}`** |
| **The payloads** | The four in 5.1, each from an LF worktree: every file `matches`, and the production target. The two rollback hashes equal K1-5's |

**The local deviation, as K1-5's:** K-1's md5 reads `70ea886e…` and R-1's `f825cc85…` here, so deploy-verify row 16 isn't `ok`, because the stack applies this Windows checkout's migrations with CRLF line endings (K-1 report 1.3 and 5.7). The ledger was applied from git's LF bytes, so its md5 is the reviewed one. **Production gets no waiver:** its values are the LF `afac33ee…` and `46cea39f…`.

**Afterwards:** the test configuration file was put back, the stack was stopped, and the temporary checkouts were removed.

**Rehearsed again for the review's amendments (2026-12-02),** on a fresh stack (`supabase stop --no-backup`, then started without `.env`): **no hero, no plot and no audited correction,** the ledger dropped and the history the three versions, as production's. Every check file was read from `1e16cdc`.

| Rehearsal | Result |
|---|---|
| **K2-OPS01, the checkpoint before the history** | Applied from `1e16cdc`'s LF bytes. **State:** true, 0, true, `6613f79f…`, `postgres`, **false, the three versions.** **Verify: rows 1 to 25 all `ok`; row 26 not `ok`** ("the migration history records 20261128120000"). After the repair: 26 of 26, and the four versions |
| **K2-OPS02, the `authenticated` role probes** | **Control:** `authenticated` (login role `postgres`). **Table:** `42501` "permission denied for table resource_ledger". **Function:** `42501` "permission denied for function resource_ledger_add". **With select and execute wrongly granted to `authenticated`:** the control still `authenticated`; the table answered (a row header, no rows); the function reached its own refusal, `bad_arguments`, and nothing was written (0 rows); verify flagged the grants. **Revoked again:** both refused as before; 26 of 26 |
| **K2-OPS02, a switch that fails** | As a temporary login role that isn't a member of `authenticated` (dropped afterwards): the control and the table probe both failed with **`42501` "permission denied to set role \"authenticated\""**: the same code as a real refusal, a different message. Hence the control, and the exact messages |
| **K2-OPS03, an eligible rollback** | **Every prerequisite held:** 0 rows, **0 corrections audited,** 0 plots, the functions closed. The down file from `1e16cdc`: 1,024 bytes, no carriage return, SHA-256 `f67286ca…`. **`begin;`, the guard, the down file, `commit;`:** "LOCK TABLE, DO, DROP FUNCTION, DROP TABLE, COMMIT". The state then "recorded, not present"; after `repair --status reverted`: **the original state exactly** (false, empty, false, none, none, false, the three versions; precheck rows 2, 3 and 5 `none`, row 7 the three; K-1 0 plots, 7 functions; R-1 10 of 10) |
| **K2-OPS03, a rollback refused** | Re-applied and recorded, then **one row written** through the function (`production`, `ore`, 7). The same transaction: **"ERROR: STOP: the resource ledger has rows; nothing is dropped"** straight after the lock. **Afterwards:** the same row (`2026-12-02`, `production`, `ore`, 7, 1), the table and the function present, md5 `6613f79f…`, 1 row, the four versions, and verify 26 of 26 |
| **K2-OPS04, the checkpoint between the deploys** | Its database reads, with the functions closed and the ledger emptied again: ledger true, 0, true, `6613f79f…`, `postgres`, true, the four; K-1 0 plots, 7 functions, `postgres`, the four; R-1's state present, `postgres`; the time zone unchanged; `game`'s boot check 401 "Please sign in again." The deploys themselves need production |
| **The pins** | The twelve files in 5.1's second table, each read with `git show 1e16cdc:<path>`: every size and SHA-256 as listed, no carriage return |

**The same local deviation:** K-1's and R-1's md5s read `70ea886e…` and `f825cc85…` here (CRLF); production gets no waiver. **Afterwards:** `.env` put back, the stack stopped (0 containers), the tree clean.

**Not rehearsed** (they need production): the Management API's endpoints; `supabase link` and the `--linked` repairs; the deploys; production's time zone, owners and `ezbr_sha256` after the deploys. The secrets-name command is K1-5's, rehearsed and run there, unchanged.

### 5.8 Decisions for the owner (at the gates, not now)

1. **Gate B:** authorizing the CLI's transient login role for the history repair, as in L-3, #102 and K1-5.
2. **Gate B: the probes' scope.** This procedure proposes **no real production account's session token:** the `anon` REST probes, the `authenticated` role probes (5.2) and the complete catalog checks instead, as the review of `22721c0` recommends. A live request signed in as a real account would need a production session's token handled during the gate.
3. **Gate C:**
   - **the order,** `game` then `admin`, as proposed;
   - **the console's ledger section and the dormant "Kingdom materials" multiplier** becoming visible to staff when `admin` is deployed.
4. **A time zone other than UTC** at Gate A: stop; changing the setting, or the console's wording, would be its own decision.
5. **Whether to roll anything back** if a gate stops, each separately.

**Activation, balancing values (`CLAIM_MIN_LEVEL`, `CLAIM_COST`, every economy parameter), the "Kingdom materials" multiplier's value and K-3** are not part of this procedure.

### 5.9 The carry-forwards, and where they are met

| Carried forward | Where |
|---|---|
| **K2-1-Q5:** the exact history and pinned migration bytes | 5.1 (the migration and every executable input); Gate B steps 1, 2, 4 and 5; the stop table |
| **K2-1-Q5:** the function's fingerprint and owner | `resource_ledger_state.sql` and verify row 19: Gate B steps 4 and 6, and Gate C steps 1, 6 and 9 |
| **K2-1-Q5:** K-1's and R-1's contracts preserved | Gates A (4, 5), B (6) and C (1, 6, 9, 10) |
| **K2-1-Q5 and the re-review:** the ledger empty while dormant | `ledger_rows` 0 at Gate B (steps 4 and 6), before Gate C, between its deploys, after them, and after the live checks; and, at the moment of any drop, the rollback's guard |
| **K2-1-Q5 and the re-review:** the privilege probes | The two publishable-key probes for `anon` and the three role probes for `authenticated` (Gates B and C); verify rows 7 to 13 and 20 to 25 for every role, `authenticated` included |
| **K2-1-Q5:** separate authorization for applying, deploying and rolling back | Each gate, and each rollback, on its own |
| **The re-review:** production's time zone | Gate A step 6, re-read at Gates B and C |
| **The re-review:** pinned functions | 5.1's payloads, Gate C steps 2 and 3, and the rollback pins |

**Not met here, and still outstanding** (4.5 and the re-review's list on #84): settlement days told apart from production days, and the provisional economic bounds (#86); refund headroom across all of gameplay (K-3); and, **before activation,** a repair procedure for a malformed state, what suspending and reopening the economy mean, real devices and screen readers, and a server-first activation procedure.

**After Gate C:** K-2's closeout: an independent operational review, then the record reconciled (this report, CLAUDE.md, #84 and its Project status). #84 stays open until then.

### 5.10 Review corrections (the review of `22721c0`, 2026-12-01)

**The review accepted:**
- the dormant rollout's architecture, and Gates A, B and C, each separately authorized;
- every pin, including the rollback payloads, which it cross-checked against K1-5's record;
- `game` before `admin`, the bounded boot checks, and that nothing ambiguous is repeated automatically;
- the time-zone check, with any difference a stop and no setting change implied;
- the intermediate states, and the owner's live checks as the compatibility criteria.

It asked for **four operational amendments. The owner authorized them** (2026-12-02). They are documentation and rehearsal only: no implementation, migration, check file, rollback file or tool changed, and nothing was done in production.

| Finding | The amendment |
|---|---|
| **K2-OPS01 (medium):** the history was recorded straight after the apply, before the installation was verified | **Gate B's new step 4:** after the apply, and before the history, the state must be true, 0, true, `6613f79f…`, `postgres`, false, the three versions, **and verify rows 1 to 25 `ok`, with row 26 not `ok`** (it is the history entry, expected false at this point only, and `ok` after step 5). Anything else stops, and the history isn't recorded. **The stop table describes the migration's state only:** its "go on" row lets steps 6 and 7 run, and never outweighs a failed check or probe there |
| **K2-OPS02 (low):** `authenticated` was probed only through the catalog | **Three database-role probes** (5.2, Gate B's step 7, and again after Gate C's deploys): `set local role authenticated` in the read-only form; a control that must return `authenticated`; then the table and the function, each refused with `42501` and its own message. **A failed switch** also gives `42501`, but "permission denied to set role", so it is told apart and is a stop. **The control runs first at Gate A** (its step 8), so an endpoint that can't switch roles stops the rollout before anything is applied, and returns it for review. Documented as a database-role probe, not an end-to-end signed-in request. **No real account's token** (5.8, the owner's decision) |
| **K2-OPS03 (medium):** the rollback read the ledger's emptiness in one request and dropped in another, and took the down file from `main` | **The guard, in the drop's own transaction:** an exclusive lock on the ledger, then a check that it has no row, then the down file, so a row written in between aborts everything. **The down file is pinned:** `1e16cdc`, 1,024 bytes, SHA-256 `f67286ca…`. **Rehearsed both ways on a clean stack** (5.7): an eligible rollback with every prerequisite truly met (0 corrections audited this time), and one refused with a row present, the row and the objects left intact |
| **K2-OPS04 (low):** nothing was re-read between the two deploys, and the checks and tools were read from `main` | **Gate C's new step 6:** after `game`'s deploy and boot check, before `admin`'s: `admin` still v9; the ledger still 0 rows with its md5 and the four versions; 0 plots, K-1's md5 and history; R-1's md5; neither test name. Anything else stops before `admin`. The full checks after both stay. **Every executable input is pinned to `1e16cdc`** (5.1's second table: the nine check files, the down file and the two tools, each with its size and SHA-256), and checked against it before each gate |

**Not repeated:** the rest of 5.7's first rehearsal, as nothing it covered changed.
