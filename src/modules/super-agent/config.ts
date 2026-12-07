import { dedicatedSecret } from "../../config/dedicated-secrets.js";

type Env = Readonly<Record<string, string | undefined>>;

export type SuperAgentConfig = {
  /** SUPER_AGENT_ENABLED: accepts reports from products and shows incidents. Off by default. */
  enabled: boolean;
  /** SUPER_AGENT_WORKER_ENABLED: runs the orchestrator and sends approved tasks. Off by default. */
  workerEnabled: boolean;
  /** AGENT_LINK_TRADE_EVENTS_SECRET: Trade signs reports to Command Center with it. */
  tradeEventsSecret: string | null;
  /** AGENT_LINK_TRADE_TASKS_SECRET: Command Center signs tasks to Trade with it. */
  tradeTasksSecret: string | null;
  /** AGENT_LINK_TRADE_URL: Trade's base URL, for example https://trade.bmspros.com.au */
  tradeUrl: string | null;
};

function baseUrl(raw: string | undefined, env: Env): string | null {
  const value = raw?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash) return null;
    if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback && env.AGENT_LINK_ALLOW_HTTP_FOR_LOCAL_TEST === "true")) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function superAgentConfig(env: Env = process.env): SuperAgentConfig {
  return {
    enabled: env.SUPER_AGENT_ENABLED === "true",
    workerEnabled: env.SUPER_AGENT_WORKER_ENABLED === "true",
    tradeEventsSecret: dedicatedSecret("AGENT_LINK_TRADE_EVENTS_SECRET", env),
    tradeTasksSecret: dedicatedSecret("AGENT_LINK_TRADE_TASKS_SECRET", env),
    tradeUrl: baseUrl(env.AGENT_LINK_TRADE_URL, env),
  };
}
