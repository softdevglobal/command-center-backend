import { createHash } from "node:crypto";
import type { CallLessons } from "./training.js";
import { z } from "zod";
import { CALL_SCRIPT_DEFAULTS } from "./call-script-defaults.js";
import { CALL_TYPE_CONFIG, CALL_TYPES, isCallTypeRetired, type CallType } from "./call-types.js";
import {
  buildDialScript, buildInstructionScript, checkOpening, cleanOpening, cleanText, EMPTY_FIELDS, isScriptKey, renderOpening, SCRIPT_KEYS, SHARED_KEY, validateFields,
  type DialScript, type InstructionScript, type ScriptFields, type ScriptKey, type ScriptProblem, type ScriptRecord, type ScriptVersions,
} from "./call-scripts.js";
import type { CallScriptRepository, ScriptUse } from "./call-scripts-repository.js";
import type { CallRuleRepository } from "./call-rules-repository.js";
import {
  cleanRoutes, cleanRuleText, defaultRuleText, isRuleKey, isRuleTextKey, requiredMessages, RULE_KEYS, RULE_MAX_CHARS, RULE_META, RULES_TOTAL_MAX_CHARS, ruleVersionKey, validateRoutes, validateRuleText,
  type RuleKey, type RuleProblem, type RuleRecord, type RuleRoute,
} from "./call-rules.js";
import { SalesError } from "./errors.js";

/** The request body for saving a draft. Anything else is refused. */
const draftBody = z.object({
  fields: z.object({
    useCustom: z.boolean().optional(), opening: z.string().max(2000).nullish(), openingReturning: z.string().max(2000).nullish(), askForContact: z.boolean().optional(),
    offerDemo: z.boolean().nullish(), behaviourText: z.string().max(20_000).nullish(), behaviourNotes: z.string().max(20_000).nullish(),
    styleDirectText: z.string().max(20_000).nullish(), styleConsultativeText: z.string().max(20_000).nullish(), demoOfferText: z.string().max(20_000).nullish(),
    structureText: z.string().max(20_000).nullish(), structureReturningText: z.string().max(20_000).nullish(),
  }).strict(),
  changeReason: z.string().trim().min(1, "Say why you are changing this.").max(300),
  expectedUpdatedAt: z.string().max(64).nullish(),
}).strict();

const validateBody = z.object({ fields: draftBody.shape.fields }).strict();

/** The request fields cleaned into the stored shape. Empty text becomes null, which means "use the default". */
export function normaliseFields(input: z.infer<typeof draftBody>["fields"]): ScriptFields {
  return {
    useCustom: input.useCustom ?? true, opening: cleanOpening(input.opening), openingReturning: cleanOpening(input.openingReturning),
    askForContact: input.askForContact ?? true, offerDemo: input.offerDemo ?? null,
    behaviourText: cleanText(input.behaviourText), behaviourNotes: cleanText(input.behaviourNotes),
    styleDirectText: cleanText(input.styleDirectText), styleConsultativeText: cleanText(input.styleConsultativeText), demoOfferText: cleanText(input.demoOfferText),
    structureText: cleanText(input.structureText), structureReturningText: cleanText(input.structureReturningText),
  };
}

export type CallScriptsDeps = {
  repository: CallScriptRepository;
  /** The server decides the tenant (AI_SALES_TENANT_ID), never the caller. */
  tenantId: () => string | null;
  /** SALES_CALL_SCRIPTS_ENABLED. Editing always works; calls use scripts only while this is true. */
  enabled: () => boolean;
  audit: (entry: { tenantId: string; actorId: string; action: string; detail: Record<string, string | number | boolean | null> }) => Promise<void>;
  /** The longest the dispatch may wait for scripts. */
  dispatchTimeoutMs?: number;
  /** The protected rules (booking, link, handoff, recording, brief, campaign, core safety text, demo screens). Absent means they are not editable. */
  rules?: CallRuleRepository;
  /** The demo screens the server has verified (AI_SALES_VERIFIED_ROUTES). The page can switch one off but never add one. */
  availableRoutes?: () => readonly string[];
  /** Approved coaching lessons (Training Centre). Absent means calls get none. */
  lessons?: CallLessons;
};

