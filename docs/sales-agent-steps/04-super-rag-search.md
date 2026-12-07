# 04. Super RAG search

**Goal:** one function that returns a few approved passages for a question.

**Repo:** command-center-backend

## Read first
- Trade `lib/ai/rag/retriever.ts` at commit `ab8124c9363f1e76cb33647d9091636bc98720de`
- `src/services/ai/sophie-business-knowledge.service.ts` (`searchBusinessKnowledge`)
- `src/services/ai/sophie-business-information.service.ts`
- `tests/sophie-business-information.test.ts`

## Do
1. Create `src/modules/super-rag/search.ts` with `searchSuperKnowledge({ product, query })`.
2. Combine meaning search (`match_super_knowledge`) with the existing text search on `search_document`, filtered to published `bms_pros` entries. Remove duplicates.
3. Return `{ status: "FOUND" | "NO_MATCH", passages: [{ title, text }], message }`.
4. Start with Trade's limits: 4 results, maximum distance 0.6, 1,900 characters per passage, 4,000 in total.
5. If embedding fails, fall back to text search. If both fail, return an error that tells the agent not to invent facts.
6. Add `scripts/eval-super-rag.ts` with at least 20 real questions that a person approves, including questions with no answer. Tune the distance from the results.
7. Add `tests/super-rag-search.test.ts`: filtering, no match, fallback, size limits.

## Don't
- Change how `search_business_information` behaves for `scope = 'business'`.
- Switch Sophie mail to the new search in this step.

## Acceptance
- New test added to `test:ai`; the whole suite passes, including `tests/sophie-business-information.test.ts` run directly:

```bash
node --import tsx --test tests/sophie-business-information.test.ts
```

- The eval report shows hit rate and false matches.

## Stop and report if
- No published `bms_pros` content exists. A person must write plans, prices and FAQs. Do not make them up.
