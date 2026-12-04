# Trade Sales Agent and Super Agent: setup and test runbook

What was built for **BMS Pro Trade only** (Black and Pink come later), how to turn it on in staging, and how to test it. Everything is off until a flag is set, and staging comes first.

Background: [../bms-agents-architecture-notes.md](../bms-agents-architecture-notes.md) and the step files in this folder.

## What was built

| Repo (branch `sale-agent/pawan`) | What |
|---|---|
| command-center-backend | Super RAG (meaning search over published BMS Pros knowledge). The Trade Sales API, call tools, worker and signed product events. The Super Agent: event inbox, incidents, policy gate, approvals, exception queue and worker. |
| bmspro-trade-adminpanel | Sales tab: stages, history, pause, follow-ups, a due follow-up badge on the Sales menu item, a sign-up link per lead and linking a lead to a Trade business. Signed product events from Trade billing. Mailbox reports to the Super Agent (broken, reconnected, removed), the signed task endpoint, the owner notification, and an outbox that retries anything Command Center could not take. |
| bmspro-voice-bridge | The sales call uses `search_sales_knowledge` when Command Center offers it. Otherwise it quotes no prices. |
| command-center (frontend) | **Super Agent** tab: incidents (open, resolved, closed), approve or reject, exception queue, pause. |
| bmspro-trade-mobile (`main`) | The new mailbox alert opens Emails and is shown to owners only. |

### How the pieces connect

```text
Trade Sales tab ──(Trade super admin's Firebase token)──► Command Center /api/sales/trade/*
Command Center sales worker ──(control secret)──► voice bridge /sophie-sales-call ──► dials an approved test number
voice bridge, during the call ──(per-call scope token)──► Command Center /api/ai/mcp/sales/trade/
Lead's sign-up link (/onboard?salesRef=<lead id>) ──► new Trade business linked to the lead
Trade activation and Stripe ──(signed event)──► Command Center /api/sales/events ──► lead moves to trial, paid, active

Trade mailbox breaks ──(signed report)──► Command Center /api/agent-link/events ──► incident + proposed action
Super admin approves in Command Center ──► Super Agent worker ──(signed task)──► Trade /api/ai/agent-link/tasks ──► owner notified once
Owner reconnects ──(signed report)──► incident resolved
Owner removes the mailbox ──(signed report)──► incident closed, unsent action withdrawn

Anything Trade could not deliver ──► Trade outbox ──(cron every 5 min, signed again)──► Command Center
```

### Linking a lead to a Trade business

- **Sign-up link.** In Sales, open the lead and press **Copy sign-up link**. It opens Trade's sign-up page with `?salesRef=<lead id>`. The business created from it is linked to the lead. One lead links to one business: a second sign-up with the same link is created without the link.
- **By hand.** For a prospect who already signed up, open the lead, find the business by name (the newest 200) or paste its business id, and press **Link to this lead**. Trade checks the lead still exists in Sales, then sends whatever already happened: trial, first payment, first renewal. **Send account events** sends anything still missing (for example after events are turned on). **Unlink** removes the link; the lead keeps its stage.

| Trade moment | Event | Lead moves to |
|---|---|---|
| The owner of a business on a free trial activates their account | `trial.started` | trial |
| Stripe pays the subscription's first invoice (`subscription_create`) | `subscription.paid` | paid |
| Stripe pays the first renewal (`subscription_cycle`) | `account.active` | active |

Trade sends each event once per link (recorded on the business as `salesEvents`). Its event id is fixed for the business, lead and type, so a retry is a safe duplicate.

## 1. Database (a person runs this, on staging first)

Apply these in the Supabase SQL editor, in this order. Each one adds new tables and functions only, and each is safe to run twice.

1. `scripts/add-super-rag.sql`: turns on `vector`, then adds `super_knowledge_chunks` and `match_super_knowledge`.
2. `scripts/add-sales-agent.sql`: adds the `sales_pipeline_leads`, `sales_outbound_call_plans` and other new `sales_*` tables, plus the claim functions.
3. `scripts/add-super-agent.sql`: adds `agent_link_events`, `super_agent_incidents`, `super_agent_actions`, `super_agent_audit_log` and `super_agent_settings`.

4. `scripts/add-super-agent-mailbox-removed.sql`: lets the event inbox accept `mailbox.removed`. Run it after step 3, even on a database where step 3 ran before this change.

