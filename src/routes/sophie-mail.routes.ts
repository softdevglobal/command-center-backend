import { Router } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getSuperAdminRoleForInsert } from "../config/supabase-app-role.js";
import { requireSuperAdminOrSetup } from "../middleware/super-admin-or-setup.middleware.js";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../db/supabase/supabase.client.js";
import { findSophieInboxMessage, getSophieMessageContent, listSophieInbox, replyToSophieMessage } from "../services/zoho-mail.service.js";
import { businessKnowledgeSchema, deleteBusinessKnowledge, listBusinessKnowledge, saveBusinessKnowledge } from "../services/ai/sophie-business-knowledge.service.js";
import { indexKnowledgeEntry } from "../modules/super-rag/ingest.js";
import { createSupabaseHistoryStore, findSimilarEntries, snapshotBeforeEdit } from "../modules/super-rag/admin.js";
import { createSupabasePlanFactsStore, planFactSchema } from "../modules/super-rag/facts.js";
import { purgeExpiredBusinessKnowledge } from "../modules/super-rag/knowledge-expiry.js";
import { createSupabaseSuperRagRepository } from "../modules/super-rag/repository.js";
import { defaultSearchDependencies, searchSuperKnowledge, type SearchStats } from "../modules/super-rag/search.js";

const router = Router();
const controlSchema = z.object({ state: z.enum(["sophie", "human"]) });
const replySchema = z.object({ content: z.string().trim().min(1).max(20_000) });

function adminClient() {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new Error("Supabase admin storage is not configured.");
  return createSupabaseClient(url, key);
}

function actorId(res: import("express").Response): string | null {
  const auth = res.locals.superAdminAuth;
  const roles = new Set([getSuperAdminRoleForInsert(), "super_admin", "super-admin", "superadmin"]);
  if (auth?.kind !== "bearer" || !auth.roles.some((role: string) => roles.has(role))) return null;
  return auth.user.id;
}

/** The entry is already saved; a failed Super RAG index only adds a warning (docs/sales-agent-steps/03). */
async function superRagIndexWarning(id: string): Promise<{ indexed?: false; warning?: string }> {
  let code: string;
  try {
    const result = await indexKnowledgeEntry(id);
    // Said out loud: an edit that is never indexed leaves the agents quoting the old text.
    if (result.status === "disabled") return { indexed: false, warning: "Saved, but AI search indexing is switched off on this server, so the sales agent will not see this change. Set AI_SUPER_RAG_ENABLED=true, then save again." };
    if (result.status !== "failed") return {};
    code = result.code;
  } catch {
    code = "SETTINGS_INVALID";
  }
  console.warn("[sophie-mail] Super RAG index failed", { code });
  return { indexed: false, warning: "Saved, but the AI search index was not updated. Save again to retry." };
}

router.use(requireSuperAdminOrSetup, (_req, res, next) => {
  if (!actorId(res)) { res.status(403).json({ error: "Sign in as a super admin to access Sophie Mail." }); return; }
  next();
});

router.get("/knowledge", async (_req, res) => {
  try {
    await purgeExpiredBusinessKnowledge();
    res.json({ data: await listBusinessKnowledge() });
  }
  catch (error) {
    console.error("[sophie-mail] Business information load failed", error instanceof Error ? error.message : "unknown");
    res.status(503).json({ error: "Could not load business information. Check that its knowledge expiry migration has been applied." });
  }
});

router.post("/knowledge", async (req, res) => {
  const parsed = businessKnowledgeSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid business information." }); return; }
  let saved: Awaited<ReturnType<typeof saveBusinessKnowledge>>;
  try { saved = await saveBusinessKnowledge(randomUUID(), parsed.data, actorId(res)!); }
  catch { res.status(503).json({ error: "Could not save business information." }); return; }
  res.status(201).json({ data: saved, ...(await superRagIndexWarning(saved.id)), ...(await similarWarning(saved)) });
});

/** Other published entries that nearly repeat this one. Best effort: never blocks a save. */
async function similarWarning(entry: { id: string; scope: string; product: string; title: string; content: string; published: boolean }) {
  if (entry.scope !== "bms_pros" || !entry.published) return {};
  const similar = await findSimilarEntries(entry);
  return similar.length ? { similar } : {};
}

router.put("/knowledge/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const parsed = businessKnowledgeSchema.safeParse(req.body);
  if (!id.success || !parsed.success) { res.status(400).json({ error: "Invalid business information." }); return; }
  // Keep the version being replaced so it can be restored. A failure here must not block the edit.
  const kept = await snapshotBeforeEdit(id.data, actorId(res));
  let saved: Awaited<ReturnType<typeof saveBusinessKnowledge>>;
  try { saved = await saveBusinessKnowledge(id.data, parsed.data, actorId(res)!); }
  catch { res.status(503).json({ error: "Could not save business information." }); return; }
  res.json({ data: saved, ...(kept ? {} : { historyWarning: "The previous version could not be kept for rollback." }), ...(await superRagIndexWarning(saved.id)), ...(await similarWarning(saved)) });
});

