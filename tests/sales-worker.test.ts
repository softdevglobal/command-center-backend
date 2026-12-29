import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { phoneHash } from "../src/modules/sales/phone.js";
import type { TaskRecord } from "../src/modules/sales/types.js";
import { approvedPlan, dialledCall, fakeBridge, salesFixture, STAFF, TENANT, TEST_PHONE } from "./helpers/sales-fixture.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";

test("customer five-minute callback is queued once and dialled once after the original call", async () => {
  const fx = salesFixture();
  const original = await dialledCall(fx);
  const scope = verifyScopeToken(original.scopeToken, fx.config().scopeSecret!, fx.now())!;
  const result = await fx.service.runTool("schedule_follow_up", scope, { expectedVersion: original.lead.version, delayMinutes: 5, reason: "Customer is busy and agreed to a callback", contactAgreed: true });
  assert.equal(result.status, "CONFIRMED");
  assert.equal((await fx.service.worker.processDueTasks()).claimed, 0);
  fx.advance(5 * 60_000);
  await fx.service.worker.processDueTasks();
  const plans = [...fx.state.plans.values()].filter(plan => plan.id !== original.plan.id);
  assert.equal(plans.length, 1);
  assert.equal(plans[0]!.callType, "callback");
  assert.equal(plans[0]!.state, "APPROVED");
  const bridge = fakeBridge();
  await fx.service.worker.processDueCallPlans(bridge);
  await fx.service.worker.processDueTasks();
  await fx.service.worker.processDueCallPlans(bridge);
  assert.equal(bridge.dials.length, 1);
});

test("an agreed callback dials from its lead context without campaign settings", async () => {
  const fx = salesFixture();
  const original = await dialledCall(fx);
  const scope = verifyScopeToken(original.scopeToken, fx.config().scopeSecret!, fx.now())!;
  const saved = await fx.service.runTool("schedule_follow_up", scope, { expectedVersion: original.lead.version, delayMinutes: 10, reason: "Customer asked for ten minutes", contactAgreed: true });
  assert.equal(saved.status, "CONFIRMED");
  fx.setConfig({ campaign: null });
  fx.advance(10 * 60_000);
  await fx.service.worker.processDueTasks();
  const bridge = fakeBridge();
  await fx.service.worker.processDueCallPlans(bridge);
  assert.equal(bridge.dials.length, 1);
  assert.equal(bridge.dials[0]!.number, original.lead.phone);
  assert.equal(bridge.dials[0]!.callType, "callback");
});

test("legacy AI callback reminders become automatic outbound callbacks", async () => {
  const fx = salesFixture();
  const original = await dialledCall(fx);
  fx.setConfig({ campaign: null });
  const scope = verifyScopeToken(original.scopeToken, fx.config().scopeSecret!, fx.now())!;
  const saved = await fx.service.runTool("schedule_follow_up", scope, { expectedVersion: original.lead.version, delayMinutes: 3, reason: "Contact requested a callback in three minutes", contactAgreed: true });
  assert.equal(saved.status, "CONFIRMED");
  const legacy = fx.state.tasks.get(saved.taskId as string)!;
  fx.state.tasks.set(legacy.id, { ...legacy, dedupeKey: `ai-follow-up:${original.dial.callId}`, status: "due" });
  fx.advance(3 * 60_000);
  await fx.service.worker.processDueTasks();
  const bridge = fakeBridge();
  await fx.service.worker.processDueCallPlans(bridge);
  assert.equal(bridge.dials.length, 1);
  assert.equal(bridge.dials[0]!.callType, "callback");
});

test("Sales callbacks respect ten minutes, one hour, tomorrow and the one-hour default", async () => {
  for (const [time, delay] of [[{ delayMinutes: 10 }, 10], [{ delayMinutes: 60 }, 60], [{ localDateTime: "2026-12-08T11:10" }, 1440], [{}, 60]] as const) {
    const fx = salesFixture();
    const original = await dialledCall(fx);
    const scope = verifyScopeToken(original.scopeToken, fx.config().scopeSecret!, fx.now())!;
    const result = await fx.service.runTool("schedule_follow_up", scope, { expectedVersion: original.lead.version, ...time, reason: "Customer requested a callback", contactAgreed: true });
    assert.equal(result.status, "CONFIRMED");
    assert.equal(result.dueAt, new Date(fx.now().getTime() + delay * 60_000).toISOString());
  }
});

