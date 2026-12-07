# 02. Super RAG tables

**Goal:** let Command Center's knowledge table be searched by meaning.

**Repo:** command-center-backend

## Read first
- `scripts/add-sophie-business-knowledge.sql`
- `src/services/ai/sophie-business-knowledge.service.ts`
- `schema-snapshot.md` from step 01

## Do
1. Create `scripts/add-super-rag.sql`.
2. Enable pgvector: `create extension if not exists vector;`
3. Replace the `sophie_business_knowledge_product_check` constraint to allow `all`, `black`, `trade`, `pink`.
4. Add `pink` to both zod enums in `sophie-business-knowledge.service.ts`. Search the repo for other copies of the list.
5. Create `super_knowledge_chunks`. Entries can be 12,000 characters, so they are split into passages:

```sql
create table if not exists public.super_knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  knowledge_id uuid not null references public.sophie_business_knowledge(id) on delete cascade,
  source_version timestamptz not null,
  ordinal integer not null,
  content text not null,
  embedding vector(1536) not null,
  embedding_model text not null,
  created_at timestamptz not null default now(),
  unique (knowledge_id, source_version, ordinal)
);
create index if not exists super_knowledge_chunks_embedding_idx
  on public.super_knowledge_chunks using hnsw (embedding vector_cosine_ops);
```

6. Create a function `match_super_knowledge(query_embedding vector(1536), match_product text, match_count int, max_distance float)`. The Supabase JS client calls it with `rpc`, because it cannot use vector operators directly. It must:
   - Join to `sophie_business_knowledge`.
   - Return only `published` entries with `scope = 'bms_pros'`.
   - Match `product in ('all', match_product)`.
   - Use only chunks whose `source_version` equals the entry's `updated_at`.
   - Limit `match_count` to at most 8.
7. Revoke table access and function execute from `public`, `anon` and `authenticated`. Grant to `service_role`.

## Don't
- Include `scope = 'business'` rows. Business knowledge belongs in each product.
- Apply the SQL to production.

## Acceptance
- The script runs twice on staging without errors (a human runs it).
- `rpc('match_super_knowledge', ...)` fails with the anon key.
- `npm run build` and `npm run test:ai` pass.

## Stop and report if
- pgvector cannot be enabled, or the existing constraint names differ.
