import assert from "node:assert/strict";
import { generateKeyPairSync, createHash } from "node:crypto";
import test from "node:test";

import { createEventCalendar, demoGridFromEnv, gridSlots, zonedInstant, type CalendarEvent, type DemoGrid, type EventStore, type NewEvent } from "../src/modules/sales/event-calendar.js";
import { createGoogleCalendar, googleConfigFromEnv } from "../src/modules/sales/google-calendar.js";
import { createMicrosoftCalendar, microsoftConfigFromEnv } from "../src/modules/sales/microsoft-calendar.js";

const NOW = new Date("2030-01-07T00:00:00.000Z"); // a Monday
const grid: DemoGrid = { timeZone: "UTC", days: [1, 2, 3, 4, 5], startMinute: 600, endMinute: 720, durationMinutes: 30, leadHours: 1 };

// ---- the grid ---------------------------------------------------------------------------------------------------------

test("grid: working days and hours only, after the lead time, earliest first", () => {
  const slots = gridSlots(grid, NOW, new Date("2030-01-14T00:00:00.000Z"), NOW);
  assert.equal(slots.length, 5 * 4);
  assert.equal(slots[0]!.startsAt, "2030-01-07T10:00:00.000Z");
  assert.ok(slots.every(slot => ![0, 6].includes(new Date(slot.startsAt).getUTCDay())));
  const late = gridSlots({ ...grid, leadHours: 11 }, NOW, new Date("2030-01-08T00:00:00.000Z"), NOW);
  assert.equal(late[0]!.startsAt, "2030-01-07T11:00:00.000Z");
});

test("grid: a Sydney wall-clock time is the right instant in summer and winter", () => {
  assert.equal(new Date(zonedInstant(2030, 1, 7, 600, "Australia/Sydney")).toISOString(), "2030-01-06T23:00:00.000Z"); // UTC+11
  assert.equal(new Date(zonedInstant(2030, 7, 8, 600, "Australia/Sydney")).toISOString(), "2030-07-08T00:00:00.000Z"); // UTC+10
});

test("grid from env: bad values fall back to safe ones", () => {
  const fallback = demoGridFromEnv({ AI_SALES_DEMO_TZ: "Not/AZone", AI_SALES_DEMO_DAYS: "x", AI_SALES_DEMO_MINUTES: "3" } as NodeJS.ProcessEnv);
  assert.equal(fallback.timeZone, "Australia/Sydney");
  assert.deepEqual(fallback.days, [1, 2, 3, 4, 5]);
  assert.equal(fallback.durationMinutes, 30);
});

// ---- the shared engine, over an in-memory store ---------------------------------------------------------------------

function memoryStore(others: { startsAt: string; endsAt: string }[] = []) {
  const events = new Map<string, CalendarEvent & { version: number }>();
  let counter = 0;
  const strip = (event: CalendarEvent & { version: number }): CalendarEvent => ({ ...event, etag: String(event.version) });
  const store: EventStore & { events: typeof events; failNext: boolean } = {
    events, failNext: false,
    async list(from, to) {
      if (store.failNext) { store.failNext = false; throw new Error("down"); }
      const real = others.map((other, index) => ({ id: `other-${index}`, ...other, own: false, state: null, keyHash: null, heldUntil: null, etag: null }));
      return [...real, ...[...events.values()].map(strip)].filter(event => event.startsAt < to && event.endsAt > from);
    },
    async create(event: NewEvent) {
      if ([...events.values()].some(existing => existing.startsAt === event.startsAt)) return null;
      const made = { id: `own-${++counter}`, startsAt: event.startsAt, endsAt: event.endsAt, own: true, state: event.state, keyHash: event.keyHash, heldUntil: event.heldUntil, etag: null, version: 1 };
      events.set(made.id, made);
      return strip(made);
    },
    async update(event, change) {
      const current = events.get(event.id);
      if (!current || String(current.version) !== event.etag) return null;
      Object.assign(current, change, { version: current.version + 1 });
      return strip(current);
    },
    async remove(event) { events.delete(event.id); },
  };
  return store;
}
const engine = (store: EventStore, clock: { now: Date }) => createEventCalendar({ name: "test", store, grid: () => grid, holdMinutes: () => 10, now: () => clock.now });

