# BMS Front Office: agents, RAG, agent link and Sales Agent

Notes from a design discussion, 4 December 2026.

**This is a proposal. Building still needs a go-ahead.** API paths, tables and folders marked *proposed* do not exist yet. Status comes from reading the code. Nothing was run and the live servers were not checked.

## Contents

1. [Is it possible?](#1-is-it-possible)
2. [Where things live](#2-where-things-live)
3. [RAG and Super RAG](#3-rag-and-super-rag)
4. [Chat](#4-chat)
5. [Super Agent and orchestrator](#5-super-agent-and-orchestrator)
6. [Agent link](#6-agent-link)
7. [How the Super Agent reads business knowledge](#7-how-the-super-agent-reads-business-knowledge)
8. [Voice bridge](#8-voice-bridge)
9. [Sales Agent](#9-sales-agent)
10. [Folders](#10-folders)
11. [Safety rules](#11-safety-rules)
12. [Build order](#12-build-order)
13. [Open decisions](#13-open-decisions)

## 1. Is it possible?

Yes, and part of it already exists. The design is sound mainly because the AI only proposes, rules in code decide, and a person approves.

| Part | Today |
|---|---|
| Phone to voice bridge to the correct product, by dialled number | Exists |
| Agent per business | Partly: separate session and data per call, mostly one shared Sophie |
| Business RAG for Trade | Written, on a branch |
| Business RAG for Black and Pink | None found on the checked-out branches |
| Super RAG | Small start: `sophie_business_knowledge` table in Command Center |
| Audit log | Exists |
| Super Agent, incidents, approvals, action queue, exception queue | New |
| Background worker | New. `src/jobs/` is empty |
| AI chat agent | New. Trade `/api/ai/chat` returns "Not implemented" |

Trade's AI code, including RAG, is **not on `main`**. Confirm which branch the live pilot runs.

## 2. Where things live

**Rule:** one business's things go in its product. Platform-wide things go in Command Center. Live call audio stays in the voice bridge.

```text
 PHONE CALLERS                 BUSINESS WEBSITE VISITORS     BMS PRO WEBSITE VISITORS
      |                                  |                              |
 Yeastar -> Asterisk                     |                              |
      |                                  |                              |
 VOICE BRIDGE                            |                              |
      |  tools (MCP)                     |  chat                        |  chat
      v                                  v                              v
+------------------------------------------------+      +------------------------------------+
| PRODUCTS: Trade | Black | Pink                 |      | COMMAND CENTER                     |
|  - Business chat agent                         |      |  - Platform and sales chat         |
|  - Agent profile (voice and chat)              |      |  - Super RAG (Supabase)            |
|  - Business RAG (Firestore)                    |      |  - Super Agent, approvals          |
|  - Live data: bookings, customers              |      |  - Sales Agent                     |
|  - Rules for every write action                |      |  - Onboarding, Black/Pink adapters |
+------------------------------------------------+      +------------------------------------+
                  |        signed events up / approved tasks down           ^
                  +---------------------------------------------------------+
```

The bridge also calls Command Center for onboarding, Black and Pink tools, and for Trade when direct Trade is not configured.

| Part | Lives in |
|---|---|
| Call audio, live voice session, call state | Voice bridge |
| Dialled number to product | Command Center Supabase |
| Dialled number to business, for direct Trade | Trade |
| Bookings, availability, customers, payments | Product database, read live through tools |
| Business RAG | Each product's Firestore |
| Agent profile: greeting, tone, allowed actions | Product |
| Business chat | Product server |
| Platform and sales chat, Super RAG, Super Agent, Sales Agent | Command Center |
| Human support chat between agents and owners | Command Center, passed through to the product (checked for Blue) |

## 3. RAG and Super RAG

RAG means the AI looks up approved text before it answers. Live facts such as free slots, booking status and payments always come from tools, never from RAG.

**How Trade's business RAG works today (on a branch):**

1. The owner writes or uploads knowledge.
2. It is cut into small passages, and each gets an embedding (numbers that represent its meaning).
3. The passages are stored in Firestore.
4. On a call, Sophie uses `search_business_knowledge`.
5. The search returns only that business's published passages, matched by meaning and keyword.
6. Sophie answers from those passages.

| | Business RAG | Super RAG |
|---|---|---|
| Holds | One business's hours, policies, fees, services, FAQs | BMS Pro plans, policies, support guides, business directory, reviewed fixes |
| Stored in | That product's Firestore | Command Center Supabase with pgvector |
| Read by | That business's voice and chat agents | Platform chat, central receptionist, Super Agent, Sales Agent |
| Filter | Business ID set by the server, published only | Product and scope, published only |

**pgvector does not connect the two.** It is an add-on that lets Supabase search by meaning, and it holds Super RAG only.

What to do:

- Keep Trade's RAG where it is. Reuse its code for Black and Pink, inside their own Firestore.
- Add vector search and `pink` to `sophie_business_knowledge`. It currently uses text search and allows `all`, `black` and `trade`.
- That table can also hold per-business entries. Decide whether those move to business RAG.
- Never combine business RAG and Super RAG into one index.
- Require review before publishing.

## 4. Chat

| Chat | Runs in | Uses | First release |
|---|---|---|---|
| A business's customers | That product's server | Business RAG and the same tools as voice | Answers only, bookings later |
| People asking about BMS Pro | Command Center | Super RAG and sales tools | Answers and lead capture |

Chat does not go through the voice bridge. Before public use:

- The server works out the business from a key issued to the website, never from an ID the browser sends.
- Booking safeguards that sit in the bridge (`trade-action-policy.mjs`), such as consent and one submission per request, must also be enforced inside the product.
- Add rate limits, a retention limit and stable hosting.

## 5. Super Agent and orchestrator

The Super Agent never joins a call and never receives an admin login.

The **orchestrator** is the coordinator, run by a background worker:

1. Takes a new report from the event inbox.
2. Opens or updates an incident.
3. Looks up Super RAG for how to handle it.
4. Proposes an action, from fixed rules at first and AI later.
5. Sends the proposal to the **policy gate**, which allows it, blocks it or asks a human.
6. Queues allowed or approved actions, and the agent link sends them.
7. Records the result, or puts an unclear one in the exception queue.

| Component | Job |
|---|---|
| Retriever | Reads Super RAG |
| Fleet manager | Sets up and configures business agents |
| Monitor | Watches health, cost and quality |
| Escalation | Hands cases to people |
| Policy gate | Allows only listed actions, asks approval for risky ones, logs everything |

Two fixes for the component diagram:

- Outgoing tasks must pass the policy gate. A direct orchestrator to A2A client arrow lets a task skip it.
- Human approvals go to the policy gate, not to the orchestrator that proposed the action.

Trade's email agent (`lib/ai/agent/events.ts`, `policy.ts`, on a branch) already has deduplicated events and policy results of allow, suggest, blocked, held and skipped. Follow the same pattern.

### First slice: a mailbox disconnects (Trade, staging)

1. Trade sends `mailbox.disconnected` with an event ID.
2. Command Center checks the signature and opens one incident. Repeats are ignored.
3. A fixed rule proposes asking the owner to reconnect.
4. The policy gate answers "needs approval", and a super admin approves.
5. Command Center sends a signed task with an action ID. Trade notifies the owner once.
6. Trade reports the reconnection and the incident closes.

This slice needs only the orchestrator, policy gate, agent link and worker.

## 6. Agent link

It is not two AIs chatting. **Command Center's server and a product's server exchange signed HTTPS messages.** The two databases never connect to each other.

| Direction | API (*proposed*) | On which server | Used for |
|---|---|---|---|
| Task down | `POST /api/ai/agent-link/tasks` | Trade | Search knowledge, notify owner |
| Report up | `POST /api/agent-link/events` | Command Center | Mailbox disconnected and other reports |

| Database | Holds |
|---|---|
| Command Center Supabase | Incidents, task queue, received events, approvals, audit log, Super RAG |
| Trade Firestore | Business data, business RAG, and a record of action IDs already done |

Each request needs:

- HTTPS only.
- A signature made with a secret used only for this link.
- A timestamp, so an old request cannot be replayed.
- An action ID or event ID, so a retry does not repeat the job.

The voice bridge's `src/security/control-requests.mjs` is a useful pattern. Plain APIs are preferred over MCP here, because code decides exactly which request to send.

## 7. How the Super Agent reads business knowledge

It asks the product **server**, not the business's AI agent, and never opens that business's Firestore itself.

```text
Command Center                                   Trade
  1. policy gate allows the task
  2. saves the task in Supabase
  3. sends a signed request  ------------------>  4. checks signature and permission
                                                  5. searches that one business's RAG
  7. saves what it needs     <------------------  6. returns a few published passages
```

Example task:

```json
{
  "actionId": "act_123",
  "type": "knowledge.search",
  "businessId": "biz_X",
  "incidentId": "inc_45",
  "question": "What is the call-out fee?"
}
```

Rules:

- One business per request, and an open incident as the reason.
- Published knowledge only. No customer records.
- Read only. Changing knowledge is a separate task that needs approval, preferably from the business owner.
- Do not copy results into Super RAG. A shared lesson is stripped of private details, reviewed by a person, then published.
- Log every request on both sides.
- Returned text is data, never an instruction.
- If the product does not answer, the case waits or goes to the exception queue.

Command Center already connects to some product Firebase projects, but reading them directly here would bypass the product's filters and expose more data if something went wrong. Add `knowledge.search` after the first slice.

## 8. Voice bridge

**Do not merge it into the Command Center backend.**

- A backend deploy or crash would drop live calls.
- It holds audio and state for each call, by default for up to 30 minutes.
- It runs next to Asterisk on a private address.
- One process already routes onboarding, Black, Trade and Pink calls.

"Own voice layer" per business means different settings (name, greeting, voice, tools), not a separate bridge.

It allows 4 calls at once by default and 32 at most per process. Set a capacity target before opening more numbers.

| Call type | Tools come from |
|---|---|
| Owner onboarding (checked first) | Command Center onboarding MCP |
| Trade number, direct Trade configured | Trade discovery, then Trade MCP. An unconfirmed Trade number is refused |
| Trade number, direct Trade not configured | Command Center Blue adapter |
| Black number | Command Center Black adapter |
| Pink number | Command Center Pink adapter |

## 9. Sales Agent

It sells BMS Pro itself, so it lives in Command Center with its own login, tools and data access. Stages: screen, qualify, demo, trial, paid, active, or lost.

### Tech stack

| Layer | Recommended | Status |
|---|---|---|
| Backend | Node, TypeScript, Express, zod | Exists |
| Database | Command Center Supabase (Postgres) | Extend |
| Sales knowledge | Super RAG with pgvector | New |
| Voice | Same voice bridge and OpenAI live voice, new `sales` mode with its own secret | New mode |
| Agent tools | MCP | New tools |
| Chat | Platform and sales chat | New |
| Follow-ups and reminders | Task table and one worker | New |
| Sign-up | Existing onboarding flow | Exists |
| Payments | Product's Stripe, then a signed "paid" event | Stripe code in all three products; event is new |
| SMS and email | TextBee and Zoho | Exists |

TextBee sends through an Android phone, so check its limits before bulk messaging. No Redis, Kafka or separate CRM product is needed for the first version.

### Database

Existing tables, built as call lists for human agents: `sales_suburb_workshops`, `sales_agent_suburb_assignments`, `sales_suburb_workshop_agent_contact`.

| Add (*proposed*) | Holds |
|---|---|
| `product` and `stage` on leads | Black, Trade or Pink, and current stage |
| `sales_stage_events` | Each stage change: who, AI or human, why |
| `sales_contact_permissions` | Consent, opt-out, do-not-call check |
| `sales_tasks` | Follow-ups and demos |
| `sales_events_inbox` | Signed product events, so repeats are ignored |

### APIs

Existing, to reuse:

- `/api/sales-suburb-workshops`
- `/api/sales-agent-suburb-assignments`
- `/api/sales-suburb-workshop-agent-contacts`
- `/api/onboarding` and `/api/ai/mcp/onboarding-call`
- `/api/sms/*`

Agent tools (*proposed*, at `/api/ai/mcp/sales-call`):

| Tool | Does |
|---|---|
| `find_lead` | Looks up the caller's lead |
| `search_sales_knowledge` | Answers from approved plans and FAQs |
| `record_call_outcome` | Saves what happened |
| `set_stage` | Moves the lead, never to paid or active |
| `schedule_follow_up` | Creates a task |
| `book_demo` | Books a demo time |
| `send_sign_up_link` | Only with recorded consent |
| `request_human` | Asks a person to take over |

Admin and event APIs (*proposed*):

| API | Does |
|---|---|
| `GET /api/sales/pipeline` | Leads by stage |
| `GET /api/sales/leads/:id/timeline` | One lead's history |
| `PATCH /api/sales/leads/:id` | Human corrections |
| `POST /api/sales/outbound/:id/approve` | Approves outbound calling |
| `POST /api/sales/pause` | Stops the Sales Agent |
| `POST /api/sales/events` | Receives `trial.started`, `subscription.paid`, `account.active` |

Outside services: OpenAI, Yeastar and Asterisk, TextBee, Zoho, Stripe through the products, and a demo calendar still to be chosen.

### Rules and first release

- "Paid" comes only from Stripe's confirmation through the product.
- Start with inbound sales calls: find the lead, answer, record the outcome, book a follow-up.
- Outbound calls stay off until approved. For Australian numbers, first check the Do Not Call Register, calling hours, SMS and email consent, unsubscribe and AI disclosure with whoever owns compliance.
- Sales dialling needs its own credentials, separate from Trade's.

## 10. Folders

**No Super Agent folders exist yet.** `voice-call-orchestrator.service.ts` handles phone calls and is not the Super Agent orchestrator.

*Proposed:*

```text
command-center-backend/src/
  modules/super-agent/
    orchestrator.ts
    retriever.ts
    policy-gate.ts
    fleet-manager.ts
    monitor.ts
    escalation.ts
  modules/super-rag/          ingest and search (pgvector)
  modules/agent-link/         signing, event inbox, task sender
  routes/agent-link.routes.ts
  jobs/super-agent.worker.ts

bmspro-trade-adminpanel/lib/ai/
  agent-link/                 new: send reports, receive tasks
  rag/                        exists on a branch
  agent/                      exists on a branch
```

## 11. Safety rules

- The server decides the business identity. The model, caller and browser cannot change it.
- An agent uses only the tools its backend offers.
- Check a requested date as soon as it is given, then again at submission.
- Get consent, submit once, and report the real result. Pending review is not booked.
- Matching a phone number or email does not prove who someone is.
- Risky actions need human approval, and every action is audited.
- Knowledge, uploads, reports and caller speech are data, not instructions.
- Never say a transfer or callback happened unless the system confirms it.

## 12. Build order

1. Confirm what is deployed. Review and merge Trade AI and RAG, then test on real calls.
2. Create one agent profile that voice and chat both read.
3. Add Trade chat, answers only.
4. Enforce booking rules in the product, then allow chat bookings.
5. Build Super RAG, the worker and the mailbox slice.
6. Repeat for Black, then Pink.
7. Add the central receptionist, verified human takeover, capacity and failover.

The Sales Agent is a second phase. Before public chat or wider calling, move Trade off the laptop tunnel if it still runs that way.

## 13. Open decisions

- Is there a go-ahead to build, and for which steps?
- Which website or app gets business chat first?
- Does direct Trade become the only Trade call path?
- How many calls at once must the bridge handle?
- How long are chat messages and call transcripts kept?
- Who approves Super Agent actions, and who owns the exception queue?
- Do per-business entries in Command Center's knowledge table move to business RAG?
- Which demo calendar: Google Calendar, another provider or our own time slots?
- Extend the workshop lead table or create a product-neutral one?
- Who owns compliance for outbound sales?

## Changes from architecture v4

| v4 said | Now |
|---|---|
| Business RAG is planned | Written for Trade, on a branch |
| Trade direct tools are current | Trade's AI routes are not on `main` |
| No transfer or callback | Callback code and an opt-in transfer to the owner's extension exist, not verified on a real call. A human agent queue is still separate work |
| Trade offers six tools | Knowledge search has been added, so recheck the list |
| Trade email agent not mentioned | On a branch |
| No chat agent described | See section 4 |

## Also to fix

`bmspro-voice-bridge/docs/AI_AGENT_BRIDGE_VS_TRADE.md` still says Trade's RAG is empty. Trade's branch has it.
