import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { DemoSlot } from "../src/modules/sales/demo-calendar.js";
import type { MessageSender } from "../src/modules/sales/message-sender.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { createSalesService } from "../src/modules/sales/service.js";
import { fakeCalendar } from "./helpers/fake-calendar.js";
import { approvedPlan, dialledCall, fakeBridge, MONDAY_MORNING, salesFixture, STAFF, TENANT } from "./helpers/sales-fixture.js";

const SLOT: DemoSlot = { slotId: "slot-a", startsAt: "2026-12-07T23:00:00.000Z", endsAt: "2026-12-07T23:30:00.000Z" };

async function setup() {
  const cal = fakeCalendar([SLOT]);
  const sent: string[] = [];
  const messageSender: MessageSender = { async send(input) { sent.push(input.key); return { ok: true }; } };
  const fx = salesFixture({}, undefined, { calendar: cal.calendar, messageSender });
  const first = await dialledCall(fx);
  const scope = verifyScopeToken(first.scopeToken, fx.config().scopeSecret!, fx.now())!;
  const run = () => fx.service.runTool("send_demo_link", scope, { channel: "email", contactAgreed: true });
  return { fx, cal, sent, scope, run, messageSender, lead: first.lead };
}

test("nothing is sent once the lead has paid, and the block shows in the exceptions list", async () => {
  const c = await setup();
  const stored = c.fx.state.leads.get(c.lead.id)!;
  c.fx.state.leads.set(c.lead.id, { ...stored, stage: "paid" });
  assert.equal((await c.run()).code, "CONVERTED");
  assert.equal(c.sent.length, 0);
  const { exceptions } = await c.fx.service.admin.exceptions();
  assert.deepEqual(exceptions.map(item => [item.type, item.state, item.code]), [["demo_link", "cancelled", "CONVERTED"]]);
});

test("asking for a link records consent for that message only, and it can be withdrawn", async () => {
  const c = await setup();
  assert.equal((await c.run()).status, "CONFIRMED");
  const { consents } = await c.fx.service.admin.consents(c.lead.id);
  assert.deepEqual(consents.map(item => [item.channel, item.purpose, item.status]), [["email", "requested", "granted"]]);
  const lead = (await c.fx.repository.getLead(TENANT, c.lead.id))!;
  assert.equal((await c.fx.service.messaging.blockedReason(TENANT, lead, "email", "marketing"))?.code, "NO_MARKETING_CONSENT");
  await c.fx.service.admin.recordConsent(lead.id, { channel: "email", purpose: "requested", status: "withdrawn", evidence: "Replied asking us to stop" }, STAFF);
  assert.equal((await c.fx.service.messaging.blockedReason(TENANT, lead, "email", "requested"))?.code, "CONSENT_WITHDRAWN");
});

test("after a restart the same link is not sent again", async () => {
  const c = await setup();
  assert.equal((await c.run()).status, "CONFIRMED");
  const restarted = createSalesService({ repository: c.fx.repository, config: () => c.fx.config(), now: () => c.fx.now(), newId: randomUUID, messageSender: c.messageSender });
  assert.equal((await restarted.runTool("send_demo_link", c.scope, { channel: "email", contactAgreed: true })).status, "ALREADY_RECORDED");
  assert.equal(c.sent.length, 1);
});

test("two people can not book one demo time", async () => {
  const c = await setup();
  c.fx.setClock(MONDAY_MORNING);
  await approvedPlan(c.fx, { phone: "+61498765432", email: "second@example.test" });
  const bridge = fakeBridge();
  await c.fx.service.worker.processDueCallPlans(bridge);
  const second = verifyScopeToken(bridge.dials[0]!.scopeToken, c.fx.config().scopeSecret!, c.fx.now())!;
  const run = (scope: typeof second, name: "offer_demo_slots" | "hold_demo_slot", args: unknown = {}) => c.fx.service.runTool(name, scope, args);
  await run(c.scope, "offer_demo_slots");
  await run(second, "offer_demo_slots");
  const results = await Promise.all([run(c.scope, "hold_demo_slot", { slotId: "slot-a" }), run(second, "hold_demo_slot", { slotId: "slot-a" })]);
  assert.equal(results.filter(result => result.status === "CONFIRMED" || result.status === "OK").length, 1, JSON.stringify(results));
});
