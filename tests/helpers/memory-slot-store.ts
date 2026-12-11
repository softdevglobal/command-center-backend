import type { SlotRecord, SlotStore } from "../../src/modules/sales/internal-calendar.js";

/** In-memory SlotStore with the same rules as the SQL: each state change applies only from the right state. */
export function createMemorySlotStore() {
  const slots = new Map<string, SlotRecord>();
  const copy = <T>(value: T): T => structuredClone(value);
  const holdable = (slot: SlotRecord, now: string) => slot.state === "open" || (slot.state === "held" && slot.heldUntil !== null && slot.heldUntil < now);

  const store: SlotStore = {
    async insert(slot) {
      if (slots.has(slot.id)) return false;
      if ([...slots.values()].some(other => other.tenantId === slot.tenantId && other.startsAt === slot.startsAt && other.state !== "cancelled")) return false;
      slots.set(slot.id, copy(slot));
      return true;
    },
    async get(tenantId, id) { const slot = slots.get(id); return slot && slot.tenantId === tenantId ? copy(slot) : null; },
    async listOffered(tenantId, query) {
      return [...slots.values()]
        .filter(slot => slot.tenantId === tenantId && slot.startsAt >= query.from && slot.startsAt <= query.to && holdable(slot, query.now))
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, query.limit).map(copy);
    },
    async listUpcoming(tenantId, query) {
      return [...slots.values()].filter(slot => slot.tenantId === tenantId && slot.startsAt >= query.from && slot.state !== "cancelled")
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt)).slice(0, query.limit).map(copy);
    },
    async tryHold(tenantId, id, key, heldUntil, now) {
      const slot = slots.get(id);
      if (!slot || slot.tenantId !== tenantId || !holdable(slot, now) || slot.startsAt <= now) return null;
      Object.assign(slot, { state: "held", holdKey: key, heldUntil, updatedAt: now });
      return copy(slot);
    },
    async tryBook(tenantId, id, key, bookingRef, now) {
      const slot = slots.get(id);
      if (!slot || slot.tenantId !== tenantId || slot.state !== "held" || slot.holdKey !== key || !slot.heldUntil || slot.heldUntil < now) return null;
      Object.assign(slot, { state: "booked", bookingRef, updatedAt: now });
      return copy(slot);
    },
    async release(tenantId, id, now) {
      const slot = slots.get(id);
      if (slot && slot.tenantId === tenantId && slot.state === "held") Object.assign(slot, { state: "open", holdKey: null, heldUntil: null, updatedAt: now });
    },
    async tryCancel(tenantId, id, now) {
      const slot = slots.get(id);
      if (!slot || slot.tenantId !== tenantId || (slot.state !== "open" && slot.state !== "held")) return null;
      Object.assign(slot, { state: "cancelled", holdKey: null, heldUntil: null, updatedAt: now });
      return copy(slot);
    },
  };
  return { store, slots };
}
