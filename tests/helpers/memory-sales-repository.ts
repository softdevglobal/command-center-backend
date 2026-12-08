import type { SalesRepository } from "../../src/modules/sales/repository.js";
import type { SalesStage } from "../../src/modules/sales/stages.js";
import type {
  AuditRecord, CallOutcomeRecord, CallPlanRecord, InboxEventRecord, LeadRecord, PermissionStatus, StageEventRecord, TaskRecord,
} from "../../src/modules/sales/types.js";

/** In-memory SalesRepository with the same rules as the SQL: versions, dedupe keys, one open plan, leases. */
export function createMemorySalesRepository(clock: () => Date = () => new Date()) {
  const leads = new Map<string, LeadRecord>();
  const plans = new Map<string, CallPlanRecord>();
  const stageEvents: StageEventRecord[] = [];
  const outcomes: CallOutcomeRecord[] = [];
  const permissions = new Map<string, { status: PermissionStatus }>();
  const suppressions = new Set<string>();
  const tasks = new Map<string, TaskRecord>();
  const inbox = new Map<string, InboxEventRecord>();
  const audit: (AuditRecord & { id: string })[] = [];
  let settings = { paused: false, updatedBy: "system", updatedAt: "" };
  let auditId = 0;
  const copy = <T>(value: T): T => structuredClone(value);
  const OPEN = ["PENDING_REVIEW", "APPROVED", "DIAL_REQUESTED"];

  const repository: SalesRepository = {
    async insertLead(lead) { if (leads.has(lead.id)) return false; leads.set(lead.id, copy(lead)); return true; },
    async getLead(tenantId, id) { const lead = leads.get(id); return lead && lead.tenantId === tenantId ? copy(lead) : null; },
    async listLeads(tenantId, query) {
      let rows = [...leads.values()].filter(lead => lead.tenantId === tenantId && !lead.deletedAt && (!query.stage || lead.stage === query.stage));
      rows.sort((a, b) => (b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)));
      if (query.after) {
        const { createdAt, id } = query.after;
        rows = rows.filter(lead => lead.createdAt < createdAt || (lead.createdAt === createdAt && lead.id < id));
      }
      const offset = query.offset ?? 0;
      return copy(rows.slice(offset, offset + query.limit));
    },
    async updateLead(tenantId, id, expectedVersion, patch) {
      const lead = leads.get(id);
      if (!lead || lead.tenantId !== tenantId || lead.version !== expectedVersion || lead.deletedAt) return null;
      const next = { ...lead, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)), version: expectedVersion + 1 } as LeadRecord;
      leads.set(id, next);
      return copy(next);
    },
    async countLeadsByStage(tenantId) {
      const counts: Partial<Record<SalesStage, number>> = {};
      for (const lead of leads.values()) if (lead.tenantId === tenantId && !lead.deletedAt) counts[lead.stage] = (counts[lead.stage] ?? 0) + 1;
      return counts;
    },

    async insertPlan(plan) {
      if (plans.has(plan.id)) return "duplicate";
      if ([...plans.values()].some(other => other.leadId === plan.leadId && !other.deletedAt && OPEN.includes(other.state))) return "open_plan_exists";
      plans.set(plan.id, copy(plan));
      return "inserted";
    },
    async getPlan(tenantId, id) { const plan = plans.get(id); return plan && plan.tenantId === tenantId ? copy(plan) : null; },
    async listPlans(tenantId, leadId) { return copy([...plans.values()].filter(plan => plan.tenantId === tenantId && plan.leadId === leadId && !plan.deletedAt)); },
    async openPlanIds(tenantId, leadIds) {
      const map = new Map<string, string>();
      for (const plan of plans.values()) if (plan.tenantId === tenantId && leadIds.includes(plan.leadId) && !plan.deletedAt && OPEN.includes(plan.state)) map.set(plan.leadId, plan.id);
      return map;
    },
    async updatePlan(tenantId, id, fromStates, patch) {
      const plan = plans.get(id);
      if (!plan || plan.tenantId !== tenantId || plan.deletedAt || !fromStates.includes(plan.state)) return null;
      const next = { ...plan, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) } as CallPlanRecord;
      plans.set(id, next);
      return copy(next);
    },
    async claimDuePlans(limit, leaseSeconds) {
      const now = clock();
      const due = [...plans.values()].filter(plan => !plan.deletedAt && plan.state === "APPROVED" && plan.eligibility === "TEST_APPROVED"
        && new Date(plan.dueAt) <= now && (!plan.leaseUntil || new Date(plan.leaseUntil) < now)).slice(0, limit);
      for (const plan of due) { plan.attempts++; plan.leaseUntil = new Date(now.getTime() + leaseSeconds * 1000).toISOString(); }
      return copy(due);
    },
    async plansToReconcile(after, before) {
      return copy([...plans.values()].filter(plan => ["DIAL_REQUESTED", "UNKNOWN"].includes(plan.state) && plan.dialled && !plan.deletedAt && plan.updatedAt > after && plan.updatedAt < before));
    },

    async insertStageEvent(event) { if (stageEvents.some(other => other.dedupeKey === event.dedupeKey)) return false; stageEvents.push(copy(event)); return true; },
    async stageEventExists(dedupeKey) { return stageEvents.some(event => event.dedupeKey === dedupeKey); },
    async recentOutcomes(tenantId, leadId, limit) {
      return copy(outcomes.filter(outcome => outcome.tenantId === tenantId && outcome.leadId === leadId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit));
    },
    async insertOutcome(outcome) { if (outcomes.some(other => other.callId === outcome.callId)) return false; outcomes.push(copy(outcome)); return true; },
    async listOutcomes(tenantId, leadId) {
      return copy(outcomes.filter(outcome => outcome.tenantId === tenantId && outcome.leadId === leadId).reverse());
    },
    async upsertPermission(input) { permissions.set(`${input.leadId}:${input.channel}`, { status: input.status }); },
    async getPermissionStatus(leadId, channel) { return permissions.get(`${leadId}:${channel}`)?.status ?? "unknown"; },
    async insertSuppression(input) { suppressions.add(`${input.tenantId}:${input.product}:${input.phoneHash}`); },
    async isSuppressed(tenantId, product, phoneHash) { return suppressions.has(`${tenantId}:${product}:${phoneHash}`); },

    async insertTask(task) {
      const existing = [...tasks.values()].find(other => other.dedupeKey === task.dedupeKey);
      if (existing) return copy(existing);
      tasks.set(task.id, copy(task));
      return copy(task);
    },
    async listTasks(tenantId, query) {
      return copy([...tasks.values()].filter(task => task.tenantId === tenantId && (!query.leadId || task.leadId === query.leadId)
        && (!query.statuses || query.statuses.includes(task.status))).slice(0, query.limit));
    },
    async updateTask(tenantId, id, fromStatuses, patch) {
      const task = tasks.get(id);
      if (!task || task.tenantId !== tenantId || !fromStatuses.includes(task.status)) return null;
      const next = { ...task, ...Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)) } as TaskRecord;
      tasks.set(id, next);
      return copy(next);
    },
    async claimDueTasks(limit, leaseSeconds) {
      const now = clock();
      for (const task of tasks.values()) {
        if (task.status === "claimed" && task.leaseUntil && new Date(task.leaseUntil) < now && task.attempts >= 5) {
          task.status = "failed"; task.lastErrorCode = "MAX_ATTEMPTS"; task.leaseUntil = null;
        }
      }
      const due = [...tasks.values()].filter(task => (task.status === "pending" && new Date(task.dueAt) <= now)
        || (task.status === "claimed" && task.leaseUntil !== null && new Date(task.leaseUntil) < now && task.attempts < 5)).slice(0, limit);
      for (const task of due) { task.status = "claimed"; task.attempts++; task.leaseUntil = new Date(now.getTime() + leaseSeconds * 1000).toISOString(); }
      return copy(due);
    },

    async insertInboxEvent(event) { if (inbox.has(event.eventId)) return false; inbox.set(event.eventId, copy(event)); return true; },
    async updateInboxEvent(eventId, patch, onlyFrom) {
      const event = inbox.get(eventId);
      if (!event || (onlyFrom && !onlyFrom.includes(event.status))) return false;
      Object.assign(event, patch);
      return true;
    },
    async getInboxEvent(eventId) { const event = inbox.get(eventId); return event ? copy(event) : null; },
    async listInboxEvents(query) {
      return copy([...inbox.values()]
        .filter(event => query.statuses.includes(event.status) && (query.businessRef === undefined || event.businessRef === query.businessRef))
        .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt))
        .slice(0, query.limit));
    },

    async insertAudit(entry) { audit.push({ ...copy(entry), id: String(++auditId) }); },
    async timeline(tenantId, leadId) {
      return copy({
        stageEvents: stageEvents.filter(event => event.tenantId === tenantId && event.leadId === leadId),
        outcomes: outcomes.filter(outcome => outcome.tenantId === tenantId && outcome.leadId === leadId),
        tasks: [...tasks.values()].filter(task => task.tenantId === tenantId && task.leadId === leadId),
        audit: audit.filter(entry => entry.tenantId === tenantId && entry.leadId === leadId),
      });
    },

    async getSettings() { return { ...settings }; },
    async setPaused(paused, actorId, at) { settings = { paused, updatedBy: actorId, updatedAt: at }; return { ...settings }; },
  };
  return { repository, state: { leads, plans, stageEvents, outcomes, permissions, suppressions, tasks, inbox, audit } };
}
