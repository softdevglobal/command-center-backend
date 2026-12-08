import assert from "node:assert/strict";
import test from "node:test";
import { chunkText } from "../src/modules/super-rag/chunker.js";
import { indexKnowledgeEntry, type IngestDependencies } from "../src/modules/super-rag/ingest.js";
import type { ChunkInsert, KnowledgeEntry, SuperRagRepository } from "../src/modules/super-rag/repository.js";
import { superRagSettings } from "../src/modules/super-rag/settings.js";

function memoryRag(entries: KnowledgeEntry[]) {
  const chunks: ChunkInsert[] = [];
  const repository: SuperRagRepository = {
    async getEntry(id) { return entries.find(entry => entry.id === id) ?? null; },
    async listPublishedBmsProsIds() { return entries.filter(entry => entry.published && entry.scope === "bms_pros").map(entry => entry.id); },
    async upsertChunks(rows) {
      for (const row of rows) {
        const index = chunks.findIndex(chunk => chunk.knowledgeId === row.knowledgeId && chunk.sourceVersion === row.sourceVersion && chunk.ordinal === row.ordinal);
        if (index >= 0) chunks.splice(index, 1, row); else chunks.push(row);
      }
    },
    async deleteChunks(knowledgeId, keepVersion) {
      for (let i = chunks.length - 1; i >= 0; i--) {
        const chunk = chunks[i]!;
        if (chunk.knowledgeId === knowledgeId && chunk.sourceVersion !== keepVersion) chunks.splice(i, 1);
      }
    },
    async matchChunks() { return []; },
    async textSearch() { return []; },
  };
  return { repository, chunks };
}

const settings = superRagSettings({ AI_SUPER_RAG_ENABLED: "true", OPENAI_API_KEY: "test-key-not-used" });
const fakeEmbed = async (texts: string[]) => texts.map((_, index) => Array.from({ length: 1536 }, () => index / 10));
const entry = (overrides: Partial<KnowledgeEntry> = {}): KnowledgeEntry => ({
  id: "11111111-1111-4111-8111-111111111111", scope: "bms_pros", product: "trade", title: "Trade plans",
  content: "Starter plan covers one user.\n\nGrowth plan covers five users.", published: true, updatedAt: "2026-12-01T00:00:00.000Z", ...overrides,
});

test("chunker splits long entries into titled passages without breaking words", () => {
  const body = Array.from({ length: 40 }, (_, i) => `Paragraph ${i} explains one part of the Trade product in plain words for owners.`).join("\n\n");
  const chunks = chunkText("Trade guide", body);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    assert.ok(chunk.text.startsWith("Trade guide\n"));
    assert.ok(chunk.text.length <= 2400 + "Trade guide\n".length);
  }
  assert.deepEqual(chunks.map(chunk => chunk.ordinal), chunks.map((_, index) => index));
  assert.deepEqual(chunkText("Empty", "   \n\n "), []);
});

test("indexing writes the new version first, then removes older versions", async () => {
  const entries = [entry()];
  const rag = memoryRag(entries);
  const deps: IngestDependencies = { repository: rag.repository, embed: fakeEmbed, settings };
  assert.deepEqual(await indexKnowledgeEntry(entries[0]!.id, deps), { status: "indexed", chunks: 1 });
  entries[0] = entry({ content: "Starter plan now covers two users.", updatedAt: "2026-12-02T00:00:00.000Z" });
  await indexKnowledgeEntry(entries[0]!.id, deps);
  assert.equal(rag.chunks.length, 1);
  assert.equal(rag.chunks[0]!.sourceVersion, "2026-12-02T00:00:00.000Z");
  assert.match(rag.chunks[0]!.content, /two users/);
  assert.equal(rag.chunks[0]!.embeddingModel, "text-embedding-3-small");
});

test("unpublished, business-scope and missing entries end with no passages", async () => {
  const entries = [entry()];
  const rag = memoryRag(entries);
  const deps: IngestDependencies = { repository: rag.repository, embed: fakeEmbed, settings };
  await indexKnowledgeEntry(entries[0]!.id, deps);
  entries[0] = entry({ published: false });
  assert.equal((await indexKnowledgeEntry(entries[0]!.id, deps)).status, "removed");
  assert.equal(rag.chunks.length, 0);
  entries[0] = entry({ scope: "business" });
  assert.equal((await indexKnowledgeEntry(entries[0]!.id, deps)).status, "removed");
  assert.equal((await indexKnowledgeEntry("22222222-2222-4222-8222-222222222222", deps)).status, "removed");
});

