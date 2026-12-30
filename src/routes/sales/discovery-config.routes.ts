import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { requireSuperAdminOrSetup } from "../../middleware/super-admin-or-setup.middleware.js";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";
import { salesConfig } from "../../modules/sales/config.js";
import { actorId } from "./call-scripts.routes.js";

const router = Router();
const questionSchema = z.object({
  need_id: z.string().trim().regex(/^need_[a-z0-9_-]{1,75}$/, "Use the lead evidence format, such as need_missed_calls."),
  prompt: z.string().trim().min(5).max(300),
  approved_demo_id: z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9_-]+$/),
}).strict();
const policySchema = z.object({
  permission_prompt: z.string().trim().min(8).max(300),
  max_questions: z.number().int().min(1).max(3),
  answer_customer_question_first: z.literal(true),
  stop_if_busy: z.literal(true),
  stop_if_driving: z.literal(true),
  stop_if_declined: z.literal(true),
}).strict();
const configSchema = z.object({
  profile_id: z.string().trim().min(2).max(80).regex(/^[A-Za-z0-9_-]+$/),
  fact_set_id: z.string().trim().min(2).max(80).regex(/^[A-Za-z0-9_-]+$/),
  policy_version: z.string().trim().regex(/^DISCOVERY-V[1-9][0-9]*$/),
  campaign: z.string().trim().min(2).max(80).regex(/^[A-Za-z0-9_-]+$/),
  policy: policySchema,
  questions: z.array(questionSchema).min(1).max(10),
}).strict().superRefine((value, context) => {
  const ids = value.questions.map(question => question.need_id);
  if (new Set(ids).size !== ids.length) context.addIssue({ code: z.ZodIssueCode.custom, path: ["questions"], message: "Each question needs a unique need ID." });
});
const draftSchema = z.object({
  config: configSchema,
  changeReason: z.string().trim().min(3).max(300),
  expectedUpdatedAt: z.string().datetime({ offset: true }).nullable(),
}).strict();

type ConfigInput = z.infer<typeof configSchema>;
type ConfigRow = ConfigInput & {
  id: string; tenant_id: string; version: number; state: "draft" | "published" | "archived";
  change_reason: string; created_by: string; updated_by: string; created_at: string; updated_at: string;
};

class DiscoveryError extends Error {
  constructor(readonly status: number, message: string, readonly code = "DISCOVERY_UNAVAILABLE") { super(message); }
}

function database() {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new DiscoveryError(503, "Discovery question bank storage is not configured.");
  return createSupabaseClient(url, key);
}

function tenantId() {
  const id = salesConfig().tenantId;
  if (!id) throw new DiscoveryError(503, "Sales tenant is not configured.");
  return id;
}

function configRow(value: unknown): ConfigRow {
  return value as ConfigRow;
}

function publishedConfig(row: ConfigRow | null) {
  return row ? {
    profile_id: row.profile_id,
    fact_set_id: row.fact_set_id,
    policy_version: row.policy_version,
    campaign: row.campaign,
    version: row.version,
  } : null;
}

function parseConfig(raw: unknown): ConfigInput {
  const parsed = configSchema.safeParse(raw);
  if (!parsed.success) throw new DiscoveryError(400, parsed.error.issues[0]?.message ?? "Check the discovery policy and questions.", "INVALID_DISCOVERY_CONFIG");
  const available = new Set<string>(salesConfig().verifiedRoutes);
  const unavailable = parsed.data.questions.find(question => !available.has(question.approved_demo_id));
  if (unavailable) throw new DiscoveryError(400, `Demo route ${unavailable.approved_demo_id} is not currently approved and verified for Trade.`, "DEMO_ROUTE_NOT_APPROVED");
  return parsed.data;
}

function mapRpcError(error: { message?: string } | null): never {
  const message = error?.message ?? "Discovery configuration could not be saved.";
  if (message.includes("DISCOVERY_VERSION_CONFLICT")) throw new DiscoveryError(409, "Someone else changed this discovery draft. Reload it before saving.", "DISCOVERY_VERSION_CONFLICT");
  if (message.includes("DISCOVERY_NO_DRAFT")) throw new DiscoveryError(409, "Save a discovery draft before publishing.", "DISCOVERY_NO_DRAFT");
  if (message.includes("DISCOVERY_NOT_FOUND")) throw new DiscoveryError(404, "That earlier discovery version is no longer available.", "DISCOVERY_NOT_FOUND");
  throw new DiscoveryError(503, "Discovery question bank storage is unavailable. Check that scripts/screens_sales_discovery_question_bank.sql has been applied.");
}

async function handle(res: Response, run: () => Promise<unknown>) {
  try { res.json(await run()); }
  catch (error) {
    if (error instanceof DiscoveryError) { res.status(error.status).json({ error: error.message, code: error.code }); return; }
    console.error("[sales-discovery] Request failed", error instanceof Error ? error.name : "unknown");
    res.status(503).json({ error: "Discovery question bank is unavailable. Check that its database migration has been applied." });
  }
}

