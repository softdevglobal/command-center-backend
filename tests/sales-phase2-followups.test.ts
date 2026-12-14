import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { windowClosesAt } from "../src/modules/sales/call-gates.js";
import { salesConfig } from "../src/modules/sales/config.js";
import { emailHash, normalizeEmail, phoneHash } from "../src/modules/sales/phone.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { zonedLocalToUtc } from "../src/modules/sales/time.js";
import { dialledCall, fakeBridge, recordDncr, salesFixture, STAFF, TENANT } from "./helpers/sales-fixture.js";

const rejectsWith = (code: string) => (error: unknown) => (error as { code?: string }).code === code;
const at = (local: string, zone = "Australia/Sydney") => zonedLocalToUtc(local, zone)!;

test("the calling window closes at 17:00 in the pilot, and at 20:00 (Saturday 17:00) in the standard window", () => {
  assert.equal(windowClosesAt(at("2026-12-07T11:00"), "Australia/Sydney", "pilot")?.toISOString(), at("2026-12-07T17:00").toISOString());
  assert.equal(windowClosesAt(at("2026-12-07T11:00"), "Australia/Sydney", "standard")?.toISOString(), at("2026-12-07T20:00").toISOString());
  assert.equal(windowClosesAt(at("2026-12-12T11:00"), "Australia/Sydney", "standard")?.toISOString(), at("2026-12-12T17:00").toISOString());
  assert.equal(windowClosesAt(at("2026-12-07T11:00", "Australia/Perth"), "Australia/Perth", "pilot")?.toISOString(), at("2026-12-07T17:00", "Australia/Perth").toISOString());
  assert.equal(windowClosesAt(new Date(), "Not/AZone", "pilot"), null);
});

test("recording stays off unless it is switched on AND compliance's approval reference is named", () => {
  assert.equal(salesConfig({}).recordingMode, "off");
  assert.equal(salesConfig({ AI_SALES_RECORDING_MODE: "on" }).recordingMode, "off");
  assert.equal(salesConfig({ AI_SALES_RECORDING_APPROVAL_REF: "COMPLIANCE-7" }).recordingMode, "off");
  assert.equal(salesConfig({ AI_SALES_RECORDING_MODE: "on", AI_SALES_RECORDING_APPROVAL_REF: "COMPLIANCE-7" }).recordingMode, "on");
});

test("every dial tells the bridge to keep no recording details unless recording is approved, and gives it a two minute deadline", async () => {
  const fx = salesFixture();
  const { dial } = await dialledCall(fx);
  assert.equal(dial.recording, false);
  const sent = new Date(dial.dispatchBy).getTime();
  assert.ok(sent > fx.now().getTime() && sent <= fx.now().getTime() + 120_000, "within two minutes");

  const on = salesFixture({ recordingMode: "on", recordingApprovalRef: "COMPLIANCE-7" });
  assert.equal((await dialledCall(on)).dial.recording, true);
});

test("a plan dispatched just before the window closes gets a deadline no later than the close", async () => {
  // A real contact: test numbers have no calling window, so no closing time applies to them.
  const fx = salesFixture({ testNumbers: new Set<string>(), anyNumber: true, releaseHold: false });
  const created = await fx.createLead({ phone: "+61498765432" });
  await recordDncr(fx, "+61498765432", "not_registered", at("2026-12-07T11:00").toISOString());
  const { callPlan } = await fx.service.admin.createPlan(created.id, { requestKey: randomUUID(), expectedLeadVersion: 1, localDateTime: "2026-12-07T16:59", timezone: "Australia/Sydney", reason: "Late test" }, STAFF);
  await fx.service.admin.approvePlan(created.id, callPlan.id, { expectedLeadVersion: 1, testContactConfirmed: true }, STAFF);
  fx.setClock(new Date(at("2026-12-07T16:59").getTime() + 30_000));
  const bridge = fakeBridge();
  await fx.service.worker.processDueCallPlans(bridge);
  assert.equal(bridge.dials.length, 1);
  assert.equal(new Date(bridge.dials[0]!.dispatchBy).toISOString(), at("2026-12-07T17:00").toISOString());
});

test("normalising an email address and hashing it keeps phone and email hashes apart", () => {
  assert.equal(normalizeEmail("  Dana@Example.COM "), "dana@example.com");
  assert.equal(normalizeEmail("not an email"), null);
  assert.notEqual(emailHash("a@example.com"), phoneHash("a@example.com"));
  assert.match(emailHash("a@example.com"), /^[a-f0-9]{64}$/);
});

async function liveLead(email = "Dana@Example.test") {
  const fx = salesFixture();
  const { lead, scopeToken } = await dialledCall(fx);
  await fx.repository.updateLead(TENANT, lead.id, lead.version, { email, updatedBy: STAFF.id, updatedAt: fx.now().toISOString() });
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
  const current = (await fx.repository.getLead(TENANT, lead.id))!;
  return { fx, lead: current, scope };
}