Nothing existing is renamed, dropped or changed (step 4 replaces one check constraint with a wider one). Production waits until staging has passed every test below.

Firestore: Trade's `firestore.rules` now lists `ai_agent_link_actions` and `ai_agent_link_outbox` as Admin-SDK-only. Deploy rules only through the normal release process. No new Firestore indexes are needed.

## 2. Secrets

Every secret must be unique and at least 32 characters. Code refuses a short or reused one. To make one:

```bash
openssl rand -base64 48
```

| Secret | Set in | Must equal |
|---|---|---|
| `AI_SALES_TRADE_SCOPE_SECRET` | Command Center | (used by Command Center only) |
| `AI_SALES_TRADE_CONTROL_SECRET` | Command Center | the bridge's `BMSPRO_SALES_TRADE_CONTROL_SECRET` |
| `SALES_EVENTS_SECRET_TRADE` | Command Center and Trade | the same value in both |
| `AGENT_LINK_TRADE_EVENTS_SECRET` | Command Center and Trade | the same value in both |
| `AGENT_LINK_TRADE_TASKS_SECRET` | Command Center and Trade | the same value in both |

## 3. Settings

### Command Center backend

| Variable | Value for the staging test |
|---|---|
| `AI_SUPER_RAG_ENABLED` | `true` |
| `OPENAI_API_KEY` | already set for other AI features |
| `AI_SUPER_RAG_TOP_K`, `AI_SUPER_RAG_MAX_DISTANCE`, `AI_SUPER_RAG_EMBEDDING_MODEL` | leave unset to use the defaults (4, 0.6, text-embedding-3-small) |
| `AI_SALES_TRADE_ENABLED` | `true` |
| `AI_SALES_TENANT_ID` | the Command Center tenant id that owns Trade sales (it must exist in `tenants`) |
| `AI_SALES_TRADE_TEST_NUMBERS` | the team's own test mobile numbers, comma separated |
| `AI_SALES_TRADE_BLOCKED_DATES` | public holidays as `YYYY-MM-DD`, comma separated |
| `AI_SALES_TRADE_BRIDGE_URL` | the bridge's HTTPS control URL |
| `AI_SALES_TRADE_OUTBOUND_ENABLED` | `false` until step 5 below |
| `AI_SALES_WORKER_ENABLED` | `true` |
| `AI_SALES_EVENTS_ENABLED` | `true` when testing account events (step 14 below) |
| `SUPER_AGENT_ENABLED` | `true` |
| `SUPER_AGENT_WORKER_ENABLED` | `true` |
| `AGENT_LINK_TRADE_URL` | the Trade staging base URL, such as `https://ai-staging.trade.bmspros.com.au` |

`AI_SALES_ALLOW_HTTP_FOR_LOCAL_TEST` and `AGENT_LINK_ALLOW_HTTP_FOR_LOCAL_TEST` allow `http://localhost` only. Never set them on a server.

### Trade

| Variable | Value |
|---|---|
| `AGENT_LINK_ENABLED` | `true` |
| `AGENT_LINK_TRADE_EVENTS_SECRET`, `AGENT_LINK_TRADE_TASKS_SECRET` | the same values as Command Center |
| `SALES_EVENTS_ENABLED` | `true` to send account events to Sales (off by default) |
| `SALES_EVENTS_SECRET_TRADE` | the same value as Command Center |
| `COMMAND_CENTRE_BACKEND_URL` | already set for the Sales tab (the Command Center API base, including `/api`) |
| `CRON_SECRET` | already set; it also authorises the new `/api/cron/agent-link-outbox` |

Trade's `vercel.json` runs `/api/cron/agent-link-outbox` every 5 minutes. On the EC2 staging server, add a call to it next to the other cron calls (with the `x-cron-secret` header). It does nothing while `AGENT_LINK_ENABLED` and `SALES_EVENTS_ENABLED` are both off.

### Voice bridge

These already exist, in `.env.example`: `BMSPRO_SALES_TRADE_OUTBOUND_ENABLED`, `BMSPRO_SALES_TRADE_CONTROL_SECRET`, `BMSPRO_SALES_TRADE_CALLER_ID` and (optionally) `BMSPRO_SALES_TRADE_MCP_URL`. No new settings are needed.

## 4. Processes

Build the backend (`npm run build`), then run two more long-running processes next to the API, in the process manager the server already uses:

- `npm run worker:sales`: follow-up reminders every 30 s, and approved test calls when outbound is on.
- `npm run worker:super-agent`: processes reports and sends approved tasks every 15 s.

