# Tinara Call Scripts: Plan (editable greeting and behaviour, with defaults)

Status: **STEPS 0 TO 5 AND 7 BUILT, NOT YET DEPLOYED.** The test call (step 8) is not built. Section 0 lists what was built and where it differs from this plan. Everything else below is still the design.

## 0. Build status (read this first)

Built, all behind `SALES_CALL_SCRIPTS_ENABLED` (off by default, so behaviour equals today):

| Repo | What |
|---|---|
| bmspro-voice-bridge | `call-script.mjs` (parse, render, `pick`), `greeting.mjs`, `tools.mjs` (named constants, `pick` overrides, setup-time `get_call_script`), `outbound.mjs` (parse, keep, `scriptApplied`), `bridge.mjs` and `registry.mjs`. Tests: `call-script.test.mjs` (16), `sales-instructions-snapshot.test.mjs` (3, 960 combinations unchanged). |
| command-center-backend | `scripts/add-sales-call-scripts.sql`, `call-script-defaults.ts`, `call-scripts.ts`, `call-scripts-repository.ts`, `call-scripts-service.ts`, `routes/sales/call-scripts.routes.ts` (mounted at `/api/super-admin/sales-call-scripts`), dispatch + `get_call_script` in `service.ts`, `bridge-client.ts`, `default.ts`. Tests: `tests/sales-call-scripts.test.ts` (19). |
| command-center-frontend | Call scripts tab in `SophieBusinessKnowledgePanel.tsx`, `services/salesCallScriptsApi.ts`, `tabs/call-scripts/CallScriptsPanel.tsx` and `CallScriptEditor.tsx`. Builds and lints clean. |

Differences from the design below:
1. **Versions used by a call** are kept in a small table `sales_call_script_uses (plan_id, versions, applied)` instead of new columns on `sales_outbound_call_plans` and `sales_call_outcomes`. Same behaviour, no change to the existing tables. `script_applied` lives there too; the audit entry `call_plan.dialled` also records `scriptVersion`.
2. **`scriptApplied`** means "the bridge accepted the opening in the dial request", reported once the dial returns. It is only present when a script was sent. It does not prove the later instruction fetch worked.
3. **Not in version 1:** style default and max-minutes overrides per call type (columns left out), the protected rules table `sales_call_rules` (step 7), the test call (step 8), a separate `types.ts` and the `DiffConfirmDialog`. Shared team notes are limited to 800 characters because the bridge drops longer ones.
4. **Validation** is one backend route per type (`/validate`, plus the same problems inside `/preview`); the page uses `/preview`.
5. **Default wording** is duplicated in `call-script-defaults.ts` for the page to show. A bridge test (`defaults match the backend copy`) fails if the two drift, when the repos sit side by side.

### Step 7: protected rules (built)

The rules that used to be fixed are editable under **Call scripts > Rules (advanced)**: brief, campaign, handoff (with and without the tool), recording (with and without), booking (with, without, and the booking call without tools), link (with and without), the core safety text and the demo screens. Everything stays the built-in text until a rule is published.

| Repo | What |
|---|---|
| bmspro-voice-bridge | `call-script.mjs`: `RULE_REQUIRED` (the single source of what each rule must still say), `ruleText`, `rules` and `demoRoutes` in `parseInstructionScript`. `tools.mjs`: every rule goes through `pick(override, built-in)`; demo screens can be switched off or described, never added. Tests: `call-rules.test.mjs` (9), call-script drift test extended. |
| command-center-backend | `scripts/add-sales-call-rules.sql` (table, 3 functions, grants), `call-rules.ts`, `call-rules-repository.ts`, rules methods in `call-scripts-service.ts`, `/rules/...` routes. `call-script-defaults.ts` now also carries the rule texts and the required-content patterns, generated from the bridge. Tests: `sales-call-rules.test.ts` (17). |
| command-center-frontend | `RulesPanel.tsx` and the "Rules (advanced)" view. |

How it works, and where it differs from the design in sections 9 and 18:
1. **Core safety text is two rules**, `safety_start` (approved call, ask for the intended contact, opt-outs) and `safety_end` (payment details, tool use, saving the call result, follow-ups), because the text sits on both sides of the knowledge rule. The persona text, the ten demo routes' wording and the knowledge and price rules are not editable.
2. **What a rule must still say** is checked when you save, when you publish, when you roll back, and again by the bridge before a call. A text that fails is refused with the reason, and the bridge falls back to the built-in text for that rule only. Every built-in text passes its own checks, so you can start from it ("Copy the built-in text to edit").
3. **Publishing** needs the word PUBLISH typed and `reviewedUpdatedAt` equal to the draft's current `updatedAt`, which the page only has after you open "Compare with the built-in text". Any later edit to the draft needs a new review. The server enforces both, but it can not prove a person read the comparison. Rolling back needs the same confirmation. Only the exact super admin roles can use these routes; the setup secret and the legacy `admin` role get a 403.
4. **Limits:** 2,500 characters per rule and 12,000 for all edited rules together (checked at publish and again by the bridge, which drops all rules rather than apply some). No links, long numbers or prices.
5. **Reset to the built-in text** publishes an empty rule, which adds nothing to a call.
6. **Delivery:** published rule versions are saved with the call at dispatch (`rule:<key>` in `sales_call_script_uses`) and returned by `get_call_script`, so a call keeps the rule versions it started with. Rules never travel in the small dial request, and a call with only edited rules dials exactly as before.
7. **Not done:** a real test call before publishing (section 10, phase 2), so the only check is the comparison and the typed confirmation.
8. **Generated defaults:** `call-script-defaults.ts` in the backend is written by `npm run export:call-script-defaults` in the bridge repo (`scripts/export-call-script-defaults.mjs`). Run it after changing any built-in text or required-content pattern; the bridge test "defaults match the backend copy" fails until you do.
9. **Reading a call's versions** is one query per table (scripts and rules), run in parallel at call setup, because on the gpt-live path setup finishes before Tinara's first word. Not timed yet.
10. **The page was clicked through once, in a throwaway browser-like test** (save a draft, compare, type PUBLISH, publish; the review and the messages survive the reload). That check found and fixed a real bug: comparing used to reload the page and reset the review, so Publish could never enable. The test is not in the project (it has no test runner); it lives outside it and was run by hand. It has not been run in a real browser.
11. The "confirmed on N of the last M calls" line only counts calls where the bridge confirmed a custom opening. A call that uses only edited rules is not counted.

