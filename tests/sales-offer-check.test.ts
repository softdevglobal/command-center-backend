import assert from "node:assert/strict";
import test from "node:test";
import { mentionsOffer, offerProblem, type Offer, type OfferRedemption, type OfferStore } from "../src/modules/sales/offer-check.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { approvedPlan, dialledCall, fakeBridge, recordDncr, salesFixture, MONDAY_MORNING, STAFF, TENANT } from "./helpers/sales-fixture.js";

// Sample offers, not real ones.
const offer = (patch: Partial<Offer> = {}): Offer => ({ offerId: "offer_001", tenantId: TENANT, description: "First month free for new businesses.", eligibility: "new_business", limit: 1, expiresAt: "2027-02-01T00:00:00Z", approved: true, ...patch });

/** The same rules as claim_sales_offer in the SQL script. */
function memoryOffers(offers: Offer[], used: OfferRedemption[] = []): OfferStore & { used: OfferRedemption[] } {
  return {
    used,
    list: async tenantId => offers.filter(item => item.tenantId === tenantId),
    redemptions: async tenantId => used.filter(item => item.tenantId === tenantId),
    async claim(entry) {
      const found = offers.find(item => item.tenantId === entry.tenantId && item.offerId === entry.offerId);
      if (!found?.approved) return "refused";
      const own = used.find(item => item.tenantId === entry.tenantId && item.leadId === entry.leadId);
      if (own) return own.offerId === entry.offerId ? "already" : "combined";
      if (used.filter(item => item.offerId === entry.offerId).length >= found.limit) return "limit";
      used.push(entry);
      return "claimed";
    },
  };
}

async function call(store: OfferStore, extra: Parameters<typeof salesFixture>[2] = {}) {
  const fx = salesFixture({}, MONDAY_MORNING, { offers: store, ...extra });
  const { lead, scopeToken } = await dialledCall(fx);
  const scope = verifyScopeToken(scopeToken, fx.config().scopeSecret!, fx.now())!;
  const check = (offerId?: string) => fx.service.runTool("check_offer", scope, offerId ? { offerId } : {});
  const accept = (offerId = "offer_001") => fx.service.runTool("accept_offer", scope, { offerId, contactAgreed: true });
  const tasks = async () => (await fx.service.admin.dueTasks()).tasks.filter(task => /offer/i.test(task.notes));
  return { fx, lead, scope, check, accept, tasks };
}

const usedBy = (leadId: string, offerId = "offer_001"): OfferRedemption => ({ tenantId: TENANT, leadId, offerId, callId: "earlier", acceptedAt: MONDAY_MORNING });

test("an approved offer is mentioned, then applies once", async () => {
  const store = memoryOffers([offer()]);
  const c = await call(store);
  const found = await c.check();
  assert.equal(found.status, "FOUND");
  assert.equal((found.offer as { offerId: string }).offerId, "offer_001");
  assert.equal(store.used.length, 0);
  assert.equal((await c.accept()).status, "CONFIRMED");
  assert.equal((await c.accept()).status, "ALREADY_RECORDED");
  assert.equal((await c.check()).status, "ALREADY_RECORDED");
  assert.equal(store.used.length, 1);
  assert.equal((await c.tasks()).length, 1);
});

test("anything not authorised is refused, says nothing about the offer and makes one staff task", async () => {
  const cases: [string, Offer[], OfferRedemption[]][] = [
    ["none exist", [], []],
    ["unapproved", [offer({ approved: false })], []],
    ["expired", [offer({ expiresAt: "2026-11-30T00:00:00Z" })], []],
    ["unreadable expiry", [offer({ expiresAt: "soon" })], []],
    ["another tenant", [offer({ tenantId: "someone-else" })], []],
    ["unknown eligibility rule", [offer({ eligibility: "vip" })], []],
    ["limit reached", [offer()], [usedBy("another-lead")]],
  ];
  for (const [label, offers, used] of cases) {
    const store = memoryOffers(offers, [...used]);
    const c = await call(store);
    for (const result of [await c.check(), await c.check("offer_001"), await c.accept()]) {
      assert.deepEqual([result.status, result.code, result.offer], ["UNAVAILABLE", "OFFER_NOT_AUTHORISED", undefined], label);
      assert.doesNotMatch(JSON.stringify(result), /month free|offer_001/, label);
    }
    assert.equal(store.used.length, used.length, label);
    assert.equal((await c.tasks()).length, 1, label);
  }
});

test("offers can not be combined", async () => {
  const store = memoryOffers([offer(), offer({ offerId: "offer_002", expiresAt: "2027-03-01T00:00:00Z" })]);
  const c = await call(store);
  assert.equal(((await c.check()).offer as { offerId: string }).offerId, "offer_001");
  assert.equal((await c.accept("offer_001")).status, "CONFIRMED");
  assert.equal((await c.accept("offer_002")).code, "OFFER_NOT_AUTHORISED");
  assert.equal((await c.check()).status, "ALREADY_RECORDED");
  assert.equal(store.used.length, 1);
});

test("a customer who already pays is not new business", () => {
  for (const stage of ["trial", "paid", "active"] as const) {
    assert.equal(offerProblem(offer(), { tenantId: TENANT, leadId: "l", stage, now: new Date(MONDAY_MORNING), used: [] }), "ineligible", stage);
  }
});