Each worker exits at once if its flag is off. Then index the knowledge once:

```bash
node --import tsx scripts/backfill-super-rag.ts
```

After that, each save in the BMS Pros knowledge screen re-indexes that entry automatically.

## 5. Staging tests

Use test businesses, test mailboxes and the team's own phones only. Staging shares the live Trade Firebase database.

**Sales tab (no calls)**
1. In Trade, open Sales as a super admin, and add a lead with a test number.
2. Edit it. Then move it to Demo with a reason. History shows the change.
3. Pause the Sales Agent, then resume it. Both steps show in Command Center's audit.
4. Save a call plan. Approve it with the test-contact box ticked. Then cancel it.

**Test call (needs a compliance OK first)**
5. Set `AI_SALES_TRADE_OUTBOUND_ENABLED=true` here and `BMSPRO_SALES_TRADE_OUTBOUND_ENABLED=true` on the bridge. Restart both.
6. Approve a plan due in 10 minutes, inside calling hours (weekdays 9am–8pm, Saturday 9am–5pm, in the lead's time zone).
7. The test phone rings. On the call, ask a price question, agree to a follow-up, then say "don't call me again".
8. Check the lead's history: the outcome, the follow-up and the opt-out should all be there. The plan's state shows the result. A new plan for that number can be saved but not approved.

**Super Agent**
9. In Trade, connect a test mailbox, then revoke the app's access in the provider's account settings. The next sync marks it "needs reconnect".
10. In Command Center, the Super Agent tab shows one open incident and one action waiting for approval. Approve it.
11. The owner of the test business gets one notification and one push. Tapping it opens Emails.
12. Reconnect the mailbox. The incident moves to Resolved.
13. Break the mailbox again (an incident opens), then disconnect it in Trade's Emails settings. The incident moves to Closed and its unsent action is withdrawn.

**Account events** (needs `AI_SALES_EVENTS_ENABLED=true` here and `SALES_EVENTS_ENABLED=true` in Trade)
14. Add a test lead. Press **Copy sign-up link** and sign up a test business with it, on a plan with a free trial. Activate the owner from the email. The lead moves to Trial and History shows "by Trade account".
15. Use Stripe's test mode to pay that business's subscription. The lead moves to Paid. When the first renewal is paid (a Stripe test clock can advance time), it moves to Active.
16. For a test business that signed up without the link, open another test lead and link it by hand. The lead catches up to the business's state.
17. Stop Command Center for a minute and disconnect a test mailbox. Start it again. Within about 5 minutes of the next outbox run, the report arrives.
18. The Sales menu item shows a badge with the number of due follow-ups. Mark one done; the badge goes down.

**Knowledge quality**
19. Collect at least 20 real sales questions with the expected entry title (or `null` where there should be no answer). Have a person approve them. Then run:

    ```bash
    node --import tsx scripts/eval-super-rag.ts questions.json
    ```

## 6. Turning it off

Set the flag back to `false` and restart. Every feature stops at its flag:

- `AI_SALES_TRADE_OUTBOUND_ENABLED`: no calls.
- `AI_SALES_TRADE_ENABLED`: Sales tab API and call tools.
- `SUPER_AGENT_ENABLED`: reports and incidents.
- `AGENT_LINK_ENABLED` (Trade): reports and tasks.
- `SALES_EVENTS_ENABLED` (Trade) or `AI_SALES_EVENTS_ENABLED` (Command Center): account events. Links are still saved while off; **Send account events** sends what is missing later.

The **Pause** buttons in Trade Sales and the Super Agent tab stop work without a restart. An opt-out is still honoured while paused.

## Not built yet

- **Inbound sales calls** (step 08). There is no dedicated sales number yet.
- **Black and Pink.** Both the Sales Agent and the Super Agent accept `trade` only.
- **Reminders by push or email.** Due follow-ups show as a badge on the Sales menu item and in the Follow-ups list; nobody is sent a push or email.
- **Unmatched events in Command Center.** An event whose lead no longer exists is stored as `unmatched`; there is no screen to link it yet.
- **Failed outbox entries.** After 8 attempts (about 4 hours) an entry stays in Trade's `ai_agent_link_outbox` as `failed`, with its last status code. There is no screen for it; a refused message (any 4xx) is dropped with a warning in the logs.
- **Outbound calls beyond test numbers.** Needs a compliance sign-off and a separate decision.
