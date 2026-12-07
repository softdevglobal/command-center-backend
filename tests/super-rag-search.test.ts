import assert from "node:assert/strict";
import test from "node:test";
import type { MatchedPassage, SuperRagRepository } from "../src/modules/super-rag/repository.js";
import { searchSuperKnowledge, SuperRagUnavailableError } from "../src/modules/super-rag/search.js";
import { superRagSettings } from "../src/modules/super-rag/settings.js";

const enabled = superRagSettings({ AI_SUPER_RAG_ENABLED: "true", OPENAI_API_KEY: "test-key-not-used" });

function repo(semantic: MatchedPassage[] | Error, text: MatchedPassage[] | Error, seen: { product?: string } = {}): SuperRagRepository {
  return {
    async getEntry() { return null; },
    async listPublishedBmsProsIds() { return []; },
    async upsertChunks() {},
    async deleteChunks() {},
    async matchChunks(input) { seen.product = input.product; if (semantic instanceof Error) throw semantic; return semantic; },
    async textSearch() { if (text instanceof Error) throw text; return text; },
  };
}
const embedQuery = async (texts: string[]) => texts.map(() => [0.1, 0.2]);

test("meaning matches come first and text matches fill gaps without repeating an entry", async () => {
  const seen: { product?: string } = {};
  const result = await searchSuperKnowledge({ product: "trade", query: "How much is the starter plan?" }, {
    repository: repo(
      [{ knowledgeId: "a", title: "Plans", content: "Starter plan details", distance: 0.2 }],
      [{ knowledgeId: "a", title: "Plans", content: "Whole plans entry" }, { knowledgeId: "b", title: "Trials", content: "Trial details" }],
      seen,
    ),
    embedQuery, settings: enabled,
  });
  assert.equal(result.status, "FOUND");
  assert.deepEqual(result.passages.map(passage => passage.title), ["Plans", "Trials"]);
  assert.equal(seen.product, "trade");
});

test("no match tells the agent not to guess", async () => {
  const result = await searchSuperKnowledge({ product: "trade", query: "Do you sell lawn mowers?" }, { repository: repo([], []), embedQuery, settings: enabled });
  assert.equal(result.status, "NO_MATCH");
  assert.match(result.message, /Do not guess/);
});

test("an embedding failure falls back to text search", async () => {
  const result = await searchSuperKnowledge({ product: "trade", query: "trial length" }, {
    repository: repo([], [{ knowledgeId: "b", title: "Trials", content: "The trial lasts 14 days." }]),
    embedQuery: async () => { throw new Error("timeout"); }, settings: enabled,
  });
  assert.equal(result.status, "FOUND");
  assert.equal(result.passages[0]!.title, "Trials");
});

test("search uses text only while meaning search is disabled", async () => {
  let embedded = false;
  const result = await searchSuperKnowledge({ product: "trade", query: "trial length" }, {
    repository: repo(new Error("should not run"), [{ knowledgeId: "b", title: "Trials", content: "Trial info" }]),
    embedQuery: async texts => { embedded = true; return embedQuery(texts); }, settings: superRagSettings({}),
  });
  assert.equal(embedded, false);
  assert.equal(result.status, "FOUND");
});

test("both searches failing raises an error that says not to invent facts", async () => {
  await assert.rejects(
    searchSuperKnowledge({ product: "trade", query: "pricing" }, { repository: repo(new Error("db"), new Error("db")), embedQuery, settings: enabled }),
    (error: unknown) => error instanceof SuperRagUnavailableError && /Do not invent/.test(error.message),
  );
});

test("passages are capped at 4 results, 1,900 characters each and 4,000 in total", async () => {
  const long = (word: string) => Array.from({ length: 600 }, () => word).join(" ");
  const semantic = ["a", "b", "c", "d", "e"].map(id => ({ knowledgeId: id, title: `Entry ${id}`, content: long(id), distance: 0.1 }));
  const result = await searchSuperKnowledge({ product: "trade", query: "everything" }, { repository: repo(semantic, []), embedQuery, settings: enabled });
  assert.ok(result.passages.length <= 4);
  assert.ok(result.passages.every(passage => passage.text.length <= 1900 + 2));
  assert.ok(result.passages.reduce((sum, passage) => sum + passage.text.length, 0) <= 4000);
});

test("only Trade is accepted as a product for now", async () => {
  await assert.rejects(searchSuperKnowledge({ product: "black", query: "pricing" }, { repository: repo([], []), embedQuery, settings: enabled }));
});
