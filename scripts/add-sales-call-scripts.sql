-- Tinara call scripts (Sophie Inbox > Call scripts). Safe to run more than once. Apply to staging by hand. Never run automatically.
-- No seed rows: with no published row Tinara uses her built-in wording, exactly as before.
-- Needs scripts/add-sales-agent.sql (tenants, sales_outbound_call_plans, sales_audit_events).

create table if not exists public.sales_call_scripts (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(id) on delete restrict,
  product text not null default 'trade',
  call_type text not null,
  version int not null,
  state text not null,
  use_custom boolean not null default true,
  opening text null,
  opening_returning text null,
  ask_for_contact boolean not null default true,
  offer_demo boolean null,
  behaviour_text text null,
  behaviour_notes text null,
  style_direct_text text null,
  style_consultative_text text null,
  demo_offer_text text null,
  structure_text text null,
  structure_returning_text text null,
  change_reason text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_by text not null,
  updated_at timestamptz not null default now(),
  unique (tenant_id, product, call_type, version)
);

alter table public.sales_call_scripts drop constraint if exists sales_call_scripts_state_check;
alter table public.sales_call_scripts add constraint sales_call_scripts_state_check check (state in ('draft', 'published', 'archived'));
alter table public.sales_call_scripts drop constraint if exists sales_call_scripts_type_check;
alter table public.sales_call_scripts add constraint sales_call_scripts_type_check
  check (call_type in ('_shared', 'intro', 'qualification', 'demo_booking', 'demo_followup', 'trial_checkin', 'payment_nudge', 'callback', 'winback'));
alter table public.sales_call_scripts drop constraint if exists sales_call_scripts_limits_check;
alter table public.sales_call_scripts add constraint sales_call_scripts_limits_check check (
  char_length(coalesce(opening, '')) <= 300 and char_length(coalesce(opening_returning, '')) <= 300
  and char_length(coalesce(behaviour_text, '')) <= 1500 and char_length(coalesce(behaviour_notes, '')) <= 1500
  and char_length(coalesce(style_direct_text, '')) <= 1500 and char_length(coalesce(style_consultative_text, '')) <= 1500
  and char_length(coalesce(demo_offer_text, '')) <= 1500 and char_length(coalesce(structure_text, '')) <= 1500
  and char_length(coalesce(structure_returning_text, '')) <= 1500 and char_length(change_reason) between 1 and 300
);

-- At most one published and one draft per call type.
create unique index if not exists sales_call_scripts_one_published on public.sales_call_scripts (tenant_id, product, call_type) where state = 'published';
create unique index if not exists sales_call_scripts_one_draft on public.sales_call_scripts (tenant_id, product, call_type) where state = 'draft';

-- The versions one call plan used, saved when the call is dispatched. The call's setup reads these, never "the latest",
-- so a publish between dispatch and pickup can not mix two versions, and a retried dial keeps the same ones.
create table if not exists public.sales_call_script_uses (
  plan_id text primary key references public.sales_outbound_call_plans(id) on delete cascade,
  tenant_id text not null references public.tenants(id) on delete restrict,
  versions jsonb not null,
  applied boolean null,
  created_at timestamptz not null default now()
);
create index if not exists sales_call_script_uses_recent_idx on public.sales_call_script_uses (tenant_id, created_at desc);

-- Save a draft. A conflict (someone else saved first) raises SCRIPT_VERSION_CONFLICT. One transaction, serialised per call type.
create or replace function public.save_sales_call_script_draft(
  p_tenant text, p_product text, p_call_type text, p_fields jsonb, p_reason text, p_actor text, p_expected timestamptz
) returns setof public.sales_call_scripts language plpgsql as $$
declare
  v_draft public.sales_call_scripts;
  v_next int;
