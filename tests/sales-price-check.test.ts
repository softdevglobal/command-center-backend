import assert from "node:assert/strict";
import test from "node:test";
import type { ChargedPrice, PriceCheckDependencies } from "../src/modules/sales/price-check.js";
import { createTradePaymentCatalogue } from "../src/modules/sales/trade-price-catalogue.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import type { PlanFact } from "../src/modules/super-rag/facts.js";
import { dialledCall, salesFixture, MONDAY_MORNING } from "./helpers/sales-fixture.js";

// A sample catalogue, not real prices.
const starter: PlanFact = { id: "1", planKey: "starter", name: "Starter", priceCents: 29900, currency: "AUD", billingPeriod: "4weeks", trialDays: null, includes: "", limits: "", notes: "Setup is $50.", validFrom: null, validTo: null, published: true, updatedAt: "" };
const charged = (patch: Partial<ChargedPrice> = {}): ChargedPrice => ({ planCents: 29900, days: 28, ...patch });

async function ask(check: { facts?: PlanFact[]; charged?: ChargedPrice[] | Error }) {
  const priceCheck: PriceCheckDependencies = {
    facts: async () => check.facts ?? [starter],
    payment: { find: async () => { if (check.charged instanceof Error) throw check.charged; return check.charged ?? [charged()]; } },
  };
  const fx = salesFixture({}, MONDAY_MORNING, { priceCheck });
  const { scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
  const run = () => fx.service.runTool("get_plan_facts", scope, {});
  const tasks = async () => (await fx.service.admin.dueTasks()).tasks.filter(task => task.notes.includes("PRICE_"));
  return { fx, scope, run, tasks };
}

test("a matching A$299 price is quoted and creates no task", async () => {
  const c = await ask({});
  const result = await c.run();
  assert.equal(result.status, "FOUND");
  assert.equal((result.plans as { price: string }[])[0]!.price, "$299 AUD every 28 days");
  assert.doesNotMatch(JSON.stringify(result.plans), /\$50/);
  assert.match(result.catalogueVersion as string, /^published-/);
  assert.equal((await c.tasks()).length, 0);
});

test("every failed check quotes nothing and creates one staff task", async () => {
  const cases: [string, Parameters<typeof ask>[0], string][] = [
    ["amount", { charged: [charged({ planCents: 32800 })] }, "PRICE_CATALOGUE_MISMATCH"],
    ["billing days", { charged: [charged({ days: 7 })] }, "PRICE_CATALOGUE_MISMATCH"],
    ["a calendar month against 28 days", { facts: [{ ...starter, billingPeriod: "month" }] }, "PRICE_CATALOGUE_MISMATCH"],
    ["no Trade plan", { charged: [] }, "PRICE_CATALOGUE_MISMATCH"],
    ["nothing published", { facts: [{ ...starter, published: false }] }, "PRICE_CATALOGUE_UNPUBLISHED"],
    ["expired price", { facts: [{ ...starter, validTo: "2026-11-30" }] }, "PRICE_CATALOGUE_STALE"],
    ["payment system down", { charged: new Error("down") }, "PRICE_CATALOGUE_STALE"],
  ];
  for (const [label, setup, code] of cases) {
    const c = await ask(setup);
    for (let call = 0; call < 2; call++) {
      const result = await c.run();
      assert.deepEqual([result.status, result.code, result.plans], ["UNAVAILABLE", code, []], label);
      assert.deepEqual(Object.keys(result.priceError as object), ["code", "catalogue_version", "lead_id", "correlation_id"], label);
      assert.doesNotMatch(JSON.stringify(result), /\$|29900|32800/, label);
    }
    assert.equal((await c.tasks()).length, 1, label);
  }
});

test("a price can not reach the call through the information search", async () => {
  const priceCheck: PriceCheckDependencies = { facts: async () => [], payment: { find: async () => [] } };
  for (const [text, status] of [["Starter is $299 a month.", "NO_MATCH"], ["Works with Xero.", "FOUND"]] as const) {
    const fx = salesFixture({}, MONDAY_MORNING, { priceCheck, featureFacts: async () => [{ title: "Trade", text }], searchKnowledge: async () => ({ status: "FOUND", passages: [{ title: "Trade", text }], message: "" }) });
    const { scopeToken } = await dialledCall(fx);
    const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
    assert.equal((await fx.service.runTool("get_feature_facts", scope, {})).status, status, text);
    assert.equal((await fx.service.runTool("search_sales_knowledge", scope, { question: "integrations" })).status, status, text);
  }
});

test("Trade's plan records are read for the amount and the billing days", async () => {
  const catalogue = createTradePaymentCatalogue({
    plans: async collection => collection === "subscription_plans" ? [{ name: "Starter", plan_key: "starter", price: 299, active: true, billingCycle: "monthly" }] : [],
  });
  assert.deepEqual(await catalogue.find({ planKey: "starter", name: "Starter" }), [charged()]);
});