Staging smoke test for rules (after `scripts/add-sales-call-scripts.sql`, apply `scripts/add-sales-call-rules.sql`):
1. Open Rules (advanced). Every rule shows "Built-in".
2. Pick the Demo link rule, copy the built-in text, add a sentence, save a draft. Try deleting the word CONFIRMED: the page shows it as missing and will not save.
3. Compare with the built-in text, type PUBLISH, publish. Edit the draft again and check Publish is disabled until you compare again.
4. Publish once more, then publish the earlier version again with the PUBLISH box in "Earlier versions".
5. With both flags on, dispatch a plan to a test number and check `sales_call_script_uses.versions` contains `rule:link`, and listen for the edited wording.
6. Switch off one demo screen and check Tinara no longer offers it.

Not done and needs a person:
- **The SQL has not been run.** No database was available. Apply `scripts/add-sales-call-scripts.sql` to staging by hand and check the three functions (`save_`, `publish_`, `rollback_sales_call_script`) before turning the flag on. The in-memory test repository follows the same rules but is not the SQL.
- **No real call was placed.** Both flags (`SALES_CALL_SCRIPTS_ENABLED` on the backend and the bridge) must be set, a script published for a call type, and a real call listened to.
- **Staging smoke test** (run through the page or the API, in this order, with `SALES_CALL_SCRIPTS_ENABLED` still off):
  1. Apply `scripts/add-sales-call-scripts.sql`. Open Sophie Inbox, Information, Call scripts: every type shows "Default".
  2. Save a draft for First call (needs a reason), then Publish. Expect "Customised v1".
  3. Open a second browser tab on the same draft, save in one tab, then save in the other: expect the "Someone else changed this draft" message (409).
  4. Edit and publish again (v2), then publish v1 again from "Earlier versions". Check only one version is published at any time.
  5. Turn the flag on for the backend and the voice bridge, dispatch one plan to a test number, and check: a row in `sales_call_script_uses` for that plan with the versions, `applied = true`, the opening spoken is the custom one, and the audit entry `call_plan.dialled` has `scriptVersion`.
  6. Turn the flag off again and confirm the next call uses the built-in opening.
- **Time to measure in the pilot:** the dispatch read (limit 5 seconds) and the call setup time with and without a script. On the gpt-live path the setup finishes before Tinara's first word, and `get_call_script` adds up to three small reads there (limit 5 seconds, run in parallel with the lead context). Nothing has been measured yet.
- **The dispatch lookup limit is 5 seconds, not 300 ms.** The first deployed calls fell back to the built-in opening because 300 ms was too short for a database in another region (the audit entry `call_plan.dialled` showed `scriptVersion` empty and `sales_call_script_uses.applied` was `false`). It runs in the background worker before the phone rings, so nobody waits on it. Override with `SALES_CALL_SCRIPTS_DISPATCH_TIMEOUT_MS` (300 to 20000). When the limit is hit the backend log says: `[call-scripts] Looking up the script took longer than the limit`.
- **Timeout behaviour:** if the dispatch read is slower than 5 seconds the call dials with the built-in opening. If that read finishes later anyway, its record is marked "not applied" and the call also gets no custom instructions, so a call never mixes a default opening with custom instructions. The same applies when a chosen opening is too big for the dial request.
- Four older backend tests fail with or without these changes (calling-window and holiday tests: `sales-call-gates`, `sales-service`, `sales-phase2-followups`).


Repos: `command-center-backend` (storage, API, dispatch), `command-center-frontend/command-center` (the page), `bmspro-voice-bridge` (speaks and applies it).

## 1. Goal and decisions

From Sophie Inbox in the Command Center, a super admin controls how Tinara opens and behaves on each call type (first call, second call, demo call, and so on) with no code change.

Decisions already made:
1. One script per call type for the opening line, plus one shared block for tone and call flow.
2. "May I speak with {name}?" is the default; each call type can switch it off.
3. **Everything Tinara does today is the default.** The built-in text stays in code as the permanent fallback. The database holds only overrides. No override means the default. Every setting has "Reset to default".
4. Every default is editable, including the rules that used to be fixed (booking, link, handoff, recording, brief, campaign, core safety, demo screens). The risky ones are "protected settings" with extra safeguards (section 9).

### 1.1 Big picture

```mermaid
flowchart LR
  A["Admin<br/>Sophie Inbox, Call scripts tab"] -->|"edit, preview, publish"| B["Command Center backend<br/>/api/super-admin/sales-call-scripts"]
  B --> C[("Supabase<br/>sales_call_scripts<br/>sales_call_rules")]
  W["Sales worker<br/>service.ts dispatch"] -->|"reads published versions"| C
  W -->|"dial request: small opening only"| V["Voice bridge<br/>outbound.mjs"]
  V -->|"setup-only tool get_call_script"| B
  V -->|"speaks opening, builds instructions"| T(("Tinara on the phone"))
  T --> L["Lead"]
```

How to read it: the admin only ever talks to the backend. The worker reads what the admin published and hands the voice bridge a small opening in the dial request. The bridge fetches the longer instruction text from the backend itself, after the person picks up. If any link fails, the bridge uses the built-in defaults.

## 2. How it works today (verified)

