-- Database tests for Kingdoms K2-1, the resource ledger (#84; docs/kingdoms-k2-plan.md, 2.6;
-- docs/kingdoms-k2-report.md, section 1). Run on the local stack: npx supabase test db. One
-- transaction, rolled back at the end, so current_date is fixed for the whole run.
--
-- Every refused write or call is followed at once by a check that the ledger is exactly as it was
-- (K2-DB03). That is what proves it recorded nothing, not the error alone. A refused read changes
-- nothing, so it isn't followed by one.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;

select plan(138);

-- Start from an empty ledger (rolled back with the rest), so the totals below are exact.
delete from public.resource_ledger;

-- The ledger's whole contents, as one value, to compare before and after a refusal.
create function pg_temp.ledger_digest() returns text language sql as $$
  select coalesce(string_agg(format('%s|%s|%s|%s|%s', day, source, resource, amount, count), ';' order by day, source, resource), 'empty')
  from public.resource_ledger
$$;
create function pg_temp.amount_of(p_source text, p_resource text) returns bigint language sql as $$
  select amount from public.resource_ledger where day = current_date and source = p_source and resource = p_resource
$$;
create function pg_temp.count_of(p_source text, p_resource text) returns int language sql as $$
  select count from public.resource_ledger where day = current_date and source = p_source and resource = p_resource
$$;
create function pg_temp.e(p_source text, p_resource text, p_amount bigint) returns jsonb language sql as $$
  select jsonb_build_object('source', p_source, 'resource', p_resource, 'amount', p_amount)
$$;

-- ------------------------------------------------------------ the table
select has_table('public', 'resource_ledger', 'the table resource_ledger exists');
select columns_are('public', 'resource_ledger', array['day', 'source', 'resource', 'amount', 'count'],
  'its columns are day, source, resource, amount and count');
select col_type_is('public', 'resource_ledger', 'day', 'date', 'day is a date');
select col_type_is('public', 'resource_ledger', 'amount', 'bigint', 'amount is a bigint');
select col_type_is('public', 'resource_ledger', 'count', 'integer', 'count is an integer');
select col_is_pk('public', 'resource_ledger', array['day', 'source', 'resource'], 'the primary key is (day, source, resource)');
select ok((select relrowsecurity from pg_class where oid = 'public.resource_ledger'::regclass), 'its RLS is on');
select is((select count(*)::int from pg_policy where polrelid = 'public.resource_ledger'::regclass), 0,
  'it has no policy');
select ok((select not bool_or(has_column_privilege('anon', 'public.resource_ledger', c, 'select, insert, update, references'))
           from unnest(array['day', 'source', 'resource', 'amount', 'count']) as c)
          and not has_table_privilege('anon', 'public.resource_ledger', 'delete, truncate, trigger, maintain'),
  'anon has no privilege on the table or any column');
select ok((select not bool_or(has_column_privilege('authenticated', 'public.resource_ledger', c, 'select, insert, update, references'))
           from unnest(array['day', 'source', 'resource', 'amount', 'count']) as c)
          and not has_table_privilege('authenticated', 'public.resource_ledger', 'delete, truncate, trigger, maintain'),
  'authenticated has no privilege on the table or any column');
select ok((select bool_and(has_column_privilege('service_role', 'public.resource_ledger', c, 'select'))
                  and not bool_or(has_column_privilege('service_role', 'public.resource_ledger', c, 'insert, update, references'))
           from unnest(array['day', 'source', 'resource', 'amount', 'count']) as c)
          and not has_table_privilege('service_role', 'public.resource_ledger', 'delete, truncate, trigger, maintain'),
  'service_role can read every column, and write none');
select ok(not exists (select 1 from pg_class t, aclexplode(t.relacl) a where t.oid = 'public.resource_ledger'::regclass and a.grantee = 0)
          and not exists (select 1 from pg_attribute at, aclexplode(at.attacl) a
                          where at.attrelid = 'public.resource_ledger'::regclass and at.attnum > 0 and a.grantee = 0),
  'PUBLIC has nothing on the table or any column');
