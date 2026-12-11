# How everything connects: Trade, Command Center, Super RAG, the agent link and the phone call

For a developer or admin who wants to understand the whole system. It answers: where does Tinara get her facts (Super RAG), what is the "agent link", and how does a phone call actually go from a button in Trade to a ringing phone. Read [Tinara-Sales-Full-Guide-And-Manual-Test.md](Tinara-Sales-Full-Guide-And-Manual-Test.md) for what Tinara says and how to test.

> One naming trap first. The **"agent link"** in the code is the **Super Agent's** signed link between Trade and Command Center (mailbox problem reports and tasks). It is **not** how Tinara makes calls. Tinara's sales traffic uses **different** links, listed in section 3. Section 5 explains the agent link on its own.

---

## 1. The big picture

```
                      STAFF (super admin)
                             │  browser
                             v
 ┌──────────────────────────────────────────────┐
 │  TRADE  (bmspro-trade-adminpanel, Next.js)   │
 │  Sales tab, Demo page /demo, API proxies     │
 └───────┬───────────────────────────▲──────────┘
         │ Firebase ID token         │ signed demo events (HMAC)
         v                           │ + product events (trial, paid, active)
 ┌──────────────────────────────────────────────┐        ┌────────────────────┐
 │  COMMAND CENTER BACKEND (Express + Supabase) │◄──────►│  SUPABASE          │
 │  Sales service, rules, worker, MCP tools     │        │  leads, plans,     │
 │  Super RAG search, Super Agent               │        │  slots, knowledge, │
 └───────┬──────────────────────▲───────────────┘        │  embeddings        │
         │ "dial this call"     │ MCP tool calls          └────────────────────┘
         │ (control secret)     │ (one-call scope token)
         v                      │
 ┌──────────────────────────────┴───────────────┐       ┌────────────────────┐
 │  VOICE BRIDGE  (bmspro-voice-bridge, Node)   │──────►│  OPENAI REALTIME   │
 │  runs the call, holds Tinara's instructions  │ audio │  (gpt-realtime-*)  │
 └───────┬──────────────────────────────────────┘       └────────────────────┘
         │ AMI "originate"  +  audio over WebSocket
         v
 ┌──────────────────────────────┐       ┌────────────────────┐
 │  ASTERISK (phone system/PBX) │──────►│  THE PHONE NETWORK │──► the lead's phone
 └──────────────────────────────┘ SIP   └────────────────────┘
```

**Who owns what, in one line each**

| Part | Owns |
|---|---|
| **Trade** | The screens staff use, the practice demo, signing in (Firebase), reporting demo and product events |
| **Command Center backend** | **All the rules and all the data.** Decides if a call is allowed, schedules it, keeps results, serves Tinara's tools, searches knowledge |
| **Voice bridge** | The live phone call and Tinara's spoken behaviour. It has **no database** and no rules of its own about who may be called |
| **Asterisk** | Places the call on the phone network and moves the audio |
| **OpenAI Realtime** | Listens and speaks (speech in, speech out) for Tinara |
| **Supabase** | Storage for leads, plans, results, demo times, knowledge passages |

The golden rule: **the backend decides, the bridge obeys.** The bridge cannot dial anyone the backend did not name, and Tinara can use a tool only for one lead, one call and one number.

---

## 2. A phone call, step by step (from button to ringing phone)

### Part A. Planning (staff, in Trade)

1. Staff open the lead and press **Save call plan** in Trade.
2. The browser calls **Trade's own API** (`/api/sales/leads/...`). Trade checks the person is a super admin and **forwards their Firebase ID token** to Command Center.
3. Command Center verifies the token (`authorizeTradeSuperAdmin`) and saves the **call plan** in Supabase.
4. Trade then asks to **approve/schedule** the plan. The backend runs every **call gate** (valid `+61` number, recent Do Not Call check, no opt-out, calling window and public holidays, daily and weekly caps, release hold or test number, no stop condition, global pause). Pass: plan state **Scheduled**. Fail: **NOT SCHEDULED** with the reason.

### Part B. The worker places the call (backend, automatic)

