# Tinara sales agent: plan and gap analysis (R02)

Sources compared:
- `BMS-Pro-Trade-Tinara-Sales-Handover-R02.pdf` (8 December 2026, 8 pages)
- `docs/Tinara-Sales-Agent-Knowledge-R02.md` (KB-01 to KB-09)
- What already exists in `command-center-backend`, `bmspro-voice-bridge` and `bmspro-trade-adminpanel` (read on 9 December 2026, branch state at that time)

**How far to trust this:** the code side is a read-through of the sales module, worker, bridge sales files and docs, not a line-by-line audit or a test run. Where a row says "verify", I did not confirm it. The acceptance matrix CSV named in the PDF was not provided, so section 6 is a proposal to reconcile with it.

**Ground rules from the pack that shape every item below**
- Public outbound stays off until a release decision. Everything here is rehearsal or isolated staging.
- The Markdown knowledge is not a permission policy. Limits live in services, not in the prompt.
- Sales data (Command Center) and customer data (Trade tenant) stay separate.
- Paid, booked and live are never set from the conversation alone.

---

## Progress

**Phase 1, slice 1 (9 December 2026), branch `tinara-sales-agent` in both `bmspro-voice-bridge` and `command-center-backend`, uncommitted:**
- A1, A2: Tinara persona and opener. Greeting is "Hi, this is Tinara, an AI assistant from BMS Pro Trade. May I speak with {name}?"; the "apply for a job" line and one scene come after the contact is confirmed.
- A3: no questionnaire. Every call type has an empty `mustCapture`, so `stillToAsk` is always empty; the prompt says not to run discovery questions.
- A4: the ten routes are fixed wording in the prompt (no DB field needed).
- A5: campaign profile. `AI_SALES_CAMPAIGN_BUSINESS_NAME`, `_RETURN_CONTACT` and `_COMPLAINTS_CONTACT` (all three required). Without them the worker dials nothing and plans wait (`CAMPAIGN_PROFILE_MISSING`). Tinara answers "who is responsible" only from the profile in the call brief.
- A7: capability matrix. `AI_SALES_VERIFIED_ROUTES` lists the demo routes the tested build can show (empty by default). Tinara offers only those and otherwise offers a person (`demo-routes.ts`).
- H1: `scripts/generate-tinara-knowledge-sql.ts` writes `scripts/add-tinara-knowledge.sql` with KB-03, KB-06 and KB-07 as UNPUBLISHED entries. A person must run it on staging and publish them. Behaviour rules (KB-01/02/04/05/08) stay in the prompt; prices are not loaded.
- H3: KB-09 templates in `message-templates.ts`. They render only with every field present and plain; no sending, consent or unsubscribe is built yet (that is Phase 3).
- A6 stop recording, as far as our code can reach: new `stop_recording` tool. On a confirmed request Tinara says she will end the call and has asked the team to remove any recording (never "deleted"), a handover task for staff is saved, and the bridge stops returning recording details for that call (status carries `recordingDeclined`). **Limit:** the audio itself sits in the phone system (Yeastar); nothing here deletes it. Staff must remove it. Whether recording is allowed at all, and for how long, is still the compliance decision in B7. If the backend lacks the tool, Tinara says she cannot change recording on the call, offers a person and ends it.
- H2 human handoff: new `request_human_handoff` tool (cancel, refund, negotiate, number_porting, feature_issue, other). Saves one handover task per call and reason for staff; Tinara offers nothing herself and says a person will follow up only after the task is saved.
- H4 Sophie-era knowledge: `scripts/review-sophie-era-sales-knowledge.sql` lists the old entries (read only) and holds a reversible unpublish statement for a person to run on the ids they choose. Nothing was removed.
- Renames: the bridge route is now `/tinara-sales-call` (the old `/sophie-sales-call` still works on the bridge, so deploy the bridge first, then the backend). Left on purpose: `trade-sophie-callback.mjs` and the Sophie names in other modes (owner callbacks, receptionist, onboarding), which are not sales.
- `qualification` call type retired: new plans cannot use it (`CALL_TYPE_RETIRED`), the qualify stage defaults to "Book a demo", and the Trade UI no longer offers it. Old plans still load.
- Still open in Phase 1: A5/A7 need real values set in the environment (campaign profile, verified routes); the knowledge SQL must be run and reviewed by a person; the Trade panel change is on its existing branch `ai-agent-development`, uncommitted.
- Tests: backend `tests/sales-*.test.ts` and `ai-sales-mcp` 68/68 pass (new files added to `test:ai`); bridge `tests/sales-*.test.mjs` 28/29 pass (183/184 across the whole bridge). The failing one, "a dial receipt survives a restart", fails on the untouched baseline too.

---

