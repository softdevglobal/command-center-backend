/**
 * G11 Training Centre: approve, reject and retire published coaching lessons (G09) for Tinara.
 * Calls get active lessons only while SALES_CALL_SCRIPTS_ENABLED and SALES_COACHING_LESSONS_ENABLED are both true.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { getFirebaseBlueApp } from "../../db/firebase/firebase.blue.js";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";
import { salesConfig } from "./config.js";
import { SalesError } from "./errors.js";
import { mentionsOffer } from "./offer-check.js";

/** The most lesson text that may be active at once, so none is silently dropped from a call later. */
export const MAX_ACTIVE_CHARS = 6000;
const PRICE = /[$€£]\s?\d|\b\d+(?:\.\d{1,2})?\s?(?:dollars?|aud|usd)\b/i;

// The same money wording the call setup refuses, plus links and long numbers, which the voice bridge drops without telling anyone.
const MONEY = /\$\s?\d|\bAUD\s?\d/i;
const LINK_OR_LONG_NUMBER = /https?:\/\/|www\.|\b\d{8,}\b/i;
/** Why this lesson text can not be said on a call, or null. Used when approving and again when a call reads it. */
export function lessonProblem(text: string): string | null {
  if (PRICE.test(text) || MONEY.test(text) || mentionsOffer(text)) return "Lessons can not contain prices or offers. Create a new version without them.";
  if (LINK_OR_LONG_NUMBER.test(text)) return "Lessons can not contain links or long numbers. Create a new version without them.";
  return null;
}
export const lessonsReachCalls = (env: NodeJS.ProcessEnv = process.env) =>
  env.SALES_CALL_SCRIPTS_ENABLED === "true" && env.SALES_COACHING_LESSONS_ENABLED === "true";

export type TrainingAction = "approve" | "reject" | "retire";
export type RolloutStatus = "pending" | "active" | "rejected" | "retired";
export type PublishedLesson = {
  lessonId: string; version: number; title: string; issue: string; lesson: string; sourceRef: string;
  testResult: unknown; createdBy: string; approvedBy: string | null; publishedAt: string | null;
};
export type Rollout = {
  lessonId: string; version: number; status: Exclude<RolloutStatus, "pending">;
  reviewedBy: string; reviewedAt: string; reviewNote: string; activatedAt: string | null;
};
export type Decision = { lessonId: string; version: number; action: TrainingAction; actor: string; note: string; expected: RolloutStatus };
export type TrainingRepository = {
  published(tenantId: string): Promise<PublishedLesson[]>;
  rollouts(tenantId: string): Promise<Rollout[]>;
  decide(tenantId: string, decision: Decision): Promise<void>;
};
export type Reviewer = { id: string; email: string };
type TrainingOptions = {
  /** Whether this backend gives active lessons to calls. */
  appliedToCalls?: () => boolean;
  repository?: TrainingRepository;
  tenantId?: () => string | null;
  /** The email of a Trade user. Coaching stores Trade user IDs; the reviewer signs in to Command Center. */
  tradeEmail?: (uid: string) => Promise<string | null>;
};

const decisionSchema = z.object({
  expectedStatus: z.enum(["pending", "active", "rejected", "retired"]),
  note: z.string().trim().max(300).default(""),
}).strict();

const storageError = () => new SalesError(503, "TRAINING_STORAGE_UNAVAILABLE",
  "Training Centre storage is unavailable. Apply scripts/screens_sales_coaching.sql and scripts/engine_add-sales-coaching-rollouts.sql, then retry.");

const DATABASE_ERRORS: Record<string, [number, string]> = {
  TRAINING_LESSON_NOT_PUBLISHED: [404, "That published lesson version was not found."],
  TRAINING_STALE: [409, "This lesson changed since you opened it. Refresh and try again."],
  TRAINING_TEST_REQUIRED: [409, "This version has no passing test for its current text. Create a new version in Coaching."],
  TRAINING_LIMIT: [409, "Too much lesson text is active. Retire a lesson before approving this one."],
};

