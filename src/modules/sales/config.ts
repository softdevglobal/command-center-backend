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
  /** AI_SALES_TRADE_TEST_NUMBERS: the only numbers a call plan may be approved for (comma separated). */
  testNumbers: ReadonlySet<string>;
  /** AI_SALES_TRADE_BLOCKED_DATES: YYYY-MM-DD dates with no calls, such as public holidays. */
  blockedDates: ReadonlySet<string>;
  scopeSecret: string | null;
  controlSecret: string | null;
  /** AI_SALES_TRADE_BRIDGE_URL: the voice bridge base URL the worker posts approved calls to. */
  bridgeUrl: string | null;
  /** AI_SALES_EVENTS_ENABLED and SALES_EVENTS_SECRET_TRADE for signed product events. */
  eventsEnabled: boolean;
  eventsSecret: string | null;
};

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
    blockedDates: new Set(list(env.AI_SALES_TRADE_BLOCKED_DATES).filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date))),
    scopeSecret: dedicatedSecret("AI_SALES_TRADE_SCOPE_SECRET", env),
    controlSecret: dedicatedSecret("AI_SALES_TRADE_CONTROL_SECRET", env),
    bridgeUrl: bridgeUrl(env.AI_SALES_TRADE_BRIDGE_URL, env),
    eventsEnabled: env.AI_SALES_EVENTS_ENABLED === "true",
    eventsSecret: dedicatedSecret("SALES_EVENTS_SECRET_TRADE", env),
  };
}
