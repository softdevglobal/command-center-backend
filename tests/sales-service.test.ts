import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { SalesError } from "../src/modules/sales/errors.js";
import { normalizePhone, phoneHash } from "../src/modules/sales/phone.js";
import { decideStageMove, SALES_STAGES } from "../src/modules/sales/stages.js";
import { withinCallingHours, zonedLocalToUtc } from "../src/modules/sales/time.js";
import { leadInput, recordDncr, salesFixture, STAFF, TENANT, TEST_PHONE } from "./helpers/sales-fixture.js";

const rejectsWith = (code: string) => (error: unknown) => error instanceof SalesError && error.code === code;

test("the AI can never set trial, paid or active, from any stage", () => {
  for (const from of SALES_STAGES) {
    for (const to of ["trial", "paid", "active"] as const) {
      assert.equal(decideStageMove("ai", from, to).allowed, false, `${from} -> ${to}`);
    }
  }
  assert.equal(decideStageMove("ai", "screen", "qualify").allowed, true);
  assert.equal(decideStageMove("ai", "qualify", "demo").allowed, true);
  assert.equal(decideStageMove("ai", "demo", "lost").allowed, true);
});

test("people need a reason and still cannot set paid or active; product events only move forward", () => {
  assert.equal(decideStageMove("human", "screen", "demo", "").allowed, false);
  assert.equal(decideStageMove("human", "screen", "demo", "Booked by phone").allowed, true);
  assert.equal(decideStageMove("human", "trial", "paid", "Paid by invoice").allowed, false);
  assert.equal(decideStageMove("product_event", "lost", "trial").allowed, true);
  assert.equal(decideStageMove("product_event", "paid", "trial").allowed, false);
  assert.equal(decideStageMove("product_event", "active", "paid").allowed, false);
});

test("phone numbers are normalised to E.164 and never matched loosely", () => {
  assert.equal(normalizePhone("0412 345 678"), TEST_PHONE);
  assert.equal(normalizePhone("+61 (412) 345-678"), TEST_PHONE);
  assert.equal(normalizePhone("0061412345678"), TEST_PHONE);
  assert.equal(normalizePhone("12"), null);
  assert.notEqual(phoneHash(TEST_PHONE), TEST_PHONE);
});

test("calling hours follow the recipient's time zone", () => {
  const monday = zonedLocalToUtc("2026-12-07T10:00", "Australia/Sydney")!;
  assert.equal(monday.toISOString(), "2026-12-06T23:00:00.000Z");
  assert.equal(withinCallingHours(monday, "Australia/Sydney"), true);
  assert.equal(withinCallingHours(zonedLocalToUtc("2026-12-07T20:30", "Australia/Sydney")!, "Australia/Sydney"), false);
  assert.equal(withinCallingHours(zonedLocalToUtc("2026-12-12T16:00", "Australia/Sydney")!, "Australia/Sydney"), true);
  assert.equal(withinCallingHours(zonedLocalToUtc("2026-12-13T11:00", "Australia/Sydney")!, "Australia/Sydney"), false);
  assert.equal(withinCallingHours(monday, "Australia/Sydney", new Set(["2026-12-07"])), false);
  // Clocks went forward at 2am on 4 October 2026 in Sydney, so 2:30am that day does not exist.
  assert.equal(zonedLocalToUtc("2026-10-04T02:30", "Australia/Sydney"), null);
});

test("creating a lead is idempotent per request key and starts at screen", async () => {
  const fx = salesFixture();
  const requestKey = randomUUID();
  const first = await fx.service.admin.createLead({ requestKey, lead: leadInput({ phone: "0412 345 678" }) }, STAFF);
  const again = await fx.service.admin.createLead({ requestKey, lead: leadInput({ businessName: "Changed" }) }, STAFF);
  assert.equal(first.created, true);
  assert.equal(again.created, false);
  assert.equal(again.lead.id, first.lead.id);
  assert.equal(again.lead.businessName, "Test Plumbing");
  assert.equal(first.lead.phone, TEST_PHONE);
  assert.equal(first.lead.stage, "screen");
  assert.match(first.lead.id, /^[a-f0-9]{64}$/);
});

test("a lead needs a phone or an email, and phone numbers must be valid", async () => {
  const fx = salesFixture();
  await assert.rejects(fx.service.admin.createLead({ requestKey: randomUUID(), lead: leadInput({ phone: "", email: "" }) }, STAFF), rejectsWith("CONTACT_REQUIRED"));
  await assert.rejects(fx.service.admin.createLead({ requestKey: randomUUID(), lead: leadInput({ phone: "12" }) }, STAFF), rejectsWith("INVALID_PHONE"));
  await assert.rejects(fx.service.admin.createLead({ requestKey: randomUUID(), lead: leadInput({ timezone: "Mars/Base" }) }, STAFF), rejectsWith("INVALID_INPUT"));
});

