import { dedicatedSecret } from "../../config/dedicated-secrets.js";
import { parseVerifiedRoutes, type DemoRoute } from "./demo-routes.js";
import { parseHolidays, type HolidayCalendar, type WindowMode } from "./call-gates.js";

type Env = Readonly<Record<string, string | undefined>>;

/** Everything the Trade Sales Agent reads from the environment. Every feature is off by default. */
export type CampaignProfile = { businessName: string; returnContact: string; complaintsContact: string };

export type SalesConfig = {
  product: "trade";
  /** AI_SALES_TRADE_ENABLED: the Trade Sales tab API and the sales call tools. */
  enabled: boolean;
  /** AI_SALES_TENANT_ID: the server decides the tenant, never the caller. */
  tenantId: string | null;
  /** AI_SALES_TRADE_OUTBOUND_ENABLED: lets the worker ask the bridge to dial approved calls. */
  outboundEnabled: boolean;
  /** AI_SALES_WORKER_ENABLED: runs follow-up reminders and approved calls. */
  workerEnabled: boolean;
  /**
   * AI_SALES_TRADE_ANY_NUMBER_ENABLED: calls to phone numbers are switched on, so a super admin may approve a call to
   * an Australian number. Every other rule still applies to each call: a person approves it, the release hold,
   * calling hours in the contact's time zone, holidays and blocked dates, the Do Not Call Register check, the opt-out
   * list and refused calls. There are no exceptions for any number. Off by default, and then no call can be approved.
   */
  anyNumber: boolean;
  /** AI_SALES_TRADE_BLOCKED_DATES: YYYY-MM-DD dates with no calls, such as public holidays. */
  blockedDates: ReadonlySet<string>;
  scopeSecret: string | null;
  controlSecret: string | null;
  /** AI_SALES_TRADE_BRIDGE_URL: the voice bridge base URL the worker posts approved calls to. */
  bridgeUrl: string | null;
  /** AI_SALES_EVENTS_ENABLED and SALES_EVENTS_SECRET_TRADE for signed product events. */
  eventsEnabled: boolean;
  eventsSecret: string | null;
  /**
   * AI_SALES_REMINDER_EMAILS, used only while AI_SALES_REMINDER_EMAIL_ENABLED=true: the team's addresses
   * (comma separated, at most 10) told by email when a follow-up becomes due. Empty means no emails.
   */
  reminderEmails: readonly string[];
  /**
   * The campaign profile (R02 pack): who is responsible for the call and how to reach them. Needs all three of
   * AI_SALES_CAMPAIGN_BUSINESS_NAME, AI_SALES_CAMPAIGN_RETURN_CONTACT and AI_SALES_CAMPAIGN_COMPLAINTS_CONTACT.
   * Null when any is missing, and then the worker dials nothing.
   */
  campaign: CampaignProfile | null;
  /** AI_SALES_VERIFIED_ROUTES: the demo routes (see demo-routes.ts) the tested demo build can really show. Empty by default. */
  verifiedRoutes: ReadonlySet<DemoRoute>;
  /**
   * AI_SALES_CALLING_WINDOW: "pilot" (the default: weekdays 09:00-17:00 in the contact's zone, holidays excluded) or
   * "standard" (the legal hours in time.ts) or "anytime" (no hour, day or holiday limit; testing only). The pilot holds every call until the holiday dates for that year are
   * confirmed: AI_SALES_HOLIDAYS ("2026-12-25" national, "VIC:2026-11-03" for one state) and AI_SALES_HOLIDAY_YEARS.
   */
  windowMode: WindowMode;
  holidays: HolidayCalendar;
  /** AI_SALES_MAX_CALLS_PER_LEAD calls in the last AI_SALES_CAP_WINDOW_DAYS days (default 3 in 7), and AI_SALES_MAX_CALLS_PER_LEAD_PER_DAY per local day (default 1). */
  maxCallsPerLead: number;
  capWindowDays: number;
  maxCallsPerLeadPerDay: number;
  /** AI_SALES_DNCR_MAX_AGE_DAYS: how old a Do Not Call Register check may be (default 30). */
  dncrMaxAgeDays: number;
  /**
   * AI_SALES_DNCR_CHECK_REQUIRED. On (the default): a number needs a recent Do Not Call Register check before it is
   * called. "false" lets a number be called without a check on record. A saved check that says the number is on the
   * register still stops the call either way.
   */
  dncrRequired: boolean;
  /** Off until the approved price catalogue is published. While off, no price is given on a call. */
  quotesEnabled: boolean;
  /**
   * The release hold. On unless AI_SALES_RELEASE_HOLD=false AND AI_SALES_RELEASE_AUTH_REF names the owner's written
   * release authorisation. While on, no call is approved or dialled and no live message is sent, whatever anyNumber says.
   */
  releaseHold: boolean;
  releaseAuthRef: string | null;
  /**
   * AI_SALES_RECORDING_MODE. "off" (the default): the bridge keeps no recording details for a call and Command Center
   * releases none. "on" only when AI_SALES_RECORDING_APPROVAL_REF names compliance's approval of disclosure, consent,
   * retention and providers. This does not switch the phone system's own recording on or off.
   */
  recordingMode: "off" | "on";
  recordingApprovalRef: string | null;
  /**
   * Demo links (AI_SALES_DEMO_LINKS_ENABLED, off by default). Needs its own secret AI_SALES_DEMO_LINK_SECRET and an
   * HTTPS AI_SALES_DEMO_BASE_URL; without both the send_demo_link tool reports it is unavailable.
   */
  demoLinksEnabled: boolean;
  demoLinkSecret: string | null;
  demoBaseUrl: string | null;
  /** AI_SALES_DEMO_LINK_TTL_HOURS: how long a link works (default 72). */
  demoLinkTtlHours: number;
  /** AI_SALES_DEMO_EVENTS_ENABLED with SALES_DEMO_EVENTS_SECRET: signed facts from the demo environment. */
  demoEventsEnabled: boolean;
  demoEventsSecret: string | null;
  /** AI_SALES_CALENDAR_PROVIDER: "none" (the default) or a provider name. A name with no connected provider books nothing. */
  calendarProvider: string;
  /** AI_SALES_DEMO_HOLD_MINUTES: how long a held slot is kept before the worker releases it (default 10). */
  demoHoldMinutes: number;
  /** AI_SALES_PROVISION_ENABLED: lets staff send a tenant setup request, and accepts Trade's resolved reply signed with SALES_PROVISION_RESOLVED_SECRET. Off by default. */
  provisionEnabled: boolean;
  provisionResolvedSecret: string | null;
  /** AI_SALES_TRADE_SALES_URL: HTTPS link to Trade's Sales tab, put in reminder emails. */
  tradeSalesUrl: string | null;
};

