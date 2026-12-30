/** Sales stages and who may move a lead between them (docs/sales-agent-steps/06). Pure code. */
export const SALES_STAGES = ["screen", "qualify", "demo", "trial", "paid", "active", "lost"] as const;
export type SalesStage = (typeof SALES_STAGES)[number];

export type StageActor = "ai" | "human" | "product_event";

/**
 * What the AI may do. It never sets trial, paid or active: trial needs a real trial in the product,
 * and paid or active come only from signed product events (step 11).
 */
const AI_MOVES: Readonly<Record<SalesStage, readonly SalesStage[]>> = {
  screen: ["qualify", "demo", "lost"],
  qualify: ["demo", "lost"],
  demo: ["lost"],
  trial: ["lost"],
  paid: [],
  active: [],
  lost: [],
};

/** Forward order for product events. Lost sits below everything, so a real sign-up can revive a lost lead. */
const RANK: Readonly<Record<SalesStage, number>> = { lost: -1, screen: 0, qualify: 1, demo: 2, trial: 3, paid: 4, active: 5 };

export const PRODUCT_EVENT_STAGE = {
  "trial.started": "trial",
  "subscription.paid": "paid",
  "account.active": "active",
} as const satisfies Record<string, SalesStage>;
export type ProductEventType = keyof typeof PRODUCT_EVENT_STAGE;

export function isSalesStage(value: unknown): value is SalesStage {
  return typeof value === "string" && (SALES_STAGES as readonly string[]).includes(value);
}

export type StageDecision = { allowed: true } | { allowed: false; code: string; message: string };

export function decideStageMove(actor: StageActor, from: SalesStage, to: SalesStage, reason = ""): StageDecision {
  if (from === to) return { allowed: false, code: "SAME_STAGE", message: "The lead is already at that stage." };
  if (actor === "ai") {
    return AI_MOVES[from].includes(to)
      ? { allowed: true }
      : { allowed: false, code: "STAGE_NOT_ALLOWED", message: "The AI cannot make this stage change. A person can review it." };
  }
  if (actor === "product_event") {
    return RANK[to] > RANK[from]
      ? { allowed: true }
      : { allowed: false, code: "STAGE_NOT_FORWARD", message: "Product events never move a lead backwards." };
  }
  // A super admin may correct any stage with a reason, except setting paid or active, which only Stripe
  // confirmation through the product may do.
  if (to === "paid" || to === "active") {
    return { allowed: false, code: "STAGE_NEEDS_PRODUCT_EVENT", message: "Paid and active are set only by a signed event from the product." };
  }
  if (reason.trim().length < 3) return { allowed: false, code: "REASON_REQUIRED", message: "Give a reason for the stage change." };
  return { allowed: true };
}

/** Whether a stage sits earlier in the sales order than the one the lead is at. */
export const isEarlierStage = (stage: SalesStage, current: SalesStage): boolean => RANK[stage] < RANK[current];

/** The names the funnel view uses (the funnel event format). "screen" and "lost" are not funnel steps. */
export const FUNNEL_STAGE: Partial<Record<SalesStage, "qualified" | "demo_booked" | "trial" | "paid" | "active">> = {
  qualify: "qualified", demo: "demo_booked", trial: "trial", paid: "paid", active: "active",
};