| Part | Where | Notes |
|---|---|---|
| Opening line | `bmspro-voice-bridge/src/agents/sales/trade/greeting.mjs` `salesGreeting` | Hardcoded. Only `callback` changes it (", calling you back"). |
| Call types (8) and defaults | `command-center-backend/src/modules/sales/call-types.ts` | `qualification` is retired. `defaultCallType(stage)`: screen to `intro`, qualify to `demo_booking`, demo to `demo_followup`, trial to `trial_checkin`, lost to `winback`, otherwise `callback`. |
| Behaviour, style, call order, demo offer, rules | `bridge/.../trade/tools.mjs` lines 24 to 58 and `salesInstructions` | Constants listed in section 3. The core safety text and scope text are **inline long lines** (about lines 88 to 92). |
| Style per plan, max minutes | `service.ts`: style saved on the plan at creation (~668); `maxMinutes` read from `CALL_TYPE_CONFIG` in `get_lead_context` (~1138) | |
| How a call starts | `service.ts` ~1685 mints a scope token, then `bridge.dial({... callType ...})`. Bridge `outbound.mjs` keeps `callType` in an in-memory record for 45 s. | Dial body limit is **4096 bytes** (`readBody`). |
| Opening spoken, Deepgram path | `bridge.mjs` ~416 `salesGreeting(...)` | |
| Opening spoken, gpt-live path | `bridge.mjs` ~878 uses `businessSession.greeting`, which is the instruction at `tools.mjs` ~178 ("Introduce yourself as Tinara... ask to speak with {name}"). **It does not use `salesGreeting`.** | Which path runs depends on `useDeepgram` (`audio/providers/config.mjs`). |
| Third copy | `registry.mjs` 31 `openingGreeting` | Used only when the call is not an outbound sales call; verify. |
| Call brief and facts | MCP tools in `sales-trade-mcp.routes.ts`. `get_lead_context` **is in `SALES_TRADE_TOOLS`, so the model can call it**. `get_feature_facts` is setup-only and never offered to the model. | Pattern to copy for scripts. |
| Memory of earlier calls | Read in `get_lead_context`, after the greeting | The bridge cannot know at greeting time whether the lead is "returning". |
| Server tenant | `AI_SALES_TENANT_ID` from env; the server decides, never the caller | |
| Tables | `sales_outbound_call_plans`, `sales_call_outcomes`, `sales_audit_events` (accepts a null lead id) | |
| Auth for the Command Center pages | `/api/super-admin/...` with `requireSuperAdminOrSetup`; the frontend calls it with `apiFetch` (adds the token) | The Trade sales API at `/api/sales/trade` is for the Trade admin panel and uses a different token. Do not use it. |
| Backend tests | `node --import tsx --test`, files listed by hand in the `test:ai` script of `package.json` | Not vitest. New test files must be added to that list. |
| Bridge tests | `node --test tests/*.test.mjs` | New files are picked up automatically. |
| Frontend tests | None. `package.json` has no test script. | |

## 3. The settings: defaults, overrides and what each does

Each row's **default** is the existing constant. An override replaces it when published.

| Setting | Default (constant) | Scope | Group |
|---|---|---|---|
| Opening line | standard line in `salesGreeting` | per call type | Opening |
| Ask for contact by name | on | per call type | Opening |
| Behaviour | `CALL_TYPE_BLOCKS[type]` (intro, qualification, demo_booking, demo_followup, trial_checkin, payment_nudge, callback, winback) | per call type | Behaviour |
| Offer the demo on this call type | on, except `demo_followup` (off) | per call type | Behaviour |
| Style default and max minutes | `CALL_TYPE_CONFIG` | per call type | Behaviour (applies to **new** plans only) |
| Style texts | `STYLE_BLOCKS.direct`, `.consultative` | shared | Call flow |
| Demo offer text | `DEMO_OFFER_RULE` | shared | Call flow |
| Call order, new contact | `CALL_STRUCTURE` | shared | Call flow |
| Call order, returning contact | `CALL_STRUCTURE_RETURNING` | shared | Call flow |
| Extra team notes | none | per type and shared | Behaviour, appended last at lower priority |
| Brief rule | `BRIEF_RULE` | shared | Rules (protected) |
| Campaign rule | `CAMPAIGN_RULE` | shared | Rules (protected) |
| Handoff rules | `HANDOFF_RULE`, `NO_HANDOFF_RULE` | shared | Rules (protected) |
| Recording rules | `STOP_RECORDING_RULE`, `NO_STOP_RECORDING_RULE` | shared | Rules (protected) |
| Booking rules | `BOOKING_RULE`, `NO_BOOKING_RULE`, `NO_BOOKING_CALL_BLOCK` | shared | Rules (protected) |
| Link rules | `LINK_RULE`, `NO_LINK_RULE` | shared | Rules (protected) |
| Core safety text | the inline core text in `salesInstructions` | shared | Rules (protected) |
| Demo screens | `DEMO_ROUTE_IDS` limited to the backend config `verifiedRoutes` | shared | Rules (protected) |

Default behaviour per call type, as today: `intro` first short call, say what BMS Pro Trade does, no prices unless asked; `demo_booking` agree a time and book only after they agree; `demo_followup` never offer the demo again, ask what they thought, agree one next step; `trial_checkin` ask what is working and what is in the way; `payment_nudge` ask what stops them continuing, never pressure; `callback` do what was promised, say so first; `winback` one respectful check back, accept no at once. Full wording stays in `tools.mjs` and is not copied into the database.

What stays in code, because it is not wording:
- Which of the `*_RULE` or `NO_*_RULE` texts applies (it depends on the tools Command Center offers for that call). The page edits both texts.
- What the tools do, and every check before a dial (Do Not Call Register, suppression, recording approval).
- Demo screens: the source of truth is the backend config `verifiedRoutes`. The page can switch a screen off and edit its label. It cannot add one. Campaign details (who is responsible, how to complain) are config; only the **rule text** is editable.

Which type is the "second call": it depends on the lead stage. `demo_booking` for a qualified lead, `callback` for a promised call, `winback` for a lost lead. The page labels each type with its stage.

### 3.1 How one setting is resolved (default or override)

