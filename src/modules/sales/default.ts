import { createSupabasePlanFactsStore, currentFacts, SYDNEY_TODAY } from "../super-rag/facts.js";
import { searchSuperKnowledge } from "../super-rag/search.js";
import { createSalesBridgeClient, type SalesBridgeClient } from "./bridge-client.js";
import { salesConfig } from "./config.js";
import { zeptoReminderMailer } from "./reminder-mail.js";
import { createSupabaseSalesRepository } from "./repository.js";
import { createSalesService } from "./service.js";

/** The production wiring: Supabase storage, environment settings, Super RAG search for Trade and reminder email. */
export const salesService = createSalesService({
  repository: createSupabaseSalesRepository(),
  config: () => salesConfig(),
  searchKnowledge: query => searchSuperKnowledge({ product: "trade", query }),
  planFacts: async plan => currentFacts(await createSupabasePlanFactsStore().list(), SYDNEY_TODAY(new Date()), plan),
  reminderMailer: zeptoReminderMailer,
});

export function defaultSalesBridge(): SalesBridgeClient | null {
  const config = salesConfig();
  return config.bridgeUrl && config.controlSecret ? createSalesBridgeClient({ baseUrl: config.bridgeUrl, controlSecret: config.controlSecret }) : null;
}