select ok(not (select bool_or(has_column_privilege('service_role', 'public.resource_ledger', c,
                 'select with grant option, insert with grant option, update with grant option, references with grant option'))
               from unnest(array['day', 'source', 'resource', 'amount', 'count']) as c)
          and not has_table_privilege('service_role', 'public.resource_ledger',
                 'delete with grant option, truncate with grant option, trigger with grant option, maintain with grant option'),
  'service_role holds no privilege with grant option, on the table or any column');
select is((select string_agg(coalesce(r.rolname, 'PUBLIC') || ' ' || x.privilege_type || case when x.is_grantable then ' with grant option' else '' end,
                             ', ' order by coalesce(r.rolname, 'PUBLIC'), x.privilege_type)
           from pg_class t cross join lateral aclexplode(t.relacl) x left join pg_roles r on r.oid = x.grantee
           where t.oid = 'public.resource_ledger'::regclass and x.grantee <> t.relowner),
  'service_role SELECT', 'the table''s access list, besides its owner, is exactly service_role SELECT, without grant option');
select is((select count(*)::int from pg_attribute where attrelid = 'public.resource_ledger'::regclass and attnum > 0 and attacl is not null), 0,
  'no column has an access list of its own');
select col_not_null('public', 'resource_ledger', 'day', 'day is not null');
select col_not_null('public', 'resource_ledger', 'source', 'source is not null');
select col_not_null('public', 'resource_ledger', 'resource', 'resource is not null');
select col_not_null('public', 'resource_ledger', 'amount', 'amount is not null');
select col_not_null('public', 'resource_ledger', 'count', 'count is not null');
select col_default_is('public', 'resource_ledger', 'amount', '0', 'amount defaults to 0');
select col_default_is('public', 'resource_ledger', 'count', '0', 'count defaults to 0');

-- The table's own constraints, written directly as its owner: the function is not the only guard.
select throws_ok($$ insert into public.resource_ledger (day, source, resource, amount, count) values (current_date, 'forfeit_delete', 'ore', -1, 1) $$,
  '23514', null, 'the table refuses an unknown source (forfeit_delete is not a source)');
select is(pg_temp.ledger_digest(), 'empty', 'and the ledger is still empty: the table refuses an unknown source (forfeit_delete is not a source)');
select throws_ok($$ insert into public.resource_ledger (day, source, resource, amount, count) values (current_date, 'production', 'gold', 1, 1) $$,
  '23514', null, 'the table refuses an unknown resource (gold has its own ledger)');
select is(pg_temp.ledger_digest(), 'empty', 'and the ledger is still empty: the table refuses an unknown resource (gold has its own ledger)');
select throws_ok($$ insert into public.resource_ledger (day, source, resource, amount, count) values (current_date, 'production', 'ore', -1, 1) $$,
  '23514', null, 'the table refuses a negative production total');
select is(pg_temp.ledger_digest(), 'empty', 'and the ledger is still empty: the table refuses a negative production total');
select throws_ok($$ insert into public.resource_ledger (day, source, resource, amount, count) values (current_date, 'construction', 'ore', 1, 1) $$,
  '23514', null, 'the table refuses a positive construction total');
select is(pg_temp.ledger_digest(), 'empty', 'and the ledger is still empty: the table refuses a positive construction total');
select throws_ok($$ insert into public.resource_ledger (day, source, resource, amount, count) values (current_date, 'admin_correction', 'ore', 1, -1) $$,
  '23514', null, 'the table refuses a negative count');
select is(pg_temp.ledger_digest(), 'empty', 'and the ledger is still empty: the table refuses a negative count');

-- ------------------------------------------------------------ the function's declaration and grants
select function_returns('public', 'resource_ledger_add', array['jsonb'], 'integer', 'resource_ledger_add(jsonb) returns integer');
select is((select count(*)::int from pg_proc p join pg_namespace s on s.oid = p.pronamespace
           where s.nspname = 'public' and p.proname = 'resource_ledger_add'), 1, 'only one function of that name');
