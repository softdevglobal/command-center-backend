import assert from "node:assert/strict";
import test from "node:test";
import { cleanMemoryText, memoryAfterCall, redactSensitive, toCallMemory, type LeadMemory, type LeadMemoryStore } from "../src/modules/sales/lead-memory.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { dialledCall, salesFixture, STAFF } from "./helpers/sales-fixture.js";

function memoryStore() {
  const rows = new Map<string, LeadMemory>();
  const store: LeadMemoryStore = {
    async get(tenant, lead) { return rows.get(`${tenant}:${lead}`) ?? null; },
    async save(tenant, lead, memory) { rows.set(`${tenant}:${lead}`, memory); },
    async delete(tenant, lead) { rows.delete(`${tenant}:${lead}`); },
  };
  return { rows, store };
}
const CARD = "4111 1111 1111 1111";

test("text is cleaned and sensitive details are removed before they can be kept", () => {
  assert.equal(cleanMemoryText("a\u0000b <script>x</script>\n\nc", 100), "a b script x /script c");
  assert.equal(cleanMemoryText(42, 10), "");
  assert.equal(redactSensitive(`Paid with ${CARD} today`), "Paid with [removed] today");
  assert.equal(redactSensitive("account 12345678"), "account [removed]");
  assert.equal(redactSensitive("email me at bob@example.com"), "email me at [removed]");
  assert.equal(redactSensitive("has 3 staff, call Friday"), "has 3 staff, call Friday");
  assert.equal(redactSensitive("the cvv is 123"), "");
  assert.equal(redactSensitive("my password is hunter2"), "");
  assert.equal(toCallMemory(null), null);
  assert.deepEqual(toCallMemory({ summary: "Has 3 staff", interests: null, objections: null, next_step: "Call Friday", call_count: 1, last_call_id: "c", last_call_at: "2026-12-07T01:00:00Z" }),
    { summary: "Has 3 staff", nextStep: "Call Friday", lastCallAt: "2026-12-07T01:00:00.000Z" });
});

test("the note is built from saved call fields only and keeps earlier context", () => {
  const first = memoryAfterCall(null, { callId: "c1", at: "2026-12-07T01:00:00.000Z", outcome: "call_back_later", summary: "Has 3 staff.", objections: ["too busy"], nextStep: "Call Friday" })!;
  assert.equal(first.call_count, 1);
  assert.equal(first.interests, "Asked for a call back");
  assert.equal(first.next_step, "Call Friday");
  const second = memoryAfterCall(first, { callId: "c2", at: "2026-12-14T01:00:00.000Z", outcome: "interested", summary: "Wants a demo.", objections: [], nextStep: "" })!;
  assert.equal(second.summary, "Wants a demo. Earlier: Has 3 staff.");
  assert.equal(second.call_count, 2);
  assert.equal(memoryAfterCall(null, { callId: "c3", at: "2026-12-07T01:00:00.000Z", outcome: "other", summary: "card number was read out", objections: [], nextStep: "" }), null);
});

test("a fake card number never reaches the note or any outside request, the Friday callback does, and staff delete wipes it", async () => {
  const calls: unknown[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (...args: unknown[]) => { calls.push(args); return new Response("{}"); }) as typeof fetch;
  try {
    const { rows, store } = memoryStore();
    const fx = salesFixture({}, undefined, { memoryStore: store });
    const { lead, scopeToken } = await dialledCall(fx);
    const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
    const saved = await fx.service.runTool("record_call_outcome", scope, {
      outcome: "call_back_later", summary: `Customer has 3 staff and read out card ${CARD}. Call back on Friday.`, objections: [`worried about cost ${CARD}`], nextStep: "Call Friday at 10am",
    });
    assert.equal(saved.status, "CONFIRMED");
    const stored = JSON.stringify([...rows.values()]);
    assert.match(stored, /Friday/);
    assert.doesNotMatch(stored, /4111|1111/);

    const context = await fx.service.runTool("get_lead_context", scope, {});
    const memory = (context.call as Record<string, unknown>).memory as Record<string, string>;
    assert.match(memory.nextStep!, /Friday/);
    assert.doesNotMatch(JSON.stringify(memory), /4111|1111/);
    assert.equal(calls.length, 0, "no request leaves the backend while memory is saved or read");

    const viewed = await fx.service.admin.getMemory(lead.id);
    assert.equal(viewed.enabled, true);
    assert.match(viewed.memory!.next_step!, /Friday/);
    await assert.rejects(fx.service.admin.saveMemory(lead.id, { summary: "my password is hunter2" }, STAFF), /Write a summary/);
    assert.doesNotMatch(JSON.stringify((await fx.service.admin.saveMemory(lead.id, { summary: `Sent ${CARD} by mistake` }, STAFF)).memory), /4111/);
    const edited = await fx.service.admin.saveMemory(lead.id, { summary: "Has 3 staff. Prefers Friday mornings.", nextStep: "Call Friday 9am" }, STAFF);
    assert.equal(edited.memory.call_count, 1);
    assert.match(JSON.stringify((await fx.service.runTool("get_lead_context", scope, {})).call), /Friday mornings/);

    await fx.service.admin.deleteMemory(lead.id, STAFF);
    assert.equal(rows.size, 0);
    assert.equal("memory" in ((await fx.service.runTool("get_lead_context", scope, {})).call as Record<string, unknown>), false);
  } finally { globalThis.fetch = realFetch; }
});

test("with memory off nothing is saved or shown, and a failing store never fails the call", async () => {
  const off = salesFixture();
  const offCall = await dialledCall(off);
  const offScope = verifyScopeToken(offCall.scopeToken, off.config().scopeSecret!, off.now())!;
  assert.equal((await off.service.runTool("record_call_outcome", offScope, { outcome: "interested", summary: "Wants a demo", objections: [], nextStep: "" })).status, "CONFIRMED");
  assert.equal("memory" in ((await off.service.runTool("get_lead_context", offScope, {})).call as Record<string, unknown>), false);
  assert.deepEqual(await off.service.admin.getMemory(offCall.lead.id), { enabled: false, memory: null });

  const broken: LeadMemoryStore = { get: async () => { throw new Error("db down"); }, save: async () => { throw new Error("db down"); }, delete: async () => { throw new Error("db down"); } };
  const fx = salesFixture({}, undefined, { memoryStore: broken });
  const { scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
  assert.equal((await fx.service.runTool("get_lead_context", scope, {})).status, "OK");
  assert.equal((await fx.service.runTool("record_call_outcome", scope, { outcome: "interested", summary: "Wants a demo", objections: [], nextStep: "" })).status, "CONFIRMED");
});
