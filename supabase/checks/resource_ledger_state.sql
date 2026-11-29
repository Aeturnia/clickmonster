-- The state of Kingdoms K2-1's migration, in one row (#84; docs/kingdoms-k2-report.md, section 1).
-- READ-ONLY: a single SELECT; it changes nothing. Used before the migration, after it, after a failed
-- or ambiguous step, and after a rollback.
--   table_present     whether public.resource_ledger exists
--   ledger_rows       its row count (0 while the economy is closed: nothing calls the function)
--   function_present  whether resource_ledger_add(jsonb) exists
--   definition_md5    md5 of pg_get_functiondef(); the reviewed value is recorded in the K-2 report,
--                     measured on LF text
--   owner             the function's owner (it is SECURITY DEFINER, so it runs as this role)
--   history_recorded  whether the migration history records 20261128120000
--   history_versions  every version the history records
with fn as (
  select to_regprocedure('public.resource_ledger_add(jsonb)') as oid
),
hist as (
  select case when to_regclass('supabase_migrations.schema_migrations') is null then null
    else (xpath('/row/v/text()', query_to_xml(
      'select string_agg(version, '', '' order by version) as v from supabase_migrations.schema_migrations', false, true, '')))[1]::text
    end as versions
)
select
  (to_regclass('public.resource_ledger') is not null) as table_present,
  (xpath('/row/c/text()', query_to_xml(
     case when to_regclass('public.resource_ledger') is null then 'select null::int as c'
          else 'select count(*) as c from public.resource_ledger' end, false, true, '')))[1]::text as ledger_rows,
  ((select oid from fn) is not null) as function_present,
  md5(case when (select oid from fn) is null then null else pg_get_functiondef((select oid from fn)) end) as definition_md5,
  (select pg_get_userbyid(p.proowner) from pg_proc p where p.oid = (select oid from fn)) as owner,
  coalesce((select versions from hist) ~ '(^|, )20261128120000(,|$)', false) as history_recorded,
  coalesce((select versions from hist), 'no history table') as history_versions;
