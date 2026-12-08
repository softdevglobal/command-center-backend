import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";
import { isCallType, isConversationStyle } from "./call-types.js";
import type { SalesStage } from "./stages.js";
import { CALL_SENTIMENTS, type CallSentiment } from "./types.js";
import type {
  AuditRecord, CallOutcomeRecord, CallPlanRecord, ContactChannel, InboxEventRecord, LeadPatch, LeadRecord,
  PermissionStatus, PlanPatch, PlanState, SettingsRecord, StageEventRecord, TaskPatch, TaskRecord, TaskStatus, Timeline,
} from "./types.js";

/** Sales storage. The Supabase version is below; tests use an in-memory one with the same behaviour. */
export interface SalesRepository {
  /** False when the id already exists. */
  insertLead(lead: LeadRecord): Promise<boolean>;
  getLead(tenantId: string, id: string): Promise<LeadRecord | null>;
  listLeads(tenantId: string, query: { limit: number; after?: { createdAt: string; id: string }; stage?: SalesStage; offset?: number }): Promise<LeadRecord[]>;
  /** Applies the patch and raises the version only when the stored version matches. Null otherwise. */
  updateLead(tenantId: string, id: string, expectedVersion: number, patch: LeadPatch): Promise<LeadRecord | null>;
  countLeadsByStage(tenantId: string): Promise<Partial<Record<SalesStage, number>>>;

  insertPlan(plan: CallPlanRecord): Promise<"inserted" | "duplicate" | "open_plan_exists">;
  getPlan(tenantId: string, id: string): Promise<CallPlanRecord | null>;
  listPlans(tenantId: string, leadId: string): Promise<CallPlanRecord[]>;
  /** Lead id to its open (pending, approved or dialling) plan id. */
  openPlanIds(tenantId: string, leadIds: string[]): Promise<Map<string, string>>;
  /** Updates only when the plan is in one of `fromStates` and not deleted. Null otherwise. */
  updatePlan(tenantId: string, id: string, fromStates: readonly PlanState[], patch: PlanPatch): Promise<CallPlanRecord | null>;
  claimDuePlans(limit: number, leaseSeconds: number): Promise<CallPlanRecord[]>;
  /** Dialled plans whose result is not final, last changed between the two times. */
  plansToReconcile(updatedAfter: string, updatedBefore: string): Promise<CallPlanRecord[]>;

  /** False when the dedupe key was already used. */
  insertStageEvent(event: StageEventRecord): Promise<boolean>;
  stageEventExists(dedupeKey: string): Promise<boolean>;
  /** False when the call already has an outcome. */
  insertOutcome(outcome: CallOutcomeRecord): Promise<boolean>;
  /** The latest call outcomes for a lead, newest first. */
  recentOutcomes(tenantId: string, leadId: string, limit: number): Promise<CallOutcomeRecord[]>;
  /** The lead's saved call results, newest first. */
  listOutcomes(tenantId: string, leadId: string): Promise<CallOutcomeRecord[]>;
  upsertPermission(input: { tenantId: string; leadId: string; channel: ContactChannel; status: PermissionStatus; source: string; updatedAt: string }): Promise<void>;
  getPermissionStatus(leadId: string, channel: ContactChannel): Promise<PermissionStatus>;
  insertSuppression(input: { tenantId: string; product: "trade"; phoneHash: string; reason: "opt_out" | "wrong_number" | "staff" }): Promise<void>;
  isSuppressed(tenantId: string, product: "trade", phoneHash: string): Promise<boolean>;

  /** Returns the stored task. A repeated dedupe key returns the existing task unchanged. */
  insertTask(task: TaskRecord): Promise<TaskRecord>;
  listTasks(tenantId: string, query: { leadId?: string; statuses?: readonly TaskStatus[]; limit: number }): Promise<TaskRecord[]>;
  updateTask(tenantId: string, id: string, fromStatuses: readonly TaskStatus[], patch: TaskPatch): Promise<TaskRecord | null>;
  claimDueTasks(limit: number, leaseSeconds: number): Promise<TaskRecord[]>;

  /** False when the event id was already received. */
  insertInboxEvent(event: InboxEventRecord): Promise<boolean>;
  /** With `onlyFrom`, changes the event only while its status is one of them. False when nothing changed. */
  updateInboxEvent(eventId: string, patch: { status: InboxEventRecord["status"]; leadId: string | null; processedAt: string }, onlyFrom?: readonly InboxEventRecord["status"][]): Promise<boolean>;
  getInboxEvent(eventId: string): Promise<InboxEventRecord | null>;
  /** Newest first. */
  listInboxEvents(query: { statuses: readonly InboxEventRecord["status"][]; businessRef?: string; limit: number }): Promise<InboxEventRecord[]>;

