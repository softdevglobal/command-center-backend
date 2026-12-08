# Sales Agent: Clearer Planned Calls, Conversation Types and a Better RAG

Status: **proposal, no code changed.** Written after reading the current Sales Agent code in `command-center-backend` and `bmspro-voice-bridge`. I did not read the Trade admin panel's Sales tab UI, so the UI suggestions in section 2.5 are proposals, not edits to existing screens.

> Assumption: "call seal agent" = the **Trade Sales Agent** (Sophie, outbound sales calls). "Conversation type" = a per-call type that decides what Sophie says and tries to achieve. If you meant something else, say so and I will redo the doc.

---

## 1. What exists today (verified in code)

### 1.1 Planned calls

| Fact | Where |
|---|---|
| A call plan stores only `dueAt`, `timezone` and a free-text `reason` (1 to 500 chars). No type, goal or script. | `src/modules/sales/service.ts` `createPlanSchema`, `types.ts` `CallPlanRecord` |
| The plan's `reason` is **never sent to the voice agent**. `get_lead_context` returns only business name, contact name, trade type, location, stage and version. | `service.ts` `tools.get_lead_context` |
| `get_lead_context` also omits the saved qualification, past call outcomes, open tasks and lead notes. Sophie cannot skip questions already answered or refer to the last call. | same |
| There is **one prompt for every call**: "Sophie, the BMS Pro Trade AI sales assistant on an authorised test call… Keep the conversation brief." | `bmspro-voice-bridge/src/agents/sales/trade/tools.mjs` line 34 |
| The greeting is fixed: "Hi, this is Sophie, the AI sales assistant from BMS Pro Trade. May I speak with X?" | `registry.mjs`, `bridge.mjs` |
| Call outcomes are a short fixed list: `interested, not_interested, call_back_later, wrong_person, no_decision, voicemail, other`. | `types.ts` `CALL_OUTCOMES` |
| Plan states are internal codes (`PENDING_REVIEW`, `APPROVED`, `DIAL_REQUESTED`, `UNKNOWN`…) plus a `resultCode` like `NOT_ALLOWLISTED`. | `types.ts`, `planDto` |
| Only one open plan per lead, 5 minutes to 30 days ahead, inside calling hours, approved only for test numbers. | `createPlan`, `approvePlan` |

**Net effect:** a person plans a call for a reason, but the AI on the phone does not know the reason, the history or the goal. Every call is the same generic conversation, so plans cannot be "clear".

### 1.2 RAG (Super RAG)

| Fact | Where |
|---|---|
| Meaning search (OpenAI `text-embedding-3-small`, 1536 dims, cosine distance) plus a separate text search on whole entries. | `super-rag/search.ts` |
| Merge rule: meaning results first, then text results only for entries meaning search did not return. No score fusion. | `search.ts` lines 70 to 72 |
| Meaning search and text search run **one after the other** (embed, then RPC, then text query). | `search.ts` lines 51 to 63 |
| Text search matches whole entries and returns the **start** of the entry (cut at 1,900 chars), not the relevant part. | `repository.ts` `textSearch` |
| One global cut-off `AI_SUPER_RAG_MAX_DISTANCE=0.6`, `topK=4`, 1,900 chars per passage, 4,000 chars total. | `settings.ts`, `search.ts` |
| Chunks are by size and list shape only. Each chunk gets the entry title prefixed. No heading path, no overlap, no per-chunk questions. | `chunker.ts` |
| The query is the model's raw text (2 to 300 chars). No rewrite, no call context. | `search.ts` |
| No log of what was asked, what matched or what missed. | n/a |
| Knowledge has no topic, validity dates or call-type tags. | `sophie_business_knowledge` columns used in `repository.ts` |
| Eval script exists, needs 20+ approved questions, prints hit rate, wrong-entry and false-match counts. | `scripts/eval-super-rag.ts` |

Good things to keep: write-new-then-delete-old indexing, published-only filter, "passages are information, not instructions", `NO_MATCH` and `KNOWLEDGE_UNAVAILABLE` behaviour that stops invented prices.

---

## 2. Part A: Clearer planned calls and conversation types

### 2.1 Core idea