test("an opt-out on the call blocks the number, the email address and every channel, and cancels open work", async () => {
  const { fx, lead, scope } = await liveLead();
  assert.equal((await fx.service.messaging.blockedReason(TENANT, lead, "email", "requested")), null, "allowed before the opt-out");
  assert.equal((await fx.service.runTool("suppress_contact", scope, { reason: "opt_out" })).status, "CONFIRMED");
  for (const channel of ["sms", "email"] as const) {
    for (const purpose of ["requested", "marketing"] as const) {
      assert.equal((await fx.service.messaging.blockedReason(TENANT, lead, channel, purpose))?.code, "SUPPRESSED", `${channel} ${purpose}`);
    }
  }
  assert.ok(fx.state.suppressions.has(`${TENANT}:trade:${emailHash("dana@example.test")}`));
  for (const channel of ["call", "sms", "email"] as const) assert.equal(await fx.repository.getPermissionStatus(lead.id, channel), "refused", channel);
});

test("a wrong number blocks the number and calls and texts, but not the person's email address", async () => {
  const { fx, lead, scope } = await liveLead();
  await fx.service.runTool("suppress_contact", scope, { reason: "wrong_number" });
  assert.equal(fx.state.suppressions.has(`${TENANT}:trade:${emailHash("dana@example.test")}`), false);
  assert.equal((await fx.service.messaging.blockedReason(TENANT, lead, "sms", "requested"))?.code, "SUPPRESSED");
  assert.equal(await fx.repository.getPermissionStatus(lead.id, "email"), "unknown");
});

test("a stop that staff record (for example one sent by email) blocks calls too, and works while paused", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead({ email: "owner@example.test" });
  await fx.service.admin.setPaused({ paused: true }, STAFF);
  assert.deepEqual(await fx.service.admin.suppressContact(lead.id, {}, STAFF), { suppressed: true, reason: "staff" });
  await fx.service.admin.setPaused({ paused: false }, STAFF);
  const readiness = await fx.service.admin.callReadiness(lead.id);
  assert.equal(readiness.ready, false);
  assert.equal(readiness.hold?.code, "SUPPRESSED");
  await assert.rejects(fx.service.admin.suppressContact(lead.id, { reason: "because" }, STAFF), rejectsWith("INVALID_INPUT"));
  // An opt-out by email alone, with a different phone number on a new lead, still stops calls to that person.
  const same = await fx.createLead({ phone: "+61411111111", email: "owner@example.test" });
  assert.equal((await fx.service.admin.callReadiness(same.id)).hold?.code, "SUPPRESSED");
});

test("message rules: a requested message needs a destination and no opt-out; marketing also needs recorded consent", async () => {
  const fx = salesFixture();
  const withEmail = await fx.createLead({ email: "a@example.test" });
  const lead = (await fx.repository.getLead(TENANT, withEmail.id))!;
  assert.equal(await fx.service.messaging.blockedReason(TENANT, lead, "email", "requested"), null);
  assert.equal((await fx.service.messaging.blockedReason(TENANT, lead, "email", "marketing"))?.code, "NO_MARKETING_CONSENT");
  await fx.repository.upsertPermission({ tenantId: TENANT, leadId: lead.id, channel: "email", status: "granted", source: "test", updatedAt: fx.now().toISOString() });
  assert.equal(await fx.service.messaging.blockedReason(TENANT, lead, "email", "marketing"), null);
  await fx.repository.upsertPermission({ tenantId: TENANT, leadId: lead.id, channel: "email", status: "refused", source: "test", updatedAt: fx.now().toISOString() });
  assert.equal((await fx.service.messaging.blockedReason(TENANT, lead, "email", "requested"))?.code, "CHANNEL_REFUSED");
  const noEmail = (await fx.repository.getLead(TENANT, (await fx.createLead({ phone: "+61422222222", email: "" })).id))!;
  assert.equal((await fx.service.messaging.blockedReason(TENANT, noEmail, "email", "requested"))?.code, "NO_DESTINATION");
});

test("call readiness reports the hold and the Do Not Call Register evidence for the lead", async () => {
  const OTHER = "+61498765432";
  const fx = salesFixture({ testNumbers: new Set<string>(), anyNumber: true, releaseHold: false });
  const lead = await fx.createLead({ phone: OTHER });
  const before = await fx.service.admin.callReadiness(lead.id);
  assert.deepEqual([before.ready, before.hold?.code, before.dncr, before.dncrRequired], [false, "DNCR_EVIDENCE_MISSING", null, true]);
  await recordDncr(fx, OTHER);
  const after = await fx.service.admin.callReadiness(lead.id);
  assert.deepEqual([after.ready, after.dncr?.result], [true, "not_registered"]);
});
