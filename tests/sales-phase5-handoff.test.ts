import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { decideHandoffMove } from "../src/modules/sales/handoff.js";
import type { ProvisionRequest, ProvisionSender } from "../src/modules/sales/provision.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { createProvisionResolvedRouter, signSalesEvent } from "../src/routes/sales/sales-events.routes.js";
import { dialledCall, listen, MONDAY_MORNING, recordDncr, salesFixture, STAFF, TENANT } from "./helpers/sales-fixture.js";
import { fakeCalendar } from "./helpers/fake-calendar.js";

const rejects = (code: string) => (error: unknown) => (error as { code?: string }).code === code;

function setup(sender?: ProvisionSender) {
  const sent: ProvisionRequest[] = [];
  const provisionSender: ProvisionSender = sender ?? { async send(request) { sent.push(request); return { ok: true }; } };
  const fx = salesFixture({}, undefined, { provisionSender });
  return { fx, sent };
}

async function paidLead(fx: ReturnType<typeof salesFixture>) {
  const lead = await fx.createLead();
  await fx.service.admin.setHandoff(lead.id, { state: "offer_accepted", reason: "Owner agreed on the phone" }, STAFF);
  await fx.service.handleProductEvent({ eventId: "evt-paid-0001", type: "subscription.paid", product: "trade", businessRef: "biz-1", leadRef: lead.id, occurredAt: fx.now().toISOString() });
  return lead;
}

const PROVISION = { authorisedOwnerRef: "owner-ref-1", offerVersion: "offer-v1", verifiedPurchaseRef: "purchase-ref-1", agreedSetupScope: "Standard setup", currency: "AUD" };

test("who may set each handoff state, and that it only moves forward", () => {
  assert.equal(decideHandoffMove("ai", "none", "demo_booked").allowed, true);
  for (const to of ["demo_completed", "offer_accepted", "billing_verified", "provisioning", "shadow", "live"] as const) assert.equal(decideHandoffMove("ai", "none", to).allowed, false, `ai ${to}`);
  assert.equal(decideHandoffMove("human", "none", "billing_verified", "because").allowed, false, "only a signed product event sets billing_verified");
  assert.equal(decideHandoffMove("human", "none", "offer_accepted").code, "REASON_REQUIRED");
  assert.equal(decideHandoffMove("human", "demo_completed", "offer_accepted", "agreed").allowed, true);
  assert.equal(decideHandoffMove("product_event", "billing_verified", "offer_accepted").allowed, false);
  assert.equal(decideHandoffMove("system", "shadow", "demo_completed").allowed, false, "never backwards");
  assert.equal(decideHandoffMove("human", "closed", "offer_accepted", "x y z").code, "HANDOFF_CLOSED");
  assert.equal(decideHandoffMove("system", "provisioning", "manual_review").allowed, true);
  assert.equal(decideHandoffMove("system", "manual_review", "shadow").allowed, false);
});

test("a confirmed booking sets demo_booked and nothing a call says sets a later state", async () => {
  const cal = fakeCalendar([{ slotId: "slot-a", startsAt: "2026-12-07T23:00:00.000Z", endsAt: "2026-12-07T23:30:00.000Z" }]);
  const fx = salesFixture({}, undefined, { calendar: cal.calendar });
  const { scopeToken, lead } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now());
  assert.equal((await fx.service.admin.handoffStatus(lead.id)).handoffState, "none");
  await fx.service.runTool("hold_demo_slot", scope, { slotId: "slot-a" });
  await fx.service.runTool("confirm_demo_booking", scope, { contactAgreed: true });
  assert.equal((await fx.service.admin.handoffStatus(lead.id)).handoffState, "demo_booked");
  assert.ok(!Object.keys((await import("../src/modules/sales/service.js")).salesToolSchemas).some(name => /set_handoff|provision|convert/.test(name)));
});

