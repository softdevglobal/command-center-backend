import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express, { type RequestHandler } from "express";
import { linkSignature, signLinkRequest, verifyLinkRequest } from "../src/modules/agent-link/signing.js";
import { createTradeTaskSender, type LinkTask, type SendResult, type TaskSender } from "../src/modules/agent-link/task-sender.js";
import type { SuperAgentConfig } from "../src/modules/super-agent/config.js";
import { createSuperAgent } from "../src/modules/super-agent/orchestrator.js";
import { maySend, policyFor } from "../src/modules/super-agent/policy-gate.js";
import { createAgentLinkRouter } from "../src/routes/agent-link.routes.js";
import { createSuperAgentRouter } from "../src/routes/super-agent.routes.js";
import { createMemorySuperAgentRepository } from "./helpers/memory-super-agent-repository.js";
import { listen } from "./helpers/sales-fixture.js";

const EVENTS_SECRET = "trade-events-secret-for-tests-only-012345";
const ADMIN = "super-admin-user-id";

function fakeSender(results: SendResult[] = []) {
  const sent: LinkTask[] = [];
  const sender: TaskSender = { async send(task) { sent.push(task); return results.shift() ?? { outcome: "done", code: "done" }; } };
  return { sender, sent, results };
}

function superAgentFixture(results: SendResult[] = []) {
  let clock = new Date("2026-12-07T00:00:00.000Z");
  const memory = createMemorySuperAgentRepository(() => clock);
  const link = fakeSender(results);
  const guidance: string[] = [];
  const agent = createSuperAgent({
    repository: memory.repository, sender: link.sender, now: () => clock, newId: randomUUID,
    guidance: async question => { guidance.push(question); return { passages: [{ title: "Mailbox reconnect guide" }] }; },
  });
  return {
    ...memory, agent, link, guidance,
    now: () => clock,
    advance(ms: number) { clock = new Date(clock.getTime() + ms); },
  };
}

const report = (type: "mailbox.disconnected" | "mailbox.reconnected" | "mailbox.removed", businessId = "biz_test_1", eventId = randomUUID()) => ({
  eventId, type, product: "trade", businessId, occurredAt: "2026-12-07T00:00:00.000Z",
  detail: { connectionId: "conn_test_1", provider: "google", code: "TOKEN_REVOKED" },
});

test("agent-link signatures cover the exact bytes and expire after five minutes", () => {
  const now = new Date("2026-12-07T00:00:00.000Z");
  const body = JSON.stringify(report("mailbox.disconnected"));
  const headers = signLinkRequest(EVENTS_SECRET, body, now);
  const timestamp = headers["x-bmspro-link-timestamp"];
  const signature = headers["x-bmspro-link-signature"];
  assert.equal(verifyLinkRequest({ secret: EVENTS_SECRET, rawBody: body, timestamp, signature, now }), true);
  assert.equal(verifyLinkRequest({ secret: EVENTS_SECRET, rawBody: body + " ", timestamp, signature, now }), false);
  assert.equal(verifyLinkRequest({ secret: "another-secret-that-is-long-enough-0000", rawBody: body, timestamp, signature, now }), false);
  assert.equal(verifyLinkRequest({ secret: EVENTS_SECRET, rawBody: body, timestamp, signature, now: new Date(now.getTime() + 301_000) }), false);
  assert.match(linkSignature(EVENTS_SECRET, 1, "{}"), /^v1=[a-f0-9]{64}$/);
});

test("the policy gate allows only listed actions, and checks again before sending", () => {
  assert.equal(policyFor("owner.notify_mailbox_reconnect"), "needs_approval");
  assert.equal(policyFor("owner.delete_account"), "blocked");
  assert.equal(policyFor("constructor"), "blocked");
  assert.equal(maySend("owner.notify_mailbox_reconnect", "needs_approval"), true);
  assert.equal(maySend("owner.notify_mailbox_reconnect", "allow"), false);
  assert.equal(maySend("owner.delete_account", "allow"), false);
});

