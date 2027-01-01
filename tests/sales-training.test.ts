import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { createCallLessons, createSalesTrainingService, type Decision, type PublishedLesson, type Rollout } from "../src/modules/sales/training.js";
import { createSalesTrainingRouter } from "../src/routes/sales/training.routes.js";
import { createCallScriptsService } from "../src/modules/sales/call-scripts-service.js";
import { listen, TENANT } from "./helpers/sales-fixture.js";
import { createMemoryCallScriptRepository } from "./helpers/memory-call-script-repository.js";

const ID = "11111111-1111-4111-8111-111111111111";
const published = (patch: Partial<PublishedLesson> = {}): PublishedLesson => ({
  lessonId: ID, version: 1, revision: 1, title: "Busy caller", issue: "Talked too long", lesson: "Offer a callback when the person says they are busy.",
  sourceRef: "", publishedBy: "trade-publisher", publishedAt: "2026-12-30T00:00:00Z", ...patch,
});
const REVIEWER = { id: "cc-1", email: "reviewer@example.com" };

function setup(options: { lessons?: PublishedLesson[]; rollouts?: Rollout[]; email?: string | null } = {}) {
  const decisions: Decision[] = [];
  const removed: string[] = [];
  const service = createSalesTrainingService({
    repository: {
      published: async () => options.lessons ?? [published()],
      rollouts: async () => options.rollouts ?? [],
      decide: async (_tenant, decision) => { decisions.push(decision); },
      remove: async (_tenant, lessonId, version, actor) => { removed.push(`${lessonId}:${version}:${actor}`); },
    },
    tenantId: () => "tenant-a",
    tradeEmail: async () => (options.email === undefined ? "author@example.com" : options.email),
  });
  return { service, decisions, removed };
}
const code = (expected: string) => (error: unknown) => (error as { code?: string }).code === expected;

test("a lesson with no decision is waiting, and only active lessons are returned for calls", async () => {
  assert.equal((await setup().service.lessons()).lessons[0]?.status, "pending");
  assert.deepEqual(await setup().service.active(), { instructionVersion: null, lessons: [] });
  const active = setup({ rollouts: [{ lessonId: ID, version: 1, status: "active", reviewedBy: "cc-1", reviewedAt: "", reviewNote: "", activatedAt: "" }] });
  const result = await active.service.active();
  assert.equal(result.lessons.length, 1);
  assert.match(result.instructionVersion ?? "", /^[0-9a-f]{16}$/);
});

test("a super admin can publish the lesson, with the status they saw", async () => {
  const { service, decisions } = setup();
  await service.decide(ID, 1, "approve", { expectedStatus: "pending" }, REVIEWER);
  assert.deepEqual(decisions, [{ lessonId: ID, version: 1, action: "approve", actor: "reviewer@example.com", note: "", expected: "pending" }]);
});

test("the lesson creator can publish their own lesson", async () => {
  const { service, decisions } = setup({ email: "reviewer@example.com" });
  await service.decide(ID, 1, "approve", { expectedStatus: "pending" }, REVIEWER);
  assert.equal(decisions.length, 1);
});

test("prices and offers are refused, a rejection needs a reason, and only published versions can be decided", async () => {
  for (const lesson of ["Tell them the plan is $29 a month.", "Say it costs AUD 29.", "Send them to www.example.com today.", "Say they can have the first month free."]) {
    const env = setup({ lessons: [published({ lesson })] });
    await assert.rejects(env.service.decide(ID, 1, "approve", { expectedStatus: "pending" }, REVIEWER), code("TRAINING_LESSON_WORDING"));
    assert.equal(env.decisions.length, 0);
  }
  await assert.rejects(setup().service.decide(ID, 1, "reject", { expectedStatus: "pending" }, REVIEWER), code("TRAINING_REASON_REQUIRED"));
  await assert.rejects(setup().service.decide(ID, 2, "approve", { expectedStatus: "pending" }, REVIEWER), code("TRAINING_LESSON_NOT_PUBLISHED"));
});

