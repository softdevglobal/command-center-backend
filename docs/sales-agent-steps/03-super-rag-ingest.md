# 03. Super RAG ingest

**Goal:** when an entry is published, split it, embed it and store the passages.

**Repo:** command-center-backend

## Read first
Trade's code is **not on `main`**. Read it at commit `ab8124c9363f1e76cb33647d9091636bc98720de` in `bmspro-trade-adminpanel`:

```bash
git show ab8124c9363f1e76cb33647d9091636bc98720de:lib/ai/rag/chunker.ts
```

- `lib/ai/rag/chunker.ts`, `embeddings.ts`, `settings.ts`, `ingest.ts`
- `lib/ai/rag/vector-store.ts` (how a new version replaces an old one)

Here:
- `src/routes/sophie-mail.routes.ts` (the knowledge create and update routes)

## Do
1. Create `src/modules/super-rag/` with `chunker.ts`, `embeddings.ts`, `settings.ts`, `ingest.ts`.
2. Adapt the Trade code:
   - Remove `import "server-only"` and the `@/` aliases. Add `.js` to imports.
   - Expect strict-mode fixes, for example array indexing in the batch loop.
   - Add a comment naming the source commit.
3. Settings: model `text-embedding-3-small`, 1536 dimensions, flag `AI_SUPER_RAG_ENABLED` (off by default), key `OPENAI_API_KEY`.
4. `indexKnowledgeEntry(id)`: write the new version's chunks first, then delete older versions. An unpublished entry ends with no chunks.
5. Call it after a save in the knowledge routes. A failed index must not lose the saved entry. Return an `indexed: false` warning.
6. Add `scripts/backfill-super-rag.ts` to index all published `bms_pros` entries. It reports counts, not content.
7. Add `tests/super-rag-ingest.test.ts` with a fake embedder: chunking, version replacement, unpublish, embedder failure.

## Don't
- Call OpenAI in tests.
- Index transcripts, emails or lead data.

## Acceptance
- New test added to `test:ai`; `npm run build` and `npm run test:ai` pass.
- On staging, publishing an entry creates chunks and unpublishing removes them.

## Stop and report if
- The Trade commit is not available locally.