test("repeated reports open one incident with one action waiting for approval", async () => {
  const fx = superAgentFixture();
  const first = report("mailbox.disconnected");
  assert.deepEqual(await fx.agent.receive(first), { duplicate: false });
  assert.deepEqual(await fx.agent.receive(first), { duplicate: true });
  await fx.agent.receive(report("mailbox.disconnected"));
  assert.equal((await fx.agent.processEvents()).processed, 2);
  assert.equal(fx.state.incidents.size, 1);
  const actions = [...fx.state.actions.values()];
  assert.equal(actions.length, 1);
  assert.deepEqual([actions[0]!.type, actions[0]!.status, actions[0]!.policyResult], ["owner.notify_mailbox_reconnect", "awaiting_approval", "needs_approval"]);
  assert.deepEqual(actions[0]!.payload, { connectionId: "conn_test_1" });
  // Nothing is sent until a person approves.
  assert.equal((await fx.agent.sendActions()).claimed, 0);
  assert.equal(fx.link.sent.length, 0);
  assert.equal(fx.guidance.length, 1);
  assert.ok(fx.state.audit.some(entry => entry.event === "incident.guidance" && entry.detail.titles === "Mailbox reconnect guide"));
  await assert.rejects(fx.agent.receive({ ...report("mailbox.disconnected"), detail: { email: "owner@example.test" } }));
});

test("an approved action is sent once, and the owner's reconnect resolves the incident", async () => {
  const fx = superAgentFixture();
  await fx.agent.receive(report("mailbox.disconnected"));
  await fx.agent.processEvents();
  const action = [...fx.state.actions.values()][0]!;
  await assert.rejects(fx.agent.reject(action.id, {}, ADMIN), (error: unknown) => (error as { code?: string }).code === "REASON_REQUIRED");
  assert.equal((await fx.agent.approve(action.id, { note: "Owner should reconnect" }, ADMIN)).action.status, "approved");
  await assert.rejects(fx.agent.approve(action.id, {}, ADMIN), (error: unknown) => (error as { code?: string }).code === "NOT_AWAITING_APPROVAL");
  assert.equal((await fx.agent.sendActions()).done, 1);
  assert.equal(fx.link.sent.length, 1);
  assert.deepEqual({ actionId: fx.link.sent[0]!.actionId, type: fx.link.sent[0]!.type, businessId: fx.link.sent[0]!.businessId }, { actionId: action.id, type: "owner.notify_mailbox_reconnect", businessId: "biz_test_1" });
  assert.equal(fx.state.actions.get(action.id)!.status, "done");
  assert.equal((await fx.agent.sendActions()).claimed, 0);

  await fx.agent.receive(report("mailbox.reconnected"));
  await fx.agent.processEvents();
  const incident = [...fx.state.incidents.values()][0]!;
  assert.equal(incident.status, "resolved");
  // A new disconnect after that is a new incident.
  await fx.agent.receive(report("mailbox.disconnected"));
  await fx.agent.processEvents();
  assert.equal(fx.state.incidents.size, 2);
});

test("reconnecting before approval withdraws the action, and a reconnect with nothing open is ignored", async () => {
  const fx = superAgentFixture();
  await fx.agent.receive(report("mailbox.reconnected"));
  assert.equal((await fx.agent.processEvents()).ignored, 1);
  await fx.agent.receive(report("mailbox.disconnected"));
  await fx.agent.processEvents();
  await fx.agent.receive(report("mailbox.reconnected"));
  await fx.agent.processEvents();
  assert.equal([...fx.state.actions.values()][0]!.status, "cancelled");
});

test("removing the mailbox on purpose closes the incident and withdraws the unsent action", async () => {
  const fx = superAgentFixture();
  await fx.agent.receive(report("mailbox.disconnected"));
  await fx.agent.processEvents();
  await fx.agent.receive(report("mailbox.removed"));
  assert.equal((await fx.agent.processEvents()).processed, 1);
  const incident = [...fx.state.incidents.values()][0]!;
  assert.equal(incident.status, "closed");
  const action = [...fx.state.actions.values()][0]!;
  assert.deepEqual([action.status, action.decisionNote], ["cancelled", "The owner removed the mailbox."]);
  assert.ok(fx.state.audit.some(entry => entry.event === "incident.closed"));
  assert.equal((await fx.agent.sendActions()).claimed, 0);
});

