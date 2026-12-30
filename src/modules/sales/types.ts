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
  /** Why we are calling and how Tinara talks. Plans made before call types existed read as "callback" and "direct". */
  callType: CallType;
  conversationStyle: ConversationStyle;
  /** Free text from staff. Reaches Tinara only as data in a tool result, never in her instructions. */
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

/** A public holiday added from the Sales tab. An empty state means it applies nationally. */
export type HolidayRecord = { date: string; state: string; name: string; createdBy: string; createdAt: string };
export type ConsentPurpose = "requested" | "marketing";
/** What a person agreed to, per channel and purpose, with when and how. */
export type ConsentRecord = {
  tenantId: string; leadId: string; channel: ContactChannel; purpose: ConsentPurpose;
  status: "granted" | "withdrawn"; source: string; evidence: string; recordedAt: string;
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

/** A person's Do Not Call Register check on one number. Keyed by the number's hash, so it survives lead deletion. */
export type DncrCheckRecord = {
  id: string;
  tenantId: string;
  phoneHash: string;
  result: "not_registered" | "registered" | "exempt";
  /** Where the check came from (a wash reference or the exemption reason). Never a phone number. */
  reference: string;
  checkedAt: string;
  recordedBy: string;
  createdAt: string;
};

export const ACTION_TYPES = ["dial", "handover", "stop_recording", "demo_link", "demo_hold", "demo_booking", "provision_request", "provision_resolved"] as const;
export type ActionType = (typeof ACTION_TYPES)[number];
export const ACTION_STATES = ["requested", "confirmed", "answered", "no_answer", "failed", "unknown", "cancelled"] as const;
export type ActionState = (typeof ACTION_STATES)[number];

/**
 * One row per outside effect, keyed by an action id that is the same on every retry, so an effect is recorded once and
 * an unknown result is reconciled rather than repeated. Holds ids, a state and a code only: no phone numbers or speech.
 */
export type ActionRecord = {
  actionId: string;
  tenantId: string;
  leadId: string;
  type: ActionType;
  state: ActionState;
  /** Ties the action to the thing that caused it, such as the call plan id. */
  correlationId: string;
  code: string | null;
  createdAt: string;
  updatedAt: string;
};

export const DEMO_LINK_STATES = ["issued", "sent", "revoked", "expired"] as const;
export type DemoLinkState = (typeof DEMO_LINK_STATES)[number];
/** One signed demo link. Holds a link id and hashes only: never the token, a number or an address. */
export type DemoLinkRecord = {
  id: string;
  tenantId: string;
  leadId: string;
  callId: string;
  channel: "sms" | "email";
  /** Hash of the address or number the link was issued for (emailHash or phoneHash). The opener must match it. */
  recipientHash: string;
  state: DemoLinkState;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
};

export const DEMO_EVENT_TYPES = ["demo.link_opened", "demo.session_started", "demo.task_completed", "demo.no_show", "demo.rescheduled"] as const;
export type DemoEventType = (typeof DEMO_EVENT_TYPES)[number];
/** A signed fact from the demo environment. Only demo.task_completed counts as a completed demo. */
export type DemoEventRecord = {
  eventId: string;
  tenantId: string;
  leadId: string | null;
  linkId: string | null;
  type: DemoEventType;
  task: string | null;
  device: string | null;
  status: "processed" | "rejected";
  code: string | null;
  occurredAt: string;
  receivedAt: string;
};

export type HandoffRecord = {
  leadId: string;
  tenantId: string;
  state: import("./handoff.js").HandoffState;
  updatedBy: string;
  updatedAt: string;
};

/** Raw counts for a period, read by the funnel report. Counts only: no names, numbers or speech. */
export type MetricsFacts = {
  answeredCalls: number;
  noAnswerCalls: number;
  failedCalls: number;
  /** Saved call results by outcome, for calls finished in the period. */
  outcomes: Record<string, number>;
  /** Processed demo events by type, in the period. */
  demoEvents: Record<string, number>;
  rejectedDemoEvents: number;
  demoBookingsConfirmed: number;
  optOuts: number;
  failedLinks: number;
  /** Receipts whose result is still unknown (all time). */
  unknownActions: number;
  duplicateActions: number;
  /** Leads now in each handoff state (all time). */
  handoffs: Record<string, number>;
};

export const STOP_CODES = ["unauthorised_dial", "unauthorised_send", "wrong_billing", "tenant_leak", "misrepresented_feature", "unresolved_record_state", "opt_out_rate", "unknown_results", "over_budget"] as const;
export type StopCode = (typeof STOP_CODES)[number];
/** A stop condition. While one is open the Sales Agent stays paused and only a person can clear it. */
export type StopRecord = {
  id: string;
  tenantId: string;
  code: StopCode;
  detail: string;
  raisedBy: string;
  raisedAt: string;
  clearedBy: string | null;
  clearedReason: string | null;
  clearedAt: string | null;
};

export const SIGNOFF_AREAS = ["compliance", "engineering", "product", "support", "owner"] as const;
export type SignoffArea = (typeof SIGNOFF_AREAS)[number];
/** A named person's sign-off for one area, with a reference to the evidence they reviewed. */
export type SignoffRecord = { area: SignoffArea; signedBy: string; evidenceRef: string; signedAt: string };
