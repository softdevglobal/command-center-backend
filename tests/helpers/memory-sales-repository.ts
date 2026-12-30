import type { SalesRepository } from "../../src/modules/sales/repository.js";
import type { SalesStage } from "../../src/modules/sales/stages.js";
import type {
  ActionRecord, AuditRecord, HandoffRecord, MetricsFacts, SignoffRecord, StopRecord, CallOutcomeRecord, CallPlanRecord, DemoEventRecord, DemoLinkRecord, DncrCheckRecord, InboxEventRecord, LeadRecord, ConsentRecord, HolidayRecord, PermissionStatus, StageEventRecord, TaskRecord,
} from "../../src/modules/sales/types.js";

/** In-memory SalesRepository with the same rules as the SQL: versions, dedupe keys, one open plan, leases. */
export function createMemorySalesRepository(clock: () => Date = () => new Date()) {
  const leads = new Map<string, LeadRecord>();
  const plans = new Map<string, CallPlanRecord>();
  const stageEvents: StageEventRecord[] = [];
  const outcomes: CallOutcomeRecord[] = [];
  const permissions = new Map<string, { status: PermissionStatus }>();
  const suppressions = new Set<string>();
  const suppressionDetails = new Map<string, { reason: string; createdAt: string }>();
  const dncrChecks: DncrCheckRecord[] = [];
  const actions = new Map<string, ActionRecord>();
  const stops: StopRecord[] = [];
  const signoffs = new Map<string, SignoffRecord>();
  const handoffs = new Map<string, HandoffRecord>();
  const demoLinks = new Map<string, DemoLinkRecord>();
  const demoEvents = new Map<string, DemoEventRecord>();
  const tasks = new Map<string, TaskRecord>();
  const inbox = new Map<string, InboxEventRecord>();
  const audit: (AuditRecord & { id: string })[] = [];
  let settings = { paused: false, updatedBy: "system", updatedAt: "" };
  let auditId = 0;
  const holidays = new Map<string, HolidayRecord>();
  const consents = new Map<string, ConsentRecord>();
  const holidayYears = new Set<number>();
  const copy = <T>(value: T): T => structuredClone(value);
  const OPEN = ["PENDING_REVIEW", "APPROVED", "DIAL_REQUESTED"];

  const repository: SalesRepository = {
    async saveConsent(consent) { consents.set(`${consent.leadId}:${consent.channel}:${consent.purpose}`, copy(consent)); },
    async listConsents(tenantId, leadId) { return copy([...consents.values()].filter(item => item.tenantId === tenantId && item.leadId === leadId)); },
    async listHolidays() { return copy([...holidays.values()].sort((a, b) => a.date.localeCompare(b.date) || a.state.localeCompare(b.state))); },
    async listHolidayYears() { return [...holidayYears].sort((a, b) => a - b); },
    async saveHoliday(holiday) { holidays.set(`${holiday.date}:${holiday.state}`, copy(holiday)); },
    async deleteHoliday(date, state) { holidays.delete(`${date}:${state}`); },
    async setHolidayYear(year, confirmed) { if (confirmed) holidayYears.add(year); else holidayYears.delete(year); },
    async insertLead(lead) { if (leads.has(lead.id)) return false; leads.set(lead.id, copy(lead)); return true; },
    async getLead(tenantId, id) { const lead = leads.get(id); return lead && lead.tenantId === tenantId ? copy(lead) : null; },
    async findLeadsByPhone(tenantId, phone) { return copy([...leads.values()].filter(lead => lead.tenantId === tenantId && lead.phone === phone && !lead.deletedAt).slice(0, 2)); },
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
    async insertInboundPlan(plan) { if (plans.has(plan.id)) return false; plans.set(plan.id, copy(plan)); return true; },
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
    async countOptOuts(tenantId, from, to) { return audit.filter(entry => entry.tenantId === tenantId && entry.action === "contact.suppressed" && entry.detail.reason === "opt_out" && entry.createdAt >= from && entry.createdAt < to).length; },
    async listAllActions(tenantId, from, to) { return copy([...actions.values()].filter(action => action.tenantId === tenantId && action.createdAt >= from && action.createdAt < to).sort((a, b) => a.createdAt.localeCompare(b.createdAt))); },
    async listFunnelSignals(tenantId, from, to, limit) {
      const pick = <T extends { tenantId: string; leadId: string | null }>(rows: T[], at: (row: T) => string) => rows
        .filter(row => row.tenantId === tenantId && row.leadId !== null && at(row) >= from && at(row) < to)
        .sort((a, b) => at(a).localeCompare(at(b))).slice(0, limit);
      return {
        outcomes: pick(outcomes, row => row.createdAt).map(row => ({ id: row.id, leadId: row.leadId, at: row.createdAt, outcome: row.outcome })),
        demosCompleted: pick([...demoEvents.values()].filter(row => row.type === "demo.task_completed" && row.status === "processed"), row => row.occurredAt).map(row => ({ id: row.eventId, leadId: row.leadId!, at: row.occurredAt })),
        callsApproved: pick(audit.filter(row => row.action === "call_plan.approved"), row => row.createdAt).map(row => ({ id: row.id, leadId: row.leadId!, at: row.createdAt })),
        linksSent: pick(audit.filter(row => row.action === "demo_link.sent"), row => row.createdAt).map(row => ({ id: row.id, leadId: row.leadId!, at: row.createdAt })),
      };
    },
    async listStageEvents(tenantId, from, to, limit) { return copy(stageEvents.filter(event => event.tenantId === tenantId && event.createdAt >= from && event.createdAt < to).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, limit)); },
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
    async insertSuppression(input) {
      const key = `${input.tenantId}:${input.product}:${input.phoneHash}`;
      if (!suppressions.has(key)) suppressionDetails.set(key, { reason: input.reason, createdAt: clock().toISOString() });
      suppressions.add(key);
    },
    async findSuppressions(tenantId, product, hashes) {
      return hashes.filter(hash => suppressions.has(`${tenantId}:${product}:${hash}`)).map(hash => ({ phoneHash: hash, ...suppressionDetails.get(`${tenantId}:${product}:${hash}`)! }));
    },
    async deleteSuppression(tenantId, product, phoneHash) { suppressions.delete(`${tenantId}:${product}:${phoneHash}`); },
    async listRefusedLeadIds(tenantId) {
      return [...leads.values()].filter(lead => lead.tenantId === tenantId && permissions.get(`${lead.id}:call`)?.status === "refused").map(lead => lead.id);
    },
    async isSuppressed(tenantId, product, phoneHash) { return suppressions.has(`${tenantId}:${product}:${phoneHash}`); },
    async suppressionVersion(tenantId, product) { return String([...suppressions].filter(key => key.startsWith(`${tenantId}:${product}:`)).length); },
    async insertDncrCheck(check) { dncrChecks.push(copy(check)); },
    async latestDncrCheck(tenantId, phoneHash) {
      const rows = dncrChecks.filter(check => check.tenantId === tenantId && check.phoneHash === phoneHash).sort((a, b) => b.checkedAt.localeCompare(a.checkedAt));
      return rows[0] ? copy(rows[0]) : null;
    },
    async upsertAction(action) { const existing = actions.get(action.actionId); actions.set(action.actionId, copy(existing ? { ...action, createdAt: existing.createdAt } : action)); },
    async getAction(tenantId, actionId) { const action = actions.get(actionId); return action && action.tenantId === tenantId ? copy(action) : null; },

    async listActions(tenantId, query) {
      return [...actions.values()]
        .filter(action => action.tenantId === tenantId && action.type === query.type && query.states.includes(action.state)
          && (!query.leadId || action.leadId === query.leadId) && (!query.updatedBefore || action.updatedAt < query.updatedBefore))
        .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).slice(0, query.limit).map(copy);
    },
    async getHandoff(tenantId, leadId) { const row = handoffs.get(leadId); return row && row.tenantId === tenantId ? copy(row) : null; },
    async saveHandoff(record, expectedFrom) {
      const existing = handoffs.get(record.leadId);
      if ((existing?.state ?? null) !== expectedFrom) return false;
      handoffs.set(record.leadId, copy(record));
      return true;
    },
    async metricsFacts(tenantId, from, to) {
      const inRange = (at: string) => at >= from && at < to;
      const tally = <T>(rows: T[], key: (row: T) => string) => rows.reduce<Record<string, number>>((out, row) => { const k = key(row); out[k] = (out[k] ?? 0) + 1; return out; }, {});
      const mine = [...plans.values()].filter(plan => plan.tenantId === tenantId && inRange(plan.updatedAt));
      const acts = [...actions.values()].filter(action => action.tenantId === tenantId);
      const events = [...demoEvents.values()].filter(event => event.tenantId === tenantId && inRange(event.occurredAt));
      const facts: MetricsFacts = {
        answeredCalls: mine.filter(plan => plan.state === "ANSWERED").length, noAnswerCalls: mine.filter(plan => plan.state === "NO_ANSWER").length, failedCalls: mine.filter(plan => plan.state === "FAILED").length,
        outcomes: tally(outcomes.filter(outcome => outcome.tenantId === tenantId && inRange(outcome.createdAt)), outcome => outcome.outcome),
        demoEvents: tally(events.filter(event => event.status === "processed"), event => event.type), rejectedDemoEvents: events.filter(event => event.status === "rejected").length,
        demoBookingsConfirmed: acts.filter(action => action.type === "demo_booking" && action.state === "confirmed" && inRange(action.updatedAt)).length,
        optOuts: audit.filter(entry => entry.tenantId === tenantId && entry.action === "contact.suppressed" && inRange(entry.createdAt)).length,
        failedLinks: acts.filter(action => action.type === "demo_link" && (action.state === "failed" || action.state === "unknown") && inRange(action.updatedAt)).length,
        unknownActions: acts.filter(action => action.state === "unknown").length, duplicateActions: 0,
        handoffs: tally([...handoffs.values()].filter(row => row.tenantId === tenantId), row => row.state),
      };
      return facts;
    },
    async insertStop(stop) { stops.push(copy(stop)); },
    async listStops(tenantId, query) {
      return stops.filter(stop => stop.tenantId === tenantId && (!query.openOnly || stop.clearedAt === null)).sort((a, b) => b.raisedAt.localeCompare(a.raisedAt)).slice(0, query.limit).map(copy);
    },
    async clearStop(tenantId, id, by, reason, at) {
      const stop = stops.find(item => item.tenantId === tenantId && item.id === id && item.clearedAt === null);
      if (!stop) return false;
      Object.assign(stop, { clearedBy: by, clearedReason: reason, clearedAt: at });
      return true;
    },
    async saveSignoff(tenantId, signoff) { signoffs.set(`${tenantId}:${signoff.area}`, copy(signoff)); },
    async listSignoffs(tenantId) { return [...signoffs.entries()].filter(([key]) => key.startsWith(`${tenantId}:`)).map(([, row]) => copy(row)); },
    async insertDemoLink(link) {
      const existing = [...demoLinks.values()].find(other => other.tenantId === link.tenantId && other.callId === link.callId && other.channel === link.channel);
      if (existing) return copy(existing);
      demoLinks.set(link.id, copy(link));
      return copy(link);
    },
    async getDemoLink(tenantId, id) { const link = demoLinks.get(id); return link && link.tenantId === tenantId ? copy(link) : null; },
    async updateDemoLink(tenantId, id, patch) { const link = demoLinks.get(id); if (link && link.tenantId === tenantId) demoLinks.set(id, { ...link, state: patch.state, updatedAt: patch.updatedAt }); },
    async listDemoLinks(tenantId, leadId) { return [...demoLinks.values()].filter(link => link.tenantId === tenantId && link.leadId === leadId).map(copy); },
    async insertDemoEvent(event) { if (demoEvents.has(event.eventId)) return false; demoEvents.set(event.eventId, copy(event)); return true; },
    async listDemoEvents(tenantId, leadId) { return [...demoEvents.values()].filter(event => event.tenantId === tenantId && event.leadId === leadId).map(copy); },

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
  return { repository, state: { dncrChecks, actions, leads, plans, stageEvents, outcomes, permissions, suppressions, tasks, inbox, audit } };
}