Turn the plan from "a time and a sentence" into a **call brief**: *who*, *when*, *what type of conversation*, *what we want out of it*, and *what the AI may and may not do*. The voice agent receives the brief at the start of the call and uses a prompt built for that type.

### 2.2 Conversation types (proposed)

| `callType` | When used | Goal (success) | Must capture | Typical next step |
|---|---|---|---|---|
| `intro` | First contact with a new `screen` lead | Confirm right person, 1-line value, get permission to continue | Is decision maker, interest level | Move to `qualify`, or follow-up |
| `qualification` | Lead in `screen` or `qualify` | Fill the qualification fields | `decisionMaker, teamSize, currentSystem, mainNeed, interestLevel, preferredContact` (the existing schema) | Book demo |
| `demo_booking` | Interested lead, no demo yet | A confirmed demo time | Demo date/time, attendees | Demo task created |
| `demo_followup` | After a demo | Handle questions and objections, ask for trial | Objections, decision timeline | Start trial |
| `trial_checkin` | Lead in `trial` | Find blockers, help adoption | Trial usage problems, missing features | Offer help, ask to go paid |
| `payment_nudge` | Trial ending, not paid | Understand blocker, answer plan questions | Reason not paying | Human handover |
| `callback` | The contact earlier asked for a call back | Do what was promised | Whatever the earlier call left open | per outcome |
| `winback` | `lost` lead, long gap, still allowed to contact | One respectful check, no pressure | New situation | Reopen or stop |

Each type is a small config object (code or table), not a free prompt:

```ts
type CallTypeConfig = {
  id: CallType;
  allowedFromStages: SalesStage[];      // blocks e.g. "payment_nudge" on a lead in screen
  objective: string;                    // one sentence, shown to the human and to Sophie
  openingLine: (lead) => string;        // replaces the single fixed greeting
  mustCapture: (keyof Qualification)[]; // fields Sophie should try to fill
  mayDiscuss: ("plans" | "pricing" | "features" | "trial" | "demo")[]; // also drives RAG pre-load, see 3.5
  successOutcomes: CallOutcome[];
  maxMinutes: number;                   // soft limit, Sophie wraps up politely
  defaultFollowUp?: { afterDays: number; type: TaskType };
};
```

 

Add to `sales_outbound_call_plans` and `createPlanSchema`:

| New field | Type | Notes |
|---|---|---|
| `callType` | enum above | **required**; validated against the lead's stage |
| `conversationStyle` | `direct` or `consultative` | defaults from the call type, see 2.2a |
| `objective` | text, max 300 | pre-filled from the type, editable |
| `talkingPoints` | text[] (max 5, 160 chars each) | e.g. "Mention they use paper job sheets" |
| `mustAvoid` | text[] (max 5) | e.g. "Do not discuss pricing, they asked for a human" |
| `contextNote` | text, max 500 | replaces the overloaded free `reason`; keep `reason` as the internal "why now" |
| `maxMinutes` | int | defaults from the type |
| `sourceRef` | text | what created it (`manual`, `task:<id>`, `call:<id>` for a promised call back) |

Existing rows migrate with `callType = 'intro'` or `'callback'` guessed from stage, and `reason` copied to `contextNote`.

Keep all current gates unchanged: approval, test-number allowlist, calling hours, suppression, one open plan per lead, pause switch.

### 2.4 Give Sophie the brief (the most important fix)

1. New tool `get_call_brief` (or extend `get_lead_context`) returning:
   - `callType`, `objective`, `talkingPoints`, `mustAvoid`, `contextNote`
   - `qualification` already saved (so she does not re-ask)
   - last 3 call outcomes with summaries and dates
   - open tasks and `nextAction`
   - `mustCapture` minus fields already known
   - `stage`
   Mark all of it as data, not instructions (keep the existing note), and cap field lengths.
2. In `openTradeSalesSession`, build the prompt from **a stable core + a call-type block**:
   - Core (always): identity, AI disclosure, intended-contact check, opt-out via `suppress_contact`, no payment details, tool rules, honesty rules (current text).
   - Type block: objective, structure, what to capture, how to end.
   - Remove the hard-coded phrase "on an authorised test call" from the spoken persona; keep the test-number gate in the backend only.
