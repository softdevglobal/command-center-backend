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
  /** AI_SUPER_RAG_SEARCH_LOG: save each search (question without numbers or emails, outcome, timings) for the gaps report. Needs add-super-rag-v2.sql. */
  searchLog: boolean;
  /** AI_SUPER_RAG_GENERATE_QUESTIONS: at index time, ask a small model for the questions each passage answers. Costs one short call per passage. */
  generateQuestions: boolean;
  questionModel: string;
  /** One automatic retry when nothing matched: a looser cut-off, results marked low confidence. */
  relaxedMaxDistance: number;
  /** A live call cannot wait on OpenAI: after this many ms meaning search is skipped and text search answers. */
  semanticDeadlineMs: number;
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
  const deadline = Number(env.AI_SUPER_RAG_SEMANTIC_DEADLINE_MS || 2500);
  if (!Number.isInteger(deadline) || deadline < 500 || deadline > 10_000) {
    throw new Error("AI_SUPER_RAG_SEMANTIC_DEADLINE_MS must be an integer from 500 to 10000.");
  }
  return {
    enabled: env.AI_SUPER_RAG_ENABLED === "true",
    searchLog: env.AI_SUPER_RAG_SEARCH_LOG === "true",
    generateQuestions: env.AI_SUPER_RAG_GENERATE_QUESTIONS === "true",
    questionModel: env.AI_SUPER_RAG_QUESTION_MODEL?.trim() || "gpt-4o-mini",
    relaxedMaxDistance: Math.min(maxDistance + 0.15, 1),
    semanticDeadlineMs: deadline,
    apiKey: env.OPENAI_API_KEY?.trim() ?? "",
    model: env.AI_SUPER_RAG_EMBEDDING_MODEL?.trim() || "text-embedding-3-small",
    dimensions: 1536,
    topK,
    maxDistance,
    passageChars: 1900,
    totalChars: 4000,
  };
}
