-- Demo times for the internal demo calendar (AI_SALES_CALENDAR_PROVIDER=internal). Safe to run more than once.
-- Apply to STAGING first, by hand. Never run automatically. It only adds one table; nothing existing changes.

create table if not exists public.sales_demo_slots (
  id text primary key,
  tenant_id text not null references public.tenants(id) on delete restrict,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  state text not null default 'open',
  hold_key text null,
  held_until timestamptz null,
  booking_ref text null,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sales_demo_slots_start_idx on public.sales_demo_slots (tenant_id, starts_at);
-- One demo at a time: two live slots cannot start at the same moment.
create unique index if not exists sales_demo_slots_live_start_uidx on public.sales_demo_slots (tenant_id, starts_at) where state <> 'cancelled';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sales_demo_slots_state_check' and conrelid = 'public.sales_demo_slots'::regclass) then
    alter table public.sales_demo_slots add constraint sales_demo_slots_state_check check (state in ('open', 'held', 'booked', 'cancelled'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'sales_demo_slots_order_check' and conrelid = 'public.sales_demo_slots'::regclass) then
    alter table public.sales_demo_slots add constraint sales_demo_slots_order_check check (ends_at > starts_at);
  end if;
end;
$$;

alter table public.sales_demo_slots enable row level security;
revoke all on public.sales_demo_slots from public, anon, authenticated;
grant all on public.sales_demo_slots to service_role;
