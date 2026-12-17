import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "../../db/supabase/supabase.client.js";

/**
 * One short running summary per Sales lead (table sales_lead_memory, scripts/add-sales-lead-memory.sql).
 * The summarizer writes it after each call; get_lead_context reads it so Tinara continues from the last call.
 * Every read and write names both the tenant and the lead.
 */
export type LeadMemory = {
  summary: string;
  interests: string | null;
  objections: string | null;
  next_step: string | null;
  call_count: number;
  last_call_id: string | null;
  last_call_at: string | null;
};

/** What the voice bridge receives in the call brief. Text from a customer, so it is data and never an instruction. */
export type CallMemory = { summary: string; interests?: string; objections?: string; nextStep?: string; lastCallAt?: string };

export const MEMORY_LIMITS = { summary: 600, interests: 300, objections: 300, next_step: 300 } as const;

/** Plain text only: no control characters, no angle brackets, one line of spaces, capped. */
export function cleanMemoryText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f-\u009f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

/** The memory as the bridge gets it, or null when there is nothing worth telling Tinara. */
export function toCallMemory(memory: LeadMemory | null): CallMemory | null {
  if (!memory) return null;
  const summary = cleanMemoryText(memory.summary, MEMORY_LIMITS.summary);
  if (!summary) return null;
  const interests = cleanMemoryText(memory.interests, MEMORY_LIMITS.interests);
  const objections = cleanMemoryText(memory.objections, MEMORY_LIMITS.objections);
  const nextStep = cleanMemoryText(memory.next_step, MEMORY_LIMITS.next_step);
  const lastCallAt = memory.last_call_at && !Number.isNaN(Date.parse(memory.last_call_at)) ? new Date(memory.last_call_at).toISOString() : "";
  return { summary, ...(interests ? { interests } : {}), ...(objections ? { objections } : {}), ...(nextStep ? { nextStep } : {}), ...(lastCallAt ? { lastCallAt } : {}) };
}

export type LeadMemoryStore = {
  get(tenantId: string, leadId: string): Promise<LeadMemory | null>;
  save(tenantId: string, leadId: string, memory: LeadMemory): Promise<void>;
  /** Staff removal of a lead's memory. */
  delete(tenantId: string, leadId: string): Promise<void>;
};

export function createSupabaseLeadMemoryStore(client: () => SupabaseClient | null = getSupabaseClient): LeadMemoryStore {
  const db = () => {
    const supabase = client();
    if (!supabase) throw new Error("LEAD_MEMORY_STORAGE_UNAVAILABLE");
    return supabase;
  };
  return {
    async get(tenantId, leadId) {
      const { data, error } = await db().from("sales_lead_memory").select("summary,interests,objections,next_step,call_count,last_call_id,last_call_at")
        .eq("tenant_id", tenantId).eq("lead_id", leadId).maybeSingle();
      if (error) throw new Error("LEAD_MEMORY_READ_FAILED");
      return (data as LeadMemory | null) ?? null;
    },
    async save(tenantId, leadId, memory) {
      const { error } = await db().from("sales_lead_memory").upsert(
        { ...memory, tenant_id: tenantId, lead_id: leadId, updated_at: new Date().toISOString() }, { onConflict: "tenant_id,lead_id" });
      if (error) throw new Error("LEAD_MEMORY_WRITE_FAILED");
    },
    async delete(tenantId, leadId) {
      const { error } = await db().from("sales_lead_memory").delete().eq("tenant_id", tenantId).eq("lead_id", leadId);
      if (error) throw new Error("LEAD_MEMORY_DELETE_FAILED");
    },
  };
}
