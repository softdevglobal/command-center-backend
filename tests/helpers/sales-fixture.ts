import { randomUUID } from "node:crypto";
import type { Express } from "express";
import type { DialRequest, DialResult, SalesBridgeClient } from "../../src/modules/sales/bridge-client.js";
import type { SalesConfig } from "../../src/modules/sales/config.js";
import type { ReminderDelivery, ReminderMail } from "../../src/modules/sales/reminder-mail.js";
import { createSalesService } from "../../src/modules/sales/service.js";
import type { Actor } from "../../src/modules/sales/types.js";
import { createMemorySalesRepository } from "./memory-sales-repository.js";

export const TENANT = "tenant-sales-test";
export const TEST_PHONE = "+61412345678";
export const STAFF: Actor = { type: "human", id: "trade:super-admin-uid" };

/** Monday 7 December 2026, 11:00 in Sydney: inside calling hours. */
export const MONDAY_MORNING = "2026-12-07T00:00:00.000Z";

export function testConfig(overrides: Partial<SalesConfig> = {}): SalesConfig {
  return {
    product: "trade", enabled: true, tenantId: TENANT, outboundEnabled: true, workerEnabled: true,
    testNumbers: new Set([TEST_PHONE]), anyNumber: false, blockedDates: new Set(),
    scopeSecret: "scope-secret-for-tests-only-0123456789abcdef", controlSecret: "control-secret-for-tests-only-0123456789ab",
    bridgeUrl: "https://bridge.example.test", eventsEnabled: true, eventsSecret: "events-secret-for-tests-only-0123456789abc",
    reminderEmails: [], tradeSalesUrl: "https://trade.example.test/dashboard/sales",
    ...overrides,
  };
}

export function salesFixture(overrides: Partial<SalesConfig> = {}, start = MONDAY_MORNING) {
  let clock = new Date(start);
  let config = testConfig(overrides);
  const memory = createMemorySalesRepository(() => clock);
  const searches: string[] = [];
  const planFactsList: { plan: string; price: string; trialDays?: number }[] = [{ plan: "Starter", price: "$99 AUD per month", trialDays: 14 }, { plan: "Growth", price: "$199 AUD per month" }];
  const mails: ReminderMail[] = [];
  const mailer: { next: ReminderDelivery[] } = { next: [] };
  const service = createSalesService({
    repository: memory.repository, config: () => config, now: () => clock, newId: randomUUID,
    planFacts: async plan => plan ? planFactsList.filter(fact => fact.plan.toLowerCase().includes(plan.toLowerCase())) : planFactsList,
    searchKnowledge: async query => { searches.push(query); return { status: "FOUND", passages: [{ title: "Trade plans", text: "Approved plan text." }], message: "Use only these." }; },
    reminderMailer: async mail => { mails.push(mail); return mailer.next.shift() ?? { status: "accepted" }; },
  });
  return {
    ...memory, service, searches, mails, mailer, planFactsList,
    now: () => clock,
    config: () => config,
    setClock(value: string | Date) { clock = new Date(value); },
    advance(ms: number) { clock = new Date(clock.getTime() + ms); },
    setConfig(patch: Partial<SalesConfig>) { config = { ...config, ...patch }; },
    async createLead(lead: Record<string, unknown> = {}) {
      const result = await service.admin.createLead({ requestKey: randomUUID(), lead: leadInput(lead) }, STAFF);
      return result.lead;
    },
  };
}

export function leadInput(overrides: Record<string, unknown> = {}) {
  return {
    businessName: "Test Plumbing", contactName: "Test Contact", email: "contact@example.test", phone: TEST_PHONE,
    tradeType: "Plumbing", location: "Test Suburb", timezone: "Australia/Sydney", source: "Test list", notes: "",
    nextAction: "Review lead eligibility", nextActionAt: "2026-12-08T00:00:00.000Z", ...overrides,
  };
}

export type FakeBridge = SalesBridgeClient & { dials: DialRequest[]; next: DialResult[]; statuses: Map<string, DialResult | null> };

/** A voice bridge that records each dial and answers from a queue (ANSWERED when the queue is empty). */
export function fakeBridge(): FakeBridge {
  const bridge: FakeBridge = {
    dials: [], next: [], statuses: new Map(),
    async dial(request) { bridge.dials.push(request); return bridge.next.shift() ?? { status: "ANSWERED", code: null }; },
    async status(id) { return bridge.statuses.get(id) ?? null; },
  };
  return bridge;
}

/** Creates a lead and an approved plan due at 11:10 Sydney, then moves the clock to 11:10. */
export async function approvedPlan(fx: ReturnType<typeof salesFixture>, lead: Record<string, unknown> = {}) {
  const created = await fx.createLead(lead);
  const { callPlan } = await fx.service.admin.createPlan(created.id, {
    requestKey: randomUUID(), expectedLeadVersion: created.version, localDateTime: "2026-12-07T11:10", timezone: "Australia/Sydney", reason: "Test call",
  }, STAFF);
  await fx.service.admin.approvePlan(created.id, callPlan.id, { expectedLeadVersion: created.version, testContactConfirmed: true }, STAFF);
  fx.setClock("2026-12-07T00:10:00.000Z");
  return { lead: created, plan: callPlan };
}

/** An approved plan that the worker has dialled: returns the scope token the bridge received. */
export async function dialledCall(fx: ReturnType<typeof salesFixture>) {
  const { lead, plan } = await approvedPlan(fx);
  const bridge = fakeBridge();
  const result = await fx.service.worker.processDueCallPlans(bridge);
  if (result.dialled !== 1 || !bridge.dials[0]) throw new Error("The test call was not dialled.");
  return { lead, plan, dial: bridge.dials[0], scopeToken: bridge.dials[0].scopeToken, bridge };
}

export async function listen(app: Express): Promise<{ url: string; close: () => Promise<void> }> {
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(resolve => server.once("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No test port.");
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}
