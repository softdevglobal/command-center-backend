# Tinara Sales: how it works, and how to test it by hand (with example data)

For the developer or super admin who will switch this on and try it. Read part 1 once, then follow part 4 in order.

**Your test contact:** phone **`+61359111402`** and email **`desktopsky98@gmail.com`**. Use both on lead A. Companion guides: [Tinara-Sales-Tab-Guide.md](Tinara-Sales-Tab-Guide.md) (every box on screen), [Tinara-How-To-Add-Lead-And-Set-Call.md](Tinara-How-To-Add-Lead-And-Set-Call.md) (red messages), [Tinara-Demo-Booking-Setup.md](Tinara-Demo-Booking-Setup.md) (settings).

---

## 1. What this system does, in plain words

**Tinara** is an AI sales caller for **BMS Pro Trade** (software for tradies). Staff add sales leads (small trade businesses). Tinara phones them, has a short friendly conversation, and tries to get them to try the product. If they are interested she can send a link to a **practice workspace** (the demo) and book a **demo time**. A human then takes over.

The system is built so Tinara **cannot do anything unsafe**. She may only call when every check passes, and a person can stop her at any time.

### The life of one lead

```
Add lead ──> Register check ──> Plan a call ──> Checks pass? ──> Tinara rings
 (Trade)      (Calling checks)   (Call section)    (scheduled)        │
                                                                      v
        Handoff to a person <── Demo done <── Demo link + time <── Call result saved
        (Handoff card)          (practice      (sent by email/text,   (interested, not
                                 workspace)     time held, then booked) interested, ...)
```

### The pieces

| Piece | Where it lives | What it does |
|---|---|---|
| **Trade Sales tab** | `bmspro-trade-adminpanel` (Next.js) | The screen staff use: leads, calling checks, call plans, demo times, handoff, pilot controls |
| **Demo workspace** | Trade, page `/demo?t=<link>` | A practice copy of 7 screens with made-up data. Nothing real is sent or saved |
| **Command Center backend** | `command-center-backend` | The brain and rule-keeper: stores leads, runs all checks, schedules calls, issues demo links, books demo times, counts results |
| **Voice bridge** | `bmspro-voice-bridge` | Makes the actual phone call and runs Tinara's conversation |
| **Supabase** | database | Holds leads, call plans, demo times, events |
| **Message sender** | backend (ZeptoMail for email, TextBee for SMS) | Sends the demo link. Off unless switched on |
| **Calendar** | backend | Where demo times come from: `internal` (times staff add in Trade), or Google or Microsoft 365 |

### The safety rules (why a call may be refused)

Every call is checked **twice**: when you press Schedule, and again at the moment it is due.

1. Phone is a valid **Australian** number (`+61...`).
2. A recent **Do Not Call Register** check says clear (or the number is a test number).
3. The person has not **opted out**.
4. The time is inside the **calling window** in the lead's time zone (pilot: weekdays 9am-5pm), and not a **public holiday**. **Test numbers skip this check: they can be called at any time.**
5. Not called too often (default **1 a day, 3 a week**). Test numbers have no limit.
6. The **release hold** is off, **or** the number is a **test number**. By default the hold is **on**, so only test numbers can be called.
7. No open **stop condition** and no **global pause**.

---

## 1A. Everything Tinara does on a call

### Who she is
Tinara introduces herself as **an AI assistant from BMS Pro Trade**. She is not a human and says so plainly if asked. She is not the business's receptionist.

### Her one goal
**One next step only:** the person tries **one job on a computer in a demo dashboard**. She does not run a long list of discovery questions, does not use urgency or pressure, never claims the person is losing money, and never promises savings, features, integrations, prices, dates or availability she cannot check with a tool. She speaks in short turns, stops talking the moment they interrupt, and **accepts a clear "no" at once**. Silence, interest or sending a link is never treated as a purchase or as marketing consent.

### The order of a call

1. **Ask for the right person** by name (for lead A: "Sam Smith"). If someone else answers, she does not discuss the lead and ends the sales conversation.
2. **Ask if now is a good time.** If not, end politely (and offer a call back).
3. **Say why she is calling, in one sentence:** "I am calling to apply for a job: taking care of the office work while you are out on the tools."
4. **One short scene:** "You are halfway through a job and the phone rings. By the time you reach the van, there is a missed call and no idea whether it was a customer." Then she **pauses** and lets them react.
5. **Follow their lead.** She uses one "route" (table below) matching what they raise.
6. **Answer questions only from approved information** (see "What she may say").
7. **Agree at most one next step** they ask for: a demo link, a booked demo time, a call back, or a person following up.
8. **Save the result before saying goodbye**, then close politely.

