-- G04: source, owner and optional expiry for the existing business knowledge entries used by RAG.
-- Apply to staging after add-sophie-business-knowledge.sql, add-super-rag.sql and add-super-rag-v2.sql.
-- A null fact_expires_at means the admin chose to keep the entry forever.

begin;

alter table public.sophie_business_knowledge
  add column if not exists fact_source text not null default '',
  add column if not exists fact_owner text not null default '',
  add column if not exists fact_expires_at date;

alter table public.sophie_business_knowledge_versions
  add column if not exists fact_source text not null default '',
  add column if not exists fact_owner text not null default '',
  add column if not exists fact_expires_at date;

create index if not exists sophie_business_knowledge_expiry_idx
  on public.sophie_business_knowledge (fact_expires_at)
  where fact_expires_at is not null;

create or replace function public.guard_sophie_business_knowledge_publish()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.published and new.scope = 'bms_pros' and new.product in ('all', 'trade') then
    if nullif(btrim(new.fact_source), '') is null or nullif(btrim(new.fact_owner), '') is null then
      raise exception 'Published BMS Pro Trade information requires a source and owner.' using errcode = '23514';
    end if;
  end if;
  if new.published and new.fact_expires_at is not null and new.fact_expires_at < current_date then
    raise exception 'Expired business information cannot be published.' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_sophie_business_knowledge_publish on public.sophie_business_knowledge;
create trigger guard_sophie_business_knowledge_publish
before insert or update of scope, product, fact_source, fact_owner, fact_expires_at, published
on public.sophie_business_knowledge
for each row execute function public.guard_sophie_business_knowledge_publish();
revoke all on function public.guard_sophie_business_knowledge_publish() from public, anon, authenticated;
grant execute on function public.guard_sophie_business_knowledge_publish() to service_role;

-- Both semantic and text search stop returning an entry as soon as its expiry date has passed.
-- The backend purger physically deletes expired rows (and their dependent RAG/history records) every five minutes.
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
    and (k.fact_expires_at is null or k.fact_expires_at >= current_date)
    and c.source_version = k.updated_at
    and (c.embedding <=> query_embedding) <= max_distance
  order by c.embedding <=> query_embedding
  limit least(greatest(coalesce(match_count, 4), 1), 8);
$$;

revoke all on function public.match_super_knowledge(extensions.vector, text, integer, double precision) from public, anon, authenticated;
grant execute on function public.match_super_knowledge(extensions.vector, text, integer, double precision) to service_role;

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
    and (k.fact_expires_at is null or k.fact_expires_at >= current_date)
    and c.source_version = (select max(newest.source_version) from public.super_knowledge_chunks newest where newest.knowledge_id = k.id)
    and c.search_document @@ websearch_to_tsquery('english', query_text)
  order by rank desc, c.ordinal
  limit least(greatest(coalesce(match_count, 4), 1), 8);
$$;

revoke all on function public.search_super_knowledge_text(text, text, integer) from public, anon, authenticated;
grant execute on function public.search_super_knowledge_text(text, text, integer) to service_role;

commit;
