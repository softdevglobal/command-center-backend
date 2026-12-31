import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { attemptCapHold, dncrHold, EMPTY_CALENDAR, parseHolidays, statesForZone, windowClosesAt, windowHold } from "../src/modules/sales/call-gates.js";
import { salesConfig } from "../src/modules/sales/config.js";
import { phoneHash } from "../src/modules/sales/phone.js";
import { zonedLocalToUtc } from "../src/modules/sales/time.js";
import { approvedPlan, fakeBridge, recordDncr, salesFixture, STAFF, TENANT } from "./helpers/sales-fixture.js";

const at = (local: string, zone = "Australia/Sydney") => zonedLocalToUtc(local, zone)!;
const calendar = parseHolidays("2026-12-25, VIC:2026-11-03, NSW:2026-10-05, junk, QLD:nope, XX:2026-01-01", "2026, 2027");
const pilot = (local: string, zone = "Australia/Sydney", cal = calendar) =>
  windowHold({ instant: at(local, zone), timeZone: zone, mode: "pilot", blockedDates: new Set(), calendar: cal })?.code ?? null;
const rejectsWith = (code: string) => (error: unknown) => (error as { code?: string }).code === code;

test("the pilot window is weekdays 09:00 to 17:00 in the contact's zone, end exclusive", () => {
  assert.equal(pilot("2026-12-07T09:00"), null);
  assert.equal(pilot("2026-12-07T16:59"), null);
  assert.equal(pilot("2026-12-07T17:00"), "OUTSIDE_CALLING_WINDOW");
  assert.equal(pilot("2026-12-07T08:59"), "OUTSIDE_CALLING_WINDOW");
  assert.equal(pilot("2026-12-12T11:00"), "OUTSIDE_CALLING_WINDOW", "Saturday");
  assert.equal(pilot("2026-12-13T11:00"), "OUTSIDE_CALLING_WINDOW", "Sunday");
  // 9am in Perth is not 9am in Sydney: the window follows the contact.
  assert.equal(pilot("2026-12-07T09:00", "Australia/Perth"), null);
  assert.equal(windowHold({ instant: at("2026-12-07T08:00", "Australia/Sydney"), timeZone: "Australia/Perth", mode: "pilot", blockedDates: new Set(), calendar })?.code, "OUTSIDE_CALLING_WINDOW");
});

test("the standard window is the wider legal one, so a Saturday morning is allowed there only", () => {
  const instant = at("2026-12-12T11:00");
  assert.equal(windowHold({ instant, timeZone: "Australia/Sydney", mode: "standard", blockedDates: new Set(), calendar: EMPTY_CALENDAR }), null);
  assert.equal(windowHold({ instant: at("2026-12-07T19:00"), timeZone: "Australia/Sydney", mode: "standard", blockedDates: new Set(), calendar: EMPTY_CALENDAR }), null);
  assert.equal(windowHold({ instant: at("2026-12-07T20:30"), timeZone: "Australia/Sydney", mode: "standard", blockedDates: new Set(), calendar: EMPTY_CALENDAR })?.code, "OUTSIDE_CALLING_WINDOW");
});

test("the anytime window allows nights, Sundays, holidays and unconfirmed years, with no closing time", () => {
  for (const local of ["2026-12-06T23:00", "2026-12-25T03:00", "2035-01-01T00:00"]) {
    const instant = at(local);
    assert.equal(windowHold({ instant, timeZone: "Australia/Sydney", mode: "anytime", blockedDates: new Set([local.slice(0, 10)]), calendar: EMPTY_CALENDAR }), null);
    assert.equal(windowClosesAt(instant, "Australia/Sydney", "anytime"), null);
  }
  assert.equal(windowHold({ instant: at("2026-12-07T11:00"), timeZone: "Not/AZone", mode: "anytime", blockedDates: new Set(), calendar: EMPTY_CALENDAR })?.code, "TIMEZONE_INVALID");
  assert.equal(salesConfig({ AI_SALES_CALLING_WINDOW: "anytime" }).windowMode, "anytime");
  assert.equal(salesConfig({ AI_SALES_CALLING_WINDOW: "always" }).windowMode, "pilot");
});

