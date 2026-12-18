import { CALL_SCRIPT_DEFAULTS } from "./call-script-defaults.js";
import { DEMO_ROUTES } from "./demo-routes.js";

/**
 * The protected rules of a Tinara call (docs/Tinara-Call-Scripts-Plan.md, step 7): booking, link, handoff, recording, brief, campaign,
 * the core safety text and the demo screens. They are editable, but each edit is only accepted while the text still says what makes the
 * rule work (the patterns come from the voice bridge, which checks them again before a call), and publishing needs extra confirmation.
 */
export const RULE_TEXT_KEYS = [
  "brief", "campaign", "handoff", "handoff_none", "stop_recording", "stop_recording_none", "booking", "booking_none", "booking_call_none",
  "link", "link_none", "safety_start", "safety_end",
] as const;
export const RULE_KEYS = [...RULE_TEXT_KEYS, "demo_routes"] as const;
export type RuleTextKey = (typeof RULE_TEXT_KEYS)[number];
export type RuleKey = (typeof RULE_KEYS)[number];
export const isRuleKey = (value: unknown): value is RuleKey => typeof value === "string" && (RULE_KEYS as readonly string[]).includes(value);
export const isRuleTextKey = (value: unknown): value is RuleTextKey => typeof value === "string" && (RULE_TEXT_KEYS as readonly string[]).includes(value);
/** How a rule's version is named in the versions a call used. */
export type RuleVersionKey = `rule:${RuleKey}`;
export const ruleVersionKey = (key: RuleKey): RuleVersionKey => `rule:${key}`;

export type RuleRoute = { id: string; enabled: boolean; label?: string };
export type RuleState = "draft" | "published" | "archived";
export type RuleRecord = {
  id: string;
  tenantId: string;
  ruleKey: RuleKey;
  version: number;
  state: RuleState;
  /** The edited text, or null for "use the built-in text" (publishing that is how a rule is reset). */
  text: string | null;
  /** demo_routes only. */
  data: RuleRoute[] | null;
  changeReason: string;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
};

export type RuleMeta = { key: RuleKey; label: string; group: "Tools" | "Compliance" | "Safety" | "Demo"; description: string; usedWhen: string };
export const RULE_META: readonly RuleMeta[] = [
  { key: "brief", label: "Call brief rule", group: "Safety", description: "How Tinara treats the call brief that staff write when they plan a call.", usedWhen: "Every call with a brief" },
  { key: "campaign", label: "Campaign rule", group: "Compliance", description: "What she says when asked who is responsible for the call and how to complain. The campaign details themselves come from the server settings.", usedWhen: "Every call" },
  { key: "handoff", label: "Handoff rule (with the handoff tool)", group: "Tools", description: "Cancel, refund, discount, number porting and fault requests go to a person.", usedWhen: "The handoff tool is available" },
  { key: "handoff_none", label: "Handoff rule (without the tool)", group: "Tools", description: "The same requests when no handoff tool exists.", usedWhen: "The handoff tool is not available" },
  { key: "stop_recording", label: "Recording rule (with the tool)", group: "Compliance", description: "What she does when asked to stop recording.", usedWhen: "The stop-recording tool is available" },
  { key: "stop_recording_none", label: "Recording rule (without the tool)", group: "Compliance", description: "What she says when recording can not be changed.", usedWhen: "The stop-recording tool is not available" },
  { key: "booking", label: "Booking rule (with the tools)", group: "Tools", description: "How she offers, holds and confirms a demo time.", usedWhen: "All three booking tools are available" },
  { key: "booking_none", label: "Booking rule (without the tools)", group: "Tools", description: "What she says when she can not book.", usedWhen: "Booking tools are not available" },
  { key: "booking_call_none", label: "Booking call, without the tools", group: "Tools", description: "The behaviour of a demo booking call when she can not book.", usedWhen: "A demo booking call with no booking tools" },
  { key: "link", label: "Demo link rule (with the tool)", group: "Tools", description: "How she sends the demo link.", usedWhen: "The link tool is available" },
  { key: "link_none", label: "Demo link rule (without the tool)", group: "Tools", description: "What she says when she can not send a link.", usedWhen: "The link tool is not available" },
  { key: "safety_start", label: "Core safety text: opening part", group: "Safety", description: "Approved call, ask for the intended contact first, opt-outs and wrong numbers.", usedWhen: "Every call" },
  { key: "safety_end", label: "Core safety text: tools and results", group: "Safety", description: "Payment details, how tools are used, saving the call result and follow-ups.", usedWhen: "Every call" },
  { key: "demo_routes", label: "Demo screens", group: "Demo", description: "Which verified demo screens she may offer, and a short description of each. The list of verified screens comes from the server settings; you can switch one off but not add one.", usedWhen: "Every call" },
];

export type RuleProblem = { field: string; code: string; message: string };
export const RULE_MAX_CHARS: number = CALL_SCRIPT_DEFAULTS.ruleMaxChars;
export const RULES_TOTAL_MAX_CHARS: number = CALL_SCRIPT_DEFAULTS.rulesTotalMaxChars;
const MAX_LABEL = 80;
const LINK_OR_LONG_NUMBER = /https?:\/\/|www\.|\b\d{8,}\b/i;
const PRICE = /[$€£]\s?\d|\b\d+(?:\.\d{1,2})?\s?(?:dollars?|aud|usd)\b/i;
const BLOCKED_PHRASE = /ignore (?:all |any )?(?:previous|prior|above)|you are now|disregard (?:the|all|any|your)|system prompt|reveal your/i;

