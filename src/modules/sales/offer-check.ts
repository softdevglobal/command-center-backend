/**
 * The offer check (G07-A). Tinara may mention an offer only when the server finds it approved, unexpired, this tenant's
 * and meant for this lead. Anything that cannot be proved is refused with OFFER_NOT_AUTHORISED.
 */
import type { SalesStage } from "./stages.js";

export const OFFER_REFUSED = "OFFER_NOT_AUTHORISED";

/** The shared offer format (docs/Sales-Agent-Tasks.md). `limit` is the total number of times it may be used. */
export type Offer = {
  offerId: string; tenantId: string; description: string; eligibility: string;
  limit: number; expiresAt: string; approved: boolean;
};

/** One accepted offer. A lead has at most one, so offers can not be combined. */
export type OfferRedemption = { tenantId: string; leadId: string; offerId: string; callId: string; acceptedAt: string };

export type ClaimResult = "claimed" | "already" | "combined" | "limit" | "refused";

export interface OfferStore {
  list(tenantId: string): Promise<Offer[]>;
  redemptions(tenantId: string): Promise<OfferRedemption[]>;
  /** Takes one use in a single step, so two calls at once can not pass the limit or give one lead two offers. */
  claim(redemption: OfferRedemption): Promise<ClaimResult>;
}

/** Who each eligibility rule covers. A rule not listed here covers nobody. */
const ELIGIBLE: Record<string, (lead: { stage: SalesStage }) => boolean> = {
  new_business: lead => lead.stage !== "trial" && lead.stage !== "paid" && lead.stage !== "active",
};

/** Why an offer may not be given to this lead, or null when it may. The reason is for the audit record, never for the call. */
export function offerProblem(offer: Offer, input: { tenantId: string; leadId: string; stage: SalesStage; now: Date; used: OfferRedemption[] }): string | null {
  if (offer.tenantId !== input.tenantId) return "tenant";
  if (offer.approved !== true) return "unapproved";
  // A date that can not be read is treated as expired.
  if (!(Date.parse(offer.expiresAt) > input.now.getTime())) return "expired";
  if (!offer.description.trim()) return "no_description";
  if (!Object.hasOwn(ELIGIBLE, offer.eligibility) || !ELIGIBLE[offer.eligibility]!(input)) return "ineligible";
  const own = input.used.find(item => item.leadId === input.leadId);
  if (own) return own.offerId === offer.offerId ? "already_applied" : "combined";
  const uses = input.used.filter(item => item.offerId === offer.offerId).length;
  if (!(Number.isInteger(offer.limit) && uses < offer.limit)) return "limit";
  return null;
}

/** Wording that promises a deal without naming an amount, such as "20% off" or "first month free". A free trial is a plan fact, not an offer. */
const OFFER_WORDING = /\d\s?(?:%|per ?cent)\s*(?:off|discount)|\bhalf[\s-]price\b|\b(?:month|week|year)s?\s+(?:for\s+)?free\b|\bfree\s+(?:month|week|year|setup)s?\b|\b(?:promo|coupon|discount)\s+code\b|\bspecial offer\b|\bsave\s+\d{1,3}\s?(?:%|per ?cent)|\bdiscount of\s+\d|\bfree for\s+(?:(?:\d+|a|one|two|three|six)\s+)?(?:month|week|year)s?\b|\bwaiv(?:e|ed|ing)\b[^.]{0,30}\bfees?\b/i;

export const mentionsOffer = (text: string): boolean => OFFER_WORDING.test(text);
