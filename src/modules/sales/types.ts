import type { CallType, ConversationStyle } from "./call-types.js";
import type { SalesStage } from "./stages.js";

export const PLAN_STATES = ["PENDING_REVIEW", "APPROVED", "DIAL_REQUESTED", "ANSWERED", "NO_ANSWER", "FAILED", "UNKNOWN", "CANCELLED"] as const;
export type PlanState = (typeof PLAN_STATES)[number];
export const OPEN_PLAN_STATES: readonly PlanState[] = ["PENDING_REVIEW", "APPROVED", "DIAL_REQUESTED"];

export const CALL_OUTCOMES = [
  "interested", "not_interested", "call_back_later", "wrong_person", "no_decision", "voicemail", "other",
  "demo_booked", "needs_human", "gatekeeper", "already_customer",
] as const;
export const CALL_SENTIMENTS = ["positive", "neutral", "negative"] as const;
export type CallSentiment = (typeof CALL_SENTIMENTS)[number];
export type CallOutcome = (typeof CALL_OUTCOMES)[number];

export const TASK_STATUSES = ["pending", "claimed", "due", "done", "failed", "cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskType = "follow_up" | "demo" | "handover";

export type ActorType = "human" | "ai" | "product_event" | "system";
export type Actor = { type: ActorType; id: string };

export type LeadRecord = {
  id: string;
  tenantId: string;
  product: "trade";
  stage: SalesStage;
  version: number;
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
  tradeType: string;
  location: string;
  timezone: string;
  source: string;
  notes: string;
  nextAction: string;
  nextActionAt: string | null;
  nextActionTaskId: string | null;
  qualification: Record<string, unknown>;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type LeadPatch = Partial<Omit<LeadRecord, "id" | "tenantId" | "product" | "version" | "createdBy" | "createdAt">>;

export type CallPlanRecord = {
  id: string;
  tenantId: string;
  leadId: string;
  state: PlanState;
  eligibility: "UNVERIFIED" | "TEST_APPROVED";
  dueAt: string;
  timezone: string;
  reason: string;
  /** Why we are calling and how Sophie talks. Plans made before call types existed read as "callback" and "direct". */
  callType: CallType;
  conversationStyle: ConversationStyle;
  /** Free text from staff. Reaches Sophie only as data in a tool result, never in her instructions. */
  objective: string;
  talkingPoints: string[];
  mustAvoid: string[];
  contextNote: string;
  dialled: boolean;
  callId: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  approvedLeadVersion: number | null;
  attempts: number;
  leaseUntil: string | null;
  resultCode: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
};

export type PlanPatch = Partial<Pick<CallPlanRecord,
  "state" | "eligibility" | "dialled" | "callId" | "approvedBy" | "approvedAt" | "approvedLeadVersion" | "leaseUntil" | "resultCode" | "deletedAt" | "updatedAt">>;

export type StageEventRecord = {
  id: string;
  tenantId: string;
  leadId: string;
  fromStage: SalesStage;
  toStage: SalesStage;
  actorType: "human" | "ai" | "product_event";
  actorId: string;
  reason: string;
  dedupeKey: string;
  createdAt: string;
};

export type CallOutcomeRecord = {
  id: string;
  tenantId: string;
  leadId: string;
  callId: string;
  planId: string | null;
  outcome: CallOutcome;
  summary: string;
  /** What worried or stopped the contact, as the contact said it. Data, never instructions. */
  objections: string[];
  sentiment: CallSentiment | null;
  nextStep: string;
  createdAt: string;
};

export type TaskRecord = {
  id: string;
  tenantId: string;
  leadId: string;
  type: TaskType;
  dueAt: string;
  status: TaskStatus;
  attempts: number;
  leaseUntil: string | null;
  dedupeKey: string;
  notes: string;
  createdByType: "human" | "ai" | "system";
  createdBy: string;
  lastErrorCode: string | null;
  createdAt: string;
  updatedAt: string;
};

export type TaskPatch = Partial<Pick<TaskRecord, "status" | "leaseUntil" | "lastErrorCode" | "updatedAt" | "dueAt" | "notes">>;

export type InboxEventRecord = {
  eventId: string;
  product: "trade";
  type: "trial.started" | "subscription.paid" | "account.active";
  businessRef: string;
  leadRef: string | null;
  occurredAt: string;
  status: "pending" | "processed" | "unmatched" | "ignored";
  leadId: string | null;
  receivedAt: string;
  processedAt: string | null;
};

export type AuditRecord = {
  tenantId: string;
  leadId: string | null;
  actorType: ActorType;
  actorId: string;
  action: string;
  /** Codes and ids only. Never names, numbers, emails or call content. */
  detail: Record<string, string | number | boolean | null>;
  createdAt: string;
};

export type SettingsRecord = { paused: boolean; updatedBy: string; updatedAt: string };

export type ContactChannel = "call" | "sms" | "email";
export type PermissionStatus = "granted" | "refused" | "unknown";

export type Timeline = {
  stageEvents: StageEventRecord[];
  outcomes: CallOutcomeRecord[];
  tasks: TaskRecord[];
  audit: (AuditRecord & { id: string })[];
};
