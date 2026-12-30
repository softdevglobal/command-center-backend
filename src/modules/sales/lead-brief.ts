import { z } from "zod";
import {
  createSupabaseClient,
  getSupabaseProjectUrl,
  getSupabaseServiceRoleKey,
} from "../../db/supabase/supabase.client.js";
import { cleanMemoryText, redactSensitive } from "./lead-memory.js";
import { SalesError, notFound, versionConflict } from "./errors.js";

const leadIdSchema = z.string().regex(/^[a-f0-9]{64}$/);

export const leadEvidenceSchema = z.object({
  need_id: z.string().trim().min(1).max(80).regex(/^need_[A-Za-z0-9_-]+$/),
  status: z.enum(["CONFIRMED", "INFERRED", "UNKNOWN", "DISPUTED"]),
  source: z.enum(["call", "staff", "company_record", "public_business_info", "other"]),
  conversation_id: z.string().trim().min(1).max(128).nullable(),
  timestamp: z.string().datetime({ offset: true }),
  confirmed_by: z.enum(["prospect", "staff"]).nullable(),
  pain: z.string().trim().min(1).max(300),
  approved_demo_id: z.string().trim().min(1).max(80).nullable(),
}).strict().superRefine((value, context) => {
  if (value.status === "CONFIRMED" && !value.confirmed_by) {
    context.addIssue({ code: "custom", path: ["confirmed_by"], message: "A confirmed need must say who confirmed it." });
  }
  if (value.status !== "CONFIRMED" && value.confirmed_by !== null) {
    context.addIssue({ code: "custom", path: ["confirmed_by"], message: "Only a confirmed need can have a confirmer." });
  }
});

const saveInputSchema = z.object({
  expectedVersion: z.number().int().min(1),
  leadEvidence: leadEvidenceSchema,
}).strict();

export type LeadEvidence = z.infer<typeof leadEvidenceSchema>;
export type LeadBrief = { leadId: string; version: number; leadEvidence: LeadEvidence | null };

type Row = Record<string, unknown>;

function database() {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new SalesError(503, "LEAD_BRIEF_STORAGE_UNAVAILABLE", "Lead brief storage is not configured.");
  return createSupabaseClient(url, key);
}

function object(value: unknown): Row {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
}

function storedEvidence(value: unknown): LeadEvidence | null {
  if (value === null || value === undefined) return null;
  const parsed = leadEvidenceSchema.safeParse(value);
  if (!parsed.success) throw new SalesError(503, "LEAD_BRIEF_INVALID", "The saved lead brief needs staff review before it can be shown.");
  return parsed.data;
}

export async function getLeadBrief(tenantId: string, leadId: string): Promise<{ brief: LeadBrief }> {
  if (!leadIdSchema.safeParse(leadId).success) throw notFound("Lead");
  const { data, error } = await database().from("sales_pipeline_leads")
    .select("id,version,qualification")
    .eq("tenant_id", tenantId).eq("product", "trade").eq("id", leadId).is("deleted_at", null)
    .maybeSingle();
  if (error) throw new SalesError(503, "LEAD_BRIEF_READ_FAILED", "Could not load this lead brief.");
  if (!data) throw notFound("Lead");
  const row = data as Row;
  return {
    brief: {
      leadId,
      version: Number(row.version),
      leadEvidence: storedEvidence(object(row.qualification).leadEvidence),
    },
  };
}

export async function saveLeadBrief(
  tenantId: string,
  leadId: string,
  raw: unknown,
  actorId: string,
): Promise<{ brief: LeadBrief }> {
  if (!leadIdSchema.safeParse(leadId).success) throw notFound("Lead");
  const parsed = saveInputSchema.safeParse(raw);
  if (!parsed.success) throw new SalesError(400, "INVALID_LEAD_BRIEF", "Check the need, evidence source, time, and confirmation status.");

  const input = parsed.data;
  const pain = cleanMemoryText(redactSensitive(input.leadEvidence.pain), 300);
  if (!pain) throw new SalesError(400, "INVALID_LEAD_BRIEF", "Write a brief need without passwords, card details, contact details, or long numbers.");
  const leadEvidence: LeadEvidence = { ...input.leadEvidence, pain };

  const { data, error } = await database().rpc("update_trade_sales_lead_evidence", {
    p_tenant_id: tenantId,
    p_lead_id: leadId,
    p_expected_version: input.expectedVersion,
    p_evidence: leadEvidence,
    p_actor_id: actorId,
    p_updated_at: new Date().toISOString(),
  });
  if (error) {
    if (error.message.includes("LEAD_NOT_FOUND")) throw notFound("Lead");
    if (error.message.includes("LEAD_VERSION_CONFLICT")) throw versionConflict();
    throw new SalesError(503, "LEAD_BRIEF_SAVE_FAILED", "Could not save the lead brief. Refresh the lead and try again.");
  }

  const saved = (Array.isArray(data) ? data[0] : data) as Row | null;
  if (!saved) throw versionConflict();
  return {
    brief: {
      leadId,
      version: Number(saved.version),
      leadEvidence: storedEvidence(saved.evidence),
    },
  };
}