/** How long a call's dispatch waits for its script before using the built-in wording. Override with SALES_CALL_SCRIPTS_DISPATCH_TIMEOUT_MS. */
export const DEFAULT_DISPATCH_TIMEOUT_MS = 5000;

const ruleDraftBody = z.object({
  text: z.string().max(20_000).nullish(),
  data: z.array(z.object({ id: z.string().max(60), enabled: z.boolean(), label: z.string().max(400).nullish() }).strict()).max(40).nullish(),
  changeReason: z.string().trim().min(1, "Say why you are changing this.").max(300),
  expectedUpdatedAt: z.string().max(64).nullish(),
}).strict();
const ruleCheckBody = ruleDraftBody.pick({ text: true, data: true }).strict();
const confirmBody = z.object({ confirm: z.literal("PUBLISH"), reviewedUpdatedAt: z.string().max(64).optional(), version: z.number().int().positive().optional() }).strict();

/** The same versions, whatever order they were written in (Postgres jsonb does not keep key order). */
const sameVersions = (a: ScriptVersions, b: ScriptVersions) => {
  const entries = (value: ScriptVersions) => Object.entries(value).sort(([x], [y]) => x.localeCompare(y)).map(([key, version]) => `${key}=${version}`).join(",");
  return entries(a) === entries(b);
};
const pinnedLessons = (versions: ScriptVersions) => Object.entries(versions)
  .flatMap(([key, version]) => key.startsWith("lesson:") && version ? [{ lessonId: key.slice(7), version }] : []);
/** A rule that actually changes something: edited text or an edited screen list. Null text and data mean "built-in". */
const isEdited = (row: RuleRecord) => row.text !== null || (row.data?.length ?? 0) > 0;

const problemsError = (problems: ScriptProblem[]) =>
  new SalesError(400, problems[0]?.code ?? "SCRIPT_INVALID", problems[0]?.message ?? "This script can not be saved.");

const labelFor = (key: ScriptKey) => key === SHARED_KEY ? "Shared settings" : CALL_TYPE_CONFIG[key as CallType].label;