function supabaseRepository(): TrainingRepository {
  const db = () => {
    const url = getSupabaseProjectUrl(), key = getSupabaseServiceRoleKey();
    if (!url || !key) throw storageError();
    return createSupabaseClient(url, key);
  };
  return {
    async published(tenantId) {
      // The excerpt is never selected: no caller text reaches the Training Centre.
      const { data, error } = await db().from("sales_coaching_lessons")
        .select("lesson_id,version,title,issue,lesson,source_ref,test_result,created_by,approved_by,published_at")
        .eq("tenant_id", tenantId).eq("state", "published").order("published_at", { ascending: false }).limit(500);
      if (error) throw storageError();
      return (data ?? []).map((row) => ({
        lessonId: row.lesson_id, version: Number(row.version), title: row.title, issue: row.issue, lesson: row.lesson,
        sourceRef: row.source_ref, testResult: row.test_result, createdBy: row.created_by,
        approvedBy: row.approved_by ?? null, publishedAt: row.published_at ?? null,
      }));
    },
    async rollouts(tenantId) {
      const { data, error } = await db().from("sales_coaching_rollouts").select("*").eq("tenant_id", tenantId).limit(1000);
      if (error) throw storageError();
      return (data ?? []).map((row) => ({
        lessonId: row.lesson_id, version: Number(row.version), status: row.status, reviewedBy: row.reviewed_by,
        reviewedAt: row.reviewed_at, reviewNote: row.review_note, activatedAt: row.activated_at ?? null,
      }));
    },
    async decide(tenantId, decision) {
      const { error } = await db().rpc("decide_sales_coaching_rollout", {
        p_tenant: tenantId, p_lesson: decision.lessonId, p_version: decision.version, p_action: decision.action,
        p_actor: decision.actor, p_note: decision.note, p_expected: decision.expected, p_max_chars: MAX_ACTIVE_CHARS,
      });
      if (!error) return;
      const code = Object.keys(DATABASE_ERRORS).find((name) => error.message?.includes(name));
      if (!code) throw storageError();
      const [status, message] = DATABASE_ERRORS[code]!;
      throw new SalesError(status, code, message);
    },
  };
}

async function firebaseTradeEmail(uid: string): Promise<string | null> {
  const app = getFirebaseBlueApp();
  if (!app) return null;
  try { return (await app.auth().getUser(uid)).email ?? null; }
  catch { return null; }
}