test("an embedding failure keeps the previous passages and reports failed", async () => {
  const entries = [entry()];
  const rag = memoryRag(entries);
  await indexKnowledgeEntry(entries[0]!.id, { repository: rag.repository, embed: fakeEmbed, settings });
  entries[0] = entry({ content: "Changed text.", updatedAt: "2026-12-03T00:00:00.000Z" });
  const result = await indexKnowledgeEntry(entries[0]!.id, { repository: rag.repository, embed: async () => { throw new Error("provider down"); }, settings });
  assert.deepEqual(result, { status: "failed", chunks: 0, code: "EMBEDDING_FAILED" });
  assert.equal(rag.chunks[0]!.sourceVersion, "2026-12-01T00:00:00.000Z");
});

test("indexing does nothing while AI_SUPER_RAG_ENABLED is off", async () => {
  const rag = memoryRag([entry()]);
  let called = false;
  const result = await indexKnowledgeEntry(entry().id, { repository: rag.repository, embed: async texts => { called = true; return fakeEmbed(texts); }, settings: superRagSettings({}) });
  assert.equal(result.status, "disabled");
  assert.equal(called, false);
});

// ---------------------------------------------------------------------------------------------------------
// Generated questions
import { createQuestionGenerator, parseQuestions } from "../src/modules/super-rag/questions.js";

test("generated questions are cleaned: numbering removed, only real questions, at most three, no repeats", () => {
  const raw = "1. How long is the free trial?\n- how long is the free trial?\nThe trial is 14 days.\n2) Do I need a card to start?\n* Can I cancel any time?\n* What happens after the trial ends?";
  assert.deepEqual(parseQuestions(raw), ["How long is the free trial?", "Do I need a card to start?", "Can I cancel any time?"]);
  assert.deepEqual(parseQuestions(""), []);
});

test("the question writer is off unless it is switched on and has a key", () => {
  assert.equal(createQuestionGenerator(superRagSettings({ OPENAI_API_KEY: "key" })), null);
  assert.equal(createQuestionGenerator(superRagSettings({ AI_SUPER_RAG_GENERATE_QUESTIONS: "true" })), null);
  assert.ok(createQuestionGenerator(superRagSettings({ AI_SUPER_RAG_GENERATE_QUESTIONS: "true", OPENAI_API_KEY: "key" })));
});

test("the question writer sends the passage as data and survives a failure", async () => {
  const on = superRagSettings({ AI_SUPER_RAG_GENERATE_QUESTIONS: "true", OPENAI_API_KEY: "key" });
  let sent = "";
  const ok = createQuestionGenerator(on, (async (_url: unknown, init?: RequestInit) => {
    sent = String(init?.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: "How long is the free trial?\nDo I need a card?" } }] }), { status: 200 });
  }) as typeof fetch)!;
  assert.deepEqual(await ok("The trial lasts 14 days."), ["How long is the free trial?", "Do I need a card?"]);
  assert.match(sent, /Passage:/);
  const broken = createQuestionGenerator(on, (async () => { throw new Error("network"); }) as typeof fetch)!;
  assert.deepEqual(await broken("anything"), []);
  const refused = createQuestionGenerator(on, (async () => new Response("no", { status: 429 })) as typeof fetch)!;
  assert.deepEqual(await refused("anything"), []);
});

test("indexing embeds each passage together with its questions, and stores the questions", async () => {
  const { repository, chunks } = memoryRag([entry()]);
  const embedded: string[] = [];
  const result = await indexKnowledgeEntry(entry().id, {
    repository, settings,
    embed: async texts => { embedded.push(...texts); return fakeEmbed(texts); },
    questions: async () => ["How many users does Starter cover?"],
  });
  assert.equal(result.status, "indexed");
  assert.match(embedded[0]!, /Questions this answers:\n- How many users does Starter cover\?/);
  assert.deepEqual(chunks[0]!.questions, ["How many users does Starter cover?"]);
  assert.ok(!chunks[0]!.content.includes("Questions this answers"), "the stored passage stays as written");
});

test("when the question writer fails the passage is indexed without questions", async () => {
  const { repository, chunks } = memoryRag([entry()]);
  const result = await indexKnowledgeEntry(entry().id, { repository, settings, embed: fakeEmbed, questions: async () => { throw new Error("model down"); } });
  assert.equal(result.status, "indexed");
  assert.deepEqual(chunks[0]!.questions, []);
});