function task(fx: ReturnType<typeof salesFixture>, leadId: string, overrides: Partial<TaskRecord> = {}): TaskRecord {
  const at = fx.now().toISOString();
  return {
    id: randomUUID(), tenantId: TENANT, leadId, type: "follow_up", dueAt: at, status: "pending", attempts: 0, leaseUntil: null,
    dedupeKey: `test:${randomUUID()}`, notes: "Call back", createdByType: "ai", createdBy: "sales-call:test", lastErrorCode: null,
    createdAt: at, updatedAt: at, ...overrides,
  };
}

test("the worker does nothing while it, outbound calling or the bridge is off, or while Sales is paused", async () => {
  const fx = salesFixture();
  const { plan } = await approvedPlan(fx);
  const bridge = fakeBridge();
  fx.setConfig({ workerEnabled: false });
  assert.equal((await fx.service.worker.processDueCallPlans(bridge)).skipped, "OUTBOUND_DISABLED");
  fx.setConfig({ workerEnabled: true, outboundEnabled: false });
  assert.equal((await fx.service.worker.processDueCallPlans(bridge)).skipped, "OUTBOUND_DISABLED");
  fx.setConfig({ outboundEnabled: true });
  assert.equal((await fx.service.worker.processDueCallPlans(null)).skipped, "BRIDGE_NOT_CONFIGURED");
  await fx.service.admin.setPaused({ paused: true }, STAFF);
  assert.equal((await fx.service.worker.processDueCallPlans(bridge)).skipped, "PAUSED");
  assert.equal(bridge.dials.length, 0);
  assert.equal(fx.state.plans.get(plan.id)!.state, "APPROVED");
  fx.setConfig({ workerEnabled: false });
  assert.deepEqual(await fx.service.worker.processDueTasks(), { claimed: 0, reminders: 0, cancelled: 0, emails: 0 });
});

test("an approved plan is dialled once, with a token bound to its lead, plan and number", async () => {
  const fx = salesFixture();
  const { lead, plan } = await approvedPlan(fx);
  const bridge = fakeBridge();
  const [first, second] = await Promise.all([fx.service.worker.processDueCallPlans(bridge), fx.service.worker.processDueCallPlans(bridge)]);
  assert.equal(first.dialled + second.dialled, 1);
  assert.equal((await fx.service.worker.processDueCallPlans(bridge)).claimed, 0);
  assert.equal(bridge.dials.length, 1);
  const dial = bridge.dials[0]!;
  assert.deepEqual({ id: dial.id, leadId: dial.leadId, number: dial.number }, { id: plan.id, leadId: lead.id, number: TEST_PHONE });
  assert.match(dial.callId, /^[0-9a-f-]{36}$/);
  assert.match(dial.scopeToken, /^sst1\./);
  const stored = fx.state.plans.get(plan.id)!;
  assert.equal(stored.state, "ANSWERED");
  assert.equal(stored.dialled, true);
  assert.equal(stored.callId, dial.callId);
});

test("the worker dials an approved number, and still checks the other rules", async () => {
  const OTHER = "+61498765432";
  const fx = salesFixture();
  const { plan } = await approvedPlan(fx, { phone: OTHER });
  const bridge = fakeBridge();
  assert.equal((await fx.service.worker.processDueCallPlans(bridge)).dialled, 1);
  assert.equal(bridge.dials[0]!.number, OTHER);
  assert.equal(fx.state.plans.get(plan.id)!.state, "ANSWERED");

  // Switching calls off stops plans that were approved earlier.
  const off = salesFixture();
  const second = await approvedPlan(off, { phone: OTHER });
  off.setConfig({ anyNumber: false });
  const offBridge = fakeBridge();
  assert.equal((await off.service.worker.processDueCallPlans(offBridge)).stopped, 1);
  assert.equal(offBridge.dials.length, 0);
  assert.equal(off.state.plans.get(second.plan.id)!.resultCode, "CALLS_NOT_OPEN");
  assert.equal(off.state.plans.get(second.plan.id)!.state, "CANCELLED");

  // An opt-out still stops the call.
  const optedOut = salesFixture();
  const third = await approvedPlan(optedOut, { phone: OTHER });
  await optedOut.repository.insertSuppression({ tenantId: TENANT, product: "trade", phoneHash: phoneHash(OTHER), reason: "opt_out" });
  const optedOutBridge = fakeBridge();
  await optedOut.service.worker.processDueCallPlans(optedOutBridge);
  assert.equal(optedOutBridge.dials.length, 0);
  assert.equal(optedOut.state.plans.get(third.plan.id)!.resultCode, "SUPPRESSED");
});

