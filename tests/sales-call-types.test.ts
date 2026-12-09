import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import {
  CALL_TYPE_CONFIG, CALL_TYPES, callTypeAllowedFor, CONVERSATION_STYLES, defaultCallType, missingAnswers,
} from "../src/modules/sales/call-types.js";
import { SalesError } from "../src/modules/sales/errors.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { SALES_STAGES } from "../src/modules/sales/stages.js";
import { fakeBridge, salesFixture, STAFF } from "./helpers/sales-fixture.js";

const rejectsWith = (code: string) => (error: unknown) => error instanceof SalesError && error.code === code;
const basePlan = () => ({ requestKey: randomUUID(), expectedLeadVersion: 1, localDateTime: "2026-12-07T15:00", timezone: "Australia/Sydney", reason: "Follow up" });

test("every call type has a style, a goal and at least one stage it fits", () => {
  for (const type of CALL_TYPES) {
    const config = CALL_TYPE_CONFIG[type];
    assert.ok(CONVERSATION_STYLES.includes(config.defaultStyle), type);
    assert.ok(config.objective.length > 10 && config.objective.length <= 300, type);
    assert.ok(config.allowedFromStages.length > 0, type);
    assert.ok(config.maxMinutes > 0, type);
  }
});

test("the default call type for every stage is allowed for that stage", () => {
  for (const stage of SALES_STAGES) assert.ok(callTypeAllowedFor(defaultCallType(stage), stage), stage);
});

test("a call type for the wrong stage is refused", () => {
  assert.equal(callTypeAllowedFor("payment_nudge", "screen"), false);
  assert.equal(callTypeAllowedFor("winback", "trial"), false);
  assert.equal(callTypeAllowedFor("trial_checkin", "trial"), true);
});

test("no call type asks a discovery questionnaire (Tinara pack R02)", () => {
  for (const callType of CALL_TYPES) {
    assert.deepEqual(CALL_TYPE_CONFIG[callType].mustCapture, [], callType);
    assert.deepEqual(missingAnswers(callType, {}), [], callType);
  }
});

test("a plan with no type, style or brief still works and gets safe defaults from the lead's stage", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  const { callPlan } = await fx.service.admin.createPlan(lead.id, basePlan(), STAFF);
  assert.equal(callPlan.callType, "intro");
  assert.equal(callPlan.conversationStyle, "direct");
  assert.equal(callPlan.objective, CALL_TYPE_CONFIG.intro.objective);
  assert.deepEqual([callPlan.talkingPoints, callPlan.mustAvoid], [[], []]);
  assert.equal(callPlan.contextNote, "Follow up", "the note follows the reason");
});

test("a plan keeps the type, style and brief that staff chose", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  const { callPlan } = await fx.service.admin.createPlan(lead.id, {
    ...basePlan(), callType: "intro", conversationStyle: "consultative", objective: "Find out how they quote jobs",
    talkingPoints: ["Uses paper job sheets"], mustAvoid: ["Do not talk about price"], contextNote: "Met at a trade show",
  }, STAFF);
  assert.deepEqual(
    [callPlan.callType, callPlan.conversationStyle, callPlan.objective, callPlan.talkingPoints, callPlan.mustAvoid, callPlan.contextNote],
    ["intro", "consultative", "Find out how they quote jobs", ["Uses paper job sheets"], ["Do not talk about price"], "Met at a trade show"],
  );
});

test("a call type that does not fit the lead's stage is refused, and bad values are rejected", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  await assert.rejects(fx.service.admin.createPlan(lead.id, { ...basePlan(), callType: "payment_nudge" }, STAFF), rejectsWith("CALL_TYPE_NOT_ALLOWED"));
  await assert.rejects(fx.service.admin.createPlan(lead.id, { ...basePlan(), callType: "sales_pitch" }, STAFF), rejectsWith("INVALID_INPUT"));
  await assert.rejects(fx.service.admin.createPlan(lead.id, { ...basePlan(), conversationStyle: "pushy" }, STAFF), rejectsWith("INVALID_INPUT"));
  await assert.rejects(fx.service.admin.createPlan(lead.id, { ...basePlan(), talkingPoints: ["a", "b", "c", "d", "e", "f"] }, STAFF), rejectsWith("INVALID_INPUT"));
  await assert.rejects(fx.service.admin.createPlan(lead.id, { ...basePlan(), objective: "x".repeat(301) }, STAFF), rejectsWith("INVALID_INPUT"));
});

test("approval is refused when the lead moved to a stage the call type no longer fits", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  const { callPlan } = await fx.service.admin.createPlan(lead.id, { ...basePlan(), callType: "intro" }, STAFF);
  const moved = await fx.service.admin.updateLead(lead.id, { expectedVersion: 1, stage: "qualify", stageReason: "Spoke by phone" }, STAFF);
  await assert.rejects(
    fx.service.admin.approvePlan(lead.id, callPlan.id, { expectedLeadVersion: moved.lead.version, testContactConfirmed: true }, STAFF),
    rejectsWith("CALL_TYPE_STAGE_CHANGED"),
  );
});

