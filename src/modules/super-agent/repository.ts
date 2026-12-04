import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";
import type { ActionPatch, ActionStatus, AuditEntry, Incident, LinkEvent, SuperAgentAction } from "./types.js";

/** Super Agent storage. The Supabase version is below; tests use an in-memory one. */
export interface SuperAgentRepository {
  /** False when the event id was already received. */
  insertEvent(event: LinkEvent): Promise<boolean>;
  claimEvents(limit: number, leaseSeconds: number): Promise<LinkEvent[]>;
  finishEvent(eventId: string, status: "processed" | "ignored" | "failed", incidentId: string | null, at: string): Promise<void>;

  findOpenIncident(product: "trade", businessId: string, kind: Incident["kind"]): Promise<Incident | null>;
  /** Returns the open incident for the business and kind, creating it when there is none. */
  openIncident(incident: Incident): Promise<{ incident: Incident; created: boolean }>;
  updateIncident(id: string, patch: Partial<Pick<Incident, "status" | "summary" | "updatedAt" | "resolvedAt">>): Promise<Incident | null>;
  getIncident(id: string): Promise<Incident | null>;
  listIncidents(query: { status?: Incident["status"]; limit: number }): Promise<Incident[]>;

  insertAction(action: SuperAgentAction): Promise<SuperAgentAction>;
  getAction(id: string): Promise<SuperAgentAction | null>;
  listActions(query: { incidentIds?: string[]; statuses?: readonly ActionStatus[]; limit: number }): Promise<SuperAgentAction[]>;
  updateAction(id: string, fromStatuses: readonly ActionStatus[], patch: ActionPatch): Promise<SuperAgentAction | null>;
  claimActions(limit: number, leaseSeconds: number): Promise<SuperAgentAction[]>;

  audit(entry: AuditEntry): Promise<void>;
  listAudit(incidentId: string): Promise<AuditEntry[]>;

  getSettings(): Promise<{ paused: boolean; updatedBy: string; updatedAt: string }>;
  setPaused(paused: boolean, actorId: string, at: string): Promise<{ paused: boolean; updatedBy: string; updatedAt: string }>;
}

type Row = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" ? value : "");
const strOrNull = (value: unknown) => (typeof value === "string" ? value : null);

const toEvent = (row: Row): LinkEvent => ({
  eventId: str(row.event_id), product: "trade", businessId: str(row.business_id), type: str(row.type) as LinkEvent["type"],
  occurredAt: str(row.occurred_at), detail: (row.detail ?? {}) as LinkEvent["detail"], status: str(row.status) as LinkEvent["status"],
  incidentId: strOrNull(row.incident_id), attempts: Number(row.attempts ?? 0), receivedAt: str(row.received_at),
});

const toIncident = (row: Row): Incident => ({
  id: str(row.id), product: "trade", businessId: str(row.business_id), kind: str(row.kind) as Incident["kind"],
  status: str(row.status) as Incident["status"], summary: str(row.summary), openedByEvent: strOrNull(row.opened_by_event),
  openedAt: str(row.opened_at), updatedAt: str(row.updated_at), resolvedAt: strOrNull(row.resolved_at),
});

const toAction = (row: Row): SuperAgentAction => ({
  id: str(row.id), incidentId: str(row.incident_id), product: "trade", businessId: str(row.business_id),
  type: str(row.type) as SuperAgentAction["type"], payload: (row.payload ?? {}) as SuperAgentAction["payload"],
  policyResult: str(row.policy_result) as SuperAgentAction["policyResult"], status: str(row.status) as ActionStatus,
  decidedBy: strOrNull(row.decided_by), decidedAt: strOrNull(row.decided_at), decisionNote: str(row.decision_note),
  attempts: Number(row.attempts ?? 0), leaseUntil: strOrNull(row.lease_until), nextAttemptAt: strOrNull(row.next_attempt_at),
  lastErrorCode: strOrNull(row.last_error_code), result: (row.result ?? null) as SuperAgentAction["result"],
  createdAt: str(row.created_at), updatedAt: str(row.updated_at),
});

const actionColumns: Record<keyof ActionPatch, string> = {
  status: "status", decidedBy: "decided_by", decidedAt: "decided_at", decisionNote: "decision_note", leaseUntil: "lease_until",
  nextAttemptAt: "next_attempt_at", lastErrorCode: "last_error_code", result: "result", updatedAt: "updated_at",
};

function columns(patch: object, map: Record<string, string>): Row {
  const row: Row = {};
  for (const [key, value] of Object.entries(patch)) if (map[key] && value !== undefined) row[map[key]] = value;
  return row;
}

function database(): SupabaseClient {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new Error("Super Agent storage is not configured.");
  return createSupabaseClient(url, key);
}

function fail(what: string): never {
  throw new Error(`Super Agent storage failed: ${what}. Check that scripts/add-super-agent.sql has been applied.`);
}

