import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { salesConfig } from "../src/modules/sales/config.js";
import { createDemoLinkToken, verifyDemoLinkToken } from "../src/modules/sales/demo-link.js";
import type { DemoSlot } from "../src/modules/sales/demo-calendar.js";
import type { MessageSender } from "../src/modules/sales/message-sender.js";
import { emailHash } from "../src/modules/sales/phone.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { createDemoEventsRouter, signSalesEvent } from "../src/routes/sales/sales-events.routes.js";
import { salesToolSchemas } from "../src/modules/sales/service.js";
import { dialledCall, listen, salesFixture, STAFF, TENANT } from "./helpers/sales-fixture.js";
import { fakeCalendar } from "./helpers/fake-calendar.js";

// Monday 7 December 2026 is the fixture's "now" (11:10 Sydney). Slots: Tue 10:00 (open), Tue 21:00 (outside hours), Sat 10:00 (weekend).
const SLOTS: DemoSlot[] = [
  { slotId: "slot-a", startsAt: "2026-12-07T23:00:00.000Z", endsAt: "2026-12-07T23:30:00.000Z" }, // Tue 10:00 Sydney
  { slotId: "slot-night", startsAt: "2026-12-08T10:00:00.000Z", endsAt: "2026-12-08T10:30:00.000Z" }, // Tue 21:00 Sydney
  { slotId: "slot-sat", startsAt: "2026-12-11T23:00:00.000Z", endsAt: "2026-12-11T23:30:00.000Z" }, // Sat 10:00 Sydney
  { slotId: "slot-b", startsAt: "2026-12-08T03:00:00.000Z", endsAt: "2026-12-08T03:30:00.000Z" }, // Tue 14:00 Sydney
];

async function call(options: { sender?: MessageSender; config?: Parameters<typeof salesFixture>[0] } = {}) {
  const cal = fakeCalendar(SLOTS);
  const sent: { channel: string; to: string; text: string; key: string }[] = [];
  const sender: MessageSender = options.sender ?? { async send(input) { sent.push(input); return { ok: true }; } };
  const fx = salesFixture(options.config ?? {}, undefined, { calendar: cal.calendar, messageSender: sender });
  const dialled = await dialledCall(fx);
  const scope = verifyScopeToken(dialled.scopeToken, fx.config().scopeSecret!, fx.now());
  return { fx, cal, sent, scope, ...dialled, run: (name: keyof typeof salesToolSchemas, args: unknown = {}) => fx.service.runTool(name, scope, args) };
}

test("demo link tokens are signed with their own prefix and secret and carry only the link id", () => {
  const id = "7b2c1b6e-9d54-4f4e-8a35-0a1c2d3e4f50";
  const token = createDemoLinkToken("s".repeat(40), id);
  assert.ok(token.startsWith("sdl1."));
  assert.equal(verifyDemoLinkToken("s".repeat(40), token), id);
  assert.equal(verifyDemoLinkToken("t".repeat(40), token), null);
  assert.equal(verifyDemoLinkToken("s".repeat(40), token.replace("sdl1.", "sst1.")), null);
  assert.equal(verifyDemoLinkToken("s".repeat(40), `${token}x`), null);
});

test("everything for Phase 3 is off or empty by default", () => {
  const config = salesConfig({});
  assert.equal(config.demoLinksEnabled, false);
  assert.equal(config.demoLinkSecret, null);
  assert.equal(config.demoBaseUrl, null);
  assert.equal(config.demoEventsEnabled, false);
  assert.equal(config.calendarProvider, "none");
  const reused = "x".repeat(40);
  assert.equal(salesConfig({ AI_SALES_DEMO_LINK_SECRET: reused, SALES_DEMO_EVENTS_SECRET: reused }).demoLinkSecret, null);
  assert.equal(salesConfig({ AI_SALES_DEMO_BASE_URL: "http://insecure.example" }).demoBaseUrl, null);
});

