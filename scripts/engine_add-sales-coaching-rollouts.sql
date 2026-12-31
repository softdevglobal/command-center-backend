-- G11 Training Centre: which published coaching lesson versions are approved for Tinara, and the history of each decision.
-- Safe to run more than once. Apply to staging by hand. Never run automatically. Run scripts/screens_sales_coaching.sql first.
-- A lesson version with no row here is waiting to be published to Tinara.

create table if not exists public.sales_coaching_rollouts (
  tenant_id text not null,
  lesson_id uuid not null,
  version integer not null,
  status text not null check (status in ('pending', 'active', 'rejected', 'retired')),
  reviewed_by text,
  reviewed_at timestamptz,
  review_note text not null default '' check (char_length(review_note) <= 300),
  activated_at timestamptz,
  retired_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, lesson_id, version),
  foreign key (tenant_id, lesson_id, version) references public.sales_coaching_lessons (tenant_id, lesson_id, version)
);

alter table public.sales_coaching_rollouts alter column reviewed_by drop not null;
alter table public.sales_coaching_rollouts alter column reviewed_at drop not null;
alter table public.sales_coaching_rollouts alter column reviewed_at drop default;
alter table public.sales_coaching_rollouts drop constraint if exists sales_coaching_rollouts_status_check;
alter table public.sales_coaching_rollouts
  add constraint sales_coaching_rollouts_status_check check (status in ('pending', 'active', 'rejected', 'retired'));

-- Only one version of a lesson can be active.
create unique index if not exists sales_coaching_rollouts_one_active on public.sales_coaching_rollouts (tenant_id, lesson_id) where status = 'active';

create table if not exists public.sales_coaching_rollout_events (
  id bigint generated always as identity primary key,
  tenant_id text not null,
  lesson_id uuid not null,
  version integer not null,
  action text not null check (action in ('approve', 'reject', 'retire', 'replace', 'test', 'delete')),
  actor text not null,
  note text not null default '',
  created_at timestamptz not null default now()
);
alter table public.sales_coaching_rollout_events drop constraint if exists sales_coaching_rollout_events_action_check;
alter table public.sales_coaching_rollout_events
  add constraint sales_coaching_rollout_events_action_check check (action in ('approve', 'reject', 'retire', 'replace', 'test', 'delete'));
create index if not exists sales_coaching_rollout_events_recent_idx on public.sales_coaching_rollout_events (tenant_id, created_at desc);

alter table public.sales_coaching_rollouts enable row level security;
alter table public.sales_coaching_rollout_events enable row level security;
revoke all on table public.sales_coaching_rollouts, public.sales_coaching_rollout_events from public, anon, authenticated;
grant all on table public.sales_coaching_rollouts, public.sales_coaching_rollout_events to service_role;

-- Remove the earlier optional test RPC. Older test event rows and columns are left intact as history.
drop function if exists public.save_sales_coaching_rollout_test(text, uuid, int, text, jsonb, jsonb);

-- Permanently remove a Coaching lesson and its rollout row in one transaction, preserving the event history.
create or replace function public.delete_sales_coaching_lesson(
  p_tenant text, p_id uuid, p_actor text
) returns boolean language plpgsql as $$
declare
  v_lesson public.sales_coaching_lessons;
begin
  perform pg_advisory_xact_lock(hashtext('sales-coaching-rollout:' || p_tenant));
  select * into v_lesson from public.sales_coaching_lessons
    where tenant_id = p_tenant and id = p_id for update;
  if not found then raise exception 'COACHING_LESSON_NOT_FOUND'; end if;

  insert into public.sales_coaching_rollout_events (tenant_id, lesson_id, version, action, actor, note)
    values (p_tenant, v_lesson.lesson_id, v_lesson.version, 'delete', p_actor,
      'Permanently deleted Coaching lesson; previous state=' || v_lesson.state);
  delete from public.sales_coaching_rollouts
    where tenant_id = p_tenant and lesson_id = v_lesson.lesson_id and version = v_lesson.version;
  delete from public.sales_coaching_lessons where tenant_id = p_tenant and id = p_id;
  return true;
end $$;

revoke all on function public.delete_sales_coaching_lesson(text, uuid, text) from public, anon, authenticated;
grant execute on function public.delete_sales_coaching_lesson(text, uuid, text) to service_role;