  insertAudit(entry: AuditRecord): Promise<void>;
  timeline(tenantId: string, leadId: string): Promise<Timeline>;

  getSettings(): Promise<SettingsRecord>;
  setPaused(paused: boolean, actorId: string, at: string): Promise<SettingsRecord>;
}

type Row = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" ? value : "");
const strOrNull = (value: unknown) => (typeof value === "string" ? value : null);
const strList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []);
const num = (value: unknown) => (typeof value === "number" ? value : Number(value ?? 0));

function toLead(row: Row): LeadRecord {
  return {
    id: str(row.id), tenantId: str(row.tenant_id), product: "trade", stage: str(row.stage) as SalesStage, version: num(row.version),
    businessName: str(row.business_name), contactName: str(row.contact_name), email: str(row.email), phone: str(row.phone),
    tradeType: str(row.trade_type), location: str(row.location), timezone: str(row.timezone), source: str(row.source),
    notes: str(row.notes), nextAction: str(row.next_action), nextActionAt: strOrNull(row.next_action_at),
    nextActionTaskId: strOrNull(row.next_action_task_id),
    qualification: row.qualification && typeof row.qualification === "object" ? row.qualification as Record<string, unknown> : {},
    createdBy: str(row.created_by), updatedBy: str(row.updated_by), createdAt: str(row.created_at), updatedAt: str(row.updated_at),
    deletedAt: strOrNull(row.deleted_at),
  };
}

const leadColumns: Record<keyof LeadPatch, string> = {
  stage: "stage", businessName: "business_name", contactName: "contact_name", email: "email", phone: "phone",
  tradeType: "trade_type", location: "location", timezone: "timezone", source: "source", notes: "notes",
  nextAction: "next_action", nextActionAt: "next_action_at", nextActionTaskId: "next_action_task_id",
  qualification: "qualification", updatedBy: "updated_by", updatedAt: "updated_at", deletedAt: "deleted_at",
};

function columns<T extends object>(patch: T, map: Record<string, string>): Row {
  const row: Row = {};
  for (const [key, value] of Object.entries(patch)) {
    const column = map[key];
    if (column && value !== undefined) row[column] = value;
  }
  return row;
}

function toPlan(row: Row): CallPlanRecord {
  return {
    id: str(row.id), tenantId: str(row.tenant_id), leadId: str(row.lead_id), state: str(row.state) as PlanState,
    eligibility: row.eligibility === "TEST_APPROVED" ? "TEST_APPROVED" : "UNVERIFIED", dueAt: str(row.due_at),
    timezone: str(row.timezone), reason: str(row.reason),
    callType: isCallType(row.call_type) ? row.call_type : "callback",
    conversationStyle: isConversationStyle(row.conversation_style) ? row.conversation_style : "direct",
    objective: str(row.objective), talkingPoints: strList(row.talking_points), mustAvoid: strList(row.must_avoid), contextNote: str(row.context_note),
    dialled: row.dialled === true, callId: strOrNull(row.call_id),
    approvedBy: strOrNull(row.approved_by), approvedAt: strOrNull(row.approved_at),
    approvedLeadVersion: row.approved_lead_version == null ? null : num(row.approved_lead_version),
    attempts: num(row.attempts), leaseUntil: strOrNull(row.lease_until), resultCode: strOrNull(row.result_code),
    createdBy: str(row.created_by), createdAt: str(row.created_at), updatedAt: str(row.updated_at), deletedAt: strOrNull(row.deleted_at),
  };
}

const planColumns: Record<keyof PlanPatch, string> = {
  state: "state", eligibility: "eligibility", dialled: "dialled", callId: "call_id", approvedBy: "approved_by",
  approvedAt: "approved_at", approvedLeadVersion: "approved_lead_version", leaseUntil: "lease_until",
  resultCode: "result_code", deletedAt: "deleted_at", updatedAt: "updated_at",
};

