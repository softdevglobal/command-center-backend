import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createSalesService } from "../src/modules/sales/service.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { approvedPlan, dialledCall, fakeBridge, salesFixture } from "./helpers/sales-fixture.js";

/** A second backend process over the same stored data: nothing the first one held in memory survives. */
const restarted = (fx: ReturnType<typeof salesFixture>) =>
  createSalesService({ repository: fx.repository, config: () => fx.config(), now: () => fx.now(), newId: randomUUID });

test("a restart during a dial does not ring the person again, then or after the lease has run out", async () => {
  const fx = salesFixture();
  const { plan } = await approvedPlan(fx);
  let dials = 0;
  let reached!: () => void;
  const dialling = new Promise<void>(resolve => { reached = resolve; });
  // The first process stops while the bridge is dialling: its call never returns.
  void fx.service.worker.processDueCallPlans({ ...fakeBridge(), dial: () => { dials++; reached(); return new Promise<never>(() => {}); } });
  await dialling;

  const bridge = fakeBridge();
  await restarted(fx).worker.processDueCallPlans(bridge);
  fx.advance(10 * 60_000);
  await restarted(fx).worker.processDueCallPlans(bridge);
  assert.deepEqual([dials, bridge.dials.length], [1, 0]);
  assert.equal(fx.state.plans.get(plan.id)!.state, "DIAL_REQUESTED", "left for the result check, not dialled again");
});

test("a restart after a plan was picked up but before dialling rings once, when the lease has run out", async () => {
  const fx = salesFixture();
  await approvedPlan(fx);
  assert.equal((await fx.repository.claimDuePlans(1, 300)).length, 1); // what a worker that died here leaves behind
  const bridge = fakeBridge();
  await restarted(fx).worker.processDueCallPlans(bridge);
  assert.equal(bridge.dials.length, 0, "still held");
  fx.advance(6 * 60_000);
  await restarted(fx).worker.processDueCallPlans(bridge);
  await restarted(fx).worker.processDueCallPlans(bridge);
  assert.equal(bridge.dials.length, 1);
});

test("a restart while a requested callback is being queued makes one callback", async () => {
  const fx = salesFixture();
  const { lead, scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
  await fx.service.runTool("schedule_follow_up", scope, { expectedVersion: lead.version, delayMinutes: 5, reason: "Customer asked for a callback", contactAgreed: true });
  fx.advance(6 * 60_000);

  // The first process saves the callback plan, then stops before it can mark the follow-up as handled.
  const realUpdate = fx.repository.updatePlan.bind(fx.repository);
  let died = false;
  fx.repository.updatePlan = async (...args) => {
    if (!died) { died = true; throw new Error("process stopped"); }
    return realUpdate(...args);
  };
  await assert.rejects(fx.service.worker.processDueTasks(), /process stopped/);
  fx.advance(3 * 60_000);

  const bridge = fakeBridge();
  for (let pass = 0; pass < 2; pass++) {
    await restarted(fx).worker.processDueTasks();
    await restarted(fx).worker.processDueCallPlans(bridge);
  }
  assert.deepEqual(bridge.dials.map(dial => dial.callType), ["callback"]);
  assert.equal([...fx.state.plans.values()].filter(plan => plan.callType === "callback").length, 1);
});
