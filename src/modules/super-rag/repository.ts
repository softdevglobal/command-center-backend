import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";

export type KnowledgeEntry = {
  id: string;
  scope: string;
  product: string;
  title: string;
  content: string;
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
};

export type MatchedPassage = { knowledgeId: string; title: string; content: string; distance?: number };

/** Storage for Super RAG. The Supabase version is below; tests use an in-memory one. */
export interface SuperRagRepository {
  getEntry(id: string): Promise<KnowledgeEntry | null>;
  listPublishedBmsProsIds(): Promise<string[]>;
  upsertChunks(rows: ChunkInsert[]): Promise<void>;
  /** Deletes the entry's chunks, keeping only `keepVersion` when given. */
  deleteChunks(knowledgeId: string, keepVersion: string | null): Promise<void>;
  matchChunks(input: { embedding: number[]; product: string; count: number; maxDistance: number }): Promise<MatchedPassage[]>;
  textSearch(input: { product: string; query: string; limit: number }): Promise<MatchedPassage[]>;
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
        .select("id,scope,product,title,content,published,updated_at").eq("id", id).maybeSingle();
      if (result.error) throw new Error("Could not read the knowledge entry.");
      const row = result.data as { id: string; scope: string; product: string; title: string; content: string; published: boolean; updated_at: string } | null;
      return row ? { id: row.id, scope: row.scope, product: row.product, title: row.title, content: row.content, published: row.published, updatedAt: row.updated_at } : null;
    },
    async listPublishedBmsProsIds() {
      const result = await client().from("sophie_business_knowledge").select("id").eq("published", true).eq("scope", "bms_pros").limit(1000);
      if (result.error) throw new Error("Could not list knowledge entries.");
      return (result.data ?? []).map((row: { id: string }) => row.id);
    },
    async upsertChunks(rows) {
      if (!rows.length) return;
      const result = await client().from("super_knowledge_chunks").upsert(rows.map(row => ({
        knowledge_id: row.knowledgeId, source_version: row.sourceVersion, ordinal: row.ordinal,
        content: row.content, embedding: vectorText(row.embedding), embedding_model: row.embeddingModel,
      })), { onConflict: "knowledge_id,source_version,ordinal" });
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
    async textSearch(input) {
      const result = await client().from("sophie_business_knowledge").select("id,title,content")
        .eq("published", true).eq("scope", "bms_pros").in("product", ["all", input.product])
        .textSearch("search_document", input.query, { type: "websearch", config: "english" })
        .order("updated_at", { ascending: false }).limit(input.limit);
      if (result.error) throw new Error("Text search is unavailable.");
      return ((result.data ?? []) as { id: string; title: string; content: string }[])
        .map(row => ({ knowledgeId: row.id, title: row.title, content: row.content }));
    },
  };
}
