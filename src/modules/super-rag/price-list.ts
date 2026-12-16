// The published price list, read straight from the library. A general question such as "what are your prices?" shares
// few words with the figures themselves, so ranking passages can return only the heading. This returns whole entries.
import { createSupabaseSuperRagRepository, type SuperRagRepository } from "./repository.js";
import type { SuperKnowledgeResult } from "./search.js";

// Narrow words only: matches come newest first, so common ones such as "plan" would crowd out the price list.
const TERMS = ["price", "pricing", "subscription"];
export const PRICE_TITLE = /plan|pric|subscription|package/i;
export const HAS_AMOUNT = /\$\s?\d/;
/** Room for a price list of a few pages. A longer entry is left to the normal search: a price list is never cut short. */
const MAX_CHARS = 6000;

export async function publishedPriceList(
  product: "trade",
  repository: Pick<SuperRagRepository, "textSearch"> = createSupabaseSuperRagRepository(),
): Promise<SuperKnowledgeResult | null> {
  const entries = await repository.textSearch({ product, query: TERMS.join(" "), terms: TERMS, mode: "any", limit: 40 });
  const passages: { title: string; text: string }[] = [];
  let total = 0;
  for (const entry of entries) {
    const text = entry.content.trim();
    if (!PRICE_TITLE.test(entry.title) || !HAS_AMOUNT.test(text) || total + text.length > MAX_CHARS) continue;
    total += text.length;
    passages.push({ title: entry.title, text });
  }
  return passages.length ? { status: "FOUND", passages, message: "The published price list.", confidence: "high" } : null;
}
