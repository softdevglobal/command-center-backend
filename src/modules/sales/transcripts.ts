import { createHash } from "node:crypto";
import { z } from "zod";
import { getSupabaseClient } from "../../db/supabase/supabase.client.js";
import { SalesError } from "./errors.js";

export const transcriptInput = z.object({
  turns:z.array(z.object({speaker:z.enum(["caller","sophie"]),atMs:z.number().int().nonnegative().max(86400000),text:z.string().min(1).max(4000)}).strict()).max(500),
  endedAt:z.string().datetime(),
}).strict().refine(value=>value.turns.reduce((sum,turn)=>sum+turn.text.length,0)<=60000,"Transcript is too long.");
export type SalesTranscript = z.infer<typeof transcriptInput>;
export type TranscriptBinding = {tenantId:string;leadId:string;planId:string;callId:string};
function database() {
  const client=getSupabaseClient();
  if (!client) throw new SalesError(503,"TRANSCRIPT_STORAGE_UNAVAILABLE","Sales transcript storage is not configured.");
  return client;
}
export async function saveSalesTranscript(binding:TranscriptBinding, raw:unknown, client:()=>ReturnType<typeof database> = database) {
  const input=transcriptInput.safeParse(raw);
  if(!input.success) throw new SalesError(400,"INVALID_TRANSCRIPT","Invalid Sales transcript.");
  const hash=createHash("sha256").update(JSON.stringify(input.data)).digest("hex");
  const result=await client().from("sales_call_transcripts").upsert({call_id:binding.callId,tenant_id:binding.tenantId,lead_id:binding.leadId,plan_id:binding.planId,turns:input.data.turns,ended_at:input.data.endedAt,payload_hash:hash},{onConflict:"call_id",ignoreDuplicates:true});
  if(result.error) throw new SalesError(503,"TRANSCRIPT_STORAGE_UNAVAILABLE","Apply scripts/add-sales-call-transcripts.sql to enable Sales transcripts.");
  const stored=await client().from("sales_call_transcripts").select("payload_hash").eq("call_id",binding.callId).eq("tenant_id",binding.tenantId).eq("lead_id",binding.leadId).eq("plan_id",binding.planId).maybeSingle();
  if(stored.error||!stored.data) throw new SalesError(503,"TRANSCRIPT_STORAGE_UNAVAILABLE","Could not confirm Sales transcript.");
  if(stored.data.payload_hash!==hash) throw new SalesError(409,"TRANSCRIPT_CONFLICT","This call already has a different transcript.");
  return {status:"CONFIRMED"};
}
export async function readSalesTranscript(binding:TranscriptBinding) {
  const result=await database().from("sales_call_transcripts").select("turns,ended_at,created_at").eq("tenant_id",binding.tenantId).eq("lead_id",binding.leadId).eq("plan_id",binding.planId).eq("call_id",binding.callId).maybeSingle();
  if(result.error) throw new SalesError(503,"TRANSCRIPT_STORAGE_UNAVAILABLE","Apply scripts/add-sales-call-transcripts.sql to enable Sales transcripts.");
  return {transcript:result.data ? {turns:result.data.turns,endedAt:result.data.ended_at,savedAt:result.data.created_at} : null};
}