select ok((select p.prosecdef and 'search_path=public' = any (p.proconfig)
           from pg_proc p where p.oid = 'public.resource_ledger_add(jsonb)'::regprocedure),
  'it is security definer, with search_path public');
select ok((select has_function_privilege('service_role', p.oid, 'execute')
                  and not has_function_privilege('authenticated', p.oid, 'execute')
                  and not has_function_privilege('anon', p.oid, 'execute')
                  and not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0 and a.privilege_type = 'EXECUTE')
           from pg_proc p where p.oid = 'public.resource_ledger_add(jsonb)'::regprocedure),
  'only service_role can execute it: not PUBLIC, anon or authenticated');
select ok(not has_function_privilege('service_role', 'public.resource_ledger_add(jsonb)'::regprocedure, 'execute with grant option'),
  'service_role can''t grant execute to anyone');
select is((select string_agg(coalesce(r.rolname, 'PUBLIC') || ' ' || x.privilege_type || case when x.is_grantable then ' with grant option' else '' end,
                             ', ' order by coalesce(r.rolname, 'PUBLIC'), x.privilege_type)
           from pg_proc f cross join lateral aclexplode(f.proacl) x left join pg_roles r on r.oid = x.grantee
           where f.oid = 'public.resource_ledger_add(jsonb)'::regprocedure and x.grantee <> f.proowner),
  'service_role EXECUTE', 'the function''s access list, besides its owner, is exactly service_role EXECUTE, without grant option');

set local role authenticated;
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(pg_temp.e('production', 'ore', 1))) $$, '42501', null, 'authenticated: calling it is refused');
reset role;
select is(pg_temp.ledger_digest(), 'empty', 'and the ledger is still empty: authenticated recorded nothing');
set local role authenticated;
select throws_ok($$ select * from public.resource_ledger $$, '42501', null, 'authenticated: reading the table is refused');
reset role;
set local role anon;
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(pg_temp.e('production', 'ore', 1))) $$, '42501', null, 'anon: calling it is refused');
reset role;
select is(pg_temp.ledger_digest(), 'empty', 'and the ledger is still empty: anon recorded nothing');
set local role anon;
select throws_ok($$ select * from public.resource_ledger $$, '42501', null, 'anon: reading the table is refused');
reset role;

-- ------------------------------------------------------------ recording, as service_role
set local role service_role;
select is(public.resource_ledger_add('[]'), 0, 'an empty request records nothing');
select is(public.resource_ledger_add(jsonb_build_array(
    pg_temp.e('production', 'ore', 30), pg_temp.e('construction', 'ore', -30), pg_temp.e('material_drop', 'material', 2))), 3,
  'a request with three entries changes three rows');
select ok((select count(*) = 3 from public.resource_ledger), 'service_role can read the table');
reset role;
create temporary table before_direct on commit drop as select pg_temp.ledger_digest() as d;
set local role service_role;
select throws_ok($$ insert into public.resource_ledger (day, source, resource, amount, count) values (current_date, 'production', 'food', 1, 1) $$,
  '42501', null, 'service_role can''t insert directly');
reset role;
select is(pg_temp.ledger_digest(), (select d from before_direct), 'and the ledger is unchanged: service_role inserted nothing');
set local role service_role;
select throws_ok($$ update public.resource_ledger set amount = 0 $$, '42501', null, 'service_role can''t update directly');
reset role;
select is(pg_temp.ledger_digest(), (select d from before_direct), 'and the ledger is unchanged: service_role updated nothing');
set local role service_role;
select throws_ok($$ delete from public.resource_ledger $$, '42501', null, 'service_role can''t delete directly');
reset role;
select is(pg_temp.ledger_digest(), (select d from before_direct), 'and the ledger is unchanged: service_role deleted nothing');