test("engine: lists open slots and hides real events and live holds", async () => {
  const clock = { now: NOW };
  const store = memoryStore([{ startsAt: "2030-01-07T10:00:00.000Z", endsAt: "2030-01-07T11:00:00.000Z" }]);
  const calendar = engine(store, clock);
  const listed = await calendar.listSlots({ from: NOW.toISOString(), to: "2030-01-08T00:00:00.000Z", limit: 10 });
  assert.ok(listed.ok);
  assert.deepEqual(listed.value.map(slot => slot.startsAt), ["2030-01-07T11:00:00.000Z", "2030-01-07T11:30:00.000Z"]);
  const held = await calendar.hold({ slotId: listed.value[0]!.slotId, key: "call-1" });
  assert.ok(held.ok);
  const after = await calendar.listSlots({ from: NOW.toISOString(), to: "2030-01-08T00:00:00.000Z", limit: 10 });
  assert.ok(after.ok);
  assert.deepEqual(after.value.map(slot => slot.startsAt), ["2030-01-07T11:30:00.000Z"]);
});

test("engine: hold and confirm are idempotent for the same key; another key is refused", async () => {
  const clock = { now: NOW }, store = memoryStore(), calendar = engine(store, clock);
  const slotId = (await calendar.listSlots({ from: NOW.toISOString(), to: "2030-01-08T00:00:00.000Z", limit: 1 }) as { ok: true; value: { slotId: string }[] }).value[0]!.slotId;
  const first = await calendar.hold({ slotId, key: "a" }), again = await calendar.hold({ slotId, key: "a" });
  assert.ok(first.ok && again.ok);
  assert.equal(store.events.size, 1);
  const other = await calendar.hold({ slotId, key: "b" });
  assert.ok(!other.ok && other.code === "SLOT_TAKEN");
  const stranger = await calendar.confirm({ holdId: slotId, key: "b" });
  assert.ok(!stranger.ok && stranger.code === "SLOT_TAKEN");
  const booked = await calendar.confirm({ holdId: slotId, key: "a" }), twice = await calendar.confirm({ holdId: slotId, key: "a" });
  assert.ok(booked.ok && twice.ok);
  assert.equal(booked.value.bookingRef, twice.value.bookingRef);
  const afterBooking = await calendar.hold({ slotId, key: "b" });
  assert.ok(!afterBooking.ok && afterBooking.code === "SLOT_TAKEN");
});

test("engine: an expired hold cannot be confirmed and can be taken by someone else", async () => {
  const clock = { now: NOW }, store = memoryStore(), calendar = engine(store, clock);
  const slotId = "t" + Math.floor(Date.parse("2030-01-07T10:00:00.000Z") / 1000);
  assert.ok((await calendar.hold({ slotId, key: "a" })).ok);
  clock.now = new Date(NOW.getTime() + 11 * 60_000);
  const late = await calendar.confirm({ holdId: slotId, key: "a" });
  assert.ok(!late.ok && late.code === "SLOT_TAKEN");
  assert.ok((await calendar.hold({ slotId, key: "b" })).ok);
  const first = await calendar.confirm({ holdId: slotId, key: "a" });
  assert.ok(!first.ok);
  assert.ok((await calendar.confirm({ holdId: slotId, key: "b" })).ok);
});

test("engine: a time that is not on the grid, or is in the past, cannot be held", async () => {
  const clock = { now: NOW }, calendar = engine(memoryStore(), clock);
  const offGrid = await calendar.hold({ slotId: "t" + Math.floor(Date.parse("2030-01-07T10:07:00.000Z") / 1000), key: "a" });
  assert.ok(!offGrid.ok && offGrid.code === "NOT_FOUND");
  const weekend = await calendar.hold({ slotId: "t" + Math.floor(Date.parse("2030-01-12T10:00:00.000Z") / 1000), key: "a" });
  assert.ok(!weekend.ok && weekend.code === "NOT_FOUND");
  const junk = await calendar.hold({ slotId: "nonsense", key: "a" });
  assert.ok(!junk.ok && junk.code === "NOT_FOUND");
  clock.now = new Date("2030-01-07T10:15:00.000Z");
  const past = await calendar.hold({ slotId: "t" + Math.floor(Date.parse("2030-01-07T10:00:00.000Z") / 1000), key: "a" });
  assert.ok(!past.ok);
});

test("engine: a held time that a real event now covers is refused", async () => {
  const clock = { now: NOW }, store = memoryStore([{ startsAt: "2030-01-07T10:15:00.000Z", endsAt: "2030-01-07T10:45:00.000Z" }]), calendar = engine(store, clock);
  const refused = await calendar.hold({ slotId: "t" + Math.floor(Date.parse("2030-01-07T10:00:00.000Z") / 1000), key: "a" });
  assert.ok(!refused.ok && refused.code === "SLOT_TAKEN");
  assert.equal(store.events.size, 0);
});

