import assert from "node:assert/strict";
import test from "node:test";
import { currentFacts, planFactSchema, spokenPrice, SYDNEY_TODAY, type PlanFact } from "../src/modules/super-rag/facts.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { dialledCall, salesFixture } from "./helpers/sales-fixture.js";

const fact = (overrides: Partial<PlanFact> = {}): PlanFact => ({
  id: "1", planKey: "starter", name: "Starter", priceCents: 9900, currency: "AUD", billingPeriod: "month", trialDays: 14, includes: "1 user", limits: "", notes: "",
  validFrom: null, validTo: null, published: true, updatedAt: "2026-12-01T00:00:00.000Z", ...overrides,
});

test("a price is spoken in plain words", () => {
  assert.equal(spokenPrice({ priceCents: 9900, billingPeriod: "month" }), "$99 AUD per month");
  assert.equal(spokenPrice({ priceCents: 12950, billingPeriod: "year" }), "$129.50 AUD per year");
  assert.equal(spokenPrice({ priceCents: 2900, billingPeriod: "4weeks" }), "$29 AUD every 28 days");
  assert.equal(spokenPrice({ priceCents: 0, billingPeriod: "month" }), "free");
  assert.equal(spokenPrice({ priceCents: 5000, billingPeriod: "once" }), "$50 AUD one-off");
});

test("only published facts that are in force today are given, and a plan can be asked for by name", () => {
  const facts = [
    fact(), fact({ id: "2", planKey: "growth", name: "Growth", priceCents: 19900, trialDays: null }),
    fact({ id: "3", planKey: "draft", name: "Draft", published: false }),
    fact({ id: "4", planKey: "old", name: "Old", validTo: "2026-11-30" }),
    fact({ id: "5", planKey: "soon", name: "Soon", validFrom: "2027-01-01" }),
  ];
  assert.deepEqual(currentFacts(facts, "2026-12-08").map(item => item.plan), ["Starter", "Growth"]);
  assert.deepEqual(currentFacts(facts, "2026-12-08", "grow").map(item => item.plan), ["Growth"]);
  assert.deepEqual(currentFacts(facts, "2026-12-08", "enterprise"), []);
  assert.deepEqual(currentFacts(facts, "2026-12-08", "starter")[0], { plan: "Starter", price: "$99 AUD per month", trialDays: 14, includes: "1 user" });
});

test("the plan fact form checks prices, dates and keys", () => {
  const ok = { planKey: "Starter", name: "Starter", priceCents: 9900 };
  assert.equal(planFactSchema.parse(ok).planKey, "starter");
  assert.equal(planFactSchema.parse(ok).published, false, "a new fact is a draft until published");
  for (const bad of [
    { ...ok, priceCents: -1 }, { ...ok, priceCents: 99.5 }, { ...ok, planKey: "a" }, { ...ok, validFrom: "2026-12-31", validTo: "2026-12-01" },
    { ...ok, validTo: "31/12/2026" }, { ...ok, billingPeriod: "decade" }, { ...ok, extra: true },
  ]) assert.equal(planFactSchema.safeParse(bad).success, false, JSON.stringify(bad));
});

test("Sydney's date is used for validity", () => {
  assert.equal(SYDNEY_TODAY(new Date("2026-12-07T23:30:00.000Z")), "2026-12-08");
});

test("Sophie's get_plan_facts tool returns exact figures, narrows by plan and never guesses", async () => {
  const fx = salesFixture();
  const { dial } = await dialledCall(fx);
  const scope = verifyScopeToken(dial.scopeToken, fx.config().scopeSecret!, fx.now())!;
  const all = await fx.service.runTool("get_plan_facts", scope, {});
  assert.equal(all.status, "FOUND");
  assert.deepEqual((all.plans as { plan: string }[]).map(item => item.plan), ["Starter", "Growth"]);
  assert.match(String(all.message), /exactly as written/);
  assert.deepEqual(((await fx.service.runTool("get_plan_facts", scope, { plan: "growth" })).plans as { price: string }[]).map(item => item.price), ["$199 AUD per month"]);
  const none = await fx.service.runTool("get_plan_facts", scope, { plan: "enterprise" });
  assert.equal(none.status, "NO_MATCH");
  assert.match(String(none.message), /Do not guess a price/);
  assert.equal((await fx.service.runTool("get_plan_facts", scope, { plan: "x".repeat(61) })).code, "INVALID_ARGUMENTS");
});
