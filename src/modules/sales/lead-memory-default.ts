import { createLeadMemoryUpdater, createOpenAiSummarizer } from "./summarizer.js";
import { createSupabaseLeadMemoryStore, toCallMemory, type CallMemory } from "./lead-memory.js";

/** Production wiring for Tinara's call memory. Off unless AI_SALES_CALL_MEMORY=true and OPENAI_API_KEY is set. */
export const leadMemoryStore = createSupabaseLeadMemoryStore();
export const leadMemoryEnabled = (env: NodeJS.ProcessEnv = process.env) => env.AI_SALES_CALL_MEMORY === "true" && Boolean(env.OPENAI_API_KEY?.trim());

export const leadMemoryUpdater = createLeadMemoryUpdater({
  store: leadMemoryStore,
  summarize: (previous, turns) => createOpenAiSummarizer({ apiKey: process.env.OPENAI_API_KEY?.trim() ?? "", model: process.env.AI_SALES_MEMORY_MODEL?.trim() || "gpt-4o-mini" })(previous, turns),
});

/** What get_lead_context hands the bridge. Null when memory is off or the lead has none. */
export async function readCallMemory(tenantId: string, leadId: string): Promise<CallMemory | null> {
  if (!leadMemoryEnabled()) return null;
  return toCallMemory(await leadMemoryStore.get(tenantId, leadId));
}
