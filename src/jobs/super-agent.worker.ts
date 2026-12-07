// Super Agent worker (architecture notes §5): processes product reports into incidents and proposals, and sends
// approved tasks over the signed agent link. Run it as its own process:
//   npm run worker:super-agent
// It does nothing unless SUPER_AGENT_ENABLED=true and SUPER_AGENT_WORKER_ENABLED=true.
import "../dotenv-quiet-preflight.js";
import "../env-bootstrap.js";
import { pathToFileURL } from "node:url";
import { superAgentConfig } from "../modules/super-agent/config.js";
import { defaultSuperAgent } from "../modules/super-agent/default.js";
import type { SuperAgent } from "../modules/super-agent/orchestrator.js";

const INTERVAL_MS = 15_000;

export async function runSuperAgentOnce(agent: SuperAgent) {
  const events = await agent.processEvents();
  const actions = await agent.sendActions();
  return { events, actions };
}

async function main() {
  const config = superAgentConfig();
  if (!config.enabled || !config.workerEnabled) {
    console.log("[super-agent-worker] SUPER_AGENT_ENABLED and SUPER_AGENT_WORKER_ENABLED are not both true. Exiting without doing anything.");
    return;
  }
  let stopping = false;
  let wake: (() => void) | null = null;
  const stop = () => { stopping = true; wake?.(); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const agent = defaultSuperAgent();
  console.log("[super-agent-worker] Started.");
  while (!stopping) {
    try {
      const result = await runSuperAgentOnce(agent);
      if (result.events.claimed || result.actions.claimed) console.log("[super-agent-worker] Pass", result);
    } catch (error) {
      console.error("[super-agent-worker] Pass failed", error instanceof Error ? error.message.slice(0, 200) : "unknown");
    }
    if (stopping) break;
    await new Promise<void>(resolve => { const timer = setTimeout(resolve, INTERVAL_MS); wake = () => { clearTimeout(timer); resolve(); }; });
  }
  console.log("[super-agent-worker] Stopped.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().then(() => process.exit(0));
}