begin
  perform pg_advisory_xact_lock(hashtext(p_tenant || ':' || p_product || ':' || p_call_type));
  select * into v_draft from public.sales_call_scripts where tenant_id = p_tenant and product = p_product and call_type = p_call_type and state = 'draft';
  if found then
    if p_expected is null or v_draft.updated_at <> p_expected then raise exception 'SCRIPT_VERSION_CONFLICT'; end if;
    return query update public.sales_call_scripts set
      use_custom = coalesce((p_fields->>'use_custom')::boolean, true), opening = p_fields->>'opening', opening_returning = p_fields->>'opening_returning',
      ask_for_contact = coalesce((p_fields->>'ask_for_contact')::boolean, true), offer_demo = (p_fields->>'offer_demo')::boolean,
      behaviour_text = p_fields->>'behaviour_text', behaviour_notes = p_fields->>'behaviour_notes',
      style_direct_text = p_fields->>'style_direct_text', style_consultative_text = p_fields->>'style_consultative_text',
      demo_offer_text = p_fields->>'demo_offer_text', structure_text = p_fields->>'structure_text', structure_returning_text = p_fields->>'structure_returning_text',
      change_reason = p_reason, updated_by = p_actor, updated_at = now()
      where id = v_draft.id returning *;
  else
    if p_expected is not null then raise exception 'SCRIPT_VERSION_CONFLICT'; end if;
    select coalesce(max(version), 0) + 1 into v_next from public.sales_call_scripts where tenant_id = p_tenant and product = p_product and call_type = p_call_type;
    return query insert into public.sales_call_scripts (
      tenant_id, product, call_type, version, state, use_custom, opening, opening_returning, ask_for_contact, offer_demo, behaviour_text, behaviour_notes,
      style_direct_text, style_consultative_text, demo_offer_text, structure_text, structure_returning_text, change_reason, created_by, updated_by
    ) values (
      p_tenant, p_product, p_call_type, v_next, 'draft', coalesce((p_fields->>'use_custom')::boolean, true), p_fields->>'opening', p_fields->>'opening_returning',
      coalesce((p_fields->>'ask_for_contact')::boolean, true), (p_fields->>'offer_demo')::boolean, p_fields->>'behaviour_text', p_fields->>'behaviour_notes',
      p_fields->>'style_direct_text', p_fields->>'style_consultative_text', p_fields->>'demo_offer_text', p_fields->>'structure_text', p_fields->>'structure_returning_text',
      p_reason, p_actor, p_actor
    ) returning *;
  end if;
end $$;

-- Publish the draft: the current published version is archived and the draft becomes published, in one transaction.
create or replace function public.publish_sales_call_script(p_tenant text, p_product text, p_call_type text, p_actor text)
returns setof public.sales_call_scripts language plpgsql as $$
declare v_draft public.sales_call_scripts;
begin
  perform pg_advisory_xact_lock(hashtext(p_tenant || ':' || p_product || ':' || p_call_type));
  select * into v_draft from public.sales_call_scripts where tenant_id = p_tenant and product = p_product and call_type = p_call_type and state = 'draft';
  if not found then raise exception 'SCRIPT_NO_DRAFT'; end if;
  update public.sales_call_scripts set state = 'archived', updated_by = p_actor, updated_at = now()
    where tenant_id = p_tenant and product = p_product and call_type = p_call_type and state = 'published';
  return query update public.sales_call_scripts set state = 'published', updated_by = p_actor, updated_at = now() where id = v_draft.id returning *;
end $$;

-- Roll back: an archived version becomes the published one again (the current one is archived).
create or replace function public.rollback_sales_call_script(p_tenant text, p_product text, p_call_type text, p_version int, p_actor text)
returns setof public.sales_call_scripts language plpgsql as $$
declare v_target public.sales_call_scripts;
begin
  perform pg_advisory_xact_lock(hashtext(p_tenant || ':' || p_product || ':' || p_call_type));
  select * into v_target from public.sales_call_scripts
    where tenant_id = p_tenant and product = p_product and call_type = p_call_type and version = p_version and state = 'archived';
  if not found then raise exception 'SCRIPT_NOT_FOUND'; end if;
  update public.sales_call_scripts set state = 'archived', updated_by = p_actor, updated_at = now()
    where tenant_id = p_tenant and product = p_product and call_type = p_call_type and state = 'published';
  return query update public.sales_call_scripts set state = 'published', updated_by = p_actor, updated_at = now() where id = v_target.id returning *;
end $$;

-- Only the backend (service role) uses these tables and functions. Same pattern as scripts/add-sales-agent.sql.
alter table public.sales_call_scripts enable row level security;
alter table public.sales_call_script_uses enable row level security;
revoke all on public.sales_call_scripts from public, anon, authenticated;
revoke all on public.sales_call_script_uses from public, anon, authenticated;
grant all on public.sales_call_scripts to service_role;
grant all on public.sales_call_script_uses to service_role;
revoke all on function public.save_sales_call_script_draft(text, text, text, jsonb, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.publish_sales_call_script(text, text, text, text) from public, anon, authenticated;
revoke all on function public.rollback_sales_call_script(text, text, text, int, text) from public, anon, authenticated;
grant execute on function public.save_sales_call_script_draft(text, text, text, jsonb, text, text, timestamptz) to service_role;
grant execute on function public.publish_sales_call_script(text, text, text, text) to service_role;
grant execute on function public.rollback_sales_call_script(text, text, text, int, text) to service_role;

-- Let the API see the new functions straight away.
notify pgrst, 'reload schema';

-- To remove it all again (the page then shows nothing and every call uses the built-in wording):
--   drop function if exists public.save_sales_call_script_draft(text, text, text, jsonb, text, text, timestamptz);
--   drop function if exists public.publish_sales_call_script(text, text, text, text);
--   drop function if exists public.rollback_sales_call_script(text, text, text, int, text);
--   drop table if exists public.sales_call_script_uses; drop table if exists public.sales_call_scripts;