select is(pg_temp.amount_of('production', 'ore'), 30::bigint, 'produced 30 ore is recorded as production');
select is(pg_temp.amount_of('construction', 'ore'), -30::bigint, 'and spending 30 as construction: both, not a net 0');
select is(pg_temp.amount_of('material_drop', 'material'), 2::bigint, 'the material drop is recorded');
select is(pg_temp.count_of('production', 'ore'), 1, 'each row counts one request');
select is((select count(*)::int from public.resource_ledger where day = current_date), 3, 'the rows are today''s');

select is(public.resource_ledger_add(jsonb_build_array(pg_temp.e('production', 'ore', 5))), 1, 'a second request changes one row');
select is(pg_temp.amount_of('production', 'ore'), 35::bigint, 'its amount is added to today''s total');
select is(pg_temp.count_of('production', 'ore'), 2, 'and its count rises to 2');
select is(pg_temp.amount_of('construction', 'ore'), -30::bigint, 'the other rows are unchanged');

select is(public.resource_ledger_add(jsonb_build_array(pg_temp.e('production', 'food', 0))), 0, 'a zero amount records nothing');
select ok(pg_temp.amount_of('production', 'food') is null, 'and makes no row');
select is(public.resource_ledger_add(jsonb_build_array(pg_temp.e('production', 'food', 0), pg_temp.e('production', 'wood', 4))), 1,
  'zero beside a non-zero amount: only the non-zero one is recorded');
select is(pg_temp.count_of('production', 'wood'), 1, 'its count is 1');

select is(public.resource_ledger_add(jsonb_build_array(
    pg_temp.e('refund', 'ore', 30), pg_temp.e('forfeit_release', 'food', -7), pg_temp.e('admin_correction', 'wood', -3))), 3,
  'a refund, a release''s forfeit and a negative correction are recorded');
select is(public.resource_ledger_add(jsonb_build_array(pg_temp.e('admin_correction', 'wood', 10))), 1, 'a positive correction is recorded');
select is(pg_temp.amount_of('admin_correction', 'wood'), 7::bigint, 'corrections of either sign add up');
select is(pg_temp.amount_of('forfeit_release', 'food'), -7::bigint, 'the release''s forfeit is negative');
select is(pg_temp.amount_of('refund', 'ore'), 30::bigint, 'the refund is positive');

-- Every source with every resource, in one request: the most a call can carry.
select is(public.resource_ledger_add((
    select jsonb_agg(pg_temp.e(s, r, case when s in ('construction', 'forfeit_release') then -1 else 1 end))
    from unnest(array['production', 'material_drop', 'construction', 'refund', 'admin_correction', 'forfeit_release']) as s,
         unnest(array['ore', 'food', 'wood', 'material']) as r)), 24,
  'all 24 sources and resources in one request are recorded');
select is((select count(*)::int from public.resource_ledger), 24, 'one row for each');

-- The safe-integer bounds, in rows of their own.
delete from public.resource_ledger where source in ('material_drop', 'construction') and resource = 'food';
select is(public.resource_ledger_add(jsonb_build_array(pg_temp.e('material_drop', 'food', 9007199254740991))), 1,
  'the largest safe integer is accepted');
select is(pg_temp.amount_of('material_drop', 'food'), 9007199254740991::bigint, 'and recorded exactly');
select is(public.resource_ledger_add(jsonb_build_array(pg_temp.e('construction', 'food', -9007199254740991))), 1,
  'its negative is accepted');
select is(pg_temp.amount_of('construction', 'food'), -9007199254740991::bigint, 'and recorded exactly');

-- ------------------------------------------------------------ refusals (MRARG): each records nothing
create temporary table before_refusals on commit drop as select pg_temp.ledger_digest() as d;

select throws_ok($$ select public.resource_ledger_add(null) $$, 'MRARG', 'bad_arguments', 'null is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: null is refused');
select throws_ok($$ select public.resource_ledger_add('{"source": "production", "resource": "ore", "amount": 1}') $$,
  'MRARG', 'bad_arguments', 'an object instead of an array is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: an object instead of an array is refused');
