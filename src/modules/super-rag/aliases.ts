// Synonyms and product-name aliases. Callers (and speech-to-text) say "the app", "pricing" or "can I try it", but the
// knowledge says "BMS Pro Trade", "plans and prices" and "free trial". A listed phrase adds its approved wording to the
// search, so both land on the same entry. Only fixed text from this list is ever added: nothing from the caller is
// copied, and the original question is always kept as asked.
import { searchTerms } from "./keywords.js";

type Alias = { match: RegExp; add: string };

const ALIASES: readonly Alias[] = [
  { match: /\b(the )?(app|software|system|platform|product|bms ?pros?)\b/i, add: "BMS Pro Trade" },
  { match: /\b(pricing|prices?|costs?|how much|charges?|fees?|rates?|subscriptions?|per month|monthly)\b/i, add: "plans pricing price per month" },
  { match: /\b(free trial|trial|try (it|out)|test (it|drive)|demo)\b/i, add: "free trial" },
  { match: /\b(contracts?|lock.?in|cancel(lation)?|minimum term|commitment)\b/i, add: "contract cancellation terms" },
  { match: /\b(invoic(e|es|ing)|quotes?|quotations?|estimates?)\b/i, add: "invoices quotes" },
  { match: /\b(sms|text messages?|texts?)\b/i, add: "SMS messages" },
  { match: /\b(xero|myob|quick ?books|accounting|bookkeeping)\b/i, add: "accounting integrations Xero MYOB" },
  { match: /\b(ai|receptionist|answering|phone|calls?|sophie|voicemail)\b/i, add: "AI receptionist Sophie phone calls" },
  { match: /\b(job ?sheets?|scheduling|calendar|bookings?|diary)\b/i, add: "jobs scheduling calendar" },
  { match: /\b(support|help|onboarding|set ?up|training)\b/i, add: "support onboarding setup" },
];

/** The extra words this question earns, from the fixed list above. Empty when no alias applies. */
export function aliasPhrases(question: string): string[] {
  const added = new Set<string>();
  for (const alias of ALIASES) if (alias.match.test(question)) added.add(alias.add);
  return [...added];
}

/** The question plus its aliases, for the meaning search. The question comes first and is never changed. */
export function expandForMeaning(question: string): string {
  const extra = aliasPhrases(question);
  return extra.length ? `${question} (${extra.join("; ")})` : question;
}

/** Alias words not already in the question's own terms, for the any-word text search. */
export function aliasTerms(question: string, ownTerms: string[]): string[] {
  const have = new Set(ownTerms.map(term => term.toLowerCase()));
  return [...new Set(aliasPhrases(question).flatMap(phrase => searchTerms(phrase)))].filter(term => !have.has(term.toLowerCase())).slice(0, 6);
}