test("engine: release frees a hold, leaves a booking alone and is safe to repeat", async () => {
  const clock = { now: NOW }, store = memoryStore(), calendar = engine(store, clock);
  const a = "t" + Math.floor(Date.parse("2030-01-07T10:00:00.000Z") / 1000), b = "t" + Math.floor(Date.parse("2030-01-07T10:30:00.000Z") / 1000);
  await calendar.hold({ slotId: a, key: "a" }); await calendar.hold({ slotId: b, key: "b" }); await calendar.confirm({ holdId: b, key: "b" });
  assert.ok((await calendar.release({ holdId: a })).ok && (await calendar.release({ holdId: a })).ok);
  assert.ok((await calendar.release({ holdId: b })).ok);
  assert.equal(store.events.size, 1);
  assert.ok((await calendar.hold({ slotId: a, key: "c" })).ok);
});

test("engine: when the provider fails, listing says unavailable and writes say unknown", async () => {
  const clock = { now: NOW }, store = memoryStore(), calendar = engine(store, clock);
  store.failNext = true;
  const listed = await calendar.listSlots({ from: NOW.toISOString(), to: "2030-01-08T00:00:00.000Z", limit: 3 });
  assert.ok(!listed.ok && listed.code === "UNAVAILABLE");
  store.failNext = true;
  const held = await calendar.hold({ slotId: "t" + Math.floor(Date.parse("2030-01-07T10:00:00.000Z") / 1000), key: "a" });
  assert.ok(!held.ok && held.code === "UNKNOWN");
});

test("engine: gives way when an earlier hold appears on the same time after ours", async () => {
  const clock = { now: NOW }, store = memoryStore();
  const real = store.list.bind(store);
  let injected = false;
  store.list = async (from, to) => {
    const events = await real(from, to);
    if (events.some(event => event.own) && !injected) {
      injected = true;
      return [...events, { id: "own-0", startsAt: "2030-01-07T10:00:00.000Z", endsAt: "2030-01-07T10:30:00.000Z", own: true, state: "held", keyHash: "someone", heldUntil: "2030-01-07T00:10:00.000Z", etag: null }];
    }
    return events;
  };
  const refused = await engine(store, clock).hold({ slotId: "t" + Math.floor(Date.parse("2030-01-07T10:00:00.000Z") / 1000), key: "a" });
  assert.ok(!refused.ok && refused.code === "SLOT_TAKEN");
  assert.equal(store.events.size, 0);
});

// ---- the Google adapter over a fake Google ------------------------------------------------------------------------

type Json = Record<string, unknown>;
const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function fakeGoogle() {
  const items = new Map<string, Json & { id: string; etag: string; status: string }>();
  const log: string[] = [];
  let version = 0;
  const fetch = async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET", headers = (init.headers ?? {}) as Record<string, string>;
    const parsed = new URL(url);
    log.push(`${method} ${parsed.pathname}`);
    if (parsed.hostname === "oauth2.googleapis.com") {
      const assertion = new URLSearchParams(String(init.body)).get("assertion") ?? "";
      assert.equal(assertion.split(".").length, 3);
      return json(200, { access_token: "g-token", expires_in: 3600 });
    }
    assert.equal(headers.authorization, "Bearer g-token");
    const id = parsed.pathname.split("/events/")[1];
    if (method === "GET" && !id) {
      const min = parsed.searchParams.get("timeMin")!, max = parsed.searchParams.get("timeMax")!;
      return json(200, { items: [...items.values()].filter(item => item.status !== "cancelled" && (item.start as Json).dateTime as string < max && (item.end as Json).dateTime as string > min) });
    }
    if (method === "POST") {
      const body = JSON.parse(String(init.body)) as Json & { id: string };
      if (items.has(body.id)) return json(409, {});
      const made = { ...body, etag: `"${++version}"`, status: body.status as string };
      items.set(body.id, made);
      return json(200, made);
    }
    const current = items.get(id!);
    if (!current) return json(404, {});
    if (method === "GET") return json(200, current);
    if (method === "PATCH") {
      if (headers["if-match"] && headers["if-match"] !== current.etag) return json(412, {});
      Object.assign(current, JSON.parse(String(init.body)), { etag: `"${++version}"` });
      return json(200, current);
    }
    if (method === "DELETE") { current.status = "cancelled"; return json(204, null); }
    return json(400, {});
  };
  return { fetch, items, log };
}

function setGridEnv() {
  Object.assign(process.env, { AI_SALES_DEMO_TZ: "UTC", AI_SALES_DEMO_DAYS: "1,2,3,4,5", AI_SALES_DEMO_HOURS: "10-12", AI_SALES_DEMO_MINUTES: "30", AI_SALES_DEMO_LEAD_HOURS: "1" });
}
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });

