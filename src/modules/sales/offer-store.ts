/** Offers and their use, in Supabase (scripts/engine_add-sales-offers.sql). Any failed read throws, so nothing is offered. */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";
import type { ClaimResult, Offer, OfferRedemption, OfferStore } from "./offer-check.js";

type Row = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" ? value : "");
const CLAIMS: readonly ClaimResult[] = ["claimed", "already", "combined", "limit", "refused"];

function database(): SupabaseClient {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new Error("Offer storage is not configured.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function createSupabaseOfferStore(client: () => SupabaseClient = database): OfferStore {
  return {
    async list(tenantId) {
      const result = await client().from("sales_offers").select("*").eq("tenant_id", tenantId).order("expires_at").limit(200);
      if (result.error) throw new Error("Offers could not be read.");
      return ((result.data ?? []) as Row[]).map((row): Offer => ({
        offerId: str(row.offer_id), tenantId: str(row.tenant_id), description: str(row.description), eligibility: str(row.eligibility),
        limit: Number(row.use_limit), expiresAt: str(row.expires_at), approved: row.approved === true,
      }));
    },
    async redemptions(tenantId) {
      // Read in pages: a cut-off list would count too few uses.
      const all: OfferRedemption[] = [];
      for (let from = 0; ; from += 1000) {
        const result = await client().from("sales_offer_redemptions").select("*").eq("tenant_id", tenantId).order("lead_id").range(from, from + 999);
        if (result.error) throw new Error("Offer uses could not be read.");
        const rows = (result.data ?? []) as Row[];
        all.push(...rows.map(row => ({ tenantId: str(row.tenant_id), leadId: str(row.lead_id), offerId: str(row.offer_id), callId: str(row.call_id), acceptedAt: str(row.accepted_at) })));
        if (rows.length < 1000) return all;
      }
    },
    async claim(redemption) {
      const result = await client().rpc("claim_sales_offer", {
        p_tenant_id: redemption.tenantId, p_offer_id: redemption.offerId, p_lead_id: redemption.leadId,
        p_call_id: redemption.callId, p_accepted_at: redemption.acceptedAt,
      });
      const value = result.data as ClaimResult;
      if (result.error || !CLAIMS.includes(value)) throw new Error("The offer could not be claimed.");
      return value;
    },
  };
}
