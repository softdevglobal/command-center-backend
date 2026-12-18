-- Tinara protected rules (Sophie Inbox > Call scripts > Rules): booking, link, handoff, recording, brief, campaign, core safety text, demo screens.
-- Safe to run more than once. Apply to staging by hand. Never run automatically. Run scripts/add-sales-call-scripts.sql first.
-- No seed rows: with no published row Tinara uses her built-in text for that rule, exactly as before.

create table if not exists public.sales_call_rules (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(id) on delete restrict,
  product text not null default 'trade',
  rule_key text not null,
  version int not null,
  state text not null,
  text text null,                 -- null means "use the built-in text"
  data jsonb null,                -- demo_routes only: [{ "id": "missed_calls", "enabled": true, "label": "..." }]
  change_reason text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_by text not null,
  updated_at timestamptz not null default now(),
  unique (tenant_id, product, rule_key, version)
);

alter table public.sales_call_rules drop constraint if exists sales_call_rules_state_check;
alter table public.sales_call_rules add constraint sales_call_rules_state_check check (state in ('draft', 'published', 'archived'));
alter table public.sales_call_rules drop constraint if exists sales_call_rules_key_check;
alter table public.sales_call_rules add constraint sales_call_rules_key_check check (rule_key in (
  'brief', 'campaign', 'handoff', 'handoff_none', 'stop_recording', 'stop_recording_none', 'booking', 'booking_none', 'booking_call_none',
  'link', 'link_none', 'safety_start', 'safety_end', 'demo_routes'));
alter table public.sales_call_rules drop constraint if exists sales_call_rules_limits_check;
alter table public.sales_call_rules add constraint sales_call_rules_limits_check check (
  char_length(coalesce(text, '')) <= 2500 and char_length(change_reason) between 1 and 300 and (data is null or jsonb_typeof(data) = 'array'));

create unique index if not exists sales_call_rules_one_published on public.sales_call_rules (tenant_id, product, rule_key) where state = 'published';
create unique index if not exists sales_call_rules_one_draft on public.sales_call_rules (tenant_id, product, rule_key) where state = 'draft';

create or replace function public.save_sales_call_rule_draft(
  p_tenant text, p_product text, p_rule_key text, p_text text, p_data jsonb, p_reason text, p_actor text, p_expected timestamptz
) returns setof public.sales_call_rules language plpgsql as $$
declare
  v_draft public.sales_call_rules;
  v_next int;
begin
  perform pg_advisory_xact_lock(hashtext('rule:' || p_tenant || ':' || p_product || ':' || p_rule_key));
  select * into v_draft from public.sales_call_rules where tenant_id = p_tenant and product = p_product and rule_key = p_rule_key and state = 'draft';
  if found then
    if p_expected is null or v_draft.updated_at <> p_expected then raise exception 'SCRIPT_VERSION_CONFLICT'; end if;
    return query update public.sales_call_rules set text = p_text, data = p_data, change_reason = p_reason, updated_by = p_actor, updated_at = now()
      where id = v_draft.id returning *;
  else
    if p_expected is not null then raise exception 'SCRIPT_VERSION_CONFLICT'; end if;
    select coalesce(max(version), 0) + 1 into v_next from public.sales_call_rules where tenant_id = p_tenant and product = p_product and rule_key = p_rule_key;
    return query insert into public.sales_call_rules (tenant_id, product, rule_key, version, state, text, data, change_reason, created_by, updated_by)
      values (p_tenant, p_product, p_rule_key, v_next, 'draft', p_text, p_data, p_reason, p_actor, p_actor) returning *;
  end if;
end $$;

create or replace function public.publish_sales_call_rule(p_tenant text, p_product text, p_rule_key text, p_actor text)
returns setof public.sales_call_rules language plpgsql as $$
declare v_draft public.sales_call_rules;
begin
  perform pg_advisory_xact_lock(hashtext('rule:' || p_tenant || ':' || p_product || ':' || p_rule_key));
  select * into v_draft from public.sales_call_rules where tenant_id = p_tenant and product = p_product and rule_key = p_rule_key and state = 'draft';
  if not found then raise exception 'SCRIPT_NO_DRAFT'; end if;
  update public.sales_call_rules set state = 'archived', updated_by = p_actor, updated_at = now()
    where tenant_id = p_tenant and product = p_product and rule_key = p_rule_key and state = 'published';
  return query update public.sales_call_rules set state = 'published', updated_by = p_actor, updated_at = now() where id = v_draft.id returning *;
end $$;

create or replace function public.rollback_sales_call_rule(p_tenant text, p_product text, p_rule_key text, p_version int, p_actor text)
returns setof public.sales_call_rules language plpgsql as $$
declare v_target public.sales_call_rules;
begin
  perform pg_advisory_xact_lock(hashtext('rule:' || p_tenant || ':' || p_product || ':' || p_rule_key));
  select * into v_target from public.sales_call_rules
    where tenant_id = p_tenant and product = p_product and rule_key = p_rule_key and version = p_version and state = 'archived';
  if not found then raise exception 'SCRIPT_NOT_FOUND'; end if;
  update public.sales_call_rules set state = 'archived', updated_by = p_actor, updated_at = now()
    where tenant_id = p_tenant and product = p_product and rule_key = p_rule_key and state = 'published';
  return query update public.sales_call_rules set state = 'published', updated_by = p_actor, updated_at = now() where id = v_target.id returning *;
end $$;

-- Only the backend (service role) uses these. Same pattern as scripts/add-sales-agent.sql.
alter table public.sales_call_rules enable row level security;
revoke all on public.sales_call_rules from public, anon, authenticated;
grant all on public.sales_call_rules to service_role;
revoke all on function public.save_sales_call_rule_draft(text, text, text, text, jsonb, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.publish_sales_call_rule(text, text, text, text) from public, anon, authenticated;
revoke all on function public.rollback_sales_call_rule(text, text, text, int, text) from public, anon, authenticated;
grant execute on function public.save_sales_call_rule_draft(text, text, text, text, jsonb, text, text, timestamptz) to service_role;
grant execute on function public.publish_sales_call_rule(text, text, text, text) to service_role;
grant execute on function public.rollback_sales_call_rule(text, text, text, int, text) to service_role;
notify pgrst, 'reload schema';

-- To remove it again (every call then uses the built-in text for every rule):
--   drop function if exists public.save_sales_call_rule_draft(text, text, text, text, jsonb, text, text, timestamptz);
--   drop function if exists public.publish_sales_call_rule(text, text, text, text);
--   drop function if exists public.rollback_sales_call_rule(text, text, text, int, text);
--   drop table if exists public.sales_call_rules;
