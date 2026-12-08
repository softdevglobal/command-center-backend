// Plan facts: the exact numbers Sophie may quote (price, billing period, trial length, limits). A meaning search is good
// at explanations and poor at exact figures, and a wrong price on a call is the costliest mistake, so numbers live in a
// table that staff edit in Sophie Mail and the get_plan_facts tool reads. Needs scripts/add-super-rag-v2.sql.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-31.");

export const planFactSchema = z.object({
  planKey: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/, "Use 2 to 40 letters, numbers, dashes or underscores."),
  name: z.string().trim().min(1).max(80),
  priceCents: z.number().int().min(0).max(10_000_000),
  currency: z.literal("AUD").default("AUD"),
  billingPeriod: z.enum(["week", "4weeks", "month", "year", "once"]).default("month"),
  trialDays: z.number().int().min(0).max(365).nullable().default(null),
  includes: z.string().trim().max(1000).default(""),
  limits: z.string().trim().max(1000).default(""),
  notes: z.string().trim().max(1000).default(""),
  validFrom: date.nullable().default(null),
  validTo: date.nullable().default(null),
  published: z.boolean().default(false),
}).strict().refine(value => !value.validFrom || !value.validTo || value.validTo >= value.validFrom, { message: "The end date cannot be before the start date.", path: ["validTo"] });
export type PlanFactInput = z.infer<typeof planFactSchema>;

export type PlanFact = PlanFactInput & { id: string; updatedAt: string };

export interface PlanFactsStore {
  list(): Promise<PlanFact[]>;
  save(id: string, input: PlanFactInput, actorId: string): Promise<PlanFact>;
  remove(id: string): Promise<boolean>;
}

function database(): SupabaseClient {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new Error("Plan facts storage is not configured.");
  return createSupabaseClient(url, key);
}

function toFact(row: Record<string, unknown>): PlanFact {
  return {
    id: String(row.id), planKey: String(row.plan_key), name: String(row.name), priceCents: Number(row.price_cents), currency: "AUD",
    billingPeriod: row.billing_period as PlanFact["billingPeriod"], trialDays: row.trial_days == null ? null : Number(row.trial_days),
    includes: String(row.includes ?? ""), limits: String(row.limits ?? ""), notes: String(row.notes ?? ""),
    validFrom: row.valid_from == null ? null : String(row.valid_from), validTo: row.valid_to == null ? null : String(row.valid_to),
    published: row.published === true, updatedAt: String(row.updated_at),
  };
}

export function createSupabasePlanFactsStore(client: () => SupabaseClient = database): PlanFactsStore {
  return {
    async list() {
      const result = await client().from("super_plan_facts").select("*").eq("product", "trade").order("price_cents").limit(200);
      if (result.error) throw new Error("Could not read plan facts. Run scripts/add-super-rag-v2.sql.");
      return ((result.data ?? []) as Record<string, unknown>[]).map(toFact);
    },
    async save(id, input, actorId) {
      const result = await client().from("super_plan_facts").upsert({
        id, product: "trade", plan_key: input.planKey, name: input.name, price_cents: input.priceCents, currency: input.currency,
        billing_period: input.billingPeriod, trial_days: input.trialDays, includes: input.includes, limits: input.limits, notes: input.notes,
        valid_from: input.validFrom, valid_to: input.validTo, published: input.published, updated_by: actorId, updated_at: new Date().toISOString(),
      }, { onConflict: "id" }).select("*").single();
      if (result.error) throw new Error("Could not save the plan fact.");
      return toFact(result.data as Record<string, unknown>);
    },
    async remove(id) {
      const result = await client().from("super_plan_facts").delete().eq("id", id).eq("product", "trade").select("id");
      if (result.error) throw new Error("Could not delete the plan fact.");
      return (result.data ?? []).length > 0;
    },
  };
}

/** What Sophie is told about a plan: plain words and a ready-to-say price, never the raw row. */
export type SpokenPlanFact = {
  plan: string; price: string; trialDays?: number; includes?: string; limits?: string; notes?: string; validUntil?: string;
};

const PERIOD_WORDS = { week: "per week", "4weeks": "every 28 days", month: "per month", year: "per year", once: "one-off" } as const;

export function spokenPrice(fact: Pick<PlanFact, "priceCents" | "billingPeriod">): string {
  const dollars = fact.priceCents % 100 === 0 ? String(fact.priceCents / 100) : (fact.priceCents / 100).toFixed(2);
  return fact.priceCents === 0 ? "free" : `$${dollars} AUD ${PERIOD_WORDS[fact.billingPeriod]}`;
}

/** Published facts that are in force on `today` (YYYY-MM-DD, Sydney), optionally for one plan by name or key. */
export function currentFacts(facts: PlanFact[], today: string, plan?: string): SpokenPlanFact[] {
  const wanted = plan?.trim().toLowerCase();
  return facts
    .filter(fact => fact.published && (!fact.validFrom || fact.validFrom <= today) && (!fact.validTo || fact.validTo >= today))
    .filter(fact => !wanted || fact.name.toLowerCase().includes(wanted) || fact.planKey.includes(wanted))
    .map(fact => ({
      plan: fact.name, price: spokenPrice(fact),
      ...(fact.trialDays ? { trialDays: fact.trialDays } : {}), ...(fact.includes ? { includes: fact.includes } : {}),
      ...(fact.limits ? { limits: fact.limits } : {}), ...(fact.notes ? { notes: fact.notes } : {}), ...(fact.validTo ? { validUntil: fact.validTo } : {}),
    }));
}

export const SYDNEY_TODAY = (now: Date): string => new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
