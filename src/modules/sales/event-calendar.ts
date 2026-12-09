import { createHash } from "node:crypto";

import type { CalendarResult, DemoCalendar, DemoSlot } from "./demo-calendar.js";

/**
 * A demo calendar built on someone else's calendar (Google or Microsoft 365). Demo times are not stored by Tinara: they are the
 * working-hours grid (for example Mon-Fri 10:00-16:00, 30 minutes) minus whatever is already on the calendar. A hold and a
 * booking are events Tinara creates on that calendar. The provider adapters only list, create, update and delete events; every
 * rule about holds, keys and expiry lives here so it is tested once.
 *
 * Atomicity comes from the provider: Google refuses a second event with the same id (so the id is derived from the slot), and
 * both providers refuse an update whose etag is stale. After creating a hold we look again and give way if another Tinara event
 * got there first, which covers a provider (Microsoft) that cannot refuse duplicates.
 */
export type DemoGrid = { timeZone: string; days: number[]; startMinute: number; endMinute: number; durationMinutes: number; leadHours: number };

export type EventState = "held" | "booked";
export type CalendarEvent = {
  id: string;
  startsAt: string;
  endsAt: string;
  /** True for events Tinara made. Everything else on the calendar is somebody's real time and blocks the slot. */
  own: boolean;
  state: EventState | null;
  keyHash: string | null;
  heldUntil: string | null;
  etag: string | null;
};
export type NewEvent = { slotId: string; startsAt: string; endsAt: string; state: EventState; keyHash: string; heldUntil: string | null };

export class CalendarHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export interface EventStore {
  list(from: string, to: string): Promise<CalendarEvent[]>;
  /** Null when an event for the slot already exists (Google: same id). */
  create(event: NewEvent): Promise<CalendarEvent | null>;
  /** Null when the etag is stale. */
  update(event: CalendarEvent, change: { state: EventState; keyHash: string; heldUntil: string | null }): Promise<CalendarEvent | null>;
  remove(event: CalendarEvent): Promise<void>;
}

export const keyHashOf = (key: string): string => createHash("sha256").update(`tinara-demo-key:${key}`).digest("hex").slice(0, 16);
export const slotIdOf = (startsAt: string): string => `t${Math.floor(Date.parse(startsAt) / 1000)}`;
const startOf = (slotId: string): string | null => {
  const match = /^t(\d{9,11})$/.exec(slotId);
  return match ? new Date(Number(match[1]) * 1000).toISOString() : null;
};

// ---- the working-hours grid ----------------------------------------------------------------------------------------

function parts(ms: number, timeZone: string) {
  const found = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(new Date(ms));
  const get = (type: string) => Number(found.find(part => part.type === type)!.value);
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute") };
}
const offsetAt = (ms: number, timeZone: string): number => {
  const p = parts(ms, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60_000) * 60_000;
};
/** The instant a wall-clock time happens in a time zone (daylight saving included). */
export function zonedInstant(year: number, month: number, day: number, minuteOfDay: number, timeZone: string): number {
  const guess = Date.UTC(year, month - 1, day, 0, minuteOfDay);
  const first = guess - offsetAt(guess, timeZone);
  return guess - offsetAt(first, timeZone);
}

/** Every slot the grid allows between two instants, at least leadHours from now, earliest first. */
export function gridSlots(grid: DemoGrid, from: Date, to: Date, now: Date): DemoSlot[] {
  const earliest = Math.max(from.getTime(), now.getTime() + grid.leadHours * 3_600_000);
  const latest = to.getTime();
  const out: DemoSlot[] = [];
  const first = parts(earliest, grid.timeZone);
  for (let offset = 0; offset <= 100 && out.length < 2000; offset += 1) {
    const day = new Date(Date.UTC(first.year, first.month - 1, first.day + offset));
    if (!grid.days.includes(day.getUTCDay())) continue;
    for (let minute = grid.startMinute; minute + grid.durationMinutes <= grid.endMinute; minute += grid.durationMinutes) {
      const start = zonedInstant(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), minute, grid.timeZone);
      if (start < earliest || start + grid.durationMinutes * 60_000 > latest) continue;
      const startsAt = new Date(start).toISOString();
      out.push({ slotId: slotIdOf(startsAt), startsAt, endsAt: new Date(start + grid.durationMinutes * 60_000).toISOString() });
    }
    if (day.getTime() > latest + 86_400_000) break;
  }
  return out.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