test("a busy bridge puts the plan back without dialling, and a later pass tries again", async () => {
  const fx = salesFixture();
  const { plan } = await approvedPlan(fx);
  const bridge = fakeBridge();
  bridge.next.push({ status: "BUSY", code: "BRIDGE_BUSY" });
  assert.equal((await fx.service.worker.processDueCallPlans(bridge)).dialled, 0);
  assert.equal(fx.state.plans.get(plan.id)!.state, "APPROVED");
  assert.equal(fx.state.plans.get(plan.id)!.dialled, false);
  assert.equal((await fx.service.worker.processDueCallPlans(bridge)).claimed, 0, "waits for the short lease");
  fx.advance(3 * 60_000);
  assert.equal((await fx.service.worker.processDueCallPlans(bridge)).dialled, 1);
  assert.equal(bridge.dials.length, 2);
});

test("every rule is checked again just before dialling", async () => {
  const cases: [string, (fx: ReturnType<typeof salesFixture>, leadId: string) => Promise<void>, string, string][] = [
    ["lead edited after approval", async (fx, leadId) => { fx.state.leads.get(leadId)!.version++; }, "FAILED", "LEAD_CHANGED_AFTER_APPROVAL"],
    ["calls switched off", async fx => { fx.setConfig({ anyNumber: false }); }, "CANCELLED", "CALLS_NOT_OPEN"],
    ["release hold turned on", async fx => { fx.setConfig({ releaseHold: true }); }, "CANCELLED", "RELEASE_HOLD"],
    ["number suppressed", async fx => { await fx.repository.insertSuppression({ tenantId: TENANT, product: "trade", phoneHash: phoneHash(TEST_PHONE), reason: "opt_out" }); }, "CANCELLED", "SUPPRESSED"],
    ["more than two hours late", async fx => { fx.advance(3 * 60 * 60_000); }, "FAILED", "PLAN_EXPIRED"],
    ["lead deleted", async (fx, leadId) => { fx.state.leads.get(leadId)!.deletedAt = fx.now().toISOString(); }, "CANCELLED", "LEAD_DELETED"],
  ];
  for (const [name, change, state, code] of cases) {
    const fx = salesFixture();
    const { lead, plan } = await approvedPlan(fx);
    await change(fx, lead.id);
    const bridge = fakeBridge();
    assert.equal((await fx.service.worker.processDueCallPlans(bridge)).stopped, 1, name);
    assert.equal(bridge.dials.length, 0, name);
    assert.deepEqual([fx.state.plans.get(plan.id)!.state, fx.state.plans.get(plan.id)!.resultCode], [state, code], name);
  }
});

test("an opt-out or change that lands after the checks but before the dial still stops the call", async () => {
  const cases: [string, (fx: ReturnType<typeof salesFixture>, leadId: string) => Promise<void>, string][] = [
    // An opt-out on another lead with the same number: it cancels that lead's plans, not this one.
    ["number suppressed", async fx => { await fx.repository.insertSuppression({ tenantId: TENANT, product: "trade", phoneHash: phoneHash(TEST_PHONE), reason: "opt_out" }); }, "SUPPRESSED"],
    ["calls refused", async (fx, leadId) => { await fx.repository.upsertPermission({ tenantId: TENANT, leadId, channel: "call", status: "refused", source: "test", updatedAt: fx.now().toISOString() }); }, "CALL_REFUSED"],
    ["lead edited", async (fx, leadId) => { fx.state.leads.get(leadId)!.version++; }, "LEAD_CHANGED_AFTER_APPROVAL"],
    ["lead deleted", async (fx, leadId) => { fx.state.leads.get(leadId)!.deletedAt = fx.now().toISOString(); }, "LEAD_DELETED"],
  ];
  for (const [name, change, code] of cases) {
    const fx = salesFixture();
    const { lead, plan } = await approvedPlan(fx);
    // The change lands right after the plan is marked as dialling, after every earlier check passed.
    const updatePlan = fx.repository.updatePlan.bind(fx.repository);
    fx.repository.updatePlan = async (tenantId, id, from, patch) => {
      const updated = await updatePlan(tenantId, id, from, patch);
      if (patch.state === "DIAL_REQUESTED") await change(fx, lead.id);
      return updated;
    };
    const bridge = fakeBridge();
    const counts = await fx.service.worker.processDueCallPlans(bridge);
    assert.deepEqual([counts.dialled, counts.stopped, bridge.dials.length], [0, 1, 0], name);
    const stored = fx.state.plans.get(plan.id)!;
    assert.deepEqual([stored.state, stored.resultCode, stored.dialled, stored.callId], ["CANCELLED", code, false, null], name);
    assert.ok(fx.state.audit.some(entry => entry.action === "call_plan.stopped" && entry.detail.code === code), name);
  }
});

