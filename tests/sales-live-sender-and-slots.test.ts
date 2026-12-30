import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { createDemoSlotsAdmin } from "../src/modules/sales/demo-slots-admin.js";
import { createInternalCalendar } from "../src/modules/sales/internal-calendar.js";
import { createLiveMessageSender, messageSenderEnabled, type MessageSenderConfig } from "../src/modules/sales/live-message-sender.js";
import type { ReminderMail } from "../src/modules/sales/reminder-mail.js";
import type { TradeSalesAuthorizer } from "../src/modules/sales/trade-auth.js";
import { createTradeSalesRouter } from "../src/routes/sales/trade-sales.routes.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { salesToolSchemas } from "../src/modules/sales/service.js";
import { dialledCall, listen, salesFixture, TENANT } from "./helpers/sales-fixture.js";
import { createMemorySlotStore } from "./helpers/memory-slot-store.js";
import { SmsServiceError } from "../src/services/sms.service.js";

const LIVE: MessageSenderConfig = { live: true, releaseHold: false };

function sender(config: Partial<MessageSenderConfig> = {}, overrides: { mailer?: (mail: ReminderMail) => Promise<{ status: "accepted" | "failed" | "not_configured"; code?: string }>; sms?: (input: { recipient: string; message: string }) => Promise<unknown> } = {}) {
  const sentMail: ReminderMail[] = [];
  const sentSms: { recipient: string; message: string }[] = [];
  const live = createLiveMessageSender({
    config: () => ({ ...LIVE, ...config }),
    mailer: overrides.mailer ?? (async mail => { sentMail.push(mail); return { status: "accepted" }; }),
    sms: overrides.sms ?? (async input => { sentSms.push(input); return {}; }),
  });
  return { live, sentMail, sentSms };
}

test("the live sender is off unless AI_SALES_MESSAGE_SENDER=live", () => {
  assert.equal(messageSenderEnabled({}), false);
  assert.equal(messageSenderEnabled({ AI_SALES_MESSAGE_SENDER: "true" }), false);
  assert.equal(messageSenderEnabled({ AI_SALES_MESSAGE_SENDER: "live" }), true);
  assert.equal(sender({ live: false }).live.send({ channel: "email", to: "a@b.co", text: "hi", key: "k" }) instanceof Promise, true);
});

test("when it is switched off nothing is sent and the answer is UNAVAILABLE", async () => {
  const { live, sentMail, sentSms } = sender({ live: false });
  assert.deepEqual(await live.send({ channel: "email", to: "test@example.com", text: "hi", key: "k1" }), { ok: false, code: "UNAVAILABLE" });
  assert.deepEqual(await live.send({ channel: "sms", to: "+61412345678", text: "hi", key: "k2" }), { ok: false, code: "UNAVAILABLE" });
  assert.equal(sentMail.length + sentSms.length, 0);
});

test("an accepted email is ok, escaped in the html, and a repeated key sends once", async () => {
  const { live, sentMail } = sender();
  const text = "Try one sample job: https://trade.example/demo?t=sdl1.a.b <script>";
  assert.deepEqual(await live.send({ channel: "email", to: "Test@Example.com", text, key: "demo_link:c1:email" }), { ok: true });
  assert.deepEqual(await live.send({ channel: "email", to: "test@example.com", text, key: "demo_link:c1:email" }), { ok: true });
  assert.equal(sentMail.length, 1);
  assert.deepEqual(sentMail[0]!.to, ["test@example.com"]);
  assert.ok(!sentMail[0]!.html.includes("<script>"));
  assert.ok(sentMail[0]!.html.includes("&lt;script&gt;"));
});

test("an accepted text goes to the normalised number", async () => {
  const { live, sentSms } = sender();
  assert.deepEqual(await live.send({ channel: "sms", to: "0412 345 678", text: "Your demo link", key: "demo_link:c2:sms" }), { ok: true });
  assert.deepEqual(sentSms, [{ recipient: "+61412345678", message: "Your demo link", idempotencyKey: "demo_link:c2:sms" }]);
});

