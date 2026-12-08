// Version handling follows bmspro-trade-adminpanel lib/ai/rag/ingest.ts and vector-store.ts at commit
// ab8124c9363f1e76cb33647d9091636bc98720de: write the new version first, then delete older versions,
// so search never sees an entry with no passages while it is being re-indexed.
import { chunkText } from "./chunker.js";
import { createEmbedder, type EmbedFn } from "./embeddings.js";
import { createQuestionGenerator, type QuestionFn } from "./questions.js";
import { createSupabaseSuperRagRepository, type SuperRagRepository } from "./repository.js";
import { superRagSettings, type SuperRagSettings } from "./settings.js";

export type IndexResult =
  | { status: "disabled"; chunks: 0 }
  | { status: "removed"; chunks: 0 }
  | { status: "indexed"; chunks: number }
  | { status: "failed"; chunks: 0; code: string };

export type IngestDependencies = {
  repository: SuperRagRepository;
  embed: EmbedFn;
  settings: SuperRagSettings;
  /** Writes the questions each passage answers. Absent unless AI_SUPER_RAG_GENERATE_QUESTIONS is on. */
  questions?: QuestionFn | null;
};

export function defaultIngestDependencies(): IngestDependencies {
  const settings = superRagSettings();
  return { repository: createSupabaseSuperRagRepository(), embed: createEmbedder(settings), settings, questions: createQuestionGenerator(settings) };
}

/**
 * Makes the stored passages match the entry. Only published BMS Pros entries are searchable;
 * any other entry ends with no passages. Never throws: a failure leaves the previous passages in place.
 */
export async function indexKnowledgeEntry(id: string, deps: IngestDependencies = defaultIngestDependencies()): Promise<IndexResult> {
  if (!deps.settings.enabled) return { status: "disabled", chunks: 0 };
  try {
    const entry = await deps.repository.getEntry(id);
    if (!entry || !entry.published || entry.scope !== "bms_pros") {
      await deps.repository.deleteChunks(id, null);
      return { status: "removed", chunks: 0 };
    }
    const chunks = chunkText(entry.title, entry.content);
    if (!chunks.length) {
      await deps.repository.deleteChunks(id, null);
      return { status: "removed", chunks: 0 };
    }
    // Questions help a spoken question find its passage. They are embedded and searched with the passage, never shown.
    const questions: string[][] = deps.questions ? await Promise.all(chunks.map(chunk => deps.questions!(chunk.text).catch(() => []))) : chunks.map(() => []);
    const embedded = chunks.map((chunk, index) => {
      const asked = questions[index] ?? [];
      return asked.length ? `${chunk.text}\nQuestions this answers:\n${asked.map(question => `- ${question}`).join("\n")}` : chunk.text;
    });
    let vectors: number[][];
    try { vectors = await deps.embed(embedded); }
    catch { return { status: "failed", chunks: 0, code: "EMBEDDING_FAILED" }; }
    if (vectors.length !== chunks.length) return { status: "failed", chunks: 0, code: "EMBEDDING_FAILED" };
    await deps.repository.upsertChunks(chunks.map((chunk, index) => ({
      knowledgeId: entry.id, sourceVersion: entry.updatedAt, ordinal: chunk.ordinal,
      content: chunk.text, embedding: vectors[index] ?? [], embeddingModel: deps.settings.model, questions: questions[index] ?? [],
    })));
    await deps.repository.deleteChunks(entry.id, entry.updatedAt);
    return { status: "indexed", chunks: chunks.length };
  } catch {
    return { status: "failed", chunks: 0, code: "STORAGE_FAILED" };
  }
}
