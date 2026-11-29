-- Before applying supabase/migrations/20261128120000_resource_ledger.sql to production (#84, K2-1;
-- docs/kingdoms-k2-plan.md, 2.6; docs/kingdoms-k2-report.md, section 1). READ-ONLY: it changes nothing.
--   - Rows 2 and 3 must be "none": anything else means a table or function of those names already
--     exists, and the migration must not be applied until that is understood.
--   - Row 4 must be "true": the gold ledger, public.ledger, where K-1 already writes the `kingdom`
--     source (a claim's cost, a revoke's refund) and K2-2 adds building costs and cancel refunds.
--   - Row 5 must be "none": those need no database change only while nothing constrains
--     public.ledger.source.
--   - Rows 6 and 7 show the migration history, which decides how the migration is applied
--     (docs/landing-l3-report.md, section 4).
select n, item, value from (values
  (1, 'Postgres version', current_setting('server_version')),
  (2, 'table resource_ledger (expected: none)', coalesce(to_regclass('public.resource_ledger')::text, 'none')),
  (3, 'functions named resource_ledger_* (expected: none)', coalesce((
     select string_agg(p.oid::regprocedure::text, ', ' order by p.proname)
     from pg_proc p join pg_namespace s on s.oid = p.pronamespace
     where s.nspname = 'public' and p.proname like 'resource\_ledger\_%'), 'none')),
  (4, 'the gold ledger, public.ledger, exists (expected: true)', (to_regclass('public.ledger') is not null)::text),
  (5, 'CHECK constraints on public.ledger (expected: none)', coalesce((
     select string_agg(conname || ': ' || pg_get_constraintdef(oid), '; ' order by conname)
     from pg_constraint where conrelid = to_regclass('public.ledger') and contype = 'c'), 'none')),
  (6, 'migration history table exists', (to_regclass('supabase_migrations.schema_migrations') is not null)::text),
  (7, 'recorded migration versions', case
     when to_regclass('supabase_migrations.schema_migrations') is null then 'no history table'
     else coalesce((xpath('/row/v/text()', query_to_xml(
       'select string_agg(version, '', '' order by version) as v from supabase_migrations.schema_migrations', false, true, '')))[1]::text, 'none')
     end)
) as t(n, item, value)
order by n;
