// Measures Super RAG answers against questions a person has approved (docs/sales-agent-steps/04).
//   node --import tsx scripts/eval-super-rag.ts path/to/questions.json
// The questions file is a JSON array of at least 20 items:
//   { "question": "How much is the Starter plan?", "expectTitle": "Trade plans" }   // must be answered from that entry
//   { "question": "Do you sell lawn mowers?", "expectTitle": null }                // must find nothing
// Write the questions from real sales conversations and have a person approve them. Do not invent answers.
// Prints a summary and the titles returned, never passage text.
import "../src/env-bootstrap.js";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { searchSuperKnowledge } from "../src/modules/super-rag/search.js";

const file = process.argv[2];
if (!file) { console.error("Give the approved questions file as the first argument."); process.exit(1); }
const questions = z.array(z.object({ question: z.string().trim().min(3).max(300), expectTitle: z.string().trim().min(1).nullable() }).strict())
  .min(20, "Use at least 20 approved questions.").parse(JSON.parse(await readFile(file, "utf8")));

let hits = 0, misses = 0, correctEmpty = 0, falseMatches = 0;
const rows: { question: string; expected: string | null; returned: string[]; result: string }[] = [];
for (const item of questions) {
  const found = await searchSuperKnowledge({ product: "trade", query: item.question });
  const titles = found.passages.map(passage => passage.title);
  let result: string;
  if (item.expectTitle === null) {
    if (titles.length) { falseMatches++; result = "FALSE_MATCH"; } else { correctEmpty++; result = "OK_EMPTY"; }
  } else if (titles.includes(item.expectTitle)) { hits++; result = "HIT"; }
  else { misses++; result = titles.length ? "WRONG_ENTRY" : "MISS"; }
  rows.push({ question: item.question, expected: item.expectTitle, returned: titles, result });
}
const answerable = questions.filter(item => item.expectTitle !== null).length;
const unanswerable = questions.length - answerable;
console.table(rows);
console.log(JSON.stringify({
  maxDistance: process.env.AI_SUPER_RAG_MAX_DISTANCE || "0.6",
  hitRate: answerable ? `${hits}/${answerable}` : "n/a",
  misses,
  correctEmpty: unanswerable ? `${correctEmpty}/${unanswerable}` : "n/a",
  falseMatches,
}));
