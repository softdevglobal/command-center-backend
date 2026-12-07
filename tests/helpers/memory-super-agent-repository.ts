import type { SuperAgentRepository } from "../../src/modules/super-agent/repository.js";
import type { AuditEntry, Incident, LinkEvent, SuperAgentAction } from "../../src/modules/super-agent/types.js";

/** In-memory SuperAgentRepository with the same rules as scripts/add-super-agent.sql. */
export function createMemorySuperAgentRepository(clock: () => Date = () => new Date()) {
  const events = new Map<string, LinkEvent & { leaseUntil: string | null }>();
  const incidents = new Map<string, Incident>();
  const actions = new Map<string, SuperAgentAction>();
  const audit: AuditEntry[] = [];
  let settings = { paused: false, updatedBy: "system", updatedAt: "" };
  const copy = <T>(value: T): T => structuredClone(value);
  const lease = (seconds: number) => new Date(clock().getTime() + seconds * 1000).toISOString();
  const expired = (until: string | null) => until !== null && new Date(until) < clock();

  const repository: SuperAgentRepository = {
    async insertEvent(event) { if (events.has(event.eventId)) return false; events.set(event.eventId, { ...copy(event), leaseUntil: null }); return true; },
    async claimEvents(limit, leaseSeconds) {
      for (const event of events.values()) if (event.status === "processing" && expired(event.leaseUntil) && event.attempts >= 5) { event.status = "failed"; event.leaseUntil = null; }
      const due = [...events.values()].filter(event => event.status === "pending" || (event.status === "processing" && expired(event.leaseUntil) && event.attempts < 5))
        .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt)).slice(0, limit);
      for (const event of due) { event.status = "processing"; event.attempts++; event.leaseUntil = lease(leaseSeconds); }
      return due.map(({ leaseUntil: _lease, ...event }) => copy(event));
    },
    async finishEvent(eventId, status, incidentId) {
      const event = events.get(eventId);
      if (event) Object.assign(event, { status, incidentId, leaseUntil: null });
    },

    async findOpenIncident(product, businessId, kind) {
      return copy([...incidents.values()].find(item => item.product === product && item.businessId === businessId && item.kind === kind && item.status === "open") ?? null);
    },
    async openIncident(incident) {
      const open = await repository.findOpenIncident(incident.product, incident.businessId, incident.kind);
      if (open) return { incident: open, created: false };
      incidents.set(incident.id, copy(incident));
      return { incident: copy(incident), created: true };
    },
    async updateIncident(id, patch) {
      const incident = incidents.get(id);
      if (!incident) return null;
      Object.assign(incident, Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)));
      return copy(incident);
    },
    async getIncident(id) { return copy(incidents.get(id) ?? null); },
    async listIncidents(query) {
      return copy([...incidents.values()].filter(item => !query.status || item.status === query.status).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, query.limit));
    },

    async insertAction(action) { actions.set(action.id, copy(action)); return copy(action); },
    async getAction(id) { return copy(actions.get(id) ?? null); },
    async listActions(query) {
      return copy([...actions.values()].filter(action => (!query.incidentIds || query.incidentIds.includes(action.incidentId))
        && (!query.statuses || query.statuses.includes(action.status))).slice(0, query.limit));
    },
    async updateAction(id, fromStatuses, patch) {
      const action = actions.get(id);
      if (!action || !fromStatuses.includes(action.status)) return null;
      Object.assign(action, Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined)));
      return copy(action);
    },
    async claimActions(limit, leaseSeconds) {
      const now = clock();
      for (const action of actions.values()) {
        if (action.status === "sending" && expired(action.leaseUntil) && action.attempts >= 5) Object.assign(action, { status: "exception", lastErrorCode: "MAX_ATTEMPTS", leaseUntil: null });
      }
      const due = [...actions.values()].filter(action => (action.status === "approved" && (!action.nextAttemptAt || new Date(action.nextAttemptAt) <= now))
        || (action.status === "sending" && expired(action.leaseUntil) && action.attempts < 5)).sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, limit);
      for (const action of due) { action.status = "sending"; action.attempts++; action.leaseUntil = lease(leaseSeconds); }
      return copy(due);
    },

    async audit(entry) { audit.push(copy(entry)); },
    async listAudit(incidentId) { return copy(audit.filter(entry => entry.incidentId === incidentId)); },

    async getSettings() { return { ...settings }; },
    async setPaused(paused, actorId, at) { settings = { paused, updatedBy: actorId, updatedAt: at }; return { ...settings }; },
  };
  return { repository, state: { events, incidents, actions, audit } };
}
