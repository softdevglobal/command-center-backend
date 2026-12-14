# Tinara demo: environment variables explained

What each demo setting does, why we need it, and how to get its value.

## 1. The demo in short

1. Tinara calls a lead.
2. The lead agrees to see a demo.
3. Tinara sends them a **demo link** by email or text, or **books a demo time**.
4. The lead opens the link, which shows a practice copy of Trade with made-up data.
5. Trade tells Command Center that the lead opened it and finished a task.

The settings below switch on and protect each of these steps.

## 2. Where the values go

| App | File |
|---|---|
| Command Center backend | `command-center-backend/.env` |
| Trade admin panel | `bmspro-trade-adminpanel/.env.local` |

Restart the app after changing its file. For a deployed app, add the same names in the hosting provider's environment settings.

**Never commit these files, and never paste a secret into chat, email or a ticket.**

## 3. Secrets you create yourself

You don't get these from any website. You generate a random string.

| Setting | File | What it does | Why we need it |
|---|---|---|---|
| `AI_SALES_DEMO_LINK_SECRET` | Backend | Signs every demo link | Without it, anyone could make up or edit a link |
| `SALES_DEMO_EVENTS_SECRET` | Backend **and** Trade | Trade signs its "demo opened / task finished" messages with it, and the backend checks the signature | Without it, anyone could send fake "demo completed" messages |

### How to create one

Run this once for **each** secret:

```powershell
node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"
```

Paste the output after the `=`:

```env
AI_SALES_DEMO_LINK_SECRET=paste-first-random-string-here
SALES_DEMO_EVENTS_SECRET=paste-second-random-string-here
```

### Rules (if broken, the feature silently stays off)

- At least **32 characters**.
- The two secrets must be **different** from each other and from every other secret.
- `SALES_DEMO_EVENTS_SECRET` must be **exactly the same** in the backend and in Trade.

## 4. Switches and options

These aren't secret. You just type them.

### Backend

| Setting | Value | What it does |
|---|---|---|
| `AI_SALES_DEMO_LINKS_ENABLED` | `true` | Lets Tinara create demo links |
| `AI_SALES_DEMO_BASE_URL` | `https://<trade-host>/demo` | The web address put inside the link |
| `AI_SALES_DEMO_LINK_TTL_HOURS` | `72` (default) | How many hours a link works |
| `AI_SALES_DEMO_EVENTS_ENABLED` | `true` | Lets the backend accept messages from the demo page |
| `AI_SALES_VERIFIED_ROUTES` | e.g. `missed_calls,quote_writing` | Which demo screens Tinara may offer. List only screens you have tested |
| `AI_SALES_CALENDAR_PROVIDER` | `internal`, `google` or `microsoft` | Where demo times come from. Unset means no times are offered |
| `AI_SALES_DEMO_HOLD_MINUTES` | `10` (default) | How long a time is held while Tinara is still on the call |
| `AI_SALES_MESSAGE_SENDER` | `live` | Really sends the link. Unset means nothing is sent and a person has to send it |
| `AI_SALES_MESSAGE_TEST_EMAILS` | your own test email(s), comma-separated | A safety net: while the "release hold" is on (the default), email goes only to these addresses, and texts only to your test numbers |

### Trade

| Setting | Value | What it does |
|---|---|---|
| `SALES_DEMO_ENABLED` | `true` | Turns on the `/demo` page |
| `SALES_DEMO_EVENTS_SECRET` | same as the backend | See section 3 |
| `COMMAND_CENTRE_BACKEND_URL` | backend address ending in `/api` | Where Trade sends its messages |

### How to get `AI_SALES_DEMO_BASE_URL`

It is the address of your Trade admin panel with `/demo` on the end. It **must start with `https://`**.

- **Deployed:** use the Trade site's address, for example `https://trade.example.com/demo`. Ask whoever manages hosting if you don't know it.
- **Testing on your computer:** `http://localhost` is rejected. Use a tunnel tool such as ngrok (`ngrok http <port Trade runs on>`) and use the `https://` address it gives you, plus `/demo`. A tunnel makes your local app reachable from the internet, so close it when you finish.

## 5. Sending the link: email and text

Needed only when `AI_SALES_MESSAGE_SENDER=live`. Command Center already uses both services, so **ask your team for the existing values before creating new accounts**.

### Email (ZeptoMail)

| Setting | What it is |
|---|---|
| `ZEPTOMAIL_SYSTEM_TOKEN` (or `ZEPTOMAIL_TOKEN`) | The password the backend uses to send email. **Required** |
| `ZEPTOMAIL_SYSTEM_FROM_ADDRESS` | Sender address. Default `noreply@bmspros.com.au` |
| `ZEPTOMAIL_SYSTEM_FROM_NAME` | Sender name. Default `BMS Pro` |
| `ZEPTOMAIL_URL` | API address. Default `https://api.zeptomail.com.au/v1.1/email` |

How to get the token:

1. Sign in to ZeptoMail (the company's Zoho account).
2. Open the **Mail Agent** used for BMS Pro.
3. Go to its **SMTP / API** tab.
4. Copy the **Send Mail Token**.

The sender's domain must be verified in ZeptoMail.

### Text message (TextBee)

TextBee sends texts through a real Android phone.

| Setting | What it is |
|---|---|
| `TEXTBEE_API_KEY` | Password for the TextBee account |
| `TEXTBEE_DEVICE_ID` | Which phone sends the text |

How to get them: sign in at textbee.dev, install the TextBee app on the Android phone, register it, then copy the API key and device ID from the dashboard.

Email is better than text for demo links, because the demo task can only be completed on a computer.

## 6. Google Calendar (only if the provider is `google`)

Skip this if you use `internal`.

| Setting | What it is |
|---|---|
| `GOOGLE_CALENDAR_ID` | Which calendar holds the demo times |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | A "robot user" that Tinara signs in as |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | The robot user's private key (**secret**) |

How to get them:

1. Go to console.cloud.google.com and create or choose a project.
2. Enable the **Google Calendar API**.
3. Go to **IAM & Admin > Service Accounts** and create a service account.
4. Open it, then **Keys > Add key > Create new key > JSON**. A file downloads.
5. From that file, `client_email` is `GOOGLE_SERVICE_ACCOUNT_EMAIL` and `private_key` is `GOOGLE_SERVICE_ACCOUNT_KEY`. Keep the key on one line, in quotes, with its `\n` characters.
6. In Google Calendar, share the demo calendar with that email, with **Make changes to events**.
7. In the calendar's settings, under **Integrate calendar**, copy the **Calendar ID**.

## 7. Microsoft 365 calendar (only if the provider is `microsoft`)

You need a Microsoft 365 administrator.

| Setting | What it is |
|---|---|
| `MS_TENANT_ID` | Your company's Microsoft ID |
| `MS_CLIENT_ID` | The ID of the app you register |
| `MS_CLIENT_SECRET` | That app's password (**secret**) |
| `MS_CALENDAR_USER` | Email address of the mailbox that owns the calendar |

How to get them:

1. Go to entra.microsoft.com, then **App registrations > New registration**.
2. Copy **Directory (tenant) ID** and **Application (client) ID**.
3. Go to **Certificates & secrets > New client secret** and copy the **Value** (not the Secret ID). It is shown only once.
4. Go to **API permissions > Add > Microsoft Graph > Application permissions > Calendars.ReadWrite**, then **Grant admin consent**.
5. Ask the administrator to add an **application access policy** so the app can reach only that one mailbox.

The Google and Microsoft options have only been tested against fake versions of those services, so try them on staging first.

## 8. Demo time rules (Google and Microsoft only, optional)

| Setting | Default | Meaning |
|---|---|---|
| `AI_SALES_DEMO_DAYS` | `1,2,3,4,5` | Days offered (0 = Sunday, 1 = Monday) |
| `AI_SALES_DEMO_HOURS` | `10-16` | 10am to 4pm |
| `AI_SALES_DEMO_TZ` | `Australia/Sydney` | Time zone for those hours |
| `AI_SALES_DEMO_MINUTES` | `30` | Length of a demo |
| `AI_SALES_DEMO_LEAD_HOURS` | `24` | Minimum notice before a demo |

## 9. Simplest setup to test the demo

Backend `.env`:

```env
AI_SALES_CALENDAR_PROVIDER=internal
AI_SALES_DEMO_LINKS_ENABLED=true
AI_SALES_DEMO_LINK_SECRET=<random string 1>
AI_SALES_DEMO_BASE_URL=https://<trade-host>/demo
AI_SALES_DEMO_EVENTS_ENABLED=true
SALES_DEMO_EVENTS_SECRET=<random string 2>
AI_SALES_VERIFIED_ROUTES=missed_calls,quote_writing
```

Trade `.env.local`:

```env
SALES_DEMO_ENABLED=true
SALES_DEMO_EVENTS_SECRET=<random string 2>
COMMAND_CENTRE_BACKEND_URL=https://<backend-host>/api
```

Then:

1. Run `scripts/add-sales-demo-slots.sql` in Supabase (staging first).
2. Restart both apps.
3. In Trade, open the Sales tab and add a few **Demo times**.
4. When you are ready to send real messages, add `AI_SALES_MESSAGE_SENDER=live`, your test email and the email token, then restart.

For switch-on checks and known limits, see [Tinara-Demo-Booking-Setup.md](Tinara-Demo-Booking-Setup.md).

## 10. How it works

| Part | What it does |
|---|---|
| **Trade Sales tab** | Staff add leads, plan calls and add demo times |
| **Command Center backend** | Checks the rules, schedules the call, books times, creates links |
| **Voice bridge** | Rings the phone and runs Tinara's voice |

```
Staff plan a call in Trade
        |
Backend checks it is allowed (test number, calling hours, not opted out)
        |
Voice bridge rings the person; Tinara talks
        |
        +--> sends a demo link   (try the product alone, on a computer)
        +--> books a demo time   (a meeting with a person)
        |
Tinara saves the call result; the lead updates in Trade
```

## 11. How a demo gets booked or sent

The link and the demo time are two different things. A person can get either or both.

### A. Booking a demo time

1. **Before the call**, staff add free times in **Trade > Sales > Demo times**.
2. During the call, Tinara offers two of those times. She never makes one up.
3. The person picks one, and Tinara **holds** it for 10 minutes.
4. Tinara repeats it back. The person says yes.
5. Tinara **books** it. The time shows **Booked** and the lead moves to **Demo**.

No calendar invite is sent with the `internal` calendar, so a person still needs to confirm with the lead.

### B. Sending the demo link

1. During the call, the person agrees to get the link, by email or text.
2. Tinara sends it to the email or number **already saved on the lead**.
3. The person opens it on a computer and types that same email or number. **A wrong entry switches the link off for good.**
4. They finish one small task. Nothing real is sent or saved.
5. The lead moves to **Demo**.

## 12. Testing the demo with a real call

### Step 1: add the settings a call needs

These are on top of section 9. Without them no call is placed.

Backend `.env`:

```env
AI_SALES_TRADE_ENABLED=true
AI_SALES_TENANT_ID=<your tenant id>
AI_SALES_TRADE_OUTBOUND_ENABLED=true
AI_SALES_WORKER_ENABLED=true
AI_SALES_TRADE_TEST_NUMBERS=<your own phone, starting +61>

AI_SALES_TRADE_BRIDGE_URL=http://127.0.0.1:8787
AI_SALES_ALLOW_HTTP_FOR_LOCAL_TEST=true
AI_SALES_TRADE_CONTROL_SECRET=<random string 3>
AI_SALES_TRADE_SCOPE_SECRET=<random string 4>

# Who is calling. Tinara says these if asked
AI_SALES_CAMPAIGN_BUSINESS_NAME=BMS Pro
AI_SALES_CAMPAIGN_RETURN_CONTACT=<phone or email to call back>
AI_SALES_CAMPAIGN_COMPLAINTS_CONTACT=<phone or email for complaints>

# Public holidays. Calls are blocked until the year is listed here
AI_SALES_HOLIDAY_YEARS=2026,2027
AI_SALES_HOLIDAYS=<holiday dates, for example 2026-12-25,2027-01-01>
```

Check the real public holiday list before filling in the last two lines.

`AI_SALES_ALLOW_HTTP_FOR_LOCAL_TEST` is only for testing on your own computer.

Voice bridge `.env` (in `bmspro-voice-bridge`, on whichever machine runs the bridge):

```env
BMSPRO_SALES_TRADE_OUTBOUND_ENABLED=true
BMSPRO_SALES_TRADE_CONTROL_SECRET=<random string 3, same as the backend>
BMSPRO_SALES_TRADE_CALLER_ID=<the number the call comes from>
BMSPRO_SALES_TRADE_MCP_URL=http://127.0.0.1:5050/api/ai/mcp/sales/trade/
BMSPRO_ALLOW_HTTP_FOR_LOCAL_TEST=true
BMSPRO_CALLBACK_AMI_USER=<Asterisk AMI user>
BMSPRO_CALLBACK_AMI_SECRET=<Asterisk AMI password>
```

The bridge needs a working Asterisk phone server. Ask whoever manages it for the caller ID and AMI details. If the bridge runs on a server, use that server's addresses instead of `127.0.0.1`.

Leave `AI_SALES_RELEASE_HOLD` unset. Then only your test numbers can ever be called.

### Step 2: start all three apps

| App | Command, in its folder |
|---|---|
| Backend | `npm run dev` |
| Voice bridge | `npm start` |
| Trade | `npm run dev` |

### Step 3: prepare in Trade

1. Sign in as a super admin and open **Sales**.
2. Open **Demo times** and add two or three times for the next working day, between 9am and 5pm.
3. **Add lead** using **your own** phone (the test number) and **your own** email (the one in `AI_SALES_MESSAGE_TEST_EMAILS`).

### Step 4: make the call

1. Open the lead. In **Call**, pick a time a few minutes from now, type **Book a demo**.
2. Press **Save call plan** and make sure it shows **Scheduled**.
3. Calls only go out on **weekdays, 9am to 5pm** in the lead's time zone.

### Step 5: what to say, and what should happen

| Say to Tinara | Expected |
|---|---|
| "Yes, now is fine. Can I see a demo?" | She offers two of your times |
| "The first one is good." then "Yes." | The time shows **Booked**, lead moves to **Demo** |
| "Can you email me the demo link?" | You get an email with the link (needs section 9, step 4) |
| "Not interested." (separate call) | Lead moves to **Lost** |

Then open the email link on a computer, type the same email, and finish one task.

### If something goes wrong

| Problem | Check |
|---|---|
| Phone never rings | Bridge running? All Step 1 settings present? Inside calling hours? |
| Call plan says "on hold" | Your number is in `AI_SALES_TRADE_TEST_NUMBERS`, and holiday years are set |
| Tinara offers no times | Demo times added in Trade, and `AI_SALES_CALENDAR_PROVIDER=internal` |
| Tinara says "a person will send it" | `AI_SALES_MESSAGE_SENDER=live`, email token set, your email in the test list, base URL set |
| Demo page not found | `SALES_DEMO_ENABLED=true` in Trade |

More test cases are in [Tinara-Sales-Full-Guide-And-Manual-Test.md](Tinara-Sales-Full-Guide-And-Manual-Test.md).

## 13. Every variable in the local env files, and why we use it

Everything in the three local env files, not only the demo ones. Only names are listed, never values.

**Names to know:** *Tinara* is the AI sales caller. *Sophie* is the AI assistant for business owners (calls and email). *Black, Pink, Blue* and *Trade* are the BMS Pro products. *Bridge* is the voice server that handles phone audio. *Yeastar* and *Asterisk* are the phone systems.

## 13A. Command Center backend (`command-center-backend/.env`)

### Server basics

| Variable | Why we use it |
|---|---|
| `PORT` | Which port the backend runs on |
| `HOST` | Which network address it listens on |
| `NODE_ENV` | Says if this is development or production |
| `DOTENV_CONFIG_QUIET` | Hides noisy startup messages when env files load |

### Database and login

| Variable | Why we use it |
|---|---|
| `SUPABASE_URL` | Address of our main database |
| `SUPABASE_ANON_KEY` | Public key, used for user login |
| `SUPABASE_SERVICE_ROLE_KEY` | Admin key with full database access. **Very sensitive** |
| `SUPABASE_SUPER_ADMIN_ROLE` | The role name that counts as super admin |
| `JWT_SECRET` | Key for login tokens. Normal login goes through Supabase |
| `SETUP_SECRET_KEY` | Password for first-time setup requests |

### Connections to each product

`<X>` below is `BLACK`, `PINK` or `BLUE`.

| Variable | Why we use it |
|---|---|
| `BLACK_API_BASE_URL`, `PINK_API_BASE_URL`, `BLUE_API_BASE_URL` | Address of each product's API |
| `FIREBASE_<X>_PROJECT_ID` | Which Firebase project that product uses |
| `FIREBASE_<X>_CLIENT_EMAIL` | Server account that signs in to that project |
| `FIREBASE_<X>_PRIVATE_KEY` | That server account's password (**secret**) |
| `FIREBASE_<X>_WEB_API_KEY` | Key used to sign users in to that product |
| `FIREBASE_BLACK_STORAGE_BUCKET` | Where Black's files are stored |
| `BLACK_ONBOARDING_SECRET` | Lets the backend create a new Black business safely |

### AI voice for customer calls

| Variable | Why we use it |
|---|---|
| `OPENAI_API_KEY` | Pays for and unlocks the AI models (**secret**) |
| `AI_FEATURE_ENABLED` | Main switch for AI voice features |
| `AI_VOICE_PROVIDER` | `yeastar` for real calls, `mock` for testing |
| `AI_VOICE_BRIDGE_SECRET` | Password between the backend and the voice bridge |
| `AI_MCP_ENABLED` | Lets the AI use backend tools during a call |
| `AI_MCP_BOOKINGS_ENABLED` | Lets the AI check times and make bookings |
| `AI_MCP_TENANT_CONFIG_JSON` | Which phone number belongs to which business |

### AI onboarding calls (signing up a new business by phone)

| Variable | Why we use it |
|---|---|
| `AI_ONBOARDING_ENABLED` | Switch for onboarding calls |
| `AI_ONBOARDING_DIDS_JSON` | Phone numbers used for onboarding |
| `AI_ONBOARDING_BRIDGE_SECRET` | Separate password for onboarding calls |
| `AI_ONBOARDING_OPERATOR_ID` | The staff user responsible for these sign-ups |
| `AI_ONBOARDING_APPROVED_TERMS_JSON` | The approved terms the AI is allowed to read out |

### Tinara sales calls

| Variable | Why we use it |
|---|---|
| `AI_SALES_TRADE_ENABLED` | Main switch for Trade sales |
| `AI_SALES_TENANT_ID` | Which account the sales data belongs to |
| `AI_SALES_TRADE_OUTBOUND_ENABLED` | Allows Tinara to place calls |
| `AI_SALES_WORKER_ENABLED` | Runs the background job that starts calls and reminders |
| `AI_SALES_TRADE_BRIDGE_URL` | Address of the voice bridge |
| `AI_SALES_TRADE_CONTROL_SECRET` | Password the backend uses to tell the bridge to dial |
| `AI_SALES_TRADE_TEST_NUMBERS` | Numbers that may be called while testing |

### Demo (details in sections 3 to 4)

| Variable | Why we use it |
|---|---|
| `AI_SALES_CALENDAR_PROVIDER` | Where demo times come from |
| `AI_SALES_DEMO_HOLD_MINUTES` | How long a time is held during a call |
| `AI_SALES_DEMO_LINKS_ENABLED` | Allows demo links |
| `AI_SALES_DEMO_LINK_SECRET` | Stops fake demo links |
| `AI_SALES_DEMO_LINK_TTL_HOURS` | How long a link works |
| `AI_SALES_DEMO_EVENTS_ENABLED` | Accepts demo results from Trade |
| `SALES_DEMO_EVENTS_SECRET` | Proves those results came from Trade |
| `AI_SALES_VERIFIED_ROUTES` | Which demo screens Tinara may offer |

### Text messages, knowledge and background agent

| Variable | Why we use it |
|---|---|
| `TEXTBEE_API_KEY` | Sends text messages |
| `TEXTBEE_DEVICE_ID` | Which Android phone sends them |
| `TEXTBEE_WEBHOOK_SECRET` | Checks that incoming texts really came from TextBee |
| `AI_SUPER_RAG_ENABLED` | Lets the AI search our knowledge articles for answers |
| `SUPER_AGENT_ENABLED` | Switch for the internal "super agent" that handles approved tasks |
| `SUPER_AGENT_WORKER_ENABLED` | Runs its background job |

### In the file, but the code does not use them

I found no use of these in the code. Check with the team (something outside the code could use them) before deleting.

`AI_SALES_MCP_ENABLED`, `AI_SALES_MCP_SIGNING_SECRET`, `AI_SALES_TRADE_CALL_START`, `AI_SALES_TRADE_CALL_END`, `AI_SALES_TRADE_GLOBAL_PAUSE`, `AI_SALES_TRADE_TEST_NUMBERS_JSON`, `AI_SALES_TRADE_TEST_POLICY_APPROVED`, `AI_TRADE_SALES_ENABLED`, `BOOKING_ENGINE_URL`, `COMMAND_CENTER_AI_SERVICE_KEY`, `FCM_SERVER_KEY`, `JWT_EXPIRES_IN`, `LOG_LEVEL`, `OPENAI_MODEL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SUPABASE_DB_URL`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`

## 13B. Trade admin panel (`.env.local`)

Anything starting with `NEXT_PUBLIC_` is visible in the browser, so never put a secret in one.

### App and database

| Variable | Why we use it |
|---|---|
| `APP_URL` | Trade's own web address, used in links |
| `NEXT_PUBLIC_BOOKING_BASE_URL` | Address of the customer booking pages, used in emails |
| `COMMAND_CENTRE_BACKEND_URL` | Where Trade's server reaches the backend |
| `NEXT_PUBLIC_COMMAND_CENTRE_BACKEND_URL` | The same, for the browser |
| `NEXT_PUBLIC_FIREBASE_API_KEY`, `_AUTH_DOMAIN`, `_PROJECT_ID`, `_STORAGE_BUCKET`, `_MESSAGING_SENDER_ID`, `_APP_ID`, `_MEASUREMENT_ID` | Connect the browser to Firebase (login, database, files, notifications, analytics) |
| `FIREBASE_ADMIN_PROJECT_ID`, `FIREBASE_ADMIN_CLIENT_EMAIL`, `FIREBASE_ADMIN_PRIVATE_KEY` | Let the server access Firebase with full rights (**secret**) |
| `FIRESTORE_READ_METRICS` | Logs how many database reads happen |

### Payments

| Variable | Why we use it |
|---|---|
| `STRIPE_SECRET_KEY` | Takes payments (**secret**) |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | Shows the payment form in the browser |
| `STRIPE_WEBHOOK_SECRET` | Checks that payment notices really came from Stripe |

### Sending email and text

| Variable | Why we use it |
|---|---|
| `ZEPTOMAIL_URL` | Address of the email service |
| `ZEPTOMAIL_SYSTEM_TOKEN`, `_FROM_ADDRESS`, `_FROM_NAME` | Sends system emails |
| `ZEPTOMAIL_REQUEST_TOKEN`, `_FROM_ADDRESS`, `_FROM_NAME` | Sends emails about customer requests |
| `ZEPTOMAIL_SOPHIE_FROM_ADDRESS`, `_FROM_NAME` | Sender shown on Sophie's emails |
| `EMAIL_SEND_ENABLED` | Allows queued emails to be sent |
| `TEXTBEE_API_KEY`, `TEXTBEE_DEVICE_ID` | Send text messages |
| `TEXTBEE_API_BASE` | Address of the text service |
| `TEXTBEE_DEFAULT_COUNTRY_CODE` | Country code added to local numbers |

### Connecting a business's own mailbox

| Variable | Why we use it |
|---|---|
| `GOOGLE_EMAIL_CLIENT_ID`, `_CLIENT_SECRET`, `_REDIRECT_URI` | "Connect Gmail" |
| `MICROSOFT_EMAIL_CLIENT_ID`, `_CLIENT_SECRET`, `_REDIRECT_URI` | "Connect Outlook" |
| `EMAIL_CREDENTIALS_KEY` | Encrypts saved mailbox logins (**secret**, changing it breaks saved ones) |

### Sophie email

| Variable | Why we use it |
|---|---|
| `AI_EMAIL_TRIAGE_ENABLED` | Sophie reads and sorts incoming email |
| `AI_EMAIL_TRIAGE_DRY_RUN` | Practice mode for sorting, takes no real action |
| `AI_EMAIL_AUTO_ENABLED` | Allows automatic actions from email |
| `AI_EMAIL_AUTO_REPLY_ENABLED` | Allows replies to be sent automatically |
| `AI_EMAIL_AUTO_REPLY_DAILY_CAP` | Most automatic replies per day |
| `AI_EMAIL_REPLY_LIMITS_DISABLED` | Turns reply limits off (testing only) |
| `AI_EMAIL_COMPOSE_ENABLED` | AI writes each reply from approved templates and knowledge |
| `AI_EMAIL_GROUNDED_DRAFTS_ENABLED` | AI drafts answers based on the business's knowledge |
| `AI_EMAIL_GROUNDED_AUTO_SEND_ENABLED` | Lets those answers send without approval |
| `AI_EMAIL_GROUNDED_TRIAL_ANSWERS` | How many good answers in a row before auto-send is trusted |
| `AI_EMAIL_OFFER_TIMES_IN_REPLY` | Reply lists free appointment times |
| `AI_EMAIL_COMPLAINTS_ENABLED` | Sophie handles complaint emails |
| `AI_STAFF_QUESTIONS_ENABLED` | Sophie can ask a technician what happened |
| `AI_EMAIL_SKIP_PILOT_CHECKLIST` | Developer shortcut past the readiness checklist. Never for real users |

### Sophie owner voice (the owner talks to Sophie)

Each `_ENABLED` switch lets Sophie work with one area by voice.

| Variable | Why we use it |
|---|---|
| `AI_OWNER_VOICE_CUSTOMERS_ENABLED` | Customers |
| `AI_OWNER_VOICE_EMAIL_ENABLED` | Email |
| `AI_OWNER_VOICE_EMAIL_APPROVALS_ENABLED` | Approving emails |
| `AI_OWNER_VOICE_EMAIL_AUTOMATION_ENABLED` | Email automation settings |
| `AI_OWNER_VOICE_ITEMS_ENABLED` | Items |
| `AI_OWNER_VOICE_SERVICE_ENABLED` | Services |
| `AI_OWNER_VOICE_TEAM_ENABLED` | Team members |
| `AI_OWNER_VOICE_VISITS_ENABLED` | Jobs and visits |
| `AI_OWNER_VOICE_SMS_ENABLED` | Text messages |
| `AI_OWNER_VOICE_SCHEDULED_CALLS_ENABLED` | Scheduled calls |
| `AI_OWNER_VOICE_KNOWLEDGE_ENABLED` | Looking up knowledge |
| `AI_OWNER_VOICE_KNOWLEDGE_WRITE_ENABLED` | Adding or changing knowledge |
| `AI_OWNER_VOICE_TOOL_MODE` | Whether Sophie acts through the screen or on the server |
| `AI_OWNER_VOICE_BRIDGE_URL` | Server's address for the voice bridge |
| `AI_OWNER_VOICE_PUBLIC_WS_URL` | Address the browser uses to stream audio |
| `AI_OWNER_VOICE_DEEPGRAM_ENABLED` | Uses Deepgram for speech |

### Customer calls and Sophie calling out

| Variable | Why we use it |
|---|---|
| `OPENAI_API_KEY` | Unlocks the AI models (**secret**) |
| `AI_VOICE_BRIDGE_SECRET` | Password between Trade and the voice bridge |
| `AI_VOICE_DIRECT_ENABLED` | Lets the bridge connect straight to Trade |
| `AI_VOICE_ACTIONS_ENABLED` | Lets the voice AI make changes, such as bookings |
| `AI_VOICE_KNOWLEDGE_ENABLED` | Voice AI answers from the knowledge base |
| `AI_VOICE_QUOTATION_ENABLED` | Draft quotes by voice |
| `AI_KNOWLEDGE_EMBEDDING_MODEL`, `AI_KNOWLEDGE_EMBEDDING_DIMENSIONS` | How knowledge is indexed for search |
| `AI_KNOWLEDGE_TOP_K` | How many search results the AI reads |
| `AI_KNOWLEDGE_MAX_DISTANCE` | How close a result must be to count |
| `AI_SOPHIE_CALLBACK_ENABLED` | Sophie can call people back |
| `AI_SOPHIE_INVOICE_CALLS_ENABLED` | Calls about invoices |
| `AI_SOPHIE_QUOTATION_CALLS_ENABLED` | Follow-up calls about quotes |
| `AI_SOPHIE_OWNER_NOTIFICATIONS_ENABLED` | Sophie calls the owner with updates |
| `AI_AUTO_ASSIGN_STAFF_ENABLED` | AI assigns staff to jobs |
| `AI_STAFF_ASSIGNMENT_SECRET` | Stops outsiders pretending to be Sophie when assigning staff |

### Scheduled jobs and development

| Variable | Why we use it |
|---|---|
| `AI_AGENT_ENABLED` | Sophie's background runner (every 5 minutes) |
| `AI_AGENT_DRY_RUN` | Runner only logs what it would do |
| `CRON_SECRET` | Stops outsiders from triggering scheduled jobs |
| `DEV_RUN_CRONS` | Runs scheduled jobs on your computer |
| `DEV_CRONS_SKIP` | Jobs to skip while doing that |
| `SOPHIE_CALLBACK_DEV_POLL` | Checks for due callbacks on your computer |

### Phone system and other connections

| Variable | Why we use it |
|---|---|
| `YEASTAR_PBX_URL` | Address of the phone system |
| `YEASTAR_SDK_ACCESS_ID`, `YEASTAR_SDK_ACCESS_KEY` | Browser phone (softphone) login |
| `YEASTAR_RECORDING_CLIENT_ID`, `YEASTAR_RECORDING_CLIENT_SECRET` | Fetch call recordings |
| `YEASTAR_RECORDING_TRUNKS` | Which phone lines' recordings to show |
| `YEASTAR_LIVE_LISTEN_BRIDGE_EXTENSION` | Extension used to listen to a live call |
| `AI_LIVE_LISTEN_BRIDGE_URL` | Bridge address for live listening |
| `BMS_CAREPLUS_MASTER_SECRET` | Password for the CarePlus connection |
| `BMS_CAREPLUS_EVENTS_ENDPOINT`, `_LEARNING_ENDPOINT`, `_RECORDS_ENDPOINT` | CarePlus addresses for events, learning and records |

### Demo

| Variable | Why we use it |
|---|---|
| `SALES_DEMO_ENABLED` | Turns on the `/demo` page |
| `SALES_DEMO_EVENTS_SECRET` | Same value as the backend, to sign demo results |

### In the file, but the code does not use them

`AI_OWNER_VOICE_EMAIL_TOOL_MODE`, `AI_OWNER_VOICE_KNOWLEDGE_TOOL_MODE`, `AI_SUPER_RAG_ENABLED`

## 13C. Voice bridge (`bmspro-voice-bridge/.env`)

| Variable | Why we use it |
|---|---|
| `OPENAI_API_KEY` | The AI that talks on the call (**secret**) |
| `DEEPGRAM_API_KEY` | Speech service key (**secret**) |
| `BMSPRO_AUDIO_PROVIDER` | Which voice engine: `gpt-live` (default) or `deepgram` |
| `BMSPRO_OWNER_DEEPGRAM_ENABLED` | Uses Deepgram for owner voice |
| `BMSPRO_OWNER_VOICE_ENABLED` | Allows the owner to talk to Sophie |
| `BMSPRO_PORT` | Port the bridge runs on |
| `BMSPRO_BIND_HOST` | Network address it listens on |
| `BMSPRO_MCP_URL` | Where the bridge gets tools from the backend |
| `BMSPRO_BRIDGE_SECRET` | Password for that connection |
| `BMSPRO_TRADE_MCP_URL` | Where the bridge gets tools from Trade |
| `BMSPRO_TRADE_BRIDGE_SECRET` | Password for the Trade connection |
| `BMSPRO_ONBOARDING_DIDS_JSON` | Phone numbers used for onboarding |
| `BMSPRO_ONBOARDING_BRIDGE_SECRET` | Password for onboarding calls |
| `BMSPRO_MAX_CONCURRENT_CALLS` | Most calls at the same time |
| `BMSPRO_PLAYBACK_LEAD_MS` | Small audio buffer to smooth choppy sound (0 = off) |
| `BMSPRO_LIVE_LISTEN_ENABLED` | Allows listening to a live call |
| `BMSPRO_TRANSCRIPTS_ENABLED` | Saves a written transcript of calls |
| `BMSPRO_ALLOW_HTTP_FOR_LOCAL_TEST` | Allows `http` addresses, only for local testing |

In the file but not used by the code: `BMSPRO_VOICESTUDIO_SHADOW_ENABLED`, `BMSPRO_VOICESTUDIO_SHADOW_DIDS_JSON`.

The `BMSPRO_SALES_TRADE_...` variables needed for Tinara calls are not in your local file yet. See section 12.

## 14. Fixed example env files for all three apps

These are cleaned-up versions for **local testing**: the missing Tinara settings are added and the unused variables are removed.

**Don't paste these over your real files.** You would lose your real keys. Copy only the lines you're missing.

- Replace everything in `<...>` with your own value.
- Where it says "random string N", generate it (section 3) and use the **same** value everywhere that number appears.
- Settings shown as `false` are features the demo doesn't need. If you already have one set to `true`, keep yours.
- Lines starting with `#` are switched off.

### 14A. `command-center-backend/.env`

```env
# ---------- Server ----------
PORT=5050
HOST=0.0.0.0
NODE_ENV=development
DOTENV_CONFIG_QUIET=true

# ---------- Database and login ----------
SUPABASE_URL=<supabase project url>
SUPABASE_ANON_KEY=<supabase anon key>
SUPABASE_SERVICE_ROLE_KEY=<supabase service role key>
SUPABASE_SUPER_ADMIN_ROLE=<super admin role name>
JWT_SECRET=<jwt secret>
SETUP_SECRET_KEY=<setup secret>

# ---------- Product connections ----------
BLACK_API_BASE_URL=<black api url>
PINK_API_BASE_URL=<pink api url>
BLUE_API_BASE_URL=<blue api url>

FIREBASE_BLACK_PROJECT_ID=<value>
FIREBASE_BLACK_CLIENT_EMAIL=<value>
FIREBASE_BLACK_PRIVATE_KEY="<value>"
FIREBASE_BLACK_WEB_API_KEY=<value>
FIREBASE_BLACK_STORAGE_BUCKET=<value>

FIREBASE_PINK_PROJECT_ID=<value>
FIREBASE_PINK_CLIENT_EMAIL=<value>
FIREBASE_PINK_PRIVATE_KEY="<value>"
FIREBASE_PINK_WEB_API_KEY=<value>

FIREBASE_BLUE_PROJECT_ID=<value>
FIREBASE_BLUE_CLIENT_EMAIL=<value>
FIREBASE_BLUE_PRIVATE_KEY="<value>"
FIREBASE_BLUE_WEB_API_KEY=<value>

BLACK_ONBOARDING_SECRET=<black onboarding secret>

# ---------- AI voice for customer calls ----------
OPENAI_API_KEY=<openai key>
AI_FEATURE_ENABLED=false
AI_VOICE_PROVIDER=yeastar
AI_VOICE_BRIDGE_SECRET=<voice bridge secret>
AI_MCP_ENABLED=false
AI_MCP_BOOKINGS_ENABLED=false
AI_MCP_TENANT_CONFIG_JSON=<tenant config json>

# ---------- AI onboarding calls ----------
AI_ONBOARDING_ENABLED=false
AI_ONBOARDING_DIDS_JSON=[]
AI_ONBOARDING_BRIDGE_SECRET=<onboarding secret>
AI_ONBOARDING_OPERATOR_ID=<staff user id>
AI_ONBOARDING_APPROVED_TERMS_JSON=<approved terms json>

# ---------- Tinara sales calls ----------
AI_SALES_TRADE_ENABLED=true
AI_SALES_TENANT_ID=<your tenant id>
AI_SALES_TRADE_OUTBOUND_ENABLED=true
AI_SALES_WORKER_ENABLED=true
# Only these numbers can be called while testing
AI_SALES_TRADE_TEST_NUMBERS=<your own phone, starting +61>

AI_SALES_TRADE_BRIDGE_URL=http://127.0.0.1:8787
AI_SALES_ALLOW_HTTP_FOR_LOCAL_TEST=true
AI_SALES_TRADE_CONTROL_SECRET=<random string 3>
AI_SALES_TRADE_SCOPE_SECRET=<random string 4>

AI_SALES_CAMPAIGN_BUSINESS_NAME=BMS Pro
AI_SALES_CAMPAIGN_RETURN_CONTACT=<phone or email to call back>
AI_SALES_CAMPAIGN_COMPLAINTS_CONTACT=<phone or email for complaints>

# Check the real public holiday list before filling these in
AI_SALES_HOLIDAY_YEARS=2026,2027
AI_SALES_HOLIDAYS=<holiday dates, comma separated, like 2026-12-25>

# ---------- Demo ----------
AI_SALES_CALENDAR_PROVIDER=internal
AI_SALES_DEMO_HOLD_MINUTES=10
AI_SALES_DEMO_LINKS_ENABLED=true
AI_SALES_DEMO_LINK_SECRET=<random string 1>
AI_SALES_DEMO_BASE_URL=https://<trade-host>/demo
AI_SALES_DEMO_LINK_TTL_HOURS=72
AI_SALES_DEMO_EVENTS_ENABLED=true
SALES_DEMO_EVENTS_SECRET=<random string 2>
AI_SALES_VERIFIED_ROUTES=missed_calls,inbox_overload,quote_writing,stale_quotes,overdue_payments,rescheduling,existing_receptionist,existing_software,busy_send_info

# ---------- Sending the demo link (switch on last) ----------
# AI_SALES_MESSAGE_SENDER=live
AI_SALES_MESSAGE_TEST_EMAILS=<your own email>
ZEPTOMAIL_SYSTEM_TOKEN=<zeptomail send mail token>
TEXTBEE_API_KEY=<textbee api key>
TEXTBEE_DEVICE_ID=<textbee device id>
TEXTBEE_WEBHOOK_SECRET=<textbee webhook secret>

# ---------- Google calendar (only if provider is google) ----------
# GOOGLE_CALENDAR_ID=
# GOOGLE_SERVICE_ACCOUNT_EMAIL=
# GOOGLE_SERVICE_ACCOUNT_KEY=

# ---------- Microsoft calendar (only if provider is microsoft) ----------
# MS_TENANT_ID=
# MS_CLIENT_ID=
# MS_CLIENT_SECRET=
# MS_CALENDAR_USER=

# ---------- Knowledge and super agent ----------
AI_SUPER_RAG_ENABLED=false
SUPER_AGENT_ENABLED=false
SUPER_AGENT_WORKER_ENABLED=false
```

### 14B. `bmspro-trade-adminpanel/.env.local`

```env
# ---------- App ----------
APP_URL=http://localhost:3000
NEXT_PUBLIC_BOOKING_BASE_URL=http://localhost:3000
COMMAND_CENTRE_BACKEND_URL=http://localhost:5050/api
NEXT_PUBLIC_COMMAND_CENTRE_BACKEND_URL=http://localhost:5050/api

# ---------- Demo ----------
SALES_DEMO_ENABLED=true
# Same value as the backend
SALES_DEMO_EVENTS_SECRET=<random string 2>

# ---------- Firebase ----------
NEXT_PUBLIC_FIREBASE_API_KEY=<value>
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=<value>
NEXT_PUBLIC_FIREBASE_PROJECT_ID=<value>
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=<value>
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=<value>
NEXT_PUBLIC_FIREBASE_APP_ID=<value>
NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID=<value>
FIREBASE_ADMIN_PROJECT_ID=<value>
FIREBASE_ADMIN_CLIENT_EMAIL=<value>
FIREBASE_ADMIN_PRIVATE_KEY="<value>"
FIRESTORE_READ_METRICS=false

# ---------- Payments (use Stripe test keys locally) ----------
STRIPE_SECRET_KEY=<stripe test secret key>
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=<stripe test publishable key>
STRIPE_WEBHOOK_SECRET=<stripe webhook secret>

# ---------- Email and text ----------
EMAIL_SEND_ENABLED=false
ZEPTOMAIL_URL=https://api.zeptomail.com.au/v1.1/email
ZEPTOMAIL_SYSTEM_TOKEN=<value>
ZEPTOMAIL_SYSTEM_FROM_ADDRESS=<value>
ZEPTOMAIL_SYSTEM_FROM_NAME=BMS Pro
ZEPTOMAIL_REQUEST_TOKEN=<value>
ZEPTOMAIL_REQUEST_FROM_ADDRESS=<value>
ZEPTOMAIL_REQUEST_FROM_NAME=<value>
ZEPTOMAIL_SOPHIE_FROM_ADDRESS=<value>
ZEPTOMAIL_SOPHIE_FROM_NAME=Sophie
TEXTBEE_API_BASE=<value>
TEXTBEE_API_KEY=<value>
TEXTBEE_DEVICE_ID=<value>
TEXTBEE_DEFAULT_COUNTRY_CODE=+61

# ---------- Connect a mailbox ----------
GOOGLE_EMAIL_CLIENT_ID=<value>
GOOGLE_EMAIL_CLIENT_SECRET=<value>
GOOGLE_EMAIL_REDIRECT_URI=<value>
MICROSOFT_EMAIL_CLIENT_ID=<value>
MICROSOFT_EMAIL_CLIENT_SECRET=<value>
MICROSOFT_EMAIL_REDIRECT_URI=<value>
EMAIL_CREDENTIALS_KEY=<keep your existing value>

# ---------- Sophie email ----------
AI_EMAIL_TRIAGE_ENABLED=false
AI_EMAIL_TRIAGE_DRY_RUN=true
AI_EMAIL_AUTO_ENABLED=false
AI_EMAIL_AUTO_REPLY_ENABLED=false
AI_EMAIL_AUTO_REPLY_DAILY_CAP=<number>
AI_EMAIL_REPLY_LIMITS_DISABLED=false
AI_EMAIL_COMPOSE_ENABLED=false
AI_EMAIL_GROUNDED_DRAFTS_ENABLED=false
AI_EMAIL_GROUNDED_AUTO_SEND_ENABLED=false
AI_EMAIL_GROUNDED_TRIAL_ANSWERS=<number from 1 to 100>
AI_EMAIL_OFFER_TIMES_IN_REPLY=false
AI_EMAIL_COMPLAINTS_ENABLED=false
AI_STAFF_QUESTIONS_ENABLED=false
AI_EMAIL_SKIP_PILOT_CHECKLIST=false

# ---------- Sophie owner voice ----------
AI_OWNER_VOICE_CUSTOMERS_ENABLED=false
AI_OWNER_VOICE_EMAIL_ENABLED=false
AI_OWNER_VOICE_EMAIL_APPROVALS_ENABLED=false
AI_OWNER_VOICE_EMAIL_AUTOMATION_ENABLED=false
AI_OWNER_VOICE_ITEMS_ENABLED=false
AI_OWNER_VOICE_SERVICE_ENABLED=false
AI_OWNER_VOICE_TEAM_ENABLED=false
AI_OWNER_VOICE_VISITS_ENABLED=false
AI_OWNER_VOICE_SMS_ENABLED=false
AI_OWNER_VOICE_SCHEDULED_CALLS_ENABLED=false
AI_OWNER_VOICE_KNOWLEDGE_ENABLED=false
AI_OWNER_VOICE_KNOWLEDGE_WRITE_ENABLED=false
AI_OWNER_VOICE_DEEPGRAM_ENABLED=false
AI_OWNER_VOICE_TOOL_MODE=<keep your existing value>
AI_OWNER_VOICE_BRIDGE_URL=<bridge url>
AI_OWNER_VOICE_PUBLIC_WS_URL=<bridge websocket url>

# ---------- Voice AI and calls ----------
OPENAI_API_KEY=<openai key>
AI_VOICE_BRIDGE_SECRET=<trade bridge secret>
AI_VOICE_DIRECT_ENABLED=false
AI_VOICE_ACTIONS_ENABLED=false
AI_VOICE_KNOWLEDGE_ENABLED=false
AI_VOICE_QUOTATION_ENABLED=false
AI_KNOWLEDGE_EMBEDDING_MODEL=<keep your existing value>
AI_KNOWLEDGE_EMBEDDING_DIMENSIONS=<keep your existing value>
AI_KNOWLEDGE_TOP_K=<keep your existing value>
AI_KNOWLEDGE_MAX_DISTANCE=<keep your existing value>
AI_SOPHIE_CALLBACK_ENABLED=false
AI_SOPHIE_INVOICE_CALLS_ENABLED=false
AI_SOPHIE_QUOTATION_CALLS_ENABLED=false
AI_SOPHIE_OWNER_NOTIFICATIONS_ENABLED=false
AI_AUTO_ASSIGN_STAFF_ENABLED=false
AI_STAFF_ASSIGNMENT_SECRET=<value>

# ---------- Scheduled jobs ----------
AI_AGENT_ENABLED=false
AI_AGENT_DRY_RUN=true
CRON_SECRET=<value>
DEV_RUN_CRONS=false
DEV_CRONS_SKIP=
SOPHIE_CALLBACK_DEV_POLL=false

# ---------- Phone system ----------
YEASTAR_PBX_URL=<value>
YEASTAR_SDK_ACCESS_ID=<value>
YEASTAR_SDK_ACCESS_KEY=<value>
YEASTAR_RECORDING_CLIENT_ID=<value>
YEASTAR_RECORDING_CLIENT_SECRET=<value>
YEASTAR_RECORDING_TRUNKS=<value>
YEASTAR_LIVE_LISTEN_BRIDGE_EXTENSION=<value>
AI_LIVE_LISTEN_BRIDGE_URL=<value>

# ---------- CarePlus ----------
BMS_CAREPLUS_MASTER_SECRET=<value>
BMS_CAREPLUS_EVENTS_ENDPOINT=<value>
BMS_CAREPLUS_LEARNING_ENDPOINT=<value>
BMS_CAREPLUS_RECORDS_ENDPOINT=<value>
```

### 14C. `bmspro-voice-bridge/.env`

```env
# ---------- AI and audio ----------
OPENAI_API_KEY=<openai key>
BMSPRO_AUDIO_PROVIDER=gpt-live
DEEPGRAM_API_KEY=<only needed for deepgram>
BMSPRO_PLAYBACK_LEAD_MS=0

# ---------- Server ----------
BMSPRO_PORT=8787
BMSPRO_BIND_HOST=127.0.0.1
BMSPRO_MAX_CONCURRENT_CALLS=4
BMSPRO_ALLOW_HTTP_FOR_LOCAL_TEST=true

# ---------- Backend connection ----------
BMSPRO_MCP_URL=<backend url>/api/ai/mcp/black/
# Same as AI_VOICE_BRIDGE_SECRET in the backend
BMSPRO_BRIDGE_SECRET=<voice bridge secret>

# ---------- Trade connection ----------
BMSPRO_TRADE_MCP_URL=<trade url>/api/ai/mcp
# Same as AI_VOICE_BRIDGE_SECRET in Trade
BMSPRO_TRADE_BRIDGE_SECRET=<trade bridge secret>

# ---------- Onboarding ----------
BMSPRO_ONBOARDING_DIDS_JSON=[]
BMSPRO_ONBOARDING_BRIDGE_SECRET=<onboarding secret>

# ---------- Tinara sales calls (these were missing) ----------
BMSPRO_SALES_TRADE_OUTBOUND_ENABLED=true
# Same as AI_SALES_TRADE_CONTROL_SECRET in the backend
BMSPRO_SALES_TRADE_CONTROL_SECRET=<random string 3>
BMSPRO_SALES_TRADE_CALLER_ID=<number the call comes from>
BMSPRO_SALES_TRADE_MCP_URL=http://127.0.0.1:5050/api/ai/mcp/sales/trade/
BMSPRO_CALLBACK_AMI_USER=<asterisk ami user>
BMSPRO_CALLBACK_AMI_SECRET=<asterisk ami password>

# ---------- Optional features ----------
BMSPRO_OWNER_VOICE_ENABLED=false
BMSPRO_OWNER_DEEPGRAM_ENABLED=false
BMSPRO_LIVE_LISTEN_ENABLED=false
BMSPRO_TRANSCRIPTS_ENABLED=false
```