export function createSalesTrainingService(options: TrainingOptions = {}) {
  const repository = options.repository ?? supabaseRepository();
  const tradeEmail = options.tradeEmail ?? firebaseTradeEmail;
  const appliedToCalls = options.appliedToCalls ?? (() => lessonsReachCalls());
  function tenant(): string {
    const scope = (options.tenantId ?? (() => salesConfig().tenantId))();
    if (!scope) throw new SalesError(503, "TRAINING_NOT_CONFIGURED", "The Sales tenant is not configured on this Command Center.");
    return scope;
  }
  async function lessonsWithStatus(scope: string) {
    const [published, rollouts] = await Promise.all([repository.published(scope), repository.rollouts(scope)]);
    const byKey = new Map(rollouts.map((row) => [`${row.lessonId}:${row.version}`, row]));
    // Show people as emails, not user IDs.
    const uids = [...new Set(published.flatMap((lesson) => lesson.approvedBy ? [lesson.approvedBy] : []))];
    const emails = new Map(await Promise.all(uids.map(async (uid) => [uid, await tradeEmail(uid)] as const)));
    return published.map((lesson) => {
      const rollout = byKey.get(`${lesson.lessonId}:${lesson.version}`);
      return {
        ...lesson, status: (rollout?.status ?? "pending") as RolloutStatus,
        coachingApprover: (lesson.approvedBy && emails.get(lesson.approvedBy)) || null,
        reviewedBy: rollout?.reviewedBy ?? null, reviewedAt: rollout?.reviewedAt ?? null, reviewNote: rollout?.reviewNote ?? "", activatedAt: rollout?.activatedAt ?? null,
      };
    });
  }
  /** The person who wrote a lesson may not approve it for Tinara. Fails closed when the writer can not be identified. */
  async function requireOtherPerson(authorUid: string, reviewer: Reviewer): Promise<void> {
    const authorEmail = (await tradeEmail(authorUid))?.trim().toLowerCase();
    const reviewerEmail = reviewer.email.trim().toLowerCase();
    if (!authorEmail || !reviewerEmail) throw new SalesError(403, "TRAINING_AUTHOR_UNKNOWN", "Could not check who wrote this lesson, so it can not be approved.");
    if (authorEmail === reviewerEmail) throw new SalesError(403, "TRAINING_SECOND_REVIEWER_REQUIRED", "You wrote this lesson. Another super admin must approve it.");
  }
  return {
    async lessons() {
      return { lessons: await lessonsWithStatus(tenant()), appliedToCalls: appliedToCalls() };
    },
    async active() {
      const active = (await lessonsWithStatus(tenant())).filter((lesson) => lesson.status === "active")
        .map(({ lessonId, version, title, lesson }) => ({ lessonId, version, title, lesson }))
        .sort((a, b) => a.lessonId.localeCompare(b.lessonId));
      const instructionVersion = active.length ? createHash("sha256").update(JSON.stringify(active)).digest("hex").slice(0, 16) : null;
      return { instructionVersion, lessons: active };
    },
    async decide(lessonId: string, version: number, action: TrainingAction, raw: unknown, reviewer: Reviewer) {
      const parsed = decisionSchema.safeParse(raw);
      if (!parsed.success || !z.string().uuid().safeParse(lessonId).success || !Number.isInteger(version) || version < 1) {
        throw new SalesError(400, "TRAINING_INVALID_INPUT", "Refresh the list and try again.");
      }
      const { expectedStatus, note } = parsed.data;
      if (action === "reject" && note.length < 5) throw new SalesError(400, "TRAINING_REASON_REQUIRED", "Give a reason of at least 5 characters.");
      const scope = tenant();
      const lesson = (await repository.published(scope)).find((item) => item.lessonId === lessonId && item.version === version);
      if (!lesson) throw new SalesError(404, "TRAINING_LESSON_NOT_PUBLISHED", "That published lesson version was not found.");
      if (action === "approve") {
        await requireOtherPerson(lesson.createdBy, reviewer);
        const problem = lessonProblem(lesson.lesson);
        if (problem) throw new SalesError(400, "TRAINING_LESSON_WORDING", problem);
      }
      await repository.decide(scope, { lessonId, version, action, actor: reviewer.email || reviewer.id, note, expected: expectedStatus });
      return { lessons: await lessonsWithStatus(scope), appliedToCalls: appliedToCalls() };
    },
  };
}

export type SalesTrainingService = ReturnType<typeof createSalesTrainingService>;

/** What a call may read. A call keeps the lesson versions that were active when it was dialled, unless one has been retired since. */
export function createCallLessons(options: { repository?: TrainingRepository; enabled?: () => boolean } = {}) {
  const repository = options.repository ?? supabaseRepository();
  const activeKeys = async (tenantId: string) =>
    (await repository.rollouts(tenantId)).filter((row) => row.status === "active").map((row) => ({ lessonId: row.lessonId, version: row.version }));
  return {
    enabled: options.enabled ?? (() => process.env.SALES_COACHING_LESSONS_ENABLED === "true"),
    active: activeKeys,
    /** The text of the pinned versions that are still active and safe to say, in a fixed order. */
    async texts(tenantId: string, pinned: { lessonId: string; version: number }[]): Promise<string[]> {
      if (!pinned.length) return [];
      const [published, active] = await Promise.all([repository.published(tenantId), activeKeys(tenantId)]);
      const key = (item: { lessonId: string; version: number }) => `${item.lessonId}:${item.version}`;
      const wanted = new Set(active.map(key));
      const allowed = new Set(pinned.map(key).filter((item) => wanted.has(item)));
      return published.filter((item) => allowed.has(key(item)) && !lessonProblem(item.lesson))
        .sort((a, b) => a.lessonId.localeCompare(b.lessonId)).map((item) => item.lesson);
    },
  };
}
export type CallLessons = ReturnType<typeof createCallLessons>;
