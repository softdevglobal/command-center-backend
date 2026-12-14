// Testing only: makes a practice demo link for one Sales lead, without a call or an email.
// Run in the backend folder:
//   node --env-file=.env --import tsx scripts/make-demo-link.mts "Sky Test Plumbing"
// The link works only where the app uses the same database and AI_SALES_DEMO_LINK_SECRET as this .env.
import { randomUUID } from "node:crypto";

import { createClient } from "@supabase/supabase-js";

import { salesConfig } from "../src/modules/sales/config.ts";
import { createDemoLinkToken } from "../src/modules/sales/demo-link.ts";
import { emailHash, normalizeEmail } from "../src/modules/sales/phone.ts";
import { createSupabaseSalesRepository } from "../src/modules/sales/repository.ts";

const name = process.argv[2]?.trim();
if (!name) throw new Error('Give the lead\'s business name, for example: "Sky Test Plumbing"');

const config = salesConfig();
if (!config.demoLinkSecret) throw new Error("AI_SALES_DEMO_LINK_SECRET is not set.");

const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);
const found = await db.from("sales_pipeline_leads").select("id").eq("tenant_id", config.tenantId).eq("business_name", name);
if (found.error) throw new Error(found.error.message);

const repo = createSupabaseSalesRepository();
const leads = [];
for (const row of found.data ?? []) {
  const lead = await repo.getLead(config.tenantId, row.id);
  if (lead && !lead.deletedAt) leads.push(lead);
}
if (leads.length !== 1) throw new Error(`Expected one lead named "${name}", found ${leads.length}.`);
const email = normalizeEmail(leads[0]!.email ?? "");
if (!email) throw new Error("This lead has no email. Add one with Edit, then run again.");

const now = new Date();
const link = await repo.insertDemoLink({
  id: randomUUID(), tenantId: config.tenantId, leadId: leads[0]!.id, callId: `manual-test-${now.getTime()}`, channel: "email",
  recipientHash: emailHash(email), state: "issued",
  expiresAt: new Date(now.getTime() + config.demoLinkTtlHours * 3_600_000).toISOString(), createdAt: now.toISOString(), updatedAt: now.toISOString(),
});

console.log(`\nhttp://localhost:3001/demo?t=${createDemoLinkToken(config.demoLinkSecret, link.id)}`);
console.log(`Email to type on the page: ${email}`);
console.log(`Expires: ${link.expiresAt}`);
