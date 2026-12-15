import assert from "node:assert/strict";
import test from "node:test";
import { currentFacts, planFactSchema, spokenPrice, SYDNEY_TODAY, type PlanFact } from "../src/modules/super-rag/facts.js";
import { publishedPriceList } from "../src/modules/super-rag/price-list.js";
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

test("get_plan_facts answers from published information only while the plan table is empty", async () => {
  const asked: string[] = [];
  let confidence: "high" | "low" = "high";
  const fx = salesFixture({}, undefined, {
    planInformation: async question => { asked.push(question); return { status: "FOUND", passages: [{ title: "Plans", text: "Starter: AU$29 per 28 days" }], message: "", confidence }; },
  });
  const { dial } = await dialledCall(fx);
  const scope = verifyScopeToken(dial.scopeToken, fx.config().scopeSecret!, fx.now())!;

  assert.equal(((await fx.service.runTool("get_plan_facts", scope, {})).plans as unknown[]).length, 2);
  assert.equal((await fx.service.runTool("get_plan_facts", scope, { plan: "enterprise" })).status, "NO_MATCH");
  assert.equal(asked.length, 0, "the table wins while it has plans");

  fx.planFactsList.length = 0;
  const found = await fx.service.runTool("get_plan_facts", scope, { plan: "Starter" });
  assert.equal(found.status, "FOUND");
  assert.match(JSON.stringify(found.passages), /AU\$29/);
  assert.deepEqual(asked, ["Starter plan price"]);

  confidence = "low";
  assert.equal((await fx.service.runTool("get_plan_facts", scope, {})).status, "NO_MATCH", "a loose match is never quoted as a price");
});

test("the price list arrives whole, from price entries only, and is never cut short", async () => {
  const list = "All prices are billed every 28 days.\nStarter: AU$29\nTrade Pro: AU$99\n50 Staff: AU$299";
  const entry = (title: string, content: string) => ({ knowledgeId: title, title, content });
  const repo = (...rows: ReturnType<typeof entry>[]) => ({ textSearch: async () => rows });

  const found = await publishedPriceList("trade", repo(entry("Example job", "Six downlights: $450"), entry("Subscription plan", list), entry("Plan overview", "No figures here.")));
  assert.deepEqual(found?.passages, [{ title: "Subscription plan", text: list }]);
  assert.equal(await publishedPriceList("trade", repo(entry("Example job", "$450"))), null);
  assert.equal(await publishedPriceList("trade", repo(entry("Pricing", "$1 " + "x".repeat(7000)))), null);
});
