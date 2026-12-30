/** What Trade charges, from its plan records in Firestore. Read live, never cached. */
import type { PaymentCatalogue } from "./price-check.js";

export type TradePlanDoc = { name?: unknown; plan_key?: unknown; price?: unknown; active?: unknown; billingCycle?: unknown; validityDays?: unknown };

const COLLECTIONS = ["subscription_plans", "ai_subscription_plans"] as const;

export function createTradePaymentCatalogue(deps: { plans: (collection: string) => Promise<TradePlanDoc[]> }): PaymentCatalogue {
  return {
    async find({ planKey, name }) {
      const all = (await Promise.all(COLLECTIONS.map(deps.plans))).flat().filter(plan => plan.active === true);
      const same = (value: unknown, wanted: string) => typeof value === "string" && value.trim().toLowerCase() === wanted.trim().toLowerCase();
      // The plan key is the stronger link; the name is used only when no plan carries the key.
      const keyed = all.filter(plan => same(plan.plan_key, planKey));
      return (keyed.length ? keyed : all.filter(plan => same(plan.name, name))).map(plan => ({
        planCents: Math.round(Number(plan.price) * 100),
        // The same fallback Trade uses when a plan record has no days.
        days: typeof plan.validityDays === "number" ? plan.validityDays : plan.billingCycle === "monthly" ? 28 : 7,
      }));
    },
  };
}
