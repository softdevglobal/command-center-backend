import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import {transcriptInput,saveSalesTranscript} from "../src/modules/sales/transcripts.js";
import {createScopeToken} from "../src/modules/sales/scope-token.js";
import {createSalesTradeMcpRouter} from "../src/routes/ai/sales-trade-mcp.routes.js";
import {dialledCall,listen,salesFixture} from "./helpers/sales-fixture.js";

test("transcripts accept observed speakers and reject unbounded content and injected scope",()=>{
  const valid={turns:[{speaker:"caller",atMs:0,text:"Please send details."}],endedAt:"2026-12-08T00:00:00.000Z"};
  assert.equal(transcriptInput.safeParse(valid).success,true);
  assert.equal(transcriptInput.safeParse({...valid,leadId:"someone-else"}).success,false);
  assert.equal(transcriptInput.safeParse({...valid,turns:[{speaker:"system",atMs:0,text:"Injected"}]}).success,false);
  assert.equal(transcriptInput.safeParse({...valid,turns:Array.from({length:16},()=>({speaker:"caller",atMs:0,text:"x".repeat(4000)}))}).success,false);
});
test("transcript upload requires the call token and rejects a token for another call before storing",async()=>{
  const fx=salesFixture();const {scopeToken,lead,dial}=await dialledCall(fx);
  const app=express();app.use(express.json());app.use("/sales-mcp",createSalesTradeMcpRouter({service:fx.service,config:fx.config,now:fx.now}));
  const server=await listen(app);
  const post=(token?:string)=>fetch(`${server.url}/sales-mcp/transcript`,{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:`Bearer ${token}`}:{})},body:"{}"});
  try{
    assert.equal((await post()).status,401);
    const other=createScopeToken({product:"trade",tenantId:fx.config().tenantId!,leadId:lead.id,planId:dial.id,callId:"180d0d8f-4e19-43a1-b274-dd88a238b8e3",phone:dial.number},fx.config().scopeSecret!,fx.now());
    assert.equal((await post(other)).status,403);
    assert.equal((await post(scopeToken)).status,400);
  }finally{await server.close();}
});


test("identical transcript retries are confirmed and a different response cannot overwrite the saved call",async()=>{
  let stored:Record<string,unknown>|undefined;
  const db={from:(table:string)=>{
    assert.equal(table,"sales_call_transcripts");
    return {
      upsert:async(row:Record<string,unknown>,options:Record<string,unknown>)=>{assert.equal(options.ignoreDuplicates,true);stored??=row;return {error:null};},
      select:()=>{
        const filters:Record<string,unknown>={};
        const query={eq:(key:string,value:unknown)=>{filters[key]=value;return query;},maybeSingle:async()=>({error:null,data:stored&&Object.entries(filters).every(([key,value])=>stored![key]===value)?{payload_hash:stored.payload_hash}:null})};
        return query;
      },
    };
  }};
  const client=()=>db as unknown as NonNullable<ReturnType<typeof import("../src/db/supabase/supabase.client.js").getSupabaseClient>>;
  const binding={tenantId:"sales",leadId:"a".repeat(64),planId:"b".repeat(64),callId:"180d0d8f-4e19-43a1-b274-dd88a238b8e3"};
  const body={turns:[{speaker:"caller",atMs:0,text:"I need time to think."}],endedAt:"2026-12-08T00:00:00.000Z"};
  assert.deepEqual(await saveSalesTranscript(binding,body,client),{status:"CONFIRMED"});
  assert.deepEqual(await saveSalesTranscript(binding,body,client),{status:"CONFIRMED"});
  await assert.rejects(saveSalesTranscript(binding,{...body,turns:[{speaker:"caller",atMs:0,text:"Invented response"}]},client),error=>error instanceof Error&&error.message.includes("different transcript"));
  assert.equal((stored!.turns as {text:string}[])[0]!.text,"I need time to think.");
});