const overlaps = (aStart: string, aEnd: string, bStart: string, bEnd: string) => Date.parse(aStart) < Date.parse(bEnd) && Date.parse(bStart) < Date.parse(aEnd);
const fail = <T>(code: "UNAVAILABLE" | "SLOT_TAKEN" | "NOT_FOUND" | "UNKNOWN", message: string): CalendarResult<T> => ({ ok: false, code, message });
const live = (event: CalendarEvent, now: Date) => event.state === "booked" || (event.state === "held" && event.heldUntil !== null && Date.parse(event.heldUntil) > now.getTime());

export function createEventCalendar(deps: { name: string; store: EventStore; grid: () => DemoGrid; holdMinutes: () => number; now?: () => Date }): DemoCalendar {
  const now = deps.now ?? (() => new Date());
  const busyBy = (events: CalendarEvent[], startsAt: string, endsAt: string, at: Date) =>
    events.filter(event => overlaps(event.startsAt, event.endsAt, startsAt, endsAt) && (!event.own || live(event, at)));
  const ownAt = (events: CalendarEvent[], startsAt: string) => events.find(event => event.own && Date.parse(event.startsAt) === Date.parse(startsAt)) ?? null;

  /** The slot a hold id names, only if it is still a real slot on the grid. */
  function slotFor(slotId: string): DemoSlot | null {
    const startsAt = startOf(slotId);
    if (!startsAt) return null;
    const grid = deps.grid();
    const start = Date.parse(startsAt);
    return gridSlots(grid, new Date(start - 60_000), new Date(start + grid.durationMinutes * 60_000 + 60_000), new Date(0)).find(slot => slot.slotId === slotId) ?? null;
  }
  async function around(slot: DemoSlot): Promise<CalendarEvent[]> {
    return deps.store.list(new Date(Date.parse(slot.startsAt) - 3_600_000).toISOString(), new Date(Date.parse(slot.endsAt) + 3_600_000).toISOString());
  }

  return {
    name: deps.name,
    async listSlots({ from, to, limit }) {
      try {
        const at = now(), grid = deps.grid();
        const events = await deps.store.list(from, to);
        const open = gridSlots(grid, new Date(from), new Date(to), at).filter(slot => busyBy(events, slot.startsAt, slot.endsAt, at).length === 0);
        return { ok: true, value: open.slice(0, Math.max(0, limit)) };
      } catch { return fail("UNAVAILABLE", "The calendar could not be read."); }
    },
    async hold({ slotId, key }) {
      const slot = slotFor(slotId);
      if (!slot || Date.parse(slot.startsAt) < now().getTime()) return fail("NOT_FOUND", "That time is not one Tinara can offer.");
      const keyHash = keyHashOf(key), at = now();
      try {
        const events = await around(slot);
        const mine = ownAt(events, slot.startsAt);
        if (mine && live(mine, at) && mine.keyHash === keyHash) return { ok: true, value: { holdId: slotId, slot } };
        if (busyBy(events.filter(event => event !== mine), slot.startsAt, slot.endsAt, at).length > 0 || (mine && live(mine, at))) return fail("SLOT_TAKEN", "That time is no longer free.");
        const heldUntil = new Date(at.getTime() + deps.holdMinutes() * 60_000).toISOString();
        const made = mine
          ? await deps.store.update(mine, { state: "held", keyHash, heldUntil })
          : await deps.store.create({ slotId, startsAt: slot.startsAt, endsAt: slot.endsAt, state: "held", keyHash, heldUntil });
        if (!made) return fail("SLOT_TAKEN", "That time is no longer free.");
        // Look again: if someone else's event or an earlier Tinara hold landed on the same time, give way.
        const after = await around(slot);
        const rivals = after.filter(event => event.id !== made.id && overlaps(event.startsAt, event.endsAt, slot.startsAt, slot.endsAt) && (!event.own || (live(event, at) && event.id < made.id)));
        if (rivals.length > 0) { await deps.store.remove(made); return fail("SLOT_TAKEN", "That time is no longer free."); }
        return { ok: true, value: { holdId: slotId, slot } };
      } catch { return fail("UNKNOWN", "The calendar did not confirm the hold."); }
    },
    async confirm({ holdId, key }) {
      const slot = slotFor(holdId);
      if (!slot) return fail("NOT_FOUND", "That hold is not one Tinara made.");
      const keyHash = keyHashOf(key), at = now();
      try {
        const mine = ownAt(await around(slot), slot.startsAt);
        if (!mine || !mine.state) return fail("NOT_FOUND", "There is no hold on that time.");
        if (mine.keyHash !== keyHash) return fail("SLOT_TAKEN", "That time was held or booked for someone else.");
        if (mine.state === "booked") return { ok: true, value: { bookingRef: mine.id, slot } };
        if (!live(mine, at)) return fail("SLOT_TAKEN", "The hold ran out before it was confirmed.");
        const booked = await deps.store.update(mine, { state: "booked", keyHash, heldUntil: null });
        if (!booked) return fail("SLOT_TAKEN", "That time changed while it was being confirmed.");
        return { ok: true, value: { bookingRef: booked.id, slot } };
      } catch { return fail("UNKNOWN", "The calendar did not confirm the booking."); }
    },
    async release({ holdId }) {
      const slot = slotFor(holdId);
      if (!slot) return { ok: true, value: null };
      try {
        const mine = ownAt(await around(slot), slot.startsAt);
        if (mine && mine.state === "held") await deps.store.remove(mine);
        return { ok: true, value: null };
      } catch { return fail("UNKNOWN", "The calendar did not confirm the release."); }
    },
  };
}