test("failed sends back off and then go to the exception queue, where a person can retry", async () => {
  const fx = superAgentFixture([
    { outcome: "retry", code: "PRODUCT_UNREACHABLE" }, { outcome: "exception", code: "TASK_REJECTED" }, { outcome: "done", code: "done" },
  ]);
  await fx.agent.receive(report("mailbox.disconnected"));
  await fx.agent.processEvents();
  const action = [...fx.state.actions.values()][0]!;
  await fx.agent.approve(action.id, {}, ADMIN);
  assert.equal((await fx.agent.sendActions()).retrying, 1);
  assert.equal((await fx.agent.sendActions()).claimed, 0, "waits for the back-off");
  fx.advance(3 * 60_000);
  assert.equal((await fx.agent.sendActions()).exceptions, 1);
  assert.equal(fx.state.actions.get(action.id)!.status, "exception");
  assert.equal((await fx.agent.overview({})).exceptions.length, 1);
  assert.equal((await fx.agent.retry(action.id, ADMIN)).action.status, "approved");
  assert.equal((await fx.agent.sendActions()).done, 1);
  await assert.rejects(fx.agent.retry(action.id, ADMIN), (error: unknown) => (error as { code?: string }).code === "NOT_IN_EXCEPTIONS");
});

test("pausing stops sending; approvals wait until it resumes", async () => {
  const fx = superAgentFixture();
  await fx.agent.receive(report("mailbox.disconnected"));
  await fx.agent.processEvents();
  const action = [...fx.state.actions.values()][0]!;
  await fx.agent.approve(action.id, {}, ADMIN);
  await fx.agent.setPaused({ paused: true }, ADMIN);
  assert.equal((await fx.agent.sendActions()).skipped, "PAUSED");
  assert.equal(fx.link.sent.length, 0);
  await fx.agent.setPaused({ paused: false }, ADMIN);
  assert.equal((await fx.agent.sendActions()).done, 1);
});

test("the Trade task sender maps replies to done, retry or exception and signs each task", async () => {
  const replies: [number, unknown][] = [[200, { status: "done" }], [200, { status: "duplicate" }], [503, {}], [429, {}], [401, { code: "BAD_SIGNATURE" }], [200, { status: "rejected", code: "NO_ADMINS" }]];
  const seen: Headers[] = [];
  const sender = createTradeTaskSender({
    baseUrl: "https://trade.example.test", secret: "trade-tasks-secret-for-tests-only-0123456",
    fetcher: (async (_url: string, init: RequestInit) => {
      seen.push(new Headers(init.headers));
      const [status, body] = replies.shift()!;
      return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }) as unknown as typeof fetch,
  });
  const task: LinkTask = { actionId: randomUUID(), type: "owner.notify_mailbox_reconnect", product: "trade", businessId: "biz_test_1", incidentId: randomUUID(), payload: {}, issuedAt: new Date().toISOString() };
  const outcomes = [];
  for (let i = 0; i < 6; i++) outcomes.push((await sender.send(task)).outcome);
  assert.deepEqual(outcomes, ["done", "done", "retry", "retry", "exception", "exception"]);
  assert.match(seen[0]!.get("x-bmspro-link-signature") ?? "", /^v1=[a-f0-9]{64}$/);
  const unreachable = createTradeTaskSender({ baseUrl: "https://trade.example.test", secret: "x".repeat(40), fetcher: (async () => { throw new Error("down"); }) as unknown as typeof fetch });
  assert.deepEqual(await unreachable.send(task), { outcome: "retry", code: "PRODUCT_UNREACHABLE" });
});