const EMAIL = /^[^\s@,<>"']{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;

function httpsUrl(value: string | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

/** One short plain line, or null. A campaign detail is spoken aloud, so keep it simple. */
function plainLine(value: string | undefined): string | null {
  const text = value?.trim();
  return text && text.length <= 120 && !/[\r\n<>{}]/.test(text) ? text : null;
}

function campaignProfile(env: Env): CampaignProfile | null {
  const businessName = plainLine(env.AI_SALES_CAMPAIGN_BUSINESS_NAME);
  const returnContact = plainLine(env.AI_SALES_CAMPAIGN_RETURN_CONTACT);
  const complaintsContact = plainLine(env.AI_SALES_CAMPAIGN_COMPLAINTS_CONTACT);
  return businessName && returnContact && complaintsContact ? { businessName, returnContact, complaintsContact } : null;
}

function positiveInt(value: string | undefined, fallback: number, max: number): number {
  const number = Number(value);
  return Number.isInteger(number) && number >= 1 && number <= max ? number : fallback;
}

function list(value: string | undefined): string[] {
  return (value ?? "").split(",").map(item => item.trim()).filter(Boolean);
}

function bridgeUrl(value: string | undefined, env: Env): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && env.AI_SALES_ALLOW_HTTP_FOR_LOCAL_TEST === "true")) return null;
    return url.toString().replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function salesConfig(env: Env = process.env): SalesConfig {
  const tenantId = env.AI_SALES_TENANT_ID?.trim() || null;
  return {
    product: "trade",
    enabled: env.AI_SALES_TRADE_ENABLED === "true",
    tenantId: tenantId && /^[A-Za-z0-9_-]{1,80}$/.test(tenantId) ? tenantId : null,
    outboundEnabled: env.AI_SALES_TRADE_OUTBOUND_ENABLED === "true",
    workerEnabled: env.AI_SALES_WORKER_ENABLED === "true",
    anyNumber: env.AI_SALES_TRADE_ANY_NUMBER_ENABLED === "true",
    blockedDates: new Set(list(env.AI_SALES_TRADE_BLOCKED_DATES).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date))),
    scopeSecret: dedicatedSecret("AI_SALES_TRADE_SCOPE_SECRET", env),
    controlSecret: dedicatedSecret("AI_SALES_TRADE_CONTROL_SECRET", env),
    bridgeUrl: bridgeUrl(env.AI_SALES_TRADE_BRIDGE_URL, env),
    eventsEnabled: env.AI_SALES_EVENTS_ENABLED === "true",
    eventsSecret: dedicatedSecret("SALES_EVENTS_SECRET_TRADE", env),
    reminderEmails: env.AI_SALES_REMINDER_EMAIL_ENABLED === "true"
      ? [...new Set(list(env.AI_SALES_REMINDER_EMAILS).map(address => address.toLowerCase()).filter(address => EMAIL.test(address)))].slice(0, 10)
      : [],
    windowMode: env.AI_SALES_CALLING_WINDOW === "standard" || env.AI_SALES_CALLING_WINDOW === "anytime" ? env.AI_SALES_CALLING_WINDOW : "pilot",
    holidays: parseHolidays(env.AI_SALES_HOLIDAYS, env.AI_SALES_HOLIDAY_YEARS),
    maxCallsPerLead: positiveInt(env.AI_SALES_MAX_CALLS_PER_LEAD, 3, 20),
    capWindowDays: positiveInt(env.AI_SALES_CAP_WINDOW_DAYS, 7, 90),
    maxCallsPerLeadPerDay: positiveInt(env.AI_SALES_MAX_CALLS_PER_LEAD_PER_DAY, 1, 5),
    dncrMaxAgeDays: positiveInt(env.AI_SALES_DNCR_MAX_AGE_DAYS, 30, 365),
    dncrRequired: env.AI_SALES_DNCR_CHECK_REQUIRED !== "false",
    quotesEnabled: env.AI_SALES_QUOTES_ENABLED === "true",
    releaseHold: !(env.AI_SALES_RELEASE_HOLD === "false" && Boolean(plainLine(env.AI_SALES_RELEASE_AUTH_REF))),
    releaseAuthRef: plainLine(env.AI_SALES_RELEASE_AUTH_REF),
    recordingMode: env.AI_SALES_RECORDING_MODE === "on" && Boolean(plainLine(env.AI_SALES_RECORDING_APPROVAL_REF)) ? "on" : "off",
    recordingApprovalRef: plainLine(env.AI_SALES_RECORDING_APPROVAL_REF),
    campaign: campaignProfile(env),
    verifiedRoutes: parseVerifiedRoutes(env.AI_SALES_VERIFIED_ROUTES),
    tradeSalesUrl: httpsUrl(env.AI_SALES_TRADE_SALES_URL),
    demoLinksEnabled: env.AI_SALES_DEMO_LINKS_ENABLED === "true",
    demoLinkSecret: dedicatedSecret("AI_SALES_DEMO_LINK_SECRET", env),
    demoBaseUrl: httpsUrl(env.AI_SALES_DEMO_BASE_URL),
    demoLinkTtlHours: positiveInt(env.AI_SALES_DEMO_LINK_TTL_HOURS, 72, 720),
    demoEventsEnabled: env.AI_SALES_DEMO_EVENTS_ENABLED === "true",
    demoEventsSecret: dedicatedSecret("SALES_DEMO_EVENTS_SECRET", env),
    calendarProvider: /^[a-z0-9_-]{1,40}$/.test(env.AI_SALES_CALENDAR_PROVIDER?.trim() ?? "") ? env.AI_SALES_CALENDAR_PROVIDER!.trim() : "none",
    provisionEnabled: env.AI_SALES_PROVISION_ENABLED === "true",
    provisionResolvedSecret: dedicatedSecret("SALES_PROVISION_RESOLVED_SECRET", env),
    demoHoldMinutes: positiveInt(env.AI_SALES_DEMO_HOLD_MINUTES, 10, 120),
  };
}
