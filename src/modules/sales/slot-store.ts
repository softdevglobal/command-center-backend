import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";
import type { SlotRecord, SlotState, SlotStore } from "./internal-calendar.js";

type Row = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" ? value : "");
const opt = (value: unknown) => (typeof value === "string" ? value : null);

const toRecord = (row: Row): SlotRecord => ({
  id: str(row.id), tenantId: str(row.tenant_id), startsAt: new Date(str(row.starts_at)).toISOString(), endsAt: new Date(str(row.ends_at)).toISOString(),
  state: str(row.state) as SlotState, holdKey: opt(row.hold_key), heldUntil: typeof row.held_until === "string" ? new Date(row.held_until).toISOString() : null,
  bookingRef: opt(row.booking_ref), createdBy: str(row.created_by), createdAt: new Date(str(row.created_at)).toISOString(), updatedAt: new Date(str(row.updated_at)).toISOString(),
});

function fail(what: string): never { throw new Error(`Could not ${what}.`); }

/**
 * Demo slots in Supabase (scripts/add-sales-demo-slots.sql). Each state change is one conditional UPDATE, so two calls
 * racing for the same slot cannot both win.
 */
export function createSupabaseSlotStore(): SlotStore {
  const client = () => {
    const url = getSupabaseProjectUrl();
    const key = getSupabaseServiceRoleKey();
    if (!url || !key) throw new Error("Sales storage is not configured.");
    return createSupabaseClient(url, key);
  };
  const table = () => client().from("sales_demo_slots");

  return {
    async insert(slot) {
      const result = await table().insert({
        id: slot.id, tenant_id: slot.tenantId, starts_at: slot.startsAt, ends_at: slot.endsAt, state: slot.state, hold_key: slot.holdKey, held_until: slot.heldUntil,
        booking_ref: slot.bookingRef, created_by: slot.createdBy, created_at: slot.createdAt, updated_at: slot.updatedAt,
      });
      if (result.error) { if (result.error.code === "23505") return false; fail("save the demo time"); }
      return true;
    },
    async get(tenantId, id) {
      const result = await table().select("*").eq("tenant_id", tenantId).eq("id", id).maybeSingle();
      if (result.error) fail("read the demo time");
      return result.data ? toRecord(result.data as Row) : null;
    },
    async listOffered(tenantId, query) {
      const result = await table().select("*").eq("tenant_id", tenantId).gte("starts_at", query.from).lte("starts_at", query.to)
        .or(`state.eq.open,and(state.eq.held,held_until.lt.${query.now})`).order("starts_at", { ascending: true }).limit(query.limit);
      if (result.error) fail("list demo times");
      return ((result.data ?? []) as Row[]).map(toRecord);
    },
    async listUpcoming(tenantId, query) {
      const result = await table().select("*").eq("tenant_id", tenantId).gte("starts_at", query.from).neq("state", "cancelled").order("starts_at", { ascending: true }).limit(query.limit);
      if (result.error) fail("list demo times");
      return ((result.data ?? []) as Row[]).map(toRecord);
    },
    async tryHold(tenantId, id, key, heldUntil, now) {
      const result = await table().update({ state: "held", hold_key: key, held_until: heldUntil, updated_at: now }).eq("tenant_id", tenantId).eq("id", id)
        .or(`state.eq.open,and(state.eq.held,held_until.lt.${now})`).gt("starts_at", now).select("*");
      if (result.error) fail("hold the demo time");
      const row = ((result.data ?? []) as Row[])[0];
      return row ? toRecord(row) : null;
    },
    async tryBook(tenantId, id, key, bookingRef, now) {
      const result = await table().update({ state: "booked", booking_ref: bookingRef, updated_at: now }).eq("tenant_id", tenantId).eq("id", id)
        .eq("state", "held").eq("hold_key", key).gte("held_until", now).select("*");
      if (result.error) fail("book the demo time");
      const row = ((result.data ?? []) as Row[])[0];
      return row ? toRecord(row) : null;
    },
    async release(tenantId, id, now) {
      const result = await table().update({ state: "open", hold_key: null, held_until: null, updated_at: now }).eq("tenant_id", tenantId).eq("id", id).eq("state", "held");
      if (result.error) fail("release the demo time");
    },
    async tryCancel(tenantId, id, now) {
      const result = await table().update({ state: "cancelled", hold_key: null, held_until: null, updated_at: now }).eq("tenant_id", tenantId).eq("id", id)
        .in("state", ["open", "held"]).select("*");
      if (result.error) fail("cancel the demo time");
      const row = ((result.data ?? []) as Row[])[0];
      return row ? toRecord(row) : null;
    },
  };
}
