import { randomUUID } from "node:crypto";
import { z } from "zod";
import { SalesError } from "./errors.js";
import { SLOT_LIMITS, type SlotRecord, type SlotStore } from "./internal-calendar.js";
import type { Actor } from "./types.js";

/**
 * What Trade's Sales tab does with demo times (the internal calendar): list the upcoming ones, add some, cancel one.
 * Only a Trade super admin reaches this (the router checks that). A booked time cannot be cancelled here: a person has
 * to contact the prospect first.
 */
const createSchema = z.object({
  startsAt: z.array(z.string().datetime({ offset: true })).min(1).max(SLOT_LIMITS.maxPerRequest),
  durationMinutes: z.number().int().min(SLOT_LIMITS.minMinutes).max(SLOT_LIMITS.maxMinutes).default(30),
}).strict();

export type DemoSlotDto = { id: string; startsAt: string; endsAt: string; state: SlotRecord["state"]; heldUntil: string | null };
const dto = (slot: SlotRecord): DemoSlotDto => ({ id: slot.id, startsAt: slot.startsAt, endsAt: slot.endsAt, state: slot.state, heldUntil: slot.heldUntil });

export function createDemoSlotsAdmin(deps: { store: SlotStore; tenantId: () => string | null; now?: () => Date; newId?: () => string }) {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => randomUUID());
  const tenant = () => {
    const id = deps.tenantId();
    if (!id) throw new SalesError(503, "SALES_NOT_CONFIGURED", "Sales is not configured on this server.");
    return id;
  };

  return {
    async list(): Promise<{ slots: DemoSlotDto[] }> {
      const rows = await deps.store.listUpcoming(tenant(), { from: now().toISOString(), limit: 200 });
      return { slots: rows.map(dto) };
    },

    async create(raw: unknown, actor: Actor): Promise<{ created: DemoSlotDto[]; skipped: number }> {
      const parsed = createSchema.safeParse(raw);
      if (!parsed.success) throw new SalesError(400, "INVALID_INPUT", "Send 1 to 20 start times and a length of 15 to 120 minutes.");
      const tenantId = tenant();
      const at = now();
      const earliest = at.getTime() + 60 * 60_000;
      const latest = at.getTime() + SLOT_LIMITS.maxDaysAhead * 86_400_000;
      const created: DemoSlotDto[] = [];
      let skipped = 0;
      for (const value of new Set(parsed.data.startsAt.map(item => new Date(item).toISOString()))) {
        const start = new Date(value);
        // A time less than an hour away cannot be offered in a call, and one too far ahead is probably a typo.
        if (start.getTime() < earliest || start.getTime() > latest) { skipped += 1; continue; }
        const slot: SlotRecord = {
          id: newId(), tenantId, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + parsed.data.durationMinutes * 60_000).toISOString(),
          state: "open", holdKey: null, heldUntil: null, bookingRef: null, createdBy: actor.id, createdAt: at.toISOString(), updatedAt: at.toISOString(),
        };
        // The same start time twice is refused by the store; it counts as skipped.
        if (await deps.store.insert(slot)) created.push(dto(slot)); else skipped += 1;
      }
      return { created, skipped };
    },

    async cancel(id: string): Promise<{ cancelled: true }> {
      const cancelled = await deps.store.tryCancel(tenant(), id, now().toISOString());
      if (!cancelled) throw new SalesError(409, "SLOT_NOT_CANCELLABLE", "That time is booked, already cancelled, or does not exist. Contact the booked person before changing a booking.");
      return { cancelled: true };
    },
  };
}

export type DemoSlotsAdmin = ReturnType<typeof createDemoSlotsAdmin>;