router.delete("/knowledge/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) { res.status(400).json({ error: "Invalid id." }); return; }
  try {
    if (!(await deleteBusinessKnowledge(id.data))) { res.status(404).json({ error: "That entry was already deleted. Refresh the list." }); return; }
    res.json({ data: { removed: true } });
  } catch { res.status(503).json({ error: "Could not delete business information." }); }
});

router.get("/knowledge/:id/versions", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) { res.status(400).json({ error: "Invalid id." }); return; }
  try { res.json({ data: await createSupabaseHistoryStore().list(id.data, 20) }); }
  catch (error) { res.status(503).json({ error: error instanceof Error ? error.message : "Could not read the version history." }); }
});

router.post("/knowledge/:id/restore", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const body = z.object({ versionId: z.string().uuid() }).strict().safeParse(req.body);
  if (!id.success || !body.success) { res.status(400).json({ error: "Invalid request." }); return; }
  try {
    const version = await createSupabaseHistoryStore().get(id.data, body.data.versionId);
    const current = (await listBusinessKnowledge()).find((row: { id: string }) => row.id === id.data) as
      { scope: "bms_pros" | "business"; product: "all" | "black" | "trade"; business_name: string } | undefined;
    if (!version || !current) { res.status(404).json({ error: "That version was not found." }); return; }
    // Keep what is live now, so a restore can itself be undone.
    await snapshotBeforeEdit(id.data, actorId(res));
    const saved = await saveBusinessKnowledge(id.data, {
      scope: current.scope, product: current.product, businessName: current.business_name ?? "",
      title: version.title, content: version.content, source: version.source, owner: version.owner,
      expiresAt: version.expiresAt, published: version.published,
    }, actorId(res)!);
    res.json({ data: saved, ...(await superRagIndexWarning(saved.id)) });
  } catch { res.status(503).json({ error: "Could not restore that version." }); }
});

/** Questions Sophie could not answer lately, most asked first. Needs AI_SUPER_RAG_SEARCH_LOG=true and add-super-rag-v2.sql. */
router.get("/knowledge/gaps", async (req, res) => {
  const days = z.coerce.number().int().min(1).max(90).catch(30).parse(req.query.days);
  const repository = createSupabaseSuperRagRepository();
  if (!repository.topMisses) { res.json({ data: [] }); return; }
  try { res.json({ data: await repository.topMisses({ days, limit: 50 }) }); }
  catch (error) { res.status(503).json({ error: error instanceof Error ? error.message : "Could not read the search log." }); }
});

/** Runs the real search for one or more phrasings and shows what Sophie would be given. Nothing is saved. */
router.post("/knowledge/test-search", async (req, res) => {
  const body = z.object({ questions: z.array(z.string().trim().min(2).max(300)).min(1).max(6) }).strict().safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "Enter one to six questions." }); return; }
  const base = defaultSearchDependencies();
  const results = [];
  for (const question of body.data.questions) {
    let stats: SearchStats | null = null;
    try {
      const result = await searchSuperKnowledge({ product: "trade", query: question }, { ...base, onSearch: found => { stats = found; } });
      results.push({ question, status: result.status, confidence: result.confidence ?? null, passages: result.passages, topics: result.topics ?? [], stats });
    } catch { results.push({ question, status: "UNAVAILABLE", confidence: null, passages: [], topics: [], stats }); }
  }
  res.json({ data: results });
});

const planFactsStore = () => createSupabasePlanFactsStore();

router.get("/facts", async (_req, res) => {
  try { res.json({ data: await planFactsStore().list() }); }
  catch (error) { res.status(503).json({ error: error instanceof Error ? error.message : "Could not read plan facts." }); }
});

router.post("/facts", async (req, res) => {
  const parsed = planFactSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message ?? "Invalid plan fact." }); return; }
  try { res.status(201).json({ data: await planFactsStore().save(randomUUID(), parsed.data, actorId(res)!) }); }
  catch { res.status(503).json({ error: "Could not save the plan fact." }); }
});

router.put("/facts/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const parsed = planFactSchema.safeParse(req.body);
  if (!id.success || !parsed.success) { res.status(400).json({ error: parsed.success ? "Invalid id." : parsed.error.issues[0]?.message ?? "Invalid plan fact." }); return; }
  try { res.json({ data: await planFactsStore().save(id.data, parsed.data, actorId(res)!) }); }
  catch { res.status(503).json({ error: "Could not save the plan fact." }); }
});