### The kinds of call (set when you plan the call)

| Call type | Her job on that call |
|---|---|
| **First call** | Reach the right person, say why in one sentence, see if they are open to a short chat. No features or prices unless asked |
| **Qualification** (retired) | Old type, kept on old plans |
| **Book a demo** | Offer **two real times**, say the chosen time back, book only after a clear yes |
| **After a demo** | Ask what they thought, answer questions from approved info, agree one next step |
| **Trial check-in** | Ask what is working and what is in the way; offer a person for anything she cannot answer |
| **Trial ending** | Ask what is stopping them continuing; answer plan questions from approved info; never pressure |
| **Promised call back** | Say in the first sentence that she is doing what was promised, then do only that |
| **Check back in** | One respectful check on a lost lead. A "no" is accepted at once and the call ends |

Style (**How Tinara talks**): **Direct** = one or two short sentences, clear next step quickly. **Consultative** = let them talk first, reflect it back in a few words, then link one benefit.

### The routes: what she offers for each thing the person says

She picks **one** line that matches what they raise, never a list. Every route uses the **same made-up job**: a Lynbrook homeowner asking about six LED downlights.

| They raise | She offers | Demo screen it opens |
|---|---|---|
| **Missed calls** | "You play the caller, and watch the job enquiry appear on the dashboard." | Enquiry |
| **Inbox overload** | "Give me the rough reply you would dictate in the van, and see the polished draft before it goes anywhere." | Inbox |
| **Quote writing** | "Give me the notes from a sample site visit, and see what becomes a draft quote and what still needs your price." | Quotes |
| **Stale quotes** | "Open a quote that has sat for a week, set the follow-up yourself and see what would go out." | Follow-ups |
| **Overdue payments** | "Open a sample overdue invoice and see the reminder, and what changes if it is paid or disputed." | Accounts |
| **Rescheduling** | "Move a sample job from Wednesday to Thursday and see what the office and technician would see." | Calendar |
| **Existing receptionist** | "Keep your team. Try the second call that comes in while they are on the first." | Overflow |
| **Existing software** | "Nothing needs to move for the demo. Try the sample job and see where it fits." She **promises no integration** | Quotes or Enquiry |
| **Busy / send info** | "No need to open anything now. The useful bit is trying one job on a computer." She does only the next thing they accept; if they are driving she ends the call safely | none |
| **Cost** | Would offer "try a task first, then I can show the monthly packages" and quote nothing herself. **Not offered now:** plans and pricing are not built, and `cost` is not in `AI_SALES_VERIFIED_ROUTES` | none |

**She only offers a route that is on the verified list** (`AI_SALES_VERIFIED_ROUTES`). If a route is not on it, she offers a verified one or a person. If the list is empty she offers no on-screen demo at all and says a person will follow up. She never describes a screen she cannot show.

### What she may say (and what she may not)

- **Facts about the product** come only from **approved Sales knowledge** (a search tool). If it finds nothing she says she does not have that detail to hand and offers a follow-up from a person. It is not treated as a "no".
- **Prices, plan limits, trial length** would come from a plan-facts table, quoted exactly. Plans and pricing are **not built yet**, so today she says she does not have it and offers a person.
- She **never invents** prices, discounts, offers or capabilities.
- Asked **which business is responsible for the call or where to complain**, she answers only from the campaign details in the call brief. If missing she says she needs to verify it and offers a person.
- Asked **to stop recording**, she calls a stop-recording tool, and only after it confirms does she say so. If she cannot, she says she cannot change recording on this call and offers a person.

### What she hands to a person (she does not handle these herself)

If the person wants to **cancel**, asks for a **refund**, wants to **negotiate terms or a discount**, wants to **keep or port their phone number**, or says **a feature is not working**, she does not answer or offer anything. She records a **human handoff** with the matching reason, and only after it is confirmed says a person will follow up.

### The tools she can use

| Tool | What it does | Always available? |
|---|---|---|
| `get_lead_context` | Reads the lead and the call brief (reason, things to mention and avoid) | Yes |
| `save_qualification` | Saves what she learned about the business | Yes |
| `record_call_outcome` | **Saves how the call went.** Must be called before goodbye | Yes |
| `get_next_action` | Asks what should happen next for this lead | Yes |
| `schedule_follow_up` | Books a callback, only after the person agrees | Yes |
| `suppress_contact` | Records an opt-out or wrong number. Never contacted again | Yes |
| `search_sales_knowledge` | Looks up approved product answers | When knowledge is connected |
| `get_plan_facts` | Exact plan figures | When plans are connected (not built) |
| `request_human_handoff` | Passes the person to staff | When offered |
| `stop_recording` | Stops and removes a recording on request | When offered |
| `send_demo_link` | Sends the practice-workspace link by text or email, with the matching screen | When demo links are on |
| `offer_demo_slots`, `hold_demo_slot`, `confirm_demo_booking` | Offers real times, holds one, books it | When a calendar is connected |

