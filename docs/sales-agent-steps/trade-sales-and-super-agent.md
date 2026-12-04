# Trade Sales Agent and Super Agent: setup and test runbook

What was built for **BMS Pro Trade only** (Black and Pink come later), how to turn it on in staging, and how to test it. Everything is off until a flag is set, and staging comes first.

Background: [../bms-agents-architecture-notes.md](../bms-agents-architecture-notes.md) and the step files in this folder.

## What was built

| Repo (branch `sale-agent/pawan`) | What |
|---|---|
| command-center-backend | Super RAG (meaning search over published BMS Pros knowledge). The Trade Sales API, call tools, worker and signed product events. The Super Agent: event inbox, incidents, policy gate, approvals, exception queue and worker. |
| bmspro-trade-adminpanel | Sales tab: stages, history, pause, follow-ups. Mailbox reports to the Super Agent, the signed task endpoint, and the owner notification. |
| bmspro-voice-bridge | The sales call uses `search_sales_knowledge` when Command Center offers it. Otherwise it quotes no prices. |
| command-center (frontend) | **Super Agent** tab: incidents, approve or reject, exception queue, pause. |
| bmspro-trade-mobile (`main`) | The new mailbox alert opens Emails and is shown to owners only. |

### How the pieces connect

```text
Trade Sales tab ──(Trade super admin's Firebase token)──► Command Center /api/sales/trade/*
Command Center sales worker ──(control secret)──► voice bridge /sophie-sales-call ──► dials an approved test number
voice bridge, during the call ──(per-call scope token)──► Command Center /api/ai/mcp/sales/trade/
Trade billing (not built yet) ──(signed event)──► Command Center /api/sales/events

Trade mailbox breaks ──(signed report)──► Command Center /api/agent-link/events ──► incident + proposed action
Super admin approves in Command Center ──► Super Agent worker ──(signed task)──► Trade /api/ai/agent-link/tasks ──► owner notified once
Owner reconnects ──(signed report)──► incident resolved
```

## 1. Database (a person runs this, on staging first)

Apply these in the Supabase SQL editor, in this order. Each one adds new tables and functions only, and each is safe to run twice.

1. `scripts/add-super-rag.sql`: turns on `vector`, then adds `super_knowledge_chunks` and `match_super_knowledge`.
2. `scripts/add-sales-agent.sql`: adds the `sales_pipeline_leads`, `sales_outbound_call_plans` and other new `sales_*` tables, plus the claim functions.
3. `scripts/add-super-agent.sql`: adds `agent_link_events`, `super_agent_incidents`, `super_agent_actions`, `super_agent_audit_log` and `super_agent_settings`.

Nothing existing is renamed, dropped or changed. Production waits until staging has passed every test below.

Firestore: Trade's `firestore.rules` now lists `ai_agent_link_actions` as Admin-SDK-only. Deploy rules only through the normal release process.

## 2. Secrets

Every secret must be unique and at least 32 characters. Code refuses a short or reused one. To make one:

```bash
openssl rand -base64 48
```

| Secret | Set in | Must equal |
|---|---|---|
| `AI_SALES_TRADE_SCOPE_SECRET` | Command Center | (used by Command Center only) |
| `AI_SALES_TRADE_CONTROL_SECRET` | Command Center | the bridge's `BMSPRO_SALES_TRADE_CONTROL_SECRET` |
| `SALES_EVENTS_SECRET_TRADE` | Command Center | the same name in Trade, when Trade starts sending events |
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
| `AI_SALES_EVENTS_ENABLED` | `false` until Trade sends events |
| `SUPER_AGENT_ENABLED` | `true` |
| `SUPER_AGENT_WORKER_ENABLED` | `true` |
| `AGENT_LINK_TRADE_URL` | the Trade staging base URL, such as `https://ai-staging.trade.bmspros.com.au` |

`AI_SALES_ALLOW_HTTP_FOR_LOCAL_TEST` and `AGENT_LINK_ALLOW_HTTP_FOR_LOCAL_TEST` allow `http://localhost` only. Never set them on a server.

### Trade

| Variable | Value |
|---|---|
| `AGENT_LINK_ENABLED` | `true` |
| `AGENT_LINK_TRADE_EVENTS_SECRET`, `AGENT_LINK_TRADE_TASKS_SECRET` | the same values as Command Center |
| `COMMAND_CENTRE_BACKEND_URL` | already set for the Sales tab (the Command Center API base, including `/api`) |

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

**Knowledge quality**
13. Collect at least 20 real sales questions with the expected entry title (or `null` where there should be no answer). Have a person approve them. Then run:

    ```bash
    node --import tsx scripts/eval-super-rag.ts questions.json
    ```

## 6. Turning it off

Set the flag back to `false` and restart. Every feature stops at its flag:

- `AI_SALES_TRADE_OUTBOUND_ENABLED`: no calls.
- `AI_SALES_TRADE_ENABLED`: Sales tab API and call tools.
- `SUPER_AGENT_ENABLED`: reports and incidents.
- `AGENT_LINK_ENABLED` (Trade): reports and tasks.

The **Pause** buttons in Trade Sales and the Super Agent tab stop work without a restart. An opt-out is still honoured while paused.

## Not built yet

- **Inbound sales calls** (step 08). There is no dedicated sales number yet.
- **Product events from Trade.** Trade's billing still has to send `trial.started`, `subscription.paid` and `account.active` (see [../sales-events.md](../sales-events.md)), and carry the lead id through the sign-up link.
- **Black and Pink.** Both the Sales Agent and the Super Agent accept `trade` only.
- **Reminders by notification.** Due follow-ups show in the Sales tab's Follow-ups list; nobody is pinged.
- **A mailbox removed on purpose.** It leaves any open incident open: the task finishes as "not needed" and nobody is notified. Close such incidents by hand later.
- **Retrying a lost report.** If Trade cannot reach Command Center when a mailbox breaks, that report is lost. The next change of state is reported normally.
- **Outbound calls beyond test numbers.** Needs a compliance sign-off and a separate decision.
