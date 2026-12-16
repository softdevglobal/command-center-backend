import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { parseHolidays } from "../src/modules/sales/call-gates.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { SIGNOFF_AREAS } from "../src/modules/sales/types.js";
import { dialledCall, salesFixture, STAFF, TENANT } from "./helpers/sales-fixture.js";

const rejects = (code: string) => (error: unknown) => (error as { code?: string }).code === code;

test("the funnel reports completed demos per 100 connected eligible calls, with sample sizes and what is not recorded", async () => {
  const fx = salesFixture();
  const empty = await fx.service.admin.metrics({});
  assert.equal(empty.completedDemosPer100ConnectedEligibleCalls, null, "no calls, no rate");
  assert.equal(empty.sample.smallSample, true);

  const { scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now());
  await fx.service.runTool("record_call_outcome", scope, { outcome: "interested", summary: "keen" });
  const m = await fx.service.admin.metrics({});
  assert.equal(m.funnel.connectedEligibleCalls, 1);
  assert.equal(m.funnel.interested, 1);
  assert.equal(m.completedDemosPer100ConnectedEligibleCalls, 0);
  assert.equal(m.sample.smallSample, true, "one call is a small sample");
  assert.ok(m.notRecorded.includes("complaints") && m.notRecorded.includes("plan_selected"));
});

test("voicemails, wrong persons and gatekeepers are not connected eligible calls", async () => {
  const fx = salesFixture();
  const { scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now());
  await fx.service.runTool("record_call_outcome", scope, { outcome: "voicemail", summary: "" });
  assert.equal((await fx.service.admin.metrics({})).funnel.connectedEligibleCalls, 0);
});

test("opt-outs are counted, and a bad period is refused", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  await fx.service.admin.suppressContact(lead.id, { reason: "opt_out" }, STAFF);
  assert.equal((await fx.service.admin.metrics({})).breakouts.optOuts, 1);
  await assert.rejects(() => fx.service.admin.metrics({ from: "2026-12-08T00:00:00Z", to: "2026-12-01T00:00:00Z" }), rejects("INVALID_PERIOD"));
});

test("a stop condition pauses the agent, cannot be resumed past, and is cleared only by a person with a reason", async () => {
  const fx = salesFixture();
  const raised = await fx.service.admin.raiseStop({ code: "misrepresented_feature", detail: "Tinara described a screen that does not exist" }, STAFF);
  assert.equal(raised.raised, true);
  assert.equal((await fx.service.admin.settings()).paused, true);
  assert.equal((await fx.service.admin.raiseStop({ code: "misrepresented_feature", detail: "same thing again here" }, STAFF)).raised, false, "not raised twice while open");
  await assert.rejects(() => fx.service.admin.setPaused({ paused: false }, STAFF), rejects("STOP_OPEN"));
  const [stop] = (await fx.service.admin.stops()).open;
  await fx.service.admin.clearStop(stop!.id, { reason: "Wording fixed and re-tested" }, STAFF);
  assert.equal((await fx.service.admin.stops()).open.length, 0);
  assert.equal((await fx.service.admin.settings()).paused, true, "clearing does not resume");
  assert.equal((await fx.service.admin.setPaused({ paused: false }, STAFF)).paused, false);
  await assert.rejects(() => fx.service.admin.clearStop(stop!.id, { reason: "Wording fixed and re-tested" }, STAFF), rejects("STOP_NOT_OPEN"));
});

test("a receipt left unknown for over an hour raises a stop automatically", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  await fx.repository.upsertAction({ actionId: "demo_link:x:sms", tenantId: TENANT, leadId: lead.id, type: "demo_link", state: "unknown", correlationId: "x", code: "UNKNOWN", createdAt: fx.now().toISOString(), updatedAt: fx.now().toISOString() });
  assert.deepEqual(await fx.service.worker.checkStopConditions(), { raised: 0 }, "not yet an hour");
  fx.advance(61 * 60_000);
  assert.deepEqual(await fx.service.worker.checkStopConditions(), { raised: 1 });
  assert.deepEqual(await fx.service.worker.checkStopConditions(), { raised: 0 }, "once while open");
  assert.equal((await fx.service.admin.settings()).paused, true);
  assert.equal((await fx.service.admin.stops()).open[0]!.code, "unresolved_record_state");
});

test("a setup answer naming the wrong prospect raises a tenant leak stop", async () => {
  const fx = salesFixture({}, undefined, { provisionSender: { async send() { return { ok: true }; } } });
  const lead = await fx.createLead();
  await fx.service.admin.setHandoff(lead.id, { state: "offer_accepted", reason: "Agreed" }, STAFF);
  await fx.service.handleProductEvent({ eventId: "evt-paid-6001", type: "subscription.paid", product: "trade", businessRef: "b", leadRef: lead.id, occurredAt: fx.now().toISOString() });
  await fx.service.admin.requestProvision(lead.id, { authorisedOwnerRef: "owner-1", offerVersion: "offer-v1", verifiedPurchaseRef: "purchase-1", agreedSetupScope: "Standard", currency: "AUD" }, STAFF);
  await assert.rejects(() => fx.service.handleProvisionResolved({ eventId: "res-6000001", type: "TenantProvisionResolved", version: "1", actionId: `provision:${lead.id}`, correlationId: "another-prospect", state: "complete", receiptId: "r-1" }), rejects("UNKNOWN_REQUEST"));
  assert.equal((await fx.service.admin.stops()).open[0]!.code, "tenant_leak");
});

test("release readiness needs every sign-off, no open stop and the owner's authorisation, and never lifts the hold", async () => {
  const fx = salesFixture({ releaseHold: true, releaseAuthRef: null });
  const start = await fx.service.admin.releaseReadiness();
  assert.equal(start.ready, false);
  assert.equal(start.releaseHoldOn, true);
  for (const area of SIGNOFF_AREAS) await fx.service.admin.recordSignoff({ area, evidenceRef: `review-${area}-1` }, STAFF);
  let state = await fx.service.admin.releaseReadiness();
  assert.equal(state.checks.filter(check => check.id.startsWith("signoff_") && check.ok).length, SIGNOFF_AREAS.length);
  assert.equal(state.ready, false, "the owner's authorisation reference is still missing");
  fx.setConfig({ releaseAuthRef: "OWNER-AUTH-1", holidays: parseHolidays("", String(new Date(fx.now()).getUTCFullYear())) });
  state = await fx.service.admin.releaseReadiness();
  assert.equal(state.ready, true);
  assert.equal(state.releaseHoldOn, true, "readiness never changes the hold");
  await fx.service.admin.raiseStop({ code: "wrong_billing", detail: "Charged the wrong amount in test" }, STAFF);
  assert.equal((await fx.service.admin.releaseReadiness()).ready, false);
  await assert.rejects(() => fx.service.admin.recordSignoff({ area: "legal", evidenceRef: "x1y" }, STAFF));
  void randomUUID;
});