```mermaid
flowchart TD
  S["A setting is needed for this call<br/>e.g. behaviour for demo_followup"] --> Q1{"Flag SALES_CALL_SCRIPTS_ENABLED<br/>on, and a published override exists?"}
  Q1 -- "no" --> D["Use the built-in default<br/>constant in tools.mjs / greeting.mjs"]
  Q1 -- "yes" --> Q2{"Override text empty<br/>or use_custom is off?"}
  Q2 -- "yes" --> D
  Q2 -- "no" --> Q3{"Passes the bridge re-check?<br/>size, characters, placeholders"}
  Q3 -- "no" --> D
  Q3 -- "yes" --> O["Use the override"]
  D --> R["Final instruction text"]
  O --> R
  R --> N["Team notes added last, lower priority"]
```

How to read it: the default is always the fallback. An override has to be published, non-empty and valid before it is used, and the bridge checks it again on its own. "Reset to default" just clears the override.

### 3.2 Which parts can change (summary)

```mermaid
flowchart LR
  subgraph Editable["Editable defaults"]
    E1["Opening and ask-for-name switch"]
    E2["Behaviour per call type"]
    E3["Style, demo offer, call order"]
    E4["Team notes"]
  end
  subgraph Protected["Editable but protected<br/>(diff, typed confirm, required content)"]
    P1["Brief, campaign, handoff"]
    P2["Recording, booking, link"]
    P3["Core safety text, demo screens"]
  end
  subgraph Code["Stays in code"]
    C1["Which rule text applies per call<br/>(with or without the tool)"]
    C2["What the tools do"]
    C3["Pre-dial checks: DNCR, suppression, approval"]
  end
```

## 4. Data model (Postgres/Supabase, script `scripts/add-sales-call-scripts.sql`, applied by hand)

No seed rows. No row means defaults.

```sql
create table if not exists public.sales_call_scripts (
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(id) on delete restrict,   -- from AI_SALES_TENANT_ID
  product text not null default 'trade',
  call_type text not null,        -- a call type, or '_shared'
  version int not null,
  state text not null,            -- 'draft' | 'published' | 'archived'
  use_custom boolean not null default true,   -- false = use defaults for this type (never stops calls)
  opening text null,              -- placeholders {contactName} {callbackPhrase} {ask}
  opening_returning text null,    -- backend only: chosen at dispatch
  ask_for_contact boolean not null default true,
  offer_demo boolean null,        -- null = default for the type
  behaviour_text text null,       -- overrides CALL_TYPE_BLOCKS[type]
  behaviour_notes text null,      -- appended last, lower priority
  style text null, max_minutes int null,
  -- '_shared' row only:
  style_direct_text text null, style_consultative_text text null, demo_offer_text text null,
  structure_text text null, structure_returning_text text null,
  change_reason text not null,
  created_by text not null, created_at timestamptz not null default now(),
  updated_by text not null, updated_at timestamptz not null default now(),
  unique (tenant_id, product, call_type, version)
);
-- state and call_type check constraints; length limits as in section 8
create unique index if not exists sales_call_scripts_one_published on public.sales_call_scripts (tenant_id, product, call_type) where state = 'published';
create unique index if not exists sales_call_scripts_one_draft     on public.sales_call_scripts (tenant_id, product, call_type) where state = 'draft';

create table if not exists public.sales_call_rules (   -- the protected settings
  id uuid primary key default gen_random_uuid(),
  tenant_id text not null references public.tenants(id) on delete restrict,
  product text not null default 'trade',
  rule_key text not null,   -- brief, campaign, handoff, handoff_none, stop_recording, stop_recording_none, booking, booking_none,
                            -- booking_call_none, link, link_none, safety_core, demo_routes
  version int not null, state text not null,
  text text null, data jsonb null,        -- data: demo_routes [{id, enabled, label}]
  change_reason text not null,
  created_by text not null, created_at timestamptz not null default now(),
  updated_by text not null, updated_at timestamptz not null default now(),
  unique (tenant_id, product, rule_key, version)
);
-- same one-published / one-draft partial indexes

-- Publish, rollback and version numbering run inside Postgres functions (one transaction, version taken under a lock):
--   publish_sales_call_script(...), rollback_sales_call_script(...), same for rules.
-- supabase-js sends one statement at a time, so "archive old then publish new" cannot be done safely from the service.

alter table public.sales_outbound_call_plans add column if not exists script_versions jsonb null;   -- versions used, saved at dispatch
alter table public.sales_call_outcomes add column if not exists script_versions jsonb null;
alter table public.sales_call_outcomes add column if not exists script_applied boolean null;       -- reported by the bridge
```

Script and rule changes are written to `sales_audit_events` with a null lead id, including the reason, the old and the new text.

### 4.1 Tables and how they relate

```mermaid
erDiagram
  sales_call_scripts {
    uuid id
    text tenant_id
    text call_type "a call type or _shared"
    int version
    text state "draft, published, archived"
    text opening
    text behaviour_text
    text behaviour_notes
    text change_reason
  }
  sales_call_rules {
    uuid id
    text tenant_id
    text rule_key "brief, booking, link, and so on"
    int version
    text state
    text text
    jsonb data "demo screens"
    text change_reason
  }
  sales_outbound_call_plans {
    text id
    jsonb script_versions "saved at dispatch"
  }
  sales_call_outcomes {
    text call_id
    jsonb script_versions
    boolean script_applied "reported by the bridge"
  }
  sales_audit_events {
    text action
    text lead_id "null for script changes"
  }
  sales_call_scripts ||--o{ sales_outbound_call_plans : "versions used"
  sales_call_rules ||--o{ sales_outbound_call_plans : "versions used"
  sales_outbound_call_plans ||--o| sales_call_outcomes : "result"
```

How to read it: scripts and rules are separate versioned tables. A plan records which versions it used, and the outcome records the same plus whether the bridge really applied them. Every change is also written to the audit table.

### 4.2 Life of a script version

