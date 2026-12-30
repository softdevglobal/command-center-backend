import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";

export type KnowledgeEntry = {
  id: string;
  scope: string;
  product: string;
  title: string;
  content: string;
  source: string;
  owner: string;
  expiresAt: string | null;
  published: boolean;
  updatedAt: string;
};

export type ChunkInsert = {
  knowledgeId: string;
  sourceVersion: string;
  ordinal: number;
  content: string;
  embedding: number[];
  embeddingModel: string;
  /** Questions this passage answers (generated at index time). Searched with the passage; never shown to callers. */
  questions?: string[];
};

/** `chunk` is true when `content` is already one passage (not a whole entry). */
export type MatchedPassage = { knowledgeId: string; title: string; content: string; distance?: number; chunk?: boolean };

/** One search, as saved for the "questions we could not answer" report. Never holds passage text or caller details. */
export type SearchLogEntry = {
  product: string; question: string; status: string; confidence: string | null; meaning: string; textMode: string;
  retried: boolean; passages: number; closestDistance: number | null; ms: number;
};
export type MissedQuestion = { question: string; count: number; lastAsked: string; lowConfidence: number; noMatch: number };

/** Storage for Super RAG. The Supabase version is below; tests use an in-memory one. */
export interface SuperRagRepository {
  getEntry(id: string): Promise<KnowledgeEntry | null>;
  listPublishedBmsProsIds(): Promise<string[]>;
  upsertChunks(rows: ChunkInsert[]): Promise<void>;
  /** Deletes the entry's chunks, keeping only `keepVersion` when given. */
  deleteChunks(knowledgeId: string, keepVersion: string | null): Promise<void>;
  matchChunks(input: { embedding: number[]; product: string; count: number; maxDistance: number }): Promise<MatchedPassage[]>;
  /**
   * Text match on whole entries. `terms` are the question's content words; "all" needs every one, "any" needs one.
   * Without terms the raw `query` is used as before.
   */
  textSearch(input: { product: string; query: string; terms?: string[]; mode?: "all" | "any"; limit: number }): Promise<MatchedPassage[]>;
  /** Text search over single passages (needs scripts/add-super-rag-v2.sql). Throws when it is not available. Optional. */
  textSearchChunks?(input: { product: string; query: string; limit: number }): Promise<MatchedPassage[]>;
  /** Saves one search for the report. Optional; never awaited by a live search. */
  recordSearch?(entry: SearchLogEntry): Promise<void>;
  /** Questions that found nothing, or only a loose match, in the last `days`, most asked first. Optional. */
  topMisses?(input: { days: number; limit: number }): Promise<MissedQuestion[]>;
  /** Titles of published entries, so a "no match" answer can say what the agent does know about. Optional. */
  listTopicTitles?(input: { product: string; limit: number }): Promise<string[]>;
  /** Published entries for a product (and those for every product), product-specific first, then newest. Optional. */
  listPublishedEntries?(input: { product: string; limit: number }): Promise<{ title: string; content: string; product: string }[]>;
}

function database(): SupabaseClient {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new Error("Super RAG storage is not configured.");
  return createSupabaseClient(url, key);
}

const vectorText = (values: number[]) => `[${values.join(",")}]`;

