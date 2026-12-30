import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { createSalesEventsRouter, signSalesEvent } from "../src/routes/sales/sales-events.routes.js";
import { approvedPlan, listen, salesFixture, STAFF, TENANT } from "./helpers/sales-fixture.js";

async function events(fx = salesFixture()) {
  const app = express();
  app.use("/api/sales/events", express.raw({ type: "application/json", limit: "16kb" }));
  app.use(express.json());
  app.use("/api/sales/events", createSalesEventsRouter({ service: fx.service, config: fx.config, now: fx.now }));
  const server = await listen(app);
  const secret = fx.config().eventsSecret!;
  const send = async (body: Record<string, unknown>, options: { product?: string; timestamp?: number; secret?: string; signature?: string } = {}) => {
    const raw = JSON.stringify(body);
    const timestamp = options.timestamp ?? Math.floor(fx.now().getTime() / 1000);
    const response = await fetch(`${server.url}/api/sales/events`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json", "x-bmspro-product": options.product ?? "trade", "x-bmspro-timestamp": String(timestamp),
        "x-bmspro-signature": options.signature ?? signSalesEvent(options.secret ?? secret, timestamp, raw),
      },
      body: raw,
    });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  return { fx, send, close: server.close };
}

const event = (eventId: string, type: string, leadRef?: string) => ({
  eventId, type, product: "trade", businessRef: "business-test-1", ...(leadRef ? { leadRef } : {}), occurredAt: "2026-12-07T00:00:00.000Z",
});

test("events need the right product, a fresh timestamp and a valid signature", async () => {
  const { fx, send, close } = await events();
  try {
    assert.equal((await send(event("evt_bad_signature", "trial.started"), { secret: "x".repeat(40) })).status, 401);
    assert.equal((await send(event("evt_tampered", "trial.started"), { signature: "v1=" + "0".repeat(64) })).status, 401);
    assert.equal((await send(event("evt_old_timestamp", "trial.started"), { timestamp: Math.floor(fx.now().getTime() / 1000) - 600 })).status, 401);
    assert.equal((await send(event("evt_wrong_product", "trial.started"), { product: "black" })).status, 403);
    assert.equal((await send({ ...event("evt_body_product", "trial.started"), product: "black" })).status, 403);
    assert.equal((await send({ ...event("evt_unknown_type", "trial.started"), type: "subscription.refunded" })).status, 400);
    assert.equal(fx.state.inbox.size, 0);
    fx.setConfig({ eventsEnabled: false });
    assert.equal((await send(event("evt_disabled", "trial.started"))).status, 404);
  } finally { await close(); }
});

test("events move a lead forward only, once, and never backwards", async () => {
  const { fx, send, close } = await events();
  try {
    const lead = await fx.createLead();
    assert.deepEqual((await send(event("evt_trial_1", "trial.started", lead.id))).body, { accepted: true, status: "processed" });
    assert.equal(fx.state.leads.get(lead.id)!.stage, "trial");
    assert.equal((await send(event("evt_trial_1", "trial.started", lead.id))).body.status, "duplicate");
    assert.equal((await send(event("evt_paid_1", "subscription.paid", lead.id))).body.status, "processed");
    assert.equal(fx.state.leads.get(lead.id)!.stage, "paid");
    // A late trial event arriving after payment changes nothing.
    assert.equal((await send(event("evt_trial_late", "trial.started", lead.id))).body.status, "ignored");
    assert.equal(fx.state.leads.get(lead.id)!.stage, "paid");
    assert.equal((await send(event("evt_active_1", "account.active", lead.id))).body.status, "processed");
    assert.equal(fx.state.leads.get(lead.id)!.stage, "active");
    assert.deepEqual(fx.state.stageEvents.map(item => [item.toStage, item.actorType]), [["trial", "product_event"], ["paid", "product_event"], ["active", "product_event"]]);
    // People still cannot undo a paid or active stage by hand.
    await assert.rejects(fx.service.admin.updateLead(lead.id, { expectedVersion: fx.state.leads.get(lead.id)!.version, stage: "paid", stageReason: "Correction" }, STAFF));
  } finally { await close(); }
});

test("an event for an unknown lead is kept for a person and never matched by name or number", async () => {
  const { fx, send, close } = await events();
  try {
    await fx.createLead();
    assert.equal((await send(event("evt_no_lead", "trial.started"))).body.status, "unmatched");
    assert.equal((await send(event("evt_unknown_lead", "trial.started", "f".repeat(64)))).body.status, "unmatched");
    assert.deepEqual([...fx.state.inbox.values()].map(item => item.status), ["unmatched", "unmatched"]);
    assert.equal(fx.state.stageEvents.length, 0);
  } finally { await close(); }
});

