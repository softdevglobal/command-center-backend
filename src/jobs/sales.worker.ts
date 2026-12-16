// Sales worker (docs/sales-agent-steps/09): turns due follow-ups into reminders, and dials approved
// Trade sales calls through the voice bridge when outbound calling is enabled. Run it as its own process:
//   npm run worker:sales
// It does nothing unless AI_SALES_WORKER_ENABLED=true.
import "../dotenv-quiet-preflight.js";
import "../env-bootstrap.js";
import { pathToFileURL } from "node:url";
import { salesConfig } from "../modules/sales/config.js";
import { defaultSalesBridge, salesService } from "../modules/sales/default.js";
import type { SalesBridgeClient } from "../modules/sales/bridge-client.js";
import type { SalesService } from "../modules/sales/service.js";

const INTERVAL_MS = 30_000;

/** One pass. Exported for tests and for running by hand. */
export async function runSalesWorkerOnce(service: SalesService, bridge: SalesBridgeClient | null) {
  const tasks = await service.worker.processDueTasks();
  const calls = await service.worker.processDueCallPlans(bridge);
  const checked = await service.worker.reconcileCallPlans(bridge);
  const holds = await service.worker.releaseExpiredHolds();
  const stops = await service.worker.checkStopConditions();
  return { tasks, calls, checked, holds, stops };
}

async function main() {
  if (!salesConfig().workerEnabled) {
    console.log("[sales-worker] AI_SALES_WORKER_ENABLED is not true. Exiting without doing anything.");
    return;
  }
  let stopping = false;
  let wake: (() => void) | null = null;
  const stop = () => { stopping = true; wake?.(); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  console.log("[sales-worker] Started.");
  while (!stopping) {
    try {
      const result = await runSalesWorkerOnce(salesService, defaultSalesBridge());
      if (result.tasks.claimed || result.calls.claimed || result.checked.checked) console.log("[sales-worker] Pass", result);
    } catch (error) {
      console.error("[sales-worker] Pass failed", error instanceof Error ? error.message.slice(0, 200) : "unknown");
    }
    if (stopping) break;
    await new Promise<void>(resolve => { const timer = setTimeout(resolve, INTERVAL_MS); wake = () => { clearTimeout(timer); resolve(); }; });
  }
  console.log("[sales-worker] Stopped.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().then(() => process.exit(0));
}
