# Trade Sales Agent and Super Agent: setup and test runbook

What was built for **BMS Pro Trade only** (Black and Pink come later), how to turn it on in staging, and how to test it. Everything is off until a flag is set, and staging comes first.

Background: [../bms-agents-architecture-notes.md](../bms-agents-architecture-notes.md) and the step files in this folder.

## What was built

| Repo (branch `sale-agent/pawan`) | What |
|---|---|
| command-center-backend | Super RAG (meaning search over published BMS Pros knowledge). The Trade Sales API, call tools, worker, follow-up reminder emails and signed product events, with a list of unmatched events to link or dismiss. The Super Agent: event inbox, incidents, policy gate, approvals, exception queue, worker and a read-only knowledge search for an open incident. |
| bmspro-trade-adminpanel | Sales tab: stages, history, pause, follow-ups, a due follow-up badge on the Sales menu item, a sign-up link per lead and linking a lead to a Trade business. A **Trade account events** panel: events Sales could not match (link or dismiss) and messages to Command Center that failed every retry (send again or dismiss). Signed product events from Trade billing. Mailbox reports to the Super Agent (broken, reconnected, removed), the signed task endpoint (owner notification and knowledge search), and an outbox that retries anything Command Center could not take. |
| bmspro-voice-bridge | The sales call uses `search_sales_knowledge` when Command Center offers it. Otherwise it quotes no prices. |
| command-center (frontend) | **Super Agent** tab: incidents (open, resolved, closed), approve or reject, exception queue, pause, and a search of the business's published knowledge on an open incident. |
| bmspro-trade-mobile (`main`) | The new mailbox alert opens Emails and is shown to owners only. |

### How the pieces connect

```text
Trade Sales tab ──(Trade super admin's Firebase token)──► Command Center /api/sales/trade/*
Command Center sales worker ──(control secret)──► voice bridge /tinara-sales-call ──► dials an approved test number
voice bridge, during the call ──(per-call scope token)──► Command Center /api/ai/mcp/sales/trade/
Lead's sign-up link (/onboard?salesRef=<lead id>) ──► new Trade business linked to the lead
Trade activation and Stripe ──(signed event)──► Command Center /api/sales/events ──► lead moves to trial, paid, active

Trade mailbox breaks ──(signed report)──► Command Center /api/agent-link/events ──► incident + proposed action
Super admin approves in Command Center ──► Super Agent worker ──(signed task)──► Trade /api/ai/agent-link/tasks ──► owner notified once
Owner reconnects ──(signed report)──► incident resolved
Owner removes the mailbox ──(signed report)──► incident closed, unsent action withdrawn
Super admin asks a question on an open incident ──(signed task)──► Trade searches that business's published knowledge ──► passages shown, not stored

Follow-up becomes due ──► Sales worker ──(ZeptoMail)──► one reminder email to the Sales team (when turned on)

Anything Trade could not deliver ──► Trade outbox ──(cron every 5 min, signed again)──► Command Center
```

### Linking a lead to a Trade business

- **Sign-up link.** In Sales, open the lead and press **Copy sign-up link**. It opens Trade's sign-up page with `?salesRef=<lead id>`. The business created from it is linked to the lead. One lead links to one business: a second sign-up with the same link is created without the link.
- **By hand.** For a prospect who already signed up, open the lead, find the business by name (the newest 200) or paste its business id, and press **Link to this lead**. Trade checks the lead still exists in Sales, then sends whatever already happened: trial, first payment, first renewal. **Send account events** sends anything still missing (for example after events are turned on). **Unlink** removes the link; the lead keeps its stage. A business already linked to another lead shows **Move to this lead**: after you confirm, it moves, and the other lead keeps the stage it reached.
- **From an unmatched event.** An event that reached Sales without a lead it knows (sent before the business was linked, or for a deleted lead) is listed under **Trade account events → Not matched to a lead**. Choose a lead and press **Link**: Trade links the business and sends its events again, and Command Center then marks the business's earlier unmatched events as settled. Or press **Dismiss** for a test account or a business that is not a sales lead. A business is never matched to a lead by name or number.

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
5. `scripts/add-super-agent-knowledge-search.sql`: lets `super_agent_actions` hold the read-only `business.knowledge_search` action. Run it after step 3, even on a database where step 3 ran before this change.

Nothing existing is renamed, dropped or changed (steps 4 and 5 each replace one check constraint with a wider one).