5. The backend **worker** (`AI_SALES_WORKER_ENABLED=true`) looks for plans that are due.
6. At the due moment it **re-runs every gate** (a person may have opted out since). If any fails the plan is held.
7. It makes a **one-call scope token** (`sst1.<payload>.<signature>`): signed, valid 60 minutes, containing only this lead id, plan id, call id and phone number.
8. It sends the **bridge** a signed request: `POST <AI_SALES_TRADE_BRIDGE_URL>/tinara-sales-call` with `Authorization: Bearer <control secret>` and a body holding the plan id, lead id, call id, number, contact name, call type, the scope token, a **"dispatch by" deadline** and whether recording is approved.

### Part C. The bridge dials

9. The bridge checks the secret, checks every field's shape, and refuses if the deadline passed, if it is busy (one dial at a time, max 100 an hour) or if it already has a receipt for this plan.
10. It writes a **receipt** (to a private file) **before** dialling. A plan with a receipt is **never dialled twice**, even after a restart. A call that was mid-dial when the bridge restarted becomes **UNKNOWN**; staff then set the result by hand.
11. It tells **Asterisk** to place the call using the **AMI "originate"** command (`BMSPRO_CALLBACK_AMI_USER` / `_SECRET`), from the configured **caller ID** (`BMSPRO_SALES_TRADE_CALLER_ID`), through the phone provider's SIP trunk, to the lead's number.
12. The bridge answers the backend: **ANSWERED, NO_ANSWER, FAILED, BUSY** or **UNKNOWN**. The backend stores it, and can ask again later (the bridge keeps receipts for a day).

### Part D. The conversation

13. When the person answers, Asterisk opens a **WebSocket to the bridge** carrying the call audio.
14. The bridge **connects to the backend's MCP endpoint** `/api/ai/mcp/sales/trade/` using the scope token, **lists the tools**, and calls **`get_lead_context`**. It checks the lead id, product and **phone number match the call** (if anything changed the call is refused).
15. It builds **Tinara's instructions** from fixed text in code, chosen by call type, style and which tools and demo screens are available. **Text staff typed (reason, things to mention or avoid) is passed as data, never copied into her rules.**
16. The bridge streams audio to and from **OpenAI Realtime**. Tinara greets: *"I'm Tinara, an AI assistant from BMS Pro Trade. May I speak with Sam Smith?"*
17. During the call she **calls tools through the bridge**. Each tool call goes to the backend over MCP with the scope token; the backend re-checks scope and the rules every time.
18. **Before goodbye** she must call `record_call_outcome`. The bridge refuses her first hang-up if no result was saved and reminds her once.

### Part E. After the call

19. The backend has stored the outcome, summary, objections, sentiment and next step, moved the stage if the result calls for it (interested: Screen → Qualify; not interested: Lost; confirmed booking: Demo), and written **History**.
20. Trade's lead drawer shows it (refresh the History).
21. If a follow-up or demo time was agreed, a **task** exists for staff (Trade → Sales → tasks).

---

## 3. Every link between the parts (and what protects it)

