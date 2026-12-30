import { CALL_TYPES, type CallType } from "./call-types.js";
import { isRuleTextKey, type RuleRecord, type RuleRoute, type RuleVersionKey } from "./call-rules.js";

/**
 * Editable Tinara call scripts (Sophie Inbox > Call scripts). Everything here only ever REPLACES a built-in default
 * (src/modules/sales/call-script-defaults.ts, which mirrors the voice bridge). An empty field means "use the default".
 * See docs/Tinara-Call-Scripts-Plan.md.
 */
export const SHARED_KEY = "_shared" as const;
export type ScriptKey = CallType | typeof SHARED_KEY;
export const SCRIPT_KEYS: readonly ScriptKey[] = [...CALL_TYPES, SHARED_KEY];
export const isScriptKey = (value: unknown): value is ScriptKey => typeof value === "string" && (SCRIPT_KEYS as readonly string[]).includes(value);
export type ScriptState = "draft" | "published" | "archived";

export type ScriptFields = {
  /** False means "use the defaults for this call type". It never stops calls. */
  useCustom: boolean;
  opening: string | null;
  /** Backend only: chosen at dispatch for a lead with call memory. */
  openingReturning: string | null;
  askForContact: boolean;
  /** Null means the default for the call type (on, except after a demo). */
  offerDemo: boolean | null;
  behaviourText: string | null;
  /** Team notes, added last and marked lower priority than every rule. */
  behaviourNotes: string | null;
  // The shared row only:
  styleDirectText: string | null;
  styleConsultativeText: string | null;
  demoOfferText: string | null;
  structureText: string | null;
  structureReturningText: string | null;
};

export type ScriptRecord = ScriptFields & {
  id: string;
  tenantId: string;
  product: "trade";
  callType: ScriptKey;
  version: number;
  state: ScriptState;
  changeReason: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
};

export const EMPTY_FIELDS: ScriptFields = Object.freeze({
  useCustom: true, opening: null, openingReturning: null, askForContact: true, offerDemo: null, behaviourText: null, behaviourNotes: null,
  styleDirectText: null, styleConsultativeText: null, demoOfferText: null, structureText: null, structureReturningText: null,
});

const TYPE_ONLY_FIELDS = ["opening", "openingReturning", "offerDemo", "behaviourText"] as const;
const SHARED_ONLY_FIELDS = ["styleDirectText", "styleConsultativeText", "demoOfferText", "structureText", "structureReturningText"] as const;

export type ScriptProblem = { field: string; code: string; message: string };