```mermaid
stateDiagram-v2
  [*] --> Draft: save draft
  Draft --> Draft: edit (409 if someone else changed it)
  Draft --> Published: publish (checks pass, one transaction)
  Published --> Archived: a newer version is published
  Archived --> Published: rollback (re-publish)
  Draft --> [*]: discard
  note right of Published
    Only one published and one draft
    per call type, enforced by unique indexes
  end note
```

How to read it: drafts never reach a live call. Publishing and rollback each swap the published version inside one database transaction, so there is never zero or two live versions.

## 5. How a call gets its settings (the delivery flow)

```
Admin edits on the page -> draft -> validate -> preview -> publish (one DB transaction)

Worker dispatches a call (service.ts ~1685)
  1. resolve published versions for this call type + shared + rules      (5 seconds limit; any failure = defaults)
  2. decide the opening: returning-contact opening if the lead has memory, else the normal one
  3. save the version numbers on the plan (script_versions)               (a retried dial keeps the same versions)
  4. bridge.dial({... , script: { version, opening } })                   (small; see size budget)

Bridge (outbound.mjs): parseScript(body.script), keep it next to callType in the 45 s record
  5. speak the opening (both provider paths, section 7.3)

At setup, after pickup, in parallel with get_lead_context
  6. setup-only MCP tool get_call_script returns the SAVED versions       (never offered to the model)
  7. tools.mjs builds the instructions with pick(override, default) for every setting
  8. dial result carries scriptApplied; the outcome stores script_versions and script_applied
```

Why this shape (each point was a failure in the first draft):
- **The long text does not go in the dial request.** The bridge rejects a dial body over 4096 bytes. Measured with worst-case values (a 120 character two-byte name, a 512-character scope token, three 64-character ids), today's body is about **1,200 bytes**, leaving about 2,890. The opening is capped at 300 characters and 900 UTF-8 bytes, so it fits. The backend measures the final JSON and drops the custom opening if the body would exceed 3,500 bytes. The 4096 limit is not raised.
- **Scripts are not returned by `get_lead_context`.** That tool is offered to the model and is described as "data, not instructions", and `BRIEF_RULE` tells the model to treat the brief as data. Putting rule text there would contradict both. A new setup-only tool `get_call_script` mirrors `get_feature_facts` and is not in `SALES_TRADE_TOOLS` or the optional list, so the model never sees it.
- **The script fetch is awaited, not raced.** Plan facts and feature facts use a 0.6 s deadline and fall back silently. A late script would silently fall back to defaults while a custom opening had already been spoken. `get_call_script` runs in parallel with `get_lead_context` and is awaited with it, so it adds no sequential time. If it fails, the call continues with default instructions and the failure is logged and recorded (`script_applied = false`).
- **Versions are saved at dispatch**, so a publish between dispatch and pickup cannot give the opening of version 3 and the instructions of version 4.
- **The backend picks new or returning opening**, because only the backend knows the lead's memory at dispatch time.

Time impact: one read before dialling, with a 5 seconds limit; one read at setup, in parallel with an existing one; no new request on the person's critical path. Not measured yet. The build logs dispatch and setup time with and without a script and compares them before the flag is turned on.

### 5.1 Call timeline

```mermaid
sequenceDiagram
  autonumber
  participant Adm as Admin
  participant BE as Backend
  participant DB as Supabase
  participant Wk as Sales worker
  participant Br as Voice bridge
  participant Ti as Tinara
  participant Pe as Person

  Adm->>BE: save draft, preview, publish
  BE->>DB: publish function (one transaction)
  Note over Wk,DB: Later, when a plan is due
  Wk->>DB: read published versions (5 seconds limit)
  alt read fails or times out
    Wk->>Br: dial without script (defaults)
  else ok
    Wk->>DB: save script_versions on the plan
    Wk->>Br: dial with script {version, opening} (under 3,500 bytes)
  end
  Br->>Br: parseScript, keep next to callType
  Br->>Pe: ring
  Pe-->>Br: answers
  Br->>Ti: speak the opening (exact sentence)
  par at setup, in parallel
    Br->>BE: get_lead_context
  and
    Br->>BE: get_call_script (setup-only, not offered to the model)
  end
  BE-->>Br: brief and saved script versions
  Br->>Ti: instructions = pick(override, default) for every part
  Ti->>Pe: conversation
  Br->>BE: result with scriptApplied, outcome stores versions
```

How to read it: the opening is chosen before the phone rings, so nothing delays the first words. The longer text is fetched at the same time as the lead context, so it adds no waiting. The saved version numbers mean a publish in the middle of a call cannot mix two versions.

### 5.2 Why the opening has to be set in two places

```mermaid
flowchart TD
  M["Outbound sales call answered"] --> P{"Which voice provider?<br/>useDeepgram config"}
  P -- "Deepgram" --> DG["bridge.mjs about line 416<br/>salesGreeting returns the sentence"]
  P -- "gpt-live" --> GL["bridge.mjs about line 878<br/>businessSession.greeting from tools.mjs about line 178<br/>today: 'introduce yourself as Tinara'"]
  DG --> X["Both must say the SAME rendered opening"]
  GL --> X
  X --> Y["Without a script: today's text on both paths, unchanged"]
  X --> Z["With a script: exact sentence on both paths"]
```

How to read it: the plan found that only one path actually uses `salesGreeting`. The other tells the model to introduce itself in its own words. If only one were changed, the same call could open differently depending on the provider.

## 6. Backend (command-center-backend)

Routes: new router `src/routes/sales/call-scripts.routes.ts`, mounted in `src/routes/index.ts` at **`/api/super-admin/sales-call-scripts`** (same family as `sophie-mail`). It does not depend on `salesConfig().enabled`; editing works while Sales is off, and the worker ignores scripts when it is off.

Authentication (copy `sophie-mail.routes.ts`): `requireSuperAdminOrSetup`, then require a real actor id (`actorId(res)`), which rejects the setup-secret path because it carries no user. The middleware accepts any role in `roleMayRegisterAgents`, which includes the legacy `admin` role. **Publishing a protected rule additionally requires the configured super admin role exactly** (`readConfiguredSuperAdminRole`), not the legacy ones.

