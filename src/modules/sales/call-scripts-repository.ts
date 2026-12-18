import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";
import { isScriptKey, type ScriptFields, type ScriptKey, type ScriptRecord, type ScriptState, type ScriptVersions } from "./call-scripts.js";

/** Storage for editable call scripts. The Supabase version is below; tests use an in-memory one with the same rules. */
export type DraftInput = {
  tenantId: string;
  callType: ScriptKey;
  fields: ScriptFields;
  changeReason: string;
  actorId: string;
  /** The `updatedAt` of the draft the editor loaded, or null when there was none. A mismatch is a conflict. */
  expectedUpdatedAt: string | null;
};

export type ScriptUse = { planId: string; tenantId: string; versions: ScriptVersions; applied: boolean | null; createdAt: string };

export interface CallScriptRepository {
  /** Every draft and published version, plus the most recent archived ones. */
  list(tenantId: string): Promise<ScriptRecord[]>;
  getPublished(tenantId: string, keys: ScriptKey[]): Promise<ScriptRecord[]>;
  /** Exact versions (any state), for the call that used them. */
  getVersions(tenantId: string, versions: ScriptVersions): Promise<ScriptRecord[]>;
  /** "CONFLICT" when the draft changed since the editor loaded it. */
  saveDraft(input: DraftInput): Promise<ScriptRecord | "CONFLICT">;
  /** Null when there is no draft. */
  publish(tenantId: string, callType: ScriptKey, actorId: string): Promise<ScriptRecord | null>;
  /** Null when that version is not an archived one. */
  rollback(tenantId: string, callType: ScriptKey, version: number, actorId: string): Promise<ScriptRecord | null>;
  discardDraft(tenantId: string, callType: ScriptKey): Promise<boolean>;
  /** Saves the versions a plan used unless it already has some, and returns what is saved. A retried dial therefore keeps the first. */
  recordUse(tenantId: string, planId: string, versions: ScriptVersions): Promise<ScriptUse>;
  getUse(tenantId: string, planId: string): Promise<ScriptUse | null>;
  markApplied(tenantId: string, planId: string, applied: boolean): Promise<void>;
  recentUses(tenantId: string, limit: number): Promise<ScriptUse[]>;
}

type Row = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" ? value : "");
const strOrNull = (value: unknown) => (typeof value === "string" ? value : null);
const boolOrNull = (value: unknown) => (typeof value === "boolean" ? value : null);
const ARCHIVED_SHOWN = 5;

function database(): SupabaseClient {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new Error("Call script storage is not configured.");
  return createSupabaseClient(url, key);
}

function toRecord(row: Row): ScriptRecord {
  return {
    id: str(row.id), tenantId: str(row.tenant_id), product: "trade", callType: (isScriptKey(row.call_type) ? row.call_type : "intro") as ScriptKey,
    version: Number(row.version), state: str(row.state) as ScriptState, useCustom: row.use_custom !== false,
    opening: strOrNull(row.opening), openingReturning: strOrNull(row.opening_returning), askForContact: row.ask_for_contact !== false, offerDemo: boolOrNull(row.offer_demo),
    behaviourText: strOrNull(row.behaviour_text), behaviourNotes: strOrNull(row.behaviour_notes),
    styleDirectText: strOrNull(row.style_direct_text), styleConsultativeText: strOrNull(row.style_consultative_text), demoOfferText: strOrNull(row.demo_offer_text),
    structureText: strOrNull(row.structure_text), structureReturningText: strOrNull(row.structure_returning_text),
    changeReason: str(row.change_reason), createdBy: str(row.created_by), createdAt: str(row.created_at), updatedBy: str(row.updated_by), updatedAt: str(row.updated_at),
  };
}

const toColumns = (fields: ScriptFields) => ({
  use_custom: fields.useCustom, opening: fields.opening, opening_returning: fields.openingReturning, ask_for_contact: fields.askForContact, offer_demo: fields.offerDemo,
  behaviour_text: fields.behaviourText, behaviour_notes: fields.behaviourNotes, style_direct_text: fields.styleDirectText, style_consultative_text: fields.styleConsultativeText,
  demo_offer_text: fields.demoOfferText, structure_text: fields.structureText, structure_returning_text: fields.structureReturningText,
});

const toUse = (row: Row): ScriptUse => ({
  planId: str(row.plan_id), tenantId: str(row.tenant_id), versions: (row.versions && typeof row.versions === "object" ? row.versions : {}) as ScriptVersions,
  applied: boolOrNull(row.applied), createdAt: str(row.created_at),
});

function fail(what: string): never {
  throw new Error(`Call script storage failed: ${what}. Check that scripts/add-sales-call-scripts.sql has been applied.`);
}

/** The first row a Postgres function returned, or null. */
const first = (data: unknown): Row | null => (Array.isArray(data) ? (data[0] as Row | undefined) ?? null : (data as Row | null) ?? null);

