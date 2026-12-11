# Tinara: demo workspace, demo times and link sending. What was built and how to switch it on

For the person who turns these features on (a developer or super admin). **Everything is off by default.** Nothing changes until you set the settings below, so deploying the code is safe.

## What was built

| Piece | Where | What it does |
|---|---|---|
| **Demo workspace** | Trade, page `/demo?t=<link>` | A practice copy of seven Trade screens (**Enquiry, Quotes, Inbox, Follow-ups, Accounts, Calendar, Overflow**) with made-up Lynbrook data. The link can carry a route (`&r=`) so it opens on the screen that matches what the person said hurts. The prospect finishes one small task. Every "send" shows "Preview: nothing was sent" |
| **Demo events** | Trade to Command Center | Trade reports three facts, signed: the link was opened by the person it was sent to, a session started, a task was finished on a computer. Only the last one counts as a demo |
| **Internal demo calendar** | Command Center + Trade Sales tab | Staff add demo times in Trade (**Demo times** panel). Tinara offers only those, holds one for a call, and books it when the person agrees |
| **Live message sender** | Command Center | Sends the demo link by email (ZeptoMail) or text (TextBee). These are the services Command Center already uses |
| **Trade fixes** | Trade Sales tab | The label now says "How Tinara talks". The time picker follows the server's calling window (pilot: weekdays 9am to 5pm, no Saturday) |

## Also built (second pass)

| Piece | Where | What it does |
|---|---|---|
| **Handoff card** | Trade, lead drawer | Shows where the lead is (demo agreed, offer accepted, and so on). Staff can record only: demo agreed, offer accepted (with a confirm step), manual review, closed. Offer accepted, manual review and closed stop all outreach. The provisioning request form appears only once billing is verified |
| **Pilot controls** | Trade, Sales tab (super admin only) | **Numbers** (funnel, completed demos per 100 connected calls, small-sample warning), **Stop conditions** (raise by hand, clear with a reason; clearing does not restart the agent), **Release readiness** (checklist plus a sign-off per area: compliance, engineering, product, support, owner) |
| **Google Calendar and Microsoft 365** | Command Center | Calendar providers named `google` and `microsoft`. Demo times are the working-hours grid minus what is already on that calendar. A hold and a booking are events Tinara creates there. Missing credentials means the "none" calendar: nothing is offered |

### Calendar settings (only for `google` or `microsoft`)

| Setting | Meaning |
|---|---|
| `AI_SALES_CALENDAR_PROVIDER` | `internal`, `google` or `microsoft` |
| `AI_SALES_DEMO_DAYS` / `_HOURS` / `_TZ` / `_MINUTES` / `_LEAD_HOURS` | The grid. Defaults: `1,2,3,4,5`, `10-16`, `Australia/Sydney`, `30`, `24` |
| Google: `GOOGLE_CALENDAR_ID`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_KEY` | Share one calendar with the service account (make changes to events). Nothing else is read |
| Microsoft: `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET`, `MS_CALENDAR_USER` | App registration with Calendars.ReadWrite, limited to that one mailbox by an application access policy |

The calendar holds only an opaque hash of the call key, never a name, phone or email. **These two providers are tested against fakes of the Google and Graph APIs only. Test with a real calendar on staging before use.** Microsoft cannot refuse duplicate events, so Tinara looks again after creating a hold and gives way if another hold landed first; a very tight race is still possible.

## What is deliberately not built

- The **cost** route (it would mean quoting prices) and a screen for **busy, send info** (it needs none). Plans, pricing and checkout are out of scope.

## 1. Database (one new table)

Run `command-center-backend/scripts/add-sales-demo-slots.sql` in the Supabase SQL editor.

- It adds **one table**, `sales_demo_slots`. Nothing existing changes. Safe to run twice.
- **Run it on staging first.** The earlier four scripts were run on the production project (Softdev-command-center). Use staging for this one if you have it, and only then production.

## 2. Settings

### Command Center backend `.env`

| Setting | Value | Needed for |
|---|---|---|
| `AI_SALES_CALENDAR_PROVIDER` | `internal` | Booking from staff-made times |
| `AI_SALES_DEMO_HOLD_MINUTES` | optional, default `10` | How long a time is held for a call |
| `AI_SALES_DEMO_LINKS_ENABLED` | `true` | Making demo links |
| `AI_SALES_DEMO_LINK_SECRET` | a new random string, 32+ characters | Signing links. Must differ from every other secret |
| `AI_SALES_DEMO_BASE_URL` | `https://<your Trade host>/demo` | The address put in the message |
| `AI_SALES_DEMO_LINK_TTL_HOURS` | optional, default `72` | How long a link works |
| `AI_SALES_DEMO_EVENTS_ENABLED` | `true` | Accepting events from the demo |
| `SALES_DEMO_EVENTS_SECRET` | a new random string, 32+ characters | Must be **the same value** as Trade's |
| `AI_SALES_VERIFIED_ROUTES` | `missed_calls,quote_writing` | Tells Tinara which demo screens really work. List only what is built |
| `AI_SALES_MESSAGE_SENDER` | `live` | Actually sending the link. Leave it unset until you are ready |
| `AI_SALES_MESSAGE_TEST_EMAILS` | comma-separated test addresses | While the release hold is on, email goes only to these |

