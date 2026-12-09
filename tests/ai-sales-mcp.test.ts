import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { phoneHash } from "../src/modules/sales/phone.js";
import { createScopeToken } from "../src/modules/sales/scope-token.js";
import { createSalesTradeMcpRouter } from "../src/routes/ai/sales-trade-mcp.routes.js";
import { dialledCall, listen, salesFixture, STAFF, TENANT, TEST_PHONE } from "./helpers/sales-fixture.js";

async function mcpServer(fx: ReturnType<typeof salesFixture>) {
  const app = express();
  app.use(express.json());
  app.use("/ai/mcp/sales/trade", createSalesTradeMcpRouter({ service: fx.service, config: fx.config, now: fx.now }));
  const server = await listen(app);
  return { ...server, endpoint: `${server.url}/ai/mcp/sales/trade/` };
}

async function connect(endpoint: string, token: string) {
  const client = new Client({ name: "sales-bridge-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), { requestInit: { headers: { Authorization: `Bearer ${token}` } } });
  await client.connect(transport as unknown as Transport);
  return client;
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  // The MCP SDK refuses arguments that do not match the tool's schema before the tool runs.
  if (result.isError) return { status: "REJECTED", code: "INVALID_ARGUMENTS" } as Record<string, unknown> & { status: string; code?: string };
  const content = result.content as { type: string; text: string }[];
  return JSON.parse(content[0]!.text) as Record<string, unknown> & { status: string; code?: string };
}

test("the sales tools are closed when disabled, unconfigured or called without this call's token", async () => {
  const fx = salesFixture();
  const { scopeToken } = await dialledCall(fx);
  const server = await mcpServer(fx);
  const post = (token?: string) => fetch(server.endpoint, {
    method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  try {
    assert.equal((await post()).status, 401);
    assert.equal((await post("sst1.not-a-real-token.signature")).status, 401);
    const forged = createScopeToken({ product: "trade", tenantId: TENANT, leadId: "a".repeat(64), planId: "b".repeat(64), callId: randomUUID(), phone: TEST_PHONE }, "a-different-secret-that-is-long-enough-000", fx.now());
    assert.equal((await post(forged)).status, 401);
    fx.advance(61 * 60_000);
    assert.equal((await post(scopeToken)).status, 401, "tokens expire after an hour");
    fx.setClock("2026-12-07T00:15:00.000Z");
    assert.equal((await fetch(server.endpoint, { headers: { Authorization: `Bearer ${scopeToken}` } })).status, 405);
    fx.setConfig({ scopeSecret: null });
    assert.equal((await post(scopeToken)).status, 503);
    fx.setConfig({ enabled: false });
    assert.equal((await post(scopeToken)).status, 404);
  } finally { await server.close(); }
});

test("a call reads its own lead, saves answers once, and books one follow-up", async () => {
  const fx = salesFixture();
  const { lead, scopeToken, dial } = await dialledCall(fx);
  const server = await mcpServer(fx);
  const client = await connect(server.endpoint, scopeToken);
  try {
    const names = (await client.listTools()).tools.map(tool => tool.name).sort();
    assert.deepEqual(names, ["get_lead_context", "get_next_action", "get_plan_facts", "record_call_outcome", "request_human_handoff", "save_qualification", "schedule_follow_up", "search_sales_knowledge", "stop_recording", "suppress_contact"]);

    const context = await call(client, "get_lead_context");
    assert.equal(context.status, "OK");
    const { id, product, phone, timezone } = context.lead as Record<string, unknown>;
    assert.deepEqual({ id, product, phone, timezone }, { id: lead.id, product: "trade", phone: TEST_PHONE, timezone: "Australia/Sydney" });
    assert.equal(dial.leadId, lead.id);

    const saved = await call(client, "save_qualification", { expectedVersion: 1, qualification: { decisionMaker: true, teamSize: 4 } });
    assert.equal(saved.status, "CONFIRMED");
    assert.equal((await call(client, "save_qualification", { expectedVersion: 1, qualification: { teamSize: 5 } })).code, "VERSION_CONFLICT");
    assert.equal((await call(client, "save_qualification", { expectedVersion: 2, qualification: { teamSize: 5 }, stage: "paid" })).code, "INVALID_ARGUMENTS");

    const outcome = await call(client, "record_call_outcome", { outcome: "interested", summary: "Wants a demo next week." });
    assert.deepEqual(outcome, { status: "CONFIRMED", stage: "qualify" });
    assert.equal((await call(client, "record_call_outcome", { outcome: "not_interested" })).status, "ALREADY_RECORDED");
    assert.equal(fx.state.outcomes.length, 1);
    assert.equal(fx.state.leads.get(lead.id)!.stage, "qualify");

    const version = (fx.state.leads.get(lead.id)!).version;
    assert.equal((await call(client, "schedule_follow_up", { expectedVersion: version, localDateTime: "2026-12-08T10:00", reason: "Demo", contactAgreed: false })).code, "INVALID_ARGUMENTS");
    const booked = await call(client, "schedule_follow_up", { expectedVersion: version, localDateTime: "2026-12-08T10:00", reason: "Demo", contactAgreed: true });
    assert.equal(booked.status, "CONFIRMED");
    assert.equal(booked.dueAt, "2026-12-07T23:00:00.000Z");
    const again = await call(client, "schedule_follow_up", { expectedVersion: version + 1, localDateTime: "2026-12-09T10:00", reason: "Demo", contactAgreed: true });
    assert.equal(again.status, "ALREADY_RECORDED");
    assert.equal([...fx.state.tasks.values()].filter(task => task.status === "pending").length, 1);

    const next = await call(client, "get_next_action");
    assert.equal(next.followUpConfirmed, true);
    const knowledge = await call(client, "search_sales_knowledge", { question: "How much is the starter plan?" });
    assert.equal(knowledge.status, "FOUND");
    assert.deepEqual(fx.searches, ["How much is the starter plan?"]);
  } finally { await client.close(); await server.close(); }
});

test("pausing stops every write except an opt-out, which is honoured straight away", async () => {
  const fx = salesFixture();
  const { lead, scopeToken } = await dialledCall(fx);
  await fx.service.admin.setPaused({ paused: true }, STAFF);
  const server = await mcpServer(fx);
  const client = await connect(server.endpoint, scopeToken);
  try {
    assert.equal((await call(client, "save_qualification", { expectedVersion: 1, qualification: { teamSize: 3 } })).code, "SALES_PAUSED");
    assert.equal((await call(client, "record_call_outcome", { outcome: "interested" })).code, "SALES_PAUSED");
    assert.equal((await call(client, "suppress_contact", { reason: "opt_out" })).status, "CONFIRMED");
    assert.equal(await fx.repository.isSuppressed(TENANT, "trade", phoneHash(TEST_PHONE)), true);
    assert.equal(await fx.repository.getPermissionStatus(lead.id, "call"), "refused");
  } finally { await client.close(); await server.close(); }
});

test("a token stops working when its lead is deleted or its number changes", async () => {
  const fx = salesFixture();
  const { lead, scopeToken } = await dialledCall(fx);
  const server = await mcpServer(fx);
  const client = await connect(server.endpoint, scopeToken);
  try {
    const stored = fx.state.leads.get(lead.id)!;
    stored.phone = "+61498765432";
    assert.equal((await call(client, "get_lead_context")).code, "SCOPE_CHANGED");
    stored.phone = TEST_PHONE;
    stored.deletedAt = fx.now().toISOString();
    assert.equal((await call(client, "get_lead_context")).code, "SCOPE_CHANGED");
  } finally { await client.close(); await server.close(); }
});

test("the booking and link tools are listed only when a calendar and a sender are really connected", async () => {
  const { fakeCalendar } = await import("./helpers/fake-calendar.js");
  const full = salesFixture({}, undefined, { calendar: fakeCalendar([]).calendar, messageSender: { async send() { return { ok: true }; } } });
  const { scopeToken } = await dialledCall(full);
  const server = await mcpServer(full);
  const client = await connect(server.endpoint, scopeToken);
  try {
    const names = (await client.listTools()).tools.map(tool => tool.name);
    for (const name of ["offer_demo_slots", "hold_demo_slot", "confirm_demo_booking", "send_demo_link"]) assert.ok(names.includes(name), name);
  } finally { await client.close(); await server.close(); }

  // A calendar with no provider chosen, or a sender with no link switch, shows nothing.
  const off = salesFixture({ calendarProvider: "none", demoLinksEnabled: false }, undefined, { calendar: fakeCalendar([]).calendar, messageSender: { async send() { return { ok: true }; } } });
  assert.deepEqual(off.service.availableTools().filter(name => /demo/.test(name)), []);
});
