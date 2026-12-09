import type { CalendarResult, DemoCalendar, DemoSlot } from "./demo-calendar.js";

/**
 * Trade's own demo calendar: a list of demo times that staff create in Trade (Sales tab), and that Tinara can offer, hold
 * and book. It needs no outside account. It is the provider named "internal" (AI_SALES_CALENDAR_PROVIDER=internal).
 *
 * One slot is one demo time. A slot is open, held (for a short time, for one call), booked, or cancelled. The hold id of a
 * slot is the slot id. Holds and bookings are keyed, so a repeat with the same key does the same thing again, and a slot
 * held or booked for another key is refused. A hold that runs out can be taken by someone else; confirming it then fails.
 */
export const SLOT_STATES = ["open", "held", "booked", "cancelled"] as const;
export type SlotState = (typeof SLOT_STATES)[number];

export type SlotRecord = {
  id: string;
  tenantId: string;
  startsAt: string;
  endsAt: string;
  state: SlotState;
  /** The call key that holds or booked it. */
  holdKey: string | null;
  heldUntil: string | null;
  bookingRef: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
};

/** Storage for slots. Every change that moves a slot between states must be atomic (one conditional update). */
export interface SlotStore {
  /** False when the id already exists. */
  insert(slot: SlotRecord): Promise<boolean>;
  get(tenantId: string, id: string): Promise<SlotRecord | null>;
  /** Slots a call may be offered: open ones, and held ones whose hold has run out. Earliest first. */
  listOffered(tenantId: string, query: { from: string; to: string; now: string; limit: number }): Promise<SlotRecord[]>;
  /** For staff: every slot that is not cancelled from `from`, earliest first. */
  listUpcoming(tenantId: string, query: { from: string; limit: number }): Promise<SlotRecord[]>;
  /** Holds a slot that is open, or held with a hold that has run out. Null when it was not. */
  tryHold(tenantId: string, id: string, key: string, heldUntil: string, now: string): Promise<SlotRecord | null>;
  /** Books a slot held for this key whose hold has not run out. Null when it was not. */
  tryBook(tenantId: string, id: string, key: string, bookingRef: string, now: string): Promise<SlotRecord | null>;
  /** Opens a held slot again. A booked or cancelled slot is left alone. */
  release(tenantId: string, id: string, now: string): Promise<void>;
  /** Cancels a slot that is open or held. Null when it was booked, cancelled or missing. */
  tryCancel(tenantId: string, id: string, now: string): Promise<SlotRecord | null>;
}

const toSlot = (row: SlotRecord): DemoSlot => ({ slotId: row.id, startsAt: row.startsAt, endsAt: row.endsAt });
const fail = <T>(code: "UNAVAILABLE" | "SLOT_TAKEN" | "NOT_FOUND" | "UNKNOWN", message: string): CalendarResult<T> => ({ ok: false, code, message });

export function createInternalCalendar(deps: {
  store: SlotStore;
  tenantId: () => string | null;
  holdMinutes: () => number;
  now?: () => Date;
  newId?: () => string;
}): DemoCalendar {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => crypto.randomUUID());
  const tenant = () => deps.tenantId();

  /** Runs a storage call; a storage failure is UNKNOWN (the caller keeps the receipt and the worker retries). */
  async function guarded<T>(run: (tenantId: string) => Promise<CalendarResult<T>>): Promise<CalendarResult<T>> {
    const tenantId = tenant();
    if (!tenantId) return fail("UNAVAILABLE", "No tenant is configured.");
    try { return await run(tenantId); }
    catch { return fail("UNKNOWN", "The calendar could not be reached."); }
  }

  return {
    name: "internal",

    listSlots: input => guarded(async tenantId => {
      const rows = await deps.store.listOffered(tenantId, { from: input.from, to: input.to, now: now().toISOString(), limit: Math.max(1, Math.min(input.limit, 100)) });
      return { ok: true, value: rows.map(toSlot) };
    }),

    hold: input => guarded(async tenantId => {
      const at = now();
      const heldUntil = new Date(at.getTime() + deps.holdMinutes() * 60_000).toISOString();
      const taken = await deps.store.tryHold(tenantId, input.slotId, input.key, heldUntil, at.toISOString());
      if (taken) return { ok: true, value: { holdId: taken.id, slot: toSlot(taken) } };
      const existing = await deps.store.get(tenantId, input.slotId);
      if (!existing || existing.state === "cancelled") return fail("NOT_FOUND", "That time is not available.");
      // The same key asking again gets the same hold back (or its booking), never a second one.
      if (existing.holdKey === input.key && (existing.state === "booked" || (existing.state === "held" && existing.heldUntil !== null && existing.heldUntil >= at.toISOString()))) {
        return { ok: true, value: { holdId: existing.id, slot: toSlot(existing) } };
      }
      return fail("SLOT_TAKEN", "That time was just taken.");
    }),

    confirm: input => guarded(async tenantId => {
      const at = now().toISOString();
      const booked = await deps.store.tryBook(tenantId, input.holdId, input.key, `internal:${newId()}`, at);
      if (booked?.bookingRef) return { ok: true, value: { bookingRef: booked.bookingRef, slot: toSlot(booked) } };
      const existing = await deps.store.get(tenantId, input.holdId);
      // Confirming twice books once: the second call returns the booking the first one made.
      if (existing?.state === "booked" && existing.holdKey === input.key && existing.bookingRef) return { ok: true, value: { bookingRef: existing.bookingRef, slot: toSlot(existing) } };
      return fail("NOT_FOUND", "That hold is no longer valid.");
    }),

    release: input => guarded(async tenantId => {
      await deps.store.release(tenantId, input.holdId, now().toISOString());
      return { ok: true, value: null };
    }),
  };
}

/** What staff may ask for when they add demo times. */
export const SLOT_LIMITS = { minMinutes: 15, maxMinutes: 120, maxDaysAhead: 90, maxPerRequest: 20 } as const;
