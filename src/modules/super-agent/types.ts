export const LINK_EVENT_TYPES = ["mailbox.disconnected", "mailbox.reconnected", "mailbox.removed"] as const;
export type LinkEventType = (typeof LINK_EVENT_TYPES)[number];

export type LinkEvent = {
  eventId: string;
  product: "trade";
  businessId: string;
  type: LinkEventType;
  occurredAt: string;
  /** Codes and ids only, never message content or personal details. */
  detail: { connectionId?: string; provider?: string; code?: string };
  status: "pending" | "processing" | "processed" | "ignored" | "failed";
  incidentId: string | null;
  attempts: number;
  receivedAt: string;
};

export type IncidentKind = "mailbox_disconnected";
export type Incident = {
  id: string;
  product: "trade";
  businessId: string;
  kind: IncidentKind;
  status: "open" | "resolved" | "closed";
  summary: string;
  openedByEvent: string | null;
  openedAt: string;
  updatedAt: string;
  resolvedAt: string | null;
};

export type ActionType = "owner.notify_mailbox_reconnect" | "business.knowledge_search";
export type PolicyResult = "allow" | "needs_approval" | "blocked";
export type ActionStatus = "awaiting_approval" | "approved" | "rejected" | "blocked" | "sending" | "done" | "exception" | "cancelled";

export type SuperAgentAction = {
  id: string;
  incidentId: string;
  product: "trade";
  businessId: string;
  type: ActionType;
  /** connectionId for a mailbox task; question for a knowledge search (typed by a super admin). */
  payload: { connectionId?: string; question?: string };
  policyResult: PolicyResult;
  status: ActionStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string;
  attempts: number;
  leaseUntil: string | null;
  nextAttemptAt: string | null;
  lastErrorCode: string | null;
  result: Record<string, string | number | boolean | null> | null;
  createdAt: string;
  updatedAt: string;
};

export type ActionPatch = Partial<Pick<SuperAgentAction,
  "status" | "decidedBy" | "decidedAt" | "decisionNote" | "leaseUntil" | "nextAttemptAt" | "lastErrorCode" | "result" | "updatedAt">>;

export type AuditEntry = {
  id?: string;
  incidentId: string | null;
  actionId: string | null;
  actorType: "system" | "human" | "product";
  actorId: string;
  event: string;
  detail: Record<string, string | number | boolean | null>;
  createdAt: string;
};