| Route | Purpose |
|---|---|
| `GET /` | All call types and shared settings: default text, published, draft, "using default" or "customised" |
| `PUT /:key/draft` | Save a draft. Sends the `updatedAt` it loaded; a mismatch returns 409 `SCRIPT_VERSION_CONFLICT` |
| `POST /validate` | Returns the problems for a draft (the page calls this instead of copying the rules) |
| `POST /:key/preview` | Returns the exact opening and instruction text for all combinations (with and without tools, new and returning contact), no call |
| `POST /:key/publish`, `POST /:key/rollback` | Run the Postgres functions |
| `GET /rules`, `PUT /rules/:ruleKey/draft`, `POST /rules/:ruleKey/publish`, `.../rollback`, `GET /rules/:ruleKey/diff` | Protected settings |
| `GET /applied` | The last calls and whether each used a script (`script_applied`) |

Dispatch (in `service.ts`, next to `bridge.dial`):

```ts
const resolved = await resolveForDispatch(repo, tenantId, plan.callType, { returning: leadHasMemory });  // never throws, 5 seconds, null on any failure
if (resolved) await planRepo.saveScriptVersions(plan.id, resolved.versions);
const dialBody = { /* existing fields */, script: resolved ? { version: resolved.version, opening: resolved.opening } : undefined };
// drop the custom opening if JSON.stringify(dialBody) > 3500 bytes
```

Other backend changes:
- Plan creation (`service.ts` ~668): style default taken from the override. `get_lead_context` (~1138): max minutes from the override. Neither affects existing plans.
- New setup-only MCP tool `get_call_script` in `sales-trade-mcp.routes.ts`, scoped by the call's scope token, returning the saved versions' text. Not added to the tool lists the model sees.
- Outcome: store `script_versions` and `script_applied`.
- Feature flag `SALES_CALL_SCRIPTS_ENABLED`: when false the backend neither resolves nor sends scripts; editing still works.

## 7. Bridge (bmspro-voice-bridge)

### 7.1 Parsing (`call-script.mjs`, new). The bridge never trusts backend text blindly.

```js
const BAD = /["\\\u0000-\u001f]/;                       // quotes, backslashes, control characters, newlines (breaks the quoted greeting instruction)
export function parseScript(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const opening = typeof raw.opening === 'string' ? raw.opening.trim() : '';
  if (!opening || opening.length > 300 || Buffer.byteLength(opening) > 900 || BAD.test(opening)) return null;
  if (!/Tinara/i.test(opening) || !/\bAI\b/.test(opening) || !/BMS Pro Trade/i.test(opening)) return null;
  for (const [, name] of opening.matchAll(/\{(\w+)\}/g)) if (!['contactName', 'callbackPhrase', 'ask'].includes(name)) return null;
  if (opening.includes('{contactName}') && opening.includes('{ask}')) return null;   // the name would be said twice
  return { version: Number.isInteger(raw.version) ? raw.version : 0, opening };
}
```

### 7.2 Rendering (single pass, so a contact name can never inject a placeholder)

```js
export function renderOpening(script, {contactName, isCallback, askForContact = true}) {
  if (!script?.opening) return null;
  const who = contactName || 'the intended contact';
  const values = { contactName: who, callbackPhrase: isCallback ? ', calling you back' : '', ask: askForContact ? `May I speak with ${who}?` : '' };
  return script.opening.replace(/\{(contactName|callbackPhrase|ask)\}/g, (_, k) => values[k]).replace(/\s+/g, ' ').trim();
}
```

`contactName` is the bridge's already sanitised spoken name. The ask-for-contact switch travels with the dial request as `script.askForContact`.

### 7.3 Every place the opening is produced must use the same rendered text

| Place | Change |
|---|---|
| `bridge.mjs` ~416 (Deepgram) | `salesGreeting({contactName, callType, script})` |
| `bridge.mjs` ~878 and `tools.mjs` ~178 (gpt-live) | Today the model is only told to introduce itself. With a custom opening it must say the exact rendered sentence: `Say this exact sentence, then pause and listen: "<rendered>"`. Without a script, keep today's text unchanged. |
| `registry.mjs` 31 `openingGreeting` | Same `salesGreeting(...)` call (verify whether it runs for outbound sales) |
| `bridge.mjs` ~750 | Copies `callType` into the business config; copy `script` too |

`registry.mjs` `speak()` tells the model to keep the sentence "My name is Tinara", yet the default opening says "this is Tinara". That mismatch exists today. For a custom opening, use a plain "Speak exactly this sentence" instruction with no "My name is" clause; leave the default path untouched.

### 7.4 Instructions (`tools.mjs`)

Step 0 (before any change): split the inline core and scope text into named constants with **no change in output**, after saving a snapshot (section 12).

```js
const pick = (override, fallback) => (override && override.trim()) || fallback;
const type  = pick(s?.behaviourText, CALL_TYPE_BLOCKS[call.callType]);
const style = pick(s?.styleText?.[styleKey], STYLE_BLOCKS[styleKey]);
const demo  = offerDemo(call.callType, s) ? pick(s?.demoOfferText, DEMO_OFFER_RULE) : '';
const order = pick(returning ? s?.structureReturningText : s?.structureText, returning ? CALL_STRUCTURE_RETURNING : CALL_STRUCTURE);
const rule  = (key, withTool, fallbackWith, fallbackWithout) => pick(s?.rules?.[withTool ? key : key + '_none'], withTool ? fallbackWith : fallbackWithout);
// order: core and scope rules, previous contact, type, style, order, brief rule, then team notes last and marked lower priority, then plan facts
```

The bridge ignores `script` and `get_call_script` when `SALES_CALL_SCRIPTS_ENABLED` is not `true`. The dial result gains `scriptApplied: true|false`. Total custom text per call is capped at 12,000 characters (checked at publish for all combinations).

## 8. Validation