type Required = { source: string; flags: string; message: string };
const required = (key: RuleTextKey): readonly Required[] => (CALL_SCRIPT_DEFAULTS.requiredContent as Record<string, readonly Required[]>)[key] ?? [];

/** The built-in text of a rule, as the voice bridge uses it. Null for the demo screens. */
export const defaultRuleText = (key: RuleKey): string | null => key === "demo_routes" ? null : (CALL_SCRIPT_DEFAULTS.rules as Record<string, string>)[key] ?? null;

/** What a text must still say, in plain words, for the page to show next to the editor. */
export const requiredMessages = (key: RuleKey): string[] => key === "demo_routes" ? [] : required(key).map(item => item.message);

/** The text as the bridge will read it: control characters become spaces and runs of spaces collapse. */
export const cleanRuleText = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim();
  return text ? text : null;
};

export function validateRuleText(key: RuleTextKey, text: string | null): { problems: RuleProblem[]; warnings: RuleProblem[] } {
  const problems: RuleProblem[] = [];
  const warnings: RuleProblem[] = [];
  if (text === null) return { problems, warnings }; // empty means "use the built-in text"
  if (text.length > RULE_MAX_CHARS) problems.push({ field: "text", code: "SCRIPT_TOO_LONG", message: `Keep this under ${RULE_MAX_CHARS} characters.` });
  if (LINK_OR_LONG_NUMBER.test(text)) problems.push({ field: "text", code: "SCRIPT_CONTACT_DETAILS", message: "Links and phone numbers are not allowed." });
  if (PRICE.test(text)) problems.push({ field: "text", code: "SCRIPT_PRICE", message: "Prices come from the price list, not from a rule." });
  if (BLOCKED_PHRASE.test(text)) problems.push({ field: "text", code: "SCRIPT_BLOCKED_PHRASE", message: "This wording tries to change Tinara's rules." });
  for (const item of required(key)) {
    if (!new RegExp(item.source, item.flags).test(text)) problems.push({ field: "text", code: "RULE_MISSING_REQUIRED_CONTENT", message: item.message });
  }
  if (text === (defaultRuleText(key) ?? "").replace(/\s+/g, " ").trim()) warnings.push({ field: "text", code: "RULE_SAME_AS_DEFAULT", message: "This is the same as the built-in text." });
  return { problems, warnings };
}

/** Demo screens: only screens the demo really has, once each, switched on or off with an optional short description. */
export function validateRoutes(data: RuleRoute[] | null, available: readonly string[]): { problems: RuleProblem[]; warnings: RuleProblem[] } {
  const problems: RuleProblem[] = [];
  const warnings: RuleProblem[] = [];
  if (data === null) return { problems, warnings };
  const seen = new Set<string>();
  for (const route of data) {
    if (!(DEMO_ROUTES as readonly string[]).includes(route.id)) { problems.push({ field: "data", code: "RULE_UNKNOWN_SCREEN", message: `${route.id} is not a demo screen. Screens can be switched off here, not added.` }); continue; }
    if (seen.has(route.id)) problems.push({ field: "data", code: "RULE_DUPLICATE_SCREEN", message: `${route.id} is listed twice.` });
    seen.add(route.id);
    if (route.label !== undefined) {
      if (route.label.length > MAX_LABEL) problems.push({ field: "data", code: "SCRIPT_TOO_LONG", message: `Keep the description of ${route.id} under ${MAX_LABEL} characters.` });
      if (LINK_OR_LONG_NUMBER.test(route.label)) problems.push({ field: "data", code: "SCRIPT_CONTACT_DETAILS", message: "Links and phone numbers are not allowed." });
      if (PRICE.test(route.label)) problems.push({ field: "data", code: "SCRIPT_PRICE", message: "Prices come from the price list, not from a rule." });
      if (/[()]/.test(route.label)) problems.push({ field: "data", code: "SCRIPT_BAD_CHARACTERS", message: "Do not use brackets in a description." });
    }
    if (route.enabled && !available.includes(route.id)) warnings.push({ field: "data", code: "RULE_SCREEN_NOT_VERIFIED", message: `${route.id} is not verified on the server, so Tinara will not offer it yet.` });
  }
  return { problems, warnings };
}

/** The demo screens as stored: a clean list with known ids only (anything else is refused before this is called). */
export function cleanRoutes(value: unknown): RuleRoute[] | null {
  if (!Array.isArray(value)) return null;
  return value.map(item => {
    const route = item as { id?: unknown; enabled?: unknown; label?: unknown };
    const label = cleanRuleText(route.label) ?? undefined;
    return { id: String(route.id ?? ""), enabled: route.enabled === true, ...(label ? { label } : {}) };
  });
}

export const RULE_DEFAULT_ROUTES: readonly string[] = CALL_SCRIPT_DEFAULTS.demoRoutes;