function toOutcome(row: Row): CallOutcomeRecord {
  return {
    id: str(row.id), tenantId: str(row.tenant_id), leadId: str(row.lead_id), callId: str(row.call_id), planId: strOrNull(row.plan_id),
    outcome: str(row.outcome) as CallOutcomeRecord["outcome"], summary: str(row.summary),
    // Rows saved before outcomes carried detail have none of these.
    objections: strList(row.objections), sentiment: (CALL_SENTIMENTS as readonly string[]).includes(str(row.sentiment)) ? str(row.sentiment) as CallSentiment : null,
    nextStep: str(row.next_step), createdAt: str(row.created_at),
  };
}

function toTask(row: Row): TaskRecord {
  return {
    id: str(row.id), tenantId: str(row.tenant_id), leadId: str(row.lead_id), type: str(row.type) as TaskRecord["type"],
    dueAt: str(row.due_at), status: str(row.status) as TaskStatus, attempts: num(row.attempts), leaseUntil: strOrNull(row.lease_until),
    dedupeKey: str(row.dedupe_key), notes: str(row.notes), createdByType: str(row.created_by_type) as TaskRecord["createdByType"],
    createdBy: str(row.created_by), lastErrorCode: strOrNull(row.last_error_code), createdAt: str(row.created_at), updatedAt: str(row.updated_at),
  };
}

const taskColumns: Record<keyof TaskPatch, string> = {
  status: "status", leaseUntil: "lease_until", lastErrorCode: "last_error_code", updatedAt: "updated_at", dueAt: "due_at", notes: "notes",
};

const isUniqueViolation = (error: { code?: string } | null) => error?.code === "23505";

function database(): SupabaseClient {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new Error("Sales storage is not configured.");
  return createSupabaseClient(url, key);
}

function toInboxEvent(row: Row): InboxEventRecord {
  return {
    eventId: str(row.event_id), product: "trade", type: str(row.type) as InboxEventRecord["type"], businessRef: str(row.business_ref),
    leadRef: strOrNull(row.lead_ref), occurredAt: str(row.occurred_at), status: str(row.status) as InboxEventRecord["status"],
    leadId: strOrNull(row.lead_id), receivedAt: str(row.received_at), processedAt: strOrNull(row.processed_at),
  };
}

function fail(what: string): never {
  throw new Error(`Sales storage failed: ${what}. Check that scripts/add-sales-agent.sql has been applied.`);
}