| # | From → To | What for | Protected by |
|---|---|---|---|
| 1 | Browser → Trade | Staff use the Sales tab | Trade sign-in (Firebase). Super admin only |
| 2 | Trade → Command Center `/sales/...` | Leads, plans, checks, handoff, demo times, pilot controls | The staff member's **Firebase ID token**, verified by the backend; must be a super admin |
| 3 | Command Center → Voice bridge `/tinara-sales-call` | "Dial this one call" | **Control secret** (`AI_SALES_TRADE_CONTROL_SECRET` = `BMSPRO_SALES_TRADE_CONTROL_SECRET`, 32+ chars, different from every other secret) plus a dispatch deadline and a no-repeat receipt |
| 4 | Voice bridge → Command Center `/api/ai/mcp/sales/trade/` | Tinara's tools during the call | **Scope token** (`sst1`), HMAC signed, 60 minutes, **one lead, one plan, one call, one number** |
| 5 | Voice bridge ↔ Asterisk | Place the call, carry audio | AMI login; media WebSocket with a one-time token (45 s) |
| 6 | Voice bridge ↔ OpenAI Realtime | Speech in and out | OpenAI API key on the bridge |
| 7 | Trade `/demo` → Command Center `/sales/demo-events` | "The link was opened by the right person", "a session started", "a task was completed on a desktop" | **HMAC signature** with `SALES_DEMO_EVENTS_SECRET` (same value both sides), 300 s clock tolerance, strict field list |
| 8 | Trade → Command Center sales events | Real product facts: `trial.started`, `subscription.paid`, `account.active` | **HMAC signature** with `SALES_EVENTS_SECRET_TRADE`. Only these events move a lead to Trial, Paid or Active |
| 9 | Command Center → email / SMS | Send the demo link, reminders | ZeptoMail (email), TextBee (SMS); live sender off by default; release hold restricts to test addresses |
| 10 | Command Center → Google / Microsoft | Optional demo-time calendar | Service account / app credentials; off unless chosen |
| 11 | Trade ↔ Command Center **agent link** | Super Agent (mailbox problem reports and tasks). **Not Sales** | Two HMAC secrets (section 5) |

**Why separate secrets:** each link has its own, and Trade/the backend **refuse a secret that is short, a placeholder, or reused**. If one leaks it cannot be used on another link.

---

## 4. Super RAG: where Tinara gets her facts

**RAG** = "retrieval augmented generation". Instead of Tinara answering from memory (and risking invented prices or features), she **looks up approved written material** and answers only from it. **Super RAG** is Command Center's shared knowledge library that does this for Tinara (and the Super Agent).

### What goes in
- Staff write **knowledge entries** (a title and the text, for example "What is the trial?"). Today these live in the table `sophie_business_knowledge` and are edited in **Sophie Mail**.
- An entry is searchable only when it is **published** and its scope is the BMS Pro product set. Drafts are invisible to Tinara.
- Tinara's own starter material is loaded with `scripts/add-tinara-knowledge.sql` (generated by `generate-tinara-knowledge-sql.ts`).

### How an entry becomes searchable ("ingest")
1. The text is **cut into passages** (chunks) of a sensible size.
2. Optionally an AI writes **the questions each passage answers** (`AI_SUPER_RAG_GENERATE_QUESTIONS`) to help matching.
3. Each passage is turned into a list of numbers (an **embedding**) by an OpenAI embedding model (`AI_SUPER_RAG_EMBEDDING_MODEL`).
4. Passages and embeddings are stored in `super_knowledge_chunks` (a vector column in Supabase).
5. Re-indexing writes the **new version first, then deletes the old**, so search never finds an entry with no passages.

### What happens when Tinara asks a question

```
Customer: "Is there a free trial?"
   │
   v
Tinara calls search_sales_knowledge("BMS Pro Trade free trial")
   │  (bridge ──MCP──> backend)
   v
Backend search:
   ├─ meaning search: embed the question, find the closest passages (pgvector)
   ├─ word search: drop filler words, match the words in the text
   │     (falls back to "any word" if "all words" finds nothing)
   ├─ passages both agree on rank first; one looser retry if nothing matched
   └─ a slow embedding call never holds up the answer (deadline)
   v
Result: FOUND + passages + confidence (high or low)
        or NO_MATCH + the topics the library does cover
   v
Tinara answers in one or two short sentences, only from those passages
```

**Rules around it**
- A **low-confidence** match is used only if it clearly answers the question.
- On **NO_MATCH** she searches once more with 2 to 4 keywords. If still nothing, or the service is down: *"I don't have that detail to hand, I can have a person follow up."* That is **not** treated as a "no" from the customer.
- She **never invents** prices, discounts, offers or capabilities.
- Searches are logged for quality (`super_rag_searches`) **without the question or passage text**.

### Exact numbers: plan facts
A meaning search is poor at exact figures, and a wrong price on a call is the costliest mistake. So **prices, billing period, trial length and limits** live in a separate **plan facts** table (`get_plan_facts`), valid between dates and only when published, and she quotes them exactly. **This is not built yet (plans and pricing are deferred),** so today she says she does not have it.

