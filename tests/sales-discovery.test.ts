import assert from "node:assert/strict";
import test from "node:test";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { dialledCall, salesFixture } from "./helpers/sales-fixture.js";

test("a confirmed need is saved with its source and time, and a later guess does not replace it", async () => {
  const fx = salesFixture();
  const { lead, scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
  const save = (version: number, pain: string, status: string) => fx.service.runTool("save_qualification", scope, { expectedVersion: version, qualification: { need: { pain, status } } });
  const saved = await save(lead.version, "Misses calls while on jobs", "CONFIRMED");
  assert.equal(saved.status, "CONFIRMED");
  const stored = () => fx.state.leads.get(lead.id)!.qualification as { mainNeed?: string; need: Record<string, unknown> };
  const { need_id, timestamp, ...need } = stored().need;
  assert.ok(need_id && timestamp);
  assert.deepEqual(need, { status: "CONFIRMED", source: "call", conversation_id: scope.callId, confirmed_by: "prospect", pain: "Misses calls while on jobs", approved_demo_id: null });
  assert.equal(stored().mainNeed, "Misses calls while on jobs");

  assert.equal((await save(saved.version as number, "Quotes are slow", "INFERRED")).code, "NOTHING_TO_SAVE");
  assert.equal(stored().need.pain, "Misses calls while on jobs");
});

test("a dispute removes only the problem it is about, and an unconfirmed need never becomes the main need", async () => {
  const fx = salesFixture();
  const { lead, scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
  let version = lead.version;
  const save = async (qualification: Record<string, unknown>) => {
    const result = await fx.service.runTool("save_qualification", scope, { expectedVersion: version, qualification });
    if (result.status === "CONFIRMED") version = result.version as number;
    return result;
  };
  const stored = () => fx.state.leads.get(lead.id)!.qualification as { mainNeed?: string; need: { status: string; pain: string } };

  await save({ mainNeed: "A guess", need: { pain: "A guess", status: "INFERRED" } });
  assert.equal(stored().mainNeed, undefined);
  await save({ need: { pain: "Misses calls", status: "CONFIRMED" } });
  assert.equal((await save({ need: { pain: "Slow quotes", status: "DISPUTED" } })).code, "NOTHING_TO_SAVE");
  assert.equal(stored().mainNeed, "Misses calls");
  await save({ need: { pain: "misses calls", status: "DISPUTED" } });
  assert.deepEqual([stored().need.status, stored().mainNeed], ["DISPUTED", undefined]);
});

test("answers saved on a call are added to its summary automatically", async () => {
  const fx = salesFixture();
  const { lead, scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
  const first = await fx.service.runTool("save_qualification", scope, { expectedVersion: lead.version, qualification: { teamSize: 4 } });
  await fx.service.runTool("save_qualification", scope, { expectedVersion: first.version as number, qualification: { need: { pain: "Misses calls", status: "CONFIRMED" } } });
  await fx.service.runTool("record_call_outcome", scope, { outcome: "interested", summary: "Asked about Xero." });
  const [outcome] = await fx.repository.listOutcomes(scope.tenantId, lead.id);
  assert.equal(outcome!.summary, "Answers: Need: Misses calls; Team size: 4. Asked about Xero.");
});
