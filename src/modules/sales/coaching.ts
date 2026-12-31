import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";
import { SalesError } from "./errors.js";
import { cleanMemoryText, redactSensitive } from "./lead-memory.js";
import { salesConfig } from "./config.js";

const lessonInputSchema = z.object({
  title: z.string().trim().max(120).default(""),
  sourceRef: z.string().trim().max(100).default(""),
  consentRef: z.string().trim().max(120).default(""),
  consentConfirmed: z.boolean().default(false),
  excerpt: z.string().trim().max(10000).default(""),
  issue: z.string().trim().max(400).default(""),
  lesson: z.string().trim().max(1200).default(""),
}).strict();
const saveInputSchema = z.object({ expectedRevision: z.number().int().min(1), input: lessonInputSchema }).strict();
const revisionInputSchema = z.object({ expectedRevision: z.number().int().min(1) }).strict();

type LessonInput = z.infer<typeof lessonInputSchema>;
type LessonRow = {
  id: string; lesson_id: string; tenant_id: string; version: number; revision: number;
  title: string; source_ref: string; consent_ref: string; consent_confirmed: boolean; excerpt: string | null;
  issue: string; lesson: string;
  state: "draft" | "published" | "archived"; created_by: string; updated_by: string; approved_by: string | null;
  created_at: string; updated_at: string; published_at: string | null;
};
type LessonView = {
  id: string; lessonId: string; version: number; revision: number; title: string; sourceRef: string;
  consentRef: string; consentConfirmed: boolean; excerpt: string | null; issue: string; lesson: string; state: LessonRow["state"];
  createdBy: string; updatedBy: string; publishedBy: string | null; createdAt: string; updatedAt: string; publishedAt: string | null;
};
type Db = ReturnType<typeof createSupabaseClient>;
type CoachingOptions = { database?: () => Db; request?: typeof fetch; now?: () => Date };

function safeReference(value: string, field: string, max: number): string {
  const cleaned = value.trim();
  if (cleaned.length < 3 || cleaned.length > max || /[@+]|\d(?:[ .()/-]?\d){7,}/.test(cleaned)) {
    throw new SalesError(400, "COACHING_REFERENCE_INVALID", `${field} must be an internal reference without contact details.`);
  }
  return cleaned;
}

function optionalSafeText(value: string, max: number): string {
  if (!value.trim()) return "";
  const cleaned = cleanMemoryText(redactSensitive(value), max);
  return cleaned.length < 2 ? "" : cleaned;
}

function sanitizeInput(raw: unknown): LessonInput {
  const parsed = lessonInputSchema.safeParse(raw);
  if (!parsed.success) throw new SalesError(400, "COACHING_INVALID_INPUT", parsed.error.issues[0]?.message ?? "Check the coaching lesson.");
  const value = parsed.data;
  return {
    title: optionalSafeText(value.title, 120),
    sourceRef: value.sourceRef ? safeReference(value.sourceRef, "Call reference", 100) : "",
    consentRef: value.consentRef ? safeReference(value.consentRef, "Consent reference", 120) : "",
    consentConfirmed: value.consentConfirmed,
    excerpt: optionalSafeText(value.excerpt, 10000),
    issue: optionalSafeText(value.issue, 400),
    lesson: optionalSafeText(value.lesson, 1200),
  };
}

function mapRow(row: LessonRow): LessonView {
  return {
    id: row.id, lessonId: row.lesson_id, version: Number(row.version), revision: Number(row.revision),
    title: row.title, sourceRef: row.source_ref, consentRef: row.consent_ref, consentConfirmed: row.consent_confirmed, excerpt: row.excerpt,
    issue: row.issue, lesson: row.lesson, state: row.state,
    createdBy: row.created_by, updatedBy: row.updated_by, publishedBy: row.approved_by ?? null,
    createdAt: row.created_at, updatedAt: row.updated_at, publishedAt: row.published_at ?? null,
  };
}