### How the call ends: the result is always saved

The result must be saved **during** the call. If Tinara tries to end the call with no saved result, the system refuses once and tells her to save it. Possible results:

| Result | Meaning |
|---|---|
| **interested** | Open to the next step. Screen lead moves to **Qualify** |
| **not_interested** | A clear no. Lead moves to **Lost** |
| **call_back_later** | Wants a call at another time |
| **demo_booked** | Allowed **only** if the booking was confirmed on this call. Lead moves to **Demo** |
| **no_decision** | Talked, nothing agreed |
| **gatekeeper** | Spoke to someone who is not the contact |
| **wrong_person** | Wrong person or number (suppressed) |
| **voicemail** | Reached voicemail |
| **already_customer** | They already use BMS Pro |
| **needs_human** | A person must follow up (see handoff list) |
| **other** | Anything else, with a summary |

She also records a short factual **summary**, up to 5 **objections** they raised, their **sentiment** (positive, neutral, negative) and a **next step**. If the person hangs up before she saves, staff set the result in Trade (the amber **Answered, but no result saved** box).

### What Tinara can and cannot change

| She can | She cannot |
|---|---|
| Move a lead Screen → Qualify, Demo or Lost; Qualify → Demo or Lost; Demo, Trial → Lost | Set **Trial, Paid or Active** (only real product events do) |
| Record a result, a follow-up, an opt-out, a handoff | Move a lead backwards or out of Lost |
| Offer, hold and book a demo time | Quote a price or promise a discount |
| Send a demo link **only after the person agrees** | Send anything unprompted, or call anyone the checks refuse |

---

## 1B. How the demo works, start to finish

### What the demo is
A **practice copy of 7 Trade screens** with made-up data (the Lynbrook downlights job). It is where a prospect tries **one small task on a computer**. **Nothing in it is real:** no message is sent, no payment is taken, nothing is saved to a real account. Every send button says **Preview: nothing was sent**, and the demo code cannot reach any sending or payment code (a test enforces this).

### The 7 screens

| Screen | The task the prospect tries |
|---|---|
| **Enquiry** | You play the caller; watch the job enquiry appear. A note explains "where this fits" without promising an integration |
| **Quotes** | Turn site-visit notes into a draft quote; a "Needs your price" row shows what still needs the tradie |
| **Inbox** | Turn a rough van reply into a polished draft, shown as a preview |
| **Follow-ups** | Open a week-old quote, set the follow-up, see what would go out |
| **Accounts** | Open an overdue invoice, see the reminder and what changes if paid or disputed |
| **Calendar** | Move a job from Wednesday to Thursday; see what the office and technician see |
| **Overflow** | Try the second call arriving while the team is on the first |

### The journey of one demo

```
1 Prospect agrees on the call ──> 2 Tinara asks text or email, and the contact
3 Link is created: one-time, signed, expires in 72 hours, tied to THIS lead
   and (if it matches a verified screen) carries the screen to open
4 Link is sent (email via ZeptoMail, text via TextBee) ──> 5 Prospect opens it on a computer
6 GATE: the page asks for the same email or number the link was sent to
      wrong person ──> refused, link revoked
      right person ──> the workspace opens on the right screen
7 Prospect finishes one task on a desktop ──> 8 Trade reports it, signed, to the backend
9 Backend moves the lead to DEMO, counts a completed demo, a person follows up
```

### The rules that keep the demo honest

| Rule | Why |
|---|---|
| The link works for **one lead**, expires (default 72 hours) and can be revoked | A forwarded link is useless |
| The page asks for the **email or number the link went to**. A mismatch **revokes** the link | Only the intended person can use it |
| The check compares a **one-way hash**; the number or email is never sent in the open | Privacy |
| A completed task counts **only from a desktop** (judged from the device and screen width) and **only after the link was opened by the right person** | A demo is meant to be tried on a computer. A phone is refused ("use a computer") |
| A report sent twice counts **once** | No double counting |
| The report is **signed** with a secret shared by Trade and the backend; a wrong or old signature is refused | Nobody can fake a completed demo |
| The page is **not indexed** by search engines and sends **no referrer** | The link stays private |
| The demo imports **no sending, payment or database code** | It can never send or charge for real |
| If the demo or events are switched off, the pages return **404** | Off means off |

### Booking a demo time (a different thing from the link)

