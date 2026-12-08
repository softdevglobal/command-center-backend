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

// ---------------------------------------------------------------------------------------------------------
// Natural spoken questions (docs/SALES_AGENT_CALL_PLANS_AND_RAG_IMPROVEMENTS.md section 3.0).
import { bestPassage, searchTerms } from "../src/modules/super-rag/keywords.js";
import type { SearchStats } from "../src/modules/super-rag/search.js";

test("search terms drop filler words so a natural question can match", () => {
  assert.deepEqual(searchTerms("How much does the plan cost per month?"), ["plan"]);
  assert.deepEqual(searchTerms("Do you sell lawn mowers?"), ["lawn", "mowers"]);
  assert.deepEqual(searchTerms("how much does it cost"), ["cost"]);
  assert.deepEqual(searchTerms("Is the 2.5mm cable included?"), ["2.5mm", "cable", "included"]);
});

test("text search tries every word first, then any word", async () => {
  const calls: string[] = [];
  const repository: SuperRagRepository = {
    ...repo([], []),
    async textSearch(input) {
      calls.push(`${input.mode}:${input.terms?.join(",")}`);
      return input.mode === "any" ? [{ knowledgeId: "t", title: "Trial", content: "The trial lasts 14 days." }] : [];
    },
  };
  const result = await searchSuperKnowledge({ product: "trade", query: "how long is the free trial period" }, { repository, embedQuery, settings: superRagSettings({}) });
  assert.deepEqual(calls, ["all:long,free,trial,period", "any:long,free,trial,period"]);
  assert.equal(result.status, "FOUND");
  assert.equal(result.confidence, "low");
});

test("an entry found by both searches goes first", async () => {
  const result = await searchSuperKnowledge({ product: "trade", query: "starter plan price" }, {
    repository: repo(
      [{ knowledgeId: "x", title: "Other", content: "Other text", distance: 0.1 }, { knowledgeId: "p", title: "Plans", content: "Starter plan", distance: 0.3 }],
      [{ knowledgeId: "p", title: "Plans", content: "Starter plan" }],
    ),
    embedQuery, settings: enabled,
  });
  assert.deepEqual(result.passages.map(passage => passage.title), ["Plans", "Other"]);
  assert.equal(result.confidence, "high");
});

test("nothing matched: one looser meaning search runs and the result is marked low confidence", async () => {
  const distances: number[] = [];
  const repository: SuperRagRepository = {
    ...repo([], []),
    async matchChunks(input) {
      distances.push(input.maxDistance);
      return input.maxDistance > 0.6 ? [{ knowledgeId: "t", title: "Trial", content: "The trial lasts 14 days.", distance: 0.7 }] : [];
    },
  };
  const seen: SearchStats[] = [];
  const result = await searchSuperKnowledge({ product: "trade", query: "can I try it first" }, { repository, embedQuery, settings: enabled, onSearch: stats => { seen.push(stats); } });
  assert.deepEqual(distances, [0.6, 0.75]);
  assert.equal(result.status, "FOUND");
  assert.equal(result.confidence, "low");
  assert.match(result.message, /loose match/);
  assert.equal(seen[0]!.retried, true);
});

test("a slow embedding call does not hold up the answer: text search answers and the stats say timeout", async () => {
  const seen: SearchStats[] = [];
  const settings = superRagSettings({ AI_SUPER_RAG_ENABLED: "true", OPENAI_API_KEY: "test-key-not-used", AI_SUPER_RAG_SEMANTIC_DEADLINE_MS: "500" });
  const started = Date.now();
  const result = await searchSuperKnowledge({ product: "trade", query: "trial length" }, {
    repository: repo([], [{ knowledgeId: "b", title: "Trials", content: "The trial lasts 14 days." }]),
    embedQuery: () => new Promise(() => { /* never answers */ }), settings, onSearch: stats => { seen.push(stats); },
  });
  assert.equal(result.status, "FOUND");
  assert.ok(Date.now() - started < 3000);
  assert.equal(seen[0]!.meaning, "timeout");
});

test("no match lists the topics the library covers and never says the answer is no", async () => {
  const repository: SuperRagRepository = { ...repo([], []), async listTopicTitles() { return ["Trade plans", "Free trial"]; } };
  const result = await searchSuperKnowledge({ product: "trade", query: "Do you sell lawn mowers?" }, { repository, embedQuery, settings: enabled });
  assert.equal(result.status, "NO_MATCH");
  assert.deepEqual(result.topics, ["Trade plans", "Free trial"]);
  assert.match(result.message, /do not treat it as a 'no'/);
});

test("a failing topic list does not turn a no-match into an error", async () => {
  const repository: SuperRagRepository = { ...repo([], []), async listTopicTitles() { throw new Error("db"); } };
  const result = await searchSuperKnowledge({ product: "trade", query: "Do you sell lawn mowers?" }, { repository, embedQuery, settings: enabled });
  assert.equal(result.status, "NO_MATCH");
  assert.equal(result.topics, undefined);
});

test("search stats never contain the question or passage text", async () => {
  const seen: SearchStats[] = [];
  await searchSuperKnowledge({ product: "trade", query: "secret question about Acme Plumbing" }, {
    repository: repo([{ knowledgeId: "a", title: "Plans", content: "Passage body text", distance: 0.2 }], []), embedQuery, settings: enabled, onSearch: stats => { seen.push(stats); },
  });
  const json = JSON.stringify(seen[0]);
  assert.ok(!/secret|Acme|Passage body/.test(json));
  assert.equal(seen[0]!.status, "FOUND");
});