test("google: reads config only when all three settings are present", () => {
  assert.equal(googleConfigFromEnv({ GOOGLE_CALENDAR_ID: "c" } as NodeJS.ProcessEnv), null);
  assert.deepEqual(googleConfigFromEnv({ GOOGLE_CALENDAR_ID: "c", GOOGLE_SERVICE_ACCOUNT_EMAIL: "e@x", GOOGLE_SERVICE_ACCOUNT_KEY: "a\\nb" } as NodeJS.ProcessEnv), { calendarId: "c", clientEmail: "e@x", privateKey: "a\nb" });
});

test("google: list, hold, confirm, release and a re-hold after release, all through the fake API", async () => {
  setGridEnv();
  const google = fakeGoogle();
  const calendar = createGoogleCalendar({ calendarId: "demo@group.calendar.google.com", clientEmail: "svc@x.iam", privateKey }, { fetch: google.fetch, now: () => NOW, holdMinutes: () => 10 });
  assert.equal(calendar.name, "google");
  const listed = await calendar.listSlots({ from: NOW.toISOString(), to: "2030-01-08T00:00:00.000Z", limit: 2 });
  assert.ok(listed.ok);
  assert.equal(listed.value.length, 2);
  const slotId = listed.value[0]!.slotId;
  const held = await calendar.hold({ slotId, key: "call-1" });
  assert.ok(held.ok);
  assert.equal(google.items.size, 1);
  const rival = await calendar.hold({ slotId, key: "call-2" });
  assert.ok(!rival.ok && rival.code === "SLOT_TAKEN");
  const booked = await calendar.confirm({ holdId: slotId, key: "call-1" });
  assert.ok(booked.ok);
  assert.equal([...google.items.values()][0]!.status, "confirmed");

  const second = listed.value[1]!.slotId;
  assert.ok((await calendar.hold({ slotId: second, key: "call-3" })).ok);
  assert.ok((await calendar.release({ holdId: second })).ok);
  assert.ok((await calendar.hold({ slotId: second, key: "call-4" })).ok); // revives the deleted event id
  assert.ok((await calendar.confirm({ holdId: second, key: "call-4" })).ok);
  assert.ok(google.log.every(line => !line.includes("/calendars/other")));
});

test("google: a real event from the owner's own life blocks the time", async () => {
  setGridEnv();
  const google = fakeGoogle();
  google.items.set("busy", { id: "busy", etag: '"0"', status: "confirmed", start: { dateTime: "2030-01-07T10:00:00Z" }, end: { dateTime: "2030-01-07T10:30:00Z" } });
  const calendar = createGoogleCalendar({ calendarId: "c", clientEmail: "svc@x.iam", privateKey }, { fetch: google.fetch, now: () => NOW, holdMinutes: () => 10 });
  const listed = await calendar.listSlots({ from: NOW.toISOString(), to: "2030-01-08T00:00:00.000Z", limit: 1 });
  assert.ok(listed.ok);
  assert.equal(listed.value[0]!.startsAt, "2030-01-07T10:30:00.000Z");
});

test("google: a sign-in failure is reported as unavailable, never as an empty success", async () => {
  setGridEnv();
  const calendar = createGoogleCalendar({ calendarId: "c", clientEmail: "svc@x.iam", privateKey }, { fetch: async () => json(401, {}), now: () => NOW, holdMinutes: () => 10 });
  const listed = await calendar.listSlots({ from: NOW.toISOString(), to: "2030-01-08T00:00:00.000Z", limit: 3 });
  assert.ok(!listed.ok && listed.code === "UNAVAILABLE");
});

// ---- the Microsoft adapter over a fake Graph ----------------------------------------------------------------------

