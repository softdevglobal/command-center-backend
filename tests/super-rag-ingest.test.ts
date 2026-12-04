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
