-- After applying supabase/migrations/20261128120000_resource_ledger.sql (#84, K2-1;
-- docs/kingdoms-k2-plan.md, 2.6; docs/kingdoms-k2-report.md, section 1). READ-ONLY: it changes nothing.
-- Every row's "ok" must be true. Record the result. The last row (the migration's history entry) is
-- true only once it is recorded: by the CLI after `db push`, or by `supabase migration repair` after
-- a manual apply.
--
-- has_column_privilege() is true when a role holds the privilege on the column OR on the whole table,
-- so the column rows below cover both levels. DELETE, TRUNCATE and TRIGGER exist only at table level.
-- PUBLIC is checked separately, from the table's and the columns' ACLs.
with
cols(col) as (values ('day'), ('source'), ('resource'), ('amount'), ('count')),
tbl as (select to_regclass('public.resource_ledger') as oid),
fn as (select to_regprocedure('public.resource_ledger_add(jsonb)') as oid),
types as (
  select string_agg(a.attname || ':' || format_type(a.atttypid, a.atttypmod), ', ' order by a.attname) as v
  from pg_attribute a where a.attrelid = (select oid from tbl) and a.attnum > 0 and not a.attisdropped
),
checks(n, item, expected, actual) as (values
  (1, 'table resource_ledger exists', 'true', ((select oid from tbl) is not null)::text),
  (2, 'its RLS is on', 'true', coalesce((select relrowsecurity::text from pg_class where oid = (select oid from tbl)), 'no table')),
  (3, 'it has no policy: no role reads or writes through RLS', 'none',
     coalesce((select string_agg(polname, ', ' order by polname) from pg_policy where polrelid = (select oid from tbl)), 'none')),
  (4, 'its constraints', 'resource_ledger_count, resource_ledger_pkey, resource_ledger_resource, resource_ledger_sign, resource_ledger_source',
     coalesce((select string_agg(conname, ', ' order by conname) from pg_constraint
               where conrelid = (select oid from tbl) and contype in ('p', 'u', 'c', 'f')), 'none')),
  (5, 'its columns', 'amount:bigint, count:integer, day:date, resource:text, source:text', coalesce((select v from types), 'no table')),
  (6, 'service_role can read it, and write nothing: no insert, update or references on any column, no delete, truncate or trigger', 'true',
     coalesce((select (bool_and(has_column_privilege('service_role', (select oid from tbl), c.col, 'select'))
                       and not bool_or(has_column_privilege('service_role', (select oid from tbl), c.col, 'insert, update, references'))
                       and not has_table_privilege('service_role', (select oid from tbl), 'delete, truncate, trigger'))::text
               from cols c where (select oid from tbl) is not null), 'no table')),
  (7, 'authenticated has nothing: no column or table privilege of any kind', 'false',
     coalesce((select (bool_or(has_column_privilege('authenticated', (select oid from tbl), c.col, 'select, insert, update, references'))
                       or has_table_privilege('authenticated', (select oid from tbl), 'delete, truncate, trigger'))::text
               from cols c where (select oid from tbl) is not null), 'no table')),
  (8, 'anon has nothing: no column or table privilege of any kind', 'false',
     coalesce((select (bool_or(has_column_privilege('anon', (select oid from tbl), c.col, 'select, insert, update, references'))
                       or has_table_privilege('anon', (select oid from tbl), 'delete, truncate, trigger'))::text
               from cols c where (select oid from tbl) is not null), 'no table')),
  (9, 'PUBLIC has nothing, on the table or any column', 'false',
     coalesce((select (exists (select 1 from pg_class t, aclexplode(t.relacl) a where t.oid = (select oid from tbl) and a.grantee = 0)
                       or exists (select 1 from pg_attribute at, aclexplode(at.attacl) a
                                  where at.attrelid = (select oid from tbl) and at.attnum > 0 and a.grantee = 0))::text
               where (select oid from tbl) is not null), 'no table')),
  (10, 'the function exists with the reviewed signature, resource_ledger_add(jsonb)', 'true', ((select oid from fn) is not null)::text),
  (11, 'only one function of that name', '1', (select count(*)::text from pg_proc p join pg_namespace s on s.oid = p.pronamespace
     where s.nspname = 'public' and p.proname = 'resource_ledger_add')),
  (12, 'it returns integer', 'integer', coalesce((select format_type(prorettype, null) from pg_proc where oid = (select oid from fn)), 'no function')),
  (13, 'it is security definer', 'true', coalesce((select prosecdef::text from pg_proc where oid = (select oid from fn)), 'no function')),
  (14, 'its search_path is public', 'true', coalesce((select ('search_path=public' = any (proconfig))::text from pg_proc where oid = (select oid from fn)), 'no function')),
  (15, 'PUBLIC has no execute', 'false', coalesce((select exists (select 1 from pg_proc p, aclexplode(p.proacl) a
     where p.oid = (select oid from fn) and a.grantee = 0 and a.privilege_type = 'EXECUTE')::text where (select oid from fn) is not null), 'no function')),
  (16, 'anon has no execute', 'false', coalesce((select has_function_privilege('anon', (select oid from fn), 'execute')::text where (select oid from fn) is not null), 'no function')),
  (17, 'authenticated has no execute', 'false', coalesce((select has_function_privilege('authenticated', (select oid from fn), 'execute')::text where (select oid from fn) is not null), 'no function')),
  (18, 'service_role has execute', 'true', coalesce((select has_function_privilege('service_role', (select oid from fn), 'execute')::text where (select oid from fn) is not null), 'no function')),
  (19, 'the migration history records 20261128120000', 'true', case
     when to_regclass('supabase_migrations.schema_migrations') is null then 'no history table'
     else coalesce((xpath('/row/v/text()', query_to_xml(
       'select (count(*) > 0)::text as v from supabase_migrations.schema_migrations where version = ''20261128120000''', false, true, '')))[1]::text, 'false')
     end)
)
select n, item, expected, actual, actual = expected as ok from checks order by n;
