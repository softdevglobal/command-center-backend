// Word handling adapted from bmspro-trade-adminpanel lib/ai/rag/retriever.ts (questionTerms, stem).
// Why it exists: a spoken question like "how much does the plan cost per month" has many filler words. Postgres
// websearch needs every word to match, so the question found nothing while "pricing" did. Dropping filler words
// first makes the natural question work.
import { chunkText } from "./chunker.js";

/** Words that say what kind of question it is, not what it is about. */
const STOP_WORDS = new Set(("a an and any anything are about available buy can could cost costs did do does for from get got have how " +
  "i is it item items know me much my need of on or our please price prices product products sell sells selling some stock tell " +
  "than that the there this to want what which with would you your we they them those these in at be been per if so just also " +
  "month months monthly year yearly ok okay yes no hi hello sorry um uh").split(" "));

/** Words worth keeping even though they look like filler to a plain list. */
const KEEP = new Set(["price", "prices", "cost", "costs", "month", "monthly", "year", "yearly"]);

const TOKEN = /[\p{L}\p{N}]+(?:[.\-/][\p{L}\p{N}]+)*/gu;

function stem(word: string) {
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && /(ches|shes|xes|sses)$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

const isTerm = (word: string) => (word.length >= 3 || /\d/.test(word)) && !STOP_WORDS.has(word);

/**
 * The words of a question worth searching for, e.g. "Do you sell rice cookers?" gives ["rice", "cookers"].
 * Codes and sizes stay whole ("2.5mm"). At most 8, in the order asked.
 *
 * Price and period words ("price", "cost", "month") are dropped when other words remain, because nearly every
 * question has them and they would force the match to contain them all. When nothing else is left they are
 * kept, so "how much does it cost" still searches for "cost" instead of nothing.
 */
export function searchTerms(question: string): string[] {
  const tokens = [...new Set(question.toLowerCase().match(TOKEN) ?? [])];
  const strong = tokens.filter(isTerm);
  if (strong.length) return strong.slice(0, 8);
  return tokens.filter(token => KEEP.has(token)).slice(0, 8);
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** How many of the question's words (as word starts, stemmed) appear in the text. */
export function termHits(text: string, terms: string[]): number {
  let hits = 0;
  for (const term of terms) {
    if (new RegExp(`(^|[^\\p{L}\\p{N}])${escape(stem(term))}`, "iu").test(text)) hits++;
  }
  return hits;
}

/**
 * The part of an entry that best answers the question. The text search matches whole entries, so without this
 * the agent would get the start of a long entry that may not contain the answer. Ties keep the earlier piece.
 */
export function bestPassage(title: string, content: string, terms: string[]): string {
  const pieces = chunkText(title, content).map(chunk => chunk.text);
  if (!pieces.length) return content;
  if (pieces.length === 1 || !terms.length) return pieces[0]!;
  let best = pieces[0]!;
  let bestHits = termHits(best, terms);
  for (const piece of pieces.slice(1)) {
    const hits = termHits(piece, terms);
    if (hits > bestHits) { best = piece; bestHits = hits; }
  }
  return best;
}
