-- Phase 3: demo links, demo events and the new action types. Safe to run more than once. Apply to staging by hand; never run automatically.

-- Demo links: one per call and channel. Holds a link id and hashes only, never the token, a number or an address.
create table if not exists public.sales_demo_links (
  id text primary key,
  tenant_id text not null references public.tenants(id) on delete restrict,
  lead_id text not null,
  call_id text not null,
  channel text not null,
  recipient_hash text not null,
  state text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists sales_demo_links_call_channel_uidx on public.sales_demo_links (tenant_id, call_id, channel);
create index if not exists sales_demo_links_lead_idx on public.sales_demo_links (tenant_id, lead_id, created_at desc);

-- Signed facts from the demo environment. Kept separate from product events, with their own secret.
create table if not exists public.sales_demo_events (
  event_id text primary key,
  tenant_id text not null references public.tenants(id) on delete restrict,
  lead_id text null,
  link_id text null,
  type text not null,
  task text null,
  device text null,
  status text not null,
  code text null,
  occurred_at timestamptz not null,
  received_at timestamptz not null default now()
);
create index if not exists sales_demo_events_lead_idx on public.sales_demo_events (tenant_id, lead_id, occurred_at desc);

do $$
declare
  item record;
begin
  for item in select * from (values
    ('sales_demo_links', 'sales_demo_links_channel_check', $c$check (channel in ('sms', 'email'))$c$),
    ('sales_demo_links', 'sales_demo_links_state_check', $c$check (state in ('issued', 'sent', 'revoked', 'expired'))$c$),
    ('sales_demo_links', 'sales_demo_links_hash_check', $c$check (recipient_hash ~ '^[a-f0-9]{64}$')$c$),
    ('sales_demo_events', 'sales_demo_events_type_check', $c$check (type in ('demo.link_opened', 'demo.session_started', 'demo.task_completed', 'demo.no_show', 'demo.rescheduled'))$c$),
    ('sales_demo_events', 'sales_demo_events_status_check', $c$check (status in ('processed', 'rejected'))$c$)
  ) as v(tbl, cname, ddl)
  loop
    if not exists (select 1 from pg_constraint where conname = item.cname and conrelid = ('public.' || item.tbl)::regclass) then
      execute format('alter table public.%I add constraint %I %s', item.tbl, item.cname, item.ddl);
    end if;
  end loop;
end;
$$;

-- Widen the action types. The old constraint is replaced, which is safe to repeat.
alter table public.sales_actions drop constraint if exists sales_actions_type_check;
alter table public.sales_actions add constraint sales_actions_type_check
  check (type in ('dial', 'handover', 'stop_recording', 'demo_link', 'demo_hold', 'demo_booking'));

do $$
declare
  name text;
begin
  foreach name in array array['sales_demo_links', 'sales_demo_events']
  loop
    execute format('alter table public.%I enable row level security', name);
    execute format('revoke all on public.%I from public, anon, authenticated', name);
    execute format('grant all on public.%I to service_role', name);
  end loop;
end;
$$;
