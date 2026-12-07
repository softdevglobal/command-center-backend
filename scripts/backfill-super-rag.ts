// Indexes every published BMS Pros knowledge entry for Super RAG (docs/sales-agent-steps/03).
// Run on staging after scripts/add-super-rag.sql, with AI_SUPER_RAG_ENABLED=true and OPENAI_API_KEY set:
//   node --import tsx scripts/backfill-super-rag.ts
// Prints counts only, never entry content.
import "../src/env-bootstrap.js";
import { defaultIngestDependencies, indexKnowledgeEntry } from "../src/modules/super-rag/ingest.js";

const deps = defaultIngestDependencies();
if (!deps.settings.enabled) {
  console.error("AI_SUPER_RAG_ENABLED is not true. Nothing was indexed.");
  process.exit(1);
}
const ids = await deps.repository.listPublishedBmsProsIds();
const counts = { entries: ids.length, indexed: 0, removed: 0, failed: 0, passages: 0 };
for (const id of ids) {
  const result = await indexKnowledgeEntry(id, deps);
  if (result.status === "indexed") { counts.indexed++; counts.passages += result.chunks; }
  else if (result.status === "removed") counts.removed++;
  else if (result.status === "failed") counts.failed++;
}
console.log(JSON.stringify(counts));
process.exit(counts.failed ? 1 : 0);
