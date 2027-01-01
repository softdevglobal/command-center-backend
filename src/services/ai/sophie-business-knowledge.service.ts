import { z } from "zod";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";

export function businessNameKey(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date like 2026-12-31.").refine(value => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, "Enter a valid expiry date.");

export const businessKnowledgeSchema = z.object({
  scope: z.enum(["bms_pros", "business"]),
  product: z.enum(["all", "black", "pink", "trade"]),
  businessName: z.string().trim().max(180).default(""),
  title: z.string().trim().min(3).max(200),
  content: z.string().trim().min(3).max(12000),
  source: z.string().trim().max(500).default(""),
  owner: z.string().trim().max(180).default(""),
  expiresAt: dateOnly.nullable().default(null),
  published: z.boolean(),
}).strict().superRefine((value, context) => {
  if (value.scope === "business" && businessNameKey(value.businessName).length < 3) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["businessName"], message: "Enter the full business name." });
  }
  if (value.published && value.scope === "bms_pros" && ["all", "trade"].includes(value.product)) {
    if (value.source.length < 3) context.addIssue({ code: z.ZodIssueCode.custom, path: ["source"], message: "Add a source before publishing this Trade information." });
    if (value.owner.length < 2) context.addIssue({ code: z.ZodIssueCode.custom, path: ["owner"], message: "Add an owner before publishing this Trade information." });
  }
  if (value.expiresAt && value.expiresAt < new Date().toISOString().slice(0, 10)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["expiresAt"], message: "That expiry date has passed; expired information is deleted automatically." });
  }
});

export type BusinessKnowledgeInput = z.infer<typeof businessKnowledgeSchema>;
export const knowledgeSearchSchema = z.object({
  scope: z.enum(["bms_pros", "business"]),
  product: z.enum(["all", "black", "pink", "trade"]).default("all"),
  businessName: z.string().trim().max(180).default(""),
  branchName: z.string().trim().max(180).default(""),
  query: z.string().trim().max(300).default(""),
});

function database() {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new Error("Business information storage is not configured.");
  return createSupabaseClient(url, key);
}

const publicColumns = "id,scope,product,business_name,title,content,fact_source,fact_owner,fact_expires_at,published,updated_at";

export async function listBusinessKnowledge() {
  const result = await database().from("sophie_business_knowledge").select(publicColumns).order("updated_at", { ascending: false }).limit(500);
  if (result.error) throw new Error("Could not load business information. Run the Sophie business knowledge migration.");
  return result.data ?? [];
}

export async function saveBusinessKnowledge(id: string, input: BusinessKnowledgeInput, actorId: string) {
  const businessName = input.scope === "business" ? input.businessName : "";
  const result = await database().from("sophie_business_knowledge").upsert({
    id, scope: input.scope, product: input.product, business_name: businessName,
    business_key: businessNameKey(businessName), title: input.title, content: input.content,
    fact_source: input.source, fact_owner: input.owner, fact_expires_at: input.expiresAt,
    published: input.published, updated_by: actorId, updated_at: new Date().toISOString(),
  }, { onConflict: "id" }).select(publicColumns).single();
  if (result.error) throw new Error("Could not save business information.");
  return result.data;
}

/** Also removes the entry's search passages and version history (both cascade). False when there was no such entry. */
export async function deleteBusinessKnowledge(id: string): Promise<boolean> {
  const { count, error } = await database().from("sophie_business_knowledge").delete({ count: "exact" }).eq("id", id);
  if (error) throw new Error("Could not delete business information.");
  return Boolean(count);
}

export async function searchBusinessKnowledge(raw: unknown) {
  const input = knowledgeSearchSchema.parse(raw);
  if (input.scope === "business" && businessNameKey(input.businessName).length < 3) {
    return { status: "clarification_required", information: [], message: "Ask the customer for the full business name before searching individual business information." };
  }
  let query = database().from("sophie_business_knowledge")
    .select("id,scope,product,business_name,title,content,updated_at")
    .eq("published", true).eq("scope", input.scope);
  // Null means the admin chose to keep this entry forever; dated entries stop being answer sources after expiry.
  query = query.or(`fact_expires_at.is.null,fact_expires_at.gte.${new Date().toISOString().slice(0, 10)}`);
  if (input.scope === "business") query = query.eq("business_key", businessNameKey(input.businessName));
  if (input.product !== "all") query = query.in("product", ["all", input.product]);
  if (input.query) query = query.textSearch("search_document", input.query, { type: "websearch", config: "english" });
  const result = await query.order("updated_at", { ascending: false }).limit(8);
  if (result.error) throw new Error("Published business information is unavailable. Do not invent facts.");
  return {
    status: result.data?.length ? "found" : "not_found",
    information: result.data ?? [],
    message: "Only these published entries are approved for customer replies. An empty query browses entries in the selected scope; use that if keyword search finds nothing. Never mix facts from different businesses or products.",
  };
}
