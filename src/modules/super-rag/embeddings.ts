// Adapted from bmspro-trade-adminpanel lib/ai/rag/embeddings.ts at commit ab8124c9363f1e76cb33647d9091636bc98720de.
// Changes: Command Center settings, no "server-only" import, strict-mode index checks.
import { superRagSettings, type SuperRagSettings } from "./settings.js";

/** An embedder takes a list of texts and returns one vector per text, in order. */
export type EmbedFn = (texts: string[]) => Promise<number[][]>;

const BATCH = 64;

export type EmbedOptions = {
  /** Per-request timeout. Indexing can wait; a phone call cannot. */
  timeoutMs?: number;
  /** Extra attempts after a timeout, network error, 429 or 5xx. */
  retries?: number;
  /** How many batches run at the same time. */
  concurrency?: number;
};

class RetryableError extends Error {}

/** OpenAI embeddings over fetch. Never logs inputs or provider responses. */
export function createEmbedder(
  settings: SuperRagSettings = superRagSettings(),
  fetcher: typeof fetch = fetch,
  { timeoutMs = 20_000, retries = 1, concurrency = 3 }: EmbedOptions = {},
): EmbedFn {
  const embedBatch = async (batch: string[]): Promise<number[][]> => {
    for (let attempt = 0; ; attempt++) {
      try {
        let response: Response;
        try {
          response = await fetcher("https://api.openai.com/v1/embeddings", {
            method: "POST",
            headers: { Authorization: `Bearer ${settings.apiKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({ model: settings.model, input: batch, dimensions: settings.dimensions }),
            signal: AbortSignal.timeout(timeoutMs),
          });
        } catch {
          throw new RetryableError("Embedding request timed out or could not connect.");
        }
        if (response.status === 429 || response.status >= 500) throw new RetryableError(`Embedding request failed (HTTP ${response.status}).`);
        if (!response.ok) throw new Error(`Embedding request failed (HTTP ${response.status}).`);
        const json = await response.json() as { data?: { index: number; embedding: number[] }[] };
        const data = [...(json.data ?? [])].sort((a, b) => a.index - b.index);
        if (data.length !== batch.length || data.some(item => !Array.isArray(item.embedding) || item.embedding.length !== settings.dimensions)) {
          throw new Error("Embedding response is invalid.");
        }
        return data.map(item => item.embedding);
      } catch (error) {
        if (!(error instanceof RetryableError) || attempt >= retries) throw error;
        await new Promise(resolve => setTimeout(resolve, 150 * (attempt + 1)));
      }
    }
  };

  return async texts => {
    if (!settings.apiKey) throw new Error("Embeddings are not configured.");
    const batches: string[][] = [];
    for (let start = 0; start < texts.length; start += BATCH) batches.push(texts.slice(start, start + BATCH));
    const results: number[][][] = new Array(batches.length);
    let next = 0;
    const worker = async () => {
      while (next < batches.length) {
        const index = next++;
        const batch = batches[index];
        if (batch) results[index] = await embedBatch(batch);
      }
    };
    await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), batches.length) }, worker));
    return results.flat();
  };
}

/**
 * Question embedder for live calls: short timeout, one quick retry, and an in-memory cache so a
 * question asked again skips the OpenAI round trip. Only question text is cached, never caller details.
 */
const QUERY_CACHE_MAX = 500;
const QUERY_CACHE_TTL_MS = 6 * 60 * 60_000;
const queryCache = new Map<string, { vector: number[]; expiresAt: number }>();

export function normalizeQuestion(question: string) {
  return question.toLowerCase().replace(/[^\p{L}\p{N}$%]+/gu, " ").trim();
}

export function clearQueryEmbeddingCache() { queryCache.clear(); }

export function createQueryEmbedder(
  settings: SuperRagSettings = superRagSettings(),
  fetcher: typeof fetch = fetch,
  { timeoutMs = 3_500, retries = 1 }: Pick<EmbedOptions, "timeoutMs" | "retries"> = {},
): EmbedFn {
  const embed = createEmbedder(settings, fetcher, { timeoutMs, retries, concurrency: 1 });
  const keyFor = (text: string) => `${settings.model}:${settings.dimensions}:${normalizeQuestion(text)}`;
  return async texts => {
    const now = Date.now();
    const vectors: (number[] | undefined)[] = texts.map(text => {
      const hit = queryCache.get(keyFor(text));
      if (!hit || hit.expiresAt <= now) return undefined;
      queryCache.delete(keyFor(text));
      queryCache.set(keyFor(text), hit);
      return hit.vector;
    });
    const missing = texts.filter((_, index) => !vectors[index]);
    if (missing.length) {
      const fresh = await embed(missing);
      let cursor = 0;
      texts.forEach((text, index) => {
        if (vectors[index]) return;
        const vector = fresh[cursor++];
        if (!vector) throw new Error("Embedding response is invalid.");
        vectors[index] = vector;
        queryCache.set(keyFor(text), { vector, expiresAt: now + QUERY_CACHE_TTL_MS });
      });
      while (queryCache.size > QUERY_CACHE_MAX) {
        const oldest = queryCache.keys().next().value;
        if (oldest === undefined) break;
        queryCache.delete(oldest);
      }
    }
    return vectors.map(vector => vector ?? []);
  };
}
