import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { salesConfig } from "../src/modules/sales/config.js";
import type { PriceCheckDependencies } from "../src/modules/sales/price-check.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import type { PlanFact } from "../src/modules/super-rag/facts.js";
import { dialledCall, fakeBridge, recordDncr, salesFixture, MONDAY_MORNING, STAFF } from "./helpers/sales-fixture.js";

// A sample catalogue, not real prices.
const starter: PlanFact = { id: "1", planKey: "starter", name: "Starter", priceCents: 29900, currency: "AUD", billingPeriod: "4weeks", trialDays: null, includes: "", limits: "", notes: "", validFrom: null, validTo: null, published: true, updatedAt: "" };

async function call(quotesEnabled: boolean) {
  let lookups = 0;
  const priceCheck: PriceCheckDependencies = { facts: async () => [starter], payment: { find: async () => { lookups++; return [{ planCents: 29900, days: 28 }]; } } };
  const fx = salesFixture({ quotesEnabled }, MONDAY_MORNING, {
    priceCheck,
    featureFacts: async () => [{ title: "Trade", text: "Starter is $99." }, { title: "Trade", text: "Works with Xero." }],
    searchKnowledge: async () => ({ status: "FOUND", passages: [{ title: "Trade", text: "Starter is $99." }], message: "" }),
  });
  const { scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
  return { fx, scope, lookups: () => lookups, run: (name: "get_plan_facts" | "get_lead_context" | "get_feature_facts") => fx.service.runTool(name, scope, {}) };
}

test("quotes are on only when the setting is exactly true", () => {
  for (const [value, on] of [[undefined, false], ["", false], ["false", false], ["1", false], ["true", true]] as const)
    assert.equal(salesConfig({ AI_SALES_QUOTES_ENABLED: value }).quotesEnabled, on, String(value));
});

test("with quotes off a matching price is not given, and the call setup lookup makes no staff task", async () => {
  const c = await call(false);
  const before = (await c.fx.service.admin.dueTasks()).tasks.length;
  const result = await c.run("get_plan_facts");
  assert.deepEqual([result.status, result.code, result.plans], ["UNAVAILABLE", "PRICE_CATALOGUE_UNPUBLISHED", []]);
  assert.doesNotMatch(JSON.stringify(result), /299|\$/);
  assert.equal(c.lookups(), 0);
  assert.equal((await c.fx.service.admin.dueTasks()).tasks.length, before);
  assert.doesNotMatch(JSON.stringify(await c.run("get_feature_facts")), /\$99/);
});

test("with quotes on the checked price is given", async () => {
  const c = await call(true);
  assert.equal((await c.run("get_plan_facts")).status, "FOUND");
});

test("an amount typed into call notes or a script never reaches the call", async () => {
  const priceCheck: PriceCheckDependencies = { facts: async () => [], payment: { find: async () => [] } };
  for (const [text, clean] of [["Starter is $99.", false], ["Ask how they book jobs.", true]] as const) {
    const script = { version: "v1", opening: text, behaviourText: text };
    const applied: boolean[] = [];
    const callScripts = { resolveForDispatch: async () => ({ script, versions: {} }), forCall: async () => script, markApplied: async (_t: string, _p: string, value: boolean) => { applied.push(value); } };
    const fx = salesFixture({}, MONDAY_MORNING, { priceCheck, callScripts: callScripts as never });
    const lead = await fx.createLead();
    const { callPlan } = await fx.service.admin.createPlan(lead.id, {
      requestKey: randomUUID(), expectedLeadVersion: lead.version, localDateTime: "2026-12-07T11:10", timezone: "Australia/Sydney", reason: "Test call",
      objective: text, talkingPoints: [text], contextNote: text,
    }, STAFF);
    await recordDncr(fx, lead.phone);
    await fx.service.admin.approvePlan(lead.id, callPlan.id, { expectedLeadVersion: lead.version }, STAFF);
    fx.setClock("2026-12-07T00:10:00.000Z");
    const bridge = fakeBridge();
    await fx.service.worker.processDueCallPlans(bridge);
    assert.equal("script" in bridge.dials[0]!, clean, text);
    if (!clean) assert.deepEqual(applied, [false]);
    const scope = verifyScopeToken(bridge.dials[0]!.scopeToken, fx.config().scopeSecret!, fx.now())!;
    const context = JSON.stringify(await fx.service.runTool("get_lead_context", scope, {}));
    assert.equal(context.includes(text), clean, context);
    assert.equal((await fx.service.runTool("get_call_script", scope, {})).status, clean ? "FOUND" : "NO_MATCH", text);
  }
});