test("national and state holidays hold a pilot call, and a state date only holds that state", () => {
  assert.equal(pilot("2026-12-25T11:00"), "HOLIDAY", "national");
  assert.equal(pilot("2026-11-03T11:00", "Australia/Melbourne"), "HOLIDAY", "Victorian date in Melbourne");
  assert.equal(pilot("2026-11-03T11:00", "Australia/Brisbane"), null, "same date in Queensland");
  assert.equal(pilot("2026-10-05T11:00", "Australia/Sydney"), "HOLIDAY", "NSW date");
  assert.equal(pilot("2026-10-05T11:00", "Australia/Hobart"), null);
  const blocked = windowHold({ instant: at("2026-12-08T11:00"), timeZone: "Australia/Sydney", mode: "pilot", blockedDates: new Set(["2026-12-08"]), calendar });
  assert.equal(blocked?.code, "HOLIDAY", "a manually blocked date still holds");
});

test("a pilot call is held when the holiday calendar is stale or the state is unknown", () => {
  assert.equal(pilot("2028-03-06T11:00"), "HOLIDAY_CALENDAR_STALE", "a year nobody confirmed");
  assert.equal(pilot("2026-12-07T11:00", "Australia/Sydney", EMPTY_CALENDAR), "HOLIDAY_CALENDAR_STALE", "no calendar at all");
  assert.equal(pilot("2026-12-07T11:00", "Pacific/Auckland"), "STATE_UNKNOWN");
  const invalid = (timeZone: string, instant: Date, mode: "pilot" | "standard") => windowHold({ instant, timeZone, mode, blockedDates: new Set(), calendar })?.code;
  assert.equal(invalid("Not/AZone", new Date("2026-12-07T01:00:00.000Z"), "pilot"), "TIMEZONE_INVALID", "an invalid zone holds, it does not throw");
  assert.equal(invalid("Not/AZone", new Date("2026-12-07T01:00:00.000Z"), "standard"), "TIMEZONE_INVALID");
  assert.equal(invalid("Australia/Sydney", new Date("not a date"), "pilot"), "TIMEZONE_INVALID");
  assert.deepEqual(statesForZone("Australia/Sydney"), ["NSW", "ACT"]);
});

test("holiday settings drop anything that is not a date or a known state", () => {
  const parsed = parseHolidays("2026-12-25, VIC:2026-11-03, junk, QLD:nope, XX:2026-01-01, 2026-13-45x", "2026, abc, 1999, 2027");
  assert.deepEqual([...parsed.national], ["2026-12-25"]);
  assert.deepEqual([...parsed.byState.keys()], ["VIC"]);
  assert.deepEqual([...parsed.years], [2026, 2027]);
});

test("the attempt cap counts only calls made in the window, and never the call being checked", () => {
  const now = at("2026-12-10T11:00");
  const plan = (id: string, local: string, dialled = true) => ({ id, dialled, dueAt: at(local).toISOString(), timezone: "Australia/Sydney" });
  const base = { now, timeZone: "Australia/Sydney", maxInWindow: 3, windowDays: 7, maxPerDay: 1 };
  assert.equal(attemptCapHold({ ...base, plans: [plan("a", "2026-12-04T11:00"), plan("b", "2026-12-06T11:00")] }), null);
  assert.equal(attemptCapHold({ ...base, plans: [plan("a", "2026-12-04T11:00"), plan("b", "2026-12-06T11:00"), plan("c", "2026-12-08T11:00")] })?.code, "ATTEMPT_CAP_REACHED");
  assert.equal(attemptCapHold({ ...base, plans: [plan("a", "2026-12-04T11:00"), plan("b", "2026-12-06T11:00"), plan("c", "2026-12-08T11:00")], excludePlanId: "c" }), null);
  assert.equal(attemptCapHold({ ...base, plans: [plan("old", "2026-11-01T11:00"), plan("old2", "2026-11-02T11:00"), plan("old3", "2026-11-03T11:00")] }), null, "outside the window");
  assert.equal(attemptCapHold({ ...base, plans: [plan("never", "2026-12-09T11:00", false), plan("never2", "2026-12-08T11:00", false), plan("never3", "2026-12-07T11:00", false)] }), null, "not dialled");
  assert.equal(attemptCapHold({ ...base, plans: [plan("today", "2026-12-10T09:30")] })?.code, "DAILY_CAP_REACHED");
});

