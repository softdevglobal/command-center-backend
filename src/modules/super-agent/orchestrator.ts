import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { ReturnedPassage, SendResult, TaskSender } from "../agent-link/task-sender.js";
import { mayApprove, maySend, policyFor } from "./policy-gate.js";
import type { SuperAgentRepository } from "./repository.js";
import { proposeActions } from "./rules.js";
import { LINK_EVENT_TYPES, type ActionStatus, type AuditEntry, type Incident, type LinkEvent, type SuperAgentAction } from "./types.js";

/**
 * The Super Agent orchestrator (architecture notes §5). It never joins a call and never holds an admin login.
 * 1. takes a report from the event inbox, 2. opens or updates an incident, 3. proposes actions from fixed rules,
 * 4. passes each through the policy gate, 5. sends allowed or approved actions over the agent link,
 * 6. records the result, or moves an unclear one to the exception queue.
 */
export class SuperAgentError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export const linkEventSchema = z.object({
  eventId: z.string().uuid(),
  type: z.enum(LINK_EVENT_TYPES),
  product: z.literal("trade"),
  businessId: z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/),
  occurredAt: z.string().datetime({ offset: true }),
  detail: z.object({
    connectionId: z.string().trim().max(200).regex(/^[A-Za-z0-9_:.-]+$/).optional(),
    provider: z.enum(["google", "microsoft", "zoho", "imap", "other"]).optional(),
    code: z.string().trim().max(64).regex(/^[A-Za-z0-9_.:-]+$/).optional(),
  }).strict().default({}),
}).strict();

export type SuperAgentDependencies = {
  repository: SuperAgentRepository;
  sender: TaskSender | null;
  /** Retriever: published Super RAG guidance on handling an incident. Optional; a failure never blocks the incident. */
  guidance?: (question: string) => Promise<{ passages: { title: string }[] }>;
  now?: () => Date;
  newId?: () => string;
};

const decisionSchema = z.object({ note: z.string().trim().max(500).default("") }).strict();
const knowledgeQuestionSchema = z.object({ question: z.string().trim().min(3).max(300) }).strict();
/** Knowledge searches allowed per incident, so a stuck case cannot become a bulk export of a business's knowledge. */
export const MAX_KNOWLEDGE_SEARCHES_PER_INCIDENT = 20;
const OPEN_ACTION_STATUSES: readonly ActionStatus[] = ["awaiting_approval", "approved"];

