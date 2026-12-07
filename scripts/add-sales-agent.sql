-- Sales Agent for BMS Pro Trade (docs/sales-agent-steps/05, 09, 10 and 11, adapted to Trade only).
-- Adds new tables only. Nothing existing is renamed, dropped or changed, so the human agents'
-- workshop call lists (sales_suburb_workshops and friends) and the sales_leads workspace keep working.
-- Safe to run twice. A person applies it, to staging first. Never run it against production from an agent session.
--
-- Ids follow the existing sales tables: text ids, text tenant ids referencing public.tenants.
-- Leads and call plans use 64-character hex ids, because Trade's Sales tab and the voice bridge expect them.

create table if not exists public.sales_pipeline_leads (
  id text primary key,
  tenant_id text not null references public.tenants(id) on delete restrict,
  product text not null,
  stage text not null default 'screen',
  version integer not null default 1,
  business_name text not null,
  contact_name text not null default '',
  email text not null default '',
  phone text not null default '',
  trade_type text not null default '',
  location text not null default '',
  timezone text not null default 'Australia/Sydney',
  source text not null default '',
  notes text not null default '',
  next_action text not null default '',
  next_action_at timestamptz,
  next_action_task_id uuid,
  qualification jsonb not null default '{}'::jsonb,
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.sales_outbound_call_plans (
  id text primary key,
  tenant_id text not null references public.tenants(id) on delete restrict,
  lead_id text not null references public.sales_pipeline_leads(id) on delete cascade,
  state text not null default 'PENDING_REVIEW',
  eligibility text not null default 'UNVERIFIED',
  due_at timestamptz not null,
  timezone text not null,
  reason text not null,
  dialled boolean not null default false,
  call_id uuid,
  approved_by text,
  approved_at timestamptz,
  approved_lead_version integer,
  attempts integer not null default 0,
  lease_until timestamptz,
  result_code text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.sales_stage_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(id) on delete restrict,
  lead_id text not null references public.sales_pipeline_leads(id) on delete cascade,
  from_stage text not null,
  to_stage text not null,
  actor_type text not null,
  actor_id text not null,
  reason text not null default '',
  dedupe_key text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.sales_call_outcomes (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(id) on delete restrict,
  lead_id text not null references public.sales_pipeline_leads(id) on delete cascade,
  call_id uuid not null unique,
  plan_id text references public.sales_outbound_call_plans(id) on delete set null,
  outcome text not null,
  summary text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.sales_contact_permissions (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(id) on delete restrict,
  lead_id text not null references public.sales_pipeline_leads(id) on delete cascade,
  channel text not null,
  status text not null default 'unknown',
  source text not null default '',
  do_not_call_checked_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (lead_id, channel)
);

-- Survives lead deletion: a number that opted out stays out, even if the lead is added again.
-- Stores a SHA-256 of the normalised number, not the number.
create table if not exists public.sales_suppressions (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(id) on delete restrict,
  product text not null,
  phone_hash text not null,
  reason text not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, product, phone_hash)
);

create table if not exists public.sales_tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(id) on delete restrict,
  lead_id text not null references public.sales_pipeline_leads(id) on delete cascade,
  type text not null,
  due_at timestamptz not null,
  status text not null default 'pending',
  attempts integer not null default 0,
  lease_until timestamptz,
  dedupe_key text not null unique,
  notes text not null default '',
  created_by_type text not null,
  created_by text not null,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sales_events_inbox (
  event_id text primary key,
  product text not null,
  type text not null,
  business_ref text not null,
  lead_ref text,
  occurred_at timestamptz not null,
  status text not null default 'pending',
  lead_id text references public.sales_pipeline_leads(id) on delete set null,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create table if not exists public.sales_audit_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(id) on delete restrict,
  lead_id text references public.sales_pipeline_leads(id) on delete set null,
  actor_type text not null,
  actor_id text not null,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.sales_agent_settings (
  product text primary key,
  paused boolean not null default false,
  updated_by text not null default 'system',
  updated_at timestamptz not null default now()
);

-- Checks, added one by one so a rerun after a partial failure completes the set.
do $$
declare
  item record;
begin
  for item in select * from (values
    ('sales_pipeline_leads', 'sales_pipeline_leads_id_check', $c$check (id ~ '^[a-f0-9]{64}$')$c$),
    ('sales_pipeline_leads', 'sales_pipeline_leads_product_check', $c$check (product in ('trade'))$c$),
    ('sales_pipeline_leads', 'sales_pipeline_leads_stage_check', $c$check (stage in ('screen', 'qualify', 'demo', 'trial', 'paid', 'active', 'lost'))$c$),
    ('sales_pipeline_leads', 'sales_pipeline_leads_version_check', $c$check (version >= 1)$c$),
    ('sales_pipeline_leads', 'sales_pipeline_leads_business_name_check', $c$check (char_length(business_name) between 1 and 160)$c$),
    ('sales_pipeline_leads', 'sales_pipeline_leads_phone_check', $c$check (phone = '' or phone ~ '^\+[1-9][0-9]{6,14}$')$c$),
    ('sales_pipeline_leads', 'sales_pipeline_leads_contact_check', $c$check (phone <> '' or email <> '')$c$),
    ('sales_pipeline_leads', 'sales_pipeline_leads_lengths_check', $c$check (char_length(contact_name) <= 120 and char_length(email) <= 254 and char_length(trade_type) <= 80 and char_length(location) <= 160 and char_length(timezone) <= 64 and char_length(source) <= 80 and char_length(notes) <= 4000 and char_length(next_action) <= 500)$c$),
    ('sales_outbound_call_plans', 'sales_outbound_call_plans_id_check', $c$check (id ~ '^[a-f0-9]{64}$')$c$),
    ('sales_outbound_call_plans', 'sales_outbound_call_plans_state_check', $c$check (state in ('PENDING_REVIEW', 'APPROVED', 'DIAL_REQUESTED', 'ANSWERED', 'NO_ANSWER', 'FAILED', 'UNKNOWN', 'CANCELLED'))$c$),
    ('sales_outbound_call_plans', 'sales_outbound_call_plans_eligibility_check', $c$check (eligibility in ('UNVERIFIED', 'TEST_APPROVED'))$c$),
    ('sales_outbound_call_plans', 'sales_outbound_call_plans_reason_check', $c$check (char_length(reason) between 1 and 500)$c$),
    ('sales_stage_events', 'sales_stage_events_stage_check', $c$check (from_stage in ('screen', 'qualify', 'demo', 'trial', 'paid', 'active', 'lost') and to_stage in ('screen', 'qualify', 'demo', 'trial', 'paid', 'active', 'lost'))$c$),
    ('sales_stage_events', 'sales_stage_events_actor_check', $c$check (actor_type in ('human', 'ai', 'product_event'))$c$),
    ('sales_call_outcomes', 'sales_call_outcomes_outcome_check', $c$check (outcome in ('interested', 'not_interested', 'call_back_later', 'wrong_person', 'no_decision', 'voicemail', 'other'))$c$),
    ('sales_call_outcomes', 'sales_call_outcomes_summary_check', $c$check (char_length(summary) <= 1000)$c$),
    ('sales_contact_permissions', 'sales_contact_permissions_channel_check', $c$check (channel in ('call', 'sms', 'email'))$c$),
    ('sales_contact_permissions', 'sales_contact_permissions_status_check', $c$check (status in ('granted', 'refused', 'unknown'))$c$),
    ('sales_suppressions', 'sales_suppressions_hash_check', $c$check (phone_hash ~ '^[a-f0-9]{64}$')$c$),
    ('sales_suppressions', 'sales_suppressions_reason_check', $c$check (reason in ('opt_out', 'wrong_number', 'staff'))$c$),
    ('sales_tasks', 'sales_tasks_type_check', $c$check (type in ('follow_up', 'demo', 'handover'))$c$),
    ('sales_tasks', 'sales_tasks_status_check', $c$check (status in ('pending', 'claimed', 'due', 'done', 'failed', 'cancelled'))$c$),
    ('sales_tasks', 'sales_tasks_creator_check', $c$check (created_by_type in ('human', 'ai', 'system'))$c$),
    ('sales_tasks', 'sales_tasks_notes_check', $c$check (char_length(notes) <= 1000)$c$),
    ('sales_events_inbox', 'sales_events_inbox_type_check', $c$check (type in ('trial.started', 'subscription.paid', 'account.active'))$c$),
    ('sales_events_inbox', 'sales_events_inbox_status_check', $c$check (status in ('pending', 'processed', 'unmatched', 'ignored'))$c$),
    ('sales_audit_events', 'sales_audit_events_actor_check', $c$check (actor_type in ('human', 'ai', 'product_event', 'system'))$c$),
    ('sales_agent_settings', 'sales_agent_settings_product_check', $c$check (product in ('trade'))$c$)
  ) as checks(table_name, constraint_name, definition)
  loop
    if not exists (select 1 from pg_constraint where conname = item.constraint_name and conrelid = format('public.%I', item.table_name)::regclass) then
      execute format('alter table public.%I add constraint %I %s', item.table_name, item.constraint_name, item.definition);
    end if;
  end loop;
end;
$$;

create index if not exists sales_pipeline_leads_list_idx
  on public.sales_pipeline_leads (tenant_id, product, created_at desc, id desc) where deleted_at is null;
create index if not exists sales_pipeline_leads_stage_idx
  on public.sales_pipeline_leads (tenant_id, product, stage) where deleted_at is null;
create index if not exists sales_pipeline_leads_phone_idx
  on public.sales_pipeline_leads (tenant_id, phone) where deleted_at is null and phone <> '';
-- One open call plan per lead.
create unique index if not exists sales_outbound_call_plans_one_open_idx
  on public.sales_outbound_call_plans (lead_id) where deleted_at is null and state in ('PENDING_REVIEW', 'APPROVED', 'DIAL_REQUESTED');
create index if not exists sales_outbound_call_plans_due_idx
  on public.sales_outbound_call_plans (state, due_at) where deleted_at is null;
create index if not exists sales_outbound_call_plans_lead_idx on public.sales_outbound_call_plans (lead_id);
create index if not exists sales_stage_events_lead_idx on public.sales_stage_events (lead_id, created_at);
create index if not exists sales_call_outcomes_lead_idx on public.sales_call_outcomes (lead_id, created_at);
create index if not exists sales_tasks_due_idx on public.sales_tasks (status, due_at);
create index if not exists sales_tasks_lead_idx on public.sales_tasks (lead_id);
create index if not exists sales_events_inbox_status_idx on public.sales_events_inbox (status, received_at);
create index if not exists sales_audit_events_lead_idx on public.sales_audit_events (lead_id, created_at);

insert into public.sales_agent_settings (product) values ('trade') on conflict (product) do nothing;

-- Worker claims (step 09). FOR UPDATE SKIP LOCKED means two workers never take the same row.
-- A task whose lease expired after 5 attempts is marked failed for a person to look at.
create or replace function public.claim_sales_tasks(p_limit integer, p_lease_seconds integer)
returns setof public.sales_tasks
language plpgsql
security invoker
set search_path = public
as $$
begin
  update public.sales_tasks
     set status = 'failed', last_error_code = 'MAX_ATTEMPTS', lease_until = null, updated_at = now()
   where status = 'claimed' and lease_until < now() and attempts >= 5;

  return query
  with due as (
    select t.id
      from public.sales_tasks t
     where (t.status = 'pending' and t.due_at <= now())
        or (t.status = 'claimed' and t.lease_until < now() and t.attempts < 5)
     order by t.due_at
     limit greatest(1, least(coalesce(p_limit, 10), 50))
     for update skip locked
  )
  update public.sales_tasks t
     set status = 'claimed',
         attempts = t.attempts + 1,
         lease_until = now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 120), 900))),
         updated_at = now()
    from due
   where t.id = due.id
  returning t.*;
