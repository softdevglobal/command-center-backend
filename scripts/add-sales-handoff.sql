-- Phase 5: handoff state and tenant setup requests. Safe to run more than once. Apply to staging by hand, after
-- add-sales-call-gates.sql and add-sales-demo.sql. Never run automatically.

-- One row per lead: where it is on the way from a first call to a live tenant. Ids, a state and who set it only.
create table if not exists public.sales_handoffs (
  lead_id text primary key,
  tenant_id text not null references public.tenants(id) on delete restrict,
  state text not null,
  updated_by text not null,
  updated_at timestamptz not null default now()
);
create index if not exists sales_handoffs_state_idx on public.sales_handoffs (tenant_id, state);

alter table public.sales_handoffs drop constraint if exists sales_handoffs_state_check;
alter table public.sales_handoffs add constraint sales_handoffs_state_check
  check (state in ('none', 'demo_agreed', 'demo_booked', 'demo_completed', 'offer_accepted', 'billing_verified', 'provisioning', 'shadow', 'live', 'manual_review', 'closed'));

-- Widen the action types again (the full list, so the order of the scripts does not matter after this one).
alter table public.sales_actions drop constraint if exists sales_actions_type_check;
alter table public.sales_actions add constraint sales_actions_type_check
  check (type in ('dial', 'handover', 'stop_recording', 'demo_link', 'demo_hold', 'demo_booking', 'provision_request', 'provision_resolved'));

alter table public.sales_handoffs enable row level security;
revoke all on public.sales_handoffs from public, anon, authenticated;
grant all on public.sales_handoffs to service_role;