test("a rejected dial fails the plan, and an unknown result is settled later from the bridge", async () => {
  const fx = salesFixture();
  const { plan } = await approvedPlan(fx);
  const bridge = fakeBridge();
  bridge.next.push({ status: "UNKNOWN", code: "BRIDGE_UNREACHABLE" });
  await fx.service.worker.processDueCallPlans(bridge);
  assert.equal(fx.state.plans.get(plan.id)!.state, "UNKNOWN");
  assert.equal((await fx.service.worker.reconcileCallPlans(bridge)).checked, 0, "too soon to ask");
  fx.advance(5 * 60_000);
  bridge.statuses.set(plan.id, { status: "NO_ANSWER", code: null });
  assert.deepEqual(await fx.service.worker.reconcileCallPlans(bridge), { checked: 1, settled: 1 });
  assert.equal(fx.state.plans.get(plan.id)!.state, "NO_ANSWER");

  const other = salesFixture();
  const second = await approvedPlan(other);
  const rejecting = fakeBridge();
  rejecting.next.push({ status: "REJECTED", code: "BRIDGE_SALES_DISABLED" });
  await other.service.worker.processDueCallPlans(rejecting);
  assert.deepEqual([other.state.plans.get(second.plan.id)!.state, other.state.plans.get(second.plan.id)!.dialled], ["FAILED", false]);
});

test("a person sets the outcome of a call the bridge could not confirm, and it is never dialled again", async () => {
  const fx = salesFixture();
  const { lead, plan } = await approvedPlan(fx);
  const bridge = fakeBridge();
  bridge.next.push({ status: "UNKNOWN", code: "BRIDGE_UNREACHABLE" });
  await fx.service.worker.processDueCallPlans(bridge);
  fx.advance(5 * 60_000);
  bridge.statuses.set(plan.id, null);
  assert.deepEqual(await fx.service.worker.reconcileCallPlans(bridge), { checked: 1, settled: 0 });
  assert.deepEqual([fx.state.plans.get(plan.id)!.state, fx.state.plans.get(plan.id)!.resultCode], ["UNKNOWN", "BRIDGE_UNREACHABLE"]);

  await assert.rejects(fx.service.admin.setPlanOutcome(lead.id, plan.id, { outcome: "NO_ANSWER" }, STAFF), { status: 400 });
  await assert.rejects(fx.service.admin.setPlanOutcome(lead.id, plan.id, { outcome: "CANCELLED", confirmed: true }, STAFF), { status: 400 });
  const set = await fx.service.admin.setPlanOutcome(lead.id, plan.id, { outcome: "NO_ANSWER", confirmed: true }, STAFF);
  assert.deepEqual([set.callPlan.state, set.callPlan.resultCode], ["NO_ANSWER", "SET_BY_STAFF"]);
  assert.ok(fx.state.audit.some(entry => entry.action === "call_plan.outcome_set" && entry.detail.outcome === "NO_ANSWER" && entry.detail.previousCode === "BRIDGE_UNREACHABLE"));
  await assert.rejects(fx.service.admin.setPlanOutcome(lead.id, plan.id, { outcome: "ANSWERED", confirmed: true }, STAFF), { status: 409, code: "PLAN_RESULT_KNOWN" });

  // A late answer from the bridge does not change what the person set, and nothing is dialled again.
  bridge.statuses.set(plan.id, { status: "ANSWERED", code: "PBX_ANSWERED" });
  assert.equal((await fx.service.worker.reconcileCallPlans(bridge)).checked, 0);
  assert.equal(fx.state.plans.get(plan.id)!.state, "NO_ANSWER");
  assert.equal((await fx.service.worker.processDueCallPlans(bridge)).claimed, 0);
  assert.equal(bridge.dials.length, 1);

  // A plan that was never dialled cannot be given an outcome.
  const otherFx = salesFixture();
  const other = await approvedPlan(otherFx);
  await assert.rejects(otherFx.service.admin.setPlanOutcome(other.lead.id, other.plan.id, { outcome: "ANSWERED", confirmed: true }, STAFF), { status: 409 });
});