export function createSuperAgent(deps: SuperAgentDependencies) {
  const repo = deps.repository;
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? randomUUID;
  const iso = () => now().toISOString();

  const audit = (entry: Omit<AuditEntry, "createdAt">) => repo.audit({ ...entry, createdAt: iso() });

  /** Stores a verified report. A repeated event id is accepted and ignored. */
  async function receive(raw: unknown): Promise<{ duplicate: boolean }> {
    const parsed = linkEventSchema.safeParse(raw);
    if (!parsed.success) throw new SuperAgentError(400, "INVALID_EVENT", parsed.error.issues[0]?.message ?? "Invalid event.");
    const event = parsed.data;
    const detail: LinkEvent["detail"] = {};
    if (event.detail.connectionId) detail.connectionId = event.detail.connectionId;
    if (event.detail.provider) detail.provider = event.detail.provider;
    if (event.detail.code) detail.code = event.detail.code;
    const inserted = await repo.insertEvent({
      eventId: event.eventId, product: "trade", businessId: event.businessId, type: event.type, occurredAt: event.occurredAt,
      detail, status: "pending", incidentId: null, attempts: 0, receivedAt: iso(),
    });
    return { duplicate: !inserted };
  }

  async function handleEvent(event: LinkEvent): Promise<{ status: "processed" | "ignored"; incidentId: string | null }> {
    if (event.type === "mailbox.disconnected") {
      const { incident, created } = await repo.openIncident({
        id: newId(), product: "trade", businessId: event.businessId, kind: "mailbox_disconnected", status: "open",
        summary: "A business mailbox needs reconnecting.", openedByEvent: event.eventId, openedAt: iso(), updatedAt: iso(), resolvedAt: null,
      });
      if (!created) await repo.updateIncident(incident.id, { updatedAt: iso() });
      await audit({ incidentId: incident.id, actionId: null, actorType: "product", actorId: `trade:${event.businessId}`, event: created ? "incident.opened" : "incident.reported_again", detail: { eventId: event.eventId, code: event.detail.code ?? null } });
      if (created && deps.guidance) {
        try {
          const found = await deps.guidance("How do we handle a business mailbox that needs reconnecting?");
          await audit({ incidentId: incident.id, actionId: null, actorType: "system", actorId: "retriever", event: "incident.guidance", detail: { passages: found.passages.length, titles: found.passages.map(passage => passage.title).join(" | ").slice(0, 300) } });
        } catch { /* guidance is advisory */ }
      }
      const existing = await repo.listActions({ incidentIds: [incident.id], limit: 50 });
      for (const proposal of proposeActions(incident, event, existing)) {
        const policyResult = policyFor(proposal.type);
        const status: ActionStatus = policyResult === "allow" ? "approved" : policyResult === "needs_approval" ? "awaiting_approval" : "blocked";
        const action = await repo.insertAction({
          id: newId(), incidentId: incident.id, product: "trade", businessId: event.businessId, type: proposal.type, payload: proposal.payload,
          policyResult, status, decidedBy: null, decidedAt: null, decisionNote: "", attempts: 0, leaseUntil: null, nextAttemptAt: null,
          lastErrorCode: null, result: null, createdAt: iso(), updatedAt: iso(),
        });
        await audit({ incidentId: incident.id, actionId: action.id, actorType: "system", actorId: "super-agent", event: "action.proposed", detail: { type: proposal.type, policy: policyResult } });
      }
      return { status: "processed", incidentId: incident.id };
    }
    // mailbox.reconnected resolves the open incident; mailbox.removed (the owner disconnected it on purpose)
    // closes it. Either way anything not yet sent is withdrawn.
    const incident = await repo.findOpenIncident("trade", event.businessId, "mailbox_disconnected");
    if (!incident) return { status: "ignored", incidentId: null };
    const removed = event.type === "mailbox.removed";
    await repo.updateIncident(incident.id, { status: removed ? "closed" : "resolved", resolvedAt: iso(), updatedAt: iso() });
    const note = removed ? "The owner removed the mailbox." : "The owner reconnected the mailbox.";
    for (const action of await repo.listActions({ incidentIds: [incident.id], statuses: OPEN_ACTION_STATUSES, limit: 50 })) {
      const cancelled = await repo.updateAction(action.id, OPEN_ACTION_STATUSES, { status: "cancelled", decisionNote: note, updatedAt: iso() });
      if (cancelled) await audit({ incidentId: incident.id, actionId: action.id, actorType: "system", actorId: "super-agent", event: "action.cancelled", detail: { reason: removed ? "CLOSED" : "RESOLVED" } });
    }
    await audit({ incidentId: incident.id, actionId: null, actorType: "product", actorId: `trade:${event.businessId}`, event: removed ? "incident.closed" : "incident.resolved", detail: { eventId: event.eventId } });
    return { status: "processed", incidentId: incident.id };
  }

  async function processEvents(): Promise<{ claimed: number; processed: number; ignored: number; failed: number }> {
    const counts = { claimed: 0, processed: 0, ignored: 0, failed: 0 };
    const events = await repo.claimEvents(20, 120);
    counts.claimed = events.length;
    for (const event of events) {
      try {
        const result = await handleEvent(event);
        await repo.finishEvent(event.eventId, result.status, result.incidentId, iso());
        counts[result.status]++;
      } catch {
        // The lease runs out and the event is tried again, up to five times, then marked failed.
        counts.failed++;
      }
    }
    return counts;
  }

  async function decide(actionId: string, approve: boolean, raw: unknown, actorId: string) {
    const input = decisionSchema.safeParse(raw ?? {});
    if (!input.success) throw new SuperAgentError(400, "INVALID_INPUT", "The note is too long.");
    if (!z.string().uuid().safeParse(actionId).success) throw new SuperAgentError(404, "NOT_FOUND", "Action not found.");
    const action = await repo.getAction(actionId);
    if (!action) throw new SuperAgentError(404, "NOT_FOUND", "Action not found.");
    if (action.status !== "awaiting_approval") throw new SuperAgentError(409, "NOT_AWAITING_APPROVAL", "This action is no longer waiting for a decision.");
    // Approvals go to the policy gate, not to the orchestrator that proposed the action.
    if (approve && !mayApprove(action.type, action.policyResult)) throw new SuperAgentError(403, "NOT_APPROVABLE", "The policy gate does not allow this action.");
    if (!approve && input.data.note.length < 3) throw new SuperAgentError(400, "REASON_REQUIRED", "Give a reason for rejecting it.");
    const updated = await repo.updateAction(action.id, ["awaiting_approval"], {
      status: approve ? "approved" : "rejected", decidedBy: actorId, decidedAt: iso(), decisionNote: input.data.note, updatedAt: iso(),
    });
    if (!updated) throw new SuperAgentError(409, "NOT_AWAITING_APPROVAL", "This action is no longer waiting for a decision.");
    await audit({ incidentId: action.incidentId, actionId: action.id, actorType: "human", actorId, event: approve ? "action.approved" : "action.rejected", detail: {} });
    return { action: updated };
  }

  async function retry(actionId: string, actorId: string) {
    if (!z.string().uuid().safeParse(actionId).success) throw new SuperAgentError(404, "NOT_FOUND", "Action not found.");
    const updated = await repo.updateAction(actionId, ["exception"], { status: "approved", nextAttemptAt: null, lastErrorCode: null, updatedAt: iso() });
    if (!updated) throw new SuperAgentError(409, "NOT_IN_EXCEPTIONS", "Only an action in the exception queue can be retried.");
    await audit({ incidentId: updated.incidentId, actionId, actorType: "human", actorId, event: "action.retried", detail: {} });
    return { action: updated };
  }

  /** Sends approved actions. Paused means nothing is sent; approvals wait. */
  async function sendActions(): Promise<{ claimed: number; done: number; retrying: number; exceptions: number; skipped?: string }> {
    const counts = { claimed: 0, done: 0, retrying: 0, exceptions: 0 };
    if (!deps.sender) return { ...counts, skipped: "LINK_NOT_CONFIGURED" };
    if ((await repo.getSettings()).paused) return { ...counts, skipped: "PAUSED" };
    const actions = await repo.claimActions(10, 120);
    counts.claimed = actions.length;
    for (const action of actions) {
      if (action.type === "business.knowledge_search") {
        // A search answers the person who asked, in their request. One left here was cut off: never re-send it.
        await repo.updateAction(action.id, ["sending"], { status: "cancelled", leaseUntil: null, lastErrorCode: "SEARCH_INTERRUPTED", updatedAt: iso() });
        continue;
      }
      const incident = await repo.getIncident(action.incidentId);
      if (!incident || incident.status !== "open") {
        await repo.updateAction(action.id, ["sending"], { status: "cancelled", leaseUntil: null, decisionNote: "The incident was already closed.", updatedAt: iso() });
        continue;
      }
      if (!maySend(action.type, action.policyResult)) {
        await repo.updateAction(action.id, ["sending"], { status: "blocked", leaseUntil: null, lastErrorCode: "POLICY_BLOCKED", updatedAt: iso() });
        await audit({ incidentId: action.incidentId, actionId: action.id, actorType: "system", actorId: "policy-gate", event: "action.blocked", detail: {} });
        continue;
      }
      const result = await deps.sender.send({
        actionId: action.id, type: action.type, product: "trade", businessId: action.businessId, incidentId: action.incidentId,
        payload: Object.fromEntries(Object.entries(action.payload).filter((entry): entry is [string, string] => typeof entry[1] === "string")), issuedAt: iso(),
      });
      if (result.outcome === "done") {
        counts.done++;
        await repo.updateAction(action.id, ["sending"], { status: "done", leaseUntil: null, result: { code: result.code }, updatedAt: iso() });
      } else if (result.outcome === "retry" && action.attempts < 5) {
        counts.retrying++;
        const wait = 2 ** action.attempts * 60_000;
        await repo.updateAction(action.id, ["sending"], { status: "approved", leaseUntil: null, lastErrorCode: result.code, nextAttemptAt: new Date(now().getTime() + wait).toISOString(), updatedAt: iso() });
      } else {
        counts.exceptions++;
        await repo.updateAction(action.id, ["sending"], { status: "exception", leaseUntil: null, lastErrorCode: result.code, updatedAt: iso() });
      }
      await audit({ incidentId: action.incidentId, actionId: action.id, actorType: "system", actorId: "agent-link", event: `action.send_${result.outcome}`, detail: { code: result.code } });
    }
    return counts;
  }

  /**
   * A super admin asks one business's published knowledge a question, about an open incident (architecture
   * notes §7). Read only and allowed by the policy gate, so it is sent at once and the answer comes back in
   * the same request. Command Center keeps the question, the passage count and titles; the passage text is
   * returned to the person only and never copied into Super RAG.
   */
  async function searchKnowledge(incidentId: string, raw: unknown, actorId: string): Promise<{ status: "FOUND" | "NO_MATCH"; passages: ReturnedPassage[] }> {
    const input = knowledgeQuestionSchema.safeParse(raw ?? {});
    if (!input.success) throw new SuperAgentError(400, "INVALID_INPUT", "Ask a question of 3 to 300 characters.");
    if (!z.string().uuid().safeParse(incidentId).success) throw new SuperAgentError(404, "NOT_FOUND", "Incident not found.");
    const incident = await repo.getIncident(incidentId);
    if (!incident) throw new SuperAgentError(404, "NOT_FOUND", "Incident not found.");
    if (incident.status !== "open") throw new SuperAgentError(409, "INCIDENT_NOT_OPEN", "Knowledge can be searched for an open incident only.");
    if (!deps.sender) throw new SuperAgentError(503, "LINK_NOT_CONFIGURED", "The link to the product is not configured.");
    if ((await repo.getSettings()).paused) throw new SuperAgentError(409, "PAUSED", "The Super Agent is paused. Resume it to search.");
    const type = "business.knowledge_search" as const;
    const policyResult = policyFor(type);
    if (policyResult !== "allow" || !maySend(type, policyResult)) throw new SuperAgentError(403, "POLICY_BLOCKED", "The policy gate does not allow knowledge searches.");
    const earlier = await repo.listActions({ incidentIds: [incident.id], limit: 100 });
    if (earlier.filter(action => action.type === type).length >= MAX_KNOWLEDGE_SEARCHES_PER_INCIDENT) {
      throw new SuperAgentError(429, "TOO_MANY_SEARCHES", "This incident has reached its limit of knowledge searches.");
    }
    // Saved as sending with a long lease first, so the worker does not send it a second time.
    const action = await repo.insertAction({
      id: newId(), incidentId: incident.id, product: "trade", businessId: incident.businessId, type, payload: { question: input.data.question },
      policyResult, status: "sending", decidedBy: actorId, decidedAt: iso(), decisionNote: "", attempts: 1,
      leaseUntil: new Date(now().getTime() + 10 * 60_000).toISOString(), nextAttemptAt: null, lastErrorCode: null, result: null, createdAt: iso(), updatedAt: iso(),
    });
    let result: SendResult;
    try {
      result = await deps.sender.send({
        actionId: action.id, type, product: "trade", businessId: incident.businessId, incidentId: incident.id,
        payload: { question: input.data.question }, issuedAt: iso(),
      });
    } catch {
      result = { outcome: "retry", code: "PRODUCT_UNREACHABLE" };
    }
    if (result.outcome !== "done") {
      await repo.updateAction(action.id, ["sending"], { status: "cancelled", leaseUntil: null, lastErrorCode: result.code, decisionNote: "The product could not search now.", updatedAt: iso() });
      await audit({ incidentId: incident.id, actionId: action.id, actorType: "human", actorId, event: "knowledge.search_failed", detail: { code: result.code } });
      throw new SuperAgentError(503, "SEARCH_UNAVAILABLE", "Trade could not search this business's knowledge right now. Try again later.");
    }
    const passages = result.passages ?? [];
    const status = passages.length ? "FOUND" : "NO_MATCH";
    const titles = passages.map(passage => passage.title).join(" | ").slice(0, 300);
    await repo.updateAction(action.id, ["sending"], { status: "done", leaseUntil: null, result: { code: status, passages: passages.length, titles }, updatedAt: iso() });
    await audit({ incidentId: incident.id, actionId: action.id, actorType: "human", actorId, event: "knowledge.searched", detail: { passages: passages.length, titles } });
    return { status, passages };
  }

  async function overview(query: { status?: Incident["status"] }) {
    const incidents = await repo.listIncidents({ ...(query.status ? { status: query.status } : {}), limit: 100 });
    const actions = incidents.length ? await repo.listActions({ incidentIds: incidents.map(incident => incident.id), limit: 500 }) : [];
    const exceptions = await repo.listActions({ statuses: ["exception"], limit: 100 });
    const settings = await repo.getSettings();
    return {
      paused: settings.paused,
      incidents: incidents.map(incident => ({ ...incident, actions: actions.filter((action: SuperAgentAction) => action.incidentId === incident.id) })),
      exceptions,
    };
  }

  async function incidentDetail(id: string) {
    if (!z.string().uuid().safeParse(id).success) throw new SuperAgentError(404, "NOT_FOUND", "Incident not found.");
    const incident = await repo.getIncident(id);
    if (!incident) throw new SuperAgentError(404, "NOT_FOUND", "Incident not found.");
    const [actions, auditLog] = await Promise.all([repo.listActions({ incidentIds: [id], limit: 100 }), repo.listAudit(id)]);
    return { incident, actions, audit: auditLog };
  }

  async function setPaused(raw: unknown, actorId: string) {
    const input = z.object({ paused: z.boolean() }).strict().safeParse(raw);
    if (!input.success) throw new SuperAgentError(400, "INVALID_INPUT", "Send { paused: true } or { paused: false }.");
    const settings = await repo.setPaused(input.data.paused, actorId, iso());
    await audit({ incidentId: null, actionId: null, actorType: "human", actorId, event: input.data.paused ? "super_agent.paused" : "super_agent.resumed", detail: {} });
    return settings;
  }

  return { receive, processEvents, sendActions, approve: (id: string, raw: unknown, actorId: string) => decide(id, true, raw, actorId),
    reject: (id: string, raw: unknown, actorId: string) => decide(id, false, raw, actorId), retry, overview, incidentDetail, setPaused, searchKnowledge };
}

export type SuperAgent = ReturnType<typeof createSuperAgent>;