The **link** is for trying the product. A **demo time** is a meeting with a person.

1. Staff add demo times in **Trade → Sales → Demo times** (internal calendar), or the times come from a connected Google or Microsoft 365 calendar.
2. On a "Book a demo" call Tinara calls `offer_demo_slots` and offers **two real times**, never one she made up.
3. The person picks one. She calls `hold_demo_slot`, which **holds it for 10 minutes** for this call only, and says the time back.
4. After a clear yes she calls `confirm_demo_booking`. Only a **CONFIRMED** reply counts as booked.
5. If anything fails she says **a person will confirm a time** and does not say it is booked.
6. A confirmed booking moves the lead to **Demo**, creates a follow-up task for the demo time, and sets the handoff to **Demo booked**.
7. A held time that is not confirmed is released when the hold runs out.

### After the demo
A person takes over (see the **Handoff to Trade** card): **demo agreed → offer accepted → billing verified → provisioning → shadow → live**. A human may record only demo agreed, offer accepted, manual review and closed. Later steps come from the system. **Offer accepted, manual review and closed stop all calls and messages.** Payment and subscription are **not part of this build**.

### The safety stops around all of it
- **Pilot controls → Stop conditions** pause Tinara when something goes wrong (a call to the wrong person, a message that should not have gone, wrong billing, a data leak, a feature described that does not work, a stuck record). Clearing a stop does **not** restart her.
- **Release hold** keeps real customers uncalled until the owner authorises it in writing.
- **Release readiness** is a checklist plus sign-offs (compliance, engineering, product, support, owner) before anything goes live.
- **Calling window, holidays, daily and weekly caps** are re-checked at the moment each call is due (test numbers skip them).

---

## 1C. The status pills at the top of the Sales tab

The row of pills shows the **live settings of the Command Center backend that Trade is connected to**. A blue tick means the setting is in its "ready" state. A red-brown "i" means it is not set, or is worth a look.

| Pill | Meaning | Setting behind it |
|---|---|---|
| **Release hold on: test numbers only** / **Release hold off** | While **on**, Tinara can call only test numbers. **Off** means the lock is lifted | Off only when `AI_SALES_RELEASE_HOLD=false` **and** `AI_SALES_RELEASE_AUTH_REF` names the owner's written authorisation. Otherwise it is on. Even when off, non-test numbers also need `AI_SALES_TRADE_ANY_NUMBER_ENABLED=true` |
| **Calling hours: pilot (weekdays 9am-5pm)** | The narrow trial window. No Saturday or Sunday. The "i" is a reminder, not a fault | `AI_SALES_CALLING_WINDOW` (`pilot` by default, or `standard`) |
| **Holiday dates confirmed: 2026** | Public holidays for those years are set, so calls skip them. Without them, calls are held ("holiday dates have not been confirmed") | `AI_SALES_HOLIDAYS`, `AI_SALES_HOLIDAY_YEARS` |
| **Campaign details set** / **missing** | Business name, return contact and complaints contact. Tinara reads these out if asked who is calling or where to complain | `AI_SALES_CAMPAIGN_BUSINESS_NAME`, `_RETURN_CONTACT`, `_COMPLAINTS_CONTACT` |
| **Recording off** / **Recording on (approved)** | Whether the system keeps recording details for calls. **Not the same as "nothing is recorded"** (see below) | `AI_SALES_RECORDING_MODE=on` plus `AI_SALES_RECORDING_APPROVAL_REF` |

The grey line under the pills is the standing policy: a super admin approves each call, only Australian numbers are dialled within calling hours, opt-outs are always honoured, and campaigns (bulk calling) are not available.

> **If the pills do not match your local `.env`**, Trade is connected to a **different backend** (for example a deployed one). Settings you edit locally do not appear there. Check `COMMAND_CENTRE_BACKEND_URL` in Trade's `.env.local`. **A "Release hold off" pill means the safety lock is off on that backend: test with your own test number only.**

---

## 1D. Recording, transcripts and what Tinara says about them

| Question | Answer |
|---|---|
| Does Tinara say "this call is recorded"? | **No.** Her instructions contain no recording notice |
| If asked "is this call recorded?" | There is **no approved answer** for this plain question. She could improvise, which she should not. A fixed answer is needed (compliance decides the wording) |
| If asked to **stop** recording | If the backend offers the stop-recording tool, she calls it and, only after it confirms, says she has asked the team to remove any recording, then ends the call. If the tool is not offered she says she cannot change recording on this call, offers a person, and ends the call |
| What does `AI_SALES_RECORDING_MODE=off` do? | The bridge and Command Center keep **no recording details** (times, caller ID, number hash). It does **not** switch the phone system's own recording on or off |
| Is audio recorded by the code? | The bridge code makes **no audio recordings** |
| Does Asterisk record on its own? | Depends on your server setup, not on this code. Check the Asterisk dialplan |
| **Are transcripts written?** | **Yes, if `BMSPRO_TRANSCRIPTS_ENABLED=true` in the bridge `.env` (it is in yours).** The bridge saves a **text transcript** of every call (what both sides said, no audio) to `./transcripts`, including Tinara calls. The writer still labels the AI as "Sophie" |