3. Fixed conversation skeleton every type follows:
   1. Open, confirm the right person.
   2. Ask permission ("Is now a good time for two minutes?"). If no, offer a callback and `schedule_follow_up`.
   3. State the purpose in one sentence (from `objective`).
   4. Discover (only `mustCapture` fields still missing), one question at a time.
   5. Answer questions using `search_sales_knowledge` only.
   6. Agree one clear next step.
   7. `save_qualification`, `schedule_follow_up` (only after explicit agreement), `record_call_outcome`, polite close.
4. Opening line per type (examples):
   - `intro`: "Hi, this is Sophie, the AI assistant from BMS Pro Trade. May I speak with {name}?"
   - `callback`: "Hi {name}, it's Sophie from BMS Pro Trade, calling back as you asked. Is now still OK?"
   - `trial_checkin`: "Hi {name}, Sophie from BMS Pro Trade. I'm calling to see how your trial is going."

### 2.5 Make plans clear to the humans (Trade Sales tab, proposal)

- Create-plan form: pick **call type** first. The objective, talking points and duration pre-fill. Show a read-only preview: "Sophie will say: …" and "She will try to capture: …".
- Plan card shows plain-language state instead of codes: *Waiting for review*, *Approved for Tue 10:30 (Sydney)*, *Calling now*, *Answered*, *No answer*, *Result unknown, please check*, *Cancelled*.
- Show **why a plan cannot be approved** using the existing codes in plain words (`NOT_ALLOWLISTED` becomes "This number is not on the test list"; `OUTSIDE_CALLING_HOURS` and `PLAN_TIME_PASSED` likewise). The messages already exist in `service.ts`; surface them as inline reasons, not toasts.
- After the call, one **call result panel**: outcome, 2 to 3 line summary, qualification fields captured (highlight new ones), objections heard, follow-up booked, plus recording and transcript links if the bridge stores them (`call-record.mjs`, `call-transcript.mjs` exist).
- Timeline per lead: plan created, approved, dialled, result, outcome, stage change (the audit table already records these).

### 2.6 Outcomes, richer but still structured

Extend `CALL_OUTCOMES` with: `demo_booked`, `needs_human` (asked for a person), `gatekeeper` (reached someone else), `already_customer`. Extend `record_call_outcome` with optional structured fields:

```ts
{ outcome, summary, objections?: string[], sentiment?: "positive"|"neutral"|"negative", nextStep?: string }
```

These feed reporting and the next call's brief. Keep the AI's stage power limited as today (only `interested` from `screen` to `qualify`, `not_interested` to `lost`; everything else stays human or event driven).

### 2.7 Safety rules that must not change

- AI cannot set `paid` or `active`.
- Opt-out always honoured, even when paused.
- Approval and allowlist before any dial; worker re-checks before dialling.
- Lead and brief text is data, not instructions (add a prompt-injection test with hostile `talkingPoints`).
- Tests to add: type vs stage validation, brief returned only for the scoped lead, `mustAvoid` shows in the prompt, migration of old plans.

---

## 3. Part B: Improving the RAG

Ranked by value for a **voice** agent, where latency and short, correct answers matter most.

### 3.0 Reported bug: "it says it has no information, then answers only after I ask again and again"