### Settings
`AI_SUPER_RAG_ENABLED`, `_EMBEDDING_MODEL`, `_TOP_K` (how many passages), `_MAX_DISTANCE` (how close counts as a match), `_SEMANTIC_DEADLINE_MS`, `_SEARCH_LOG`, `_GENERATE_QUESTIONS`, `_QUESTION_MODEL`. If Super RAG is off, Tinara still calls but is told **not to quote prices, terms or specific capabilities**.

---

## 5. The "agent link" (Super Agent), explained

**What it is.** The Super Agent is a watcher in Command Center. It never joins a call and never holds an admin login. When a product server (Trade) has a problem it can't fix alone, for example **a business's email mailbox connection broke**, Trade **reports** it to the Super Agent, and the Super Agent may send a **task** back.

```
Trade ──report (signed with AGENT_LINK_TRADE_EVENTS_SECRET)──> Command Center /api/agent-link/events
        1. report goes into the event inbox
        2. Super Agent opens or updates an incident
        3. fixed rules propose actions
        4. the POLICY GATE allows, sends for human approval, or refuses
        5. allowed actions are sent back as TASKS
Trade <──task (signed with AGENT_LINK_TRADE_TASKS_SECRET)── Command Center
        6. result recorded, or moved to an exception queue
```

- **Off unless** `AGENT_LINK_ENABLED=true` (Trade) and the Super Agent is enabled (backend).
- Two secrets, both **32+ characters, unique**: one signs **reports Trade → CC**, one signs **tasks CC → Trade**. The same two values must be on both sides.
- Reports are checked against the **exact bytes** that were signed, with a freshness window; the report's `product` must match the signature's product.
- The Super Agent may **search a business's published knowledge** (Super RAG) to help with an incident. It is read-only, limited per incident, and the passage text goes back to the person only, never copied into Super RAG.
- Trade keeps an **outbox** so a report is retried if Command Center is down.

**Relation to Sales:** none of the sales call, demo or handoff traffic goes through the agent link. Sales shares the **same backend and Super RAG library**, but uses the links in section 3.

---

## 6. The demo, wired up

```
Tinara (bridge) ─MCP send_demo_link──> backend
   backend: creates a one-time link record, signs sdl1.<id>.<sig>
            builds https://<AI_SALES_DEMO_BASE_URL>?t=<token>&r=<route>
   backend ──email/SMS (live sender)──> prospect

Prospect opens link ──> Trade /demo (page)
   Trade /api/demo/open ──signed event link_opened──> backend /sales/demo-events
        (carries a one-way hash of the email/number the prospect typed)
        backend: right person? ──yes──> accepted ──> Trade sets a session cookie
                              └─no──> link revoked
   Prospect finishes a task on a desktop
   Trade /api/demo/event ──signed task_completed (device: desktop)──> backend
        backend: moves lead to DEMO, counts a completed demo, deduplicates
```

- The **demo secret** (`SALES_DEMO_EVENTS_SECRET`) must be identical in Trade and the backend.
- The link base address must be **HTTPS**.
- The demo page cannot send or charge anything; it is a preview only.

---

## 7. Where each piece lives (code map)

| Piece | Folder |
|---|---|
| Sales rules, service, worker, MCP tools | `command-center-backend/src/modules/sales/` (`service.ts`, `call-gates.ts`, `scope-token.ts`, `bridge-client.ts`, `demo-link.ts`, `*-calendar.ts`) |
| Sales HTTP routes | `command-center-backend/src/routes/sales/` and `src/routes/ai/sales-trade-mcp.routes.ts` |
| Super RAG | `command-center-backend/src/modules/super-rag/` (`ingest.ts`, `search.ts`, `facts.ts`, `embeddings.ts`) |
| Super Agent and agent link | `command-center-backend/src/modules/super-agent/`, `src/modules/agent-link/`, `src/routes/agent-link.routes.ts`; Trade side `lib/ai/agent-link/` |
| Tinara's behaviour on the phone | `bmspro-voice-bridge/src/agents/sales/trade/` (`tools.mjs`, `outbound.mjs`, `greeting.mjs`) |
| The bridge server and Asterisk | `bmspro-voice-bridge/src/server/bridge.mjs`, `deploy/asterisk/` |
| Sales tab and demo | `bmspro-trade-adminpanel/components/sales/`, `components/sales-demo/`, `lib/sales/demo/`, `app/api/sales/`, `app/api/demo/` |