**Phase 2 (9 December 2026), branch `tinara-sales-agent` in `command-center-backend`, uncommitted:**
- **Finding:** the old `withinCallingHours` helper was never called by plan approval or the worker, so calling hours were not enforced at all. They are now.
- B1: pilot window (weekdays 09:00-17:00 in the contact's zone) is the default; `AI_SALES_CALLING_WINDOW=standard` selects the wider legal hours. Holidays come from `AI_SALES_HOLIDAYS` (national `2026-12-25`, state `VIC:2026-11-03`) and only count for years listed in `AI_SALES_HOLIDAY_YEARS`; no confirmed year, an unknown state or an invalid time zone holds the call. I did **not** type in a holiday list: someone must supply and confirm the dates.
- B2: Do Not Call Register evidence. A person records the wash result with `POST /api/sales/trade/leads/:id/dncr-check` (`not_registered`, `registered`, `exempt` plus a reference). Stored by number hash. Missing, stale (default 30 days) or `registered` holds the call. Test numbers skip only this check. No UI yet: API only.
- B3: attempt caps, default 3 calls per lead in 7 days and 1 per local day (`AI_SALES_MAX_CALLS_PER_LEAD`, `_CAP_WINDOW_DAYS`, `_MAX_CALLS_PER_LEAD_PER_DAY`).
- B4: suppression version read before the dispatch check and again at dispatch, kept in the audit entry and sent to the bridge.
- B5: every gate fails closed, with a test per gate.
- B6: release hold is on unless `AI_SALES_RELEASE_HOLD=false` AND `AI_SALES_RELEASE_AUTH_REF` names the owner's written authorisation. While on, only test numbers can be called, whatever `anyNumber` says. All gates run at approval (for the planned time) and again at dispatch (for now).
- C5: `sales_actions` receipts (action id, type, state, correlation id, code, no phone numbers) for dials, handovers and stop-recording. Dial receipts follow the result and reconciliation.
- SQL: `scripts/add-sales-call-gates.sql` (new tables `sales_dncr_checks` and `sales_actions`). A person applies it to staging **before** deploying this code. Without it the worker marks a plan as dialling and then cannot save its receipt, so no call is made and the plan ends as unknown.
- Settings endpoint now reports `releaseHold`, `callingWindow`, `campaignConfigured`, `holidayYearsConfirmed`.
- B7 recording default-off: `AI_SALES_RECORDING_MODE` is `off` unless it is `on` AND `AI_SALES_RECORDING_APPROVAL_REF` names compliance's approval. Every dial tells the bridge `recording: true/false`; when false (or when an older backend sends nothing) the bridge keeps no recording details and the receipt lives one day, not 90, and Command Center's recording-context route releases nothing. **Limit:** this controls what our systems keep and release. It does not switch the phone system's own (Yeastar) recording on or off; an admin must set that for the Sales trunk.
- B8 email and SMS suppression: one opt-out now stops everything. The number and the email address are both hashed into the suppression list, call, SMS and email permissions are set to refused, and open plans and pending tasks are cancelled. A wrong number blocks the number only, not the person's email. A "stop" recorded for an email address also stops calls. Staff can record a stop with `POST /leads/:id/suppress` (works while paused). `service.messaging.blockedReason(tenant, lead, channel, purpose)` is ready for the future delivery service: a requested link or summary needs a destination and no opt-out, marketing also needs recorded consent. It sends nothing, and no sender exists yet.
- Bridge last-mile re-check: every dial now carries `dispatchBy`, never later than 2 minutes ahead or the end of today's calling window. The bridge refuses a new dial after it (`409 DISPATCH_WINDOW_PASSED`) and refuses a request with no deadline (`400`). Asking again about an already-known call is still answered. **Limit:** the bridge checks time only. It does not hold the holiday dates, Do Not Call Register evidence or suppression list, so it cannot re-verify those itself; the backend does that at approval and at dispatch.
- Trade UI (components in `bmspro-trade-adminpanel`, on branch `ai-agent-development`, uncommitted): a "Calling checks" panel in the lead drawer (what is holding a call, the register check on record, a form to save a new check, and "Record that they asked to stop"), and gate chips on the Sales board (release hold, calling hours, holiday dates confirmed, campaign details, recording). New endpoints `GET /leads/:id/call-readiness`.
- Deploy order: apply `add-sales-call-gates.sql` on staging, deploy the **bridge first** (it now requires `dispatchBy`), then the backend, then the Trade UI.
- Team impact: test numbers are now also held to the window, holidays and caps, so evening test calls are no longer possible. Existing tests that relied on that were changed to in-window times.
- Tests: backend sales and MCP 96/96, bridge 185/186 (the same baseline failure), Trade UI typechecks.


### Phase 3 (demo link, booking, demo evidence): built provider-neutral, all off by default

- **Nothing works end to end yet, by design.** No calendar, no message sender and no demo environment are chosen, so every new tool reports UNAVAILABLE and Tinara says a person will follow up. These need decisions (see below).
- Tools (backend + MCP): `send_demo_link`, `offer_demo_slots`, `hold_demo_slot`, `confirm_demo_booking`. The link goes only to the address or number already on the lead (the model never supplies one), after the same opt-out and channel checks as any "requested" message. "Sent" is reported only after a `MessageSender` confirms; "booked" only after a `DemoCalendar` confirms. Both interfaces exist; the production defaults are "none".
- Booking: one hold per call, holds expire (`AI_SALES_DEMO_HOLD_MINUTES`, default 10) and the worker releases them. Offered slots are filtered by the calling-window rule in the lead's zone. A booking creates a `demo` task for staff; it never approves a call plan.
- Links: signed token `sdl1.<link id>.<sig>` with its own secret (`AI_SALES_DEMO_LINK_SECRET`), stored as a row (`sales_demo_links`) so it can be revoked; bound to the recipient by email/phone hash; needs `AI_SALES_DEMO_LINKS_ENABLED=true` and an HTTPS `AI_SALES_DEMO_BASE_URL`.
- Demo evidence: `POST /api/sales/demo-events`, HMAC-signed with a separate secret (`SALES_DEMO_EVENTS_SECRET`), off unless `AI_SALES_DEMO_EVENTS_ENABLED=true`. Types: `demo.link_opened` (recipient must match), `demo.session_started`, `demo.task_completed` (fixed task list, must be a desktop), `demo.no_show`, `demo.rescheduled`. Only `demo.task_completed` counts as a completed demo and moves the lead forward. Rejected events (forwarded link, revoked link, mobile) are stored and audited. No AI tool can complete a demo.
- Live bugs fixed on the way: `record_call_outcome` no longer accepts `demo_booked` without a confirmed booking receipt for that call, and the AI can reach the `demo` stage only with one. An opt-out now also revokes demo links and releases held slots. The bridge's `demo_booking` call-type wording no longer tells Tinara to book when there are no booking tools.
- SQL: `scripts/add-sales-demo.sql` (new tables, wider action types). Safe to repeat. A person applies it to staging before deploying.
- Not built, on purpose: Lynbrook fixture and sandbox, demo-mode outbound blocking, deep links, the requested-summary tool (needs plan facts, so pricing).
- Open decisions: which calendar (Google, Microsoft 365 or Trade's own) and the delivery service for SMS/email; where the demo runs (sandbox tenant in Trade or a separate app) and who owns the fixture.
- The call tool list shows the booking tools only when a calendar is really connected, and `send_demo_link` only when links are on and a sender is wired, so Tinara is never told to use a tool that cannot work. A held slot is re-checked against calling hours; a link opened by the wrong person is revoked and completion needs a genuine open first.
- Decided: a confirmed booking moves a lead from `screen` or `qualify` straight to `demo`. The AI still cannot reach `demo` without a booking receipt for its own call.
- Deploy order: apply `add-sales-call-gates.sql` first, then `add-sales-demo.sql` (it alters `sales_actions`), then deploy the backend; the bridge is backward compatible.
- Tests: backend `test:ai` 275/275 (19 new in `sales-phase3-demo.test.ts` and `ai-sales-mcp.test.ts`), bridge 187 with the same one baseline failure.

---

### Phase 5 (handoff and onboarding): backend built, off by default, no Trade UI yet

Built with the recommended defaults for decisions 5.0.1 and 5.0.2 (keep the 7 stages and add a separate handoff state; billing facts arrive only as signed Trade events). Change them if you disagree.
- **Handoff state** (`handoff.ts`, table `sales_handoffs`): none, demo_agreed, demo_booked, demo_completed, offer_accepted, billing_verified, provisioning, shadow, live, manual_review, closed. Forward-only. The AI can set only `demo_booked`, and only through a confirmed booking. A person sets demo_agreed, offer_accepted, manual_review, closed (with a reason). The demo system sets demo_completed. Trade's signed `subscription.paid` sets billing_verified and `account.active` sets live. No call tool can set any other state.
- **Conversion stops outreach:** offer_accepted or later (and manual_review or closed) holds every call with `CONVERTED` or `HANDOFF_HOLD`, at approval and again at dispatch. Reaching offer_accepted cancels open call plans and pending follow-ups and withdraws demo links and held slots.
- **Setup request:** `POST /api/sales/trade/leads/:id/provision-request`. A person only, only when billing is verified, once per lead, with `AI_SALES_PROVISION_ENABLED=true` and a `ProvisionSender`. There is no production sender, so it reports unavailable until Trade's endpoint is agreed. An unknown result is never resent (`RECONCILE_FIRST`). The payload has exactly the PDF's fields and no contact details, transcript or recording.
- **Trade's answer:** `POST /api/sales/provision-resolved`, signed with its own secret `SALES_PROVISION_RESOLVED_SECRET`. The lead comes from the request's own action, never the body; extra fields are refused. Complete moves to shadow; partial or failed moves to manual review and creates a handover task for a person (including any refund or credit).
- **Also added:** `GET` and `POST /api/sales/trade/leads/:id/handoff`.
- **SQL:** `scripts/add-sales-handoff.sql`. Apply after `add-sales-call-gates.sql` and `add-sales-demo.sql`.
- **Not built:** the Trade UI (5.6), the Trade onboarding audit (5.5, read-only work), a production sender, and decisions 5.0.3 and 5.0.4 (who approves; who owns the review queue). The "live" state assumes Trade's `account.active` means the tenant is live: confirm that with Trade.
- Tests: backend `test:ai` 284/284 (9 new in `sales-phase5-handoff.test.ts`).

---

### Phase 6 (measurement and pilot readiness): backend built, no Trade UI yet

- **Funnel (I1):** `GET /api/sales/trade/metrics?from=&to=` (default last 30 days). Headline: completed demos per 100 connected eligible calls (voicemail, wrong person and gatekeeper are not eligible). Every figure carries its sample size, and under 30 connected calls it is flagged a small sample. Breakouts: calls answered, no answer, failed; outcomes; no-shows; rescheduled; opt-outs; failed links; rejected demo events; unknown receipts. **Not recorded anywhere yet, and the report says so:** plan selected, complaints, qualified demos. "Qualified" has no definition in the pack I have.
- **Stop conditions (I4):** `sales_stops`. A stop pauses the agent, the agent cannot be resumed while any stop is open (`STOP_OPEN`), and only a person clears one, with a reason of at least 10 characters. Clearing does not resume; resuming is a separate step. The six codes: unauthorised_dial, unauthorised_send, wrong_billing, tenant_leak, misrepresented_feature, unresolved_record_state. **Detected automatically:** a receipt left unknown for over an hour (worker pass), and a signed setup answer that names a real request but the wrong prospect (tenant_leak). **Raised by a person only** (`POST /stops`): the other four, because nothing in this system can see them: Trade or staff must report them. The worker also needs `AI_SALES_WORKER_ENABLED=true` for the automatic check.
- **Sign-offs (I5):** `POST /signoffs` records a named person's sign-off for compliance, engineering, product, support or owner, with an evidence reference. Replaces that area's earlier sign-off. **The PDF's seven accountable areas are not in the files I have**, so these five are my assumption from the plan: rename them when Pawan assigns the owners. It records who signed; it cannot check they hold that role.
- **Release readiness:** `GET /release-readiness` is a checklist: five sign-offs, no open stops, campaign profile, holiday dates confirmed for this year, the owner's authorisation reference named, bridge configured, recording off or approved. It only reads. It never lifts the release hold.
- **SQL:** `scripts/add-sales-pilot-controls.sql` (tables `sales_stops`, `sales_signoffs`).
- **Not built:** the Trade UI, the Stage 1 simulated-call harness (I2) and Stage 2 isolated two-tenant workflow (I3), which are test environments, not backend features, and the stop detectors for the four conditions nothing can observe yet.
- Tests: backend `test:ai` 291/291 (7 new in `sales-phase6-pilot.test.ts`).

---

## 1. What exists today

| Area | Built | Where |
|---|---|---|
| Sales leads, stages, audit, scoped call tools | Yes, Trade only, behind off-by-default flags | `src/modules/sales/` |
| Call plans with human approval, allow-listed test numbers, worker that dials via the voice bridge | Yes | `service.ts`, `src/jobs/sales.worker.ts`, bridge `agents/sales/trade/outbound.mjs` |
| Suppression by phone hash; `suppress_contact` tool cancels pending plans | Yes (phone only) | `phone.ts`, `service.ts` ~L707-715 |
| Calling hours in the lead's timezone, manual blocked-date list | Yes, but looser than the pack | `time.ts`, `config.ts` |
| Signed product events `trial.started`, `subscription.paid`, `account.active`, replay-safe, unmatched-event review | Yes | `docs/sales-events.md` |
| Plan facts tool and knowledge search (Super RAG) | Yes, content to verify | `get_plan_facts`, `search_sales_knowledge` |
| Follow-up reminder emails to the internal sales team | Yes, off by default | `reminder-mail.ts` |
| Recording history for sales calls | Yes (90-day timing record noted in bridge) | `outbound.mjs`, Trade `lib/sales/recordings.ts` |
| Sales tab UI in Trade admin | Yes | `app/dashboard/sales/`, `components/sales/` |

This is a strong base for gates, audit and approval. The gaps are mostly in the **demo, offer, handoff and messaging** parts of the journey, plus a set of mismatches with the pack's wording and limits.

---

## 2. Gap analysis

Priority: **P0** blocks any Tinara rehearsal that matches the pack; **P1** blocks the controlled pilot; **P2** can follow.

### A. Persona, script and conversation design

| # | Pack says | Code today | Gap | Pri |
|---|---|---|---|---|
| A1 | Persona is **Tinara** (PDF p1, KB-01) | Prompt and greeting say **Sophie** (`greeting.mjs`, `tools.mjs` L44); RAG aliases mention Sophie | Rename or make persona configurable per campaign. Decide whether Sophie remains for inbound/other flows | P0 |
| A2 | Opening: "Hi, I'm Tinara, an AI assistant from BMS Pro Trade. I'm calling to apply for a job…" then one scene (KB-02) | Greeting: "this is Sophie, the AI sales assistant… May I speak with {name}?" | Pack opener does not ask for the contact by name first. Code's approach avoids leaking lead details to the wrong person. **Decision needed:** keep the name check and add the pack's job line after it, or follow the pack literally | P0 |
| A3 | **No discovery questionnaire** (PDF p2, KB-01/02) | `qualification` call type with `mustCapture`: decision maker, team size, current system, main need, interest, preferred contact; `save_qualification` tool | Directly conflicts. Remove or demote the qualification flow for Tinara; capture only what is needed for the next action | P0 |
| A4 | Ten routes (missed call, inbox, site visit, stale quote, unpaid invoice, schedule change, existing staff, existing software, price, busy) share one Lynbrook job (KB-03) | Call types: intro, qualification, demo_booking, demo_followup, trial_checkin, payment_nudge, callback, winback | No concept of a branch/route. Add a route field (or conversation-state) and fixed per-route wording. Keep fixed wording in code, not staff free text, as the existing design does | P0 |
| A5 | AI disclosure and sales purpose immediately; verified business, return contact, complaints contact from campaign profile; **campaign must not run if profile missing** (KB-02, PDF p7) | Disclosure present. No campaign profile object found | Add a signed campaign profile (responsible business, purpose, return contact, caller ID) and make the worker refuse to dial without it | P0 |
| A6 | Interruption handling, hang up on "don't call again", stop on "stop recording" (KB-02, KB-06) | Suppress tool exists; barge-in exists in bridge | Add "stop recording" handling and a test; add a "clear no ends contact for this opportunity" outcome distinct from opt-out (KB-04) | P1 |
| A7 | "Do not claim a feature exists until the tested demo can show it" (PDF p2) | Prompt has knowledge rules but no verified capability matrix | Create a versioned capability matrix that the demo build and the agent both read | P1 |

### B. Compliance gates (PDF p7)

| # | Pack says | Code today | Gap | Pri |
|---|---|---|---|---|
| B1 | Pilot window **weekdays 09:00-17:00** recipient local, no applicable state/national holidays | Weekdays 09:00-**20:00**, Saturday 09:00-17:00, Sunday blocked; holidays only via manual `AI_SALES_TRADE_BLOCKED_DATES` | Add a stricter "pilot window" mode (Mon-Fri 9-17, no Saturday). Replace manual list with a state + national holiday calendar by lead timezone/state | P0 |
| B2 | **DNCR eligibility evidence** where required | Plan `eligibility` is `UNVERIFIED` then `TEST_APPROVED`; no register check or evidence field | Add a DNCR washing record (date, source, result, expiry) on the lead; missing or stale means hold. Compliance to confirm when the exemption applies | P0 |
| B3 | **Attempt cap** | `attempts` is a dial retry counter, no per-lead contact cap found | Add a per-lead and per-day contact cap, enforced by the worker | P1 |
| B4 | Check twice: before dial and **at carrier dispatch with the suppression version** | Worker rechecks late and cancels (L843); no suppression version | Add a monotonic suppression version, read at approval and again at dispatch; mismatch means hold | P1 |
| B5 | "Missing or stale checks mean hold" | Some checks fail closed (no test numbers configured) | Make every new gate fail closed and add a test per gate | P0 |
| B6 | Public dialling disabled while release hold remains | `outboundEnabled`, `anyNumber` flags exist; `anyNumber` allows any Australian number once on | Add an explicit release-hold flag that overrides `anyNumber` and the worker, plus an owner release authorisation record | P0 |
| B7 | **Do not retain calls or transcripts by default**; recording needs compliance approval; do not proceed in recording mode if permission unclear | Bridge keeps a recording history record (90 days of media timing) and Trade has a recordings route | Confirm what is stored. Add a recording mode setting that defaults to off, plus a per-call consent state. Retention and jurisdiction sign-off from compliance | P0 |
| B8 | Suppression is independent, cancels pending sales actions, covers email/SMS | Phone hash only; cancels pending call plans and follow-up tasks (check tasks) | Extend to email/SMS identifiers, and to queued messages, demo holds and links | P1 |
| B9 | Commercial email/SMS needs consent, sender ID, working unsubscribe, enforced at dispatch | No prospect-facing messaging; only internal reminder email | Build the prospect messaging service in section C before any link or summary is sent | P0 |

### C. Next-step actions: link, booking, summary

| # | Pack says | Code today | Gap | Pri |
|---|---|---|---|---|
| C1 | Send an **immediate demo link** after permission; recipient-bound, time-limited, signed; confirm channel and destination narrowly | No such tool. Bridge sales tools: `get_lead_context`, `save_qualification`, `record_call_outcome`, `get_next_action`, `schedule_follow_up`, `suppress_contact` (+ search/facts) | New tool `send_demo_link` through the policy gateway with action ID, receipt, suppression check, template KB-09 | P0 |
| C2 | Offer **two real slots** in the prospect's local time; hold and book only the chosen slot; say "booked" only after confirmation; holds expire | `schedule_follow_up` records a follow-up time only; no calendar, slots or holds | New tools `offer_demo_slots`, `hold_slot`, `confirm_booking` backed by a calendar service with expiring holds. If calendar down, offer human follow-up | P0 |
| C3 | Requested-summary-only: send once, **no nurture enrolment** | None | Template + a flag that a summary is not marketing consent | P1 |
| C4 | "Not now" is not a scheduled callback | `schedule_follow_up` requires explicit agreement (good) | Add a test for "not now" to confirm no task is created | P2 |
| C5 | Action IDs with persisted receipts for dial, link, book, follow-up, checkout, provision; unknown effects reconcile, no blind retries | Dial has call IDs and a reconcile step; follow-up has a dedupe key | Generalise to a single `sales_actions` table (action_id, type, state, receipt, correlation_id) and use it for every new action | P0 |

### D. Desktop demo (PDF p3, KB-05)

| # | Pack says | Code today | Gap | Pri |
|---|---|---|---|---|
| D1 | Isolated sample workspace with a fictional **Lynbrook / six LED downlights** job | No demo workspace or fixture found in the repos read | Build a demo tenant or sandbox mode in Trade with fixed synthetic data and no real customer data | P0 |
| D2 | Start at the promised screen: Enquiry, Inbox, Quotes, Follow-ups, Accounts, Calendar, overflow queue | Trade has real screens; not wired to a demo entry | Deep links per route into the demo workspace | P0 |
| D3 | Time-limited, recipient-scoped link; sign in through approved method | Lead sign-up link `/onboard?salesRef=` exists but is a sign-up link, not a demo link | New demo-link type with expiry, single recipient binding, revocation and misuse test | P0 |
| D4 | Owner does the key click; nothing real is sent; preview labelled as preview | Not applicable yet | Demo mode must block all outbound effects (email, SMS, call, payment) at the service layer, not in the UI | P0 |
| D5 | "Completed demo" only after named task performed on desktop **and recorded by the demo system**; link opened, waiting room, reschedule, no-show are separate outcomes | `demo` is a stage; no demo session events | New demo events: link_sent, link_opened, session_started, task_completed, no_show, rescheduled, with the demo system as the source of truth | P0 |
| D6 | If staging is down: offer another session and log the failure | None | Failure outcome code and log | P2 |

### E. Plans, offer and checkout

Out of scope for now. Plans, offer versions, checkout and price wording will be planned separately later.

### F. Command Center to Trade handoff (PDF p5, KB-07)

| # | Pack says | Code today | Gap | Pri |
|---|---|---|---|---|
| F1 | State machine: Eligible, Contacted, Demo agreed, Demo booked or in session, Demo completed, Offer accepted, Billing verified, Provisioning, Shadow, Live; plus closed/no-fit, no-show, manual-review; suppression independent | Stages: screen, qualify, demo, trial, paid, active, lost | Different model. Either map old stages onto the new states or migrate. AI must never set paid/booked/live (already true for paid/active) | P0 |
| F2 | `TenantProvisionRequested.v1` event (event_id, action_id, correlation_id, prospect_id, authorised_owner_ref, business_display_name, offer_version, currency, verified_purchase_ref, agreed_setup_scope, handoff_version) | Not present. Existing events flow **Trade to Command Center** only | New outbound signed event, scoped server-side references, no transcripts, credentials or rating | P1 |
| F3 | `TenantProvisionResolved.v1` back to sales (tenant_id only if authorised, state, receipt_id, unresolved_step, safe_reason_code); no inbox/job/transcript/payment data | Not present | New inbound acknowledgement endpoint beside `/sales/events`, with origin, version, audience and tenant-binding checks. Never trust model-supplied tenant IDs | P1 |
| F4 | Partial provisioning stays quarantined; human handles refund/credit | None | Quarantine state and an operator queue | P1 |
| F5 | Sales stops promotional follow-ups for converted opportunity | Not verified | Add a conversion hook that cancels pending plans and messages | P1 |

### G. Tenant onboarding and live-in agent (PDF p6, KB-07)

I did not audit the Trade-side onboarding. `bmspro-voice-bridge/docs/ONBOARDING_SETUP.md` and `TRADE_SETUP.md` exist and should be checked against these steps.

| # | Pack says | Status | Pri |
|---|---|---|---|
| G1 | Owner chooses assistant name, voice, tone; business settings authoritative (not in knowledge) | Verify | P1 |
| G2 | Per-action approvals: answer, draft, send, book, quote, remind, escalate; least-privilege, verified sender identity | Verify. There is a Trade action policy (`trade-action-policy.test.mjs`) | P1 |
| G3 | Consented import with preview, counts, quarantine, import ID, reversible; stop rollback if live-linked | Verify | P2 |
| G4 | Tenant-only versioned knowledge; no sales content, no other tenants | Verify. Separate store from Sales Super RAG needs confirming | P1 |
| G5 | Shadow mode with owner watching a call, email, quote and escalation; test approval denied, outage, fallback | Verify | P1 |
| G6 | Activation receipt: config version, actor, approval; internal handoff to the tenant agent and acknowledgement | Verify | P1 |
| G7 | First live-service review; pause channel and revert to staff routing on failure | Verify | P2 |

### H. Knowledge content

| # | Gap | Pri |
|---|---|---|
| H1 | Ingest KB-01 to KB-09 into the sales knowledge store as **tagged, versioned chunks**, marked as working copy. KB-01 and KB-08 behaviour rules belong in the prompt or policy layer, not only in retrieval | P0 |
| H2 | KB-06 FAQ items that say "route to a human" (cancel, refund, negotiate, number porting) need a real handoff path and named owner, not only wording | P1 |
| H3 | KB-09 templates must be stored as reviewable templates with merge-field validation ("never send unresolved fields") and verified sender, not as free text | P0 |
| H4 | Remove or replace Sophie-era sales knowledge so the two personas never mix | P1 |

### I. QA, metrics and ownership (PDF p8)

| # | Gap | Pri |
|---|---|---|
| I1 | Funnel metrics: connected eligible calls, interested, demo starts, completed demos, plan selected, subscribed, live; **qualified completed demos per 100 connected eligible calls**; breakouts for no-show, opt-out, complaints, failed links, duplicate actions; show small samples | P1 |
| I2 | Stage 1 simulated-call harness scoring AI disclosure, one scene, interruption, no/stop, desktop next step without questionnaire. Existing bridge tests (`sales-trade-greeting`, `sales-outbound`) are a base | P1 |
| I3 | Stage 2 isolated workflow: stub dialler, synthetic owners, test inboxes, synthetic payments, **two isolated tenants**; tests for simultaneous suppression, link misuse, timezone/holidays, duplicates, payment retries, import conflicts | P1 |
| I4 | Stage 3 pilot stop conditions as automatic kill switches: unauthorised send/dial, wrong billing, tenant leak, misrepresented feature, unresolved record state | P1 |
| I5 | One accountable owner per area (7 areas listed in the PDF) with evidence per acceptance row. Not a code task; needs Pawan's assignment | P0 |

---

## 3. Decisions needed before building (plans and pricing excluded)

1. **Persona: DECIDED (9 December 2026).** Tinara is the sales agent name. Replace Sophie on the sales flow.
2. **Opener:** keep "May I speak with {name}?" before the pack's opener (safer for privacy), or follow the pack literally?
3. **Stage model:** adopt the PDF's 10-state machine, or keep the 7 stages and add the new states as sub-states?
4. **Qualification:** remove the questionnaire entirely, or keep it as an optional staff-only field?
5. **Recording:** is any recording allowed in the pilot? If not, what happens to the existing recording history for sales calls?
6. **Demo environment:** a separate sandbox tenant in Trade, or a dedicated demo app? Who owns the fixture?
7. **Calendar:** which calendar provider backs real slots and holds?
8. **DNCR:** who runs the washing, and is the pilot list exempt or washed?

---

## 4. Build plan

No dates, in line with the PDF. Each phase ends with a human review and staging only. Follow the existing rules in `docs/sales-agent-steps/00-README.md`: new feature flags off by default, SQL in `scripts/*.sql` applied by a human to staging first, `npm run build` and `npm run test:ai` before and after, new test files added to the `test:ai` list.

**Phase 0: decisions and ownership**
- Resolve the eight decisions above.
- Assign the seven accountable owners.
- Get the acceptance matrix CSV and reconcile section 6 with it.
- Exit: written answers and named owners.

**Phase 1: persona and script (A, H)**
- Tinara persona and opener, branch field for the ten routes, remove the questionnaire flow, campaign profile requirement.
- Ingest KB-01 to KB-09 as versioned working copy; templates as reviewable objects.
- Tests: greeting, disclosure, one scene, no questionnaire, interruption, no/stop, banned price phrases.
- Exit: Stage 1 simulated calls pass for all ten routes.

**Phase 2: gates (B, C5)**
- Pilot window, holiday calendar, DNCR evidence, attempt cap, suppression version and dispatch recheck, release-hold flag, recording mode default off.
- Unified `sales_actions` receipts with action IDs.
- Every gate fails closed with a test.
- Exit: a gate test matrix passes, including near-simultaneous suppression.

**Phase 3: demo and next steps (C, D)**
- Demo sandbox and Lynbrook fixture; demo mode blocks outbound effects in services.
- Demo link, slot offer, hold, booking, requested summary through the policy gateway.
- Demo session events and completion evidence.
- Exit: Stage 2 isolated workflow with a stub dialler and synthetic owners.

**Phase 4: offer and plan selection (E)**
- Not wanted: no subscription package, plan selection or checkout tools. Tinara only answers price questions through `get_plan_facts`.

**Phase 5: handoff and onboarding (F, G)** (detailed plan in section 4a)
- State machine migration, `TenantProvisionRequested.v1` and `Resolved.v1`, quarantine, conversion stops outreach.
- Audit Trade onboarding against PDF p6 and fill gaps.
- Exit: end-to-end with two isolated tenants, no sales data in tenant knowledge, acknowledgement receipt.

**Phase 6: measurement and pilot readiness (I)**
- Funnel metrics and automatic stop conditions.
- Compliance, engineering, product, support sign-offs and owner release authorisation.
- Exit: release decision. Public outbound stays off until then.

---

## 4a. Phase 5 plan in detail: handoff and onboarding (F, G)

Status: backend built (see Progress); Trade UI and audit not built. Scope follows your decision that there is no subscription, plan-selection or checkout tool. Sales never sells, bills or provisions. Trade tells sales when those things happened, and sales reacts. Same rules as every phase: new flags off by default, SQL in a script applied by a person to staging, fail closed, a test per rule, new tests added to `test:ai`.

### 5.0 Decisions needed first

1. **Stage model (F1).** Keep the 7 stages and add the PDF's states as a second field (a "handoff state"), or migrate to the 10-state machine? Recommendation: keep the 7 stages and add the handoff state beside them. It avoids a data migration and keeps the Trade board working. Needs your yes.
2. **What "offer accepted" and "billing verified" mean without a sales-side checkout.** Recommendation: they arrive only as signed events from Trade (the product that owns billing), never from a call. Sales stores them as facts. The AI can never set them.
3. **Who receives `TenantProvisionRequested.v1`.** Trade's own onboarding service, or a person first? Recommendation: a person approves in the Trade Sales tab before the event is sent. No automatic provisioning in the pilot.
4. **Quarantine owner.** Who works the partial-provisioning queue (F4)? Needs a named person.

### 5.1 Handoff state (F1)

- New field `handoff_state` on the lead, values: `none`, `demo_agreed`, `demo_booked`, `demo_completed`, `offer_accepted`, `billing_verified`, `provisioning`, `shadow`, `live`, `manual_review`, `closed`. Suppression stays independent of it.
- Forward-only, like product events today. `decideStageMove` gets a matching rule: the AI may never set any state past `demo_booked`; `demo_booked` still needs the booking receipt from Phase 3; `demo_completed` comes only from the signed demo event; the rest come only from signed Trade events or a person with a reason.
- Mapping to existing stages: `demo_booked`/`demo_completed` to `demo`, `offer_accepted` to `trial` or `paid` as Trade reports, `live` to `active`. The stage keeps moving through the existing product-event path.
- Tests: the AI cannot set any state beyond `demo_booked`; a state never moves backwards; every move is audited with its source.

### 5.2 Conversion stops outreach (F5)

The one piece that matters for the calling agent, and it is small.
- On `offer_accepted` (or any later state), call a new `withdrawOutreach` step that reuses `applySuppression`'s cleanup without writing a suppression: cancel open call plans, cancel pending follow-up tasks, revoke demo links and release held slots. The lead is marked converted, and `callBlockedReason` refuses any new call with code `CONVERTED`.
- Promotional messages stop. Messages the person asked for (a demo link, joining instructions) are not promotional and stay allowed until the demo is done.
- Tests: a converted lead cannot be dialled; open plans and tasks are cancelled; a near-simultaneous approval is caught at dispatch (the existing dispatch re-check).

### 5.3 Outbound `TenantProvisionRequested.v1` (F2)

- Signed outbound event with its own secret (`AI_SALES_PROVISION_SECRET`) and flag (`AI_SALES_PROVISION_ENABLED`, off). Fields exactly as the PDF lists: event_id, action_id, correlation_id, prospect_id, authorised_owner_ref, business_display_name, offer_version, currency, verified_purchase_ref, agreed_setup_scope, handoff_version.
- Built on `sales_actions` (new type `provision_request`): one action id per request, a state, and no blind retries. An unknown result is reconciled, never resent.
- Sent only after a person approves it in the Trade Sales tab. It carries server-side references only: no transcripts, no call recordings, no credentials, no rating, no payment details.
- A `ProvisionSender` interface with no production implementation until Trade's receiving endpoint is agreed, the same pattern as the calendar and message sender. Until then it reports unavailable.
- Tests: needs approval; one request per action id; an unknown result is not repeated; the payload contains none of the forbidden fields (a test that checks field names).

### 5.4 Inbound `TenantProvisionResolved.v1` (F3, F4)

- New signed route beside `/sales/events`, own secret, off by default, same HMAC scheme and 300 second skew. Checks origin, version, audience, and that the tenant id matches the action it answers. Never trusts a tenant id from a model.
- Stores the receipt id, state, unresolved step and a safe reason code. Rejects any payload carrying inbox, job, transcript or payment data.
- A partial result moves the lead to `manual_review` and creates a `handover` task for the named quarantine owner. A person handles refunds or credits; sales does nothing.
- Tests: wrong tenant, stale timestamp, bad signature, duplicate event id, forbidden fields, partial result lands in quarantine.

### 5.5 Trade onboarding audit (G1 to G6)

Read-only audit first, no code. Check `bmspro-voice-bridge/docs/ONBOARDING_SETUP.md`, `TRADE_SETUP.md` and Trade's action policy against PDF page 6, and write the result into this doc as a table of pass, gap or unknown. Items to confirm: owner chooses name, voice and tone (G1); per-action approvals (G2); consented import with preview and reversal (G3); tenant knowledge kept separate from sales content (G4); shadow mode with an owner watching (G5); activation receipt (G6). Fixes are planned only after the audit, because this is Trade-side work outside the calling agent.

### 5.6 Trade UI

In the lead drawer: show the handoff state, the conversion stop, the provision request with an Approve button, and the quarantine queue. Same pattern as the Calling checks panel.

### 5.7 Build order and exit

1. 5.0 decisions. 2. 5.1 handoff state. 3. 5.2 conversion stop (can ship alone and is the most useful part). 4. 5.4 inbound resolved event. 5. 5.3 outbound request. 6. 5.6 UI. 7. 5.5 audit in parallel.
- Exit: end to end with two isolated tenants on staging, no sales data in tenant knowledge, an acknowledgement receipt, and a converted lead that is never called again.

### 5.8 Risks

- The two events are a contract with Trade. Their shape must be agreed with Trade's owner before code, or both sides change twice.
- If billing verification is not available as a signed event from Trade today, `billing_verified` cannot be set and provisioning stays blocked. Check this first.
- Nothing here is approved for real prospects. The release hold stays on.

---

## 5. Risks and things not established

- The PDF states there is no evidence of a production-ready demo, verified integrations, billing metering or approved public outbound. This plan does not change that.
- Existing code allows a super admin to approve calls to **any Australian number** when `AI_SALES_TRADE_ANY_NUMBER_ENABLED=true`. Under the pack's release hold this must be overridden (B6).
- Calling hours in code are looser than the pilot window (B1). Do not rely on them for the pilot.
- The 90-day recording history (B7) may conflict with the "no retention by default" rule. Treat as a compliance question before any real call.
- Legal and regulatory points (DNCR, ACMA, OAIC, recording consent) need compliance sign-off. Nothing in this document is legal advice.

---

## 6. Acceptance checklist (proposed, reconcile with the CSV)

- [ ] Tinara discloses AI, business and purpose in the first turn; one scene; no questionnaire
- [ ] Stop or "don't call again" suppresses immediately, cancels queued actions, no confirmation marketing message
- [ ] No call without signed campaign profile, DNCR evidence, window, cap, suppression check at approval and dispatch
- [ ] Release hold blocks all public dialling regardless of other flags
- [ ] Demo link is time-limited, recipient-bound, revocable and misuse-tested
- [ ] Slot is described as "booked" only after calendar receipt; abandoned holds expire
- [ ] "Demo completed" recorded only by the demo system after the named task
- [ ] Demo mode cannot send, call, charge or touch live data
- [ ] Provisioning is deduplicated, quarantined if partial, and returns only status and correlation ID
- [ ] Tenant knowledge contains no sales content; two tenants cannot see each other
- [ ] Owner can sign in, pause each channel, and has a named human escalation path
- [ ] Duplicate actions, unknown sends and unknown payments reconcile without blind retry
- [ ] Funnel metrics report completed demos per 100 connected eligible calls with sample sizes
