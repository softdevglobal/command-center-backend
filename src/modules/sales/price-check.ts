/**
 * The price check (G06). Before Tinara says a price, the price published in Command Center must agree with Trade's plan
 * record: the amount and the billing days. Publishing a price is the approval. Anything that cannot be proved to agree
 * quotes nothing. Stripe itself is not read, so a price changed only in Stripe is not noticed here.
 */
import { currentFacts, type PlanFact, type SpokenPlanFact } from "../super-rag/facts.js";

export type PriceCode = "PRICE_CATALOGUE_MISMATCH" | "PRICE_CATALOGUE_UNPUBLISHED" | "PRICE_CATALOGUE_STALE";

/** What Trade's plan record says it charges. */
export type ChargedPrice = { planCents: number; days: number };

export interface PaymentCatalogue {
  /** Active Trade plans for this plan key or name. Throws when the plans can not be read. */
  find(plan: { planKey: string; name: string }): Promise<ChargedPrice[]>;
}

export type PriceCheckDependencies = { facts: () => Promise<PlanFact[]>; payment: PaymentCatalogue };

export type PriceCheckResult =
  | { ok: true; version: string; plans: SpokenPlanFact[] }
  | { ok: false; code: PriceCode; version: string; planKey: string };

/** Trade bills in days: a weekly plan every 7, a "monthly" plan every 28. A calendar month or year never agrees. */
const DAYS: Partial<Record<PlanFact["billingPeriod"], number>> = { week: 7, "4weeks": 28 };

export function agrees(fact: Pick<PlanFact, "priceCents" | "billingPeriod">, charged: ChargedPrice): boolean {
  return charged.planCents === fact.priceCents && (fact.priceCents === 0 || DAYS[fact.billingPeriod] === charged.days);
}

/** Checks every plan that would be quoted. One that fails holds them all. Null when the named plan is not on the list. */
export async function checkPrices(deps: PriceCheckDependencies, today: string, wanted?: string): Promise<PriceCheckResult | null> {
  const name = wanted?.trim().toLowerCase();
  let version = "";
  const failed = (code: PriceCode, planKey = name ?? "all"): PriceCheckResult => ({ ok: false, code, version, planKey });

  let facts: PlanFact[];
  try { facts = await deps.facts(); }
  catch { return failed("PRICE_CATALOGUE_STALE"); }
  const published = facts.filter(fact => fact.published);
  if (!published.length) return failed("PRICE_CATALOGUE_UNPUBLISHED");
  // The catalogue version is when its newest published price was saved.
  version = `published-${published.map(fact => fact.updatedAt.slice(0, 10)).sort().at(-1) || today}`;
  const asked = published.filter(fact => !name || fact.name.toLowerCase().includes(name) || fact.planKey.includes(name));
  if (!asked.length) return null;
  const inForce = asked.filter(fact => currentFacts([fact], today).length);
  if (!inForce.length) return failed("PRICE_CATALOGUE_STALE", asked[0]!.planKey);

  // Side by side, so a call is not kept waiting for one plan after another.
  const found = await Promise.all(inForce.map(fact => deps.payment.find({ planKey: fact.planKey, name: fact.name }).catch(() => null)));
  for (const [index, fact] of inForce.entries()) {
    const charged = found[index];
    if (!charged) return failed("PRICE_CATALOGUE_STALE", fact.planKey);
    // No plan, or two that could be meant, can not be proved to agree.
    if (charged.length !== 1 || !agrees(fact, charged[0]!)) return failed("PRICE_CATALOGUE_MISMATCH", fact.planKey);
  }
  return { ok: true, version, plans: currentFacts(inForce, today) };
}