test("a failing reporter never breaks a search", async () => {
  const result = await searchSuperKnowledge({ product: "trade", query: "trial length" }, {
    repository: repo([], [{ knowledgeId: "b", title: "Trials", content: "The trial lasts 14 days." }]), embedQuery, settings: enabled,
    onSearch: () => { throw new Error("log failed"); },
  });
  assert.equal(result.status, "FOUND");
});

test("a long entry returns the part that answers the question, not its start", () => {
  const filler = Array.from({ length: 40 }, (_, i) => `Intro sentence number ${i} about our company history.`).join(" ");
  const content = `${filler}\n\n## Trial\nThe free trial lasts 14 days and needs no card.`;
  const passage = bestPassage("About us", content, searchTerms("how long is the free trial"));
  assert.match(passage, /free trial lasts 14 days/);
});

test("settings reject a bad deadline and derive the looser cut-off", () => {
  assert.throws(() => superRagSettings({ AI_SUPER_RAG_SEMANTIC_DEADLINE_MS: "10" }));
  assert.equal(superRagSettings({}).relaxedMaxDistance, 0.75);
  assert.equal(superRagSettings({ AI_SUPER_RAG_MAX_DISTANCE: "0.95" }).relaxedMaxDistance, 1);
});

// ---------------------------------------------------------------------------------------------------------
// Aliases
import { aliasPhrases, aliasTerms, expandForMeaning } from "../src/modules/super-rag/aliases.js";

test("a casual question earns the approved wording, and the question itself is never changed", () => {
  assert.deepEqual(aliasPhrases("can I try it first"), ["free trial"]);
  assert.match(expandForMeaning("how much is the app"), /^how much is the app \(/);
  assert.match(expandForMeaning("how much is the app"), /BMS Pro Trade/);
  assert.match(expandForMeaning("how much is the app"), /pricing/);
  assert.equal(expandForMeaning("zebra"), "zebra");
});

test("alias terms leave out words the question already has", () => {
  assert.deepEqual(aliasTerms("do you do xero", searchTerms("do you do xero")).includes("xero"), false);
  assert.ok(aliasTerms("do you do xero", searchTerms("do you do xero")).includes("accounting"));
});

test("the meaning search is given the expanded question and the text search any-word mode gets alias terms", async () => {
  const embedded: string[] = [];
  const modes: string[] = [];
  const repository: SuperRagRepository = {
    ...repo([], []),
    async textSearch(input) { modes.push(`${input.mode}:${(input.terms ?? []).join(",")}`); return []; },
  };
  await searchSuperKnowledge({ product: "trade", query: "how much for the app" }, { repository, embedQuery: async texts => { embedded.push(...texts); return texts.map(() => [0.1]); }, settings: enabled });
  assert.match(embedded[0]!, /^how much for the app \(.*pricing/);
  assert.equal(modes.length, 2);
  assert.match(modes[1]!, /^any:.*plans/);
});

// ---------------------------------------------------------------------------------------------------------
// Passage-level text search and the saved log
import { redactQuestion } from "../src/modules/super-rag/search.js";

test("passage-level text search is used when the database has it, and its passages are not cut again", async () => {
  const repository: SuperRagRepository = {
    ...repo([], [{ knowledgeId: "e", title: "Whole entry", content: "Whole entry text that must not be used" }]),
    async textSearchChunks() { return [{ knowledgeId: "t", title: "Trials", content: "Trials\nThe free trial lasts 14 days.", chunk: true }]; },
  };
  const result = await searchSuperKnowledge({ product: "trade", query: "how long is the free trial" }, { repository, embedQuery, settings: superRagSettings({}) });
  assert.deepEqual(result.passages, [{ title: "Trials", text: "Trials\nThe free trial lasts 14 days." }]);
});

test("when passage-level search is not installed the entry search answers", async () => {
  const repository: SuperRagRepository = {
    ...repo([], [{ knowledgeId: "b", title: "Trials", content: "The trial lasts 14 days." }]),
    async textSearchChunks() { throw new Error("function search_super_knowledge_text does not exist"); },
  };
  const result = await searchSuperKnowledge({ product: "trade", query: "trial length" }, { repository, embedQuery, settings: superRagSettings({}) });
  assert.equal(result.status, "FOUND");
  assert.equal(result.passages[0]!.title, "Trials");
});

test("a saved question never holds an email or a long number", () => {
  assert.equal(redactQuestion("Does it work for jo.smith@example.com on 0412 345 678?"), "Does it work for on ?");
  assert.equal(redactQuestion("How much is plan 2"), "How much is plan 2");
  assert.equal(redactQuestion("x".repeat(500)).length, 200);
});

test("a question about another product is not answered from Trade text", async () => {
  const trade: MatchedPassage[] = [{ knowledgeId: "t1", title: "subscription plan", content: "Starter: AU$29 per 28 days" }];
  const seen: { product?: string } = {};
  for (const query of ["how much is the black starter plan", "What does Pink cost?"]) {
    const result = await searchSuperKnowledge({ product: "trade", query }, { repository: repo(trade, trade, seen), embedQuery, settings: enabled });
    assert.equal(result.status, "NO_MATCH", query);
    assert.deepEqual(result.passages, []);
    assert.match(result.message, /different product/);
  }
  assert.equal(seen.product, undefined, "the database is not even searched");
});

test("a question that names Trade, or no product, is searched as usual", async () => {
  const trade: MatchedPassage[] = [{ knowledgeId: "t1", title: "subscription plan", content: "Starter: AU$29 per 28 days" }];
  for (const query of ["how much is the trade starter plan", "compare Trade with Black pricing", "how much is the starter plan"]) {
    const result = await searchSuperKnowledge({ product: "trade", query }, { repository: repo(trade, trade), embedQuery, settings: enabled });
    assert.equal(result.status, "FOUND", query);
  }
});