-- One decision in one transaction, one at a time per tenant, so admins can not activate conflicting versions.
-- p_expected is the status the admin saw ('pending' when there is no row).
create or replace function public.decide_sales_coaching_rollout(
  p_tenant text, p_lesson uuid, p_version int, p_action text, p_actor text, p_note text, p_expected text, p_max_chars int
) returns setof public.sales_coaching_rollouts language plpgsql as $$
declare
  v_lesson public.sales_coaching_lessons;
  v_status text;
  v_active_chars int;
begin
  perform pg_advisory_xact_lock(hashtext('sales-coaching-rollout:' || p_tenant));
  select * into v_lesson from public.sales_coaching_lessons
    where tenant_id = p_tenant and lesson_id = p_lesson and version = p_version and state = 'published';
  if not found then raise exception 'TRAINING_LESSON_NOT_PUBLISHED'; end if;

  select status into v_status from public.sales_coaching_rollouts where tenant_id = p_tenant and lesson_id = p_lesson and version = p_version;
  v_status := coalesce(v_status, 'pending');
  if v_status <> p_expected then raise exception 'TRAINING_STALE'; end if;

  if p_action = 'approve' then
    if v_status not in ('pending', 'retired') then raise exception 'TRAINING_STALE'; end if;
    select coalesce(sum(char_length(l.lesson)), 0) into v_active_chars
      from public.sales_coaching_rollouts r
      join public.sales_coaching_lessons l on l.tenant_id = r.tenant_id and l.lesson_id = r.lesson_id and l.version = r.version
      where r.tenant_id = p_tenant and r.status = 'active' and r.lesson_id <> p_lesson;
    if v_active_chars + char_length(v_lesson.lesson) > p_max_chars then raise exception 'TRAINING_LIMIT'; end if;

    with replaced as (
      update public.sales_coaching_rollouts set status = 'retired', retired_at = now(), updated_at = now()
        where tenant_id = p_tenant and lesson_id = p_lesson and status = 'active' returning version
    )
    insert into public.sales_coaching_rollout_events (tenant_id, lesson_id, version, action, actor, note)
      select p_tenant, p_lesson, replaced.version, 'replace', p_actor, p_note from replaced;
    insert into public.sales_coaching_rollouts (tenant_id, lesson_id, version, status, reviewed_by, reviewed_at, review_note, activated_at)
      values (p_tenant, p_lesson, p_version, 'active', p_actor, now(), p_note, now())
      on conflict (tenant_id, lesson_id, version) do update set status = 'active', reviewed_by = excluded.reviewed_by,
        review_note = excluded.review_note, reviewed_at = now(), activated_at = now(), retired_at = null, updated_at = now();
  elsif p_action = 'reject' then
    if v_status <> 'pending' then raise exception 'TRAINING_STALE'; end if;
    insert into public.sales_coaching_rollouts (tenant_id, lesson_id, version, status, reviewed_by, reviewed_at, review_note)
      values (p_tenant, p_lesson, p_version, 'rejected', p_actor, now(), p_note)
      on conflict (tenant_id, lesson_id, version) do update set status = 'rejected', reviewed_by = excluded.reviewed_by,
        reviewed_at = now(), review_note = excluded.review_note, updated_at = now();
  elsif p_action = 'retire' then
    if v_status <> 'active' then raise exception 'TRAINING_STALE'; end if;
    update public.sales_coaching_rollouts set status = 'retired', reviewed_by = p_actor, review_note = p_note,
      reviewed_at = now(), retired_at = now(), updated_at = now()
      where tenant_id = p_tenant and lesson_id = p_lesson and version = p_version;
  else
    raise exception 'TRAINING_BAD_ACTION';
  end if;

  insert into public.sales_coaching_rollout_events (tenant_id, lesson_id, version, action, actor, note)
    values (p_tenant, p_lesson, p_version, p_action, p_actor, p_note);
  return query select * from public.sales_coaching_rollouts where tenant_id = p_tenant and lesson_id = p_lesson and version = p_version;
end $$;

revoke all on function public.decide_sales_coaching_rollout(text, uuid, int, text, text, text, text, int) from public, anon, authenticated;
grant execute on function public.decide_sales_coaching_rollout(text, uuid, int, text, text, text, text, int) to service_role;
