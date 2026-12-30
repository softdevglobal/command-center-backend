import assert from "node:assert/strict";
import test from "node:test";
import { salesConfig } from "../src/modules/sales/config.js";
import { DEMO_ROUTES, parseVerifiedRoutes } from "../src/modules/sales/demo-routes.js";
import { MESSAGE_TEMPLATE_IDS, renderTemplate, TemplateError, templateInfo } from "../src/modules/sales/message-templates.js";
import { approvedPlan, fakeBridge, salesFixture } from "./helpers/sales-fixture.js";

test("the campaign profile needs all three details, each one short plain line", () => {
  assert.equal(salesConfig({}).campaign, null);
  assert.equal(salesConfig({ AI_SALES_CAMPAIGN_BUSINESS_NAME: "BMS Pro Trade", AI_SALES_CAMPAIGN_RETURN_CONTACT: "1300 000 000" }).campaign, null);
  const full = { AI_SALES_CAMPAIGN_BUSINESS_NAME: "BMS Pro Trade", AI_SALES_CAMPAIGN_RETURN_CONTACT: "1300 000 000", AI_SALES_CAMPAIGN_COMPLAINTS_CONTACT: "complaints@example.test" };
  assert.deepEqual(salesConfig(full).campaign, { businessName: "BMS Pro Trade", returnContact: "1300 000 000", complaintsContact: "complaints@example.test" });
  assert.equal(salesConfig({ ...full, AI_SALES_CAMPAIGN_RETURN_CONTACT: "a\nb" }).campaign, null);
  assert.equal(salesConfig({ ...full, AI_SALES_CAMPAIGN_BUSINESS_NAME: "x".repeat(121) }).campaign, null);
});

test("verified demo routes are empty by default and drop unknown ids", () => {
  assert.equal(salesConfig({}).verifiedRoutes.size, 0);
  assert.deepEqual([...parseVerifiedRoutes("quote_writing, missed_calls, nonsense, missed_calls")], ["missed_calls", "quote_writing"]);
  assert.equal(DEMO_ROUTES.length, 10);
});

test("message templates render only when every field is present and plain", () => {
  assert.equal(
    renderTemplate("demo_link", { verified_link: "https://demo.example.test/s/abc" }),
    "Here's the BMS Pro Trade desktop demo link we discussed: https://demo.example.test/s/abc It opens the sample job we'll run together. No customer data or software connection is needed.",
  );
  assert.match(renderTemplate("tenant_onboarding_status"), /ready for setup/);
  const code = (fn: () => unknown) => { try { fn(); } catch (error) { return error instanceof TemplateError ? error.code : "OTHER"; } return "NONE"; };
  assert.equal(code(() => renderTemplate("demo_link", {})), "MISSING_FIELD");
  assert.equal(code(() => renderTemplate("demo_link", { verified_link: "  " })), "MISSING_FIELD");
  assert.equal(code(() => renderTemplate("demo_link", { verified_link: "a {b}" })), "BAD_FIELD_VALUE");
  assert.equal(code(() => renderTemplate("demo_link", { verified_link: "a\nb" })), "BAD_FIELD_VALUE");
  assert.equal(code(() => renderTemplate("demo_link", { verified_link: "x", extra: "y" })), "UNEXPECTED_FIELD");
  assert.equal(code(() => renderTemplate("nope")), "UNKNOWN_TEMPLATE");
  const sample: Record<string, string> = { verified_link: "x", verified_local_datetime: "x", joining_instructions: "x", plan_summary: "x", finished_demo_action: "x", verified_next_action: "x" };
  for (const id of MESSAGE_TEMPLATE_IDS) {
    const fields = Object.fromEntries(templateInfo(id).fields.map(name => [name, sample[name]!]));
    assert.doesNotMatch(renderTemplate(id, fields), /\{[a-z_]+\}/, id);
  }
});

test("without a campaign profile the worker dials no new campaign call", async () => {
  const fx = salesFixture();
  await approvedPlan(fx);
  fx.setConfig({ campaign: null });
  const bridge = fakeBridge();
  const result = await fx.service.worker.processDueCallPlans(bridge);
  assert.equal(result.dialled, 0);
  assert.equal(bridge.dials.length, 0);
  const plan = [...fx.state.plans.values()][0]!;
  assert.equal(plan.state, "APPROVED");
  assert.equal(plan.leaseUntil, null);
});

test("a new plan cannot use the retired qualification call type, and the qualify stage defaults to booking a demo", async () => {
  const { isCallTypeRetired, defaultCallType } = await import("../src/modules/sales/call-types.js");
  assert.equal(isCallTypeRetired("qualification"), true);
  assert.equal(isCallTypeRetired("intro"), false);
  assert.equal(defaultCallType("qualify"), "demo_booking");
});