test("accepting an offer stops outreach: plans and follow-ups are cancelled, links revoked, and no call is allowed", async () => {
  const { fx } = setup();
  const created = await fx.createLead();
  const { callPlan } = await fx.service.admin.createPlan(created.id, { requestKey: crypto.randomUUID(), expectedLeadVersion: created.version, localDateTime: "2026-12-07T11:10", timezone: "Australia/Sydney", reason: "Test call" }, STAFF);
  await recordDncr(fx, created.phone);
  await fx.service.admin.approvePlan(created.id, callPlan.id, { expectedLeadVersion: created.version }, STAFF);
  await fx.service.admin.setHandoff(created.id, { state: "offer_accepted", reason: "Agreed" }, STAFF);
  assert.equal((await fx.repository.getPlan(TENANT, callPlan.id))!.state, "CANCELLED");
  assert.equal((await fx.repository.getPlan(TENANT, callPlan.id))!.resultCode, "CONVERTED");
  const lead = (await fx.repository.getLead(TENANT, created.id))!;
  fx.setClock("2026-12-07T00:10:00.000Z");
  assert.equal((await fx.service.admin.callReadiness(lead.id)).hold?.code, "CONVERTED");
  const status = await fx.service.admin.handoffStatus(lead.id);
  assert.equal(status.outreachStopped, true);
});

test("a converted lead is not dialled even if a plan slipped through", async () => {
  const { fx } = setup();
  const created = await fx.createLead();
  const { callPlan } = await fx.service.admin.createPlan(created.id, { requestKey: crypto.randomUUID(), expectedLeadVersion: created.version, localDateTime: "2026-12-07T11:10", timezone: "Australia/Sydney", reason: "Test call" }, STAFF);
  await recordDncr(fx, created.phone);
  await fx.service.admin.approvePlan(created.id, callPlan.id, { expectedLeadVersion: created.version }, STAFF);
  // Sets the state directly, as a near-simultaneous change would, without the cleanup.
  await fx.repository.saveHandoff({ leadId: created.id, tenantId: TENANT, state: "offer_accepted", updatedBy: "t", updatedAt: MONDAY_MORNING }, null);
  fx.setClock("2026-12-07T00:10:00.000Z");
  const { fakeBridge } = await import("./helpers/sales-fixture.js");
  const bridge = fakeBridge();
  const result = await fx.service.worker.processDueCallPlans(bridge);
  assert.equal(bridge.dials.length, 0);
  assert.equal(result.stopped, 1);
});

test("Trade's billing and active events set billing_verified and live, and a person cannot set them", async () => {
  const { fx } = setup();
  const lead = await fx.createLead();
  await assert.rejects(() => fx.service.admin.setHandoff(lead.id, { state: "billing_verified", reason: "trust me" }, STAFF), rejects("HANDOFF_NOT_ALLOWED"));
  await fx.service.handleProductEvent({ eventId: "evt-paid-0002", type: "subscription.paid", product: "trade", businessRef: "biz-2", leadRef: lead.id, occurredAt: fx.now().toISOString() });
  assert.equal((await fx.service.admin.handoffStatus(lead.id)).handoffState, "billing_verified");
  await fx.service.handleProductEvent({ eventId: "evt-active-001", type: "account.active", product: "trade", businessRef: "biz-2", leadRef: lead.id, occurredAt: fx.now().toISOString() });
  assert.equal((await fx.service.admin.handoffStatus(lead.id)).handoffState, "live");
});

test("a setup request needs verified billing, is sent once, carries only the agreed fields, and never repeats after an unknown result", async () => {
  const { fx, sent } = setup();
  const early = await fx.createLead();
  await assert.rejects(() => fx.service.admin.requestProvision(early.id, PROVISION, STAFF), rejects("BILLING_NOT_VERIFIED"));
  const lead = await paidLead(fx);
  assert.deepEqual(await fx.service.admin.requestProvision(lead.id, PROVISION, STAFF), { status: "REQUESTED" });
  assert.deepEqual(await fx.service.admin.requestProvision(lead.id, PROVISION, STAFF), { status: "ALREADY_REQUESTED" });
  assert.equal(sent.length, 1);
  assert.deepEqual(Object.keys(sent[0]!).sort(), [
    "action_id", "agreed_setup_scope", "authorised_owner_ref", "business_display_name", "correlation_id", "currency", "event_id", "event_type",
    "handoff_version", "offer_version", "prospect_id", "verified_purchase_ref", "version",
  ]);
  assert.ok(!/@|\+61|transcript|recording/i.test(JSON.stringify(sent[0])), "no contact details, transcript or recording");
  assert.equal((await fx.service.admin.handoffStatus(lead.id)).handoffState, "provisioning");

  const unknown = setup({ async send() { return { ok: false, code: "UNKNOWN" }; } });
  const l2 = await paidLead(unknown.fx);
  await assert.rejects(() => unknown.fx.service.admin.requestProvision(l2.id, PROVISION, STAFF), rejects("RESULT_UNKNOWN"));
  await assert.rejects(() => unknown.fx.service.admin.requestProvision(l2.id, PROVISION, STAFF), rejects("RECONCILE_FIRST"));
});

