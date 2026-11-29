-- After applying supabase/migrations/20261128120000_resource_ledger.sql (#84, K2-1;
-- docs/kingdoms-k2-plan.md, 2.6; docs/kingdoms-k2-report.md, section 1). READ-ONLY: it changes nothing.
-- Every row's "ok" must be true. Record the result. The last row (the migration's history entry) is
-- true only once it is recorded: by the CLI after `db push`, or by `supabase migration repair` after
-- a manual apply. PostgreSQL 17 or later (the MAINTAIN privilege); the precheck's row 1 records the
-- version.
--
-- The schema rows compare the reviewed definitions exactly (K2-DB01): a constraint that keeps its name
-- but not its rule, a primary key on other columns, a nullable column or a changed default is reported.
-- Row 19 compares the function's definition with the reviewed md5, measured on the LF migration.
-- Every row fails when the table or the function is missing, except the history row.
--
-- The privilege rows (K2-DB02) check two ways:
--   - what each role can do, through has_*_privilege(), which counts a role's memberships. True when
--     the role holds the privilege on the column OR on the whole table, so the column rows cover both
--     levels. DELETE, TRUNCATE, TRIGGER and MAINTAIN exist only at table level;
--   - the access lists themselves (rows 11, 12 and 24): besides the owner, exactly one entry each, and
--     no column-level entry. A grant to any role, PUBLIC included, or a grant option, changes them.
with
cols(col) as (values ('day'), ('source'), ('resource'), ('amount'), ('count')),
tbl as (select to_regclass('public.resource_ledger') as oid),
fn as (select to_regprocedure('public.resource_ledger_add(jsonb)') as oid),
coldefs as (
  select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
                    || case when a.attnotnull then ' not null' else ' null' end
                    || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''), ', ' order by a.attname) as v
  from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where a.attrelid = (select oid from tbl) and a.attnum > 0 and not a.attisdropped
),
tbl_acl as (
  select string_agg(coalesce(r.rolname, 'PUBLIC') || ' ' || x.privilege_type || case when x.is_grantable then ' with grant option' else '' end,
                    ', ' order by coalesce(r.rolname, 'PUBLIC'), x.privilege_type) as v
  from pg_class c cross join lateral aclexplode(c.relacl) x left join pg_roles r on r.oid = x.grantee
  where c.oid = (select oid from tbl) and x.grantee <> c.relowner
),
fn_acl as (
  select string_agg(coalesce(r.rolname, 'PUBLIC') || ' ' || x.privilege_type || case when x.is_grantable then ' with grant option' else '' end,
                    ', ' order by coalesce(r.rolname, 'PUBLIC'), x.privilege_type) as v
  from pg_proc p cross join lateral aclexplode(p.proacl) x left join pg_roles r on r.oid = x.grantee
  where p.oid = (select oid from fn) and x.grantee <> p.proowner
),
checks(n, item, expected, actual) as (values
  (1, 'table resource_ledger exists', 'true', ((select oid from tbl) is not null)::text),
  (2, 'its RLS is on', 'true', coalesce((select relrowsecurity::text from pg_class where oid = (select oid from tbl)), 'no table')),
  (3, 'it has no policy: no role reads or writes through RLS', 'none',
     case when (select oid from tbl) is null then 'no table'
          else coalesce((select string_agg(polname, ', ' order by polname) from pg_policy where polrelid = (select oid from tbl)), 'none') end),
  (4, 'its constraints, exactly as reviewed: the primary key''s columns and each CHECK''s rule',
     'resource_ledger_count: CHECK ((count >= 0)); '
     || 'resource_ledger_pkey: PRIMARY KEY (day, source, resource); '
     || 'resource_ledger_resource: CHECK ((resource = ANY (ARRAY[''ore''::text, ''food''::text, ''wood''::text, ''material''::text]))); '
     || 'resource_ledger_sign: CHECK ((((source <> ALL (ARRAY[''production''::text, ''material_drop''::text, ''refund''::text])) OR (amount >= 0)) AND ((source <> ALL (ARRAY[''construction''::text, ''forfeit_release''::text])) OR (amount <= 0)))); '
     || 'resource_ledger_source: CHECK ((source = ANY (ARRAY[''production''::text, ''material_drop''::text, ''construction''::text, ''refund''::text, ''admin_correction''::text, ''forfeit_release''::text])))',
     coalesce((select string_agg(conname || ': ' || pg_get_constraintdef(oid), '; ' order by conname) from pg_constraint
               where conrelid = (select oid from tbl)), 'none')),
  (5, 'its columns: types, NOT NULL and defaults',
     'amount bigint not null default 0, count integer not null default 0, day date not null, resource text not null, source text not null',
     coalesce((select v from coldefs), 'no table')),
  (6, 'it has no trigger', 'none',
     case when (select oid from tbl) is null then 'no table'
          else coalesce((select string_agg(tgname, ', ' order by tgname) from pg_trigger where tgrelid = (select oid from tbl)), 'none') end),
  (7, 'service_role can read it, and write nothing: no insert, update or references on any column, no delete, truncate, trigger or maintain', 'true',
     coalesce((select (bool_and(has_column_privilege('service_role', (select oid from tbl), c.col, 'select'))
                       and not bool_or(has_column_privilege('service_role', (select oid from tbl), c.col, 'insert, update, references'))
                       and not has_table_privilege('service_role', (select oid from tbl), 'delete, truncate, trigger, maintain'))::text
               from cols c where (select oid from tbl) is not null), 'no table')),
  (8, 'authenticated has nothing: no column or table privilege of any kind', 'false',
     coalesce((select (bool_or(has_column_privilege('authenticated', (select oid from tbl), c.col, 'select, insert, update, references'))
                       or has_table_privilege('authenticated', (select oid from tbl), 'delete, truncate, trigger, maintain'))::text
               from cols c where (select oid from tbl) is not null), 'no table')),
  (9, 'anon has nothing: no column or table privilege of any kind', 'false',
     coalesce((select (bool_or(has_column_privilege('anon', (select oid from tbl), c.col, 'select, insert, update, references'))
                       or has_table_privilege('anon', (select oid from tbl), 'delete, truncate, trigger, maintain'))::text
               from cols c where (select oid from tbl) is not null), 'no table')),
  (10, 'PUBLIC has nothing, on the table or any column', 'false',
     coalesce((select (exists (select 1 from pg_class t, aclexplode(t.relacl) a where t.oid = (select oid from tbl) and a.grantee = 0)
                       or exists (select 1 from pg_attribute at, aclexplode(at.attacl) a
                                  where at.attrelid = (select oid from tbl) and at.attnum > 0 and a.grantee = 0))::text
               where (select oid from tbl) is not null), 'no table')),
  (11, 'the table''s access list, besides its owner: exactly service_role SELECT, without grant option', 'service_role SELECT',
     case when (select oid from tbl) is null then 'no table' else coalesce((select v from tbl_acl), 'none') end),
  (12, 'no column has an access list of its own', '0',
     case when (select oid from tbl) is null then 'no table'
          else (select count(*)::text from pg_attribute where attrelid = (select oid from tbl) and attnum > 0 and attacl is not null) end),
  (13, 'service_role holds no privilege with grant option, on the table or any column', 'false',
     coalesce((select (bool_or(has_column_privilege('service_role', (select oid from tbl), c.col,
                         'select with grant option, insert with grant option, update with grant option, references with grant option'))
                       or has_table_privilege('service_role', (select oid from tbl),
                         'delete with grant option, truncate with grant option, trigger with grant option, maintain with grant option'))::text
               from cols c where (select oid from tbl) is not null), 'no table')),
  (14, 'the function exists with the reviewed signature, resource_ledger_add(jsonb)', 'true', ((select oid from fn) is not null)::text),
  (15, 'only one function of that name', '1', (select count(*)::text from pg_proc p join pg_namespace s on s.oid = p.pronamespace
     where s.nspname = 'public' and p.proname = 'resource_ledger_add')),
  (16, 'it returns integer', 'integer', coalesce((select format_type(prorettype, null) from pg_proc where oid = (select oid from fn)), 'no function')),
  (17, 'it is security definer', 'true', coalesce((select prosecdef::text from pg_proc where oid = (select oid from fn)), 'no function')),
  (18, 'its search_path is public', 'true', coalesce((select ('search_path=public' = any (proconfig))::text from pg_proc where oid = (select oid from fn)), 'no function')),
  (19, 'its definition is the reviewed one (md5 of pg_get_functiondef(), on the LF migration)', '6613f79f4c0ee9d6bc1d9fc6d39b1ce9',
     coalesce(md5(pg_get_functiondef((select oid from fn))), 'no function')),
  (20, 'PUBLIC has no execute', 'false', coalesce((select exists (select 1 from pg_proc p, aclexplode(p.proacl) a
     where p.oid = (select oid from fn) and a.grantee = 0 and a.privilege_type = 'EXECUTE')::text where (select oid from fn) is not null), 'no function')),
  (21, 'anon has no execute', 'false', coalesce((select has_function_privilege('anon', (select oid from fn), 'execute')::text where (select oid from fn) is not null), 'no function')),
  (22, 'authenticated has no execute', 'false', coalesce((select has_function_privilege('authenticated', (select oid from fn), 'execute')::text where (select oid from fn) is not null), 'no function')),
  (23, 'service_role has execute', 'true', coalesce((select has_function_privilege('service_role', (select oid from fn), 'execute')::text where (select oid from fn) is not null), 'no function')),
  (24, 'the function''s access list, besides its owner: exactly service_role EXECUTE, without grant option', 'service_role EXECUTE',
     case when (select oid from fn) is null then 'no function' else coalesce((select v from fn_acl), 'none') end),
  (25, 'service_role can''t grant execute to anyone', 'false',
     coalesce((select has_function_privilege('service_role', (select oid from fn), 'execute with grant option')::text where (select oid from fn) is not null), 'no function')),
  (26, 'the migration history records 20261128120000', 'true', case
     when to_regclass('supabase_migrations.schema_migrations') is null then 'no history table'
     else coalesce((xpath('/row/v/text()', query_to_xml(
       'select (count(*) > 0)::text as v from supabase_migrations.schema_migrations where version = ''20261128120000''', false, true, '')))[1]::text, 'false')
     end)
)
select n, item, expected, actual, actual = expected as ok from checks order by n;
