-- Super RAG v2 (docs/SALES_AGENT_CALL_PLANS_AND_RAG_IMPROVEMENTS.md section 3):
--   1. passage-level text search and generated questions on each passage
--   2. a saved search log, for the "questions Sophie could not answer" report
--   3. structured plan facts (prices, limits, trial length) so exact numbers never depend on a meaning search
--   4. a version history of knowledge entries, for rollback
-- Safe to run twice. A person applies it, to staging first. Never run it against production from an agent session.
-- Apply after scripts/add-super-rag.sql. The code works without this script (it falls back to entry-level text search,
-- skips the log and reports that facts and history are not set up), so it can be applied before or after a deploy.

-- 1. Passages ---------------------------------------------------------------------------------------------------
alter table public.super_knowledge_chunks add column if not exists questions text[] not null default '{}';
-- The app writes content plus the generated questions here; the tsvector is built from it.
alter table public.super_knowledge_chunks add column if not exists search_text text not null default '';
alter table public.super_knowledge_chunks add column if not exists search_document tsvector
  generated always as (to_tsvector('english', search_text)) stored;
create index if not exists super_knowledge_chunks_search_idx on public.super_knowledge_chunks using gin (search_document);

-- Backfill the text for passages made before this script (their questions stay empty).
update public.super_knowledge_chunks set search_text = content where search_text = '';

-- Text search over passages, newest version of each entry only, best matches first.
-- query_text uses websearch syntax: words side by side must all match; "a or b" needs one of them.
create or replace function public.search_super_knowledge_text(
  query_text text,
  match_product text,
  match_count integer
)
returns table (knowledge_id uuid, title text, content text, rank double precision)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select c.knowledge_id, k.title, c.content, ts_rank_cd(c.search_document, websearch_to_tsquery('english', query_text))::double precision as rank
  from public.super_knowledge_chunks c
  join public.sophie_business_knowledge k on k.id = c.knowledge_id
  where k.published
    and k.scope = 'bms_pros'
    and k.product in ('all', match_product)
    and c.source_version = (select max(newest.source_version) from public.super_knowledge_chunks newest where newest.knowledge_id = k.id)
    and c.search_document @@ websearch_to_tsquery('english', query_text)
  order by rank desc, c.ordinal
  limit least(greatest(coalesce(match_count, 4), 1), 8);
$$;

revoke all on function public.search_super_knowledge_text(text, text, integer) from public, anon, authenticated;
grant execute on function public.search_super_knowledge_text(text, text, integer) to service_role;

-- 2. Search log -------------------------------------------------------------------------------------------------
-- One row per search. The question is the short search the agent wrote, with numbers and emails removed by the app.
-- It holds no passage text, no caller details and no lead details. Delete old rows with the query at the bottom.
create table if not exists public.super_rag_searches (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  product text not null default 'trade',
  question text not null,
  status text not null,
  confidence text,
  meaning text not null,
  text_mode text not null,
  retried boolean not null default false,
  passages integer not null default 0,
  closest_distance double precision,
  ms integer not null default 0
);
create index if not exists super_rag_searches_created_idx on public.super_rag_searches (created_at desc);
alter table public.super_rag_searches enable row level security;
revoke all on public.super_rag_searches from public, anon, authenticated;

-- 3. Plan facts -------------------------------------------------------------------------------------------------
-- Exact numbers Sophie may quote. Read by the get_plan_facts tool, never guessed from a passage.
create table if not exists public.super_plan_facts (
  id uuid primary key default gen_random_uuid(),
  product text not null default 'trade',
  plan_key text not null,
  name text not null,
  price_cents integer not null check (price_cents >= 0),
  currency text not null default 'AUD',
  billing_period text not null default 'month',
  trial_days integer check (trial_days is null or trial_days between 0 and 365),
  includes text not null default '',
  limits text not null default '',
  notes text not null default '',
  valid_from date,
  valid_to date,
  published boolean not null default false,
  updated_by uuid null references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (product, plan_key),
  check (char_length(name) between 1 and 80 and char_length(includes) <= 1000 and char_length(limits) <= 1000 and char_length(notes) <= 1000),
  check (billing_period in ('week', '4weeks', 'month', 'year', 'once')),
  check (valid_to is null or valid_from is null or valid_to >= valid_from)
);
alter table public.super_plan_facts enable row level security;
revoke all on public.super_plan_facts from public, anon, authenticated;

-- 4. Knowledge history ------------------------------------------------------------------------------------------
-- The app saves the previous version here before every edit, so an entry can be restored.
create table if not exists public.sophie_business_knowledge_versions (
  id uuid primary key default gen_random_uuid(),
  knowledge_id uuid not null references public.sophie_business_knowledge(id) on delete cascade,
  saved_at timestamptz not null default now(),
  version_updated_at timestamptz not null,
  title text not null,
  content text not null,
  published boolean not null,
  updated_by uuid null,
  unique (knowledge_id, version_updated_at)
);
create index if not exists sophie_business_knowledge_versions_idx on public.sophie_business_knowledge_versions (knowledge_id, version_updated_at desc);
alter table public.sophie_business_knowledge_versions enable row level security;
revoke all on public.sophie_business_knowledge_versions from public, anon, authenticated;

-- Housekeeping, run now and then:
--   delete from public.super_rag_searches where created_at < now() - interval '30 days';
--   delete from public.sophie_business_knowledge_versions where saved_at < now() - interval '365 days';
--
-- Rollback:
--   drop function if exists public.search_super_knowledge_text(text, text, integer);
--   drop table if exists public.super_rag_searches, public.super_plan_facts, public.sophie_business_knowledge_versions;
--   drop index if exists public.super_knowledge_chunks_search_idx;
--   alter table public.super_knowledge_chunks drop column if exists search_document, drop column if exists search_text, drop column if exists questions;