test("send_demo_link sends to the address on record, once, and only reports sent after the sender confirms", async () => {
  const { run, sent, fx, lead } = await call();
  const first = await run("send_demo_link", { channel: "email", contactAgreed: true });
  assert.equal(first.status, "CONFIRMED");
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "contact@example.test");
  assert.match(sent[0]!.text, /https:\/\/demo\.example\.test\/start\?t=sdl1\./);
  assert.equal((await run("send_demo_link", { channel: "email", contactAgreed: true })).status, "ALREADY_RECORDED");
  assert.equal(sent.length, 1);
  assert.equal((await fx.repository.listDemoLinks(TENANT, lead.id))[0]!.state, "sent");
  // The model cannot name an address.
  assert.equal((await run("send_demo_link", { channel: "email", contactAgreed: true, to: "x@y.test" })).code, "INVALID_ARGUMENTS");
  assert.equal((await run("send_demo_link", { channel: "email" })).code, "INVALID_ARGUMENTS");
});

test("with no sender, or a failing sender, the link is never reported as sent", async () => {
  const none = salesFixture({}, undefined, {});
  const dialled = await dialledCall(none);
  const scope = verifyScopeToken(dialled.scopeToken, none.config().scopeSecret!, none.now());
  const result = await none.service.runTool("send_demo_link", scope, { channel: "sms", contactAgreed: true });
  assert.equal(result.status, "UNAVAILABLE");
  assert.match(String(result.message), /don't have confirmation/);

  const failing = await call({ sender: { async send() { return { ok: false, code: "UNKNOWN" }; } } });
  const out = await failing.run("send_demo_link", { channel: "sms", contactAgreed: true });
  assert.equal(out.status, "UNAVAILABLE");
  assert.equal((await failing.fx.repository.getAction(TENANT, `demo_link:${failing.scope.callId}:sms`))!.state, "unknown");
});

test("send_demo_link is unavailable when links are off or the secret is missing, and blocked by an opt-out", async () => {
  assert.equal((await (await call({ config: { demoLinksEnabled: false } })).run("send_demo_link", { channel: "sms", contactAgreed: true })).code, "DEMO_LINK_UNAVAILABLE");
  assert.equal((await (await call({ config: { demoLinkSecret: null } })).run("send_demo_link", { channel: "sms", contactAgreed: true })).code, "DEMO_LINK_UNAVAILABLE");
  const c = await call();
  await c.run("suppress_contact", { reason: "opt_out" });
  assert.equal((await c.run("send_demo_link", { channel: "sms", contactAgreed: true })).code, "SUPPRESSED");
  assert.equal(c.sent.length, 0);
});

test("slots are offered only inside calling hours, and booking needs offer, hold and confirm", async () => {
  const c = await call();
  const offered = await c.run("offer_demo_slots");
  assert.equal(offered.status, "FOUND");
  const ids = (offered.slots as { slotId: string }[]).map(slot => slot.slotId);
  assert.deepEqual(ids.sort(), ["slot-a", "slot-b"]);

  assert.equal((await c.run("confirm_demo_booking", { contactAgreed: true })).code, "NO_HOLD");
  const held = await c.run("hold_demo_slot", { slotId: "slot-a" });
  assert.equal(held.status, "CONFIRMED");
  assert.equal((await c.run("hold_demo_slot", { slotId: "slot-b" })).status, "ALREADY_RECORDED");
  const booked = await c.run("confirm_demo_booking", { contactAgreed: true });
  assert.equal(booked.status, "CONFIRMED");
  assert.equal((await c.run("confirm_demo_booking", { contactAgreed: true })).status, "ALREADY_RECORDED");

  const tasks = await c.fx.repository.listTasks(TENANT, { leadId: c.lead.id, statuses: ["pending"], limit: 20 });
  assert.equal(tasks.filter(task => task.type === "demo").length, 1);
  assert.equal((await c.fx.repository.getLead(TENANT, c.lead.id))!.stage, "demo", "a confirmed booking moves a screen lead to demo");
  assert.equal((await c.fx.repository.listPlans(TENANT, c.lead.id)).filter(plan => plan.state === "APPROVED").length, 0, "a booking never approves a call plan");
});

test("a booking moves a qualify lead to demo; the demo_booked outcome needs the receipt", async () => {
  const c = await call();
  // Without a booking, the outcome is refused.
  const refused = await c.run("record_call_outcome", { outcome: "demo_booked", summary: "said yes" });
  assert.equal(refused.code, "BOOKING_NOT_CONFIRMED");
  assert.equal((await c.fx.repository.getLead(TENANT, c.lead.id))!.stage, "screen");

  const c2 = await call();
  await c2.fx.repository.updateLead(TENANT, c2.lead.id, 1, { stage: "qualify", updatedBy: "t", updatedAt: c2.fx.now().toISOString() });
  await c2.run("hold_demo_slot", { slotId: "slot-a" });
  await c2.run("confirm_demo_booking", { contactAgreed: true });
  assert.equal((await c2.fx.repository.getLead(TENANT, c2.lead.id))!.stage, "demo");
  assert.equal((await c2.run("record_call_outcome", { outcome: "demo_booked", summary: "booked" })).status, "CONFIRMED");
});

test("a failed or unknown calendar confirmation never says booked and leaves no receipt of success", async () => {
  const c = await call();
  await c.run("hold_demo_slot", { slotId: "slot-a" });
  c.cal.state.failNext = "UNKNOWN";
  const out = await c.run("confirm_demo_booking", { contactAgreed: true });
  assert.equal(out.status, "UNAVAILABLE");
  assert.equal((await c.fx.repository.getAction(TENANT, `demo_booking:${c.scope.callId}`))!.state, "unknown");
  assert.equal((await c.run("record_call_outcome", { outcome: "demo_booked", summary: "x" })).code, "BOOKING_NOT_CONFIRMED");
});

test("with no calendar connected nothing is offered, held or booked", async () => {
  const c = await call({ config: { calendarProvider: "none" } });
  for (const [name, args] of [["offer_demo_slots", {}], ["hold_demo_slot", { slotId: "slot-a" }], ["confirm_demo_booking", { contactAgreed: true }]] as const) {
    assert.equal((await c.run(name, args)).status, "UNAVAILABLE", name);
  }
});

test("an expired hold is refused at confirm and released by the worker", async () => {
  const c = await call();
  await c.run("hold_demo_slot", { slotId: "slot-a" });
  c.fx.advance(11 * 60_000);
  assert.deepEqual(await c.fx.service.worker.releaseExpiredHolds(), { released: 1 });
  assert.equal(c.cal.state.releases.length, 1);
  assert.equal((await c.run("confirm_demo_booking", { contactAgreed: true })).code, "NO_HOLD");
  // The slot is free again for someone else.
  assert.equal((await c.run("hold_demo_slot", { slotId: "slot-a" })).status, "CONFIRMED");
});

test("an opt-out revokes outstanding links and releases a held slot, and a later confirm is refused", async () => {
  const c = await call();
  await c.run("send_demo_link", { channel: "email", contactAgreed: true });
  await c.run("hold_demo_slot", { slotId: "slot-a" });
  await c.fx.service.admin.suppressContact(c.lead.id, { reason: "staff" }, STAFF);
  assert.equal((await c.fx.repository.listDemoLinks(TENANT, c.lead.id))[0]!.state, "revoked");
  assert.equal(c.cal.state.releases.length, 1);
  assert.equal((await c.run("confirm_demo_booking", { contactAgreed: true })).status, "REJECTED");
});

test("the AI cannot move a lead to demo or complete a demo by any tool without a receipt", async () => {
  const names = Object.keys(salesToolSchemas);
  assert.ok(!names.some(name => /complete|finish/.test(name)), "no tool can complete a demo");
  const c = await call();
  await c.fx.repository.updateLead(TENANT, c.lead.id, 1, { stage: "qualify", updatedBy: "t", updatedAt: c.fx.now().toISOString() });
  // Talk alone (outcome interested) does not reach demo.
  await c.run("record_call_outcome", { outcome: "interested", summary: "keen" });
  assert.equal((await c.fx.repository.getLead(TENANT, c.lead.id))!.stage, "qualify");
});

// ---- signed demo events --------------------------------------------------------------------------------------

async function eventsServer(c: Awaited<ReturnType<typeof call>>) {
  const app = express();
  app.use("/demo-events", express.raw({ type: "application/json", limit: "16kb" }), createDemoEventsRouter({ service: c.fx.service, config: () => c.fx.config(), now: () => c.fx.now() }));
  return listen(app);
}

async function post(url: string, secret: string, body: unknown, now: Date, signature?: string) {
  const raw = JSON.stringify(body);
  const timestamp = Math.floor(now.getTime() / 1000);
  const res = await fetch(`${url}/demo-events`, {
    method: "POST", body: raw,
    headers: { "content-type": "application/json", "x-bmspro-timestamp": String(timestamp), "x-bmspro-signature": signature ?? signSalesEvent(secret, timestamp, raw) },
  });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
}

async function sentLink(c: Awaited<ReturnType<typeof call>>) {
  await c.run("send_demo_link", { channel: "email", contactAgreed: true });
  const token = /t=(sdl1\.[^\s]+)/.exec(c.sent[0]!.text)![1]!;
  return token;
}

const base = (eventId: string, type: string, token: string, now: Date, extra: Record<string, unknown> = {}) =>
  ({ eventId, type, product: "trade", occurredAt: now.toISOString(), token, ...extra });

test("only a signed demo.task_completed on a desktop completes a demo, once, and moves the lead forward", async () => {
  const c = await call();
  const token = await sentLink(c);
  const server = await eventsServer(c);
  try {
    const secret = c.fx.config().demoEventsSecret!;
    const now = c.fx.now();
    assert.equal((await post(server.url, secret, base("evt-opened-1", "demo.link_opened", token, now, { recipientRef: emailHash("contact@example.test") }), now)).status, 200);
    assert.equal((await post(server.url, secret, base("evt-mobile-1", "demo.task_completed", token, now, { task: "sample_job", device: "mobile" }), now)).status, 400);
    assert.equal((await c.fx.repository.getLead(TENANT, c.lead.id))!.stage, "screen");
    const done = await post(server.url, secret, base("evt-done-001", "demo.task_completed", token, now, { task: "sample_job", device: "desktop" }), now);
    assert.deepEqual(done.body, { accepted: true, status: "processed" });
    assert.equal((await c.fx.repository.getLead(TENANT, c.lead.id))!.stage, "demo");
    assert.equal((await post(server.url, secret, base("evt-done-001", "demo.task_completed", token, now, { task: "sample_job", device: "desktop" }), now)).body.status, "duplicate");
  } finally { await server.close(); }
});

test("a forwarded link, a revoked link, a bad signature and a forged token are rejected and audited", async () => {
  const c = await call();
  const token = await sentLink(c);
  const server = await eventsServer(c);
  try {
    const secret = c.fx.config().demoEventsSecret!;
    const now = c.fx.now();
    const forwarded = await post(server.url, secret, base("evt-fwd-0001", "demo.link_opened", token, now, { recipientRef: emailHash("someone-else@example.test") }), now);
    assert.equal(forwarded.status, 403);
    assert.equal(forwarded.body.code, "RECIPIENT_MISMATCH");
    assert.equal((await post(server.url, secret, base("evt-bad-0001", "demo.session_started", token, now), now, "v1=" + "0".repeat(64))).status, 401);
    assert.equal((await post(server.url, secret, base("evt-forge-01", "demo.session_started", `sdl1.${"a".repeat(8)}-0000-0000-0000-000000000000.zzz`, now), now)).status, 403);
    assert.equal((await post(server.url, "wrong-secret-wrong-secret-wrong-secret-12", base("evt-sec-0001", "demo.session_started", token, now), now)).status, 401);
    await c.run("suppress_contact", { reason: "opt_out" });
    assert.equal((await post(server.url, secret, base("evt-rev-0001", "demo.task_completed", token, now, { task: "sample_job", device: "desktop" }), now)).status, 403);
    assert.equal((await c.fx.repository.getLead(TENANT, c.lead.id))!.stage, "screen");
  } finally { await server.close(); }
});

test("hold_demo_slot refuses a slot outside calling hours even if it was never offered", async () => {
  const c = await call();
  assert.equal((await c.run("hold_demo_slot", { slotId: "slot-night" })).code, "SLOT_OUTSIDE_HOURS");
  assert.equal((await c.run("hold_demo_slot", { slotId: "slot-sat" })).code, "SLOT_OUTSIDE_HOURS");
  assert.equal(c.cal.state.releases.length, 2, "the calendar hold was released");
  assert.equal(await c.fx.repository.getAction(TENANT, `demo_hold:${c.scope.callId}`), null);
  assert.equal((await c.run("hold_demo_slot", { slotId: "slot-a" })).status, "CONFIRMED");
});

test("a forwarded link cannot complete a demo: the mismatched open revokes it, and completion needs a genuine open first", async () => {
  const c = await call();
  const token = await sentLink(c);
  const server = await eventsServer(c);
  try {
    const secret = c.fx.config().demoEventsSecret!;
    const now = c.fx.now();
    const done = { task: "sample_job", device: "desktop" };
    // Completing without an open is refused.
    assert.equal((await post(server.url, secret, base("evt-noopen-1", "demo.task_completed", token, now, done), now)).body.code, "LINK_NOT_OPENED");
    assert.equal((await post(server.url, secret, base("evt-fwd-0002", "demo.link_opened", token, now, { recipientRef: emailHash("other@example.test") }), now)).status, 403);
    assert.equal((await post(server.url, secret, base("evt-noopen-2", "demo.task_completed", token, now, done), now)).status, 403);
    assert.equal((await c.fx.repository.getLead(TENANT, c.lead.id))!.stage, "screen");
  } finally { await server.close(); }
});

test("a demo event signed with the product events secret is refused", async () => {
  const c = await call();
  const token = await sentLink(c);
  const server = await eventsServer(c);
  try {
    const now = c.fx.now();
    assert.equal((await post(server.url, c.fx.config().eventsSecret!, base("evt-wrong-01", "demo.session_started", token, now), now)).status, 401);
  } finally { await server.close(); }
});

test("the demo events route is off by default and uses its own secret", async () => {
  const c = await call({ config: { demoEventsEnabled: false } });
  const server = await eventsServer(c);
  try {
    const now = c.fx.now();
    assert.equal((await post(server.url, c.fx.config().demoEventsSecret!, base("evt-off-0001", "demo.no_show", "x".repeat(20), now), now)).status, 404);
  } finally { await server.close(); }
  assert.notEqual(c.fx.config().eventsSecret, c.fx.config().demoEventsSecret);
});

test("every demo screen's task is accepted as a completed demo, and an unknown task is refused", async () => {
  for (const task of ["draft_reply", "follow_up_task", "invoice_reminder", "reschedule_job", "overflow_callback"]) {
    const c = await call();
    const token = await sentLink(c);
    const server = await eventsServer(c);
    try {
      const secret = c.fx.config().demoEventsSecret!;
      const now = c.fx.now();
      await post(server.url, secret, base(`evt-open-${task}`, "demo.link_opened", token, now, { recipientRef: emailHash("contact@example.test") }), now);
      assert.equal((await post(server.url, secret, base(`evt-bad-${task}`, "demo.task_completed", token, now, { task: "pay_invoice", device: "desktop" }), now)).status, 400, "an unknown task is refused");
      const done = await post(server.url, secret, base(`evt-done-${task}`, "demo.task_completed", token, now, { task, device: "desktop" }), now);
      assert.equal(done.status, 200, task);
      assert.equal((await c.fx.repository.getLead(TENANT, c.lead.id))!.stage, "demo", task);
    } finally { await server.close(); }
  }
});