test("a person saves how an answered call went when the Sales Agent did not, only once, and the plan shows it", async () => {
  const fx = salesFixture();
  const { lead, plan } = await approvedPlan(fx);
  await fx.service.worker.processDueCallPlans(fakeBridge());
  assert.equal(fx.state.plans.get(plan.id)!.state, "ANSWERED");
  assert.equal((await fx.service.admin.listPlans(lead.id)).callPlans[0]!.callResult, null, "the Sales Agent saved nothing");

  await assert.rejects(fx.service.admin.saveCallResult(lead.id, plan.id, { outcome: "interested" }, STAFF), { status: 400 });
  await assert.rejects(fx.service.admin.saveCallResult(lead.id, plan.id, { outcome: "maybe", confirmed: true }, STAFF), { status: 400 });
  await assert.rejects(fx.service.admin.saveCallResult("f".repeat(64), plan.id, { outcome: "interested", confirmed: true }, STAFF), { status: 404 });
  const saved = await fx.service.admin.saveCallResult(lead.id, plan.id, { outcome: "interested", summary: " Wants a demo next week. ", confirmed: true }, STAFF);
  assert.deepEqual([saved.callPlan.callResult?.outcome, saved.callPlan.callResult?.summary], ["interested", "Wants a demo next week."]);
  assert.equal((await fx.service.admin.listPlans(lead.id)).callPlans[0]!.callResult?.outcome, "interested");
  // The stage moves exactly as for the Sales Agent's result, recorded as the person's change.
  assert.equal(fx.state.leads.get(lead.id)!.stage, "qualify");
  assert.ok(fx.state.stageEvents.some(event => event.actorType === "human" && event.toStage === "qualify" && event.reason === "Call result: interested"));
  assert.ok(fx.state.audit.some(entry => entry.action === "call.outcome" && entry.actorType === "human" && entry.detail.savedBy === "staff"));
  assert.deepEqual((await fx.service.admin.timeline(lead.id)).callOutcomes.map(item => [item.outcome, item.by]), [["interested", "human"]]);
  // Saved once: a second result is refused and changes nothing.
  await assert.rejects(fx.service.admin.saveCallResult(lead.id, plan.id, { outcome: "not_interested", confirmed: true }, STAFF), { status: 409, code: "RESULT_ALREADY_SAVED" });
  assert.equal(fx.state.leads.get(lead.id)!.stage, "qualify");
  assert.equal(fx.state.outcomes.length, 1);

  // A result the Sales Agent saved during the call shows on the plan, and a person cannot overwrite it.
  const agentFx = salesFixture();
  const agent = await approvedPlan(agentFx);
  await agentFx.service.worker.processDueCallPlans(fakeBridge());
  await agentFx.repository.insertOutcome({
    id: randomUUID(), tenantId: TENANT, leadId: agent.lead.id, callId: agentFx.state.plans.get(agent.plan.id)!.callId!, planId: agent.plan.id,
    outcome: "call_back_later", summary: "Busy on site.", createdAt: agentFx.now().toISOString(),
  });
  assert.equal((await agentFx.service.admin.listPlans(agent.lead.id)).callPlans[0]!.callResult?.outcome, "call_back_later");
  assert.deepEqual((await agentFx.service.admin.timeline(agent.lead.id)).callOutcomes.map(item => item.by), ["ai"]);
  await assert.rejects(agentFx.service.admin.saveCallResult(agent.lead.id, agent.plan.id, { outcome: "interested", confirmed: true }, STAFF), { status: 409, code: "RESULT_ALREADY_SAVED" });

  // Only an answered call: not one that was never dialled, and not one that went unanswered.
  const otherFx = salesFixture();
  const other = await approvedPlan(otherFx);
  await assert.rejects(otherFx.service.admin.saveCallResult(other.lead.id, other.plan.id, { outcome: "other", confirmed: true }, STAFF), { status: 409, code: "CALL_NOT_ANSWERED" });
  const missedFx = salesFixture();
  const missed = await approvedPlan(missedFx);
  const missedBridge = fakeBridge();
  missedBridge.next.push({ status: "NO_ANSWER", code: null });
  await missedFx.service.worker.processDueCallPlans(missedBridge);
  assert.equal(missedFx.state.plans.get(missed.plan.id)!.state, "NO_ANSWER");
  await assert.rejects(missedFx.service.admin.saveCallResult(missed.lead.id, missed.plan.id, { outcome: "voicemail", confirmed: true }, STAFF), { status: 409, code: "CALL_NOT_ANSWERED" });
});