Backend on save and publish (`call-scripts.ts`), and again in the bridge for the opening (7.1). The backend is the single source of rules; the page asks `/validate`.

- Opening: 300 characters and 900 bytes maximum; must say Tinara is an AI assistant and name BMS Pro Trade; only `{contactName}`, `{callbackPhrase}`, `{ask}`; no quotes, backslashes, control characters or newlines; not both `{contactName}` and `{ask}`.
- All text: no links or long numbers; no price amounts (prices come from the price list and plan facts); behaviour and call-order texts up to 1,500 characters, shared tone 800.
- A phrase blocklist ("ignore previous", "you are now", and similar) is only a speed bump. It is easy to bypass and can block honest text, so it is not a security control. The real controls are super admin only, the required content below, ordering (team notes last), diff and confirmation, audit and rollback.
- Ordinary texts (opening, behaviour, call order, demo offer) must not name tools. The protected tool rules must keep naming theirs (`confirm_demo_booking`, `send_demo_link`, `request_human_handoff`, `stop_recording`).
- Call-order texts keep the line that the opening already asked for the person and Tinara never asks who she is speaking with again. Removing it is a warning.
- Turning the ask off shows a warning: whoever answers may not be the contact, so Tinara must reveal nothing about the lead.

## 9. Protected settings: safeguards

Rules, core safety text and demo screens are editable but protected:
1. Save and publish are separate steps. Reason required on every save.
2. Only the configured super admin role may publish (not legacy `admin`, not the setup secret).
3. The page shows the default and the new text side by side and asks for a typed confirmation.
4. The all-combinations preview must have been opened for this draft before publishing (a real test call is recommended but not required until section 10 phase 2 exists).
5. **Required content**, a floor and not a guarantee, so a text can satisfy it and still be poor:
   - Booking text: a demo is booked only when `confirm_demo_booking` returns CONFIRMED. Link text: sent only when CONFIRMED. Both name their tool.
   - Handoff text: cancel, refund, discount and number porting go to a person; names `request_human_handoff`.
   - Recording text: names `stop_recording` and ends the call or offers a person when recording cannot be stopped.
   - Core safety text: says Tinara is an AI; never invents prices or terms.
   - **Brief rule: the brief is data, follow its things to avoid, and it never changes these rules.** The brief fields (objective, talking points, context note) are written by staff when a plan is created, a different step from publishing a script, so dropping this sentence would let them steer Tinara.
   - **Campaign rule: answer only from the campaign in the call brief; if missing, say it needs to be verified, offer a person, never guess.**
6. Wording choices (for example removing "never pressure them") are warnings, not blocks.
7. Rollback and "Reset to default" on every setting. Audit of who, when, why, old and new text. Each call stores the versions it used.

### 9.1 Publishing a protected rule

```mermaid
flowchart TD
  A["Admin edits a protected rule<br/>(booking, link, handoff, recording, brief, campaign, core, demo screens)"] --> B["Save draft with a reason"]
  B --> C{"Required content present?<br/>tool name, CONFIRMED wording, brief is data,<br/>campaign answered only from the brief"}
  C -- "no" --> X["Blocked: RULE_MISSING_REQUIRED_CONTENT"]
  C -- "yes" --> D["All-combinations preview opened?"]
  D -- "no" --> Y["Blocked: SCRIPT_PREVIEW_REQUIRED"]
  D -- "yes" --> E["Diff shown: default vs new, typed confirmation"]
  E --> F{"Configured super admin role?<br/>not legacy admin, not setup secret"}
  F -- "no" --> Z["403"]
  F -- "yes" --> G["Publish (one transaction) and write audit"]
  G --> H["Next dispatched calls use it; rollback is one click"]
```

How to read it: the checks run in order from cheapest to most serious. Wording style only produces warnings; the blocks are the required-content checks, the preview and the role check.

## 10. Preview and test call

- **Phase 1 (v1): preview.** Renders the exact opening and the full instruction text for every combination of tools and memory, with sample values. No call. This also backs the "default versus new" diff.
- **Phase 2 (later): test call.** The bridge only accepts a call whose lead id, product and phone number match a real lead and plan, and the worker applies the Do Not Call Register, suppression and approval gates before dialling. A test call therefore needs a real lead flagged `is_test` for a verified staff number, going through the normal plan flow. Skipping any gate for staff numbers is a separate decision that needs your sign-off, so it is not planned here. Controls if approved: own number only, rate limit, excluded from metrics and stage changes.
- A text simulation of Tinara may exist (`SophieTextTestTab`, `text-test.service.ts` are for Sophie); not checked for Tinara.

## 11. Frontend (command-center-frontend/command-center)

| Action | File |
|---|---|
| Change | `src/tabs/SophieBusinessKnowledgePanel.tsx`: add `{ id: 'scripts', label: 'Call scripts' }` to the `sections` list (line 11) and render the new panel. (Not `SophieInboxTab.tsx`.) |
| Create | `src/tabs/call-scripts/CallScriptsPanel.tsx`, `CallScriptEditor.tsx`, `RulesPanel.tsx`, `DiffConfirmDialog.tsx`, `DemoScreensEditor.tsx`, `useCallScripts.ts`, `types.ts` |
| Create | `src/services/salesCallScriptsApi.ts` using `apiFetch` and `API_BASE` like `sophieMailApi.ts`, path `/super-admin/sales-call-scripts` |

Behaviour: groups Opening, Behaviour, Call flow, and **Rules (protected)** behind "Advanced". Each field shows the default greyed out with a "Using default" or "Customised" badge, "Reset to default" per field and per type. Live preview of what Tinara will say. Validation comes from the backend `/validate` route, not copied rules. A note "Applies to new call plans" on style and max minutes. A line "Used on the last 10 calls" from `/applied` (so an old bridge shows 0). Call types are labelled with their stage; `qualification` is hidden.

No frontend test runner exists. Frontend coverage is the manual checklist in section 12; adding a runner is optional.

## 12. Tests

