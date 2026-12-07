// Adapted from bmspro-trade-adminpanel lib/ai/rag/settings.ts at commit ab8124c9363f1e76cb33647d9091636bc98720de.

type Env = Readonly<Record<string, string | undefined>>;

export type SuperRagSettings = {
  /** AI_SUPER_RAG_ENABLED. Off by default: no embeddings are made and search uses text matching only. */
  enabled: boolean;
  apiKey: string;
  model: string;
  /** Fixed by the vector(1536) column in scripts/add-super-rag.sql. */
  dimensions: 1536;
  topK: number;
  maxDistance: number;
  passageChars: number;
  totalChars: number;
};

/** Reads and validates Super RAG settings. Throws on a broken configuration. */
export function superRagSettings(env: Env = process.env): SuperRagSettings {
  const topK = Number(env.AI_SUPER_RAG_TOP_K || 4);
  // Trade measured 0.60 as the best cut-off for text-embedding-3-small. Re-tune with scripts/eval-super-rag.ts.
  const maxDistance = Number(env.AI_SUPER_RAG_MAX_DISTANCE || 0.6);
  if (!Number.isInteger(topK) || topK < 1 || topK > 8) {
    throw new Error("AI_SUPER_RAG_TOP_K must be an integer from 1 to 8.");
  }
  if (!Number.isFinite(maxDistance) || maxDistance <= 0 || maxDistance >= 2) {
    throw new Error("AI_SUPER_RAG_MAX_DISTANCE must be between 0 and 2 (cosine distance).");
  }
  return {
    enabled: env.AI_SUPER_RAG_ENABLED === "true",
    apiKey: env.OPENAI_API_KEY?.trim() ?? "",
    model: env.AI_SUPER_RAG_EMBEDDING_MODEL?.trim() || "text-embedding-3-small",
    dimensions: 1536,
    topK,
    maxDistance,
    passageChars: 1900,
    totalChars: 4000,
  };
}
