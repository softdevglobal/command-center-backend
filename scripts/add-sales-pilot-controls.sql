-- Phase 6: stop conditions and sign-offs. Safe to run more than once. Apply to staging by hand. Never run automatically.

create table if not exists public.sales_stops (
  id text primary key,
  tenant_id text not null references public.tenants(id) on delete restrict,
  code text not null,
  detail text not null,
  raised_by text not null,
  raised_at timestamptz not null default now(),
  cleared_by text null,
  cleared_reason text null,
  cleared_at timestamptz null
);
create index if not exists sales_stops_open_idx on public.sales_stops (tenant_id, raised_at desc) where cleared_at is null;
alter table public.sales_stops drop constraint if exists sales_stops_code_check;
alter table public.sales_stops add constraint sales_stops_code_check
  check (code in ('unauthorised_dial', 'unauthorised_send', 'wrong_billing', 'tenant_leak', 'misrepresented_feature', 'unresolved_record_state'));

create table if not exists public.sales_signoffs (
  tenant_id text not null references public.tenants(id) on delete restrict,
  area text not null,
  signed_by text not null,
  evidence_ref text not null,
  signed_at timestamptz not null default now(),
  primary key (tenant_id, area)
);
alter table public.sales_signoffs drop constraint if exists sales_signoffs_area_check;
alter table public.sales_signoffs add constraint sales_signoffs_area_check check (area in ('compliance', 'engineering', 'product', 'support', 'owner'));

do $$
declare
  name text;
begin
  foreach name in array array['sales_stops', 'sales_signoffs']
  loop
    execute format('alter table public.%I enable row level security', name);
    execute format('revoke all on public.%I from public, anon, authenticated', name);
    execute format('grant all on public.%I to service_role', name);
  end loop;
end;
$$;
