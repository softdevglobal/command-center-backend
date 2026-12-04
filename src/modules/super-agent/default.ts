import { createTradeTaskSender } from "../agent-link/task-sender.js";
import { searchSuperKnowledge } from "../super-rag/search.js";
import { superAgentConfig } from "./config.js";
import { createSuperAgent } from "./orchestrator.js";
import { createSupabaseSuperAgentRepository } from "./repository.js";

/** Production wiring: Supabase storage, the signed Trade link and Super RAG guidance. */
export function defaultSuperAgent() {
  const config = superAgentConfig();
  return createSuperAgent({
    repository: createSupabaseSuperAgentRepository(),
    sender: config.tradeUrl && config.tradeTasksSecret ? createTradeTaskSender({ baseUrl: config.tradeUrl, secret: config.tradeTasksSecret }) : null,
    guidance: question => searchSuperKnowledge({ product: "trade", query: question }),
  });
}
