import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import express from "express";
import { createSalesTradeMcpRouter } from "../src/routes/ai/sales-trade-mcp.routes.js";
import { verifyScopeToken } from "../src/modules/sales/scope-token.js";
import { salesFixture, TEST_PHONE, listen } from "./helpers/sales-fixture.js";

test("inbound number matches only one live lead and binds its own call", async () => {
  const fx = salesFixture();
  const lead = await fx.createLead();
  const callId = randomUUID();
  const result = await fx.service.openInboundCall("0412 345 678", callId);
  assert.equal(result.status, "MATCHED");
  if (result.status !== "MATCHED") return;
  assert.equal(result.leadId, lead.id);
  assert.equal(result.businessName, lead.businessName);
  const scope = verifyScopeToken(result.scopeToken, fx.config().scopeSecret!, fx.now())!;
  assert.equal(scope.callId, callId);
  assert.equal(scope.phone, TEST_PHONE);
  assert.equal((await fx.service.runTool("get_lead_context", scope, {})).status, "OK");
  assert.equal((await fx.service.runTool("record_call_outcome", scope,
    {outcome:"interested",summary:"Caller asked for a demo.",objections:[],nextStep:"Offer demo times"})).status, "CONFIRMED");
  assert.equal((await fx.service.openInboundCall(TEST_PHONE, callId)).status, "MATCHED");
  const plans = (await fx.service.admin.listPlans(lead.id)).callPlans;
  assert.equal(plans.length, 1);
  assert.equal(plans[0]?.resultCode, "INBOUND_CALLBACK");
  assert.equal(plans[0]?.callResult?.outcome, "interested");
  await fx.createLead({email:"second@example.test"});
  assert.deepEqual(await fx.service.openInboundCall(TEST_PHONE, randomUUID()), {status:"AMBIGUOUS"});
  assert.deepEqual(await fx.service.openInboundCall("+61499999999", randomUUID()), {status:"UNKNOWN"});
});

test("inbound binding endpoint requires the bridge control secret", async () => {
  const fx = salesFixture();
  await fx.createLead();
  const app = express();
  app.use(express.json());
  app.use("/api/ai/mcp/sales/trade", createSalesTradeMcpRouter({service:fx.service,config:fx.config,now:fx.now}));
  const server = await listen(app);
  try {
    const call = (secret:string) => fetch(`${server.url}/api/ai/mcp/sales/trade/inbound`, {
      method:"POST", headers:{Authorization:`Bearer ${secret}`,"Content-Type":"application/json"},
      body:JSON.stringify({phone:TEST_PHONE,callId:randomUUID()}),
    });
    assert.equal((await call("wrong")).status, 401);
    const response = await call(fx.config().controlSecret!);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, "MATCHED");
  } finally { await server.close(); }
});