export const MAX_OPENING_CHARS = 300;
export const MAX_OPENING_BYTES = 900;
export const MAX_TEXT_CHARS = 1500;
/** Team notes on the shared settings. The voice bridge drops anything longer, so the page must not accept it. */
export const MAX_SHARED_NOTES_CHARS = 800;
export const MAX_TOTAL_CHARS = 12_000;
const ALLOWED_PLACEHOLDERS = ["contactName", "callbackPhrase", "ask"];
const BAD_OPENING_CHARS = /["\\\u0000-\u001f]/;
const LINK_OR_LONG_NUMBER = /https?:\/\/|www\.|\b\d{8,}\b/i;
const PRICE = /[$€£]\s?\d|\b\d+(?:\.\d{1,2})?\s?(?:dollars?|aud|usd)\b/i;
// A speed bump only. It is easy to get around and can block honest text, so it is not a security control: the real controls are
// super admin only, the order of the instructions (team notes last), audit and rollback.
const BLOCKED_PHRASE = /ignore (?:all |any )?(?:previous|prior|above)|you are now|disregard (?:the|all|any|your)|system prompt|reveal your/i;
const TOOL_NAMES = [
  "get_lead_context", "save_qualification", "record_call_outcome", "get_next_action", "schedule_follow_up", "suppress_contact", "get_plan_facts",
  "request_human_handoff", "stop_recording", "send_demo_link", "offer_demo_slots", "hold_demo_slot", "confirm_demo_booking", "get_feature_facts",
  "search_sales_knowledge", "get_call_script",
];

const problem = (field: string, code: string, message: string): ScriptProblem => ({ field, code, message });

/** Checks one opening template. Mirrors the bridge's parseScript, which checks it again before a call. */
export function checkOpening(value: string, field: string): ScriptProblem[] {
  const out: ScriptProblem[] = [];
  if (value.length > MAX_OPENING_CHARS || Buffer.byteLength(value) > MAX_OPENING_BYTES) out.push(problem(field, "SCRIPT_TOO_LONG", `Keep the opening under ${MAX_OPENING_CHARS} characters.`));
  if (BAD_OPENING_CHARS.test(value)) out.push(problem(field, "SCRIPT_BAD_CHARACTERS", "The opening can not contain quote marks, backslashes or new lines."));
  if (!/\bTinara\b/i.test(value) || !/\bAI\b/.test(value)) out.push(problem(field, "SCRIPT_NO_AI_DISCLOSURE", "The opening must say Tinara is an AI assistant."));
  if (!/BMS Pro Trade/i.test(value)) out.push(problem(field, "SCRIPT_WRONG_BRAND", "The opening must name BMS Pro Trade."));
  for (const match of value.matchAll(/\{(\w+)\}/g)) {
    if (!ALLOWED_PLACEHOLDERS.includes(match[1] ?? "")) out.push(problem(field, "SCRIPT_UNKNOWN_PLACEHOLDER", `{${match[1]}} is not allowed. Use {contactName}, {callbackPhrase} or {ask}.`));
  }
  if (value.includes("{contactName}") && value.includes("{ask}")) out.push(problem(field, "SCRIPT_NAME_TWICE", "Use {ask} or {contactName}, not both, or the name is said twice."));
  return out;
}

function checkText(value: string, field: string, max: number): ScriptProblem[] {
  const out: ScriptProblem[] = [];
  if (value.length > max) out.push(problem(field, "SCRIPT_TOO_LONG", `Keep this under ${max} characters.`));
  if (LINK_OR_LONG_NUMBER.test(value)) out.push(problem(field, "SCRIPT_CONTACT_DETAILS", "Links and phone numbers are not allowed."));
  if (PRICE.test(value)) out.push(problem(field, "SCRIPT_PRICE", "Prices come from the price list, not from a script."));
  if (BLOCKED_PHRASE.test(value)) out.push(problem(field, "SCRIPT_BLOCKED_PHRASE", "This wording tries to change Tinara's rules."));
  const tool = TOOL_NAMES.find(name => value.includes(name));
  if (tool) out.push(problem(field, "SCRIPT_TOOL_NAME", `Do not name the tool ${tool}. Tool behaviour is fixed.`));
  return out;
}

/** Problems block saving or publishing. Warnings are shown but never block. */
export function validateFields(key: ScriptKey, fields: ScriptFields): { problems: ScriptProblem[]; warnings: ScriptProblem[] } {
  const problems: ScriptProblem[] = [];
  const warnings: ScriptProblem[] = [];
  const shared = key === SHARED_KEY;
  for (const field of shared ? TYPE_ONLY_FIELDS : SHARED_ONLY_FIELDS) {
    const value = fields[field];
    if (value !== null && value !== "") problems.push(problem(field, "SCRIPT_FIELD_NOT_ALLOWED", shared ? "This setting belongs to a call type, not the shared settings." : "This setting belongs to the shared settings, not a call type."));
  }
  if (fields.opening) problems.push(...checkOpening(fields.opening, "opening"));
  if (fields.openingReturning) problems.push(...checkOpening(fields.openingReturning, "openingReturning"));
  for (const field of ["behaviourText", "behaviourNotes", "styleDirectText", "styleConsultativeText", "demoOfferText", "structureText", "structureReturningText"] as const) {
    const value = fields[field];
    if (value) problems.push(...checkText(value, field, shared && field === "behaviourNotes" ? MAX_SHARED_NOTES_CHARS : MAX_TEXT_CHARS));
  }
  const total = (["behaviourText", "behaviourNotes", "styleDirectText", "styleConsultativeText", "demoOfferText", "structureText", "structureReturningText"] as const)
    .reduce((sum, field) => sum + (fields[field]?.length ?? 0), 0);
  if (total > MAX_TOTAL_CHARS) problems.push(problem("behaviourText", "SCRIPT_TOO_BIG", `All custom text together must stay under ${MAX_TOTAL_CHARS} characters.`));
  if (!shared && !fields.askForContact) warnings.push(problem("askForContact", "SCRIPT_NO_ASK", "Whoever answers may not be the contact. Tinara must reveal nothing about the lead until the contact is confirmed."));
  for (const field of ["structureText", "structureReturningText"] as const) {
    if (fields[field] && !/never ask who you are speaking with again|do not ask who you are speaking with/i.test(fields[field]!)) {
      warnings.push(problem(field, "SCRIPT_ORDER_MISSING_CONFIRMED_LINE", "The default says the opening already asked for the person, so Tinara never asks who she is speaking with again. Without it she may ask twice."));
    }
  }
  return { problems, warnings };
}

/** Plain text from a request: a string with its edges trimmed and whitespace tidied, or null when empty. */
export function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]/g, " ").trim();
  return text ? text : null;
}

