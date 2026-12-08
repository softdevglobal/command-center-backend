import assert from "node:assert/strict";
import test from "node:test";
import { findSimilarEntries, snapshotBeforeEdit, type KnowledgeHistoryStore, type KnowledgeVersion } from "../src/modules/super-rag/admin.js";
import type { KnowledgeEntry, SuperRagRepository } from "../src/modules/super-rag/repository.js";
import { superRagSettings } from "../src/modules/super-rag/settings.js";

const entry: KnowledgeEntry = { id: "e1", scope: "bms_pros", product: "trade", title: "Pricing", content: "Starter is $99 a month.", published: true, updatedAt: "2026-12-01T00:00:00.000Z" };

function memoryHistory(failing = false) {
  const saved: KnowledgeVersion[] = [];
  const store: KnowledgeHistoryStore = {
    async save(item) {
      if (failing) throw new Error("no table");
      if (saved.some(v => v.knowledgeId === item.id && v.versionUpdatedAt === item.updatedAt)) return;
      saved.push({ id: String(saved.length + 1), knowledgeId: item.id, savedAt: "now", versionUpdatedAt: item.updatedAt, title: item.title, content: item.content, published: item.published });
    },
    async list(id) { return saved.filter(v => v.knowledgeId === id); },
    async get(id, versionId) { return saved.find(v => v.knowledgeId === id && v.id === versionId) ?? null; },
  };
  return { saved, store };
}

const repo = (entries: KnowledgeEntry[], matches: { knowledgeId: string; title: string; content: string }[] = []) =>
  ({ async getEntry(id: string) { return entries.find(e => e.id === id) ?? null; }, async matchChunks() { return matches; } }) as unknown as SuperRagRepository;

test("the entry as it was is kept before an edit, and the same version is kept only once", async () => {
  const { saved, store } = memoryHistory();
  assert.equal(await snapshotBeforeEdit("e1", "admin", { repository: repo([entry]), history: store }), true);
  assert.equal(await snapshotBeforeEdit("e1", "admin", { repository: repo([entry]), history: store }), true);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].content, "Starter is $99 a month.");
});

test("a new entry has nothing to keep, and a failing history never blocks the edit", async () => {
  const { saved, store } = memoryHistory();
  assert.equal(await snapshotBeforeEdit("missing", null, { repository: repo([entry]), history: store }), true);
  assert.equal(saved.length, 0);
  assert.equal(await snapshotBeforeEdit("e1", null, { repository: repo([entry]), history: memoryHistory(true).store }), false);
});

test("near copies are reported once each and the entry itself is left out", async () => {
  const settings = { ...superRagSettings(), enabled: true, apiKey: "k" };
  const matches = [
    { knowledgeId: "e1", title: "Pricing", content: "" }, { knowledgeId: "e2", title: "Plans and prices", content: "" }, { knowledgeId: "e2", title: "Plans and prices", content: "" },
  ];
  const similar = await findSimilarEntries(entry, { repository: repo([], matches), embed: async () => [[0.1, 0.2]], settings });
  assert.deepEqual(similar, [{ knowledgeId: "e2", title: "Plans and prices" }]);
});

test("no duplicate check when meaning search is off or fails", async () => {
  const off = { ...superRagSettings(), enabled: false, apiKey: "" };
  assert.deepEqual(await findSimilarEntries(entry, { repository: repo([]), embed: async () => [[1]], settings: off }), []);
  const on = { ...superRagSettings(), enabled: true, apiKey: "k" };
  assert.deepEqual(await findSimilarEntries(entry, { repository: repo([]), embed: async () => { throw new Error("x"); }, settings: on }), []);
});