**Why this matters:** recording a call, or keeping a transcript, and telling people about it, has consent rules in Australia. Compliance should decide before real customers are called. Safe options for testing: set `BMSPRO_TRANSCRIPTS_ENABLED=false`, or keep transcripts only for calls to your own test number. Add a fixed, truthful answer to "is this recorded?" before release.

---

## 2. Before you test: setup

### 2.1 Database scripts (Supabase SQL editor, **staging first**)

Run once each, if not already run. They only add tables; they do not delete anything.

| Script | Adds |
|---|---|
| `scripts/add-sales-agent.sql` | Leads, call plans |
| `scripts/add-sales-call-gates.sql`, `add-sales-call-types.sql` | Call checks and call types |
| `scripts/add-sales-demo.sql` | Demo links and events |
| `scripts/add-sales-handoff.sql`, `add-sales-pilot-controls.sql` | Handoff, stop conditions, sign-offs |
| `scripts/add-sales-demo-slots.sql` | Demo times (needed for the `internal` calendar) |

### 2.2 Settings

`command-center-backend/.env` has (secrets are random, not shown here):

| Setting | Value | Meaning |
|---|---|---|
| `AI_SALES_TRADE_TEST_NUMBERS` | `+61359111402` | The only number Tinara may call while the release hold is on. Callable at any time |
| `AI_SALES_ALLOW_HTTP_FOR_LOCAL_TEST` | `true` | Allows the local `http://127.0.0.1:8787` bridge |
| `AI_SALES_TRADE_SCOPE_SECRET` | random | Ties each call to one lead |
| `AI_SALES_CAMPAIGN_BUSINESS_NAME`, `_RETURN_CONTACT`, `_COMPLAINTS_CONTACT` | `BMS Pro Trade`, `+61359111402`, `+61359111402` | Test values. Without all three nothing is dialled. Replace before calling real businesses |
| `AI_SALES_DEMO_LINKS_ENABLED` | `true` | Tinara may make demo links |
| `AI_SALES_DEMO_LINK_SECRET` | random | Signs links |
| `AI_SALES_DEMO_BASE_URL` | **commented out, you must set it** | Must be **HTTPS**. `http://localhost` is refused. See 2.4 |
| `AI_SALES_DEMO_EVENTS_ENABLED` / `SALES_DEMO_EVENTS_SECRET` | `true` / random | Backend accepts the demo's reports. Same secret as Trade |
| `AI_SALES_VERIFIED_ROUTES` | 9 routes | Which demo screens Tinara may offer |
| `AI_SALES_CALENDAR_PROVIDER` | `internal` | Demo times come from Trade |
| `AI_SALES_DEMO_HOLD_MINUTES` | `10` | A time is held 10 minutes for a call |
| `AI_SALES_MESSAGE_SENDER` | **off (not set)** | No real email or text is sent. See T13 to switch it on for `desktopsky98@gmail.com` only |

`bmspro-trade-adminpanel/.env.local` has `SALES_DEMO_ENABLED=true` and the same `SALES_DEMO_EVENTS_SECRET`.

> **Fixed while writing this guide:** your `.env` had `AI_SALES_TRADE_TEST_NUMBERS_JSON`. The code reads `AI_SALES_TRADE_TEST_NUMBERS` (no `_JSON`), so no test number was allowed and every call would have been held. I added the correct setting with the same number. Several older settings in that file (`AI_SALES_TRADE_CALL_START`, `_CALL_END`, `_GLOBAL_PAUSE`, `_TEST_POLICY_APPROVED`) are not read by the current code. They do no harm.

Settings that must also be true for a real call: `AI_SALES_TRADE_ENABLED=true`, `AI_SALES_TENANT_ID`, `AI_SALES_TRADE_OUTBOUND_ENABLED=true`, `AI_SALES_WORKER_ENABLED=true`, `AI_SALES_TRADE_BRIDGE_URL` (`http://127.0.0.1:8787`), `AI_SALES_TRADE_CONTROL_SECRET`. Leave **`AI_SALES_RELEASE_HOLD` unset**: that keeps the hold on, which is what you want for testing.