test("the Do Not Call Register gate holds a number with no, stale or adverse evidence", () => {
  const now = new Date("2026-12-10T00:00:00.000Z");
  const ago = (days: number) => new Date(now.getTime() - days * 24 * 3600_000).toISOString();
  assert.equal(dncrHold({ evidence: null, now, maxAgeDays: 30 })?.code, "DNCR_EVIDENCE_MISSING");
  assert.equal(dncrHold({ evidence: { result: "registered", checkedAt: ago(1) }, now, maxAgeDays: 30 })?.code, "DNCR_REGISTERED");
  assert.equal(dncrHold({ evidence: { result: "not_registered", checkedAt: ago(31) }, now, maxAgeDays: 30 })?.code, "DNCR_EVIDENCE_STALE");
  assert.equal(dncrHold({ evidence: { result: "not_registered", checkedAt: "not a date" }, now, maxAgeDays: 30 })?.code, "DNCR_EVIDENCE_STALE");
  assert.equal(dncrHold({ evidence: { result: "not_registered", checkedAt: ago(29) }, now, maxAgeDays: 30 }), null);
  assert.equal(dncrHold({ evidence: { result: "exempt", checkedAt: ago(2) }, now, maxAgeDays: 30 }), null);
});

test("the release hold stays on unless it is switched off AND an authorisation reference is named", () => {
  assert.equal(salesConfig({}).releaseHold, true);
  assert.equal(salesConfig({ AI_SALES_RELEASE_HOLD: "false" }).releaseHold, true, "no reference");
  assert.equal(salesConfig({ AI_SALES_RELEASE_AUTH_REF: "OWNER-2026-12" }).releaseHold, true, "not switched off");
  const released = salesConfig({ AI_SALES_RELEASE_HOLD: "false", AI_SALES_RELEASE_AUTH_REF: "OWNER-2026-12" });
  assert.equal(released.releaseHold, false);
  assert.equal(released.releaseAuthRef, "OWNER-2026-12");
  assert.equal(salesConfig({ AI_SALES_RELEASE_HOLD: "false", AI_SALES_RELEASE_AUTH_REF: "   " }).releaseHold, true);
});

test("gate settings default to the strict pilot and ignore bad numbers", () => {
  const config = salesConfig({});
  assert.deepEqual([config.windowMode, config.maxCallsPerLead, config.capWindowDays, config.maxCallsPerLeadPerDay, config.dncrMaxAgeDays], ["pilot", 3, 7, 1, 30]);
  assert.equal(config.holidays.years.size, 0, "so a pilot call is held until someone confirms the holiday dates");
  const odd = salesConfig({ AI_SALES_MAX_CALLS_PER_LEAD: "0", AI_SALES_CAP_WINDOW_DAYS: "abc", AI_SALES_DNCR_MAX_AGE_DAYS: "9999", AI_SALES_CALLING_WINDOW: "anything" });
  assert.deepEqual([odd.windowMode, odd.maxCallsPerLead, odd.capWindowDays, odd.dncrMaxAgeDays], ["pilot", 3, 7, 30]);
  assert.equal(salesConfig({ AI_SALES_CALLING_WINDOW: "standard" }).windowMode, "standard");
});

// ---- the gates inside the service -------------------------------------------------------------------------------

const plan = (leadId: string, localDateTime: string) => ({ requestKey: randomUUID(), expectedLeadVersion: 1, localDateTime, timezone: "Australia/Sydney", reason: "Test call" });
const approve = (fx: ReturnType<typeof salesFixture>, leadId: string, planId: string) =>
  fx.service.admin.approvePlan(leadId, planId, { expectedLeadVersion: 1 }, STAFF);