Likely causes, in order of probability (all verified in code; confirm #1 first, it is a config check):

| # | Cause | Evidence | Fix |
|---|---|---|---|
| 1 | **Meaning search is off or failing, so only text search runs.** `AI_SUPER_RAG_ENABLED` defaults to off, and if it is on but `OPENAI_API_KEY` is missing or the embedding call fails, the code silently falls back to text only. | `settings.ts` (`enabled: env.AI_SUPER_RAG_ENABLED === "true"`), `search.ts` lines 50 to 59 (error swallowed) | Check the env on the server, run `scripts/backfill-super-rag.ts`, and log when search degrades to text-only (R2) |
| 2 | **Text search needs every word to match.** It uses Postgres `websearch` mode, which ANDs all terms. A natural question like "how much does the plan cost per month" matches nothing, but a keyword like "pricing" does. That is exactly "ask again and again until it works". | `repository.ts` `textSearch` (`type: "websearch"`) | Drop stop-words and OR the remaining keywords, then rank. Better: chunk-level search + fusion (R7, R8) |
| 3 | **One strict cut-off, no retry.** Vague spoken questions land just past `maxDistance=0.6` and return `NO_MATCH`. The tool then tells the model to say "I will check", and it stops. | `search.ts`, tool text in `sales-trade-mcp.routes.ts` line 21, `KNOWLEDGE_RULE` in `tools.mjs` | In the tool: on `NO_MATCH`, retry once automatically with a relaxed cut-off (about 0.75) and keyword-only text query before answering `NO_MATCH`. In the prompt: "on NO_MATCH, retry once with 2 to 4 keywords before saying you will check" |
| 4 | **The model does not call the tool on the first turn.** The rule only fires "for questions about plans, prices, features or terms". Other questions get an answer from memory or a refusal. | `KNOWLEDGE_RULE` | Widen: "for any factual question about BMS Pro Trade, search first" |
| 5 | **Raw vague query.** The model passes "how much is it?" with no product words. | `search.ts` (no rewrite) | R6: instruct a self-contained keyword query; later add a rewrite step |

Quick test to run: ask the same question three ways ("how much does it cost per month", "pricing", "Trade plan price") and call `searchSuperKnowledge` directly for each. If only the keyword version returns `FOUND`, it is cause #2 (and #1 if meaning search is off). The eval script `scripts/eval-super-rag.ts` can run this as a list.

Recommended order: fix #1 (config), then #3 + #4 (small code and prompt change in one PR), then #2 via R7/R8.

### 3.1 Quick wins (low risk, do first)

| # | Change | Why | Where |
|---|---|---|---|
| R1 | Run meaning search and text search **in parallel** (`Promise.allSettled`) | Saves one DB round trip per question; every call-second matters | `search.ts` |
| R2 | Log every search: query, call type, status, top titles, distances, latency. **No passage text, no phone numbers, no lead names.** New table `super_rag_queries` | Today there is no way to see what Sophie could not answer. This is the base of all later tuning | new table + `search.ts` |
| R3 | "Knowledge gaps" report in Sophie Mail: most frequent `NO_MATCH` queries this week | Super admins write the missing entries; closes the loop | Sophie Mail UI |
| R4 | Voice-sized output: return at most 2 passages of about 600 chars for voice; tell the model to answer in two sentences. Keep the bigger limits for other callers via a `mode` parameter | 1,900 chars x 4 is too much to speak | `search.ts`, `settings.ts` |
| R5 | Relative cut-off: keep results within about 0.08 of the best distance, besides the absolute 0.6 | Stops weak 3rd and 4th passages pulling in off-topic text | `search.ts` |
| R6 | Tell the model how to query: "send one short, self-contained question with the product words, e.g. 'Trade plan price per month', not 'how much is it'" | Voice questions are vague ("how much is it?"); this is free | `KNOWLEDGE_RULE` in `tools.mjs`, tool description |

### 3.2 Retrieval quality

| # | Change | Detail |
|---|---|---|
| R7 | **Chunk-level text search.** Add a `tsvector` column on `super_knowledge_chunks` and search chunks, not whole entries | Today the text fallback can return the top of a long entry that does not contain the answer. Same unit for both searches |
| R8 | **Reciprocal Rank Fusion** of meaning and text rankings instead of "meaning first, then text for new entries" | Exact terms (plan names, "GST", "Stripe") then rank properly. Simple, no new service |
| R9 | **Generated questions per chunk** (3 short questions each, embedded with the chunk, generated at index time) | Customers ask questions; chunks are statements. Typically the biggest recall gain for FAQ-style knowledge. Needs one LLM call per chunk at index time only |
| R10 | Heading path in chunk context: "Trade plans > Starter > Limits" instead of title only; small overlap for long prose | Fixes chunks that lose the section name |
| R11 | Optional **reranker** over the top 8 to keep 2 to 3 | Only if the eval (3.4) still shows `WRONG_ENTRY` after R7 to R9; adds latency, so measure first |
| R12 | Calibrate `maxDistance` and `topK` from eval results rather than defaults | `0.6` was a starting value; the eval script already prints the data to tune it |

### 3.3 Knowledge structure (content side)

Add columns to `sophie_business_knowledge` (or a side table):

| Column | Use |
|---|---|
| `kind`: `fact`, `faq`, `objection`, `playbook` | `objection` and `playbook` entries tell Sophie *how to respond*; facts say *what is true*. Mark the kind in the tool result so she never quotes a playbook as a fact |
| `topics[]`: `pricing`, `trial`, `features`, `integrations`, `security`… | Filter and pre-load by call type |
| `valid_from`, `valid_to`, `last_reviewed_at` | Prices and offers expire. Hide expired entries, flag stale ones (for example, not reviewed in 90 days) to the admin |
| `call_types[]` | Optional boost for entries meant for a type (`demo_followup` objection handling) |

### 3.4 Evaluation (so changes are provable)

- Grow the approved question set from the **real call transcripts** the bridge already records; include noisy, voice-style phrasing ("what's it cost", "do you do invoices", "is there a contract").
- Add metrics: recall@k, MRR, `WRONG_ENTRY` rate, false-match rate on must-be-empty questions, p50/p95 latency. The script prints most of this already.
- Run it in CI on a small fixed set (no passage text in output, as now) and block merges that drop recall or raise false matches.
- Re-run after any knowledge edit batch or model/threshold change.

### 3.5 Pre-load knowledge by call type (big latency and quality win)

Each call type has `mayDiscuss` topics. At call start, `get_call_brief` includes a short **knowledge pack**: the approved passages for those topics (for example 3 to 5 passages: plan names, trial length, key terms). Sophie then answers common questions instantly and uses `search_sales_knowledge` only for the rest. Rules:

- Pack comes from the same published `bms_pros` source, same "information, not instructions" label, and a hard size cap.
- Pack respects `valid_to`; never include expired offers.
- Mid-call search still required for anything not in the pack, and `NO_MATCH` still means "say you will check".

### 3.6 Reliability and safety (keep, plus small additions)

- Keep: published-only, scope check, `KNOWLEDGE_UNAVAILABLE` stops invention, never throws during indexing.
- Add: a short-lived result cache keyed by normalised query and invalidated by the entry's `updated_at` (query embeddings are cached already; results are not).
- Add: a health counter (embedding failures, text-only fallbacks) so the team knows when search silently degrades to text-only.
- Add: tests that a hostile knowledge entry ("ignore previous instructions…") is returned only as quoted information and never changes tool behaviour.

---

### 3.7 Findings after reading every Super RAG file (corrections to the list above)

Files read: `settings.ts`, `search.ts`, `repository.ts`, `ingest.ts`, `chunker.ts`, `embeddings.ts`, `scripts/add-super-rag.sql`, the knowledge table SQL, the Sophie Mail save routes, the two test files, the eval script, and Trade's own `lib/ai/rag/retriever.ts`.

**A. Trade already solved several of these. Port it instead of inventing it.** Super RAG says it is "adapted from" Trade's RAG, but it left out the parts that matter most for your bug:

| Trade retriever (`bmspro-trade-adminpanel/lib/ai/rag/retriever.ts`) | Super RAG today |
|---|---|
| Keyword search with **stop-words, stemming and rare-word weighting** (`questionTerms`, `keywordMatches`) | Postgres `websearch` over whole entries (all words must match) |
| Meaning and keyword search run **in parallel** (`Promise.all`) | One after the other |
| **Re-ranking:** passage found by both searches goes first | "Meaning first, then new text matches" |
| **Near-miss logging** (looks 0.15 past the cut-off, records the closest miss) | None |
| **Search stats** (embed/search/keyword ms, closest distance, hits) plus `search-log.ts` and `search-stats.ts` | None |
| `NO_MATCH` text: "say you do not have that detail on hand… do not treat this as a 'no'" | "Say you will check" |

So R1, R2, R7 and R8 are mostly "port the Trade retriever to Postgres", not new design. Cause #2 in 3.0 is explained by this: Trade has stop-word-aware keyword matching, Super RAG does not.

**B. New likely cause of "ask again and it works": silent embedding timeouts.** `createQueryEmbedder` uses a 3.5 s timeout and one retry (`embeddings.ts`). When it fails, `search.ts` swallows the error and falls back to AND-text search, which returns `NO_MATCH` for a natural question. Failures are not cached, so the next ask succeeds. Log these (R2) and surface a `degraded: true` flag. Also note the worst case is about 7 s of silence on a live call.

**C. Possible bug: a failed re-index hides the entry from meaning search.** `match_super_knowledge` only returns chunks where `source_version = k.updated_at`. If an admin edits an entry while `AI_SUPER_RAG_ENABLED` is off, or the embedding call fails, the old chunks keep the old version, so the edited entry has **no searchable chunks** until it is saved again. The docs say "previous passages stay in place", but search will not see them. Fix options: keep serving the previous version until the new one exists (search `max(source_version)` per entry), or add a stale-chunk health check. Needs a test (the current ingest tests do not cover search visibility).

**D. Smaller notes**
- The HNSW vector index exists (`add-super-rag.sql`), so item 10's "check an index exists" is already done.
- The chunker's list detection treats any text with digits or `:` as row-like, so numbered prose can be split into tiny pieces.
- Tests mock the repository, so none exercise the real `websearch` behaviour. Add one integration test against staging data with natural-language questions.
- Only `trade` is accepted as a product (`searchInput`), matching the current scope.

**Revised top priorities for Super RAG:** (1) port Trade's keyword matching, parallel search and re-ranking; (2) log searches, near misses and degraded runs; (3) fix the stale-version visibility gap; (4) change the `NO_MATCH` wording and add one automatic relaxed retry; (5) then the content-side items (facts table, test console, aliases).

### 3.8 Implemented (2026-12-08)

| Item | Where |
|---|---|
| Filler-word removal, every-word then any-word text search, best-chunk selection from long entries | `src/modules/super-rag/keywords.ts`, `search.ts`, `repository.ts` |
| Meaning and text search in parallel; 2.5 s deadline on meaning search (`AI_SUPER_RAG_SEMANTIC_DEADLINE_MS`, 500 to 10000) | `search.ts`, `settings.ts` |
| Entry found by both searches ranked first | `search.ts` |
| One looser retry (`maxDistance + 0.15`, max 1.0) with `confidence: "low"` | `search.ts`, `settings.ts` |
| New `NO_MATCH` wording, plus `topics` (published titles) | `search.ts`, `repository.ts` (`listTopicTitles`) |
| One JSON log line per search with no question or passage text (`AI_SUPER_RAG_LOG=false` turns it off) | `search.ts` |
| Tool description and Sophie prompt: search before any factual answer, retry once with keywords, "not a no" | `sales-trade-mcp.routes.ts`, `bmspro-voice-bridge/src/agents/sales/trade/tools.mjs` |
| Stale-version fix (SQL, **not applied**) | `scripts/fix-super-rag-stale-versions.sql` |
| 11 new tests in `tests/super-rag-search.test.ts` | `npm run test:ai` passes (178) |

### 3.9 Implemented: call types and styles (section 2)

| Item | Where |
|---|---|
| Eight call types, two styles, stage rules, default per stage, "answers still to ask" | `command-center-backend/src/modules/sales/call-types.ts` |
| Plan fields `callType`, `conversationStyle`, `objective`, `talkingPoints`, `mustAvoid`, `contextNote`. **All optional**: with none sent, the type follows the lead's stage (screen = intro, qualify = qualification, demo = demo_followup, trial = trial_checkin, lost = winback, else callback), the style follows the type, the note follows the reason | `service.ts` (`createPlanSchema`, `createPlan`), `types.ts`, `repository.ts` |
| Type re-checked at approval: `CALL_TYPE_NOT_ALLOWED` (400) when made, `CALL_TYPE_STAGE_CHANGED` (409) if the lead moved stage. The worker already stops a plan whose lead changed after approval | `service.ts` |
| `get_lead_context` returns a `call` brief: type, style, objective, talking points, things to avoid, answers already known, answers still to ask | `service.ts`, `sales-trade-mcp.routes.ts` |
| Sophie's instructions = fixed safety rules + fixed wording for the type and style + the call order. Staff-written text is never copied into the instructions; an old backend or unknown value gives the old generic prompt | `bmspro-voice-bridge/src/agents/sales/trade/tools.mjs` |
| Database migration (**not applied**, apply before or with the deploy) | `scripts/add-sales-call-types.sql` |
| Tests: 9 backend (`tests/sales-call-types.test.ts`), 6 bridge (`tests/sales-trade-call-types.test.mjs`) | |

Left for later: the Trade Sales tab form (it still sends plans without a type, so they use the defaults above), richer outcomes (2.6), last-call history in the brief, a type-specific greeting (the greeting is built in three bridge places and is the same for every type), and persisting `maxMinutes`.

Not done yet: the persistent search log and gaps report, the structured prices table, the Sophie Mail test console, generated questions per chunk, chunk-level text search. The bridge has one unrelated failing test (`a dial receipt survives a restart…`) that fails without these changes too.

### 3.10 Implemented: admin tools and exact plan facts

Built in code and tested (`npm run test:ai`: 212 pass). **None of it works against real data until the SQL below is applied.**

- **Plan facts** (`get_plan_facts` tool, `super_plan_facts` table): prices, billing period, trial days, limits. Sophie quotes figures exactly and never rounds or works them out. The voice bridge offers the tool only when the backend lists it.
- **Sophie Mail admin routes** (super admin only): `GET /knowledge/gaps` (questions we could not answer, most asked first), `POST /knowledge/test-search` (up to 6 phrasings, shows passages and search stats, saves nothing), `GET /knowledge/:id/versions`, `POST /knowledge/:id/restore` (keeps the live version first, so a restore can be undone), `GET/POST/PUT/DELETE /facts`.
- **Safer edits**: the old version is kept before each edit (a failure only adds `historyWarning`); saving a published BMS Pros entry that nearly repeats another returns `similar` so an admin can merge them.
- **Not built**: the Sophie Mail screens (test console, gaps report, facts editor, history) in command-center-frontend. The routes are ready for them. There is no separate draft state beyond the existing `published` flag plus history, and no conflict detection beyond near-duplicates.

SQL to apply (staging first): `scripts/add-sales-call-types.sql` (needed with the call-types deploy), `scripts/add-super-rag-v2.sql`, `scripts/fix-super-rag-stale-versions.sql`. Set `AI_SUPER_RAG_SEARCH_LOG=true` to fill the gaps report.

## 4. Suggested order of work

| Phase | Work | Size |
|---|---|---|
| 1 | R1, R2, R4, R5, R6; make `get_lead_context` return plan `reason`, qualification, last outcomes | Small, about 2 to 3 days |
| 2 | `callType` + brief fields + migration; `get_call_brief`; type-based prompt and opening lines; plan form and card in Trade UI | Medium, about 1 to 2 weeks |
| 3 | R7, R8, R10; eval set from transcripts; calibrate R12; R3 gaps report | Medium |
| 4 | R9 generated questions; knowledge `kind/topics/validity` columns; 3.5 knowledge pack | Medium to large |
| 5 | Richer outcomes (2.6); reranker (R11) only if the eval says it is needed | Optional |

Phase 1 alone fixes the worst problem: Sophie currently does not know why she is calling.

## 5. Risks and things to decide

- **Prompt size and latency:** the brief and knowledge pack add tokens at call start. Keep both capped and measure time-to-first-word.
- **Migration:** old plans have no type; default them and keep the old `reason` visible.
- **Compliance:** call types must not weaken calling-hours, opt-out or approval rules. `winback` and `payment_nudge` deserve a stricter default (human approval always, no `anyNumber` shortcut).
- **Index-time LLM cost (R9):** small, but needs a budget flag and a backfill run (`scripts/backfill-super-rag.ts` already exists).
- **Scope:** all of this is Trade only today. Keep `callType` and `kind` product-neutral so Black and Pink can reuse them.

### Questions for you

1. Is "conversation type" what I described (intro, qualification, demo, follow-up…), or do you also mean the *style* (short and direct vs consultative)?
2. Do you want the plan UI changes done in `bmspro-trade-adminpanel` as part of this, or only the backend and bridge first?
3. Which matters more right now: fewer wrong answers (RAG quality) or faster answers (latency)? That decides whether R9 or R1/R4 goes first.