test("only a rejected lesson can be deleted", async () => {
  const rollout = (status: Rollout["status"]): Rollout => ({ lessonId: ID, version: 1, status, reviewedBy: "r", reviewedAt: "", reviewNote: "", activatedAt: "" });
  const rejected = setup({ rollouts: [rollout("rejected")] });
  await rejected.service.remove(ID, 1, REVIEWER);
  assert.deepEqual(rejected.removed, [`${ID}:1:reviewer@example.com`]);
  for (const rollouts of [[], [rollout("active")], [rollout("retired")]]) {
    const env = setup({ rollouts });
    await assert.rejects(env.service.remove(ID, 1, REVIEWER), code("TRAINING_STALE"));
    assert.equal(env.removed.length, 0);
  }
  await assert.rejects(rejected.service.remove(ID, 2, REVIEWER), code("TRAINING_LESSON_NOT_PUBLISHED"));
});

test("the routes need a signed-in super admin", async () => {
  const app = express();
  app.use(express.json());
  app.use("/training", createSalesTrainingRouter({
    service: setup().service,
    authorize: (_req, res, next) => { res.locals.superAdminAuth = { kind: "setup-secret" }; next(); },
  }));
  const server = await listen(app);
  try {
    const response = await fetch(`${server.url}/training/lessons`);
    assert.equal(response.status, 403);
  } finally { await server.close(); }
});

test("a signed-in super admin can publish their own lesson", async () => {
  const env = setup({ email: "author@example.com" });
  const app = express();
  app.use(express.json());
  app.use("/training", createSalesTrainingRouter({
    service: env.service,
    authorize: (req, res, next) => {
      res.locals.superAdminAuth = { kind: "bearer", roles: ["super_admin"], user: { id: "cc-1", email: req.header("x-test-email") } };
      next();
    },
  }));
  const server = await listen(app);
  const approve = (email: string) => fetch(`${server.url}/training/lessons/${ID}/versions/1/approve`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-test-email": email }, body: JSON.stringify({ expectedStatus: "pending" }),
  });
  try {
    assert.equal((await approve("author@example.com")).status, 200);
    assert.equal(env.decisions.length, 1);
  } finally { await server.close(); }
});

function callSetup(options: { enabled?: boolean; broken?: boolean; lessons?: PublishedLesson[] } = {}) {
  const rollouts: Rollout[] = [{ lessonId: ID, version: 1, status: "active", reviewedBy: "r", reviewedAt: "", reviewNote: "", activatedAt: "" }];
  const lessons = createCallLessons({
    enabled: () => options.enabled ?? true,
    repository: {
      published: async () => options.lessons ?? [published()],
      rollouts: async () => { if (options.broken) throw new Error("no table"); return rollouts; },
      decide: async () => {},
      remove: async () => {},
    },
  });
  const scripts = createCallScriptsService({
    repository: createMemoryCallScriptRepository().repository, tenantId: () => TENANT, enabled: () => true, audit: async () => {}, lessons,
  });
  const dial = () => scripts.runtime.resolveForDispatch({ planId: "plan-1", callType: "intro", returning: false });
  return { rollouts, dial, read: () => scripts.runtime.forCall(TENANT, "plan-1") };
}

test("a dialled call gets the active lessons, even with no custom script", async () => {
  const call = callSetup();
  await call.dial();
  assert.deepEqual((await call.read())?.lessons, [published().lesson]);
  await call.dial(); // a retried dial
  assert.deepEqual((await call.read())?.lessons, [published().lesson]);
});

test("a call gets no lesson when switched off, unreadable, unsafe or retired since dialling", async () => {
  for (const options of [{ enabled: false }, { broken: true }, { lessons: [published({ lesson: "Offer them the first month free." })] }]) {
    const call = callSetup(options);
    await call.dial();
    assert.equal((await call.read())?.lessons, undefined);
  }
  const retired = callSetup();
  await retired.dial();
  retired.rollouts[0]!.status = "retired";
  assert.equal((await retired.read())?.lessons, undefined);
});