When these tables are set up on the live database for testing (the shared-database choice), every row in them is test data until going live:

- `scripts/clear-sales-and-super-agent-test-data.sql` shows the row counts, then clears the test rows. It keeps the tables, the knowledge index and the settings. Run it once, just before going live.
- `scripts/remove-sales-and-super-agent.sql` is the rollback: it drops everything the five scripts added (not the `vector` extension). Turn the flags off and stop the workers first.

Production waits until staging has passed every test below.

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
| `AI_SALES_COMMERCIAL_OWNER_UID` | the Firebase UID of the one Trade super admin who may approve Sales offers; leave unset to keep approval disabled |
| `AI_SALES_TRADE_TEST_NUMBERS` | the team's own test mobile numbers, comma separated |
| `AI_SALES_TRADE_ANY_NUMBER_ENABLED` | leave unset (off) for testing. `true` lets a super admin approve a call to any Australian number, not only the test numbers. Each call still needs a person's approval, and calling hours, blocked dates, the opt-out list and refused calls still apply. Before turning it on, confirm the business may call these numbers (for example, the lead asked to be contacted, or the number was checked against the Do Not Call Register). |
| `AI_SALES_TRADE_BLOCKED_DATES` | public holidays as `YYYY-MM-DD`, comma separated |
| `AI_SALES_TRADE_BRIDGE_URL` | the bridge's HTTPS control URL |
| `AI_SALES_TRADE_OUTBOUND_ENABLED` | `false` until step 5 below |
| `AI_SALES_WORKER_ENABLED` | `true` |
| `AI_SALES_EVENTS_ENABLED` | `true` when testing account events (step 15 below) |
| `AI_SALES_REMINDER_EMAIL_ENABLED` | `true` to email the Sales team when a follow-up becomes due (off by default) |
| `AI_SALES_REMINDER_EMAILS` | the team's own addresses, comma separated (at most 10) |
| `AI_SALES_TRADE_SALES_URL` | HTTPS link to Trade's Sales tab, put in the email, such as `https://ai-staging.trade.bmspros.com.au/dashboard/sales` |
| `SUPER_AGENT_ENABLED` | `true` |
| `SUPER_AGENT_WORKER_ENABLED` | `true` |
| `AGENT_LINK_TRADE_URL` | the Trade staging base URL, such as `https://ai-staging.trade.bmspros.com.au` |

Reminder emails use the ZeptoMail settings Command Center already has for its other notices (`ZEPTOMAIL_SYSTEM_TOKEN` or `ZEPTOMAIL_TOKEN`, and `ZEPTOMAIL_SYSTEM_FROM_ADDRESS`). Each email holds the business name, the kind of follow-up, the due time and the link: never the contact's name, number or email.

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
| `AGENT_LINK_ALERT_EMAIL` | optional: a team address told once when messages to Command Center fail (counts, reasons and event types only). Unset: no alert emails; failed messages still show in Sales |

Trade's `vercel.json` runs `/api/cron/agent-link-outbox` every 5 minutes. On the EC2 staging server, add a call to it next to the other cron calls (with the `x-cron-secret` header). It does nothing while `AGENT_LINK_ENABLED` and `SALES_EVENTS_ENABLED` are both off.

A message Command Center refuses (400, 422) is kept as failed straight away. A 401, 403 or 404 means the link is not set up yet (secret, clock, or the feature off or not deployed in Command Center), so it is retried like an outage for about four hours, then kept as failed. Failed messages show in Sales → Trade account events with the reason and what to do, and are never deleted without a person dismissing them.

### Voice bridge

These already exist, in `.env.example`: `BMSPRO_SALES_TRADE_OUTBOUND_ENABLED`, `BMSPRO_SALES_TRADE_CONTROL_SECRET`, `BMSPRO_SALES_TRADE_CALLER_ID` and (optionally) `BMSPRO_SALES_TRADE_MCP_URL`.

The bridge records every dial in a private file before placing it, so a restart never redials a plan. The file holds ids, a keyed hash of the number and result codes, and keeps them for a day. It defaults to `./state/sales-trade-receipts.json`; set `BMSPRO_SALES_TRADE_RECEIPTS_FILE` to put it somewhere else. The bridge's user must be able to write to that folder. If it cannot, the bridge refuses the dial (the worker tries again while the plan is due) rather than place a call it could not account for.

## 4. Processes

Build the backend (`npm run build`), then run two more long-running processes next to the API, in the process manager the server already uses:

- `npm run worker:sales`: follow-up reminders (and reminder emails when turned on) every 30 s, and approved test calls when outbound is on.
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
8a. Result unknown: restart the bridge while a test call is ringing. Within a few minutes the plan shows **Result unknown** (bridge restarted during the dial) and is not dialled again. Ask the test contact what happened, then choose what happened and press **Set result** on the plan. The history shows a super admin set it. A plan with a known result cannot be changed this way.
8b. Result not saved: answer a call and hang up before the Sales Agent says goodbye. The plan shows **Answered** with an amber box saying the Sales Agent did not save how it went. Choose how it went, add a short note and press **Save result**. The plan then shows **How it went**, the history shows staff saved it, and Interested moves a Screen lead to Qualify (Not interested: Lost). A second result is refused. When the Sales Agent ends the call itself, it saves the result first (the bridge holds its first goodbye until it has), and the bridge log shows `Sales result saved: yes`.

**Super Agent**
9. In Trade, connect a test mailbox, then revoke the app's access in the provider's account settings. The next sync marks it "needs reconnect".
10. In Command Center, the Super Agent tab shows one open incident and one action waiting for approval. Approve it.
11. The owner of the test business gets one notification and one push. Tapping it opens Emails. The action in Command Center shows "result NOTIFIED"; "result NOTIFIED_NO_PUSH" means the notification was stored but no phone push reached anyone (no phone registered, or the push failed).
12. Open the incident and ask a question under **Search this business's knowledge** (for example how to reconnect email). Passages from that business's published knowledge appear, the audit trail shows the search with the titles found, and the owner is not contacted. A question the knowledge does not cover shows "No published passage matches".
13. Reconnect the mailbox. The incident moves to Resolved, and the search form is no longer offered.
14. Break the mailbox again (an incident opens), then disconnect it in Trade's Emails settings. The incident moves to Closed and its unsent action is withdrawn.

**Account events** (needs `AI_SALES_EVENTS_ENABLED=true` here and `SALES_EVENTS_ENABLED=true` in Trade)
15. Add a test lead. Press **Copy sign-up link** and sign up a test business with it, on a plan with a free trial. Activate the owner from the email. The lead moves to Trial and History shows "by Trade account".
16. Use Stripe's test mode to pay that business's subscription. The lead moves to Paid. When the first renewal is paid (a Stripe test clock can advance time), it moves to Active.
17. For a test business that signed up without the link, open another test lead and link it by hand. The lead catches up to the business's state.
18. Unlink that business, then activate or pay for it again in test mode so it sends an event with no lead. It appears under **Trade account events → Not matched to a lead**. Choose the lead and press **Link**: the event leaves the list and the lead catches up. Make another unmatched event and **Dismiss** it.
19. Stop Command Center for a minute and disconnect a test mailbox. Start it again. Within about 5 minutes of the next outbox run, the report arrives.
20. With a wrong `SALES_EVENTS_SECRET_TRADE` in Trade, cause a sales event, then run the outbox cron until the message gives up (or set it to failed in a test). It shows under **Messages to Command Center**. Put the right secret back, press **Send again**: it is delivered and leaves the list. **Dismiss** removes another one.
21. The Sales menu item shows a badge with the number of due follow-ups. Mark one done; the badge goes down.
22. With `AI_SALES_REMINDER_EMAIL_ENABLED=true` and the team's addresses set, add a follow-up due in 2 minutes. When it becomes due, one email arrives with the business name, the due time and the Sales link, and the lead's history shows "Follow-up reminder emailed". It is not sent again.

**Knowledge quality**
23. Collect at least 20 real sales questions with the expected entry title (or `null` where there should be no answer). Have a person approve them. Then run:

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
- `AI_SALES_REMINDER_EMAIL_ENABLED`: reminder emails. Follow-ups still show in the Sales tab.

The **Pause** buttons in Trade Sales and the Super Agent tab stop work without a restart. An opt-out is still honoured while paused.

## Not built yet

- **Inbound sales calls** (step 08). There is no dedicated sales number yet.
- **Black and Pink.** Both the Sales Agent and the Super Agent accept `trade` only.
- **Push reminders.** A due follow-up shows in the Sales tab and the menu badge, and can be emailed to the Sales team; nobody gets a push.
- **Outbound calls beyond test numbers.** Needs a compliance sign-off and a separate decision.

A refused message (any 4xx) from Trade's outbox cron is still dropped with a warning in the logs; only messages that failed every retry stay for a person.
