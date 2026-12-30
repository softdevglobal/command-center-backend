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

test("an unknown inbound caller can create one lead for their confirmed calling number", async () => {
  const fx = salesFixture();
  const callId = randomUUID();
  const payload = {callId,phone:"+61499999999",callerConfirmed:true,contactName:"Test Caller",
    businessName:"Test Electrical",tradeType:"Electrical",location:"Melbourne",email:"",notes:"Asked about quotes"};
  const first = await fx.service.createInboundLead(payload);
  assert.equal(first.status,"CREATED");
  assert.equal((await fx.service.createInboundLead(payload)).status,"ALREADY_CREATED");
  assert.equal((await fx.service.openInboundCall(payload.phone,randomUUID())).status,"MATCHED");
  assert.deepEqual(await fx.service.createInboundLead({...payload,callId:randomUUID()}),{status:"EXISTING_NUMBER"});
  await assert.rejects(fx.service.createInboundLead({...payload,callerConfirmed:false}));
});

test("inbound lead creation endpoint requires the bridge control secret", async () => {
  const fx = salesFixture();
  const app = express();app.use(express.json());
  app.use("/api/ai/mcp/sales/trade",createSalesTradeMcpRouter({service:fx.service,config:fx.config,now:fx.now}));
  const server = await listen(app);
  try {
    const payload={callId:randomUUID(),phone:"+61499999999",callerConfirmed:true,contactName:"Test Caller",
      businessName:"Test Electrical",tradeType:"Electrical",location:"Melbourne"};
    const send=(secret:string)=>fetch(`${server.url}/api/ai/mcp/sales/trade/inbound/lead`,{method:"POST",
      headers:{Authorization:`Bearer ${secret}`,"Content-Type":"application/json"},body:JSON.stringify(payload)});
    assert.equal((await send("wrong")).status,401);
    const response=await send(fx.config().controlSecret!);
    assert.equal(response.status,200);
    assert.equal((await response.json()).status,"CREATED");
  }finally{await server.close();}
});
