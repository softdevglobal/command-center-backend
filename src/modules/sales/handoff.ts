/**
 * The handoff state: where a lead is on the way from a first call to a live tenant. It sits beside the seven sales stages
 * (which the Trade board keeps using) and is forward-only. Who may set each state is fixed here, so no call tool can set a
 * state a call cannot know: the AI reaches "demo_booked" only through a confirmed booking, and everything past a booked demo
 * comes from a person or a signed event. Pure code.
 */
export const HANDOFF_STATES = [
  "none", "demo_agreed", "demo_booked", "demo_completed", "offer_accepted", "billing_verified", "provisioning", "shadow", "live", "manual_review", "closed",
] as const;
export type HandoffState = (typeof HANDOFF_STATES)[number];
export type HandoffActor = "ai" | "human" | "system" | "product_event";

const RANK: Readonly<Record<HandoffState, number>> = {
  none: 0, demo_agreed: 1, demo_booked: 2, demo_completed: 3, offer_accepted: 4, billing_verified: 5, provisioning: 6, shadow: 7, live: 8, manual_review: -1, closed: -1,
};

/** Which states each kind of actor may set. A person's own moves also need a reason. */
const MAY_SET: Readonly<Record<HandoffActor, readonly HandoffState[]>> = {
  ai: ["demo_agreed", "demo_booked"],
  human: ["demo_agreed", "offer_accepted", "manual_review", "closed"],
  system: ["demo_completed", "provisioning", "shadow", "manual_review"],
  product_event: ["billing_verified", "live"],
};

export const isHandoffState = (value: unknown): value is HandoffState => typeof value === "string" && (HANDOFF_STATES as readonly string[]).includes(value);

/** Once a person has accepted an offer, or anything later, the lead is a customer in the making: sales outreach stops. */
export const isConverted = (state: HandoffState): boolean => RANK[state] >= RANK.offer_accepted;

/** Manual review and closed also stop outreach, so nothing is dialled while a person works out what happened. */
export const stopsOutreach = (state: HandoffState): boolean => isConverted(state) || state === "manual_review" || state === "closed";

export type HandoffDecision = { allowed: true } | { allowed: false; code: string; message: string };

export function decideHandoffMove(actor: HandoffActor, from: HandoffState, to: HandoffState, reason = ""): HandoffDecision {
  if (from === to) return { allowed: false, code: "SAME_HANDOFF_STATE", message: "The lead is already in that handoff state." };
  if (from === "closed") return { allowed: false, code: "HANDOFF_CLOSED", message: "A closed lead cannot move." };
  if (!MAY_SET[actor].includes(to)) return { allowed: false, code: "HANDOFF_NOT_ALLOWED", message: "That handoff state cannot be set this way." };
  if (actor === "human" && reason.trim().length < 3) return { allowed: false, code: "REASON_REQUIRED", message: "Give a reason for the handoff change." };
  if (from === "manual_review") {
    return actor === "human" && to === "closed" ? { allowed: true } : { allowed: false, code: "IN_MANUAL_REVIEW", message: "This lead is in manual review. Only a person can close it." };
  }
  if (to === "manual_review" || to === "closed") return { allowed: true };
  return RANK[to] > RANK[from] ? { allowed: true } : { allowed: false, code: "HANDOFF_NOT_FORWARD", message: "The handoff state only moves forward." };
}