test("while the release hold is on, nothing is sent to anyone", async () => {
  const { live, sentMail, sentSms } = sender({ releaseHold: true });
  assert.deepEqual(await live.send({ channel: "sms", to: "+61499999999", text: "hi", key: "a" }), { ok: false, code: "REJECTED" });
  assert.deepEqual(await live.send({ channel: "email", to: "someone@customer.com", text: "hi", key: "b" }), { ok: false, code: "REJECTED" });
  assert.deepEqual(await live.send({ channel: "sms", to: "+61412345678", text: "hi", key: "c" }), { ok: false, code: "REJECTED" });
  assert.deepEqual(await live.send({ channel: "email", to: "test@example.com", text: "hi", key: "d" }), { ok: false, code: "REJECTED" });
  assert.equal(sentMail.length + sentSms.length, 0);
});

test("a send that may or may not have gone is UNKNOWN, a refusal is REJECTED, a missing setup is UNAVAILABLE", async () => {
  const network = sender({}, { mailer: async () => ({ status: "failed", code: "EMAIL_UNREACHABLE" }) });
  assert.deepEqual(await network.live.send({ channel: "email", to: "test@example.com", text: "hi", key: "n1" }), { ok: false, code: "UNKNOWN" });
  const refused = sender({}, { mailer: async () => ({ status: "failed", code: "EMAIL_HTTP_400" }) });
  assert.deepEqual(await refused.live.send({ channel: "email", to: "test@example.com", text: "hi", key: "n2" }), { ok: false, code: "REJECTED" });
  const missing = sender({}, { mailer: async () => ({ status: "not_configured" }) });
  assert.deepEqual(await missing.live.send({ channel: "email", to: "test@example.com", text: "hi", key: "n3" }), { ok: false, code: "UNAVAILABLE" });
  const thrown = sender({}, { sms: async () => { throw new Error("socket hang up"); } });
  assert.deepEqual(await thrown.live.send({ channel: "sms", to: "+61412345678", text: "hi", key: "n4" }), { ok: false, code: "UNKNOWN" });
  const gateway = sender({}, { sms: async () => { throw new SmsServiceError(502, "TextBee send failed"); } });
  assert.deepEqual(await gateway.live.send({ channel: "sms", to: "+61412345678", text: "hi", key: "n5" }), { ok: false, code: "REJECTED" });
  const noEnv = sender({}, { sms: async () => { throw new SmsServiceError(500, "Missing TextBee outbound env"); } });
  assert.deepEqual(await noEnv.live.send({ channel: "sms", to: "+61412345678", text: "hi", key: "n6" }), { ok: false, code: "UNAVAILABLE" });
});

test("an unknown result is retried on the same key, because it was never confirmed", async () => {
  let attempts = 0;
  const { live } = sender({}, { mailer: async () => (++attempts === 1 ? { status: "failed", code: "EMAIL_UNREACHABLE" } : { status: "accepted" }) });
  assert.deepEqual(await live.send({ channel: "email", to: "test@example.com", text: "hi", key: "r1" }), { ok: false, code: "UNKNOWN" });
  assert.deepEqual(await live.send({ channel: "email", to: "test@example.com", text: "hi", key: "r1" }), { ok: true });
});

test("bad destinations and empty or very long text are rejected before anything is sent", async () => {
  const { live, sentMail, sentSms } = sender();
  assert.deepEqual(await live.send({ channel: "email", to: "not an address", text: "hi", key: "b1" }), { ok: false, code: "REJECTED" });
  assert.deepEqual(await live.send({ channel: "sms", to: "12", text: "hi", key: "b2" }), { ok: false, code: "REJECTED" });
  assert.deepEqual(await live.send({ channel: "sms", to: "+61412345678", text: "   ", key: "b3" }), { ok: false, code: "REJECTED" });
  assert.deepEqual(await live.send({ channel: "sms", to: "+61412345678", text: "x".repeat(1001), key: "b4" }), { ok: false, code: "REJECTED" });
  assert.equal(sentMail.length + sentSms.length, 0);
});

// ---- The internal calendar through the real Sales service: Tinara offers, holds and books a staff-made time -----------

