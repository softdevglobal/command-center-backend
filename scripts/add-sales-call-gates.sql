-- Tinara call gates (R02 pack, Phase 2): Do Not Call Register evidence and action receipts.
-- Run on STAGING first, after scripts/add-sales-agent.sql. Safe to run twice. An agent never applies this; a person does.

-- A person's Do Not Call Register check on one number. Keyed by a hash of the number, so it survives lead deletion
-- and never stores the number. "reference" says where the check came from (a wash reference or the exemption reason).
create table if not exists public.sales_dncr_checks (
  id text primary key,
  tenant_id text not null references public.tenants(id) on delete restrict,
  phone_hash text not null,
  result text not null,
  reference text not null,
  checked_at timestamptz not null,
  recorded_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists sales_dncr_checks_lookup_idx on public.sales_dncr_checks (tenant_id, phone_hash, checked_at desc);

-- One row per outside effect (dial, handover, stop recording), keyed by an action id that is the same on every retry.
-- Holds ids, a state and a code only: no phone numbers, names or speech.
create table if not exists public.sales_actions (
  action_id text primary key,
  tenant_id text not null references public.tenants(id) on delete restrict,
  lead_id text not null,
  type text not null,
  state text not null,
  correlation_id text not null,
  code text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists sales_actions_lead_idx on public.sales_actions (tenant_id, lead_id, created_at desc);

do $$
declare
  item record;
begin
  for item in select * from (values
    ('sales_dncr_checks', 'sales_dncr_checks_hash_check', $c$check (phone_hash ~ '^[a-f0-9]{64}$')$c$),
    ('sales_dncr_checks', 'sales_dncr_checks_result_check', $c$check (result in ('not_registered', 'registered', 'exempt'))$c$),
    ('sales_dncr_checks', 'sales_dncr_checks_reference_check', $c$check (char_length(reference) between 3 and 120)$c$),
    ('sales_actions', 'sales_actions_type_check', $c$check (type in ('dial', 'handover', 'stop_recording'))$c$),
    ('sales_actions', 'sales_actions_state_check', $c$check (state in ('requested', 'confirmed', 'answered', 'no_answer', 'failed', 'unknown', 'cancelled'))$c$),
    ('sales_actions', 'sales_actions_code_check', $c$check (code is null or char_length(code) <= 80)$c$)
  ) as v(tbl, cname, ddl)
  loop
    if not exists (select 1 from pg_constraint where conname = item.cname and conrelid = ('public.' || item.tbl)::regclass) then
      execute format('alter table public.%I add constraint %I %s', item.tbl, item.cname, item.ddl);
    end if;
  end loop;
end;
$$;

do $$
declare
  name text;
begin
  foreach name in array array['sales_dncr_checks', 'sales_actions']
  loop
    execute format('alter table public.%I enable row level security', name);
    execute format('revoke all on public.%I from public, anon, authenticated', name);
    execute format('grant all on public.%I to service_role', name);
  end loop;
end;
$$;