test("a super admin sees unmatched events and can dismiss one once, and only an unmatched one", async () => {
  const { fx, send, close } = await events();
  try {
    const lead = await fx.createLead();
    await send(event("evt_unmatched_a", "trial.started"));
    fx.advance(60_000);
    await send({ ...event("evt_unmatched_b", "subscription.paid"), businessRef: "business-test-2" });
    await send(event("evt_matched", "trial.started", lead.id));
    const listed = await fx.service.admin.unmatchedEvents();
    // Newest first, and only what still needs a person. No lead details are in the list.
    assert.deepEqual(listed.events.map(item => [item.eventId, item.businessRef]), [["evt_unmatched_b", "business-test-2"]]);
    assert.deepEqual(Object.keys(listed.events[0]!).sort(), ["businessRef", "eventId", "leadRef", "occurredAt", "receivedAt", "type"]);
    // evt_unmatched_a was settled by evt_matched for the same business (see the next test), so dismiss the other.
    assert.deepEqual(await fx.service.admin.dismissEvent("evt_unmatched_b", { reason: "Test account" }, STAFF), { dismissed: true });
    assert.equal(fx.state.inbox.get("evt_unmatched_b")!.status, "ignored");
    await assert.rejects(fx.service.admin.dismissEvent("evt_unmatched_b", {}, STAFF), { code: "NOT_FOUND" });
    await assert.rejects(fx.service.admin.dismissEvent("evt_matched", {}, STAFF), { code: "NOT_FOUND" });
    await assert.rejects(fx.service.admin.dismissEvent("../evt", {}, STAFF), { code: "NOT_FOUND" });
    await assert.rejects(fx.service.admin.dismissEvent("evt_unmatched_a", { reason: "x".repeat(201) }, STAFF), { code: "INVALID_INPUT" });
    await assert.rejects(fx.service.admin.dismissEvent("evt_unmatched_a", { other: 1 }, STAFF), { code: "INVALID_INPUT" });
    const dismissed = fx.state.audit.find(item => item.action === "product_event.dismissed")!;
    assert.deepEqual([dismissed.actorId, dismissed.detail], [STAFF.id, { eventId: "evt_unmatched_b", reason: "Test account" }]);
    assert.deepEqual((await fx.service.admin.unmatchedEvents()).events, []);
  } finally { await close(); }
});

test("once a business's events reach a lead, its earlier unmatched events are settled and never move a stage", async () => {
  const { fx, send, close } = await events();
  try {
    const lead = await fx.createLead();
    await send(event("evt_before_link_trial", "trial.started"));
    await send(event("evt_before_link_paid", "subscription.paid", "f".repeat(64)));
    await send({ ...event("evt_other_business", "trial.started"), businessRef: "business-test-2" });
    assert.equal((await fx.service.admin.unmatchedEvents()).events.length, 3);
    // Linking in Trade sends the business's events again with the lead's id.
    assert.equal((await send(event("evt_after_link_trial", "trial.started", lead.id))).body.status, "processed");
    assert.deepEqual(
      ["evt_before_link_trial", "evt_before_link_paid", "evt_other_business"].map(id => [fx.state.inbox.get(id)!.status, fx.state.inbox.get(id)!.leadId]),
      [["ignored", lead.id], ["ignored", lead.id], ["unmatched", null]],
    );
    assert.equal(fx.state.leads.get(lead.id)!.stage, "trial");
    assert.equal(fx.state.audit.filter(item => item.action === "product_event.superseded").length, 2);
    assert.deepEqual((await fx.service.admin.unmatchedEvents()).events.map(item => item.eventId), ["evt_other_business"]);
  } finally { await close(); }
});

test("a late earlier event is held for staff once, and the lead keeps its stage", async () => {
  const { fx, send, close } = await events();
  try {
    const lead = await fx.createLead();
    await send(event("evt_paid_first", "subscription.paid", lead.id));
    for (let attempt = 0; attempt < 2; attempt++) await send(event("evt_trial_after", "trial.started", lead.id));
    assert.equal(fx.state.leads.get(lead.id)!.stage, "paid");
    const held = (await fx.service.admin.dueTasks()).tasks.filter(task => task.notes.includes("late account update"));
    assert.equal(held.length, 1);
    assert.match(held[0]!.notes, /trial\.started .* already at paid/);
  } finally { await close(); }
});

test("a step the lead already went through is not held", async () => {
  const { fx, send, close } = await events();
  try {
    const lead = await fx.createLead();
    await send(event("evt_trial_first", "trial.started", lead.id));
    await send(event("evt_paid_next", "subscription.paid", lead.id));
    await send(event("evt_trial_again", "trial.started", lead.id));
    await send(event("evt_paid_again", "subscription.paid", lead.id));
    assert.equal((await fx.service.admin.dueTasks()).tasks.filter(task => task.notes.includes("late account update")).length, 0);
    const { events: moves, truncated } = await fx.service.admin.funnelEvents({});
    assert.deepEqual(moves.map(move => move.stage), ["trial", "paid"]);
    assert.deepEqual(Object.keys(moves[0]!), ["event_id", "stage", "tenant_id", "lead_id", "timestamp"]);
    assert.equal(truncated, false);
  } finally { await close(); }
});

test("funnel events include a lead reached, a demo link sent and a demo completed, but not a voicemail", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  const at = fx.now().toISOString();
  const outcome = { tenantId: TENANT, leadId: lead.id, planId: null, summary: "", objections: [], sentiment: null, nextStep: "", createdAt: at };
  await fx.repository.insertOutcome({ ...outcome, id: "outcome-1", callId: "call-1", outcome: "interested" } as never);
  await fx.repository.insertOutcome({ ...outcome, id: "outcome-2", callId: "call-2", outcome: "voicemail" } as never);
  await fx.repository.insertAudit({ tenantId: TENANT, leadId: lead.id, actorType: "ai", actorId: "sales-call:call-1", action: "demo_link.sent", detail: {}, createdAt: at });
  await fx.repository.insertDemoEvent({ eventId: "demo-done-1", tenantId: TENANT, leadId: lead.id, linkId: null, type: "demo.task_completed", task: null, device: null, status: "processed", code: null, occurredAt: at, receivedAt: at });
  const { events: found } = await fx.service.admin.funnelEvents({});
  assert.deepEqual(found.map(item => item.stage).sort(), ["demo_completed", "demo_offered", "reached"]);
  assert.ok(found.every(item => item.lead_id === lead.id && item.tenant_id === TENANT && item.event_id));
});

test("a lead whose call was approved is eligible", async () => {
  const fx = salesFixture();
  const { lead } = await approvedPlan(fx);
  const { events: found } = await fx.service.admin.funnelEvents({});
  assert.deepEqual(found.map(item => [item.stage, item.lead_id]), [["eligible", lead.id]]);
});
