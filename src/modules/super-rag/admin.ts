// Admin helpers for Sophie Mail knowledge: version history with rollback, and a warning when a new entry nearly
// repeats an existing one. All best effort: a failure here never blocks saving knowledge.
// Needs scripts/add-super-rag-v2.sql for the history table; the duplicate check needs only Super RAG itself.
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";
import { createQueryEmbedder, type EmbedFn } from "./embeddings.js";
import { createSupabaseSuperRagRepository, type KnowledgeEntry, type SuperRagRepository } from "./repository.js";
import { superRagSettings, type SuperRagSettings } from "./settings.js";

export type KnowledgeVersion = {
  id: string; knowledgeId: string; savedAt: string; versionUpdatedAt: string; title: string; content: string;
  source: string; owner: string; expiresAt: string | null; published: boolean;
};

export interface KnowledgeHistoryStore {
  /** Keeps a copy of an entry as it was. Saving the same version twice is a no-op. */
  save(entry: KnowledgeEntry, updatedBy: string | null): Promise<void>;
  list(knowledgeId: string, limit: number): Promise<KnowledgeVersion[]>;
  get(knowledgeId: string, versionId: string): Promise<KnowledgeVersion | null>;
}

function database(): SupabaseClient {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new Error("Knowledge history storage is not configured.");
  return createSupabaseClient(url, key);
}

function toVersion(row: Record<string, unknown>): KnowledgeVersion {
  return {
    id: String(row.id), knowledgeId: String(row.knowledge_id), savedAt: String(row.saved_at), versionUpdatedAt: String(row.version_updated_at),
    title: String(row.title), content: String(row.content), source: String(row.fact_source ?? ""), owner: String(row.fact_owner ?? ""),
    expiresAt: row.fact_expires_at == null ? null : String(row.fact_expires_at), published: row.published === true,
  };
}

export function createSupabaseHistoryStore(client: () => SupabaseClient = database): KnowledgeHistoryStore {
  return {
    async save(entry, updatedBy) {
      const result = await client().from("sophie_business_knowledge_versions").upsert({
        knowledge_id: entry.id, version_updated_at: entry.updatedAt, title: entry.title, content: entry.content,
        fact_source: entry.source, fact_owner: entry.owner, fact_expires_at: entry.expiresAt,
        published: entry.published, updated_by: updatedBy,
      }, { onConflict: "knowledge_id,version_updated_at", ignoreDuplicates: true });
      if (result.error) throw new Error("Could not save the previous version. Run scripts/add-super-rag-v2.sql.");
    },
    async list(knowledgeId, limit) {
      const result = await client().from("sophie_business_knowledge_versions").select("*").eq("knowledge_id", knowledgeId)
        .order("version_updated_at", { ascending: false }).limit(limit);
      if (result.error) throw new Error("Could not read the version history. Run scripts/add-super-rag-v2.sql.");
      return ((result.data ?? []) as Record<string, unknown>[]).map(toVersion);
    },
    async get(knowledgeId, versionId) {
      const result = await client().from("sophie_business_knowledge_versions").select("*").eq("knowledge_id", knowledgeId).eq("id", versionId).maybeSingle();
      if (result.error) throw new Error("Could not read that version.");
      return result.data ? toVersion(result.data as Record<string, unknown>) : null;
    },
  };
}

/**
 * Copies the entry as it is now into the history, just before an edit replaces it. Returns false (and never throws)
 * when it could not, so the edit still goes ahead. An entry that does not exist yet has nothing to keep.
 */
export async function snapshotBeforeEdit(
  entryId: string, actorId: string | null,
  deps: { repository: SuperRagRepository; history: KnowledgeHistoryStore } = { repository: createSupabaseSuperRagRepository(), history: createSupabaseHistoryStore() },
): Promise<boolean> {
  try {
    const current = await deps.repository.getEntry(entryId);
    if (!current) return true;
    await deps.history.save(current, actorId);
    return true;
  } catch {
    return false;
  }
}

/** The distance under which two passages say nearly the same thing (cosine; about 0.12 is a near copy). */
export const NEAR_DUPLICATE_DISTANCE = 0.12;

export type SimilarEntry = { knowledgeId: string; title: string };

/**
 * Other published entries that nearly repeat this one, so an admin can merge them instead of keeping two versions of
 * the same answer (for example two different prices). Needs meaning search; returns none when it is off or fails.
 */
export async function findSimilarEntries(
  entry: { id: string; product: string; title: string; content: string },
  deps: { repository: SuperRagRepository; embed: EmbedFn; settings: SuperRagSettings } = (() => {
    const settings = superRagSettings();
    return { repository: createSupabaseSuperRagRepository(), embed: createQueryEmbedder(settings), settings };
  })(),
): Promise<SimilarEntry[]> {
  if (!deps.settings.enabled || !deps.settings.apiKey) return [];
  try {
    const [embedding] = await deps.embed([`${entry.title}\n${entry.content.slice(0, 800)}`]);
    if (!embedding?.length) return [];
    const matches = await deps.repository.matchChunks({
      embedding, product: entry.product === "all" ? "trade" : entry.product, count: 8, maxDistance: NEAR_DUPLICATE_DISTANCE,
    });
    const seen = new Set<string>();
    const similar: SimilarEntry[] = [];
    for (const match of matches) {
      if (match.knowledgeId === entry.id || seen.has(match.knowledgeId)) continue;
      seen.add(match.knowledgeId);
      similar.push({ knowledgeId: match.knowledgeId, title: match.title });
    }
    return similar.slice(0, 5);
  } catch {
    return [];
  }
}
