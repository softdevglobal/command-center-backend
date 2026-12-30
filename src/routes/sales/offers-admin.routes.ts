import { Router, type Request, type Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";
import { authorizeTradeSuperAdmin } from "../../modules/sales/trade-auth.js";
import { SalesError } from "../../modules/sales/errors.js";
import { salesConfig } from "../../modules/sales/config.js";

type OfferRow = {
  offer_id: string;
  description: string;
  eligibility: string;
  use_limit: number;
  expires_at: string;
  approved: boolean;
  approved_by: string | null;
  approved_at: string | null;
  created_at: string;
};

type OfferView = {
  offerId: string;
  description: string;
  eligibility: "new_business";
  limit: number;
  expiresAt: string;
  approved: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  useCount: number;
};

const OFFER_ID = /^[A-Za-z0-9_-]{1,80}$/;
const MAX_USE_LIMIT = 2_147_483_647;
let cachedClient: SupabaseClient | null = null;

function database(): SupabaseClient {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new SalesError(503, "OFFER_STORAGE_NOT_CONFIGURED", "Offer storage is not configured on this Command Center.");
  if (!cachedClient) cachedClient = createSupabaseClient(url, key);
  return cachedClient;
}

function tenantId(): string {
  const config = salesConfig();
  if (!config.enabled) throw new SalesError(503, "SALES_DISABLED", "Trade Sales is turned off on this Command Center.");
  if (!config.tenantId) throw new SalesError(503, "NOT_CONFIGURED", "Trade Sales tenant is not configured on this Command Center.");
  return config.tenantId;
}

function commercialOwnerUid(): string {
  return process.env.AI_SALES_COMMERCIAL_OWNER_UID?.trim() ?? "";
}

function asOffer(row: OfferRow, useCount = 0): OfferView {
  return {
    offerId: row.offer_id,
    description: row.description,
    eligibility: "new_business",
    limit: Number(row.use_limit),
    expiresAt: row.expires_at,
    approved: row.approved === true,
    approvedBy: row.approved_by ?? null,
    approvedAt: row.approved_at ?? null,
    createdAt: row.created_at,
    useCount,
  };
}

async function offerUseCounts(scope: string): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await database()
      .from("sales_offer_redemptions")
      .select("offer_id,lead_id")
      .eq("tenant_id", scope)
      .order("offer_id")
      .order("lead_id")
      .range(from, from + 999);
    if (error) throw new SalesError(503, "OFFER_STORAGE_UNAVAILABLE", "Offer use counts could not be loaded. Apply the Sales offers database migration and retry.");
    const rows = (data ?? []) as { offer_id: string }[];
    for (const row of rows) counts.set(row.offer_id, (counts.get(row.offer_id) ?? 0) + 1);
    if (rows.length < 1000) return counts;
  }
}

async function listOffers(scope: string): Promise<OfferView[]> {
  const { data, error } = await database()
    .from("sales_offers")
    .select("offer_id,description,eligibility,use_limit,expires_at,approved,approved_by,approved_at,created_at")
    .eq("tenant_id", scope)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new SalesError(503, "OFFER_STORAGE_UNAVAILABLE", "Offers could not be loaded. Apply the Sales offers database migration and retry.");
  const counts = await offerUseCounts(scope);
  return ((data ?? []) as OfferRow[]).map(row => asOffer(row, counts.get(row.offer_id) ?? 0));
}

function bodyRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function validateOfferInput(value: unknown): { offerId: string; description: string; limit: number; expiresAt: string } {
  const body = bodyRecord(value);
  const offerId = typeof body.offerId === "string" ? body.offerId.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const limit = body.limit;
  const expiryMillis = typeof body.expiresAt === "string" ? Date.parse(body.expiresAt) : Number.NaN;
  if (!OFFER_ID.test(offerId)) throw new SalesError(400, "INVALID_OFFER_ID", "Offer ID must be 1 to 80 letters, numbers, underscores or hyphens.");
  if (description.length < 1 || description.length > 300 || /[\r\n<>]/.test(description)) throw new SalesError(400, "INVALID_OFFER_DESCRIPTION", "Offer wording must be 1 to 300 plain-text characters on one line.");
  if (body.eligibility !== "new_business") throw new SalesError(400, "INVALID_OFFER_ELIGIBILITY", "Only new-business eligibility is supported right now.");
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 0 || limit > MAX_USE_LIMIT) throw new SalesError(400, "INVALID_OFFER_LIMIT", "Offer usage limit must be a whole number from 0 to 2,147,483,647.");
  if (!Number.isFinite(expiryMillis) || expiryMillis <= Date.now()) throw new SalesError(400, "INVALID_OFFER_EXPIRY", "Offer expiry must be a valid future date and time.");
  return { offerId, description, limit: Number(limit), expiresAt: new Date(expiryMillis).toISOString() };
}

function safeError(res: Response, error: unknown) {
  if (error instanceof SalesError) {
    res.status(error.status).json({ error: error.message, code: error.code });
    return;
  }
  console.error("[sales] Offer admin request failed", { reason: error instanceof Error ? error.name : "unknown" });
  res.status(503).json({ error: "Offers are unavailable right now. Try again in a moment.", code: "OFFER_STORAGE_UNAVAILABLE" });
}