select throws_ok($$ select public.resource_ledger_add('"production"') $$, 'MRARG', 'bad_arguments', 'a string is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: a string is refused');
select throws_ok($$ select public.resource_ledger_add((select jsonb_agg(pg_temp.e('production', 'ore', 1)) from generate_series(1, 25))) $$,
  'MRARG', 'bad_arguments', 'more than 24 entries are refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: more than 24 entries are refused');
select throws_ok($$ select public.resource_ledger_add('[1]') $$, 'MRARG', 'bad_arguments', 'an entry that isn''t an object is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: an entry that isn''t an object is refused');
select throws_ok($$ select public.resource_ledger_add('[{"source": "production", "resource": "ore"}]') $$,
  'MRARG', 'bad_arguments', 'an entry without an amount is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: an entry without an amount is refused');
select throws_ok($$ select public.resource_ledger_add('[{"source": "production", "resource": "ore", "amount": 1, "note": "x"}]') $$,
  'MRARG', 'bad_arguments', 'an entry with an extra key is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: an entry with an extra key is refused');
select throws_ok($$ select public.resource_ledger_add('[{"source": 1, "resource": "ore", "amount": 1}]') $$,
  'MRARG', 'bad_arguments', 'a source that isn''t a string is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: a source that isn''t a string is refused');
select throws_ok($$ select public.resource_ledger_add('[{"source": "production", "resource": null, "amount": 1}]') $$,
  'MRARG', 'bad_arguments', 'a resource that isn''t a string is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: a resource that isn''t a string is refused');
select throws_ok($$ select public.resource_ledger_add('[{"source": "production", "resource": "ore", "amount": "5"}]') $$,
  'MRARG', 'bad_arguments', 'an amount written as a string is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: an amount written as a string is refused');
select throws_ok($$ select public.resource_ledger_add('[{"source": "production", "resource": "ore", "amount": null}]') $$,
  'MRARG', 'bad_arguments', 'a null amount is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: a null amount is refused');
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(pg_temp.e('forfeit_delete', 'ore', -1))) $$,
  'MRARG', 'bad_arguments', 'an unknown source is refused (deletion forfeits aren''t recorded, K2-B03a)');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: an unknown source is refused (deletion forfeits aren''t recorded, K2-B03a)');
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(pg_temp.e('production', 'gold', 1))) $$,
  'MRARG', 'bad_arguments', 'an unknown resource is refused (gold has its own ledger)');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: an unknown resource is refused (gold has its own ledger)');
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(pg_temp.e('material_drop', 'essence', 1))) $$,
  'MRARG', 'bad_arguments', 'a display name is not a resource key: material is');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: a display name is not a resource key: material is');
select throws_ok($$ select public.resource_ledger_add('[{"source": "production", "resource": "ore", "amount": 1.5}]') $$,
  'MRARG', 'bad_arguments', 'a fractional amount is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: a fractional amount is refused');
select throws_ok($$ select public.resource_ledger_add('[{"source": "production", "resource": "ore", "amount": 9007199254740992}]') $$,
  'MRARG', 'bad_arguments', 'an amount past the largest safe integer is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: an amount past the largest safe integer is refused');