/** AI_SALES_DEMO_DAYS (0=Sun..6=Sat, default 1-5), AI_SALES_DEMO_HOURS ("10-16"), AI_SALES_DEMO_TZ, AI_SALES_DEMO_MINUTES, AI_SALES_DEMO_LEAD_HOURS. */
export function demoGridFromEnv(env: NodeJS.ProcessEnv = process.env): DemoGrid {
  const days = (env.AI_SALES_DEMO_DAYS ?? "1,2,3,4,5").split(",").map(item => Number(item.trim())).filter(day => Number.isInteger(day) && day >= 0 && day <= 6);
  const hours = /^(\d{1,2})-(\d{1,2})$/.exec((env.AI_SALES_DEMO_HOURS ?? "10-16").trim());
  const startHour = hours ? Number(hours[1]) : 10, endHour = hours ? Number(hours[2]) : 16;
  const duration = Number(env.AI_SALES_DEMO_MINUTES ?? 30), lead = Number(env.AI_SALES_DEMO_LEAD_HOURS ?? 24);
  let timeZone = env.AI_SALES_DEMO_TZ?.trim() || "Australia/Sydney";
  try { new Intl.DateTimeFormat("en-US", { timeZone }); } catch { timeZone = "Australia/Sydney"; }
  return {
    timeZone, days: days.length ? days : [1, 2, 3, 4, 5],
    startMinute: Math.min(23, Math.max(0, startHour)) * 60, endMinute: Math.min(24, Math.max(startHour + 1, endHour)) * 60,
    durationMinutes: Number.isInteger(duration) && duration >= 15 && duration <= 120 ? duration : 30,
    leadHours: Number.isFinite(lead) && lead >= 1 && lead <= 720 ? lead : 24,
  };
}