export function createSalesCoachingService(options: CoachingOptions = {}) {
  const db = options.database ?? (() => {
    const url = getSupabaseProjectUrl(), key = getSupabaseServiceRoleKey();
    if (!url || !key) throw new SalesError(503, "COACHING_STORAGE_UNAVAILABLE", "Coaching storage is not configured on this Command Center.");
    return createSupabaseClient(url, key);
  });
  const now = options.now ?? (() => new Date());
  function tenantId(): string {
    const scope = salesConfig().tenantId;
    if (!scope) throw new SalesError(503, "COACHING_NOT_CONFIGURED", "The Sales tenant is not configured on this Command Center.");
    return scope;
  }
  function requireRecordingApproval(): void {
    const config = salesConfig();
    if (config.recordingMode !== "on" || !config.recordingApprovalRef) throw new SalesError(403, "COACHING_RECORDING_NOT_APPROVED", "Coaching excerpts are locked until compliance has approved Sales recording and the backend recording settings are enabled.");
  }
  function requireExcerptConsent(input: LessonInput): void {
    if (!input.excerpt) return;
    requireRecordingApproval();
    if (input.excerpt.length < 10) throw new SalesError(400, "COACHING_EXCERPT_TOO_SHORT", "Add at least 10 characters of call excerpt, or leave the excerpt empty.");
    if (!input.consentConfirmed || !input.consentRef) throw new SalesError(400, "COACHING_CONSENT_REQUIRED", "Add the consent evidence reference and confirm caller consent before saving a call excerpt.");
  }
  async function getDraft(scope: string, id: string): Promise<LessonRow> {
    const { data, error } = await db().from("sales_coaching_lessons").select("*")
      .eq("tenant_id", scope).eq("id", id).eq("state", "draft").maybeSingle();
    if (error) throw new SalesError(503, "COACHING_STORAGE_UNAVAILABLE", "Coaching storage is unavailable. Apply scripts/screens_sales_coaching.sql and retry.");
    if (!data) throw new SalesError(404, "COACHING_DRAFT_NOT_FOUND", "That coaching draft was not found. Refresh and try again.");
    return data as LessonRow;
  }
  return {
    async overview() {
      const scope = tenantId();
      const { data, error } = await db().from("sales_coaching_lessons").select("*")
        .eq("tenant_id", scope).order("updated_at", { ascending: false }).limit(200);
      if (error) throw new SalesError(503, "COACHING_STORAGE_UNAVAILABLE", "Coaching storage is unavailable. Apply scripts/screens_sales_coaching.sql and retry.");
      return { lessons: ((data ?? []) as LessonRow[]).map(mapRow), recordingReady: salesConfig().recordingMode === "on" };
    },
    async createDraft(raw: unknown, actor: string) {
      const input = sanitizeInput(raw);
      requireExcerptConsent(input);
      const at = now().toISOString(), lessonId = randomUUID();
      const row = {
        lesson_id: lessonId, tenant_id: tenantId(), version: 1, revision: 1, ...toDbInput(input),
        state: "draft", created_by: actor, updated_by: actor, approved_by: null, created_at: at, updated_at: at,
      };
      const { data, error } = await db().from("sales_coaching_lessons").insert(row).select("*").single();
      if (error || !data) throw new SalesError(503, "COACHING_STORAGE_UNAVAILABLE", "Could not save the coaching draft. Apply scripts/screens_sales_coaching.sql and retry.");
      return { lesson: mapRow(data as LessonRow) };
    },
    async saveDraft(id: string, raw: unknown, actor: string) {
      const parsed = saveInputSchema.safeParse(raw);
      if (!parsed.success) throw new SalesError(400, "COACHING_INVALID_INPUT", parsed.error.issues[0]?.message ?? "Check the coaching lesson.");
      const input = sanitizeInput(parsed.data.input);
      requireExcerptConsent(input);
      const scope = tenantId(), current = await getDraft(scope, id);
      if (current.revision !== parsed.data.expectedRevision) throw new SalesError(409, "COACHING_REVISION_CONFLICT", "This draft changed since you opened it. Refresh before saving.");
      const { data, error } = await db().from("sales_coaching_lessons").update({
        ...toDbInput(input), revision: current.revision + 1,
        updated_by: actor, updated_at: now().toISOString(),
      }).eq("tenant_id", scope).eq("id", id).eq("state", "draft").eq("revision", current.revision).select("*").maybeSingle();
      if (error) throw new SalesError(503, "COACHING_STORAGE_UNAVAILABLE", "Could not save the coaching draft. Try again.");
      if (!data) throw new SalesError(409, "COACHING_REVISION_CONFLICT", "This draft changed before your save completed. Refresh before saving.");
      return { lesson: mapRow(data as LessonRow) };
    },
    async deleteLesson(id: string, actor: string) {
      const scope = tenantId();
      const { data: deleted, error } = await db().rpc("delete_sales_coaching_lesson", {
        p_tenant: scope, p_id: id, p_actor: actor,
      });
      if (error?.message?.includes("COACHING_LESSON_NOT_FOUND")) {
        throw new SalesError(404, "COACHING_LESSON_NOT_FOUND", "That coaching lesson was not found.");
      }
      if (error) throw new SalesError(503, "COACHING_STORAGE_UNAVAILABLE", "Could not permanently delete this lesson. Apply the updated Training Centre database migration and retry.");
      if (deleted !== true) throw new SalesError(409, "COACHING_LESSON_CHANGED", "This lesson changed before it could be deleted. Refresh and try again.");
      return { deleted: true, id };
    },
    async createVersion(lessonId: string, actor: string) {
      const scope = tenantId();
      const { data, error } = await db().from("sales_coaching_lessons").select("*")
        .eq("tenant_id", scope).eq("lesson_id", lessonId).in("state", ["published", "archived"])
        .order("version", { ascending: false }).limit(1).maybeSingle();
      if (error) throw new SalesError(503, "COACHING_STORAGE_UNAVAILABLE", "Could not load the published or archived lesson.");
      if (!data) throw new SalesError(404, "COACHING_LESSON_NOT_FOUND", "Published or archived lesson was not found.");
      const previous = data as LessonRow, at = now().toISOString();
      if (previous.excerpt) requireExcerptConsent({
        title: previous.title, sourceRef: previous.source_ref, consentRef: previous.consent_ref,
        consentConfirmed: previous.consent_confirmed, excerpt: previous.excerpt, issue: previous.issue,
        lesson: previous.lesson,
      });
      const { data: created, error: insertError } = await db().from("sales_coaching_lessons").insert({
        lesson_id: previous.lesson_id, tenant_id: scope, version: Number(previous.version) + 1, revision: 1,
        title: previous.title, source_ref: previous.source_ref, consent_ref: previous.consent_ref, consent_confirmed: previous.consent_confirmed,
        excerpt: previous.excerpt, issue: previous.issue, lesson: previous.lesson,
        state: "draft", created_by: actor, updated_by: actor,
        approved_by: null, created_at: at, updated_at: at,
      }).select("*").single();
      if (insertError?.code === "23505") throw new SalesError(409, "COACHING_VERSION_CONFLICT", "A new version was created by someone else. Refresh the list.");
      if (insertError || !created) throw new SalesError(503, "COACHING_STORAGE_UNAVAILABLE", "Could not create a new lesson version.");
      return { lesson: mapRow(created as LessonRow) };
    },
    async publish(id: string, raw: unknown, actor: string) {
      const parsed = revisionInputSchema.safeParse(raw);
      if (!parsed.success) throw new SalesError(400, "COACHING_INVALID_INPUT", "Refresh the draft before publishing it.");
      const scope = tenantId(), draft = await getDraft(scope, id);
      if (draft.revision !== parsed.data.expectedRevision) throw new SalesError(409, "COACHING_REVISION_CONFLICT", "This draft changed since you reviewed it. Refresh before publishing.");
      if (draft.excerpt) requireExcerptConsent({
        title: draft.title, sourceRef: draft.source_ref, consentRef: draft.consent_ref,
        consentConfirmed: draft.consent_confirmed, excerpt: draft.excerpt, issue: draft.issue,
        lesson: draft.lesson,
      });
      if (draft.title.trim().length < 3 || draft.lesson.trim().length < 20) throw new SalesError(400, "COACHING_LESSON_INCOMPLETE", "Add a lesson title and at least 20 characters of lesson guidance before sending it to the Training Centre.");
      const at = now().toISOString();
      const { data, error } = await db().from("sales_coaching_lessons").update({ state: "published", excerpt: null, approved_by: actor, published_at: at, updated_by: actor, updated_at: at })
        .eq("tenant_id", scope).eq("id", id).eq("state", "draft").eq("revision", draft.revision).select("*").maybeSingle();
      if (error) throw new SalesError(503, "COACHING_STORAGE_UNAVAILABLE", "Could not publish the coaching lesson.");
      if (!data) throw new SalesError(409, "COACHING_REVISION_CONFLICT", "The lesson changed before publishing. Refresh and review it again.");
      return { lesson: mapRow(data as LessonRow) };
    },
  };
}

function toDbInput(input: LessonInput) {
  return {
    title: input.title, source_ref: input.sourceRef, consent_ref: input.consentRef, consent_confirmed: input.consentConfirmed,
    excerpt: input.excerpt || null, issue: input.issue, lesson: input.lesson,
  };
}

export type SalesCoachingService = ReturnType<typeof createSalesCoachingService>;
