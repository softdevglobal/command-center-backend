-- Super RAG: meaning search over published BMS Pros knowledge (docs/sales-agent-steps/02-super-rag-schema.md).
-- Safe to run twice. A person applies it, to staging first. Never run it against production from an agent session.
--
-- Black and Pink are out of scope for now, so the product check on sophie_business_knowledge is unchanged
-- ('all', 'black', 'trade'). Run sales-agent-steps/schema-snapshot.md query 5 first: if `vector` is already
-- installed in a schema other than `extensions`, stop and adjust the schema names below.

create extension if not exists vector with schema extensions;

create table if not exists public.super_knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  knowledge_id uuid not null references public.sophie_business_knowledge(id) on delete cascade,
  -- The entry's updated_at when these passages were made. Only passages of the current version are searched.
  source_version timestamptz not null,
  ordinal integer not null,
  content text not null,
  embedding extensions.vector(1536) not null,
  embedding_model text not null,
  created_at timestamptz not null default now(),
  unique (knowledge_id, source_version, ordinal)
);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'super_knowledge_chunks_ordinal_check' and conrelid = 'public.super_knowledge_chunks'::regclass) then
    alter table public.super_knowledge_chunks add constraint super_knowledge_chunks_ordinal_check check (ordinal between 0 and 999);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'super_knowledge_chunks_content_check' and conrelid = 'public.super_knowledge_chunks'::regclass) then
    alter table public.super_knowledge_chunks add constraint super_knowledge_chunks_content_check check (char_length(content) between 1 and 4000);
  end if;
end;
$$;

create index if not exists super_knowledge_chunks_embedding_idx
  on public.super_knowledge_chunks using hnsw (embedding extensions.vector_cosine_ops);
create index if not exists super_knowledge_chunks_knowledge_idx
  on public.super_knowledge_chunks (knowledge_id, source_version);

-- Called with supabase-js rpc(), because the client cannot use vector operators directly.
-- Returns only published BMS Pros entries for the product (or 'all'), current version only, at most 8 rows.
create or replace function public.match_super_knowledge(
  query_embedding extensions.vector(1536),
  match_product text,
  match_count integer,
  max_distance double precision
)
returns table (knowledge_id uuid, title text, content text, distance double precision)
language sql
stable
security invoker
set search_path = public, extensions
as $$
  select c.knowledge_id, k.title, c.content, (c.embedding <=> query_embedding)::double precision as distance
  from public.super_knowledge_chunks c
  join public.sophie_business_knowledge k on k.id = c.knowledge_id
  where k.published
    and k.scope = 'bms_pros'
    and k.product in ('all', match_product)
    and c.source_version = k.updated_at
    and (c.embedding <=> query_embedding) <= max_distance
  order by c.embedding <=> query_embedding
  limit least(greatest(coalesce(match_count, 4), 1), 8);
$$;

alter table public.super_knowledge_chunks enable row level security;
revoke all on public.super_knowledge_chunks from public, anon, authenticated;
grant all on public.super_knowledge_chunks to service_role;

revoke all on function public.match_super_knowledge(extensions.vector, text, integer, double precision) from public, anon, authenticated;
grant execute on function public.match_super_knowledge(extensions.vector, text, integer, double precision) to service_role;