router.use(requireSuperAdminOrSetup, (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  if (!actorId(res)) { res.status(403).json({ error: "Sign in as a super admin to edit discovery questions." }); return; }
  next();
});

router.get("/", (_req, res) => handle(res, async () => {
  const { data, error } = await database().from("sales_discovery_configurations").select("*")
    .eq("tenant_id", tenantId()).order("version", { ascending: false }).limit(100);
  if (error) throw new DiscoveryError(503, "Discovery question bank storage is unavailable. Check that its database migration has been applied.");
  const rows = ((data ?? []) as unknown[]).map(configRow);
  return { campaigns: [...new Set(rows.map(row => row.campaign))], configs: rows, available_demo_ids: [...salesConfig().verifiedRoutes] };
}));

router.post("/preview", (req, res) => handle(res, () => {
  const value = parseConfig(req.body);
  const stopWhen = [value.policy.stop_if_busy && "the prospect is busy", value.policy.stop_if_driving && "the prospect is driving", value.policy.stop_if_declined && "the prospect declines"].filter(Boolean);
  return Promise.resolve({
    problems: [],
    publishedConfig: { profile_id: value.profile_id, fact_set_id: value.fact_set_id, policy_version: value.policy_version, campaign: value.campaign, version: 0 },
    preview: {
      permission_prompt: value.policy.permission_prompt,
      answer_customer_question_first: value.policy.answer_customer_question_first,
      maximum_questions: value.policy.max_questions,
      stop_when: stopWhen,
      question_bank: value.questions,
    },
  });
}));

router.put("/draft", (req, res) => handle(res, async () => {
  const parsed = draftSchema.safeParse(req.body);
  if (!parsed.success) throw new DiscoveryError(400, parsed.error.issues[0]?.message ?? "Check the discovery policy and questions.", "INVALID_DISCOVERY_CONFIG");
  const config = parseConfig(parsed.data.config);
  const actor = actorId(res);
  if (!actor) throw new DiscoveryError(403, "Sign in as a super admin to edit discovery questions.", "FORBIDDEN");
  const input = parsed.data;
  const { data, error } = await database().rpc("save_sales_discovery_config_draft", {
    p_tenant: tenantId(), p_profile_id: config.profile_id, p_fact_set_id: config.fact_set_id,
    p_policy_version: config.policy_version, p_campaign: config.campaign, p_policy: config.policy,
    p_questions: config.questions, p_reason: input.changeReason, p_actor: actor, p_expected: input.expectedUpdatedAt,
  });
  if (error) mapRpcError(error);
  return { draft: Array.isArray(data) ? data[0] : data };
}));

router.delete("/draft", (req, res) => handle(res, async () => {
  const parsed = z.object({ campaign: z.string().trim().min(2).max(80).regex(/^[A-Za-z0-9_-]+$/) }).strict().safeParse(req.body);
  if (!parsed.success) throw new DiscoveryError(400, "Choose a campaign before discarding its draft.", "INVALID_DISCOVERY_CONFIG");
  const { data, error } = await database().from("sales_discovery_configurations").delete()
    .eq("tenant_id", tenantId()).eq("campaign", parsed.data.campaign).eq("state", "draft").select("id");
  if (error) throw new DiscoveryError(503, "Discovery question bank storage is unavailable.");
  return { discarded: Boolean(data?.length) };
}));

router.post("/publish", (req, res) => handle(res, async () => {
  const parsed = z.object({ campaign: z.string().trim().min(2).max(80).regex(/^[A-Za-z0-9_-]+$/) }).strict().safeParse(req.body);
  if (!parsed.success) throw new DiscoveryError(400, "Choose a campaign before publishing.", "INVALID_DISCOVERY_CONFIG");
  const actor = actorId(res);
  if (!actor) throw new DiscoveryError(403, "Sign in as a super admin to publish discovery questions.", "FORBIDDEN");
  const { data, error } = await database().rpc("publish_sales_discovery_config", { p_tenant: tenantId(), p_campaign: parsed.data.campaign, p_actor: actor });
  if (error) mapRpcError(error);
  const row = configRow(Array.isArray(data) ? data[0] : data);
  return { published: row, publishedConfig: publishedConfig(row) };
}));

router.post("/rollback", (req, res) => handle(res, async () => {
  const parsed = z.object({ campaign: z.string().trim().min(2).max(80).regex(/^[A-Za-z0-9_-]+$/), version: z.number().int().positive() }).strict().safeParse(req.body);
  if (!parsed.success) throw new DiscoveryError(400, "Choose an earlier discovery version.", "INVALID_DISCOVERY_CONFIG");
  const actor = actorId(res);
  if (!actor) throw new DiscoveryError(403, "Sign in as a super admin to restore discovery questions.", "FORBIDDEN");
  const { data, error } = await database().rpc("rollback_sales_discovery_config", { p_tenant: tenantId(), p_campaign: parsed.data.campaign, p_version: parsed.data.version, p_actor: actor });
  if (error) mapRpcError(error);
  const row = configRow(Array.isArray(data) ? data[0] : data);
  return { published: row, publishedConfig: publishedConfig(row) };
}));

export default router;