export function createCallScriptsService(deps: CallScriptsDeps) {
  const repo = deps.repository;
  // This runs in the background worker before the phone rings, so nobody waits on it. It still needs room for a few database round trips
  // to a database in another region (a 300 ms limit was too short on the real server and every call fell back to the built-in opening).
  const timeoutMs = deps.dispatchTimeoutMs ?? DEFAULT_DISPATCH_TIMEOUT_MS;

  function tenant(): string {
    const id = deps.tenantId();
    if (!id) throw new SalesError(503, "NOT_CONFIGURED", "AI_SALES_TENANT_ID is not configured on this Command Center.");
    return id;
  }
  function key(value: string): ScriptKey {
    if (!isScriptKey(value)) throw new SalesError(404, "SCRIPT_NOT_FOUND", "There is no such call type.");
    return value;
  }
  async function auditSafe(actorId: string, action: string, detail: Record<string, string | number | boolean | null>) {
    try { await deps.audit({ tenantId: tenant(), actorId, action, detail }); } catch { console.warn("[call-scripts] Audit write failed", { action }); }
  }

  /** What each part says when it is not customised: the built-in wording. */
  const defaults = () => ({
    opening: CALL_SCRIPT_DEFAULTS.opening, behaviour: CALL_SCRIPT_DEFAULTS.behaviour, style: CALL_SCRIPT_DEFAULTS.style,
    demoOffer: CALL_SCRIPT_DEFAULTS.demoOffer, structure: CALL_SCRIPT_DEFAULTS.structure, structureReturning: CALL_SCRIPT_DEFAULTS.structureReturning,
  });

  function rule(value: string): RuleKey {
    if (!isRuleKey(value)) throw new SalesError(404, "SCRIPT_NOT_FOUND", "There is no such rule.");
    return value;
  }
  function rulesRepo(): CallRuleRepository {
    if (!deps.rules) throw new SalesError(503, "NOT_CONFIGURED", "Editable rules are not set up on this Command Center.");
    return deps.rules;
  }
  /** Cleans and checks a rule draft: text rules take text only, the demo screens take a screen list only. */
  function checkRule(key: RuleKey, input: { text?: string | null | undefined; data?: { id: string; enabled: boolean; label?: string | null | undefined }[] | null | undefined }) {
    const problems: RuleProblem[] = [];
    let text = cleanRuleText(input.text);
    let data: RuleRoute[] | null = cleanRoutes(input.data?.map(item => ({ ...item, label: item.label ?? undefined })) ?? null);
    if (data && !data.length) data = null;
    if (key === "demo_routes") {
      if (text !== null) problems.push({ field: "text", code: "SCRIPT_FIELD_NOT_ALLOWED", message: "The demo screens take a list, not text." });
      text = null;
      const result = validateRoutes(data, deps.availableRoutes?.() ?? []);
      return { problems: [...problems, ...result.problems], warnings: result.warnings, text, data };
    }
    if (data !== null) problems.push({ field: "data", code: "SCRIPT_FIELD_NOT_ALLOWED", message: "This rule takes text, not a list." });
    data = null;
    const result = validateRuleText(key as Parameters<typeof validateRuleText>[0], text);
    return { problems: [...problems, ...result.problems], warnings: result.warnings, text, data };
  }
  /** All edited rule texts together must stay inside what the voice bridge accepts, or it would drop the lot. */
  function assertTotal(rows: RuleRecord[], key: RuleKey, newText: string | null) {
    const others = rows.filter(row => row.state === "published" && row.ruleKey !== key && isRuleTextKey(row.ruleKey)).reduce((sum, row) => sum + (row.text?.length ?? 0), 0);
    if (others + (newText?.length ?? 0) > RULES_TOTAL_MAX_CHARS) throw new SalesError(400, "SCRIPT_TOO_BIG", `All edited rules together must stay under ${RULES_TOTAL_MAX_CHARS} characters. Shorten this one or reset another.`);
  }

  const admin = {
    async overview() {
      const rows = await repo.list(tenant());
      const keys = SCRIPT_KEYS.map(scriptKey => {
        const own = rows.filter(row => row.callType === scriptKey);
        const config = scriptKey === SHARED_KEY ? null : CALL_TYPE_CONFIG[scriptKey as CallType];
        return {
          key: scriptKey, label: labelFor(scriptKey), stages: config ? [...config.allowedFromStages] : [], retired: scriptKey !== SHARED_KEY && isCallTypeRetired(scriptKey as CallType),
          published: own.find(row => row.state === "published") ?? null, draft: own.find(row => row.state === "draft") ?? null,
          archived: own.filter(row => row.state === "archived").map(row => ({ version: row.version, updatedAt: row.updatedAt, updatedBy: row.updatedBy, changeReason: row.changeReason })),
        };
      });
      return { enabled: deps.enabled(), defaults: defaults(), keys };
    },

    validate(callType: string, body: unknown) {
      const scriptKey = key(callType);
      const parsed = validateBody.safeParse(body);
      if (!parsed.success) throw new SalesError(400, "INVALID_REQUEST", "Check the fields and try again.");
      return validateFields(scriptKey, normaliseFields(parsed.data.fields));
    },

    async saveDraft(callType: string, body: unknown, actorId: string) {
      const scriptKey = key(callType);
      const parsed = draftBody.safeParse(body);
      if (!parsed.success) throw new SalesError(400, "INVALID_REQUEST", parsed.error.issues[0]?.message ?? "Check the fields and try again.");
      const fields = normaliseFields(parsed.data.fields);
      const { problems, warnings } = validateFields(scriptKey, fields);
      if (problems.length) throw problemsError(problems);
      const saved = await repo.saveDraft({ tenantId: tenant(), callType: scriptKey, fields, changeReason: parsed.data.changeReason, actorId, expectedUpdatedAt: parsed.data.expectedUpdatedAt ?? null });
      if (saved === "CONFLICT") throw new SalesError(409, "SCRIPT_VERSION_CONFLICT", "Someone else changed this draft. Refresh and try again.");
      await auditSafe(actorId, "call_script.draft_saved", { callType: scriptKey, version: saved.version });
      return { draft: saved, warnings };
    },

    async discardDraft(callType: string, actorId: string) {
      const scriptKey = key(callType);
      const removed = await repo.discardDraft(tenant(), scriptKey);
      if (removed) await auditSafe(actorId, "call_script.draft_discarded", { callType: scriptKey });
      return { discarded: removed };
    },

    async publish(callType: string, actorId: string) {
      const scriptKey = key(callType);
      const published = await repo.publish(tenant(), scriptKey, actorId);
      if (!published) throw new SalesError(409, "SCRIPT_NO_DRAFT", "There is no draft to publish. Save a draft first.");
      await auditSafe(actorId, "call_script.published", { callType: scriptKey, version: published.version });
      return { published };
    },

    async rollback(callType: string, body: unknown, actorId: string) {
      const scriptKey = key(callType);
      const version = z.object({ version: z.number().int().positive() }).strict().safeParse(body);
      if (!version.success) throw new SalesError(400, "INVALID_REQUEST", "Say which version to go back to.");
      const restored = await repo.rollback(tenant(), scriptKey, version.data.version, actorId);
      if (!restored) throw new SalesError(404, "SCRIPT_NOT_FOUND", "That version is not an earlier published version.");
      await auditSafe(actorId, "call_script.rolled_back", { callType: scriptKey, version: restored.version });
      return { published: restored };
    },

    /** Shows what Tinara would say and use, with the built-in default beside every custom part. No call is made. */
    preview(callType: string, body: unknown) {
      const scriptKey = key(callType);
      const parsed = validateBody.safeParse(body);
      if (!parsed.success) throw new SalesError(400, "INVALID_REQUEST", "Check the fields and try again.");
      const fields = normaliseFields(parsed.data.fields);
      const { problems, warnings } = validateFields(scriptKey, fields);
      const part = (custom: string | null, fallback: string) => ({ source: custom ? "custom" as const : "default" as const, text: custom ?? fallback });
      const sample = { contactName: "Sam Smith" };
      const openingFor = (template: string, isCallback: boolean) => renderOpening(template, { ...sample, isCallback, askForContact: fields.askForContact });
      const template = fields.opening && !checkOpening(fields.opening, "opening").length ? fields.opening : CALL_SCRIPT_DEFAULTS.opening;
      const returningTemplate = fields.openingReturning && !checkOpening(fields.openingReturning, "openingReturning").length ? fields.openingReturning : template;
      const isType = scriptKey !== SHARED_KEY;
      return {
        problems, warnings,
        openings: isType ? {
          newContact: openingFor(template, scriptKey === "callback"),
          returningContact: openingFor(returningTemplate, scriptKey === "callback"),
          ...(scriptKey === "callback" ? {} : { callbackExample: openingFor(template, true) }),
        } : null,
        behaviour: isType ? part(fields.behaviourText, CALL_SCRIPT_DEFAULTS.behaviour[scriptKey as CallType]) : null,
        offerDemo: isType ? { source: fields.offerDemo === null ? "default" as const : "custom" as const, value: fields.offerDemo ?? scriptKey !== "demo_followup" } : null,
        teamNotes: fields.behaviourNotes,
        shared: isType ? null : {
          styleDirect: part(fields.styleDirectText, CALL_SCRIPT_DEFAULTS.style.direct), styleConsultative: part(fields.styleConsultativeText, CALL_SCRIPT_DEFAULTS.style.consultative),
          demoOffer: part(fields.demoOfferText, CALL_SCRIPT_DEFAULTS.demoOffer), structure: part(fields.structureText, CALL_SCRIPT_DEFAULTS.structure),
          structureReturning: part(fields.structureReturningText, CALL_SCRIPT_DEFAULTS.structureReturning),
        },
      };
    },

    /** The last calls and whether the voice bridge used a script on each. An old bridge shows "not applied". */
    rules: {
      async overview() {
        if (!deps.rules) throw new SalesError(503, "NOT_CONFIGURED", "Editable rules are not set up on this Command Center.");
        const rows = await deps.rules.list(tenant());
        const available = [...(deps.availableRoutes?.() ?? [])];
        return {
          enabled: deps.enabled(), maxChars: RULE_MAX_CHARS, totalMaxChars: RULES_TOTAL_MAX_CHARS, availableRoutes: available,
          allRoutes: [...(CALL_SCRIPT_DEFAULTS.demoRoutes as readonly string[])],
          items: RULE_META.map(meta => {
            const own = rows.filter(row => row.ruleKey === meta.key);
            return {
              ...meta, defaultText: defaultRuleText(meta.key), required: requiredMessages(meta.key),
              published: own.find(row => row.state === "published") ?? null, draft: own.find(row => row.state === "draft") ?? null,
              archived: own.filter(row => row.state === "archived").map(row => ({ version: row.version, updatedAt: row.updatedAt, updatedBy: row.updatedBy, changeReason: row.changeReason })),
            };
          }),
        };
      },

      validate(ruleKey: string, body: unknown) {
        const parsed = ruleCheckBody.safeParse(body);
        if (!parsed.success) throw new SalesError(400, "INVALID_REQUEST", "Check the fields and try again.");
        return checkRule(rule(ruleKey), parsed.data);
      },

      async saveDraft(ruleKey: string, body: unknown, actorId: string) {
        const key = rule(ruleKey);
        const repository = rulesRepo();
        const parsed = ruleDraftBody.safeParse(body);
        if (!parsed.success) throw new SalesError(400, "INVALID_REQUEST", parsed.error.issues[0]?.message ?? "Check the fields and try again.");
        const { problems, warnings, text, data } = checkRule(key, parsed.data);
        if (problems.length) throw problemsError(problems);
        const saved = await repository.saveDraft({ tenantId: tenant(), ruleKey: key, text, data, changeReason: parsed.data.changeReason, actorId, expectedUpdatedAt: parsed.data.expectedUpdatedAt ?? null });
        if (saved === "CONFLICT") throw new SalesError(409, "SCRIPT_VERSION_CONFLICT", "Someone else changed this draft. Refresh and try again.");
        await auditSafe(actorId, "call_rule.draft_saved", { ruleKey: key, version: saved.version });
        return { draft: saved, warnings };
      },

      async discardDraft(ruleKey: string, actorId: string) {
        const key = rule(ruleKey);
        const removed = await rulesRepo().discardDraft(tenant(), key);
        if (removed) await auditSafe(actorId, "call_rule.draft_discarded", { ruleKey: key });
        return { discarded: removed };
      },

      /** Default, published and draft side by side. The editor must send `draftUpdatedAt` back when it publishes, which proves this version was reviewed. */
      async diff(ruleKey: string) {
        const key = rule(ruleKey);
        const own = (await rulesRepo().list(tenant())).filter(row => row.ruleKey === key);
        const published = own.find(row => row.state === "published") ?? null;
        const draft = own.find(row => row.state === "draft") ?? null;
        return {
          ruleKey: key, defaultText: defaultRuleText(key), required: requiredMessages(key), published, draft, draftUpdatedAt: draft?.updatedAt ?? null,
          ...(draft ? checkRule(key, { text: draft.text, data: draft.data }) : { problems: [], warnings: [], text: null, data: null }),
        };
      },

      async publish(ruleKey: string, body: unknown, actorId: string) {
        const key = rule(ruleKey);
        const repository = rulesRepo();
        const parsed = confirmBody.safeParse(body);
        if (!parsed.success) throw new SalesError(400, "RULE_CONFIRM_REQUIRED", 'Type PUBLISH to confirm.');
        const rows = await repository.list(tenant());
        const draft = rows.find(row => row.ruleKey === key && row.state === "draft");
        if (!draft) throw new SalesError(409, "SCRIPT_NO_DRAFT", "There is no draft to publish. Save a draft first.");
        if (parsed.data.reviewedUpdatedAt !== draft.updatedAt) throw new SalesError(409, "RULE_REVIEW_REQUIRED", "Review the current draft against the built-in text first, then publish.");
        const { problems } = checkRule(key, { text: draft.text, data: draft.data });
        if (problems.length) throw problemsError(problems);
        assertTotal(rows, key, draft.text);
        const published = await repository.publish(tenant(), key, actorId);
        if (!published) throw new SalesError(409, "SCRIPT_NO_DRAFT", "There is no draft to publish. Save a draft first.");
        await auditSafe(actorId, "call_rule.published", { ruleKey: key, version: published.version });
        return { published };
      },

      async rollback(ruleKey: string, body: unknown, actorId: string) {
        const key = rule(ruleKey);
        const repository = rulesRepo();
        const parsed = confirmBody.safeParse(body);
        if (!parsed.success || !parsed.data.version) throw new SalesError(400, "RULE_CONFIRM_REQUIRED", "Say which version to go back to and type PUBLISH to confirm.");
        const rows = await repository.list(tenant());
        const target = rows.find(row => row.ruleKey === key && row.version === parsed.data.version && row.state === "archived");
        if (!target) throw new SalesError(404, "SCRIPT_NOT_FOUND", "That version is not an earlier published version.");
        // The required content may have changed since it was published, so it is checked again.
        const { problems } = checkRule(key, { text: target.text, data: target.data });
        if (problems.length) throw problemsError(problems);
        assertTotal(rows, key, target.text);
        const restored = await repository.rollback(tenant(), key, parsed.data.version, actorId);
        if (!restored) throw new SalesError(404, "SCRIPT_NOT_FOUND", "That version is not an earlier published version.");
        await auditSafe(actorId, "call_rule.rolled_back", { ruleKey: key, version: restored.version });
        return { published: restored };
      },
    },

    async applied(limit = 10) {
      const uses = await repo.recentUses(tenant(), Math.min(Math.max(limit, 1), 50));
      return { uses: uses.map(use => ({ planId: use.planId, versions: use.versions, applied: use.applied, at: use.createdAt })) };
    },
  };

  const runtime = {
    /**
     * For the dial request. Never throws and never waits longer than the limit: any failure means "no script", and the bridge
     * then uses its built-in wording. The versions are saved for the plan, so the call's setup reads exactly these.
     */
    async resolveForDispatch(input: { planId: string; callType: CallType; returning: boolean }): Promise<{ script: DialScript | null; versions: ScriptVersions } | null> {
      if (!deps.enabled()) return null;
      // After the time limit the call dials with the built-in opening. If this work still finishes later, it must not leave versions behind
      // that the call's setup would then use (custom instructions after a default opening), so it marks its own record as not applied.
      let expired = false;
      const work = (async () => {
        const tenantId = tenant();
        // A lesson lookup that fails must never take the published scripts and rules with it.
        const lessonLookup = deps.lessons?.enabled()
          ? deps.lessons.active(tenantId).catch(() => { console.warn("[call-scripts] Could not read the approved lessons, so this call gets none"); return []; })
          : Promise.resolve([]);
        const [rows, ruleRows, lessons] = await Promise.all([repo.getPublished(tenantId, [input.callType, SHARED_KEY]), deps.rules ? deps.rules.getPublished(tenantId) : Promise.resolve([] as RuleRecord[]), lessonLookup]);
        const built = buildDialScript(rows, input.callType, { returning: input.returning });
        // Edited rules travel with the call too, so the call's setup reads exactly the rule versions that were live when it was dialled.
        const first = { script: built.script, versions: { ...built.versions, ...Object.fromEntries(ruleRows.filter(isEdited).map(row => [ruleVersionKey(row.ruleKey), row.version])), ...Object.fromEntries(lessons.map(item => [`lesson:${item.lessonId}`, item.version])) } as ScriptVersions };
        if (!Object.keys(first.versions).length) return { script: null, versions: {} } as { script: DialScript | null; versions: ScriptVersions };
        const stored: ScriptUse = await repo.recordUse(tenantId, input.planId, first.versions);
        if (expired) { await repo.markApplied(tenantId, input.planId, false).catch(() => undefined); return null; }
        // A retried dial keeps the versions it first used, even if something was published since.
        if (sameVersions(stored.versions, first.versions)) return first;
        return { script: buildDialScript(await repo.getVersions(tenantId, stored.versions), input.callType, { returning: input.returning }).script, versions: stored.versions };
      })();
      const timeout = new Promise<null>(resolve => {
        setTimeout(() => {
          expired = true;
          console.warn("[call-scripts] Looking up the script took longer than the limit, so this call uses the built-in wording", { limitMs: timeoutMs });
          resolve(null);
        }, timeoutMs).unref?.();
      });
      try { return await Promise.race([work, timeout]); } catch { return null; }
    },

    /** The setup-only get_call_script tool: the saved versions for this call, or nothing. */
    async forCall(tenantId: string, planId: string): Promise<InstructionScript | null> {
      if (!deps.enabled()) return null;
      const use = await repo.getUse(tenantId, planId);
      // "Not applied" means this call did not get its custom opening (too big, too slow or refused), so it gets no custom instructions either.
      if (!use || use.applied === false) return null;
      const ruleVersions = Object.fromEntries(Object.entries(use.versions).filter(([key]) => key.startsWith("rule:")).map(([key, version]) => [key.slice(5), version])) as Partial<Record<RuleKey, number>>;
      const [rows, ruleRows] = await Promise.all([repo.getVersions(tenantId, use.versions), deps.rules && Object.keys(ruleVersions).length ? deps.rules.getVersions(tenantId, ruleVersions) : Promise.resolve([] as RuleRecord[])]);
      const own = rows.find(row => CALL_TYPES.includes(row.callType as CallType));
      const script = buildInstructionScript(own, rows.find(row => row.callType === SHARED_KEY), ruleRows);
      const pinned = deps.lessons?.enabled() ? pinnedLessons(use.versions) : [];
      if (!pinned.length) return script;
      const lessons = await deps.lessons!.texts(tenantId, pinned).catch(() => { console.warn("[call-scripts] Could not read the approved lessons, so this call gets none"); return [] as string[]; });
      if (!lessons.length) return script;
      const instructionVersion = createHash("sha256").update(JSON.stringify(lessons)).digest("hex").slice(0, 16);
      console.log("[call-scripts] Lessons given to this call", { planId, instructionVersion, count: lessons.length });
      return { ...(script ?? { version: 0 }), lessons };
    },

    async markApplied(tenantId: string, planId: string, applied: boolean) {
      try { await repo.markApplied(tenantId, planId, applied); } catch { console.warn("[call-scripts] Could not record whether the script was applied"); }
    },
  };

  return { admin, runtime, emptyFields: EMPTY_FIELDS as ScriptFields };
}

export type CallScriptsService = ReturnType<typeof createCallScriptsService>;
export type { ScriptRecord };