function fakeGraph() {
  const items = new Map<string, Json & { id: string; "@odata.etag": string }>();
  let version = 0, counter = 0;
  const fetch = async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET", headers = (init.headers ?? {}) as Record<string, string>;
    const parsed = new URL(url);
    if (parsed.hostname === "login.microsoftonline.com") {
      const form = new URLSearchParams(String(init.body));
      assert.equal(form.get("grant_type"), "client_credentials");
      return json(200, { access_token: "m-token", expires_in: 3600 });
    }
    assert.equal(headers.authorization, "Bearer m-token");
    assert.equal(headers.prefer, 'outlook.timezone="UTC"');
    const id = decodeURIComponent(parsed.pathname.split("/events/")[1] ?? "");
    if (method === "GET") {
      const min = parsed.searchParams.get("startDateTime")!, max = parsed.searchParams.get("endDateTime")!;
      return json(200, { value: [...items.values()].filter(item => `${(item.start as Json).dateTime}Z` < max.replace(".000Z", ".0000000Z") || true).filter(item => new Date(`${(item.start as Json).dateTime}Z`) < new Date(max) && new Date(`${(item.end as Json).dateTime}Z`) > new Date(min)) });
    }
    if (method === "POST") {
      const body = JSON.parse(String(init.body)) as Json;
      const made = { ...body, id: `AAMk${++counter}`, "@odata.etag": `W/"${++version}"` };
      items.set(made.id, made);
      return json(201, made);
    }
    const current = items.get(id);
    if (!current) return json(404, {});
    if (method === "PATCH") {
      if (headers["if-match"] && headers["if-match"] !== current["@odata.etag"]) return json(412, {});
      Object.assign(current, JSON.parse(String(init.body)), { "@odata.etag": `W/"${++version}"` });
      return json(200, current);
    }
    if (method === "DELETE") { items.delete(id); return json(204, null); }
    return json(400, {});
  };
  return { fetch, items };
}

test("microsoft: reads config only when all four settings are present", () => {
  assert.equal(microsoftConfigFromEnv({ MS_TENANT_ID: "t", MS_CLIENT_ID: "c", MS_CLIENT_SECRET: "s" } as NodeJS.ProcessEnv), null);
  assert.ok(microsoftConfigFromEnv({ MS_TENANT_ID: "t", MS_CLIENT_ID: "c", MS_CLIENT_SECRET: "s", MS_CALENDAR_USER: "demo@x.com" } as NodeJS.ProcessEnv));
});

test("microsoft: list, hold, confirm, release through the fake Graph, with the booking marked busy", async () => {
  setGridEnv();
  const graph = fakeGraph();
  const calendar = createMicrosoftCalendar({ tenantId: "t", clientId: "c", clientSecret: "s", user: "demo@x.com" }, { fetch: graph.fetch, now: () => NOW, holdMinutes: () => 10 });
  assert.equal(calendar.name, "microsoft");
  const listed = await calendar.listSlots({ from: NOW.toISOString(), to: "2030-01-08T00:00:00.000Z", limit: 2 });
  assert.ok(listed.ok && listed.value.length === 2);
  const slotId = listed.value[0]!.slotId;
  assert.ok((await calendar.hold({ slotId, key: "call-1" })).ok);
  assert.ok((await calendar.hold({ slotId, key: "call-1" })).ok); // same key: same hold
  assert.equal(graph.items.size, 1);
  const rival = await calendar.hold({ slotId, key: "call-2" });
  assert.ok(!rival.ok && rival.code === "SLOT_TAKEN");
  const booked = await calendar.confirm({ holdId: slotId, key: "call-1" });
  assert.ok(booked.ok);
  const stored = [...graph.items.values()][0]!;
  assert.equal(stored.showAs, "busy");
  assert.ok((stored.categories as string[]).includes("state:booked"));
  const second = listed.value[1]!.slotId;
  assert.ok((await calendar.hold({ slotId: second, key: "call-3" })).ok);
  assert.ok((await calendar.release({ holdId: second })).ok);
  assert.equal(graph.items.size, 1);
});

test("microsoft: a sign-in failure is unavailable", async () => {
  setGridEnv();
  const calendar = createMicrosoftCalendar({ tenantId: "t", clientId: "c", clientSecret: "s", user: "u@x.com" }, { fetch: async () => json(401, {}), now: () => NOW, holdMinutes: () => 10 });
  const listed = await calendar.listSlots({ from: NOW.toISOString(), to: "2030-01-08T00:00:00.000Z", limit: 3 });
  assert.ok(!listed.ok && listed.code === "UNAVAILABLE");
});

test("providers never put the caller's key or contact in the calendar", async () => {
  setGridEnv();
  const google = fakeGoogle();
  const calendar = createGoogleCalendar({ calendarId: "c", clientEmail: "svc@x.iam", privateKey }, { fetch: google.fetch, now: () => NOW, holdMinutes: () => 10 });
  const slotId = "t" + Math.floor(Date.parse("2030-01-07T10:00:00.000Z") / 1000);
  await calendar.hold({ slotId, key: "call:+61359111402:jo@example.com" });
  const stored = JSON.stringify([...google.items.values()]);
  assert.ok(!stored.includes("61359111402") && !stored.includes("jo@example.com"));
  assert.ok(stored.includes(createHash("sha256").update("tinara-demo-key:call:+61359111402:jo@example.com").digest("hex").slice(0, 16)));
});
