import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildSql, parseSections } from "../scripts/generate-tinara-knowledge-sql.js";

const markdown = readFileSync(new URL("../docs/Tinara-Sales-Agent-Knowledge-R02.md", import.meta.url), "utf8");

test("the pack splits into KB-01 to KB-09", () => {
  assert.deepEqual(parseSections(markdown).map(section => section.id), ["KB-01", "KB-02", "KB-03", "KB-04", "KB-05", "KB-06", "KB-07", "KB-08", "KB-09"]);
});

test("only product knowledge is loaded, unpublished, and no prices or behaviour rules go into it", () => {
  const sql = buildSql(parseSections(markdown));
  assert.match(sql, /Tinara KB-03/);
  assert.match(sql, /Tinara KB-06/);
  assert.match(sql, /Tinara KB-07/);
  assert.doesNotMatch(sql, /Tinara KB-0[12458]/);
  assert.doesNotMatch(sql, /A\$|15¢/);
  assert.equal((sql.match(/, false\n/g) ?? []).length, 3);
  assert.doesNotMatch(sql, /, true/);
});
