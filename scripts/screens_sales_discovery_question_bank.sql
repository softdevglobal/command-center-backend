-- G03-B: versioned Trade Sales discovery policy and question bank.
-- Apply to staging after scripts/add-sales-agent.sql. Applying this does not connect the config to live calls;
-- that remains part of G03-A and requires the DISCOVERY-V1 approval described in Sales-Agent-Tasks.md.

begin;

create table if not exists public.sales_discovery_configurations (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(id) on delete restrict,
  profile_id text not null check (profile_id ~ '^[A-Za-z0-9_-]{2,80}$'),
  fact_set_id text not null check (fact_set_id ~ '^[A-Za-z0-9_-]{2,80}$'),
  policy_version text not null check (policy_version ~ '^DISCOVERY-V[1-9][0-9]*$'),
  campaign text not null check (campaign ~ '^[A-Za-z0-9_-]{2,80}$'),
  version integer not null check (version > 0),
  state text not null check (state in ('draft', 'published', 'archived')),
  policy jsonb not null check (jsonb_typeof(policy) = 'object'),
  questions jsonb not null check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) between 1 and 10),
  change_reason text not null check (char_length(change_reason) between 3 and 300),
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, campaign, version)
);

create unique index if not exists sales_discovery_one_draft_idx
  on public.sales_discovery_configurations (tenant_id, campaign) where state = 'draft';
create unique index if not exists sales_discovery_one_published_idx
  on public.sales_discovery_configurations (tenant_id, campaign) where state = 'published';
create index if not exists sales_discovery_versions_idx
  on public.sales_discovery_configurations (tenant_id, campaign, version desc);

alter table public.sales_discovery_configurations enable row level security;
revoke all on public.sales_discovery_configurations from public, anon, authenticated;
grant all on public.sales_discovery_configurations to service_role;

create or replace function public.save_sales_discovery_config_draft(
  p_tenant text, p_profile_id text, p_fact_set_id text, p_policy_version text, p_campaign text,
  p_policy jsonb, p_questions jsonb, p_reason text, p_actor text, p_expected timestamptz
) returns setof public.sales_discovery_configurations
language plpgsql security invoker set search_path = public
as $$
declare v_draft public.sales_discovery_configurations; v_next integer;
begin
  perform pg_advisory_xact_lock(hashtext(p_tenant || ':discovery:' || p_campaign));
  select * into v_draft from public.sales_discovery_configurations
    where tenant_id = p_tenant and campaign = p_campaign and state = 'draft' for update;
  if found then
    if p_expected is null or v_draft.updated_at <> p_expected then raise exception 'DISCOVERY_VERSION_CONFLICT'; end if;
    return query update public.sales_discovery_configurations set
      profile_id = p_profile_id, fact_set_id = p_fact_set_id, policy_version = p_policy_version,
      policy = p_policy, questions = p_questions, change_reason = p_reason, updated_by = p_actor, updated_at = now()
      where id = v_draft.id returning *;
  else
    if p_expected is not null then raise exception 'DISCOVERY_VERSION_CONFLICT'; end if;
    select coalesce(max(version), 0) + 1 into v_next from public.sales_discovery_configurations
      where tenant_id = p_tenant and campaign = p_campaign;
    return query insert into public.sales_discovery_configurations (
      tenant_id, profile_id, fact_set_id, policy_version, campaign, version, state, policy, questions,
      change_reason, created_by, updated_by
    ) values (
      p_tenant, p_profile_id, p_fact_set_id, p_policy_version, p_campaign, v_next, 'draft', p_policy, p_questions,
      p_reason, p_actor, p_actor
    ) returning *;
  end if;
end;
$$;

create or replace function public.publish_sales_discovery_config(p_tenant text, p_campaign text, p_actor text)
returns setof public.sales_discovery_configurations
language plpgsql security invoker set search_path = public
as $$
declare v_draft public.sales_discovery_configurations;
begin
  perform pg_advisory_xact_lock(hashtext(p_tenant || ':discovery:' || p_campaign));
  select * into v_draft from public.sales_discovery_configurations
    where tenant_id = p_tenant and campaign = p_campaign and state = 'draft' for update;
  if not found then raise exception 'DISCOVERY_NO_DRAFT'; end if;
  update public.sales_discovery_configurations set state = 'archived', updated_by = p_actor, updated_at = now()
    where tenant_id = p_tenant and campaign = v_draft.campaign and state = 'published';
  return query update public.sales_discovery_configurations set state = 'published', updated_by = p_actor, updated_at = now()
    where id = v_draft.id returning *;
end;
$$;

create or replace function public.rollback_sales_discovery_config(p_tenant text, p_campaign text, p_version integer, p_actor text)
returns setof public.sales_discovery_configurations
language plpgsql security invoker set search_path = public
as $$
declare v_target public.sales_discovery_configurations;
begin
  perform pg_advisory_xact_lock(hashtext(p_tenant || ':discovery:' || p_campaign));
  select * into v_target from public.sales_discovery_configurations
    where tenant_id = p_tenant and campaign = p_campaign and version = p_version and state = 'archived' for update;
  if not found then raise exception 'DISCOVERY_NOT_FOUND'; end if;
  update public.sales_discovery_configurations set state = 'archived', updated_by = p_actor, updated_at = now()
    where tenant_id = p_tenant and campaign = v_target.campaign and state = 'published';
  return query update public.sales_discovery_configurations set state = 'published', updated_by = p_actor, updated_at = now()
    where id = v_target.id returning *;
end;
$$;

revoke all on function public.save_sales_discovery_config_draft(text, text, text, text, text, jsonb, jsonb, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.publish_sales_discovery_config(text, text, text) from public, anon, authenticated;
revoke all on function public.rollback_sales_discovery_config(text, text, integer, text) from public, anon, authenticated;
grant execute on function public.save_sales_discovery_config_draft(text, text, text, text, text, jsonb, jsonb, text, text, timestamptz) to service_role;
grant execute on function public.publish_sales_discovery_config(text, text, text) to service_role;
grant execute on function public.rollback_sales_discovery_config(text, text, integer, text) to service_role;

notify pgrst, 'reload schema';
commit;
