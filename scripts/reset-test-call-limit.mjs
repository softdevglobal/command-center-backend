// Testing only: lets a TEST NUMBER lead be called again on a server that still applies the daily or weekly limit.
// It moves the lead's recent dialled calls 8 days back, so they are no longer counted. Results and history are kept.
// Run in the backend folder:
//   node --env-file=.env scripts/reset-test-call-limit.mjs "Sky Test Plumbing"
import { createClient } from "@supabase/supabase-js";

const name = process.argv[2]?.trim();
if (!name) throw new Error('Give the lead\'s business name, for example: "Sky Test Plumbing"');

const testNumbers = (process.env.AI_SALES_TRADE_TEST_NUMBERS ?? "").split(",").map((item) => item.trim()).filter(Boolean);
const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
const check = ({ data, error }) => {
  if (error) throw new Error(error.message);
  return data;
};

const leads = check(await db.from("sales_pipeline_leads").select("id, phone")
  .eq("tenant_id", process.env.AI_SALES_TENANT_ID).eq("business_name", name).is("deleted_at", null));
if (leads.length !== 1) throw new Error(`Expected one lead named "${name}", found ${leads.length}.`);
if (!testNumbers.includes(leads[0].phone)) throw new Error("Refused: this lead's phone is not a test number. The call limit protects real people.");

const since = new Date(Date.now() - 8 * 86_400_000).toISOString();
const plans = check(await db.from("sales_outbound_call_plans").select("id, due_at")
  .eq("lead_id", leads[0].id).eq("dialled", true).gte("due_at", since));
for (const plan of plans) {
  const earlier = new Date(Date.parse(plan.due_at) - 8 * 86_400_000).toISOString();
  check(await db.from("sales_outbound_call_plans").update({ due_at: earlier }).eq("id", plan.id).eq("lead_id", leads[0].id));
  console.log(`Moved a call from ${plan.due_at} to ${earlier}`);
}
console.log(plans.length ? "Done. The lead can be called again." : "No recent calls to move.");
