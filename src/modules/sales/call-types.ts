// Call types and conversation styles for planned sales calls
// (docs/SALES_AGENT_CALL_PLANS_AND_RAG_IMPROVEMENTS.md section 2). Pure code, no database.
//
// A call type says WHY we are calling and what a good call looks like. A style says HOW Sophie talks.
// Both are fixed lists. The voice bridge keeps its own fixed wording for each value, so no free text a person
// typed into a plan ever becomes part of Sophie's instructions.
import type { SalesStage } from "./stages.js";

export const CALL_TYPES = ["intro", "qualification", "demo_booking", "demo_followup", "trial_checkin", "payment_nudge", "callback", "winback"] as const;
export type CallType = (typeof CALL_TYPES)[number];

export const CONVERSATION_STYLES = ["direct", "consultative"] as const;
export type ConversationStyle = (typeof CONVERSATION_STYLES)[number];

/** The answers Sophie can save with save_qualification. Matches qualificationSchema in service.ts. */
export const QUALIFICATION_FIELDS = ["decisionMaker", "teamSize", "currentSystem", "mainNeed", "interestLevel", "preferredContact"] as const;
export type QualificationField = (typeof QUALIFICATION_FIELDS)[number];

export type CallTypeConfig = {
  label: string;
  /** Lead stages this call makes sense for. A plan for any other stage is refused. */
  allowedFromStages: readonly SalesStage[];
  /** One sentence shown to staff and to Sophie as data. A plan may replace it. */
  objective: string;
  defaultStyle: ConversationStyle;
  /** Answers worth asking for on this call, minus any the lead already has. */
  mustCapture: readonly QualificationField[];
  /** A soft limit the brief passes on; Sophie wraps up politely near it. */
  maxMinutes: number;
};

const ALL_STAGES: readonly SalesStage[] = ["screen", "qualify", "demo", "trial", "paid", "active", "lost"];

export const CALL_TYPE_CONFIG: Readonly<Record<CallType, CallTypeConfig>> = {
  intro: {
    label: "First call", allowedFromStages: ["screen"], defaultStyle: "direct", maxMinutes: 4,
    objective: "Reach the right person, explain in one sentence why we are calling, and find out whether they are open to a short chat.",
    mustCapture: ["decisionMaker", "interestLevel"],
  },
  qualification: {
    label: "Qualification", allowedFromStages: ["screen", "qualify"], defaultStyle: "consultative", maxMinutes: 8,
    objective: "Learn how the business runs today and whether BMS Pro Trade fits.",
    mustCapture: ["decisionMaker", "teamSize", "currentSystem", "mainNeed", "interestLevel", "preferredContact"],
  },
  demo_booking: {
    label: "Book a demo", allowedFromStages: ["qualify", "demo"], defaultStyle: "direct", maxMinutes: 5,
    objective: "Agree a date and time for a demo.",
    mustCapture: ["preferredContact"],
  },
  demo_followup: {
    label: "After a demo", allowedFromStages: ["demo", "trial"], defaultStyle: "consultative", maxMinutes: 8,
    objective: "Answer questions and objections after the demo and agree a next step.",
    mustCapture: ["interestLevel", "mainNeed"],
  },
  trial_checkin: {
    label: "Trial check-in", allowedFromStages: ["trial"], defaultStyle: "consultative", maxMinutes: 6,
    objective: "Find out how the trial is going and what is getting in the way.",
    mustCapture: ["interestLevel", "mainNeed"],
  },
  payment_nudge: {
    label: "Trial ending", allowedFromStages: ["trial"], defaultStyle: "direct", maxMinutes: 5,
    objective: "Find out what is stopping them from continuing after the trial and answer plan questions.",
    mustCapture: ["interestLevel"],
  },
  callback: {
    label: "Promised call back", allowedFromStages: ALL_STAGES, defaultStyle: "direct", maxMinutes: 5,
    objective: "Do what was promised on the earlier call.",
    mustCapture: [],
  },
  winback: {
    label: "Check back in", allowedFromStages: ["lost"], defaultStyle: "direct", maxMinutes: 3,
    objective: "One respectful check on whether anything has changed. Accept a no straight away.",
    mustCapture: ["interestLevel"],
  },
};

export const isCallType = (value: unknown): value is CallType => typeof value === "string" && (CALL_TYPES as readonly string[]).includes(value);
export const isConversationStyle = (value: unknown): value is ConversationStyle =>
  typeof value === "string" && (CONVERSATION_STYLES as readonly string[]).includes(value);

/** The call type used when a plan does not name one, so older screens that send no type keep working. */
export function defaultCallType(stage: SalesStage): CallType {
  switch (stage) {
    case "screen": return "intro";
    case "qualify": return "qualification";
    case "demo": return "demo_followup";
    case "trial": return "trial_checkin";
    case "lost": return "winback";
    default: return "callback";
  }
}

export function callTypeAllowedFor(callType: CallType, stage: SalesStage): boolean {
  return CALL_TYPE_CONFIG[callType].allowedFromStages.includes(stage);
}

/** Answers this call should still ask for: the type's list minus what the lead already told us. */
export function missingAnswers(callType: CallType, saved: Record<string, unknown>): QualificationField[] {
  return CALL_TYPE_CONFIG[callType].mustCapture.filter(field => saved[field] === undefined || saved[field] === null || saved[field] === "");
}