select throws_ok($$ select public.resource_ledger_add('[{"source": "construction", "resource": "ore", "amount": -9007199254740992}]') $$,
  'MRARG', 'bad_arguments', 'an amount below the smallest safe integer is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: an amount below the smallest safe integer is refused');
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(pg_temp.e('production', 'ore', -1))) $$,
  'MRARG', 'bad_arguments', 'negative production is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: negative production is refused');
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(pg_temp.e('material_drop', 'material', -1))) $$,
  'MRARG', 'bad_arguments', 'a negative material drop is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: a negative material drop is refused');
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(pg_temp.e('refund', 'ore', -1))) $$,
  'MRARG', 'bad_arguments', 'a negative refund is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: a negative refund is refused');
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(pg_temp.e('construction', 'ore', 1))) $$,
  'MRARG', 'bad_arguments', 'a positive construction cost is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: a positive construction cost is refused');
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(pg_temp.e('forfeit_release', 'ore', 1))) $$,
  'MRARG', 'bad_arguments', 'a positive release forfeit is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: a positive release forfeit is refused');
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(pg_temp.e('production', 'ore', 1), pg_temp.e('production', 'ore', 2))) $$,
  'MRARG', 'bad_arguments', 'two entries for the same source and resource are refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: two entries for the same source and resource are refused');
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(pg_temp.e('production', 'ore', 1), pg_temp.e('production', 'ore', 0))) $$,
  'MRARG', 'bad_arguments', 'a duplicate is refused even when one of them is zero');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and the ledger is unchanged: a duplicate is refused even when one of them is zero');

-- All or nothing: valid entries before and after a bad one are not recorded either.
select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(
    pg_temp.e('production', 'ore', 100), pg_temp.e('refund', 'ore', -1), pg_temp.e('production', 'food', 100))) $$,
  'MRARG', 'bad_arguments', 'a request with one bad entry among good ones is refused');
select is(pg_temp.ledger_digest(), (select d from before_refusals), 'and none of its entries is recorded');

-- ------------------------------------------------------------ failing as it runs: all or nothing
-- A valid request can still fail while it is being recorded, when a day's total would pass bigint's
-- range or a count int's. The rows are written in the order (source, resource), so the row before the
-- failing one has already been updated in the statement: both must be left as they were.
delete from public.resource_ledger;
insert into public.resource_ledger (day, source, resource, amount, count) values
  (current_date, 'production', 'food', 10, 1),
  (current_date, 'production', 'ore', 9223372036854775807 - 5, 1),
  (current_date, 'refund', 'wood', 7, 2147483647);
create temporary table before_overflow on commit drop as select pg_temp.ledger_digest() as d;

select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(
    pg_temp.e('production', 'food', 3), pg_temp.e('production', 'ore', 9), pg_temp.e('production', 'wood', 4))) $$,
  '22003', null, 'a valid request whose ore total would pass bigint''s range fails as it is recorded');
select is(pg_temp.ledger_digest(), (select d from before_overflow), 'and no row changed');
select is(pg_temp.amount_of('production', 'food'), 10::bigint, 'the food row, updated before the ore row failed, is back to 10');
select ok(pg_temp.amount_of('production', 'wood') is null, 'and the wood row, after it, was never made');

select throws_ok($$ select public.resource_ledger_add(jsonb_build_array(
    pg_temp.e('production', 'food', 1), pg_temp.e('refund', 'wood', 1))) $$,
  '22003', null, 'a valid request whose count would pass int''s range fails as it is recorded');
select is(pg_temp.ledger_digest(), (select d from before_overflow), 'and no row changed');
select is(pg_temp.count_of('production', 'food'), 1, 'the food row, updated before the count failed, still counts 1');

-- ------------------------------------------------------------ the gold ledger's `kingdom` source
-- K-1 writes it (a claim's cost, a revoke's refund); K2-2 adds building costs and cancel refunds to it,
-- with no database change (plan 2.6).
delete from public.ledger where day = current_date and source = 'kingdom';
select is((select count(*)::int from pg_constraint where conrelid = 'public.ledger'::regclass and contype = 'c'), 0,
  'nothing constrains the gold ledger''s source');
select lives_ok($$ select public.ledger_add('kingdom', -500) $$, 'the gold ledger accepts the kingdom source, a cost');
select lives_ok($$ select public.ledger_add('kingdom', 500) $$, 'and a refund');
select ok((select count = 2 from public.ledger where day = current_date and source = 'kingdom'),
  'both are counted under kingdom');

select * from finish();
rollback;
