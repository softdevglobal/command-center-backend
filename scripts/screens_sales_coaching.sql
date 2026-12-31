-- G09 Coaching: staff-authored lessons and optional consented excerpts.
-- Access is through the Trade super-admin coaching API, which uses the service role.
create table if not exists public.sales_coaching_lessons (
  id uuid primary key default gen_random_uuid(),
  lesson_id uuid not null,
  tenant_id text not null,
  version integer not null check (version > 0),
  revision integer not null default 1 check (revision > 0),
  title text not null check (char_length(title) between 3 and 120),
  source_ref text not null check (char_length(source_ref) between 3 and 100),
  consent_ref text not null check (char_length(consent_ref) between 3 and 120),
  consent_confirmed boolean not null check (consent_confirmed),
  excerpt text check (excerpt is null or char_length(excerpt) between 10 and 10000),
  issue text not null check (char_length(issue) between 5 and 400),
  lesson text not null check (char_length(lesson) between 20 and 1200),
  test_case jsonb not null default '{}'::jsonb,
  test_result jsonb,
  tested_revision integer,
  state text not null default 'draft' check (state in ('draft', 'published', 'archived')),
  created_by text not null,
  updated_by text not null,
  approved_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  unique (tenant_id, lesson_id, version)
);

alter table public.sales_coaching_lessons
  drop constraint if exists sales_coaching_lessons_title_check,
  drop constraint if exists sales_coaching_lessons_source_ref_check,
  drop constraint if exists sales_coaching_lessons_consent_ref_check,
  drop constraint if exists sales_coaching_lessons_consent_confirmed_check,
  drop constraint if exists sales_coaching_lessons_excerpt_check,
  drop constraint if exists sales_coaching_lessons_issue_check,
  drop constraint if exists sales_coaching_lessons_lesson_check,
  drop constraint if exists sales_coaching_lessons_title_draft_length_check,
  drop constraint if exists sales_coaching_lessons_source_ref_draft_length_check,
  drop constraint if exists sales_coaching_lessons_consent_ref_draft_length_check,
  drop constraint if exists sales_coaching_lessons_excerpt_consent_check,
  drop constraint if exists sales_coaching_lessons_issue_draft_length_check,
  drop constraint if exists sales_coaching_lessons_lesson_draft_length_check;
alter table public.sales_coaching_lessons alter column test_case set default '{}'::jsonb;
alter table public.sales_coaching_lessons
  add constraint sales_coaching_lessons_title_draft_length_check
    check (char_length(title) between 0 and 120),
  add constraint sales_coaching_lessons_source_ref_draft_length_check
    check (char_length(source_ref) between 0 and 100),
  add constraint sales_coaching_lessons_consent_ref_draft_length_check
    check (char_length(consent_ref) between 0 and 120),
  add constraint sales_coaching_lessons_excerpt_check
    check (excerpt is null or char_length(excerpt) between 10 and 10000),
  add constraint sales_coaching_lessons_excerpt_consent_check
    check (excerpt is null or (consent_confirmed and char_length(consent_ref) between 3 and 120)),
  add constraint sales_coaching_lessons_issue_draft_length_check
    check (char_length(issue) between 0 and 400),
  add constraint sales_coaching_lessons_lesson_draft_length_check
    check (char_length(lesson) between 0 and 1200);

create index if not exists sales_coaching_lessons_tenant_updated_idx
  on public.sales_coaching_lessons (tenant_id, updated_at desc);
create index if not exists sales_coaching_lessons_tenant_state_idx
  on public.sales_coaching_lessons (tenant_id, state, updated_at desc);

alter table public.sales_coaching_lessons enable row level security;
revoke all on table public.sales_coaching_lessons from public, anon, authenticated;
grant all on table public.sales_coaching_lessons to service_role;
