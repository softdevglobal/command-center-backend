import type { CallRuleRepository } from "../../src/modules/sales/call-rules-repository.js";
import type { RuleRecord } from "../../src/modules/sales/call-rules.js";

/** In-memory CallRuleRepository with the same rules as scripts/add-sales-call-rules.sql. */
export function createMemoryCallRuleRepository() {
  const rows: RuleRecord[] = [];
  let tick = 0;
  let nextId = 1;
  const stamp = () => new Date(Date.UTC(2026, 11, 7, 1, 0, 0) + ++tick * 1000).toISOString();
  const own = (tenantId: string, ruleKey: string) => rows.filter(row => row.tenantId === tenantId && row.ruleKey === ruleKey);
  const copy = <T>(value: T): T => structuredClone(value);
  const repository: CallRuleRepository = {
    async list(tenantId) { return copy(rows.filter(row => row.tenantId === tenantId)); },
    async getPublished(tenantId) { return copy(rows.filter(row => row.tenantId === tenantId && row.state === "published")); },
    async getVersions(tenantId, versions) {
      return copy(Object.entries(versions).flatMap(([key, version]) => rows.filter(row => row.tenantId === tenantId && row.ruleKey === key && row.version === version)));
    },
    async saveDraft(input) {
      const draft = own(input.tenantId, input.ruleKey).find(row => row.state === "draft");
      if (draft) {
        if (input.expectedUpdatedAt === null || draft.updatedAt !== input.expectedUpdatedAt) return "CONFLICT";
        Object.assign(draft, { text: input.text, data: input.data, changeReason: input.changeReason, updatedBy: input.actorId, updatedAt: stamp() });
        return copy(draft);
      }
      if (input.expectedUpdatedAt !== null) return "CONFLICT";
      const now = stamp();
      const record: RuleRecord = { id: `rule-${nextId++}`, tenantId: input.tenantId, ruleKey: input.ruleKey, version: Math.max(0, ...own(input.tenantId, input.ruleKey).map(row => row.version)) + 1,
        state: "draft", text: input.text, data: input.data, changeReason: input.changeReason, createdBy: input.actorId, createdAt: now, updatedBy: input.actorId, updatedAt: now };
      rows.push(record);
      return copy(record);
    },
    async publish(tenantId, ruleKey, actorId) {
      const draft = own(tenantId, ruleKey).find(row => row.state === "draft");
      if (!draft) return null;
      for (const row of own(tenantId, ruleKey)) if (row.state === "published") { row.state = "archived"; row.updatedBy = actorId; row.updatedAt = stamp(); }
      draft.state = "published"; draft.updatedBy = actorId; draft.updatedAt = stamp();
      return copy(draft);
    },
    async rollback(tenantId, ruleKey, version, actorId) {
      const target = own(tenantId, ruleKey).find(row => row.version === version && row.state === "archived");
      if (!target) return null;
      for (const row of own(tenantId, ruleKey)) if (row.state === "published") { row.state = "archived"; row.updatedBy = actorId; row.updatedAt = stamp(); }
      target.state = "published"; target.updatedBy = actorId; target.updatedAt = stamp();
      return copy(target);
    },
    async discardDraft(tenantId, ruleKey) {
      const index = rows.findIndex(row => row.tenantId === tenantId && row.ruleKey === ruleKey && row.state === "draft");
      if (index < 0) return false;
      rows.splice(index, 1);
      return true;
    },
  };
  return { repository, rows };
}
