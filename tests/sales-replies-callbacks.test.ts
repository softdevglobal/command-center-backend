import assert from "node:assert/strict";
import test from "node:test";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { dialledCall, salesFixture, MONDAY_MORNING, TEST_PHONE } from "./helpers/sales-fixture.js";

test("a callback outside calling hours is refused, so another time is agreed", async () => {
  const fx = salesFixture();
  const { lead, scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
  const ask = (localDateTime: string) => fx.service.runTool("schedule_follow_up", scope, { expectedVersion: fx.state.leads.get(lead.id)!.version, localDateTime, reason: "Asked for a callback", contactAgreed: true });
  // A Sunday, then a weekday evening.
  for (const at of ["2026-12-13T11:00", "2026-12-08T20:00"]) assert.equal((await ask(at)).code, "OUTSIDE_CALLING_WINDOW", at);
  assert.equal((await ask("2026-12-08T10:00")).status, "CONFIRMED");
});

async function replies() {
  const fx = salesFixture();
  const lead = await fx.createLead();
  const at = fx.now().toISOString();
  await fx.repository.insertTask({ id: "follow-1", tenantId: fx.config().tenantId!, leadId: lead.id, type: "follow_up", dueAt: "2026-12-09T00:00:00.000Z", status: "pending", attempts: 0, leaseUntil: null, dedupeKey: "follow-1", notes: "Call back", createdByType: "human", createdBy: "x", lastErrorCode: null, createdAt: at, updatedAt: at });
  const send = (message: string, sender = TEST_PHONE) => fx.service.handleSmsReply({ sender, message, receivedAt: MONDAY_MORNING, idempotencyKey: "key-0000-0001" });
  const tasks = () => [...fx.state.tasks.values()];
  const followUp = () => tasks().find(task => task.id === "follow-1")!.status;
  const optOuts = () => fx.state.audit.filter(entry => entry.action === "contact.suppressed").length;
  return { fx, lead, send, tasks, followUp, optOuts };
}

test("a reply cancels the queued follow-up and makes one staff task, without keeping the words", async () => {
  const c = await replies();
  // Also in the local form of the number.
  assert.equal((await c.send("Yes, call me next week", "0412 345 678")).status, "processed");
  await c.send("Yes, call me next week");
  assert.equal(c.followUp(), "cancelled");
  assert.equal(c.tasks().filter(task => task.type === "handover").length, 1);
  assert.doesNotMatch(JSON.stringify(c.tasks()), /next week/);
});

test("asking to stop opts the number out, once", async () => {
  for (const text of ["STOP", "Please stop", "stop texting me", "Don't contact me again"]) {
    const c = await replies();
    await c.send(text);
    await c.send(text);
    assert.equal(c.optOuts(), 1, text);
    assert.equal(c.followUp(), "cancelled", text);
  }
});

test("an ordinary reply that uses the word stop does not opt out", async () => {
  const c = await replies();
  await c.send("I'll stop by tomorrow");
  assert.equal(c.fx.state.suppressions.size, 0);
});

test("a number with no lead changes nothing, but its stop is kept", async () => {
  const c = await replies();
  assert.equal((await c.send("hello", "+61400000000")).status, "ignored");
  assert.equal(c.fx.state.suppressions.size, 0);
  await c.send("STOP", "+61400000000");
  assert.equal(c.fx.state.suppressions.size, 1);
  assert.equal(c.followUp(), "pending");
});