export function createSupabaseSuperAgentRepository(client: () => SupabaseClient = database): SuperAgentRepository {
  return {
    async insertEvent(event) {
      const result = await client().from("agent_link_events").insert({
        event_id: event.eventId, product: event.product, business_id: event.businessId, type: event.type,
        occurred_at: event.occurredAt, detail: event.detail, status: "pending", received_at: event.receivedAt,
      });
      if (result.error?.code === "23505") return false;
      if (result.error) fail("insert event");
      return true;
    },
    async claimEvents(limit, leaseSeconds) {
      const result = await client().rpc("claim_agent_link_events", { p_limit: limit, p_lease_seconds: leaseSeconds });
      if (result.error) fail("claim events");
      return ((result.data ?? []) as Row[]).map(toEvent);
    },
    async finishEvent(eventId, status, incidentId, at) {
      const result = await client().from("agent_link_events").update({ status, incident_id: incidentId, processed_at: at, lease_until: null }).eq("event_id", eventId);
      if (result.error) fail("finish event");
    },

    async findOpenIncident(product, businessId, kind) {
      const result = await client().from("super_agent_incidents").select("*").eq("product", product).eq("business_id", businessId).eq("kind", kind).eq("status", "open").maybeSingle();
      if (result.error) fail("find incident");
      return result.data ? toIncident(result.data as Row) : null;
    },
    async openIncident(incident) {
      const result = await client().from("super_agent_incidents").insert({
        id: incident.id, product: incident.product, business_id: incident.businessId, kind: incident.kind, status: "open",
        summary: incident.summary, opened_by_event: incident.openedByEvent, opened_at: incident.openedAt, updated_at: incident.updatedAt,
      }).select("*").single();
      if (result.error?.code === "23505") {
        const existing = await this.findOpenIncident(incident.product, incident.businessId, incident.kind);
        if (!existing) fail("open incident");
        return { incident: existing, created: false };
      }
      if (result.error) fail("open incident");
      return { incident: toIncident(result.data as Row), created: true };
    },
    async updateIncident(id, patch) {
      const row: Row = {};
      if (patch.status) row.status = patch.status;
      if (patch.summary !== undefined) row.summary = patch.summary;
      if (patch.updatedAt) row.updated_at = patch.updatedAt;
      if (patch.resolvedAt !== undefined) row.resolved_at = patch.resolvedAt;
      const result = await client().from("super_agent_incidents").update(row).eq("id", id).select("*").maybeSingle();
      if (result.error) fail("update incident");
      return result.data ? toIncident(result.data as Row) : null;
    },
    async getIncident(id) {
      const result = await client().from("super_agent_incidents").select("*").eq("id", id).maybeSingle();
      if (result.error) fail("read incident");
      return result.data ? toIncident(result.data as Row) : null;
    },
    async listIncidents(query) {
      let request = client().from("super_agent_incidents").select("*");
      if (query.status) request = request.eq("status", query.status);
      const result = await request.order("updated_at", { ascending: false }).limit(query.limit);
      if (result.error) fail("list incidents");
      return ((result.data ?? []) as Row[]).map(toIncident);
    },

    async insertAction(action) {
      const result = await client().from("super_agent_actions").insert({
        id: action.id, incident_id: action.incidentId, product: action.product, business_id: action.businessId, type: action.type,
        payload: action.payload, policy_result: action.policyResult, status: action.status, created_at: action.createdAt, updated_at: action.updatedAt,
      }).select("*").single();
      if (result.error) fail("insert action");
      return toAction(result.data as Row);
    },
    async getAction(id) {
      const result = await client().from("super_agent_actions").select("*").eq("id", id).maybeSingle();
      if (result.error) fail("read action");
      return result.data ? toAction(result.data as Row) : null;
    },
    async listActions(query) {
      let request = client().from("super_agent_actions").select("*");
      if (query.incidentIds) request = request.in("incident_id", query.incidentIds);
      if (query.statuses) request = request.in("status", [...query.statuses]);
      const result = await request.order("created_at", { ascending: false }).limit(query.limit);
      if (result.error) fail("list actions");
      return ((result.data ?? []) as Row[]).map(toAction);
    },
    async updateAction(id, fromStatuses, patch) {
      const result = await client().from("super_agent_actions").update(columns(patch, actionColumns)).eq("id", id).in("status", [...fromStatuses]).select("*").maybeSingle();
      if (result.error) fail("update action");
      return result.data ? toAction(result.data as Row) : null;
    },
    async claimActions(limit, leaseSeconds) {
      const result = await client().rpc("claim_super_agent_actions", { p_limit: limit, p_lease_seconds: leaseSeconds });
      if (result.error) fail("claim actions");
      return ((result.data ?? []) as Row[]).map(toAction);
    },

    async audit(entry) {
      const result = await client().from("super_agent_audit_log").insert({
        incident_id: entry.incidentId, action_id: entry.actionId, actor_type: entry.actorType, actor_id: entry.actorId,
        event: entry.event, detail: entry.detail, created_at: entry.createdAt,
      });
      if (result.error) fail("write audit");
    },
    async listAudit(incidentId) {
      const result = await client().from("super_agent_audit_log").select("*").eq("incident_id", incidentId).order("created_at").limit(500);
      if (result.error) fail("read audit");
      return ((result.data ?? []) as Row[]).map(row => ({
        id: str(row.id), incidentId: strOrNull(row.incident_id), actionId: strOrNull(row.action_id),
        actorType: str(row.actor_type) as AuditEntry["actorType"], actorId: str(row.actor_id), event: str(row.event),
        detail: (row.detail ?? {}) as AuditEntry["detail"], createdAt: str(row.created_at),
      }));
    },

    async getSettings() {
      const result = await client().from("super_agent_settings").select("paused,updated_by,updated_at").eq("id", "global").maybeSingle();
      if (result.error) fail("read settings");
      const row = result.data as { paused?: boolean; updated_by?: string; updated_at?: string } | null;
      return { paused: row?.paused === true, updatedBy: row?.updated_by ?? "system", updatedAt: row?.updated_at ?? "" };
    },
    async setPaused(paused, actorId, at) {
      const result = await client().from("super_agent_settings").upsert({ id: "global", paused, updated_by: actorId, updated_at: at }, { onConflict: "id" })
        .select("paused,updated_by,updated_at").single();
      if (result.error) fail("save settings");
      const row = result.data as { paused: boolean; updated_by: string; updated_at: string };
      return { paused: row.paused, updatedBy: row.updated_by, updatedAt: row.updated_at };
    },
  };
}