export function cleanOpening(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text ? text : null;
}

/** Fills the placeholders in one pass, so text inside a value (such as a name) is never expanded again. Same rule as the bridge. */
export function renderOpening(template: string, input: { contactName?: string; isCallback?: boolean; askForContact?: boolean }): string {
  const who = (input.contactName ?? "").replace(/["\\\u0000-\u001f{}]/g, "").trim() || "the intended contact";
  const values: Record<string, string> = {
    contactName: who, callbackPhrase: input.isCallback ? ", calling you back" : "", ask: input.askForContact === false ? "" : `May I speak with ${who}?`,
  };
  return template.replace(/\{(contactName|callbackPhrase|ask)\}/g, (_match, key: string) => values[key] ?? "").replace(/\s+/g, " ").trim();
}

export type DialScript = { version: number; opening: string; askForContact: boolean };
export type InstructionScript = {
  version: number;
  behaviourText?: string; behaviourNotes?: string; sharedTone?: string; demoOfferText?: string; structureText?: string; structureReturningText?: string;
  styleText?: { direct?: string; consultative?: string };
  offerDemo?: boolean;
  /** Published protected rule texts by rule key, and the demo screens. Only edited ones are present; the rest use the built-in text. */
  rules?: Record<string, string>;
  demoRoutes?: RuleRoute[];
  /** Approved coaching lessons (Training Centre). Guidance only. */
  lessons?: string[];
};
/** call type (or _shared) to the version used, and "rule:<key>" to the version of a protected rule */
export type ScriptVersions = Partial<Record<ScriptKey | RuleVersionKey | `lesson:${string}`, number>>;

const custom = (row: ScriptRecord | undefined): row is ScriptRecord => Boolean(row && row.useCustom);

/** What goes in the dial request, and which versions were used. A lead with call memory gets the returning opening when there is one. */
export function buildDialScript(rows: ScriptRecord[], callType: CallType, options: { returning: boolean }): { script: DialScript | null; versions: ScriptVersions } {
  const typeRow = rows.find(row => row.callType === callType);
  const sharedRow = rows.find(row => row.callType === SHARED_KEY);
  const versions: ScriptVersions = {};
  if (custom(typeRow)) versions[callType] = typeRow.version;
  if (custom(sharedRow)) versions[SHARED_KEY] = sharedRow.version;
  if (!custom(typeRow)) return { script: null, versions };
  const opening = options.returning && typeRow.openingReturning ? typeRow.openingReturning : typeRow.opening;
  if (!opening || checkOpening(opening, "opening").length) return { script: null, versions };
  return { script: { version: typeRow.version, opening, askForContact: typeRow.askForContact }, versions };
}

/** What the call's setup-only tool returns, or null when nothing is customised. Empty values are left out so the bridge uses the defaults. */
export function buildInstructionScript(typeRow: ScriptRecord | undefined, sharedRow: ScriptRecord | undefined, ruleRows: RuleRecord[] = []): InstructionScript | null {
  const out: InstructionScript = { version: typeRow?.version ?? sharedRow?.version ?? 0 };
  let any = false;
  const set = <K extends keyof InstructionScript>(key: K, value: InstructionScript[K] | null | undefined) => { if (value !== null && value !== undefined && value !== "") { out[key] = value; any = true; } };
  if (custom(typeRow)) {
    set("behaviourText", typeRow.behaviourText); set("behaviourNotes", typeRow.behaviourNotes); set("offerDemo", typeRow.offerDemo);
  }
  if (custom(sharedRow)) {
    set("sharedTone", sharedRow.behaviourNotes); set("demoOfferText", sharedRow.demoOfferText);
    set("structureText", sharedRow.structureText); set("structureReturningText", sharedRow.structureReturningText);
    const styleText: NonNullable<InstructionScript["styleText"]> = {};
    if (sharedRow.styleDirectText) styleText.direct = sharedRow.styleDirectText;
    if (sharedRow.styleConsultativeText) styleText.consultative = sharedRow.styleConsultativeText;
    if (Object.keys(styleText).length) set("styleText", styleText);
  }
  // A rule row with no text and no data means "use the built-in text" and adds nothing.
  const rules: Record<string, string> = {};
  for (const row of ruleRows) {
    if (isRuleTextKey(row.ruleKey) && row.text) rules[row.ruleKey] = row.text;
    if (row.ruleKey === "demo_routes" && row.data?.length) { out.demoRoutes = row.data; any = true; }
  }
  if (Object.keys(rules).length) { out.rules = rules; any = true; }
  return any ? out : null;
}