test("edits need the current version, and stage corrections need a reason", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  const updated = await fx.service.admin.updateLead(lead.id, { expectedVersion: 1, lead: leadInput({ notes: "Called back" }) }, STAFF);
  assert.equal(updated.lead.version, 2);
  await assert.rejects(fx.service.admin.updateLead(lead.id, { expectedVersion: 1, lead: leadInput() }, STAFF), rejectsWith("VERSION_CONFLICT"));
  await assert.rejects(fx.service.admin.updateLead(lead.id, { expectedVersion: 2, stage: "demo" }, STAFF), rejectsWith("REASON_REQUIRED"));
  await assert.rejects(fx.service.admin.updateLead(lead.id, { expectedVersion: 2, stage: "paid", stageReason: "Paid" }, STAFF), rejectsWith("STAGE_NEEDS_PRODUCT_EVENT"));
  const moved = await fx.service.admin.updateLead(lead.id, { expectedVersion: 2, stage: "demo", stageReason: "Demo booked by phone" }, STAFF);
  assert.equal(moved.lead.stage, "demo");
  assert.equal(fx.state.stageEvents.length, 1);
  assert.equal(fx.state.stageEvents[0]!.actorType, "human");
});

test("another tenant's lead is never returned", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  fx.setConfig({ tenantId: "another-tenant" });
  assert.deepEqual((await fx.service.admin.listLeads()).leads, []);
  await assert.rejects(fx.service.admin.timeline(lead.id), rejectsWith("NOT_FOUND"));
  fx.setConfig({ tenantId: null });
  await assert.rejects(fx.service.admin.listLeads(), rejectsWith("NOT_CONFIGURED"));
});

test("the lead list pages with a cursor and shows the open call plan", async () => {
  const fx = salesFixture();
  for (let i = 0; i < 27; i++) { await fx.createLead({ businessName: `Lead ${i}` }); fx.advance(1000); }
  const first = await fx.service.admin.listLeads();
  assert.equal(first.leads.length, 25);
  assert.ok(first.nextCursor);
  const second = await fx.service.admin.listLeads(first.nextCursor!);
  assert.equal(second.leads.length, 2);
  assert.equal(second.nextCursor, null);
  assert.equal(new Set([...first.leads, ...second.leads].map(lead => lead.id)).size, 27);
  await assert.rejects(fx.service.admin.listLeads("not-a-cursor"), rejectsWith("INVALID_CURSOR"));
});

test("call plans accept in-window times with one open plan and allowlisted approval", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  const plan = { requestKey: randomUUID(), expectedLeadVersion: 1, localDateTime: "2026-12-07T14:00", timezone: "Australia/Sydney", reason: "Test call" };
  await assert.rejects(fx.service.admin.createPlan(lead.id, { ...plan, timezone: "Australia/Perth" }, STAFF), rejectsWith("TIMEZONE_MISMATCH"));
  const created = await fx.service.admin.createPlan(lead.id, plan, STAFF);
  assert.equal(created.callPlan.state, "PENDING_REVIEW");
  assert.equal(created.callPlan.eligibility, "UNVERIFIED");
  assert.equal((await fx.service.admin.createPlan(lead.id, plan, STAFF)).callPlan.id, created.callPlan.id);
  await assert.rejects(fx.service.admin.createPlan(lead.id, { ...plan, requestKey: randomUUID() }, STAFF), rejectsWith("OPEN_CALL_PLAN"));
  assert.equal((await fx.service.admin.listLeads()).leads[0]!.pendingCallPlanId, created.callPlan.id);

  await assert.rejects(fx.service.admin.approvePlan(lead.id, created.callPlan.id, { expectedLeadVersion: 1 }, STAFF), rejectsWith("INVALID_INPUT"));
  fx.setConfig({ testNumbers: new Set(["+61400000000"]) });
  await assert.rejects(fx.service.admin.approvePlan(lead.id, created.callPlan.id, { expectedLeadVersion: 1, testContactConfirmed: true }, STAFF), rejectsWith("NOT_ALLOWLISTED"));
  fx.setConfig({ testNumbers: new Set([TEST_PHONE]) });
  const approved = await fx.service.admin.approvePlan(lead.id, created.callPlan.id, { expectedLeadVersion: 1, testContactConfirmed: true }, STAFF);
  assert.equal(approved.callPlan.state, "APPROVED");
  assert.equal(approved.callPlan.eligibility, "TEST_APPROVED");

  await assert.rejects(fx.service.admin.deleteLead(lead.id, { expectedVersion: 1 }, STAFF), rejectsWith("OPEN_CALL_PLAN"));
  assert.equal((await fx.service.admin.cancelPlan(lead.id, created.callPlan.id, STAFF)).callPlan.state, "CANCELLED");
  assert.deepEqual(await fx.service.admin.deletePlan(lead.id, created.callPlan.id, STAFF), { deleted: true });
  assert.deepEqual(await fx.service.admin.deleteLead(lead.id, { expectedVersion: 1 }, STAFF), { deleted: true });
  assert.deepEqual((await fx.service.admin.listLeads()).leads, []);
});