const config = (overrides: Partial<SuperAgentConfig> = {}): SuperAgentConfig => ({
  enabled: true, workerEnabled: true, tradeEventsSecret: EVENTS_SECRET, tradeTasksSecret: "trade-tasks-secret-for-tests-only-0123456", tradeUrl: "https://trade.example.test", ...overrides,
});

test("the report endpoint checks product, signature and body before storing", async () => {
  const fx = superAgentFixture();
  let current = config();
  const app = express();
  app.use("/api/agent-link/events", express.raw({ type: "application/json", limit: "16kb" }));
  app.use("/api/agent-link", createAgentLinkRouter({ superAgent: fx.agent, config: () => current, now: fx.now }));
  const server = await listen(app);
  const post = (body: unknown, options: { product?: string; secret?: string } = {}) => {
    const raw = JSON.stringify(body);
    return fetch(`${server.url}/api/agent-link/events`, {
      method: "POST", body: raw,
      headers: { "Content-Type": "application/json", "x-bmspro-product": options.product ?? "trade", ...signLinkRequest(options.secret ?? EVENTS_SECRET, raw, fx.now()) },
    });
  };
  try {
    const event = report("mailbox.disconnected");
    assert.equal((await post(event, { secret: "x".repeat(40) })).status, 401);
    assert.equal((await post(event, { product: "black" })).status, 403);
    assert.equal((await post({ ...event, product: "black" })).status, 403);
    assert.equal((await post({ ...event, eventId: "not-a-uuid" })).status, 400);
    assert.equal((await post(event)).status, 202);
    assert.equal((await post(event)).status, 200);
    assert.equal(fx.state.events.size, 1);
    current = config({ enabled: false });
    assert.equal((await post(report("mailbox.disconnected"))).status, 404);
  } finally { await server.close(); }
});

test("only a signed-in super admin can review the Super Agent; the setup secret cannot act as a person", async () => {
  const fx = superAgentFixture();
  await fx.agent.receive(report("mailbox.disconnected"));
  await fx.agent.processEvents();
  const authenticate: RequestHandler = (req, res, next) => {
    const who = req.header("x-test-auth");
    if (who === "setup") res.locals.superAdminAuth = { kind: "setup-secret" };
    else if (who === "admin") res.locals.superAdminAuth = { kind: "bearer", user: { id: ADMIN }, roles: ["super_admin"] };
    else if (who === "staff") res.locals.superAdminAuth = { kind: "bearer", user: { id: "staff" }, roles: ["staff"] };
    next();
  };
  const app = express();
  app.use(express.json());
  app.use("/api/super-agent", createSuperAgentRouter({ superAgent: fx.agent, authenticate, config: () => config() }));
  const server = await listen(app);
  const call = async (method: string, path: string, who: string, body?: unknown) => {
    const response = await fetch(`${server.url}/api/super-agent${path}`, { method, headers: { "x-test-auth": who, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() as Record<string, any> };
  };
  try {
    assert.equal((await call("GET", "/incidents", "setup")).status, 403);
    assert.equal((await call("GET", "/incidents", "staff")).status, 403);
    const overview = await call("GET", "/incidents?status=open", "admin");
    assert.equal(overview.body.incidents.length, 1);
    const actionId = overview.body.incidents[0].actions[0].id;
    assert.equal((await call("POST", `/actions/${actionId}/approve`, "setup", {})).status, 403);
    const approved = await call("POST", `/actions/${actionId}/approve`, "admin", {});
    assert.equal(approved.body.action.decidedBy, ADMIN);
    const detail = await call("GET", `/incidents/${overview.body.incidents[0].id}`, "admin");
    assert.ok(detail.body.audit.some((entry: { event: string; actorId: string }) => entry.event === "action.approved" && entry.actorId === ADMIN));
    assert.equal((await call("GET", "/incidents/not-an-id", "admin")).status, 404);
    assert.equal((await call("POST", "/settings/pause", "admin", { paused: true })).body.paused, true);
  } finally { await server.close(); }
});