**Voice bridge `.env` (still to do before a real call).** The control secret and `BMSPRO_SALES_TRADE_MCP_URL` are set. Fill in these three, then remove the `#` from `# BMSPRO_SALES_TRADE_OUTBOUND_ENABLED=true` (with any of them blank, the bridge will not start):

| Setting | What to put |
|---|---|
| `BMSPRO_SALES_TRADE_CALLER_ID` | The number the call comes from |
| `BMSPRO_CALLBACK_AMI_USER` | Asterisk AMI username (usually in `manager.conf`) |
| `BMSPRO_CALLBACK_AMI_SECRET` | Asterisk AMI password |

If the bridge runs on a server, set these there, and use HTTPS addresses instead of `127.0.0.1`.

### 2.3 Start everything

| What | Command (in its folder) | Notes |
|---|---|---|
| Backend | `npm run dev` | Listens on the port in `COMMAND_CENTRE_BACKEND_URL` (5050) |
| Sales worker | `npm run worker:sales:dev` (backend folder) | **Without it the phone never rings.** Restart it after any code or setting change |
| Voice bridge | start it the way you normally do | Listens on `127.0.0.1:8787`. Only needed for the real-call test (T10) |
| Trade | `npm run dev` | Use the address it prints |

Restart each after changing a setting.

### 2.4 The HTTPS address for demo links