end;
$$;

create or replace function public.claim_sales_call_plans(p_limit integer, p_lease_seconds integer)
returns setof public.sales_outbound_call_plans
language plpgsql
security invoker
set search_path = public
as $$
begin
  return query
  with due as (
    select p.id
      from public.sales_outbound_call_plans p
     where p.deleted_at is null
       and p.state = 'APPROVED'
       and p.eligibility = 'TEST_APPROVED'
       and p.due_at <= now()
       and (p.lease_until is null or p.lease_until < now())
     order by p.due_at
     limit greatest(1, least(coalesce(p_limit, 1), 5))
     for update skip locked
  )
  update public.sales_outbound_call_plans p
     set attempts = p.attempts + 1,
         lease_until = now() + make_interval(secs => greatest(60, least(coalesce(p_lease_seconds, 300), 900))),
         updated_at = now()
    from due
   where p.id = due.id
  returning p.*;
end;
$$;

do $$
declare
  name text;
begin
  foreach name in array array[
    'sales_pipeline_leads', 'sales_outbound_call_plans', 'sales_stage_events', 'sales_call_outcomes',
    'sales_contact_permissions', 'sales_suppressions', 'sales_tasks', 'sales_events_inbox',
    'sales_audit_events', 'sales_agent_settings'
  ]
  loop
    execute format('alter table public.%I enable row level security', name);
    execute format('revoke all on public.%I from public, anon, authenticated', name);
    execute format('grant all on public.%I to service_role', name);
  end loop;
end;
$$;

revoke all on function public.claim_sales_tasks(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_sales_tasks(integer, integer) to service_role;
revoke all on function public.claim_sales_call_plans(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_sales_call_plans(integer, integer) to service_role;