---

## 8. Settings that connect the parts

| Link | Backend setting | Other side's setting |
|---|---|---|
| Backend → bridge | `AI_SALES_TRADE_BRIDGE_URL`, `AI_SALES_TRADE_CONTROL_SECRET`, `AI_SALES_ALLOW_HTTP_FOR_LOCAL_TEST` (local http only) | Bridge: `BMSPRO_SALES_TRADE_OUTBOUND_ENABLED=true`, `BMSPRO_SALES_TRADE_CONTROL_SECRET` (same), `BMSPRO_SALES_TRADE_CALLER_ID`, `BMSPRO_CALLBACK_AMI_USER`, `BMSPRO_CALLBACK_AMI_SECRET`, optional `BMSPRO_SALES_TRADE_DIAL_PREFIX`, `BMSPRO_SALES_TRADE_MCP_URL` or the backend URL, `OPENAI_API_KEY` |
| Bridge → backend tools | `AI_SALES_MCP_ENABLED`, `AI_SALES_MCP_SIGNING_SECRET` | Scope token is minted by the backend and handed over per call |
| Trade → backend | `COMMAND_CENTRE_BACKEND_URL` (Trade, ends `/api`) | Backend verifies Firebase tokens |
| Demo events | `AI_SALES_DEMO_EVENTS_ENABLED`, `SALES_DEMO_EVENTS_SECRET` | Trade: `SALES_DEMO_ENABLED`, `SALES_DEMO_EVENTS_SECRET` (same) |
| Product events | `AI_SALES_EVENTS_ENABLED`, `SALES_EVENTS_SECRET_TRADE` | Trade signs with the same |
| Agent link | Super Agent settings in `super-agent/config.ts` | Trade: `AGENT_LINK_ENABLED`, `AGENT_LINK_TRADE_EVENTS_SECRET`, `AGENT_LINK_TRADE_TASKS_SECRET` |
| Super RAG | `AI_SUPER_RAG_*`, OpenAI key | none |

A quick **health check** of the call path: backend up, bridge up (`/health`), `AI_SALES_TRADE_BRIDGE_URL` reachable, control secrets identical on both sides, Asterisk AMI login works, and `check-mcp.mjs` in the bridge (`node --env-file=.env scripts/check-mcp.mjs <DID>`) lists the tools.

---

## 9. If a call does not happen: where to look first

| Symptom | Look at |
|---|---|
| Plan stays NOT SCHEDULED | Call gates: red message, **Calling checks** |
| Scheduled but never rings | Worker on? Bridge reachable (`/health`)? Control secrets equal? Deadline passed ("DISPATCH_WINDOW_PASSED")? Bridge busy ("BUSY")? |
| Rings, then silence or hang-up | Bridge log; OpenAI key; MCP tool listing; "Sales lead or outbound number changed" |
| Call shows UNKNOWN | Bridge restarted mid-dial, or no verified answer. Never redialled. Set the result by hand in Trade |
| Tinara says "I don't have that detail" | Super RAG off, entry not published, or no match. Publish or add the entry, then re-index |
| Demo link "unavailable" | `AI_SALES_DEMO_BASE_URL` missing or not HTTPS; demo secret missing |
| Demo "completed" not counted | Secrets differ between Trade and backend, or not a desktop |

---

## 10. What I could not verify

I read the code to write this, and I have not run a real phone call, real Asterisk, OpenAI Realtime, a real Supabase project, or a live agent-link report in this work. The Asterisk and SIP details (trunk, caller ID rules) depend on your phone provider and the server setup in `bmspro-voice-bridge/deploy/asterisk/` and `docs/`; use those guides for the telephony side.