test("with calls to any number on, a super admin can approve a number that is not on the test list, and every other rule still applies", async () => {
  const OTHER = "+61498765432";
  const plan = (_leadId: string) => ({ requestKey: randomUUID(), expectedLeadVersion: 1, localDateTime: "2026-12-07T15:00", timezone: "Australia/Sydney", reason: "Sales call" });
  const approve = (fx: ReturnType<typeof salesFixture>, leadId: string, planId: string) =>
    fx.service.admin.approvePlan(leadId, planId, { expectedLeadVersion: 1, testContactConfirmed: true }, STAFF);

  const fx = salesFixture({ testNumbers: new Set() });
  const lead = await fx.createLead({ phone: OTHER });
  const created = await fx.service.admin.createPlan(lead.id, plan(lead.id), STAFF);
  await assert.rejects(approve(fx, lead.id, created.callPlan.id), rejectsWith("NO_TEST_NUMBERS"), "off by default");
  fx.setConfig({ anyNumber: true });
  await assert.rejects(approve(fx, lead.id, created.callPlan.id), rejectsWith("NO_TEST_NUMBERS"), "the release hold keeps it off even with the switch on");
  fx.setConfig({ releaseHold: false });
  assert.equal((await fx.service.admin.settings()).anyNumber, true);
  await assert.rejects(approve(fx, lead.id, created.callPlan.id), rejectsWith("DNCR_EVIDENCE_MISSING"));
  await recordDncr(fx, OTHER);
  const approved = await approve(fx, lead.id, created.callPlan.id);
  assert.equal(approved.callPlan.state, "APPROVED");
  assert.ok(fx.state.audit.some(entry => entry.action === "call_plan.approved" && entry.detail.numbers === "any"));

  const optedOut = salesFixture({ testNumbers: new Set(), anyNumber: true, releaseHold: false });
  await optedOut.repository.insertSuppression({ tenantId: TENANT, product: "trade", phoneHash: phoneHash(OTHER), reason: "opt_out" });
  const second = await optedOut.createLead({ phone: OTHER });
  const secondPlan = await optedOut.service.admin.createPlan(second.id, plan(second.id), STAFF);
  await assert.rejects(approve(optedOut, second.id, secondPlan.callPlan.id), rejectsWith("SUPPRESSED"));
  await assert.rejects(optedOut.service.admin.createPlan(second.id, { ...plan(second.id), localDateTime: "2026-12-07T21:00" }, STAFF), rejectsWith("OPEN_CALL_PLAN"));
});

test("call plans accept any future minute without a 30-day limit", async () => {
  for (const localDateTime of ["2026-12-07T11:03", "2026-12-08T02:11", "2026-12-13T23:17", "2027-02-08T15:23"]) {
    const fx = salesFixture();
    const lead = await fx.createLead();
    const result = await fx.service.admin.createPlan(lead.id, {
      requestKey: randomUUID(), expectedLeadVersion: 1, localDateTime,
      timezone: "Australia/Sydney", reason: "Test call",
    }, STAFF);
    assert.equal(result.callPlan.state, "PENDING_REVIEW");
  }
});

test("a suppressed number cannot be approved for a call, even as a new lead", async () => {
  const fx = salesFixture();
  await fx.repository.insertSuppression({ tenantId: TENANT, product: "trade", phoneHash: phoneHash(TEST_PHONE), reason: "opt_out" });
  const lead = await fx.createLead();
  const plan = await fx.service.admin.createPlan(lead.id, { requestKey: randomUUID(), expectedLeadVersion: 1, localDateTime: "2026-12-07T21:00", timezone: "Australia/Sydney", reason: "Test" }, STAFF);
  await assert.rejects(fx.service.admin.approvePlan(lead.id, plan.callPlan.id, { expectedLeadVersion: 1, testContactConfirmed: true }, STAFF), rejectsWith("SUPPRESSED"));
});

test("pausing is stored and audited", async () => {
  const fx = salesFixture();
  const settings = await fx.service.admin.setPaused({ paused: true }, STAFF);
  assert.equal(settings.paused, true);
  assert.equal(fx.state.audit.at(-1)!.action, "sales.paused");
  assert.equal(fx.state.audit.at(-1)!.actorId, STAFF.id);
});
