import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { createSalesEventsRouter, signSalesEvent } from "../src/routes/sales/sales-events.routes.js";
import { listen, salesFixture, STAFF } from "./helpers/sales-fixture.js";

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
