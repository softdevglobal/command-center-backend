import type { CalendarResult, DemoCalendar, DemoSlot } from "../../src/modules/sales/demo-calendar.js";

/** An in-memory calendar with the real contract: holds are keyed, a taken slot is refused, confirming twice books once. */
export function fakeCalendar(slots: DemoSlot[]) {
  const holds = new Map<string, { slotId: string; key: string; released: boolean; booked: boolean }>();
  const state = { failNext: null as null | "UNAVAILABLE" | "UNKNOWN", releases: [] as string[] };
  const fail = <T>(): CalendarResult<T> | null => {
    if (!state.failNext) return null;
    const code = state.failNext;
    state.failNext = null;
    return { ok: false, code, message: "forced failure" };
  };
  const slotOf = (id: string) => slots.find(slot => slot.slotId === id)!;
  const calendar: DemoCalendar = {
    name: "fake",
    async listSlots() { return fail() ?? { ok: true, value: slots.filter(slot => ![...holds.values()].some(hold => hold.slotId === slot.slotId && !hold.released)) }; },
    async hold({ slotId, key }) {
      const failed = fail<{ holdId: string; slot: DemoSlot }>();
      if (failed) return failed;
      if (!slots.some(slot => slot.slotId === slotId)) return { ok: false, code: "NOT_FOUND", message: "no such slot" };
      const existing = [...holds.entries()].find(([, hold]) => hold.slotId === slotId && !hold.released);
      if (existing) return existing[1].key === key ? { ok: true, value: { holdId: existing[0], slot: slotOf(slotId) } } : { ok: false, code: "SLOT_TAKEN", message: "taken" };
      const holdId = `hold-${holds.size + 1}`;
      holds.set(holdId, { slotId, key, released: false, booked: false });
      return { ok: true, value: { holdId, slot: slotOf(slotId) } };
    },
    async confirm({ holdId }) {
      const failed = fail<{ bookingRef: string; slot: DemoSlot }>();
      if (failed) return failed;
      const hold = holds.get(holdId);
      if (!hold || hold.released) return { ok: false, code: "NOT_FOUND", message: "no hold" };
      hold.booked = true;
      return { ok: true, value: { bookingRef: `booking-${holdId}`, slot: slotOf(hold.slotId) } };
    },
    async release({ holdId }) {
      const failed = fail<null>();
      if (failed) return failed;
      const hold = holds.get(holdId);
      if (hold && !hold.booked) hold.released = true;
      state.releases.push(holdId);
      return { ok: true, value: null };
    },
  };
  return { calendar, holds, state };
}
