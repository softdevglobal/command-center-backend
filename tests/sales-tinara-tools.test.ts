import assert from "node:assert/strict";
import test from "node:test";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { dialledCall, salesFixture, STAFF, TENANT } from "./helpers/sales-fixture.js";

async function liveCall() {
  const fx = salesFixture();
  const { lead, scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now());
  assert.ok(scope);
  const handovers = async () => (await fx.repository.listTasks(TENANT, { leadId: lead.id, statuses: ["pending", "claimed", "due"], limit: 20 })).filter(task => task.type === "handover");
  return { fx, lead, scope, handovers };
}

test("request_human_handoff saves one handover task per call and reason, and offers nothing itself", async () => {
  const { fx, scope, handovers } = await liveCall();
  const first = await fx.service.runTool("request_human_handoff", scope, { reason: "refund" });
  assert.equal(first.status, "CONFIRMED");
  assert.match(String(first.message), /Do not offer terms, prices, discounts or refunds/);
  assert.equal((await fx.service.runTool("request_human_handoff", scope, { reason: "refund" })).status, "ALREADY_RECORDED");
  assert.equal((await fx.service.runTool("request_human_handoff", scope, { reason: "cancel" })).status, "CONFIRMED");
  const tasks = await handovers();
  assert.equal(tasks.length, 2);
  assert.ok(tasks.every(task => task.createdByType === "ai" && /A person must follow up/.test(task.notes)));
  assert.equal((await fx.service.runTool("request_human_handoff", scope, { reason: "free_money" })).code, "INVALID_ARGUMENTS");
  assert.equal((await fx.service.runTool("request_human_handoff", scope, {})).code, "INVALID_ARGUMENTS");
});

test("request_human_handoff is refused while Sales is paused", async () => {
  const { fx, scope } = await liveCall();
  await fx.service.admin.setPaused({ paused: true }, STAFF);
  assert.equal((await fx.service.runTool("request_human_handoff", scope, { reason: "cancel" })).code, "SALES_PAUSED");
});

test("stop_recording asks staff to remove the recording, never claims it is deleted, and works while paused", async () => {
  const { fx, scope, handovers } = await liveCall();
  await fx.service.admin.setPaused({ paused: true }, STAFF);
  const result = await fx.service.runTool("stop_recording", scope, {});
  assert.equal(result.status, "CONFIRMED");
  assert.match(String(result.message), /Do not say it is deleted/);
  const tasks = await handovers();
  assert.equal(tasks.length, 1);
  assert.match(tasks[0]!.notes, new RegExp(scope.callId));
  assert.match(tasks[0]!.notes, /Remove this call's recording/);
  // A repeat on the same call changes nothing.
  await fx.service.runTool("stop_recording", scope, {});
  assert.equal((await handovers()).length, 1);
});

test("stop_recording refuses a scope for another tenant", async () => {
  const { fx, scope } = await liveCall();
  const result = await fx.service.runTool("stop_recording", { ...scope, tenantId: "someone-else" }, {});
  assert.equal(result.code, "SCOPE_INVALID");
});
