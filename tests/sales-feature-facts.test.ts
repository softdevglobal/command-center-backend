import assert from "node:assert/strict";
import test from "node:test";
import { publishedFeatureFacts } from "../src/modules/super-rag/feature-facts.js";
import { salesFixture } from "./helpers/sales-fixture.js";

test("feature facts hold every published entry except the price list, within the size cap", async () => {
  const entries = [
    { title: "Team and staff", content: "The owner adds staff and sets leave.", product: "trade" },
    { title: "subcription plan", content: "Starter: AU$29 per 28 days - Up to 5 staff", product: "trade" },
    { title: "Plans overview", content: "Plans differ by staff and SMS.", product: "trade" },
    { title: "Common", content: "Applies to every product.", product: "all" },
    { title: "Empty", content: "   ", product: "trade" },
  ];
  const facts = await publishedFeatureFacts("trade", { listPublishedEntries: async () => entries });
  assert.deepEqual(facts.map(fact => fact.title), ["Team and staff", "Plans overview", "Common"]);
  const big = Array.from({ length: 20 }, (_, i) => ({ title: `E${i}`, content: "x".repeat(1500), product: "trade" }));
  const capped = await publishedFeatureFacts("trade", { listPublishedEntries: async () => big });
  assert.ok(capped.every(fact => fact.text.length <= 1200));
  assert.ok(capped.reduce((sum, fact) => sum + fact.text.length, 0) <= 7000);
  assert.deepEqual(await publishedFeatureFacts("trade", {}), []);
});

test("get_feature_facts is offered only when feature facts are connected", () => {
  assert.ok(!salesFixture().service.availableTools().includes("get_feature_facts"));
  const fx = salesFixture({}, undefined, { featureFacts: async () => [{ title: "Team", text: "Add staff." }] });
  assert.ok(fx.service.availableTools().includes("get_feature_facts"));
});