test("a plan cannot be approved outside the window, on a holiday, or when the holiday calendar is missing", async () => {
  const fx = salesFixture({  });
  const lead = await fx.createLead({ phone: "+61498765432" });
  for (const [local, code] of [["2026-12-07T21:00", "OUTSIDE_CALLING_WINDOW"], ["2026-12-12T11:00", "OUTSIDE_CALLING_WINDOW"]] as const) {
    const created = await fx.service.admin.createPlan(lead.id, plan(lead.id, local), STAFF);
    await assert.rejects(approve(fx, lead.id, created.callPlan.id), rejectsWith(code), local);
    await fx.service.admin.cancelPlan(lead.id, created.callPlan.id, STAFF);
  }
  fx.setConfig({ holidays: parseHolidays("2026-12-08", "2026") });
  const holiday = await fx.service.admin.createPlan(lead.id, plan(lead.id, "2026-12-08T11:00"), STAFF);
  await assert.rejects(approve(fx, lead.id, holiday.callPlan.id), rejectsWith("HOLIDAY"));
  await fx.service.admin.cancelPlan(lead.id, holiday.callPlan.id, STAFF);
  fx.setConfig({ holidays: EMPTY_CALENDAR });
  const stale = await fx.service.admin.createPlan(lead.id, plan(lead.id, "2026-12-09T11:00"), STAFF);
  await assert.rejects(approve(fx, lead.id, stale.callPlan.id), rejectsWith("HOLIDAY_CALENDAR_STALE"));
});

test("the worker checks the window again at dispatch and stops a call that is now out of hours", async () => {
  const fx = salesFixture({  });
  const { plan: approved } = await approvedPlan(fx, { phone: "+61498765432" });
  fx.setClock("2026-12-07T07:00:00.000Z"); // 18:00 in Sydney
  const bridge = fakeBridge();
  const result = await fx.service.worker.processDueCallPlans(bridge);
  assert.equal(result.stopped, 1);
  assert.equal(bridge.dials.length, 0);
  assert.equal(fx.state.plans.get(approved.id)!.resultCode, "OUTSIDE_CALLING_WINDOW");
  assert.equal(fx.state.plans.get(approved.id)!.state, "CANCELLED");
});

test("there is no exception to the calling hours: a Sunday-night plan is refused for every number", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  await recordDncr(fx, lead.phone);
  const created = await fx.service.admin.createPlan(lead.id, plan(lead.id, "2026-12-13T23:00"), STAFF); // Sunday night
  await assert.rejects(approve(fx, lead.id, created.callPlan.id), rejectsWith("OUTSIDE_CALLING_WINDOW"));
});

test("with calls to phone numbers switched off, no call can be approved or dialled", async () => {
  const fx = salesFixture({ anyNumber: false });
  const lead = await fx.createLead();
  await recordDncr(fx, lead.phone);
  const created = await fx.service.admin.createPlan(lead.id, plan(lead.id, "2026-12-07T11:10"), STAFF);
  await assert.rejects(approve(fx, lead.id, created.callPlan.id), rejectsWith("CALLS_NOT_OPEN"));
  assert.equal((await fx.service.admin.callReadiness(lead.id)).hold?.code, "CALLS_NOT_OPEN");
});

test("a contact can be called again the same day", async () => {
  const fx = salesFixture({ maxCallsPerLead: 1 });
  const { lead } = await approvedPlan(fx, { phone: "+61498765432" });
  assert.equal((await fx.service.worker.processDueCallPlans(fakeBridge())).dialled, 1);
  const again = await fx.service.admin.createPlan(lead.id, plan(lead.id, "2026-12-07T15:00"), STAFF);
  await assert.doesNotReject(fx.service.admin.approvePlan(lead.id, again.callPlan.id, { expectedLeadVersion: 1 }, STAFF));
});

