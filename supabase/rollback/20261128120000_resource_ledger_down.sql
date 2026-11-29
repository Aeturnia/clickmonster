-- Rollback for supabase/migrations/20261128120000_resource_ledger.sql (#84, K2-1).
-- Not a migration: it lives outside supabase/migrations/ so it never runs by itself. Run it only
-- with the owner's go-ahead, in the SQL editor or with psql, if the migration must be undone.
--
-- Drop the function only while no deployed `game` or `admin` function calls it: once K2-2's
-- functions are deployed (K2-5, Gate C), redeploy their previous versions first.
--
-- Dropping the table deletes every ledger row. While the economy has never opened, nothing has
-- called the function and the table is empty: check resource_ledger_state.sql (ledger_rows 0) first.
-- Rows present mean the economy has run, and the rollback is a stop for review: the rows are the
-- statistics #86 and staff read, and they can't be recovered.
--
-- It changes no other table: heroes, Kingdoms, the gold ledger and the audit log stay as they are.
drop function if exists public.resource_ledger_add(jsonb);
drop table if exists public.resource_ledger;
