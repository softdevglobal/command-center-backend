import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import type { TradeSalesAuthorizer } from "../src/modules/sales/trade-auth.js";
import { createTradeSalesRouter } from "../src/routes/sales/trade-sales.routes.js";
import { leadInput, listen, salesFixture } from "./helpers/sales-fixture.js";

/** Stands in for the Firebase check: "admin" is a Trade super admin, "staff" is signed in but not one. */
const authorize: TradeSalesAuthorizer = async req => {
  const token = req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return { ok: false, status: 401, error: "Sign in" };
  if (token !== "admin") return { ok: false, status: 403, error: "Super admins only" };
  return { ok: true, actor: { uid: "admin-uid" } };
};

async function api(fx = salesFixture()) {
  const app = express();
  app.use(express.json());
  app.use("/api/sales/trade", createTradeSalesRouter({ service: fx.service, authorize, config: fx.config }));
  const server = await listen(app);
  const request = async (method: string, path: string, body?: unknown, token: string | null = "admin") => {
    const response = await fetch(`${server.url}/api/sales/trade${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  return { fx, request, close: server.close };
}

test("only signed-in Trade super admins reach the Sales API, and only while it is enabled", async () => {
  const { fx, request, close } = await api();
  try {
    assert.equal((await request("GET", "/leads", undefined, null)).status, 401);
    assert.equal((await request("GET", "/leads", undefined, "staff")).status, 403);
    assert.equal((await request("GET", "/leads")).status, 200);
    fx.setConfig({ enabled: false });
    assert.equal((await request("GET", "/leads")).status, 503);
  } finally { await close(); }
});

test("leads: create, repeat, list, edit, move stage, timeline and delete, in the shapes Trade's Sales tab reads", async () => {
  const { fx, request, close } = await api();
  try {
    const requestKey = randomUUID();
    const created = await request("POST", "/leads", { requestKey, lead: leadInput() });
    assert.equal(created.status, 201);
    const lead = created.body.lead;
    assert.deepEqual(Object.keys(lead).sort(), ["businessName", "contactName", "createdAt", "email", "id", "location", "nextAction", "nextActionAt", "notes", "pendingCallPlanId", "phone", "source", "stage", "timezone", "tradeType", "updatedAt", "version"].sort());
    assert.equal((await request("POST", "/leads", { requestKey, lead: leadInput() })).status, 200);
    assert.equal((await request("POST", "/leads", { requestKey: "not-a-uuid", lead: leadInput() })).body.code, "INVALID_INPUT");

    const list = await request("GET", "/leads");
    assert.deepEqual([list.body.leads.length, list.body.nextCursor], [1, null]);

    const edited = await request("PATCH", `/leads/${lead.id}`, { expectedVersion: 1, lead: leadInput({ notes: "Prefers mornings" }) });
    assert.equal(edited.body.lead.notes, "Prefers mornings");
    assert.equal((await request("PATCH", `/leads/${lead.id}`, { expectedVersion: 1, lead: leadInput() })).status, 409);
    const moved = await request("PATCH", `/leads/${lead.id}`, { expectedVersion: 2, stage: "demo", stageReason: "Demo booked by phone" });
    assert.equal(moved.body.lead.stage, "demo");
    assert.equal((await request("PATCH", `/leads/${lead.id}`, { expectedVersion: 3, stage: "active", stageReason: "Looks active" })).body.code, "STAGE_NEEDS_PRODUCT_EVENT");

    const timeline = await request("GET", `/leads/${lead.id}/timeline`);
    assert.equal(timeline.body.stageChanges[0].to, "demo");
    assert.equal(timeline.body.stageChanges[0].by, "human");
    assert.ok(timeline.body.activity.some((entry: { action: string }) => entry.action === "lead.created"));

    const pipeline = await request("GET", "/pipeline?stage=demo");
    assert.equal(pipeline.body.counts.demo, 1);
    assert.equal(pipeline.body.leads.length, 1);

    assert.equal((await request("DELETE", `/leads/${lead.id}`, { expectedVersion: 3 })).body.deleted, true);
    assert.equal((await request("GET", `/leads/${lead.id}/timeline`)).status, 404);
    assert.equal((await request("GET", "/leads/not-a-lead/timeline")).status, 404);
    assert.equal(fx.state.audit.every(entry => entry.actorId === "trade:admin-uid" || entry.actorType !== "human"), true);
  } finally { await close(); }
});

test("call plans: create, list, approve, cancel and delete through the API", async () => {
  const { request, close } = await api();
  try {
    const lead = (await request("POST", "/leads", { requestKey: randomUUID(), lead: leadInput() })).body.lead;
    const created = await request("POST", `/leads/${lead.id}/call-plans`, { requestKey: randomUUID(), expectedLeadVersion: 1, localDateTime: "2026-12-07T15:00", timezone: "Australia/Sydney", reason: "Test call" });
    assert.equal(created.status, 201);
    const plan = created.body.callPlan;
    assert.deepEqual(Object.keys(plan).sort(), ["callResult", "callType", "contextNote", "conversationStyle", "dialled", "dueAt", "eligibility", "id", "mustAvoid", "objective", "reason", "resultCode", "state", "talkingPoints", "timezone"]);
    assert.equal(plan.callResult, null);
    assert.equal((await request("GET", `/leads/${lead.id}/call-plans`)).body.callPlans.length, 1);
    assert.equal((await request("POST", `/leads/${lead.id}/call-plans/${plan.id}/approve`, { expectedLeadVersion: 1, extra: true })).status, 400);
    const unchecked = await request("POST", `/leads/${lead.id}/call-plans/${plan.id}/approve`, { expectedLeadVersion: 1 });
    assert.deepEqual([unchecked.status, unchecked.body.code], [403, "DNCR_EVIDENCE_MISSING"], "every number needs a Do Not Call Register check");
    assert.equal((await request("POST", `/leads/${lead.id}/dncr-check`, { result: "not_registered", reference: "Wash 2026-12-07" })).status, 201);
    const approved = await request("POST", `/leads/${lead.id}/call-plans/${plan.id}/approve`, { expectedLeadVersion: 1 });
    assert.equal(approved.body.callPlan.state, "APPROVED");
    const early = await request("POST", `/leads/${lead.id}/call-plans/${plan.id}/outcome`, { outcome: "ANSWERED", confirmed: true });
    assert.deepEqual([early.status, early.body.code], [409, "PLAN_RESULT_KNOWN"], "only an unknown result can be set");
    const notAnswered = await request("POST", `/leads/${lead.id}/call-plans/${plan.id}/call-result`, { outcome: "interested", confirmed: true });
    assert.deepEqual([notAnswered.status, notAnswered.body.code], [409, "CALL_NOT_ANSWERED"], "only an answered call can have its result saved");
    assert.equal((await request("POST", `/leads/${lead.id}/call-plans/${plan.id}/cancel`)).body.callPlan.state, "CANCELLED");
    assert.equal((await request("DELETE", `/leads/${lead.id}/call-plans/${plan.id}`)).body.deleted, true);
    assert.deepEqual((await request("GET", `/leads/${lead.id}/call-plans`)).body.callPlans, []);
  } finally { await close(); }
});

test("settings, pause and the due follow-ups list", async () => {
  const { request, close } = await api();
  try {
    const settings = await request("GET", "/settings");
    assert.deepEqual(settings.body, { paused: false, updatedAt: null, outboundEnabled: true, workerEnabled: true, anyNumber: true, bridgeConfigured: true, releaseHold: false, callingWindow: "pilot", campaignConfigured: true, recordingMode: "off", holidayYearsConfirmed: [2026, 2027], dncrRequired: true, calendarProvider: "fake", demoLinksEnabled: true });
    assert.equal((await request("POST", "/settings/pause", { paused: true })).body.paused, true);
    assert.equal((await request("POST", "/settings/pause", { paused: "yes" })).status, 400);
    assert.deepEqual((await request("GET", "/tasks")).body, { tasks: [] });
    assert.equal((await request("POST", `/tasks/${randomUUID()}/done`)).status, 404);
  } finally { await close(); }
});