test("a blocked contact is listed, and a super admin can lift the block only with a note", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  await fx.service.admin.suppressContact(lead.id, { reason: "opt_out" }, STAFF);
  const listed = await fx.service.admin.listSuppressed();
  assert.deepEqual(listed.contacts.map(contact => [contact.leadId, contact.reason]), [[lead.id, "opt_out"]]);
  await assert.rejects(fx.service.admin.removeSuppression(lead.id, {}, STAFF), { status: 400 });
  assert.equal((await fx.service.admin.callReadiness(lead.id)).hold?.code, "SUPPRESSED");

  await fx.service.admin.removeSuppression(lead.id, { note: "Recorded by mistake" }, STAFF);
  assert.deepEqual((await fx.service.admin.listSuppressed()).contacts, []);
  assert.ok(!["SUPPRESSED", "CALL_REFUSED"].includes((await fx.service.admin.callReadiness(lead.id)).hold?.code ?? ""));
  assert.ok(fx.state.audit.some(entry => entry.action === "contact.unsuppressed" && entry.detail.note === "Recorded by mistake"));
  await assert.rejects(fx.service.admin.removeSuppression(lead.id, { note: "Again" }, STAFF), { status: 409 });
});

test("every number needs a fresh, clear Do Not Call Register check to be approved", async () => {
  const OTHER = "+61498765432";
  const fx = salesFixture({  });
  const lead = await fx.createLead({ phone: OTHER });
  const created = await fx.service.admin.createPlan(lead.id, plan(lead.id, "2026-12-07T11:10"), STAFF);
  await assert.rejects(approve(fx, lead.id, created.callPlan.id), rejectsWith("DNCR_EVIDENCE_MISSING"));
  const old = new Date(fx.now().getTime() - 31 * 24 * 3600_000).toISOString();
  await recordDncr(fx, OTHER, "not_registered", old);
  await assert.rejects(approve(fx, lead.id, created.callPlan.id), rejectsWith("DNCR_EVIDENCE_STALE"));
  await recordDncr(fx, OTHER, "registered", new Date(fx.now().getTime() - 1000).toISOString());
  await assert.rejects(approve(fx, lead.id, created.callPlan.id), rejectsWith("DNCR_REGISTERED"), "the newest check decides");
  await recordDncr(fx, OTHER, "not_registered", fx.now().toISOString());
  assert.equal((await approve(fx, lead.id, created.callPlan.id)).callPlan.state, "APPROVED");
});

test("with the check switched off a number is called without a check, but a saved 'registered' result still stops it", async () => {
  const OTHER = "+61498765432";
  const fx = salesFixture({ dncrRequired: false });
  const lead = await fx.createLead({ phone: OTHER });
  const before = await fx.service.admin.callReadiness(lead.id);
  assert.deepEqual([before.ready, before.hold, before.dncr, before.dncrRequired], [true, null, null, false]);
  const created = await fx.service.admin.createPlan(lead.id, plan(lead.id, "2026-12-07T11:10"), STAFF);
  assert.equal((await approve(fx, lead.id, created.callPlan.id)).callPlan.state, "APPROVED");

  const other = await fx.createLead({ phone: "+61491570156" });
  await recordDncr(fx, "+61491570156", "registered");
  const blocked = await fx.service.admin.createPlan(other.id, plan(other.id, "2026-12-07T11:10"), STAFF);
  await assert.rejects(approve(fx, other.id, blocked.callPlan.id), rejectsWith("DNCR_REGISTERED"));
  const old = new Date(fx.now().getTime() - 400 * 24 * 3600_000).toISOString();
  const third = await fx.createLead({ phone: "+61491570157" });
  await recordDncr(fx, "+61491570157", "not_registered", old);
  const stale = await fx.service.admin.createPlan(third.id, plan(third.id, "2026-12-07T11:10"), STAFF);
  assert.equal((await approve(fx, third.id, stale.callPlan.id)).callPlan.state, "APPROVED", "an old clear check does not hold the call");

  fx.setClock("2026-12-07T00:10:00.000Z");
  const bridge = fakeBridge();
  await fx.service.worker.processDueCallPlans(bridge);
  await fx.service.worker.processDueCallPlans(bridge); // one call per tick
  assert.equal(bridge.dials.length, 2, "both approved calls are dialled, one with no check on record");
});

test("the Do Not Call check is required unless the server setting is exactly false", () => {
  assert.equal(salesConfig({}).dncrRequired, true);
  assert.equal(salesConfig({ AI_SALES_DNCR_CHECK_REQUIRED: "no" }).dncrRequired, true);
  assert.equal(salesConfig({ AI_SALES_DNCR_CHECK_REQUIRED: "false" }).dncrRequired, false);
});