test("Tinara offers, holds and books a time staff added, and the booking is the slot's booking", async () => {
  const memory = createMemorySlotStore();
  const fx = salesFixture({ calendarProvider: "internal" }, undefined, {
    calendar: createInternalCalendar({ store: memory.store, tenantId: () => TENANT, holdMinutes: () => 10, now: () => fx.now() }),
  });
  const admin = createDemoSlotsAdmin({ store: memory.store, tenantId: () => TENANT, now: () => fx.now(), newId: () => "staff-slot-1" });
  // The fixture's "now" is Monday 7 Dec 2026, 11:10 Sydney. Tuesday 10:00 Sydney is inside the pilot hours; 21:00 is not.
  await admin.create({ startsAt: ["2026-12-07T23:00:00.000Z"], durationMinutes: 30 }, { type: "human", id: "trade:staff" });
  const dialled = await dialledCall(fx);
  const scope = verifyScopeToken(dialled.scopeToken, fx.config().scopeSecret!, fx.now());
  const run = (name: keyof typeof salesToolSchemas, args: unknown = {}) => fx.service.runTool(name, scope, args);

  const offered = await run("offer_demo_slots");
  assert.equal(offered.status, "FOUND");
  assert.deepEqual((offered.slots as { slotId: string }[]).map(slot => slot.slotId), ["staff-slot-1"]);
  assert.equal((await run("hold_demo_slot", { slotId: "staff-slot-1" })).status, "CONFIRMED");
  assert.equal(memory.slots.get("staff-slot-1")!.state, "held");
  const booked = await run("confirm_demo_booking", { contactAgreed: true });
  assert.equal(booked.status, "CONFIRMED");
  assert.equal(memory.slots.get("staff-slot-1")!.state, "booked");
  assert.match(memory.slots.get("staff-slot-1")!.bookingRef ?? "", /^internal:/);
  // Once booked, no other call is offered that time.
  const next = await calendarOffers(memory, fx.now());
  assert.deepEqual(next, []);
});

async function calendarOffers(memory: ReturnType<typeof createMemorySlotStore>, now: Date) {
  return (await memory.store.listOffered(TENANT, { from: now.toISOString(), to: "2026-12-30T00:00:00.000Z", now: now.toISOString(), limit: 10 })).map(slot => slot.id);
}

// ---- The staff API for demo times --------------------------------------------------------------------------------------

const authorize: TradeSalesAuthorizer = async req => {
  const token = req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return { ok: false, status: 401, error: "Sign in" };
  if (token !== "admin") return { ok: false, status: 403, error: "Super admins only" };
  return { ok: true, actor: { uid: "admin-uid" } };
};