test("with no sender or the switch off, no request is made", async () => {
  const fx = salesFixture({}, undefined, {});
  const lead = await paidLead(fx);
  await assert.rejects(() => fx.service.admin.requestProvision(lead.id, PROVISION, STAFF), rejects("PROVISION_UNAVAILABLE"));
  const off = setup();
  off.fx.setConfig({ provisionEnabled: false });
  const l2 = await paidLead(off.fx);
  await assert.rejects(() => off.fx.service.admin.requestProvision(l2.id, PROVISION, STAFF), rejects("PROVISION_UNAVAILABLE"));
  assert.equal(off.sent.length, 0);
});

async function server(fx: ReturnType<typeof salesFixture>) {
  const app = express();
  app.use("/resolved", express.raw({ type: "application/json", limit: "16kb" }), createProvisionResolvedRouter({ service: fx.service, config: () => fx.config(), now: () => fx.now() }));
  return listen(app);
}
async function post(url: string, secret: string, body: unknown, now: Date) {
  const raw = JSON.stringify(body);
  const ts = Math.floor(now.getTime() / 1000);
  const res = await fetch(`${url}/resolved`, { method: "POST", body: raw, headers: { "content-type": "application/json", "x-bmspro-timestamp": String(ts), "x-bmspro-signature": signSalesEvent(secret, ts, raw) } });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
}
const answer = (leadId: string, over: Record<string, unknown> = {}) => ({
  eventId: "res-0000001", type: "TenantProvisionResolved", version: "1", actionId: `provision:${leadId}`, correlationId: leadId, state: "complete", receiptId: "receipt-1", ...over,
});

test("Trade's answer: complete goes to shadow; partial goes to manual review with a task; duplicates, wrong ids and extra data are refused", async () => {
  const { fx } = setup();
  const lead = await paidLead(fx);
  await fx.service.admin.requestProvision(lead.id, PROVISION, STAFF);
  const srv = await server(fx);
  try {
    const secret = fx.config().provisionResolvedSecret!;
    const now = fx.now();
    assert.equal((await post(srv.url, secret, answer(lead.id, { correlationId: "someone-else" }), now)).status, 403);
    assert.equal((await post(srv.url, secret, answer(lead.id, { actionId: "provision:not-a-lead-1234" }), now)).status, 403);
    assert.equal((await post(srv.url, secret, answer(lead.id, { transcript: "hello" }), now)).status, 400, "extra data is refused");
    assert.equal((await post(srv.url, secret, answer(lead.id, { inbox: ["mail"] }), now)).status, 400);
    assert.equal((await post(srv.url, fx.config().eventsSecret!, answer(lead.id), now)).status, 401, "signed with the wrong secret");
    const ok = await post(srv.url, secret, answer(lead.id), now);
    assert.deepEqual(ok.body, { accepted: true, status: "processed" });
    assert.equal((await fx.service.admin.handoffStatus(lead.id)).handoffState, "shadow");
    assert.equal((await post(srv.url, secret, answer(lead.id), now)).body.status, "duplicate");
  } finally { await srv.close(); }

  const b = setup();
  const l2 = await paidLead(b.fx);
  await b.fx.service.admin.requestProvision(l2.id, PROVISION, STAFF);
  const srv2 = await server(b.fx);
  try {
    const out = await post(srv2.url, b.fx.config().provisionResolvedSecret!, answer(l2.id, { eventId: "res-0000002", state: "partial", unresolvedStep: "import", reasonCode: "IMPORT_FAILED" }), b.fx.now());
    assert.equal(out.status, 200);
    assert.equal((await b.fx.service.admin.handoffStatus(l2.id)).handoffState, "manual_review");
    const tasks = await b.fx.repository.listTasks(TENANT, { leadId: l2.id, statuses: ["pending"], limit: 20 });
    assert.equal(tasks.filter(task => task.type === "handover").length, 1);
    assert.match(tasks[0]!.notes, /refund or credit/);
  } finally { await srv2.close(); }
});

test("the provision answer route is off by default", async () => {
  const { fx } = setup();
  fx.setConfig({ provisionEnabled: false });
  const srv = await server(fx);
  try { assert.equal((await post(srv.url, fx.config().provisionResolvedSecret!, answer("x".repeat(64)), fx.now())).status, 404); }
  finally { await srv.close(); }
});
