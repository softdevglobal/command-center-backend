-- Super RAG: keep an entry searchable by meaning when its latest re-index failed or was skipped.
-- Before: match_super_knowledge returned only chunks with source_version = the entry's current updated_at, so an
-- entry edited while AI_SUPER_RAG_ENABLED was off (or while the embedding call failed) had NO searchable chunks
-- until it was saved again. Now it returns the newest version that exists for each entry, so the previous passages
-- keep answering until new ones are written (ingest.ts writes the new version first, then deletes older ones).
--
-- Safe to run twice. A person applies it, to staging first. Never run it against production from an agent session.
-- Same signature and grants as scripts/add-super-rag.sql, so no code change is needed to switch over.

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
    and c.source_version = (
      select max(newest.source_version) from public.super_knowledge_chunks newest where newest.knowledge_id = k.id
    )
    and (c.embedding <=> query_embedding) <= max_distance
  order by c.embedding <=> query_embedding
  limit least(greatest(coalesce(match_count, 4), 1), 8);
$$;

revoke all on function public.match_super_knowledge(extensions.vector, text, integer, double precision) from public, anon, authenticated;
grant execute on function public.match_super_knowledge(extensions.vector, text, integer, double precision) to service_role;

-- To see entries whose passages are older than the entry (need a re-save or scripts/backfill-super-rag.ts):
--   select k.id, k.title, k.updated_at, max(c.source_version) as indexed_version
--   from public.sophie_business_knowledge k
--   left join public.super_knowledge_chunks c on c.knowledge_id = k.id
--   where k.published and k.scope = 'bms_pros'
--   group by k.id having max(c.source_version) is distinct from k.updated_at;