test("a Do Not Call Register check recorded after approval still stops the call at dispatch", async () => {
  const OTHER = "+61498765432";
  const fx = salesFixture({  });
  const { plan: approved } = await approvedPlan(fx, { phone: OTHER });
  await recordDncr(fx, OTHER, "registered", new Date(fx.now().getTime() + 1000).toISOString());
  const bridge = fakeBridge();
  await fx.service.worker.processDueCallPlans(bridge);
  assert.equal(bridge.dials.length, 0);
  assert.equal(fx.state.plans.get(approved.id)!.resultCode, "DNCR_REGISTERED");
});

test("recording a Do Not Call Register check validates its input and stores only the number's hash", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  const ok = await fx.service.admin.recordDncrCheck(lead.id, { result: "not_registered", reference: "Wash 2026-12-07 batch 4" }, STAFF);
  assert.equal(ok.recorded, true);
  const stored = fx.state.dncrChecks[0]!;
  assert.equal(stored.phoneHash, phoneHash(lead.phone));
  assert.equal(JSON.stringify(stored).includes(lead.phone), false);
  assert.ok(fx.state.audit.some(entry => entry.action === "dncr.recorded" && entry.detail.result === "not_registered"));
  for (const bad of [{ result: "maybe", reference: "abc" }, { result: "exempt", reference: "x" }, { result: "exempt" }, { result: "exempt", reference: "reason", extra: 1 }]) {
    await assert.rejects(fx.service.admin.recordDncrCheck(lead.id, bad, STAFF), rejectsWith("INVALID_INPUT"), JSON.stringify(bad));
  }
  await assert.rejects(fx.service.admin.recordDncrCheck(lead.id, { result: "not_registered", reference: "future wash", checkedAt: "2030-01-01T00:00:00.000Z" }, STAFF), rejectsWith("CHECK_IN_FUTURE"));
});

test("the release hold stops calls even if they were approved earlier", async () => {
  const OTHER = "+61498765432";
  const fx = salesFixture({  });
  const { plan: approved } = await approvedPlan(fx, { phone: OTHER });
  fx.setConfig({ releaseHold: true });
  const bridge = fakeBridge();
  await fx.service.worker.processDueCallPlans(bridge);
  assert.equal(bridge.dials.length, 0);
  assert.equal(fx.state.plans.get(approved.id)!.resultCode, "RELEASE_HOLD");
  assert.equal(fx.state.plans.get(approved.id)!.state, "CANCELLED");
});

test("every dial leaves an action receipt that follows its result, and the dispatch check records the suppression version", async () => {
  const fx = salesFixture();
  const { plan: approved } = await approvedPlan(fx);
  const bridge = fakeBridge();
  await fx.service.worker.processDueCallPlans(bridge);
  const callId = fx.state.plans.get(approved.id)!.callId!;
  const action = fx.state.actions.get(`dial:${callId}`)!;
  assert.deepEqual([action.type, action.state, action.correlationId], ["dial", "answered", approved.id]);
  assert.equal(typeof bridge.dials[0]!.suppressionVersion, "string");
  const dialled = fx.state.audit.find(entry => entry.action === "call_plan.dialled")!;
  assert.equal(dialled.detail.suppressionChecked, dialled.detail.suppressionAtDispatch);
  assert.equal(JSON.stringify(action).includes("+61"), false, "no phone number in a receipt");
});

test("a stopped dial leaves a cancelled receipt, and a busy bridge does not count as a dial", async () => {
  const fx = salesFixture();
  const { plan: approved } = await approvedPlan(fx);
  const bridge = fakeBridge();
  bridge.next.push({ status: "BUSY", code: "BRIDGE_BUSY" });
  await fx.service.worker.processDueCallPlans(bridge);
  const busy = [...fx.state.actions.values()].find(item => item.correlationId === approved.id)!;
  assert.deepEqual([busy.state, busy.code], ["cancelled", "BRIDGE_BUSY"]);
  assert.equal(fx.state.plans.get(approved.id)!.dialled, false);
});
