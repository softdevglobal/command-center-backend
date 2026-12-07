import { dedicatedSecret } from "../../config/dedicated-secrets.js";
import { normalizePhone } from "./phone.js";

type Env = Readonly<Record<string, string | undefined>>;

/** Everything the Trade Sales Agent reads from the environment. Every feature is off by default. */
export type SalesConfig = {
  product: "trade";
  /** AI_SALES_TRADE_ENABLED: the Trade Sales tab API and the sales call tools. */
  enabled: boolean;
  /** AI_SALES_TENANT_ID: the server decides the tenant, never the caller. */
  tenantId: string | null;
  /** AI_SALES_TRADE_OUTBOUND_ENABLED: lets the worker ask the bridge to dial approved test calls. */
  outboundEnabled: boolean;
  /** AI_SALES_WORKER_ENABLED: runs follow-up reminders and approved test calls. */
  workerEnabled: boolean;
  /** AI_SALES_TRADE_TEST_NUMBERS: the only numbers a call plan may be approved for (comma separated), unless anyNumber is on. */
  testNumbers: ReadonlySet<string>;
  /**
   * AI_SALES_TRADE_ANY_NUMBER_ENABLED: a super admin may approve a call to any Australian number, not only the
   * test numbers. Every other rule still applies to each call: a person approves it, calling hours in the
   * business's time zone, blocked dates, the opt-out list and refused calls. Off by default.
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
    testNumbers: new Set(list(env.AI_SALES_TRADE_TEST_NUMBERS).map(normalizePhone).filter((phone): phone is string => phone !== null)),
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
    tradeSalesUrl: httpsUrl(env.AI_SALES_TRADE_SALES_URL),
  };
}