test("a person's not-interested result moves the lead to lost, as the Sales Agent's would", async () => {
  const fx = salesFixture();
  const { lead, plan } = await approvedPlan(fx);
  await fx.service.worker.processDueCallPlans(fakeBridge());
  await fx.service.admin.saveCallResult(lead.id, plan.id, { outcome: "not_interested", confirmed: true }, STAFF);
  assert.equal(fx.state.leads.get(lead.id)!.stage, "lost");
});

test("a dial the bridge reports as unconfirmed (for example it restarted mid-dial) becomes unknown with that code", async () => {
  const fx = salesFixture();
  const { plan } = await approvedPlan(fx);
  Object.assign(fx.state.plans.get(plan.id)!, { state: "DIAL_REQUESTED", dialled: true, updatedAt: fx.now().toISOString() });
  fx.advance(5 * 60_000);
  const bridge = fakeBridge();
  bridge.statuses.set(plan.id, { status: "UNKNOWN", code: "DIAL_IN_PROGRESS" });
  await fx.service.worker.reconcileCallPlans(bridge);
  assert.equal(fx.state.plans.get(plan.id)!.state, "DIAL_REQUESTED", "still dialling: asked again later");
  bridge.statuses.set(plan.id, { status: "UNKNOWN", code: "BRIDGE_RESTARTED_DURING_DIAL" });
  await fx.service.worker.reconcileCallPlans(bridge);
  assert.deepEqual([fx.state.plans.get(plan.id)!.state, fx.state.plans.get(plan.id)!.resultCode], ["UNKNOWN", "BRIDGE_RESTARTED_DURING_DIAL"]);
  // The bridge keeps results for a day, so a result found hours later still settles the call.
  fx.advance(5 * 60 * 60_000);
  bridge.statuses.set(plan.id, { status: "NO_ANSWER", code: "PBX_NO_ANSWER" });
  assert.deepEqual(await fx.service.worker.reconcileCallPlans(bridge), { checked: 1, settled: 1 });
  assert.equal(fx.state.plans.get(plan.id)!.state, "NO_ANSWER");
});

test("due follow-ups become reminders once, crashed claims are retried, and deleted leads cancel theirs", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  const due = await fx.repository.insertTask(task(fx, lead.id));
  await fx.repository.insertTask(task(fx, lead.id, { dueAt: "2026-12-09T00:00:00.000Z" }));
  const [first, second] = await Promise.all([fx.service.worker.processDueTasks(), fx.service.worker.processDueTasks()]);
  assert.equal(first.reminders + second.reminders, 1);
  assert.equal(fx.state.tasks.get(due.id)!.status, "due");
  assert.equal((await fx.service.admin.dueTasks()).tasks.find(item => item.id === due.id)?.businessName, "Test Plumbing");
  assert.deepEqual(await fx.service.admin.completeTask(due.id, STAFF), { done: true });
  assert.equal(fx.state.tasks.get(due.id)!.status, "done");

  // A worker that crashed after claiming: the lease runs out and the next pass picks the task up.
  const crashed = await fx.repository.insertTask(task(fx, lead.id));
  await fx.repository.claimDueTasks(10, 120);
  assert.equal((await fx.service.worker.processDueTasks()).claimed, 0);
  fx.advance(3 * 60_000);
  assert.equal((await fx.service.worker.processDueTasks()).reminders, 1);
  assert.equal(fx.state.tasks.get(crashed.id)!.status, "due");

  const gone = await fx.createLead({ businessName: "Gone" });
  const orphan = await fx.repository.insertTask(task(fx, gone.id));
  fx.state.leads.get(gone.id)!.deletedAt = fx.now().toISOString();
  assert.equal((await fx.service.worker.processDueTasks()).cancelled, 1);
  assert.equal(fx.state.tasks.get(orphan.id)!.status, "cancelled");
});

