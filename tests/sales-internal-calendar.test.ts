import assert from "node:assert/strict";
import test from "node:test";
import { createInternalCalendar, type SlotRecord } from "../src/modules/sales/internal-calendar.js";
import { createMemorySlotStore } from "./helpers/memory-slot-store.js";

const TENANT = "tenant-1";
const NOW = new Date("2026-12-07T01:00:00.000Z");

function slot(id: string, startsAt: string, state: SlotRecord["state"] = "open"): SlotRecord {
  const start = new Date(startsAt);
  return {
    id, tenantId: TENANT, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 30 * 60_000).toISOString(), state,
    holdKey: null, heldUntil: null, bookingRef: null, createdBy: "trade:staff", createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  };
}

function setup() {
  const memory = createMemorySlotStore();
  const clock = { now: new Date(NOW) };
  let ids = 0;
  const calendar = createInternalCalendar({ store: memory.store, tenantId: () => TENANT, holdMinutes: () => 10, now: () => clock.now, newId: () => `b${++ids}` });
  return { ...memory, calendar, clock };
}

test("the internal calendar offers open times earliest first and never a past or cancelled one", async () => {
  const { store, calendar } = setup();
  await store.insert(slot("late", "2026-12-09T03:00:00.000Z"));
  await store.insert(slot("early", "2026-12-08T03:00:00.000Z"));
  await store.insert(slot("gone", "2026-12-08T05:00:00.000Z", "cancelled"));
  const listed = await calendar.listSlots({ from: NOW.toISOString(), to: "2026-12-20T00:00:00.000Z", limit: 10 });
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.ok && listed.value.map(item => item.slotId), ["early", "late"]);
  assert.equal(calendar.name, "internal");
});

test("a hold is keyed: the same key gets the same hold, another key is told the time was just taken", async () => {
  const { store, calendar } = setup();
  await store.insert(slot("a", "2026-12-08T03:00:00.000Z"));
  const first = await calendar.hold({ slotId: "a", key: "call-1" });
  const again = await calendar.hold({ slotId: "a", key: "call-1" });
  assert.equal(first.ok && again.ok && first.value.holdId, again.ok && again.value.holdId);
  const other = await calendar.hold({ slotId: "a", key: "call-2" });
  assert.deepEqual(other.ok ? null : other.code, "SLOT_TAKEN");
  const missing = await calendar.hold({ slotId: "nope", key: "call-1" });
  assert.deepEqual(missing.ok ? null : missing.code, "NOT_FOUND");
});

test("two calls racing for one time: exactly one wins", async () => {
  const { store, calendar } = setup();
  await store.insert(slot("a", "2026-12-08T03:00:00.000Z"));
  const results = await Promise.all(Array.from({ length: 6 }, (_, index) => calendar.hold({ slotId: "a", key: `call-${index}` })));
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(results.filter(result => !result.ok && result.code === "SLOT_TAKEN").length, 5);
});

test("confirming books once, and confirming twice returns the same booking", async () => {
  const { store, calendar, slots } = setup();
  await store.insert(slot("a", "2026-12-08T03:00:00.000Z"));
  const held = await calendar.hold({ slotId: "a", key: "call-1" });
  assert.ok(held.ok);
  const first = await calendar.confirm({ holdId: held.value.holdId, key: "call-1" });
  const second = await calendar.confirm({ holdId: held.value.holdId, key: "call-1" });
  assert.ok(first.ok && second.ok);
  assert.equal(first.value.bookingRef, second.value.bookingRef);
  assert.equal(slots.get("a")!.state, "booked");
  // A different call cannot confirm it, and a booked time is no longer offered.
  const stranger = await calendar.confirm({ holdId: "a", key: "call-2" });
  assert.deepEqual(stranger.ok ? null : stranger.code, "NOT_FOUND");
  const listed = await calendar.listSlots({ from: NOW.toISOString(), to: "2026-12-20T00:00:00.000Z", limit: 10 });
  assert.deepEqual(listed.ok && listed.value, []);
});

test("a hold that has run out can be taken by another call and can no longer be confirmed", async () => {
  const { store, calendar, clock } = setup();
  await store.insert(slot("a", "2026-12-08T03:00:00.000Z"));
  const held = await calendar.hold({ slotId: "a", key: "call-1" });
  assert.ok(held.ok);
  clock.now = new Date(NOW.getTime() + 11 * 60_000);
  const offered = await calendar.listSlots({ from: clock.now.toISOString(), to: "2026-12-20T00:00:00.000Z", limit: 10 });
  assert.deepEqual(offered.ok && offered.value.map(item => item.slotId), ["a"]);
  const late = await calendar.confirm({ holdId: held.value.holdId, key: "call-1" });
  assert.deepEqual(late.ok ? null : late.code, "NOT_FOUND");
  const next = await calendar.hold({ slotId: "a", key: "call-2" });
  assert.equal(next.ok, true);
});

test("releasing opens a held time again, is safe to repeat, and never undoes a booking", async () => {
  const { store, calendar, slots } = setup();
  await store.insert(slot("a", "2026-12-08T03:00:00.000Z"));
  await store.insert(slot("b", "2026-12-08T04:00:00.000Z"));
  const heldA = await calendar.hold({ slotId: "a", key: "call-1" });
  assert.ok(heldA.ok);
  assert.equal((await calendar.release({ holdId: "a" })).ok, true);
  assert.equal((await calendar.release({ holdId: "a" })).ok, true);
  assert.equal(slots.get("a")!.state, "open");
  const heldB = await calendar.hold({ slotId: "b", key: "call-2" });
  assert.ok(heldB.ok);
  await calendar.confirm({ holdId: "b", key: "call-2" });
  await calendar.release({ holdId: "b" });
  assert.equal(slots.get("b")!.state, "booked");
});

test("a time in the past cannot be held, and no tenant means the calendar is unavailable", async () => {
  const { store, calendar } = setup();
  await store.insert(slot("old", "2026-12-06T03:00:00.000Z"));
  const past = await calendar.hold({ slotId: "old", key: "call-1" });
  assert.deepEqual(past.ok ? null : past.code, "SLOT_TAKEN");
  const noTenant = createInternalCalendar({ store, tenantId: () => null, holdMinutes: () => 10, now: () => NOW });
  const listed = await noTenant.listSlots({ from: NOW.toISOString(), to: "2026-12-20T00:00:00.000Z", limit: 5 });
  assert.deepEqual(listed.ok ? null : listed.code, "UNAVAILABLE");
});

test("a storage failure is reported as UNKNOWN, not as a clean answer", async () => {
  const { store } = setup();
  const broken = createInternalCalendar({
    store: { ...store, async tryHold() { throw new Error("db down"); } },
    tenantId: () => TENANT, holdMinutes: () => 10, now: () => NOW,
  });
  const held = await broken.hold({ slotId: "a", key: "call-1" });
  assert.deepEqual(held.ok ? null : held.code, "UNKNOWN");
});

test("staff cancel works on open and held times only", async () => {
  const { store, calendar } = setup();
  await store.insert(slot("a", "2026-12-08T03:00:00.000Z"));
  await store.insert(slot("b", "2026-12-08T04:00:00.000Z"));
  assert.ok(await store.tryCancel(TENANT, "a", NOW.toISOString()));
  assert.equal(await store.tryCancel(TENANT, "a", NOW.toISOString()), null);
  await calendar.hold({ slotId: "b", key: "call-1" });
  await calendar.confirm({ holdId: "b", key: "call-1" });
  assert.equal(await store.tryCancel(TENANT, "b", NOW.toISOString()), null);
});