export function createSupabaseSuperRagRepository(client: () => SupabaseClient = database): SuperRagRepository {
  return {
    async getEntry(id) {
      const result = await client().from("sophie_business_knowledge")
        .select("id,scope,product,title,content,fact_source,fact_owner,fact_expires_at,published,updated_at").eq("id", id).maybeSingle();
      if (result.error) throw new Error("Could not read the knowledge entry.");
      const row = result.data as { id: string; scope: string; product: string; title: string; content: string; fact_source: string; fact_owner: string; fact_expires_at: string | null; published: boolean; updated_at: string } | null;
      return row ? {
        id: row.id, scope: row.scope, product: row.product, title: row.title, content: row.content,
        source: row.fact_source, owner: row.fact_owner, expiresAt: row.fact_expires_at,
        published: row.published, updatedAt: row.updated_at,
      } : null;
    },
    async listPublishedBmsProsIds() {
      const result = await client().from("sophie_business_knowledge").select("id").eq("published", true).eq("scope", "bms_pros").limit(1000);
      if (result.error) throw new Error("Could not list knowledge entries.");
      return (result.data ?? []).map((row: { id: string }) => row.id);
    },
    async upsertChunks(rows) {
      if (!rows.length) return;
      const base = rows.map(row => ({
        knowledge_id: row.knowledgeId, source_version: row.sourceVersion, ordinal: row.ordinal,
        content: row.content, embedding: vectorText(row.embedding), embedding_model: row.embeddingModel,
      }));
      // With scripts/add-super-rag-v2.sql the passage also keeps its questions and its search text. Without it those
      // columns do not exist (Postgres 42703), so the passage is saved the old way instead of failing the whole index.
      const extended = base.map((row, index) => ({ ...row, questions: rows[index]!.questions ?? [], search_text: [rows[index]!.content, ...(rows[index]!.questions ?? [])].join("\n") }));
      let result = await client().from("super_knowledge_chunks").upsert(extended, { onConflict: "knowledge_id,source_version,ordinal" });
      if (result.error?.code === "42703" || result.error?.code === "PGRST204") {
        result = await client().from("super_knowledge_chunks").upsert(base, { onConflict: "knowledge_id,source_version,ordinal" });
      }
      if (result.error) throw new Error("Could not save knowledge passages. Run scripts/add-super-rag.sql.");
    },
    async deleteChunks(knowledgeId, keepVersion) {
      let query = client().from("super_knowledge_chunks").delete().eq("knowledge_id", knowledgeId);
      if (keepVersion) query = query.neq("source_version", keepVersion);
      const result = await query;
      if (result.error) throw new Error("Could not remove old knowledge passages.");
    },
    async matchChunks(input) {
      const result = await client().rpc("match_super_knowledge", {
        query_embedding: vectorText(input.embedding), match_product: input.product,
        match_count: input.count, max_distance: input.maxDistance,
      });
      if (result.error) throw new Error("Meaning search is unavailable.");
      return ((result.data ?? []) as { knowledge_id: string; title: string; content: string; distance: number }[])
        .map(row => ({ knowledgeId: row.knowledge_id, title: row.title, content: row.content, distance: row.distance }));
    },
    async textSearchChunks(input) {
      const result = await client().rpc("search_super_knowledge_text", { query_text: input.query, match_product: input.product, match_count: input.limit });
      if (result.error) throw new Error("Passage text search is unavailable.");
      return ((result.data ?? []) as { knowledge_id: string; title: string; content: string }[])
        .map(row => ({ knowledgeId: row.knowledge_id, title: row.title, content: row.content, chunk: true }));
    },
    async recordSearch(entry) {
      const result = await client().from("super_rag_searches").insert({
        product: entry.product, question: entry.question, status: entry.status, confidence: entry.confidence, meaning: entry.meaning,
        text_mode: entry.textMode, retried: entry.retried, passages: entry.passages, closest_distance: entry.closestDistance, ms: Math.round(entry.ms),
      });
      if (result.error) throw new Error("Could not save the search.");
    },
    async topMisses(input) {
      const since = new Date(Date.now() - input.days * 24 * 60 * 60_000).toISOString();
      const result = await client().from("super_rag_searches").select("question,status,confidence,created_at")
        .gte("created_at", since).or("status.eq.NO_MATCH,confidence.eq.low").order("created_at", { ascending: false }).limit(2000);
      if (result.error) throw new Error("Could not read the search log. Run scripts/add-super-rag-v2.sql.");
      const groups = new Map<string, MissedQuestion>();
      for (const row of (result.data ?? []) as { question: string; status: string; confidence: string | null; created_at: string }[]) {
        const key = row.question.toLowerCase().replace(/[^\p{L}\p{N}$%]+/gu, " ").trim();
        const group = groups.get(key) ?? { question: row.question, count: 0, lastAsked: row.created_at, lowConfidence: 0, noMatch: 0 };
        group.count++;
        if (row.status === "NO_MATCH") group.noMatch++; else group.lowConfidence++;
        groups.set(key, group);
      }
      return [...groups.values()].sort((a, b) => b.count - a.count || b.lastAsked.localeCompare(a.lastAsked)).slice(0, input.limit);
    },
    async listTopicTitles(input) {
      const result = await client().from("sophie_business_knowledge").select("title")
        .eq("published", true).eq("scope", "bms_pros").in("product", ["all", input.product])
        .or(`fact_expires_at.is.null,fact_expires_at.gte.${new Date().toISOString().slice(0, 10)}`)
        .order("updated_at", { ascending: false }).limit(input.limit);
      if (result.error) throw new Error("Could not list knowledge topics.");
      return ((result.data ?? []) as { title: string }[]).map(row => row.title);
    },
    async listPublishedEntries(input) {
      const result = await client().from("sophie_business_knowledge").select("title,content,product")
        .eq("published", true).eq("scope", "bms_pros").in("product", ["all", input.product])
        .or(`fact_expires_at.is.null,fact_expires_at.gte.${new Date().toISOString().slice(0, 10)}`)
        .order("updated_at", { ascending: false }).limit(input.limit);
      if (result.error) throw new Error("Could not list knowledge entries.");
      const rows = (result.data ?? []) as { title: string; content: string; product: string }[];
      return [...rows.filter(row => row.product === input.product), ...rows.filter(row => row.product !== input.product)];
    },
    async textSearch(input) {
      // websearch syntax: words side by side must all match; "a or b" needs one of them.
      const query = input.terms?.length ? input.terms.join(input.mode === "any" ? " or " : " ") : input.query;
      const result = await client().from("sophie_business_knowledge").select("id,title,content")
        .eq("published", true).eq("scope", "bms_pros").in("product", ["all", input.product])
        .or(`fact_expires_at.is.null,fact_expires_at.gte.${new Date().toISOString().slice(0, 10)}`)
        .textSearch("search_document", query, { type: "websearch", config: "english" })
        .order("updated_at", { ascending: false }).limit(input.limit);
      if (result.error) throw new Error("Text search is unavailable.");
      return ((result.data ?? []) as { id: string; title: string; content: string }[])
        .map(row => ({ knowledgeId: row.id, title: row.title, content: row.content }));
    },
  };
}