test("reminder emails are off by default, then go once per due task with no contact details", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead({ businessName: "Test Plumbing\r\nBcc: someone@example.test" });
  await fx.repository.insertTask(task(fx, lead.id));
  assert.equal((await fx.service.worker.processDueTasks()).emails, 0);
  assert.equal(fx.mails.length, 0);

  fx.setConfig({ reminderEmails: ["sales-team@example.test"] });
  const due = await fx.repository.insertTask(task(fx, lead.id, { type: "demo" }));
  const [first, second] = await Promise.all([fx.service.worker.processDueTasks(), fx.service.worker.processDueTasks()]);
  assert.equal(first.emails + second.emails, 1);
  assert.equal(fx.mails.length, 1);
  const mail = fx.mails[0]!;
  assert.deepEqual(mail.to, ["sales-team@example.test"]);
  assert.equal(mail.subject, "Sales follow-up due: Test Plumbing Bcc: someone@example.test");
  assert.match(mail.text, /Demo for Test Plumbing/);
  assert.match(mail.text, /Australia\/Sydney/);
  assert.match(mail.html, /https:\/\/trade\.example\.test\/dashboard\/sales/);
  for (const part of [mail.subject, mail.text, mail.html]) {
    assert.doesNotMatch(part, /Test Contact|contact@example\.test|\+?61412345678|Call back/);
  }
  const sent = fx.state.audit.find(item => item.action === "task.reminder_email")!;
  assert.deepEqual(sent.detail, { taskId: due.id, status: "accepted", code: null });

  // A failed send is recorded and the task still shows as due; it is not sent again.
  const failing = await fx.repository.insertTask(task(fx, lead.id));
  fx.mailer.next.push({ status: "failed", code: "EMAIL_HTTP_500" });
  const result = await fx.service.worker.processDueTasks();
  assert.deepEqual([result.reminders, result.emails], [1, 0]);
  assert.equal(fx.state.tasks.get(failing.id)!.status, "due");
  assert.deepEqual(fx.state.audit.filter(item => item.action === "task.reminder_email").map(item => item.detail.status), ["accepted", "failed"]);
  assert.equal((await fx.service.worker.processDueTasks()).claimed, 0);
  assert.equal(fx.mails.length, 2);
});

test("a callback the customer asked for may ring after calling hours, but a staff-planned call at that time may not", async () => {
  const fx = salesFixture();
  const original = await dialledCall(fx);
  // Staff cannot approve a call for 7:30pm on a weekday: the pilot calling hours end at 5pm.
  const other = await fx.createLead({ phone: "+61491570156" });
  const staffPlan = await fx.service.admin.createPlan(other.id, { requestKey: randomUUID(), expectedLeadVersion: other.version, localDateTime: "2026-12-07T19:30", timezone: "Australia/Sydney", reason: "Evening call" }, STAFF);
  await assert.rejects(fx.service.admin.approvePlan(other.id, staffPlan.callPlan.id, { expectedLeadVersion: other.version }, STAFF), (error: unknown) => (error as { code?: string }).code === "OUTSIDE_CALLING_WINDOW");

  // The customer asked to be called back at 7:30pm, so that callback goes ahead.
  const scope = verifyScopeToken(original.scopeToken, fx.config().scopeSecret!, fx.now())!;
  const saved = await fx.service.runTool("schedule_follow_up", scope, { expectedVersion: original.lead.version, localDateTime: "2026-12-07T19:30", reason: "Customer asked for a callback at 7:30pm", contactAgreed: true });
  assert.equal(saved.status, "CONFIRMED");
  fx.setClock("2026-12-07T08:30:00.000Z"); // 7:30pm in Sydney
  await fx.service.worker.processDueTasks();
  const bridge = fakeBridge();
  await fx.service.worker.processDueCallPlans(bridge);
  assert.equal(bridge.dials.length, 1);
  assert.equal(bridge.dials[0]!.callType, "callback");
  assert.equal(bridge.dials[0]!.dispatchBy, new Date(fx.now().getTime() + 120_000).toISOString(), "not cut short by the calling window");
});