While the **release hold is on**, the live sender only sends texts to the **test numbers** and emails to the **test emails**. Anything else is refused. This is a second safety net on top of the call checks.

### Trade `.env.local`

| Setting | Value |
|---|---|
| `SALES_DEMO_ENABLED` | `true` |
| `SALES_DEMO_EVENTS_SECRET` | The same value as the backend's `SALES_DEMO_EVENTS_SECRET` |
| `COMMAND_CENTRE_BACKEND_URL` | Already set. Must include `/api` |

Make the secrets with something like `openssl rand -base64 48`. Do not reuse one value for two secrets. Trade refuses a reused or short secret.

## 3. Switch on in this order

1. Run the SQL (above).
2. Set Trade's two settings and the backend's calendar, link and event settings. Restart both.
3. In Trade, **Sales tab, Demo times**, add a few times (at least an hour ahead, weekdays inside calling hours).
4. Test with a **test number** and a **test email**. Do not use a real customer.
5. Last: set `AI_SALES_MESSAGE_SENDER=live` and restart. Until then Tinara says "a person will send it".

## 4. Checking it works

| Check | Expect |
|---|---|
| Open `/demo?t=<link>` from a link sent to your test email | A page with the "DEMO" banner asking for the email or number |
| Type a **wrong** address | "This link is not valid, or those details do not match", and the link is **switched off for good** |
| Type the **right** address | The practice workspace opens |
| Finish the Enquiry or Quotes task on a computer | "Done." The lead moves to **Demo** |
| Open the same link on a phone and finish the task | "Open this on a computer". The lead does not move |
| Sales tab, lead, **Demo times** panel | The booked time shows **Booked** and can no longer be cancelled from the panel |

The Trade and backend code were run against each other locally (real backend router, real Trade routes). The wrong person, the right person, a phone, a desktop and a repeat all behaved as above. It has **not** been run against a real database, a real email or text, or a real call. Do that on staging before any customer.

## 5. Known limits (please read)

1. **A typo switches the link off.** The backend revokes a link when anyone enters the wrong address. The page warns about this. The person needs a new link. This is the backend's safety rule, kept on purpose.
2. **The page cannot prove the person did the task.** The browser says "task finished" when the person presses the final button. Desktop is judged from the browser's own details and the page width. It is a good signal, not a proof.
3. **A link sent by text usually opens on a phone**, which cannot complete a demo. Prefer **email** for the demo link, or tell the person to open it on a computer.
4. **Times are entered in the staff member's time zone** in the Demo times panel. Tinara checks them against the calling hours of the **person being called**, so a time outside those hours is simply not offered.
5. **A booked time sends no calendar invite.** It is recorded in the table and on the call record. A person still confirms with the prospect.
6. **No price talk.** The demo shows sample figures for a sample job. They are not BMS Pro prices and the page says so.
7. **The sample data is fixed in code** (`lib/sales/demo/fixtures.ts` in Trade). Someone must own keeping it current. Never put a real customer in it.

## 6. What keeps the demo from leaking anything real

- The demo page is a separate page. It has no sign-in, and it reads and writes no real record.
- Its code imports no email, text, payment, database or outbox module. A test fails if one is added.
- Its only requests are to its own two routes, `/api/demo/open` and `/api/demo/event`.
- A task can be reported only with a cookie that Command Center's acceptance of the link gave.
- The page is kept out of search results and sends no Referer.
