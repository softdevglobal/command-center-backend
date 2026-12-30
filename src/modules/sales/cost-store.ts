/** Cost records in Supabase (scripts/engine_add-sales-costs.sql). */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";
import type { CostRow, CostStore } from "./costs.js";

type Row = Record<string, unknown>;
const amount = (value: unknown) => (value === null || value === undefined ? null : Number(value));

function database(): SupabaseClient {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new Error("Cost storage is not configured.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function createSupabaseCostStore(client: () => SupabaseClient = database): CostStore {
  return {
    async save(row) {
      const result = await client().from("sales_costs").upsert({
        tenant_id: row.tenantId, action_id: row.actionId, talk_seconds: row.talkSeconds, input_tokens: row.inputTokens, output_tokens: row.outputTokens,
        model_cost: row.modelCost, voice_cost: row.voiceCost, phone_cost: row.phoneCost, recorded_at: row.recordedAt,
      }, { onConflict: "tenant_id,action_id" });
      if (result.error) throw new Error("The cost could not be saved.");
    },
    async list(tenantId, from) {
      // Read in pages: a cut-off list would add up to too little.
      const all: CostRow[] = [];
      for (let start = 0; ; start += 1000) {
        const result = await client().from("sales_costs").select("*").eq("tenant_id", tenantId).gte("recorded_at", from).order("action_id").range(start, start + 999);
        if (result.error) throw new Error("Costs could not be read.");
        const rows = (result.data ?? []) as Row[];
        all.push(...rows.map(row => ({
          tenantId: String(row.tenant_id), actionId: String(row.action_id), talkSeconds: amount(row.talk_seconds), inputTokens: amount(row.input_tokens),
          outputTokens: amount(row.output_tokens), modelCost: amount(row.model_cost), voiceCost: amount(row.voice_cost), phoneCost: amount(row.phone_cost), recordedAt: String(row.recorded_at),
        })));
        if (rows.length < 1000) return all;
      }
    },
  };
}