The backend refuses a demo link address that is not HTTPS. To test locally, run a tunnel to Trade (for example Cloudflare Tunnel or ngrok pointing at Trade's port), then in the backend `.env`:

```env
AI_SALES_DEMO_BASE_URL=https://<your-tunnel-host>/demo
```

Restart the backend. Without this, the "send demo link" step reports unavailable. That is correct and safe.

### 2.5 Who can log in

The Sales tab, Demo times and Pilot controls need a **super admin** account in Trade. Sign in with it.

---

## 3. Example data to use

Use these leads so you never call a real stranger. Lead A is your own test contact; the others are fictional. Numbers beginning `+614 9157 0...` are reserved by the Australian regulator for fiction, so they are never real people.

| # | Business | Contact | Phone | Email | Trade | Area | Time zone | Purpose |
|---|---|---|---|---|---|---|---|---|
| A | **Smith Plumbing** | Sam Smith | **`+61359111402`** (your test number) | **`desktopsky98@gmail.com`** | Plumbing | Ballarat VIC | Melbourne | The lead you will really call |
| B | **Rivera Electrical** | Jo Rivera | `+61491570006` | jo@riveraelectrical.example | Electrical | Geelong VIC | Melbourne | Not a test number: proves the release hold blocks it |
| C | **Nguyen Carpentry** | Lee Nguyen | `+61491570156` | lee@nguyencarpentry.example | Carpentry | Sydney NSW | Sydney | Register says "On the register" |
| D | **Patel HVAC** | Ana Patel | `+61491570157` | ana@patelhvac.example | HVAC | Perth WA | Perth | Time-zone window test |
| E | **Khan Roofing** | Sam Khan | `0412345678` | none | Roofing | Hobart TAS | Hobart | Bad number format test |
| F | **Brown Painting** | Kim Brown | `+61491570158` | kim@brownpainting.example | Painting | Adelaide SA | Adelaide | Opt-out test |

Register check values to use: result **Not on the register**, reference **`WASH-2026-0001`** (any text of 3+ characters works).

Demo-time examples: three times at least 1 hour ahead, 30 minutes each, for example tomorrow 10:00, 10:30 and 11:00.

---

## 4. Manual tests, step by step

Tick each one. "Expected" is what you should see. If you see something else, see part 6.

### T1. Open the Sales tab
1. Sign in to Trade as a super admin. Open **Sales**.
2. **Expected:** a yellow banner (calling window, release hold) and the Leads list. Panels **Demo times** and **Pilot controls** appear (collapsed).

### T2. Add lead A
1. **Add lead**. Step 1: Business name `Smith Plumbing`, Service area `Ballarat VIC`, time zone Melbourne, Trade `Plumbing`, Lead source `Referral`. **Continue**.
2. Step 2: Contact `Sam Smith`, Phone `+61359111402`, Email `desktopsky98@gmail.com`. **Continue**.
3. Step 3: Next action `Call to qualify`, Due `Tomorrow 9 AM`. **Add lead**.
4. **Expected:** the lead appears at stage **Screen**. No call is scheduled (Next action is only a to-do).

### T3. Bad phone number (lead E)
1. Add `Khan Roofing` with phone `0412345678` (no `+61`).
2. **Expected:** it is refused or flagged as not valid. If it saves, setting a call later is refused with "only Australian mobile and landline numbers can be called". Fix with `+61412345678`.

### T4. A call with no register check is refused
1. Open lead A. In **Call**, set a time inside the window, type **First call**, reason `First contact, plumber from our trade list`. **Save call plan**.
2. **Expected:** plan saves but shows **NOT SCHEDULED**, red message "there is no Do Not Call Register check on record". Nothing will dial.

### T5. Save the register check, then schedule
1. In **Calling checks**: result **Not on the register**, where it came from `WASH-2026-0001`. **Save check**.
2. In **Call**, press **Schedule call**.
3. **Expected:** "Call scheduled", status **Scheduled**. (A test number actually needs no check, so on lead A you may be scheduled even at T4. Use lead B or D to see T4 properly, with the release hold lifted in a test environment, or just read the message on any non-test lead.)

### T6. Outside the calling window
1. On **lead B** (not a test number), open **Call** and pick a Sunday, or look for 8 pm.
2. **Expected:** the time picker does not offer it.
3. On **lead A** (your test number) pick a Sunday or 11 pm. **Expected:** it is offered and the call is scheduled. Test numbers can be called any time.

### T7. "On the register" lead (C)
1. Add `Nguyen Carpentry`. In **Calling checks** choose **On the register**, reference `WASH-2026-0002`, **Save check**.
2. Try to plan a call.
3. **Expected:** refused, "this number is on the Do Not Call Register". Never schedulable. Save a new **Not on the register** check only if the first was a mistake.

### T8. Opt-out (lead F)
1. Add `Brown Painting`. Press **Record that they asked to stop**, then **Yes, record the opt-out**.
2. **Expected:** the lead shows opted out. Any call plan is refused ("this contact asked not to be contacted"). **This cannot be undone from the page.**

### T9. The release hold blocks real strangers (lead B)
1. Add `Rivera Electrical` (`+61491570006`). Save a **Not on the register** check.
2. Plan a call inside the window.
3. **Expected:** NOT SCHEDULED, "calls to anyone but the test numbers are on hold until the release decision". The banner shows the release hold on. This proves a stranger can never be called by accident.

### T10. A real call to your test number (lead A)
**Needs:** backend, sales worker and bridge running, and all 2.2 settings. Any day, any time.

**Do these last on lead A, because they change it for good:** "Please stop calling me" blocks `+61359111402` from all further calls, and "Not interested" moves the lead to **Lost**. Finish T12-T14 first.
1. Plan a call for **at least 5 minutes from now**, type **First call**.
2. Wait. **Expected:** the phone `+61359111402` rings. Tinara introduces herself, says why she is calling, and asks a short question.
3. Try these in the conversation, one per call:
   - Say **"Yes, I'm interested"** → result **interested**, stage moves **Screen → Qualify**.
   - Say **"Not interested"** → result **not interested**, stage → **Lost**.
   - Say **"Please stop calling me"** → recorded as an **opt-out**; no further calls.
   - Say **"Call me back next week"** → result **call back later**.
   - Hang up straight away → the call may show **Answered, but no result saved**: choose how it went and **Save result**.
4. Open the lead. **Expected:** the call shows **Dialled / Answered**, **How it went** and a short summary, and **History** lists it.
5. Plan a **second** call the same day. **Expected:** it is accepted, because test numbers have no daily limit.

### T11. A call whose result is lost
If a call shows **Unknown** (amber box): choose what happened in **Choose what happened**, **Set result**. **Expected:** the choice is kept and cannot be changed. It is never redialled.

### T12. Demo times
1. **Demo times** panel, open it. Add three times: tomorrow 10:00, 10:30, 11:00 (30 minutes).
2. **Expected:** they list as **open**. Cancel the 11:00 one: it disappears. A time less than 1 hour ahead or more than 90 days ahead is refused.
3. (If it errors) the `add-sales-demo-slots.sql` script has not been run.

### T13. Demo link and practice workspace
**Needs:** the HTTPS address (2.4), and a way to receive the link. In the backend `.env` set `AI_SALES_MESSAGE_SENDER=live` and `AI_SALES_MESSAGE_TEST_EMAILS=desktopsky98@gmail.com`, then restart the backend and sales worker, so Tinara can email **only that address**.
1. On a real call (T10) say you want to see how it works for missed calls. Tinara offers to send a link and asks for your email or number.
2. **Expected:** the email arrives at `desktopsky98@gmail.com` with a link like `https://.../demo?t=sdl1....&r=missed_calls`. The page opens on the matching screen.
3. **Wrong person:** open the link, type a **different** email. **Expected:** refused, and the link is revoked (opening again fails).
4. **Right person:** open a fresh link, type `desktopsky98@gmail.com`. **Expected:** the practice workspace opens. Seven tabs: Enquiry, Quotes, Inbox, Follow-ups, Accounts, Calendar, Overflow. Every "send" button says **Preview: nothing was sent**.
5. **Phone check:** open it on a phone and finish the task. **Expected:** refused ("use a computer"). Completion counts only from a desktop.
6. **Desktop check:** on a computer finish the small task (for example, polish the reply and press the done button). **Expected:** the lead moves to **Demo**, and **Pilot controls, Numbers** counts one completed demo. Reporting it twice counts once.

### T14. Handoff card (lead drawer)
1. Open lead A. Scroll to **Handoff to Trade**.
2. Record **Demo agreed** with reason `Agreed on call`. **Expected:** state label updates; Tinara can still call.
3. On a spare lead (not lead A), record **Offer accepted** (confirm step) with reason `Signed verbally`. **Expected:** note "outreach stopped"; any new call plan is refused.
4. The provisioning form appears only after billing is verified. You will not see it yet.

### T15. Pilot controls (super admin)
1. **Pilot controls → Numbers:** pick Last 7 / 30 / 90 days. **Expected:** funnel counts, plus "Small sample" while under the threshold.
2. **Stop conditions → Raise a stop by hand:** What happened `A call went to someone it should not have`, details `Test only`. **Expected:** it lists as open, and Tinara is paused.
3. Try a new call plan. **Expected:** held. Then **Clear…** the stop with a reason of 10+ characters. **Expected:** cleared, but Tinara stays paused until you resume her. Clearing does not restart anything.
4. **Release readiness:** shows a checklist with "Not ready yet" and "Release hold is on". Add a sign-off: Area `Engineering`, Evidence `TEST-001`. **Expected:** recorded. **Do not** lift the release hold during testing.

### T16. The automated checks (no phone needed)
```
cd command-center-backend && npm run test:ai          # expect all pass
cd bmspro-trade-adminpanel/bmspro-trade-adminpanel && npm run test:sales-demo
```
They prove the demo signing, wrong-person refusal, desktop-only completion, calendar holds and the safety rules, without touching a phone or real email.

---

## 5. Where to look to see what happened

| What | Where |
|---|---|
| Everything that happened to one lead | Lead drawer, **History** |
| Why a call is held | **Calling checks** top line and the red message in **Call** |
| Counts and funnel | **Pilot controls, Numbers** |
| Open problems that paused Tinara | **Pilot controls, Stop conditions** |
| Call and demo records | Supabase tables for sales (leads, call plans, demo slots, events) |
| Server errors | The backend terminal |

---

## 6. Troubleshooting

| Problem | Likely cause | Fix |
|---|---|---|
| Every call is "on hold until the release decision" | Number is not in `AI_SALES_TRADE_TEST_NUMBERS` | Add it (with `+61`), restart the backend |
| Demo link "unavailable" | `AI_SALES_DEMO_BASE_URL` missing or not HTTPS, or secret missing | Section 2.4 |
| Link made but nothing arrives | `AI_SALES_MESSAGE_SENDER` not `live`, or the email is not in `AI_SALES_MESSAGE_TEST_EMAILS` while the hold is on | Set both, restart |
| Demo page says unavailable / 404 | `SALES_DEMO_ENABLED` not `true` in Trade, or demo events disabled in backend | Section 2.2, restart both |
| Demo "completed" does nothing | The two `SALES_DEMO_EVENTS_SECRET` values differ, or you used a phone | Make them identical; use a computer |
| Add demo time fails | `add-sales-demo-slots.sql` not run | Run it on staging |
| Call never rings | Sales worker or bridge not running, or the bridge's caller ID and AMI settings are blank | Run `npm run worker:sales:dev`, check section 2.2, check both terminals |
| "No calendar is connected" | `AI_SALES_CALENDAR_PROVIDER` not set, or google/microsoft chosen without credentials | Use `internal` |

---

## 7. Cleaning up after testing

`scripts/clear-sales-and-super-agent-test-data.sql` removes sales test data. **It deletes data.** Read it first, and run it on **staging only**, never on production. Cancelling a call plan, cancelling a demo time and deleting a not-yet-dialled plan are the safe ways to tidy individual items.

---

## 8. What I could not verify

Honest limits of this guide:

- I have not made a real phone call, sent a real email or text, or used a real Supabase project in this work. The automated tests use fakes.
- The Google and Microsoft calendars are tested only against fakes of their APIs. Use `internal` for your first manual test.
- The exact wording of some messages on screen may differ slightly from the guide. The **meaning** will match.
- Exactly which stage a lead moves to after each call result follows the rules in the backend; the stages above are the usual ones.
