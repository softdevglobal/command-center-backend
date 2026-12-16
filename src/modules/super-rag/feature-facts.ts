// The published product information, read whole so a sales call can load every feature at setup instead of
// searching mid-call. Price entries are left out: prices come only from the plan facts table or the price list.
import { createSupabaseSuperRagRepository, type SuperRagRepository } from "./repository.js";
import { HAS_AMOUNT, PRICE_TITLE } from "./price-list.js";

export type FeatureFact = { title: string; text: string };
/** Enough for a dozen or so short entries; a longer entry is cut, the rest stay findable by search. */
const MAX_ENTRY_CHARS = 1200;
const MAX_TOTAL_CHARS = 7000;

export async function publishedFeatureFacts(
  product: "trade",
  repository: Pick<SuperRagRepository, "listPublishedEntries"> = createSupabaseSuperRagRepository(),
): Promise<FeatureFact[]> {
  if (!repository.listPublishedEntries) return [];
  const entries = await repository.listPublishedEntries({ product, limit: 60 });
  const facts: FeatureFact[] = [];
  let total = 0;
  for (const entry of entries) {
    const text = entry.content.trim().replace(/\s+/g, " ").slice(0, MAX_ENTRY_CHARS);
    if (!text || (PRICE_TITLE.test(entry.title) && HAS_AMOUNT.test(text))) continue;
    if (total + text.length > MAX_TOTAL_CHARS) break;
    total += text.length;
    facts.push({ title: entry.title.trim(), text });
  }
  return facts;
}