export function createSupabaseSalesRepository(client: () => SupabaseClient = database): SalesRepository {
  return {
    async insertLead(lead) {
      const result = await client().from("sales_pipeline_leads").insert({
        id: lead.id, tenant_id: lead.tenantId, product: lead.product, stage: lead.stage, version: lead.version,
        ...columns(lead, leadColumns), created_by: lead.createdBy, created_at: lead.createdAt,
      });
      if (isUniqueViolation(result.error)) return false;
      if (result.error) fail("insert lead");
      return true;
    },
    async getLead(tenantId, id) {
      const result = await client().from("sales_pipeline_leads").select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
      if (result.error) fail("read lead");
      return result.data ? toLead(result.data as Row) : null;
    },
    async listLeads(tenantId, query) {
      let request = client().from("sales_pipeline_leads").select("*").eq("tenant_id", tenantId).eq("product", "trade").is("deleted_at", null);
      if (query.stage) request = request.eq("stage", query.stage);
      if (query.after) {
        // Keyset paging: rows older than the cursor, ties broken by id. The service validates both
        // values (ISO time, 64 hex characters) before they reach this filter.
        const at = `"${query.after.createdAt}"`;
        request = request.or(`created_at.lt.${at},and(created_at.eq.${at},id.lt.${query.after.id})`);
      }
      request = request.order("created_at", { ascending: false }).order("id", { ascending: false });
      const offset = query.offset ?? 0;
      const result = await request.range(offset, offset + query.limit - 1);
      if (result.error) fail("list leads");
      return (result.data ?? []).map(row => toLead(row as Row));
    },
    async updateLead(tenantId, id, expectedVersion, patch) {
      const result = await client().from("sales_pipeline_leads")
        .update({ ...columns(patch, leadColumns), version: expectedVersion + 1 })
        .eq("tenant_id", tenantId).eq("id", id).eq("version", expectedVersion).is("deleted_at", null)
        .select("*").maybeSingle();
      if (result.error) fail("update lead");
      return result.data ? toLead(result.data as Row) : null;
    },
    async countLeadsByStage(tenantId) {
      const counts: Partial<Record<SalesStage, number>> = {};
      const result = await client().from("sales_pipeline_leads").select("stage").eq("tenant_id", tenantId).eq("product", "trade").is("deleted_at", null).limit(10_000);
      if (result.error) fail("count leads");
      for (const row of (result.data ?? []) as { stage: SalesStage }[]) counts[row.stage] = (counts[row.stage] ?? 0) + 1;
      return counts;
    },

    async insertPlan(plan) {
      const result = await client().from("sales_outbound_call_plans").insert({
        id: plan.id, tenant_id: plan.tenantId, lead_id: plan.leadId, state: plan.state, eligibility: plan.eligibility,
        due_at: plan.dueAt, timezone: plan.timezone, reason: plan.reason, call_type: plan.callType, conversation_style: plan.conversationStyle,
        objective: plan.objective, talking_points: plan.talkingPoints, must_avoid: plan.mustAvoid, context_note: plan.contextNote,
        dialled: plan.dialled, created_by: plan.createdBy,
        created_at: plan.createdAt, updated_at: plan.updatedAt,
      });
      if (isUniqueViolation(result.error)) {
        const existing = await client().from("sales_outbound_call_plans").select("id").eq("id", plan.id).maybeSingle();
        return existing.data ? "duplicate" : "open_plan_exists";
      }
      if (result.error) fail("insert call plan");
      return "inserted";
    },
    async getPlan(tenantId, id) {
      const result = await client().from("sales_outbound_call_plans").select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
      if (result.error) fail("read call plan");
      return result.data ? toPlan(result.data as Row) : null;
    },
    async listPlans(tenantId, leadId) {
      const result = await client().from("sales_outbound_call_plans").select("*").eq("tenant_id", tenantId).eq("lead_id", leadId)
        .is("deleted_at", null).order("created_at", { ascending: false }).limit(50);
      if (result.error) fail("list call plans");
      return (result.data ?? []).map(row => toPlan(row as Row));
    },
    async openPlanIds(tenantId, leadIds) {
      const map = new Map<string, string>();
      if (!leadIds.length) return map;
      const result = await client().from("sales_outbound_call_plans").select("id,lead_id").eq("tenant_id", tenantId)
        .in("lead_id", leadIds).in("state", ["PENDING_REVIEW", "APPROVED", "DIAL_REQUESTED"]).is("deleted_at", null);
      if (result.error) fail("list open call plans");
      for (const row of (result.data ?? []) as { id: string; lead_id: string }[]) map.set(row.lead_id, row.id);
      return map;
    },
    async updatePlan(tenantId, id, fromStates, patch) {
      const result = await client().from("sales_outbound_call_plans").update(columns(patch, planColumns))
        .eq("tenant_id", tenantId).eq("id", id).in("state", [...fromStates]).is("deleted_at", null).select("*").maybeSingle();
      if (result.error) fail("update call plan");
      return result.data ? toPlan(result.data as Row) : null;
    },
    async claimDuePlans(limit, leaseSeconds) {
      const result = await client().rpc("claim_sales_call_plans", { p_limit: limit, p_lease_seconds: leaseSeconds });
      if (result.error) fail("claim call plans");
      return ((result.data ?? []) as Row[]).map(toPlan);
    },
    async plansToReconcile(updatedAfter, updatedBefore) {
      const result = await client().from("sales_outbound_call_plans").select("*").in("state", ["DIAL_REQUESTED", "UNKNOWN"])
        .eq("dialled", true).is("deleted_at", null).gt("updated_at", updatedAfter).lt("updated_at", updatedBefore).limit(20);
      if (result.error) fail("list calls to check");
      return (result.data ?? []).map(row => toPlan(row as Row));
    },

    async insertStageEvent(event) {
      const result = await client().from("sales_stage_events").insert({
        tenant_id: event.tenantId, lead_id: event.leadId, from_stage: event.fromStage, to_stage: event.toStage,
        actor_type: event.actorType, actor_id: event.actorId, reason: event.reason, dedupe_key: event.dedupeKey, created_at: event.createdAt,
      });
      if (isUniqueViolation(result.error)) return false;
      if (result.error) fail("insert stage event");
      return true;
    },
    async stageEventExists(dedupeKey) {
      const result = await client().from("sales_stage_events").select("id").eq("dedupe_key", dedupeKey).maybeSingle();
      if (result.error) fail("read stage event");
      return Boolean(result.data);
    },
    async recentOutcomes(tenantId, leadId, limit) {
      const result = await client().from("sales_call_outcomes").select("*").eq("tenant_id", tenantId).eq("lead_id", leadId).order("created_at", { ascending: false }).limit(limit);
      if (result.error) fail("read recent call outcomes");
      return ((result.data ?? []) as Row[]).map(toOutcome);
    },
    async insertOutcome(outcome) {
      const result = await client().from("sales_call_outcomes").insert({
        tenant_id: outcome.tenantId, lead_id: outcome.leadId, call_id: outcome.callId, plan_id: outcome.planId,
        outcome: outcome.outcome, summary: outcome.summary, objections: outcome.objections, sentiment: outcome.sentiment,
        next_step: outcome.nextStep, created_at: outcome.createdAt,
      });
      if (isUniqueViolation(result.error)) return false;
      if (result.error) fail("insert call outcome");
      return true;
    },
    async listOutcomes(tenantId, leadId) {
      const result = await client().from("sales_call_outcomes").select("*").eq("tenant_id", tenantId).eq("lead_id", leadId)
        .order("created_at", { ascending: false }).limit(200);
      if (result.error) fail("list call outcomes");
      return ((result.data ?? []) as Row[]).map(toOutcome);
    },
    async upsertPermission(input) {
      const result = await client().from("sales_contact_permissions").upsert({
        tenant_id: input.tenantId, lead_id: input.leadId, channel: input.channel, status: input.status, source: input.source, updated_at: input.updatedAt,
      }, { onConflict: "lead_id,channel" });
      if (result.error) fail("save contact permission");
    },
    async getPermissionStatus(leadId, channel) {
      const result = await client().from("sales_contact_permissions").select("status").eq("lead_id", leadId).eq("channel", channel).maybeSingle();
      if (result.error) fail("read contact permission");
      const status = (result.data as { status?: string } | null)?.status;
      return status === "granted" || status === "refused" ? status : "unknown";
    },
    async insertSuppression(input) {
      const result = await client().from("sales_suppressions").upsert({
        tenant_id: input.tenantId, product: input.product, phone_hash: input.phoneHash, reason: input.reason,
      }, { onConflict: "tenant_id,product,phone_hash", ignoreDuplicates: true });
      if (result.error) fail("save suppression");
    },
    async isSuppressed(tenantId, product, phoneHash) {
      const result = await client().from("sales_suppressions").select("id").eq("tenant_id", tenantId).eq("product", product).eq("phone_hash", phoneHash).maybeSingle();
      if (result.error) fail("read suppression");
      return Boolean(result.data);
    },

    async insertTask(task) {
      const result = await client().from("sales_tasks").insert({
        id: task.id, tenant_id: task.tenantId, lead_id: task.leadId, type: task.type, due_at: task.dueAt, status: task.status,
        dedupe_key: task.dedupeKey, notes: task.notes, created_by_type: task.createdByType, created_by: task.createdBy,
        created_at: task.createdAt, updated_at: task.updatedAt,
      }).select("*").single();
      if (isUniqueViolation(result.error)) {
        const existing = await client().from("sales_tasks").select("*").eq("dedupe_key", task.dedupeKey).single();
        if (existing.error) fail("read task");
        return toTask(existing.data as Row);
      }
      if (result.error) fail("insert task");
      return toTask(result.data as Row);
    },
    async listTasks(tenantId, query) {
      let request = client().from("sales_tasks").select("*").eq("tenant_id", tenantId);
      if (query.leadId) request = request.eq("lead_id", query.leadId);
      if (query.statuses) request = request.in("status", [...query.statuses]);
      const result = await request.order("due_at", { ascending: true }).limit(query.limit);
      if (result.error) fail("list tasks");
      return (result.data ?? []).map(row => toTask(row as Row));
    },
    async updateTask(tenantId, id, fromStatuses, patch) {
      const result = await client().from("sales_tasks").update(columns(patch, taskColumns))
        .eq("tenant_id", tenantId).eq("id", id).in("status", [...fromStatuses]).select("*").maybeSingle();
      if (result.error) fail("update task");
      return result.data ? toTask(result.data as Row) : null;
    },
    async claimDueTasks(limit, leaseSeconds) {
      const result = await client().rpc("claim_sales_tasks", { p_limit: limit, p_lease_seconds: leaseSeconds });
      if (result.error) fail("claim tasks");
      return ((result.data ?? []) as Row[]).map(toTask);
    },

    async insertInboxEvent(event) {
      const result = await client().from("sales_events_inbox").insert({
        event_id: event.eventId, product: event.product, type: event.type, business_ref: event.businessRef, lead_ref: event.leadRef,
        occurred_at: event.occurredAt, status: event.status, received_at: event.receivedAt,
      });
      if (isUniqueViolation(result.error)) return false;
      if (result.error) fail("insert product event");
      return true;
    },
    async updateInboxEvent(eventId, patch, onlyFrom) {
      let query = client().from("sales_events_inbox").update({ status: patch.status, lead_id: patch.leadId, processed_at: patch.processedAt }).eq("event_id", eventId);
      if (onlyFrom) query = query.in("status", [...onlyFrom]);
      const result = await query.select("event_id");
      if (result.error) fail("update product event");
      return (result.data ?? []).length > 0;
    },
    async getInboxEvent(eventId) {
      const result = await client().from("sales_events_inbox").select("*").eq("event_id", eventId).maybeSingle();
      if (result.error) fail("read product event");
      return result.data ? toInboxEvent(result.data as Row) : null;
    },
    async listInboxEvents(query) {
      let request = client().from("sales_events_inbox").select("*").in("status", [...query.statuses]);
      if (query.businessRef !== undefined) request = request.eq("business_ref", query.businessRef);
      const result = await request.order("received_at", { ascending: false }).limit(query.limit);
      if (result.error) fail("list product events");
      return ((result.data ?? []) as Row[]).map(toInboxEvent);
    },

    async insertAudit(entry) {
      const result = await client().from("sales_audit_events").insert({
        tenant_id: entry.tenantId, lead_id: entry.leadId, actor_type: entry.actorType, actor_id: entry.actorId,
        action: entry.action, detail: entry.detail, created_at: entry.createdAt,
      });
      if (result.error) fail("write audit");
    },
    async timeline(tenantId, leadId) {
      const db = client();
      const [stageEvents, outcomes, tasks, audit] = await Promise.all([
        db.from("sales_stage_events").select("*").eq("tenant_id", tenantId).eq("lead_id", leadId).order("created_at").limit(200),
        db.from("sales_call_outcomes").select("*").eq("tenant_id", tenantId).eq("lead_id", leadId).order("created_at").limit(200),
        db.from("sales_tasks").select("*").eq("tenant_id", tenantId).eq("lead_id", leadId).order("created_at").limit(200),
        db.from("sales_audit_events").select("*").eq("tenant_id", tenantId).eq("lead_id", leadId).order("created_at").limit(200),
      ]);
      if (stageEvents.error || outcomes.error || tasks.error || audit.error) fail("read timeline");
      return {
        stageEvents: ((stageEvents.data ?? []) as Row[]).map(row => ({
          id: str(row.id), tenantId: str(row.tenant_id), leadId: str(row.lead_id), fromStage: str(row.from_stage) as SalesStage,
          toStage: str(row.to_stage) as SalesStage, actorType: str(row.actor_type) as StageEventRecord["actorType"],
          actorId: str(row.actor_id), reason: str(row.reason), dedupeKey: str(row.dedupe_key), createdAt: str(row.created_at),
        })),
        outcomes: ((outcomes.data ?? []) as Row[]).map(toOutcome),
        tasks: ((tasks.data ?? []) as Row[]).map(toTask),
        audit: ((audit.data ?? []) as Row[]).map(row => ({
          id: str(row.id), tenantId: str(row.tenant_id), leadId: strOrNull(row.lead_id), actorType: str(row.actor_type) as AuditRecord["actorType"],
          actorId: str(row.actor_id), action: str(row.action), detail: (row.detail ?? {}) as AuditRecord["detail"], createdAt: str(row.created_at),
        })),
      };
    },

    async getSettings() {
      const result = await client().from("sales_agent_settings").select("paused,updated_by,updated_at").eq("product", "trade").maybeSingle();
      if (result.error) fail("read settings");
      const row = result.data as { paused?: boolean; updated_by?: string; updated_at?: string } | null;
      return { paused: row?.paused === true, updatedBy: row?.updated_by ?? "system", updatedAt: row?.updated_at ?? "" };
    },
    async setPaused(paused, actorId, at) {
      const result = await client().from("sales_agent_settings").upsert({ product: "trade", paused, updated_by: actorId, updated_at: at }, { onConflict: "product" })
        .select("paused,updated_by,updated_at").single();
      if (result.error) fail("save settings");
      const row = result.data as { paused: boolean; updated_by: string; updated_at: string };
      return { paused: row.paused, updatedBy: row.updated_by, updatedAt: row.updated_at };
    },
  };
}