test("a failed read refuses", async () => {
  const down = async () => { throw new Error("down"); };
  const c = await call({ list: down, redemptions: down, claim: down });
  assert.equal((await c.check()).code, "OFFER_NOT_AUTHORISED");
});

test("accepting needs the person's agreement", async () => {
  const c = await call(memoryOffers([offer()]));
  assert.equal((await c.fx.service.runTool("accept_offer", c.scope, { offerId: "offer_001" })).code, "INVALID_ARGUMENTS");
});

test("an offer can not reach the call through product information", async () => {
  for (const [text, status] of [["Get 20% off today.", "NO_MATCH"], ["Your first month free.", "NO_MATCH"], ["Every plan has a free trial and quotes can show a discount line.", "FOUND"]] as const) {
    const c = await call(memoryOffers([]), { featureFacts: async () => [{ title: "Trade", text }], searchKnowledge: async () => ({ status: "FOUND", passages: [{ title: "Trade", text }], message: "" }) });
    assert.equal((await c.fx.service.runTool("get_feature_facts", c.scope, {})).status, status, text);
    assert.equal((await c.fx.service.runTool("search_sales_knowledge", c.scope, { question: "terms" })).status, status, text);
  }
  assert.equal(mentionsOffer("half price setup"), true);
});

test("the offer tools are listed only when offers are connected", () => {
  assert.ok(salesFixture({}, MONDAY_MORNING, { offers: memoryOffers([]) }).service.availableTools().includes("check_offer"));
  assert.ok(!salesFixture().service.availableTools().includes("check_offer"));
});

test("a claim that can not be confirmed is neither confirmed nor refused, and staff check it", async () => {
  const store = memoryOffers([offer()]);
  const c = await call({ ...store, claim: async () => { throw new Error("down"); } });
  for (let attempt = 0; attempt < 2; attempt++) assert.equal((await c.accept()).code, "OFFER_UNCONFIRMED");
  assert.equal((await c.tasks()).length, 1);
});

test("other wording for a deal is caught", () => {
  for (const text of ["Save 20% this week", "A discount of 20 per cent", "Free for 3 months", "We can waive the setup fee"]) assert.equal(mentionsOffer(text), true, text);
  for (const text of ["Free trial", "Quotes can show a discount line", "Feel free to ask"]) assert.equal(mentionsOffer(text), false, text);
});

test("plan facts lose only the text that promises a deal", async () => {
  const fact = { id: "1", planKey: "starter", name: "Starter", priceCents: 29900, currency: "AUD" as const, billingPeriod: "4weeks" as const, trialDays: null, includes: "Quotes and invoices", limits: "", notes: "Half price for new users.", validFrom: null, validTo: null, published: true, updatedAt: "" };
  const c = await call(memoryOffers([]), { priceCheck: { facts: async () => [fact], payment: { find: async () => [{ planCents: 29900, days: 28 }] } } });
  const text = JSON.stringify(await c.fx.service.runTool("get_plan_facts", c.scope, {}));
  assert.match(text, /Quotes and invoices/);
  assert.doesNotMatch(text, /Half price/i);
});

test("a call script that promises a deal is not used, at dial time or during the call", async () => {
  for (const [behaviourText, used] of [["Be friendly and brief.", true], ["Tell them the first month is free: 20% off.", false]] as const) {
    const script = { version: "v1", opening: behaviourText, behaviourText };
    const callScripts = { resolveForDispatch: async () => ({ script, versions: {} }), forCall: async () => script, markApplied: async () => {} };
    const c = await call(memoryOffers([]), { callScripts: callScripts as never });
    assert.equal((await c.fx.service.runTool("get_call_script", c.scope, {})).status, used ? "FOUND" : "NO_MATCH", behaviourText);

    const fx = salesFixture({}, MONDAY_MORNING, { offers: memoryOffers([]), callScripts: callScripts as never });
    await approvedPlan(fx);
    const bridge = fakeBridge();
    await fx.service.worker.processDueCallPlans(bridge);
    assert.equal("script" in bridge.dials[0]!, used, behaviourText);
  }
});

test("staff-typed call notes that promise a deal are left out of the brief", async () => {
  const fx = salesFixture({}, MONDAY_MORNING, { offers: memoryOffers([]) });
  const lead = await fx.createLead();
  const { callPlan } = await fx.service.admin.createPlan(lead.id, {
    requestKey: "11111111-1111-4111-8111-111111111111", expectedLeadVersion: lead.version, localDateTime: "2026-12-07T11:10", timezone: "Australia/Sydney", reason: "Test call",
    objective: "Offer 20% off", talkingPoints: ["Ask about quoting", "First month free"], contextNote: "Met at a trade show",
  }, STAFF);
  await recordDncr(fx, lead.phone);
  await fx.service.admin.approvePlan(lead.id, callPlan.id, { expectedLeadVersion: lead.version }, STAFF);
  fx.setClock("2026-12-07T00:10:00.000Z");
  const bridge = fakeBridge();
  await fx.service.worker.processDueCallPlans(bridge);
  const scope = verifyScopeToken(bridge.dials[0]!.scopeToken, fx.config().scopeSecret!, fx.now())!;
  const brief = (await fx.service.runTool("get_lead_context", scope, {})).call as { objective: string; talkingPoints: string[]; contextNote: string };
  assert.doesNotMatch(brief.objective, /20% off/);
  assert.ok(brief.objective);
  assert.deepEqual([brief.talkingPoints, brief.contextNote], [["Ask about quoting"], "Met at a trade show"]);
});
