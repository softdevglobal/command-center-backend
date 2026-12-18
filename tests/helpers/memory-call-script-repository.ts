import type { CallScriptRepository, ScriptUse } from "../../src/modules/sales/call-scripts-repository.js";
import type { ScriptRecord } from "../../src/modules/sales/call-scripts.js";

/** In-memory CallScriptRepository with the same rules as scripts/add-sales-call-scripts.sql: one draft and one published per type, conflicts, archive on publish. */
export function createMemoryCallScriptRepository() {
  const rows: ScriptRecord[] = [];
  const uses = new Map<string, ScriptUse>();
  let tick = 0;
  let nextId = 1;
  const stamp = () => new Date(Date.UTC(2026, 11, 7, 0, 0, 0) + ++tick * 1000).toISOString();
  const own = (tenantId: string, callType: string) => rows.filter(row => row.tenantId === tenantId && row.callType === callType);
  const copy = <T>(value: T): T => structuredClone(value);

  const repository: CallScriptRepository = {
    async list(tenantId) { return copy(rows.filter(row => row.tenantId === tenantId)); },
    async getPublished(tenantId, keys) { return copy(rows.filter(row => row.tenantId === tenantId && row.state === "published" && keys.includes(row.callType))); },
    async getVersions(tenantId, versions) {
      return copy(Object.entries(versions).flatMap(([key, version]) => rows.filter(row => row.tenantId === tenantId && row.callType === key && row.version === version)));
    },
    async saveDraft(input) {
      const draft = own(input.tenantId, input.callType).find(row => row.state === "draft");
      if (draft) {
        if (input.expectedUpdatedAt === null || draft.updatedAt !== input.expectedUpdatedAt) return "CONFLICT";
        Object.assign(draft, input.fields, { changeReason: input.changeReason, updatedBy: input.actorId, updatedAt: stamp() });
        return copy(draft);
      }
      if (input.expectedUpdatedAt !== null) return "CONFLICT";
      const version = Math.max(0, ...own(input.tenantId, input.callType).map(row => row.version)) + 1;
      const now = stamp();
      const record: ScriptRecord = { ...input.fields, id: `script-${nextId++}`, tenantId: input.tenantId, product: "trade", callType: input.callType, version, state: "draft",
        changeReason: input.changeReason, createdBy: input.actorId, createdAt: now, updatedBy: input.actorId, updatedAt: now };
      rows.push(record);
      return copy(record);
    },
    async publish(tenantId, callType, actorId) {
      const draft = own(tenantId, callType).find(row => row.state === "draft");
      if (!draft) return null;
      for (const row of own(tenantId, callType)) if (row.state === "published") { row.state = "archived"; row.updatedBy = actorId; row.updatedAt = stamp(); }
      draft.state = "published"; draft.updatedBy = actorId; draft.updatedAt = stamp();
      return copy(draft);
    },
    async rollback(tenantId, callType, version, actorId) {
      const target = own(tenantId, callType).find(row => row.version === version && row.state === "archived");
      if (!target) return null;
      for (const row of own(tenantId, callType)) if (row.state === "published") { row.state = "archived"; row.updatedBy = actorId; row.updatedAt = stamp(); }
      target.state = "published"; target.updatedBy = actorId; target.updatedAt = stamp();
      return copy(target);
    },
    async discardDraft(tenantId, callType) {
      const index = rows.findIndex(row => row.tenantId === tenantId && row.callType === callType && row.state === "draft");
      if (index < 0) return false;
      rows.splice(index, 1);
      return true;
    },
    async recordUse(tenantId, planId, versions) {
      const existing = uses.get(planId);
      if (existing) return copy(existing);
      const use: ScriptUse = { planId, tenantId, versions: copy(versions), applied: null, createdAt: stamp() };
      uses.set(planId, use);
      return copy(use);
    },
    async getUse(tenantId, planId) { const use = uses.get(planId); return use && use.tenantId === tenantId ? copy(use) : null; },
    async markApplied(_tenantId, planId, applied) { const use = uses.get(planId); if (use) use.applied = applied; },
    async recentUses(tenantId, limit) { return copy([...uses.values()].filter(use => use.tenantId === tenantId).reverse().slice(0, limit)); },
  };
  return { repository, rows, uses };
}