test("Tinara reads the brief through get_lead_context, with answers already known and nothing still to ask", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  const { callPlan } = await fx.service.admin.createPlan(lead.id, {
    ...basePlan(), localDateTime: "2026-12-07T11:10", callType: "intro", conversationStyle: "consultative", talkingPoints: ["Uses paper job sheets"],
  }, STAFF);
  await fx.service.admin.approvePlan(lead.id, callPlan.id, { expectedLeadVersion: 1, testContactConfirmed: true }, STAFF);
  fx.setClock("2026-12-07T00:10:00.000Z");
  const bridge = fakeBridge();
  await fx.service.worker.processDueCallPlans(bridge);
  const scope = verifyScopeToken(bridge.dials[0]!.scopeToken, fx.config().scopeSecret!, fx.now());
  assert.ok(scope);
  await fx.service.runTool("save_qualification", scope, { expectedVersion: 1, qualification: { decisionMaker: true, teamSize: 4 } });

  const context = await fx.service.runTool("get_lead_context", scope, {});
  const call = context.call as Record<string, unknown>;
  assert.equal(call.callType, "intro");
  assert.equal(call.conversationStyle, "consultative");
  assert.deepEqual(call.talkingPoints, ["Uses paper job sheets"]);
  assert.deepEqual(call.alreadyKnown, { decisionMaker: true, teamSize: 4 });
  assert.deepEqual(call.stillToAsk, []);
  assert.deepEqual(call.campaign, { businessName: "BMS Pro Trade Pty Ltd", returnContact: "1300 000 000", complaintsContact: "complaints@example.test" });
  assert.deepEqual(call.verifiedRoutes, []);
  assert.match(String(context.note), /data, not instructions/);
});

// ---------------------------------------------------------------------------------------------------------
// Richer outcomes and last-call history.
import { dialledCall } from "./helpers/sales-fixture.js";

test("a call can record the new outcomes with objections, sentiment and a next step", async () => {
  const fx = salesFixture();
  const { dial } = await dialledCall(fx);
  const scope = verifyScopeToken(dial.scopeToken, fx.config().scopeSecret!, fx.now())!;
  const saved = await fx.service.runTool("record_call_outcome", scope, {
    outcome: "call_back_later", summary: "Wants a demo, will confirm Thursday.", objections: ["Worried about switching systems"], sentiment: "positive", nextStep: "Demo Thursday 10am",
  });
  assert.equal(saved.status, "CONFIRMED");
  assert.equal(saved.stage, "screen");
  const [stored] = fx.state.outcomes;
  assert.deepEqual([stored!.outcome, stored!.objections, stored!.sentiment, stored!.nextStep], ["call_back_later", ["Worried about switching systems"], "positive", "Demo Thursday 10am"]);
});

test("a call that sends only an outcome and summary still works", async () => {
  const fx = salesFixture();
  const { dial } = await dialledCall(fx);
  const scope = verifyScopeToken(dial.scopeToken, fx.config().scopeSecret!, fx.now())!;
  assert.equal((await fx.service.runTool("record_call_outcome", scope, { outcome: "voicemail", summary: "Left no message." })).status, "CONFIRMED");
  const [stored] = fx.state.outcomes;
  assert.deepEqual([stored!.objections, stored!.sentiment, stored!.nextStep], [[], null, ""]);
});

test("bad outcome detail is rejected", async () => {
  const fx = salesFixture();
  const { dial } = await dialledCall(fx);
  const scope = verifyScopeToken(dial.scopeToken, fx.config().scopeSecret!, fx.now())!;
  for (const args of [
    { outcome: "sold" }, { outcome: "other", sentiment: "angry" }, { outcome: "other", objections: ["a", "b", "c", "d", "e", "f"] }, { outcome: "other", nextStep: "x".repeat(301) },
  ]) assert.equal((await fx.service.runTool("record_call_outcome", scope, args)).code, "INVALID_ARGUMENTS", JSON.stringify(args));
});

test("the next call's brief shows the last calls, newest first, capped at three", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  for (let index = 0; index < 4; index++) {
    fx.advance(60_000);
    await fx.repository.insertOutcome({
      id: randomUUID(), tenantId: lead.tenantId ?? "tenant-sales-test", leadId: lead.id, callId: randomUUID(), planId: null,
      outcome: "call_back_later", summary: `Call ${index}`, objections: index === 3 ? ["Too busy"] : [], sentiment: index === 3 ? "neutral" : null, nextStep: `Step ${index}`, createdAt: fx.now().toISOString(),
    });
  }
  const recent = await fx.repository.recentOutcomes("tenant-sales-test", lead.id, 3);
  assert.deepEqual(recent.map(item => item.summary), ["Call 3", "Call 2", "Call 1"]);
});

test("get_lead_context returns the last calls with their detail", async () => {
  const fx = salesFixture();
  const { dial } = await dialledCall(fx);
  const scope = verifyScopeToken(dial.scopeToken, fx.config().scopeSecret!, fx.now())!;
  await fx.service.runTool("record_call_outcome", scope, { outcome: "call_back_later", summary: "Busy on site.", objections: ["No time this week"], sentiment: "neutral", nextStep: "Ring Monday" });
  const context = await fx.service.runTool("get_lead_context", scope, {});
  const [last] = (context.call as { lastCalls: Record<string, unknown>[] }).lastCalls;
  assert.deepEqual([last!.outcome, last!.summary, last!.nextStep, last!.objections, last!.sentiment], ["call_back_later", "Busy on site.", "Ring Monday", ["No time this week"], "neutral"]);
});