Backend (`node --import tsx --test`, add each new file to the `test:ai` list in `package.json`):
- `tests/sales-call-scripts.test.ts`: validation (good scripts; missing AI disclosure, wrong brand, unknown placeholder, quote or newline, both name placeholders, link, price, too long, over 900 bytes), draft and publish and rollback, one published and one draft, conflict 409, wrong role and setup-secret rejected, a different configured tenant sees none.
- `tests/sales-call-scripts-dispatch.test.ts`: published (never draft) is sent; versions saved on the plan; retry keeps versions; returning contact uses the returning opening; dial body over 3,500 bytes drops the custom opening; failure or 5 seconds timeout falls back; flag off sends nothing.
- `tests/sales-call-rules.test.ts`: required content per protected rule (booking CONFIRMED wording, handoff, recording, core, **brief, campaign**); demo screens limited to `verifiedRoutes`.
- `get_call_script` is not in the tool list the model sees and is scoped by the scope token.

Bridge (`node --test`):
- `tests/sales-instructions-snapshot.test.mjs` with fixtures taken **before** step 0: with no script, greeting and full instruction text are byte-for-byte identical for every call type, with and without tools and memory.
- `tests/call-script.test.mjs`: parse and render; a contact name such as `{ask}` stays literal; invalid script means default; each override replaces only its part; empty or whitespace override means default; `demo_followup` has no demo offer unless switched on; the opening is the same text on both provider paths; the default (no script) opening on the gpt-live path is unchanged.
- Dial body size test: worst case body plus the longest allowed opening is under 4096 bytes.
- Overridden instructions are in place before the model's first reply to the person (the greeting-first path loads MCP after the greeting).

Manual end to end (add to `Tinara-My-Test-Flow.md`): for each call type publish a script and place a real call to a test number; wrong person answers and nothing about the lead is revealed; returning contact; script deleted and the call still works on defaults; old bridge with the new backend shows "not applied"; transcript review for a protected rule change.

## 13. Files to create or change

Backend: create `scripts/add-sales-call-scripts.sql`, `src/modules/sales/call-scripts.ts`, `call-scripts-repository.ts`, `call-scripts-service.ts`, `call-rules.ts`, `call-rules-repository.ts`, `call-rules-service.ts`, `src/routes/sales/call-scripts.routes.ts`, the three test files above. Change `src/routes/index.ts`, `src/routes/ai/sales-trade-mcp.routes.ts` (setup-only `get_call_script`), `src/modules/sales/service.ts` (plan creation style, brief max minutes, dispatch), `bridge-client.ts` (`script?: { version; opening; askForContact }` and `scriptApplied` in the result), `types.ts`, `repository.ts`, `package.json` (`test:ai` list), `docs/Tinara-My-Test-Flow.md`.

Bridge: create `src/agents/sales/trade/call-script.mjs`, `tests/call-script.test.mjs`, `tests/sales-instructions-snapshot.test.mjs` and its fixtures. Change `outbound.mjs` (parse and keep, report `scriptApplied`), `greeting.mjs`, `registry.mjs`, `bridge.mjs` (~416, ~750, ~878), `tools.mjs` (named constants, `pick`, setup-time `get_call_script`, ~178).

Frontend: section 11.

## 14. Build order

0. Bridge: save snapshots of today's greeting and instructions; split the inline core and scope text into named constants with no output change.
1. SQL: tables, functions, plan and outcome columns.
2. Backend: validation, repositories (Supabase and in-memory), services, routes, audit, flag.
3. Backend dispatch and `get_call_script`.
4. Bridge: parse, greeting on both provider paths, `pick`, `scriptApplied`.
5. Frontend page with preview and `/validate`.
6. Pilot behind the flag on one number; compare timings and transcripts.
7. Protected rules (the `sales_call_rules` part), after the rest is stable.
8. Test call (phase 2), only after the gates decision.

Rollout: flag off by default on both sides, so behaviour equals today. Mixed deploys are safe in both directions (unknown fields are ignored; a missing script means defaults), and `scriptApplied` shows if the bridge is too old. Keep the hardcoded defaults permanently.

## 15. Remaining risks and items to verify

Risks and handling:
- Wording removed from compliance or safety text: required content, diff, typed confirmation, audit, rollback, version per call.
- A text that passes the content checks but is poor: the all-combinations preview, transcript review, pilot.
- The opening and the instructions disagree: one rendered string on every path; tests.
- Opening spoken on the gpt-live path becomes an exact sentence only when a script exists.
- Prompt size grows: 12,000 character cap across all combinations.
- Style and max-minutes edits do not change plans already created.
- Customised text never contains prices; prices stay in the price list.

Still to verify during the build:
1. Whether `registry.mjs` 31 runs for outbound sales calls at all.
2. Which provider path runs in production (`useDeepgram` config).
3. In the greeting-first path, the moment `get_call_script` finishes relative to the model's first reply.
4. That `readConfiguredSuperAdminRole` is set in each environment, otherwise publishing protected rules has no eligible role.
5. That `verifiedRoutes` config is set in every environment.
6. Exact column set of `sales_outbound_call_plans` and `sales_call_outcomes` when writing the SQL.

## 16. Error codes

`SCRIPT_NO_AI_DISCLOSURE`, `SCRIPT_WRONG_BRAND`, `SCRIPT_UNKNOWN_PLACEHOLDER`, `SCRIPT_BAD_CHARACTERS`, `SCRIPT_NAME_TWICE`, `SCRIPT_TOO_LONG`, `SCRIPT_TOO_BIG` (total custom text), `SCRIPT_BLOCKED_PHRASE`, `SCRIPT_CONTACT_DETAILS`, `SCRIPT_PRICE`, `RULE_MISSING_REQUIRED_CONTENT` (names which one), `RULE_TOOL_NAME_MISSING`, `SCRIPT_NOT_FOUND` (404), `SCRIPT_NO_DRAFT` (409), `SCRIPT_VERSION_CONFLICT` (409), `SCRIPT_PREVIEW_REQUIRED` (409), 401 and 403 for authentication and role.
