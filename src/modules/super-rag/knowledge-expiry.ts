import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";

function database(): SupabaseClient {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new Error("Knowledge expiry storage is not configured.");
  return createSupabaseClient(url, key);
}

/** Removes knowledge whose selected expiry date has passed. A null expiry means keep forever. */
export async function purgeExpiredBusinessKnowledge(today = new Date().toISOString().slice(0, 10)): Promise<number> {
  const { count, error } = await database().from("sophie_business_knowledge")
    .delete({ count: "exact" }).lt("fact_expires_at", today);
  if (error) throw new Error("Could not delete expired knowledge.");
  return count ?? 0;
}

/** Runs at startup and periodically; retrieval also filters expired rows immediately. */
export function startKnowledgeExpiryPurger(intervalMs = 5 * 60_000): () => void {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const deleted = await purgeExpiredBusinessKnowledge();
      if (deleted) console.info("[knowledge-expiry] Deleted expired business knowledge", { count: deleted });
    } catch (error) {
      console.warn("[knowledge-expiry] Purge failed", error instanceof Error ? error.message : "unknown");
    } finally {
      running = false;
    }
  };
  void run();
  const timer = setInterval(() => { void run(); }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
