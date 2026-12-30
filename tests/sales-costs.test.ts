import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { createSalesTradeMcpRouter } from "../src/routes/ai/sales-trade-mcp.routes.js";
import { callCost, costSettings, type CostRow, type CostSettings, type CostStore } from "../src/modules/sales/costs.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { dialledCall, listen, salesFixture, MONDAY_MORNING, TENANT } from "./helpers/sales-fixture.js";

// Made-up rates and budgets.
const settings = (patch: Partial<CostSettings> = {}): CostSettings => ({ voicePerMinute: 0.3, phonePerMinute: 0.1, inputPerMillionTokens: 2, outputPerMillionTokens: 8, sms: 0.05, dailyBudget: null, costPerContactBudget: null, ...patch });

function memoryCosts(): CostStore & { rows: Map<string, CostRow> } {
  const rows = new Map<string, CostRow>();
  return { rows, save: async row => { rows.set(row.actionId, row); }, list: async (tenantId, from) => [...rows.values()].filter(row => row.tenantId === tenantId && row.recordedAt >= from) };
}

async function call(patch: Partial<CostSettings> = {}) {
  const store = memoryCosts();
  const fx = salesFixture({}, MONDAY_MORNING, { costs: { store, settings: () => settings(patch) } });
  const { lead, scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
  const report = () => fx.service.recordCallUsage(scope, { talkSeconds: 120, inputTokens: 100_000, outputTokens: 10_000 });
  const stops = async () => (await fx.repository.listStops(TENANT, { openOnly: true, limit: 50 })).map(stop => stop.code);
  const action = (id: string, state: string) => fx.repository.upsertAction({ actionId: id, tenantId: TENANT, leadId: lead.id, type: "dial", state: state as never, correlationId: id, code: null, createdAt: fx.now().toISOString(), updatedAt: fx.now().toISOString() });
  return { fx, store, lead, scope, report, stops, action, token: scopeToken };
}

test("a missing rate or token count is unknown, never zero", () => {
  assert.deepEqual(callCost(settings(), { talkSeconds: 120, inputTokens: 100_000, outputTokens: 10_000 }), { modelCost: 0.28, voiceCost: 0.6, phoneCost: 0.2 });
  assert.deepEqual(callCost(costSettings({}), { talkSeconds: 120, inputTokens: 1, outputTokens: 1 }), { modelCost: null, voiceCost: null, phoneCost: null });
  assert.equal(callCost(settings(), { talkSeconds: 60, inputTokens: null, outputTokens: 5 }).modelCost, null);
});

test("a call is costed in the shared format, and reporting it twice counts once", async () => {
  const c = await call();
  let report = await c.fx.service.admin.costs({});
  assert.equal(report.unknownCosts, 1, "answered but not reported yet");
  await c.report();
  await c.report();
  report = await c.fx.service.admin.costs({});
  assert.equal(c.store.rows.size, 1);
  const [record] = report.records;
  assert.deepEqual(Object.keys(record!).slice(0, 6), ["action_id", "model_cost", "voice_cost", "phone_cost", "retries", "error"]);
  assert.deepEqual([record!.model_cost, record!.voice_cost, record!.phone_cost, record!.retries, record!.error], [0.28, 0.6, 0.2, 0, null]);
  assert.deepEqual([report.knownTotal, report.unknownCosts], [1.08, 0]);
});

test("spending over the daily budget pauses Sales, and clearing the stop is not undone by the same records", async () => {
  const c = await call({ dailyBudget: 1 });
  await c.report();
  await c.fx.service.worker.checkStopConditions();
  assert.deepEqual(await c.stops(), ["over_budget"]);
  assert.equal((await c.fx.repository.getSettings()).paused, true);
  const [open] = await c.fx.repository.listStops(TENANT, { openOnly: true, limit: 1 });
  c.fx.advance(60_000);
  await c.fx.repository.clearStop(TENANT, open!.id, "human", "checked", c.fx.now().toISOString());
  c.fx.advance(60_000);
  await c.fx.service.worker.checkStopConditions();
  assert.deepEqual(await c.stops(), []);
});

test("spending within the budget, or with no budget, pauses nothing", async () => {
  for (const patch of [{ dailyBudget: 100 }, {}]) {
    const c = await call(patch);
    await c.report();
    await c.fx.service.worker.checkStopConditions();
    assert.deepEqual(await c.stops(), []);
  }
});

test("three unknown results in a row pause Sales, two do not", async () => {
  const c = await call();
  c.fx.advance(1000);
  for (const id of ["a", "b"]) { c.fx.advance(1000); await c.action(id, "unknown"); }
  await c.fx.service.worker.checkStopConditions();
  assert.deepEqual(await c.stops(), []);
  c.fx.advance(1000);
  await c.action("c", "unknown");
  await c.fx.service.worker.checkStopConditions();
  assert.deepEqual(await c.stops(), ["unknown_results"]);
});

test("opt-outs of 10% after 20 people reached pause Sales", async () => {
  const c = await call();
  const at = () => c.fx.now().toISOString();
  const reach = async (n: number) => c.fx.repository.insertOutcome({ id: `o${n}`, tenantId: TENANT, leadId: c.lead.id, callId: `call-${n}`, planId: null, outcome: "interested", summary: "", objections: [], sentiment: null, nextStep: "", createdAt: at() } as never);
  for (let n = 0; n < 2; n++) await c.fx.repository.insertAudit({ tenantId: TENANT, leadId: c.lead.id, actorType: "ai", actorId: "x", action: "contact.suppressed", detail: { reason: "opt_out" }, createdAt: at() });
  for (let n = 0; n < 19; n++) await reach(n);
  await c.fx.service.worker.checkStopConditions();
  assert.deepEqual(await c.stops(), [], "19 reached is too few to judge");
  await reach(19);
  await c.fx.service.worker.checkStopConditions();
  assert.deepEqual(await c.stops(), ["opt_out_rate"]);
});

test("a cost that can not be saved is an error, so the bridge sends it again", async () => {
  const c = await call();
  c.store.save = async () => { throw new Error("down"); };
  await assert.rejects(c.report());
});

test("a cost with no action, such as an inbound call, is still listed and counted", async () => {
  const c = await call();
  await c.store.save({ tenantId: TENANT, actionId: "dial:inbound", talkSeconds: 60, inputTokens: 1, outputTokens: 1, modelCost: 1, voiceCost: 1, phoneCost: 1, recordedAt: c.fx.now().toISOString() });
  const report = await c.fx.service.admin.costs({});
  assert.equal(report.records.find(record => record.action_id === "dial:inbound")!.voice_cost, 1);
  assert.equal(report.knownTotal, 3);
});

test("a sent message with no cost saved is unknown", async () => {
  const c = await call();
  const at = c.fx.now().toISOString();
  await c.fx.repository.upsertAction({ actionId: "demo_link:x", tenantId: TENANT, leadId: c.lead.id, type: "demo_link", state: "confirmed", correlationId: "x", code: null, createdAt: at, updatedAt: at });
  const report = await c.fx.service.admin.costs({});
  assert.equal(report.records.find(record => record.action_id === "demo_link:x")!.phone_cost, null);
});

test("a budget that can not be checked pauses Sales", async () => {
  const c = await call({ dailyBudget: 100 });
  c.store.list = async () => { throw new Error("no table"); };
  await c.fx.service.worker.checkStopConditions();
  assert.deepEqual(await c.stops(), ["over_budget"]);
});

test("a high cost per person reached pauses Sales", async () => {
  const c = await call({ costPerContactBudget: 0.01 });
  await c.report();
  for (let n = 0; n < 20; n++) await c.fx.repository.insertOutcome({ id: `p${n}`, tenantId: TENANT, leadId: c.lead.id, callId: `person-${n}`, planId: null, outcome: "interested", summary: "", objections: [], sentiment: null, nextStep: "", createdAt: c.fx.now().toISOString() } as never);
  await c.fx.service.worker.checkStopConditions();
  assert.deepEqual(await c.stops(), ["over_budget"]);
});

test("5% unknown after 20 attempts pauses Sales", async () => {
  const c = await call();
  c.fx.advance(1000);
  await c.action("first", "unknown");
  for (let n = 0; n < 18; n++) { c.fx.advance(1000); await c.action(`ok${n}`, "answered"); }
  await c.fx.service.worker.checkStopConditions();
  assert.deepEqual(await c.stops(), ["unknown_results"]);
});

test("the usage route needs the call's token", async () => {
  const c = await call();
  const app = express();
  app.use(express.json());
  app.use("/mcp", createSalesTradeMcpRouter({ service: c.fx.service, config: c.fx.config, now: c.fx.now }));
  const server = await listen(app);
  const post = (authorization: string) => fetch(`${server.url}/mcp/usage`, { method: "POST", headers: { Authorization: authorization, "Content-Type": "application/json" }, body: JSON.stringify({ talkSeconds: 60 }) });
  try {
    assert.equal((await post("Bearer nope")).status, 401);
    assert.deepEqual(await (await post(`Bearer ${c.token}`)).json(), { saved: true });
    assert.ok(!(c.fx.service.availableTools() as string[]).some(name => name.includes("usage")));
  } finally { await server.close(); }
});
