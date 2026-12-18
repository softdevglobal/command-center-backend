import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseClient, getSupabaseProjectUrl, getSupabaseServiceRoleKey } from "../../db/supabase/supabase.client.js";
import { cleanRoutes, isRuleKey, type RuleKey, type RuleRecord, type RuleRoute, type RuleState } from "./call-rules.js";

/** Storage for the protected rules. The Supabase version is below; tests use an in-memory one with the same rules. */
export type RuleDraftInput = {
  tenantId: string;
  ruleKey: RuleKey;
  text: string | null;
  data: RuleRoute[] | null;
  changeReason: string;
  actorId: string;
  /** The `updatedAt` of the draft the editor loaded, or null when there was none. A mismatch is a conflict. */
  expectedUpdatedAt: string | null;
};

export interface CallRuleRepository {
  /** Every draft and published version, plus the most recent archived ones. */
  list(tenantId: string): Promise<RuleRecord[]>;
  getPublished(tenantId: string): Promise<RuleRecord[]>;
  /** Exact versions (any state), for the call that used them. */
  getVersions(tenantId: string, versions: Partial<Record<RuleKey, number>>): Promise<RuleRecord[]>;
  saveDraft(input: RuleDraftInput): Promise<RuleRecord | "CONFLICT">;
  publish(tenantId: string, ruleKey: RuleKey, actorId: string): Promise<RuleRecord | null>;
  rollback(tenantId: string, ruleKey: RuleKey, version: number, actorId: string): Promise<RuleRecord | null>;
  discardDraft(tenantId: string, ruleKey: RuleKey): Promise<boolean>;
}

type Row = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" ? value : "");
const strOrNull = (value: unknown) => (typeof value === "string" ? value : null);
const ARCHIVED_SHOWN = 5;

function database(): SupabaseClient {
  const url = getSupabaseProjectUrl();
  const key = getSupabaseServiceRoleKey();
  if (!url || !key) throw new Error("Call rule storage is not configured.");
  return createSupabaseClient(url, key);
}

function toRecord(row: Row): RuleRecord {
  return {
    id: str(row.id), tenantId: str(row.tenant_id), ruleKey: (isRuleKey(row.rule_key) ? row.rule_key : "brief") as RuleKey, version: Number(row.version), state: str(row.state) as RuleState,
    text: strOrNull(row.text), data: cleanRoutes(row.data), changeReason: str(row.change_reason), createdBy: str(row.created_by), createdAt: str(row.created_at),
    updatedBy: str(row.updated_by), updatedAt: str(row.updated_at),
  };
}

function fail(what: string): never {
  throw new Error(`Call rule storage failed: ${what}. Check that scripts/add-sales-call-rules.sql has been applied.`);
}

const first = (data: unknown): Row | null => (Array.isArray(data) ? (data[0] as Row | undefined) ?? null : (data as Row | null) ?? null);

export function createSupabaseCallRuleRepository(client: () => SupabaseClient = database): CallRuleRepository {
  return {
    async list(tenantId) {
      const result = await client().from("sales_call_rules").select("*").eq("tenant_id", tenantId).eq("product", "trade").order("version", { ascending: false }).limit(500);
      if (result.error) fail("list rules");
      const archived = new Map<string, number>();
      return ((result.data ?? []) as Row[]).map(toRecord).filter(row => {
        if (row.state !== "archived") return true;
        const seen = archived.get(row.ruleKey) ?? 0;
        archived.set(row.ruleKey, seen + 1);
        return seen < ARCHIVED_SHOWN;
      });
    },
    async getPublished(tenantId) {
      const result = await client().from("sales_call_rules").select("*").eq("tenant_id", tenantId).eq("product", "trade").eq("state", "published");
      if (result.error) fail("read published rules");
      return ((result.data ?? []) as Row[]).map(toRecord);
    },
    async getVersions(tenantId, versions) {
      // One query, not one per rule: this runs while the call is being set up, before Tinara speaks.
      const wanted = Object.entries(versions).filter((entry): entry is [RuleKey, number] => isRuleKey(entry[0]) && Number.isInteger(entry[1]));
      if (!wanted.length) return [];
      const result = await client().from("sales_call_rules").select("*").eq("tenant_id", tenantId).eq("product", "trade")
        .in("rule_key", wanted.map(([key]) => key)).in("version", wanted.map(([, version]) => version));
      if (result.error) fail("read the rule versions");
      return ((result.data ?? []) as Row[]).map(toRecord).filter(row => wanted.some(([key, version]) => row.ruleKey === key && row.version === version));
    },
    async saveDraft(input) {
      const result = await client().rpc("save_sales_call_rule_draft", {
        p_tenant: input.tenantId, p_product: "trade", p_rule_key: input.ruleKey, p_text: input.text, p_data: input.data, p_reason: input.changeReason,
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
    async publish(tenantId, ruleKey, actorId) {
      const result = await client().rpc("publish_sales_call_rule", { p_tenant: tenantId, p_product: "trade", p_rule_key: ruleKey, p_actor: actorId });
      if (result.error) {
        if (/SCRIPT_NO_DRAFT/.test(result.error.message)) return null;
        fail("publish");
      }
      const row = first(result.data);
      return row ? toRecord(row) : null;
    },
    async rollback(tenantId, ruleKey, version, actorId) {
      const result = await client().rpc("rollback_sales_call_rule", { p_tenant: tenantId, p_product: "trade", p_rule_key: ruleKey, p_version: version, p_actor: actorId });
      if (result.error) {
        if (/SCRIPT_NOT_FOUND/.test(result.error.message)) return null;
        fail("roll back");
      }
      const row = first(result.data);
      return row ? toRecord(row) : null;
    },
    async discardDraft(tenantId, ruleKey) {
      const result = await client().from("sales_call_rules").delete().eq("tenant_id", tenantId).eq("product", "trade").eq("rule_key", ruleKey).eq("state", "draft").select("id");
      if (result.error) fail("discard a draft");
      return (result.data ?? []).length > 0;
    },
  };
}
