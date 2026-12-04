import { searchSuperKnowledge } from "../super-rag/search.js";
import { createSalesBridgeClient, type SalesBridgeClient } from "./bridge-client.js";
import { salesConfig } from "./config.js";
import { createSupabaseSalesRepository } from "./repository.js";
import { createSalesService } from "./service.js";

/** The production wiring: Supabase storage, environment settings and Super RAG search for Trade. */
export const salesService = createSalesService({
  repository: createSupabaseSalesRepository(),
  config: () => salesConfig(),
  searchKnowledge: query => searchSuperKnowledge({ product: "trade", query }),
});

export function defaultSalesBridge(): SalesBridgeClient | null {
  const config = salesConfig();
  return config.bridgeUrl && config.controlSecret ? createSalesBridgeClient({ baseUrl: config.bridgeUrl, controlSecret: config.controlSecret }) : null;
}