async function slotsApi() {
  const fx = salesFixture();
  const memory = createMemorySlotStore();
  const slots = createDemoSlotsAdmin({ store: memory.store, tenantId: () => TENANT, now: () => fx.now(), newId: (() => { let n = 0; return () => `slot-${++n}`; })() });
  const app = express();
  app.use(express.json());
  app.use("/api/sales/trade", createTradeSalesRouter({ service: fx.service, authorize, config: fx.config, slots }));
  const server = await listen(app);
  const request = async (method: string, path: string, body?: unknown, token: string | null = "admin") => {
    const response = await fetch(`${server.url}/api/sales/trade${path}`, {
      method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  return { fx, memory, request, close: server.close };
}

test("only Trade super admins can list, add and cancel demo times", async () => {
  const { request, close } = await slotsApi();
  try {
    assert.equal((await request("GET", "/demo-slots", undefined, null)).status, 401);
    assert.equal((await request("GET", "/demo-slots", undefined, "staff")).status, 403);
    assert.equal((await request("POST", "/demo-slots", { startsAt: ["2026-12-08T23:00:00.000Z"] }, "staff")).status, 403);
    assert.equal((await request("DELETE", "/demo-slots/slot-1", undefined, "staff")).status, 403);
    assert.equal((await request("GET", "/demo-slots")).status, 200);
  } finally { await close(); }
});

test("adding demo times: past, too-soon, too-far and repeated times are skipped, and a length is applied", async () => {
  const { fx, request, close } = await slotsApi();
  try {
    const now = fx.now().getTime();
    const iso = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
    const result = await request("POST", "/demo-slots", { startsAt: [iso(24), iso(24), iso(-5), iso(0.5), iso(24 * 200), iso(48)], durationMinutes: 45 });
    assert.equal(result.status, 201);
    assert.equal(result.body.created.length, 2);
    assert.equal(result.body.skipped, 3);
    const first = result.body.created[0];
    assert.equal(new Date(first.endsAt).getTime() - new Date(first.startsAt).getTime(), 45 * 60_000);
    assert.equal((await request("POST", "/demo-slots", { startsAt: [iso(24)] })).body.skipped, 1);
    const listed = await request("GET", "/demo-slots");
    assert.equal(listed.body.slots.length, 2);
  } finally { await close(); }
});

test("bad input is refused: no times, too many, a bad length, or unknown fields", async () => {
  const { request, close } = await slotsApi();
  try {
    assert.equal((await request("POST", "/demo-slots", { startsAt: [] })).status, 400);
    assert.equal((await request("POST", "/demo-slots", { startsAt: Array.from({ length: 21 }, () => "2026-12-09T00:00:00.000Z") })).status, 400);
    assert.equal((await request("POST", "/demo-slots", { startsAt: ["2026-12-09T00:00:00.000Z"], durationMinutes: 5 })).status, 400);
    assert.equal((await request("POST", "/demo-slots", { startsAt: ["not a date"] })).status, 400);
    assert.equal((await request("POST", "/demo-slots", { startsAt: ["2026-12-09T00:00:00.000Z"], state: "booked" })).status, 400);
  } finally { await close(); }
});

test("cancelling frees an open time and refuses a booked one", async () => {
  const { fx, memory, request, close } = await slotsApi();
  try {
    const at = (hours: number) => new Date(fx.now().getTime() + hours * 3_600_000).toISOString();
    await request("POST", "/demo-slots", { startsAt: [at(24), at(48)] });
    assert.equal((await request("DELETE", "/demo-slots/slot-1")).status, 200);
    assert.equal((await request("DELETE", "/demo-slots/slot-1")).status, 409);
    const calendar = createInternalCalendar({ store: memory.store, tenantId: () => TENANT, holdMinutes: () => 10, now: () => fx.now() });
    await calendar.hold({ slotId: "slot-2", key: "call-1" });
    await calendar.confirm({ holdId: "slot-2", key: "call-1" });
    assert.equal((await request("DELETE", "/demo-slots/slot-2")).status, 409);
    assert.equal((await request("DELETE", "/demo-slots/missing")).status, 409);
    const listed = await request("GET", "/demo-slots");
    assert.deepEqual(listed.body.slots.map((slot: { state: string }) => slot.state), ["booked"]);
  } finally { await close(); }
});

// ---- The link opens the screen that matches what the person said ------------------------------------------------------

async function linkFor(route: unknown, verified: string[]) {
  const sent: { text: string }[] = [];
  const fx = salesFixture({ verifiedRoutes: new Set(verified) as never }, undefined, { messageSender: { async send(input) { sent.push(input); return { ok: true }; } } });
  const dialled = await dialledCall(fx);
  const scope = verifyScopeToken(dialled.scopeToken, fx.config().scopeSecret!, fx.now());
  const result = await fx.service.runTool("send_demo_link", scope, { channel: "email", contactAgreed: true, ...(route === undefined ? {} : { route }) });
  return { result, url: sent[0] ? /https?:\/\/\S+/.exec(sent[0].text)?.[0] ?? null : null };
}

test("a demo link carries the route only when that route is verified, and never an unknown one", async () => {
  const verified = await linkFor("inbox_overload", ["inbox_overload"]);
  assert.equal(verified.result.status, "CONFIRMED");
  assert.equal(new URL(verified.url!).searchParams.get("r"), "inbox_overload");
  assert.ok(new URL(verified.url!).searchParams.get("t")?.startsWith("sdl1."));
  // A route with no working screen is not put in the link, so the page opens at its start instead.
  assert.equal(new URL((await linkFor("rescheduling", ["inbox_overload"])).url!).searchParams.get("r"), null);
  assert.equal(new URL((await linkFor(undefined, ["inbox_overload"])).url!).searchParams.get("r"), null);
  // Anything that is not one of the ten route ids is refused before a link is made.
  assert.equal((await linkFor("../../etc", ["inbox_overload"])).result.code, "INVALID_ARGUMENTS");
});

test("an unconfirmed text is asked about again with the same key, so it is never sent twice", async () => {
  const keys: (string | undefined)[] = [];
  const flaky = sender({}, { sms: async input => { keys.push((input as { idempotencyKey?: string }).idempotencyKey); if (keys.length === 1) throw new Error("socket hang up"); return {}; } });
  assert.deepEqual(await flaky.live.send({ channel: "sms", to: "+61412345678", text: "hi", key: "demo_link:c9:sms" }), { ok: true });
  assert.deepEqual(keys, ["demo_link:c9:sms", "demo_link:c9:sms"]);
  for (const status of [409, 503]) {
    let tries = 0;
    const down = sender({}, { sms: async () => { tries++; throw new SmsServiceError(502, "TextBee send failed", status); } });
    assert.deepEqual(await down.live.send({ channel: "sms", to: "+61412345678", text: "hi", key: `s${status}` }), { ok: false, code: "UNKNOWN" });
    assert.equal(tries, 2);
  }
});