export function createSupabaseCallScriptRepository(client: () => SupabaseClient = database): CallScriptRepository {
  return {
    async list(tenantId) {
      const result = await client().from("sales_call_scripts").select("*").eq("tenant_id", tenantId).eq("product", "trade").order("version", { ascending: false }).limit(500);
      if (result.error) fail("list scripts");
      const rows = ((result.data ?? []) as Row[]).map(toRecord);
      const archived = new Map<string, number>();
      return rows.filter(row => {
        if (row.state !== "archived") return true;
        const seen = archived.get(row.callType) ?? 0;
        archived.set(row.callType, seen + 1);
        return seen < ARCHIVED_SHOWN;
      });
    },
    async getPublished(tenantId, keys) {
      if (!keys.length) return [];
      const result = await client().from("sales_call_scripts").select("*").eq("tenant_id", tenantId).eq("product", "trade").eq("state", "published").in("call_type", keys);
      if (result.error) fail("read published scripts");
      return ((result.data ?? []) as Row[]).map(toRecord);
    },
    async getVersions(tenantId, versions) {
      // One query, not one per key: this runs while the call is being set up, before Tinara speaks. The exact (type, version) pairs are picked out in code.
      const wanted = Object.entries(versions).filter((entry): entry is [ScriptKey, number] => isScriptKey(entry[0]) && Number.isInteger(entry[1]));
      if (!wanted.length) return [];
      const result = await client().from("sales_call_scripts").select("*").eq("tenant_id", tenantId).eq("product", "trade")
        .in("call_type", wanted.map(([key]) => key)).in("version", wanted.map(([, version]) => version));
      if (result.error) fail("read the script versions");
      return ((result.data ?? []) as Row[]).map(toRecord).filter(row => wanted.some(([key, version]) => row.callType === key && row.version === version));
    },
    async saveDraft(input) {
      const result = await client().rpc("save_sales_call_script_draft", {
        p_tenant: input.tenantId, p_product: "trade", p_call_type: input.callType, p_fields: toColumns(input.fields), p_reason: input.changeReason,
        p_actor: input.actorId, p_expected: input.expectedUpdatedAt,
      });
      if (result.error) {
        if (/SCRIPT_VERSION_CONFLICT/.test(result.error.message)) return "CONFLICT";
        fail("save a draft");
      }
      const row = first(result.data);
      if (!row) fail("save a draft");
      return toRecord(row);
    },
    async publish(tenantId, callType, actorId) {
      const result = await client().rpc("publish_sales_call_script", { p_tenant: tenantId, p_product: "trade", p_call_type: callType, p_actor: actorId });
      if (result.error) {
        if (/SCRIPT_NO_DRAFT/.test(result.error.message)) return null;
        fail("publish");
      }
      const row = first(result.data);
      return row ? toRecord(row) : null;
    },
    async rollback(tenantId, callType, version, actorId) {
      const result = await client().rpc("rollback_sales_call_script", { p_tenant: tenantId, p_product: "trade", p_call_type: callType, p_version: version, p_actor: actorId });
      if (result.error) {
        if (/SCRIPT_NOT_FOUND/.test(result.error.message)) return null;
        fail("roll back");
      }
      const row = first(result.data);
      return row ? toRecord(row) : null;
    },
    async discardDraft(tenantId, callType) {
      const result = await client().from("sales_call_scripts").delete().eq("tenant_id", tenantId).eq("product", "trade").eq("call_type", callType).eq("state", "draft").select("id");
      if (result.error) fail("discard a draft");
      return (result.data ?? []).length > 0;
    },
    async recordUse(tenantId, planId, versions) {
      const db = client();
      const inserted = await db.from("sales_call_script_uses").upsert({ plan_id: planId, tenant_id: tenantId, versions }, { onConflict: "plan_id", ignoreDuplicates: true });
      if (inserted.error) fail("record the versions a call used");
      const result = await db.from("sales_call_script_uses").select("*").eq("tenant_id", tenantId).eq("plan_id", planId).maybeSingle();
      if (result.error || !result.data) fail("read the versions a call used");
      return toUse(result.data as Row);
    },
    async getUse(tenantId, planId) {
      const result = await client().from("sales_call_script_uses").select("*").eq("tenant_id", tenantId).eq("plan_id", planId).maybeSingle();
      if (result.error) fail("read the versions a call used");
      return result.data ? toUse(result.data as Row) : null;
    },
    async markApplied(tenantId, planId, applied) {
      const result = await client().from("sales_call_script_uses").update({ applied }).eq("tenant_id", tenantId).eq("plan_id", planId);
      if (result.error) fail("record whether the script was applied");
    },
    async recentUses(tenantId, limit) {
      const result = await client().from("sales_call_script_uses").select("*").eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(limit);
      if (result.error) fail("list recent uses");
      return ((result.data ?? []) as Row[]).map(toUse);
    },
  };
}
