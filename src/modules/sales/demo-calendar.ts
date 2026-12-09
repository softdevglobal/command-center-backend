/**
 * The calendar Tinara books demos into. No calendar is chosen yet, so the default provider reports itself unavailable and
 * nothing is ever offered or booked. A real provider (Google, Microsoft 365 or Trade's own) implements this interface.
 *
 * A slot is identified by an opaque id the provider gives out; Tinara never invents a time. Every method must be safe to
 * repeat with the same key: a hold or a confirmation made twice is made once.
 */
export type DemoSlot = { slotId: string; startsAt: string; endsAt: string };

export type CalendarResult<T> = { ok: true; value: T } | { ok: false; code: "UNAVAILABLE" | "SLOT_TAKEN" | "NOT_FOUND" | "UNKNOWN"; message: string };

export interface DemoCalendar {
  readonly name: string;
  /** Open slots between two instants, earliest first. */
  listSlots(input: { from: string; to: string; limit: number }): Promise<CalendarResult<DemoSlot[]>>;
  /** Holds a slot for the key. Same key and slot: the same hold. A slot held for another key is SLOT_TAKEN. */
  hold(input: { slotId: string; key: string }): Promise<CalendarResult<{ holdId: string; slot: DemoSlot }>>;
  /** Turns a hold into a booking. Returns the booking reference only when the calendar confirmed it. */
  confirm(input: { holdId: string; key: string }): Promise<CalendarResult<{ bookingRef: string; slot: DemoSlot }>>;
  /** Releases a hold. Safe when it is already released. */
  release(input: { holdId: string }): Promise<CalendarResult<null>>;
}

const unavailable = { ok: false as const, code: "UNAVAILABLE" as const, message: "No calendar is connected." };

export const noCalendar: DemoCalendar = {
  name: "none",
  async listSlots() { return unavailable; },
  async hold() { return unavailable; },
  async confirm() { return unavailable; },
  async release() { return unavailable; },
};
