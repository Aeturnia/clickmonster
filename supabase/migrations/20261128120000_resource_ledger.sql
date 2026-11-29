-- Kingdoms K2-1: the resource ledger (#84; docs/kingdoms-k2-plan.md, 2.6; docs/kingdoms-k2-report.md,
-- section 1). Statistics for #86 and staff: daily totals of the Kingdom economy's resources, by source.
-- It doesn't reconcile the economy, and never claims to. Nothing calls it until K2-2.
--
-- It follows the gold ledger (20261113150000_world_hunts_ledger.sql, public.ledger and ledger_add()),
-- with these differences, each decided in K2-1 (report 1.1):
--   - entries are source-attributed AND per resource: (day, source, resource);
--   - the function takes one request's entries together, as a jsonb array, and records all of them
--     or none. A malformed request records nothing, so the ledger can undercount, never overcount;
--   - sources, resources and each source's sign are constrained, in the function and the table;
--   - nobody but the function writes: service_role may only read the table (for the admin function).
--
-- The resources are the stock keys of data.kingdom.stock (plan 2.2). "material" is the key of the
-- monster material, whatever name players see (OD-4's "Essence" is a working name). Renaming it for
-- players needs no database change.
--
-- resource_ledger_add(p_entries) takes an array of up to 24 objects, each exactly
--   { "source": text, "resource": text, "amount": a JSON number }
-- and adds each non-zero amount to today's row (current_date, the server's date, as the gold ledger),
-- raising that row's count by 1. It returns how many rows it changed. `count` is the number of
-- requests that recorded a non-zero amount for that day, source and resource.
--   - source: production, material_drop, construction, refund, admin_correction, forfeit_release;
--   - resource: ore, food, wood, material;
--   - amount: a whole number within JavaScript's safe integers, +/- 9,007,199,254,740,991. Its sign:
--       production, material_drop, refund   >= 0
--       construction, forfeit_release       <= 0
--       admin_correction                    either;
--   - a zero amount is accepted and records nothing; an empty array records nothing;
--   - two entries for the same source and resource in one call are refused (the caller totals them).
-- Anything else raises MRARG (bad_arguments), and nothing is recorded.
create table if not exists public.resource_ledger (
  day date not null,
  source text not null,
  resource text not null,
  amount bigint not null default 0,
  count int not null default 0,
  constraint resource_ledger_pkey primary key (day, source, resource),
  constraint resource_ledger_source check (source in ('production', 'material_drop', 'construction', 'refund', 'admin_correction', 'forfeit_release')),
  constraint resource_ledger_resource check (resource in ('ore', 'food', 'wood', 'material')),
  constraint resource_ledger_sign check (
    (source not in ('production', 'material_drop', 'refund') or amount >= 0)
    and (source not in ('construction', 'forfeit_release') or amount <= 0)),
  constraint resource_ledger_count check (count >= 0)
);

alter table public.resource_ledger enable row level security;
revoke all on public.resource_ledger from public, anon, authenticated, service_role;
grant select on public.resource_ledger to service_role;

create or replace function public.resource_ledger_add(p_entries jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  e jsonb;
  v numeric;
  src text;
  res text;
  srcs text[] := '{}';
  ress text[] := '{}';
  amts bigint[] := '{}';
  changed integer;
begin
  if p_entries is null or jsonb_typeof(p_entries) is distinct from 'array' or jsonb_array_length(p_entries) > 24 then
    raise exception 'bad_arguments' using errcode = 'MRARG';
  end if;
  for e in select value from jsonb_array_elements(p_entries) loop
    if jsonb_typeof(e) is distinct from 'object'
       or (select array_agg(k order by k) from jsonb_object_keys(e) as k) is distinct from array['amount', 'resource', 'source']
       or jsonb_typeof(e -> 'source') is distinct from 'string'
       or jsonb_typeof(e -> 'resource') is distinct from 'string'
       or jsonb_typeof(e -> 'amount') is distinct from 'number' then
      raise exception 'bad_arguments' using errcode = 'MRARG';
    end if;
    src := e ->> 'source';
    res := e ->> 'resource';
    v := (e ->> 'amount')::numeric;
    if src not in ('production', 'material_drop', 'construction', 'refund', 'admin_correction', 'forfeit_release')
       or res not in ('ore', 'food', 'wood', 'material')
       or v <> trunc(v) or abs(v) > 9007199254740991
       or (src in ('production', 'material_drop', 'refund') and v < 0)
       or (src in ('construction', 'forfeit_release') and v > 0)
       or exists (select 1 from unnest(srcs, ress) as t(s, r) where s = src and r = res) then
      raise exception 'bad_arguments' using errcode = 'MRARG';
    end if;
    srcs := srcs || src;
    ress := ress || res;
    amts := amts || v::bigint;
  end loop;
  -- One statement, in a fixed order, so two requests adding to the same rows lock them in the same
  -- order.
  insert into public.resource_ledger (day, source, resource, amount, count)
  select current_date, t.s, t.r, t.a, 1 from unnest(srcs, ress, amts) as t(s, r, a)
  where t.a <> 0
  order by t.s, t.r
  on conflict (day, source, resource) do update
    set amount = public.resource_ledger.amount + excluded.amount,
        count = public.resource_ledger.count + 1;
  get diagnostics changed = row_count;
  return changed;
end $$;

revoke execute on function public.resource_ledger_add(jsonb) from public, anon, authenticated;
grant execute on function public.resource_ledger_add(jsonb) to service_role;