router.delete("/facts/:id", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) { res.status(400).json({ error: "Invalid id." }); return; }
  try { res.json({ data: { removed: await planFactsStore().remove(id.data) } }); }
  catch { res.status(503).json({ error: "Could not delete the plan fact." }); }
});

router.get("/threads", async (req, res) => {
  const rawLimit = Number.parseInt(String(req.query.limit ?? "50"), 10);
  const limit = Math.min(100, Math.max(1, Number.isFinite(rawLimit) ? rawLimit : 50));
  const mailboxFolder = req.query.folder === undefined || req.query.folder === "inbox" ? "inbox" : req.query.folder === "sent" ? "sent" : null;
  if (!mailboxFolder) { res.status(400).json({ error: "Folder must be inbox or sent." }); return; }
  try {
    const { data, error } = await adminClient().from("sophie_mail_thread_controls").select("thread_id,state,owner_id");
    if (error) throw error;
    const controls = new Map((data ?? []).map((row: { thread_id: string; state: "sophie" | "human"; owner_id: string | null }) => [row.thread_id, { state: row.state, ownerId: row.owner_id }]));
    res.json({ data: await listSophieInbox(controls, limit, mailboxFolder) });
  } catch (error) {
    console.error("[sophie-mail] Inbox load failed", error instanceof Error ? error.message : "unknown");
    res.status(503).json({ error: error instanceof Error ? error.message : "Could not load Sophie’s inbox." });
  }
});

router.get("/messages/:messageId/content", async (req, res) => {
  const messageId = String(req.params.messageId ?? "");
  const folderId = typeof req.query.folderId === "string" ? req.query.folderId : "";
  if (!/^\d{6,30}$/.test(messageId) || !/^\d{6,30}$/.test(folderId)) { res.status(400).json({ error: "Invalid message or folder ID." }); return; }
  try {
    const message = await getSophieMessageContent(folderId, messageId);
    res.json(message);
  } catch (error) {
    console.error("[sophie-mail] Message content load failed", error instanceof Error ? error.message : "unknown");
    res.status(503).json({ error: "Could not load this email." });
  }
});

router.put("/threads/:threadId/control", async (req, res) => {
  const threadId = String(req.params.threadId ?? "");
  const parsed = controlSchema.safeParse(req.body);
  if (!/^\d{6,30}$/.test(threadId) || !parsed.success) { res.status(400).json({ error: "Invalid thread control request." }); return; }
  const userId = actorId(res)!;
  const state = parsed.data.state;
  try {
    const client = adminClient();
    const { error } = await client.from("sophie_mail_thread_controls").upsert({
      thread_id: threadId,
      state,
      owner_id: state === "human" ? userId : null,
      updated_by: userId,
      updated_at: new Date().toISOString(),
    }, { onConflict: "thread_id" });
    if (error) throw error;
    const audit = await client.from("sophie_mail_audit_events").insert({
      thread_id: threadId,
      actor_id: userId,
      action: state === "human" ? "takeover" : "release_to_sophie",
      details: {},
    });
    if (audit.error) console.error("[sophie-mail] Takeover audit write failed", audit.error.message);
    res.json({ threadId, state, ownerId: state === "human" ? userId : null });
  } catch (error) {
    console.error("[sophie-mail] Thread control update failed", error instanceof Error ? error.message : "unknown");
    res.status(503).json({ error: "Could not update thread control." });
  }
});

router.post("/messages/:messageId/reply", async (req, res) => {
  const messageId = String(req.params.messageId ?? "");
  const parsed = replySchema.safeParse(req.body);
  if (!/^\d{6,30}$/.test(messageId) || !parsed.success) { res.status(400).json({ error: "Invalid reply request." }); return; }
  const userId = actorId(res)!;
  try {
    const message = await findSophieInboxMessage(messageId);
    if (!message) { res.status(404).json({ error: "That email is no longer in Sophie’s Inbox." }); return; }
    const client = adminClient();
    const { data: control, error: controlError } = await client.from("sophie_mail_thread_controls").select("state").eq("thread_id", message.threadId).maybeSingle();
    if (controlError) throw controlError;
    if (control?.state !== "human") { res.status(409).json({ error: "Take over this email thread before replying." }); return; }
    await replyToSophieMessage(message, parsed.data.content);
    const audit = await client.from("sophie_mail_audit_events").insert({
      thread_id: message.threadId,
      actor_id: userId,
      action: "human_reply_sent",
      details: { message_id: messageId },
    });
    if (audit.error) console.error("[sophie-mail] Reply audit write failed", audit.error.message);
    res.status(202).json({ sent: true, auditRecorded: !audit.error });
  } catch (error) {
    console.error("[sophie-mail] Reply failed", error instanceof Error ? error.message : "unknown");
    res.status(503).json({ error: error instanceof Error ? error.message : "Could not send the reply." });
  }
});

export default router;
