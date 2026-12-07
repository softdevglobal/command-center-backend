-- Super Agent, first slice (docs/bms-agents-architecture-notes.md §5 and §6): Trade reports a mailbox that
-- needs reconnecting, Command Center opens one incident, a fixed rule proposes notifying the owner, a super
-- admin approves, a signed task goes to Trade, and Trade's reconnect report closes the incident.
-- New tables only. Safe to run twice. A person applies it, to staging first. Never run it against production
-- from an agent session.

create table if not exists public.agent_link_events (
  event_id uuid primary key,
  product text not null,
  business_id text not null,
  type text not null,
  occurred_at timestamptz not null,
  detail jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  incident_id uuid,
  attempts integer not null default 0,
  lease_until timestamptz,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create table if not exists public.super_agent_incidents (
  id uuid primary key default gen_random_uuid(),
  product text not null,
  business_id text not null,
  kind text not null,
  status text not null default 'open',
  summary text not null default '',
  opened_by_event uuid,
  opened_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table if not exists public.super_agent_actions (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.super_agent_incidents(id) on delete cascade,
  product text not null,
  business_id text not null,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  policy_result text not null,
  status text not null,
  decided_by text,
  decided_at timestamptz,
  decision_note text not null default '',
  attempts integer not null default 0,
  lease_until timestamptz,
  next_attempt_at timestamptz,
  last_error_code text,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.super_agent_audit_log (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid references public.super_agent_incidents(id) on delete set null,
  action_id uuid references public.super_agent_actions(id) on delete set null,
  actor_type text not null,
  actor_id text not null,
  event text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.super_agent_settings (
  id text primary key default 'global',
  paused boolean not null default false,
  updated_by text not null default 'system',
  updated_at timestamptz not null default now()
);

do $$
declare
  item record;
begin
  for item in select * from (values
    ('agent_link_events', 'agent_link_events_product_check', $c$check (product in ('trade'))$c$),
    ('agent_link_events', 'agent_link_events_type_check', $c$check (type in ('mailbox.disconnected', 'mailbox.reconnected', 'mailbox.removed'))$c$),
    ('agent_link_events', 'agent_link_events_status_check', $c$check (status in ('pending', 'processing', 'processed', 'ignored', 'failed'))$c$),
    ('agent_link_events', 'agent_link_events_business_check', $c$check (char_length(business_id) between 1 and 128)$c$),
    ('super_agent_incidents', 'super_agent_incidents_kind_check', $c$check (kind in ('mailbox_disconnected'))$c$),
    ('super_agent_incidents', 'super_agent_incidents_status_check', $c$check (status in ('open', 'resolved', 'closed'))$c$),
    ('super_agent_actions', 'super_agent_actions_type_check', $c$check (type in ('owner.notify_mailbox_reconnect', 'business.knowledge_search'))$c$),
    ('super_agent_actions', 'super_agent_actions_policy_check', $c$check (policy_result in ('allow', 'needs_approval', 'blocked'))$c$),
    ('super_agent_actions', 'super_agent_actions_status_check', $c$check (status in ('awaiting_approval', 'approved', 'rejected', 'blocked', 'sending', 'done', 'exception', 'cancelled'))$c$),
    ('super_agent_audit_log', 'super_agent_audit_log_actor_check', $c$check (actor_type in ('system', 'human', 'product'))$c$)
  ) as checks(table_name, constraint_name, definition)
  loop
    if not exists (select 1 from pg_constraint where conname = item.constraint_name and conrelid = format('public.%I', item.table_name)::regclass) then
      execute format('alter table public.%I add constraint %I %s', item.table_name, item.constraint_name, item.definition);
    end if;
  end loop;
end;
$$;

-- One open incident per business and kind, so repeated reports update it instead of opening more.
create unique index if not exists super_agent_incidents_one_open_idx
  on public.super_agent_incidents (product, business_id, kind) where status = 'open';
create index if not exists super_agent_incidents_status_idx on public.super_agent_incidents (status, updated_at desc);
create index if not exists super_agent_actions_status_idx on public.super_agent_actions (status, next_attempt_at);
create index if not exists super_agent_actions_incident_idx on public.super_agent_actions (incident_id);
create index if not exists agent_link_events_status_idx on public.agent_link_events (status, received_at);
create index if not exists super_agent_audit_log_incident_idx on public.super_agent_audit_log (incident_id, created_at);

insert into public.super_agent_settings (id) values ('global') on conflict (id) do nothing;

-- Worker claims. FOR UPDATE SKIP LOCKED means two workers never take the same row.
create or replace function public.claim_agent_link_events(p_limit integer, p_lease_seconds integer)
returns setof public.agent_link_events
language plpgsql
security invoker
set search_path = public
as $$
begin
  update public.agent_link_events
     set status = 'failed', lease_until = null
   where status = 'processing' and lease_until < now() and attempts >= 5;

  return query
  with due as (
    select e.event_id
      from public.agent_link_events e
     where e.status = 'pending'
        or (e.status = 'processing' and e.lease_until < now() and e.attempts < 5)
     order by e.received_at
     limit greatest(1, least(coalesce(p_limit, 10), 50))
     for update skip locked
  )
  update public.agent_link_events e
     set status = 'processing',
         attempts = e.attempts + 1,
         lease_until = now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 120), 900)))
    from due
   where e.event_id = due.event_id
  returning e.*;
end;
$$;

-- Approved actions ready to send, and sends whose lease expired (the result was never recorded).
create or replace function public.claim_super_agent_actions(p_limit integer, p_lease_seconds integer)
returns setof public.super_agent_actions
language plpgsql
security invoker
set search_path = public
as $$
begin
  update public.super_agent_actions
     set status = 'exception', last_error_code = 'MAX_ATTEMPTS', lease_until = null, updated_at = now()
   where status = 'sending' and lease_until < now() and attempts >= 5;

  return query
  with due as (
    select a.id
      from public.super_agent_actions a
     where (a.status = 'approved' and (a.next_attempt_at is null or a.next_attempt_at <= now()))
        or (a.status = 'sending' and a.lease_until < now() and a.attempts < 5)
     order by a.created_at
     limit greatest(1, least(coalesce(p_limit, 10), 50))
     for update skip locked
  )
  update public.super_agent_actions a
     set status = 'sending',
         attempts = a.attempts + 1,
         lease_until = now() + make_interval(secs => greatest(30, least(coalesce(p_lease_seconds, 120), 900))),
         updated_at = now()
    from due
   where a.id = due.id
  returning a.*;
end;
$$;

do $$
declare
  name text;
begin
  foreach name in array array['agent_link_events', 'super_agent_incidents', 'super_agent_actions', 'super_agent_audit_log', 'super_agent_settings']
  loop
    execute format('alter table public.%I enable row level security', name);
    execute format('revoke all on public.%I from public, anon, authenticated', name);
    execute format('grant all on public.%I to service_role', name);
  end loop;
end;
$$;

revoke all on function public.claim_agent_link_events(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_agent_link_events(integer, integer) to service_role;
revoke all on function public.claim_super_agent_actions(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_super_agent_actions(integer, integer) to service_role;