const router = Router();
router.use(async (req, res, next) => {
  try {
    const config = salesConfig();
    if (!config.enabled) { res.status(503).json({ error: "Trade Sales is turned off on this Command Center.", code: "SALES_DISABLED" }); return; }
    const auth = await authorizeTradeSuperAdmin(req);
    if (!auth.ok) { res.status(auth.status).json({ error: auth.error }); return; }
    res.locals.salesOfferActorUid = auth.actor.uid;
    next();
  } catch {
    res.status(503).json({ error: "Could not verify Trade super-admin access. Try again.", code: "TRADE_AUTH_UNAVAILABLE" });
  }
});

router.get("/", async (_req, res) => {
  try {
    const scope = tenantId();
    const offers = await listOffers(scope);
    const owner = commercialOwnerUid();
    res.setHeader("Cache-Control", "no-store");
    res.json({ offers, canApprove: Boolean(owner) && res.locals.salesOfferActorUid === owner, approvalConfigured: Boolean(owner) });
  } catch (error) { safeError(res, error); }
});

router.post("/", async (req, res) => {
  try {
    const scope = tenantId();
    const input = validateOfferInput(req.body);
    const { data, error } = await database().from("sales_offers").insert({
      tenant_id: scope,
      offer_id: input.offerId,
      description: input.description,
      eligibility: "new_business",
      use_limit: input.limit,
      expires_at: input.expiresAt,
      approved: false,
      approved_by: null,
      approved_at: null,
    }).select("offer_id,description,eligibility,use_limit,expires_at,approved,approved_by,approved_at,created_at").single();
    if (error?.code === "23505") throw new SalesError(409, "OFFER_ID_EXISTS", "That offer ID already exists. Choose a different ID.");
    if (error || !data) throw new SalesError(503, "OFFER_STORAGE_UNAVAILABLE", "The offer could not be saved. Check the Sales offers database migration and retry.");
    const owner = commercialOwnerUid();
    res.setHeader("Cache-Control", "no-store");
    res.status(201).json({ offer: asOffer(data as OfferRow), canApprove: Boolean(owner) && res.locals.salesOfferActorUid === owner, approvalConfigured: Boolean(owner) });
  } catch (error) { safeError(res, error); }
});

router.post("/:offerId/approve", async (req, res) => {
  try {
    const scope = tenantId();
    const offerId = String(req.params.offerId ?? "");
    if (!OFFER_ID.test(offerId)) throw new SalesError(400, "INVALID_OFFER_ID", "Offer ID is invalid.");
    const owner = commercialOwnerUid();
    if (!owner) throw new SalesError(503, "OFFER_APPROVER_NOT_CONFIGURED", "The commercial owner is not configured on this Command Center.");
    const actorUid = String(res.locals.salesOfferActorUid ?? "");
    if (actorUid !== owner) throw new SalesError(403, "COMMERCIAL_OWNER_REQUIRED", "Only the configured commercial owner can approve offers.");

    const existing = await database().from("sales_offers").select("offer_id,description,eligibility,use_limit,expires_at,approved,approved_by,approved_at,created_at")
      .eq("tenant_id", scope).eq("offer_id", offerId).maybeSingle();
    if (existing.error) throw new SalesError(503, "OFFER_STORAGE_UNAVAILABLE", "The offer could not be checked. Try again.");
    if (!existing.data) throw new SalesError(404, "OFFER_NOT_FOUND", "Offer was not found.");
    const row = existing.data as OfferRow;
    if (row.approved) {
      const counts = await offerUseCounts(scope);
      res.setHeader("Cache-Control", "no-store");
      res.json({ offer: asOffer(row, counts.get(offerId) ?? 0), canApprove: true, approvalConfigured: true });
      return;
    }
    if (Date.parse(row.expires_at) <= Date.now()) throw new SalesError(409, "OFFER_EXPIRED", "An expired offer cannot be approved.");

    const approvedAt = new Date().toISOString();
    const updated = await database().from("sales_offers").update({ approved: true, approved_by: actorUid, approved_at: approvedAt })
      .eq("tenant_id", scope).eq("offer_id", offerId).eq("approved", false).gt("expires_at", approvedAt)
      .select("offer_id,description,eligibility,use_limit,expires_at,approved,approved_by,approved_at,created_at").maybeSingle();
    if (updated.error) throw new SalesError(503, "OFFER_STORAGE_UNAVAILABLE", "The offer could not be approved. Try again.");
    if (!updated.data) throw new SalesError(409, "OFFER_STATE_CHANGED", "The offer changed before approval. Refresh the list and try again.");
    const counts = await offerUseCounts(scope);
    res.setHeader("Cache-Control", "no-store");
    res.json({ offer: asOffer(updated.data as OfferRow, counts.get(offerId) ?? 0), canApprove: true, approvalConfigured: true });
  } catch (error) { safeError(res, error); }
});

export default router;
