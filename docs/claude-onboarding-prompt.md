# Claude Onboarding Prompt: Command Center & BMS Black

Paste the prompt below as the first message in a new Claude session. Open both workspaces
(`command-center-backend` and `bmspro-black-adminpanel`) first. Claude will explore the code and
report back before it changes anything.

The prompt lists env variable names only. It has no keys or secret values.

## The prompt

```text
You are joining an existing software project as a senior full-stack engineer. Before you write
or change any code, read this introduction, then explore the code to confirm it. Where this
text and the code disagree, the code is right; tell me about the difference.

========================================================================
1. THE BIG PICTURE
========================================================================
The company (SoftDevGlobal) builds "BMS Pro", a family of business-management SaaS products for
Australian businesses. There are three "colour" brands. Each brand has its own Firebase project:

  - BMS BLACK  -> automotive workshops / mechanics. Firebase project "bmspro-black".
                  Production URL: https://black.bmspros.com.au
                  Bookings are drop-off requests that workshop staff must approve.
  - BMS BLUE   -> also called "BMS Trade" (trades businesses). Firebase project "bmspro-blue".
                  Bookings are inspection requests with morning/afternoon session preferences.
  - BMS PINK   -> salon-style business (branches, services, staff per service, bookings).
                  Firebase project "bmspro-pink". No AI integration for Pink yet.

There is also a COMMAND CENTER: a call-centre operations app. Human call-centre agents (and,
more and more, an AI phone receptionist) answer calls for these businesses. They look up
customers, create and reschedule bookings, chat with business owners, send SMS, and track
their own attendance and shifts.

There are two repositories (workspaces) open:

  A) command-center-backend   (Node/Express API for the Command Center)
  B) bmspro-black-adminpanel  (Next.js admin panel + API for the BMS Black product)

How they connect:

  Command Center UI --(Supabase access_token)--> command-center-backend
  command-center-backend --(stored Firebase Black idToken)--> BMS Black API
        (this is bmspro-black-adminpanel's /api/call-center/* routes)
  command-center-backend --(Firebase Blue token)--> BMS Blue/Trade API (BLUE_API_BASE_URL)
  command-center-backend --(Firebase Pink token)--> BMS Pink API (PINK_API_BASE_URL)

Key design idea: the Command Center frontend only ever sends ONE token, the Supabase
access_token. The backend signs the same user into Firebase Black/Pink/Blue behind the scenes,
stores those Firebase idTokens on the server keyed by the Supabase user id, and attaches the
right one when it proxies a request to a brand's API.

========================================================================
2. WORKSPACE A: command-center-backend
========================================================================
Stack: Node.js (ESM, "type": "module"), TypeScript, Express 5, @supabase/supabase-js,
firebase-admin (three named apps: "black", "pink", "blue"), ws (WebSocket), zod, helmet, cors,
morgan, multer, jsonwebtoken, bcryptjs, @modelcontextprotocol/sdk (MCP servers for the AI agent).

Scripts:
  npm run dev        -> tsx watch src/server.ts
  npm run build      -> tsc (output in dist/)
  npm start          -> node dist/server.js
  npm run test:ai    -> node --test for the AI and Trade test files in tests/
  npm run check:trade -- <DID digits>  -> read-only check of Trade MCP readiness

What it does (three roles):
  1. Identity bridge: Supabase login, plus silent Firebase Black/Pink/Blue login. There is a
     4-hour session, with auto-refresh for Supabase and Firebase tokens.
  2. System of record: owns operational tables in Supabase Postgres: agents, user_roles, calls,
     attendance, leave requests, shift schedules, SMS, system audit logs, DID mappings,
     internal agent chat, sales suburb/workshop data, AI agent activity, onboarding, "Sophie"
     mail agent tables.
  3. Authenticated proxy: forwards workshop/booking/catalog/chat requests to the BMS Black,
     Pink and Blue APIs.

Folder layout (src/):
  server.ts, app.ts            entry, env bootstrap, startup DB status banner, global middleware
  env-bootstrap.ts, dotenv-quiet-preflight.ts
  config/                      black-api, blue-api, pink-api, cors, textbee, setup-secret,
                               supabase-app-role (super-admin role rules)
  db/firebase/                 firebase.black/.blue/.pink.ts (cached named Admin apps), helpers
  db/supabase/                 supabase client factory (uses ws transport)
  middleware/                  supabase-auth.middleware (validates Bearer, auto-refresh),
                               super-admin-or-setup.middleware
  routes/index.ts              mounts every route group under /api
  routes/supabase/*            Supabase-backed features (calls, attendance, leave, shifts, ...)
  routes/bms_black/*           proxy to BMS Black (bookings, branches, services, chat,
                               notifications, agent activity) plus black-proxy.helpers.ts
  routes/bms_blue/*            proxy to BMS Blue/Trade (bookings, catalog, activity, chat)
  routes/bms_pink/*            proxy to BMS Pink (bookings, catalog, activity, chat)
  routes/firebase/*            requests, businesses, invoices read from Firestore
  routes/ai/*                  AI voice agent: MCP servers (/ai/mcp/black, /ai/mcp/trade,
                               /ai/mcp/route, /ai/mcp/onboarding, /ai/mcp/onboarding-call),
                               mock voice, OpenAI live, AI agent admin, AI agent activity
  routes/auth, agents, super-admin, sms, sophie-mail
  services/                    business logic. services/shared/*.pipeline.ts is a thin
                               "Supabase env gate + delegate" layer over supabase-*.service.ts.
                               services/auth/* handles login, refresh and the Firebase login
                               stores. services/bms_black|bms_blue|bms_pink/* hold the proxy
                               services. services/ai/* holds the AI receptionist (brand adapters,
                               front-office booking, voice route, provisioning, onboarding,
                               Sophie).
  realtime/sms-events.ts       SMS WebSocket server
  types/                       DTO and row types (used instead of a models/ folder)

Main API groups (all under /api): /auth, /super-admin, /agents, /calls, /dashboard,
/agent-chat, /sms, /agent-attendance, /agent-leave-requests, /agent-shift-schedules,
/sales-*, /did-mappings, /system-audit-logs, /call-center, /bms-black/*, /bms-blue/*,
/bms-pink/*, /requests, /businesses, /invoices, /ai/*, /onboarding, /health/db.

AI receptionist: a phone call comes in on a DID (the number the caller dialled). The DID
mapping (Supabase did_mappings table) decides the tenant, brand and branch. The server
resolves the tenant; the model never chooses it. The AI calls MCP tools (list services,
check availability, create booking, and so on) and the backend runs them through the brand
adapter. If a DID's queue name/id/type contains "blue", the call goes to Trade. Feature flags
control all of this: AI_FEATURE_ENABLED, AI_MCP_ENABLED, AI_MCP_TRADE_ENABLED,
AI_MCP_TRADE_REQUESTS_ENABLED (Trade writes), AI_MCP_BOOKINGS_ENABLED, AI_VOICE_PROVIDER
(e.g. yeastar). Yeastar is the phone system (PBX).

Docs to read first (in this order):
  README.md                         full backend explanation: auth, 4-hour session, proxy,
                                    every endpoint, tables, request lifecycle
  ai.md                             AI voice agent architecture and known defects
  ai-agent-setup-guide.md, ai-errors-and-improvements.md
  docs/trade-booking-auth.md        protected Trade booking flow (Blue)
  docs/ai-staff-assignment-stage-one.md
  "# Command Center Security Remediation - Developer Handoff.txt"
  scripts/*.sql                     Supabase migrations / RLS lockdown

Env variable groups (names only): SUPABASE_URL / _ANON_KEY / _SERVICE_ROLE_KEY /
_SUPER_ADMIN_ROLE; FIREBASE_{BLACK,PINK,BLUE}_{PROJECT_ID,CLIENT_EMAIL,PRIVATE_KEY,WEB_API_KEY};
BLACK_API_BASE_URL, BLUE_API_BASE_URL, PINK_API_BASE_URL; TEXTBEE_* (SMS); AI_*;
SETUP_SECRET_KEY; JWT_*; SMTP_*; TWILIO_*.

Current git branch: bms-blue-integration-sri. It adds BMS Blue call-centre integration;
Trade bookings now use BLUE_API_BASE_URL (TRADE_API_BASE_URL was removed).

========================================================================
3. WORKSPACE B: bmspro-black-adminpanel
========================================================================
This is the BMS BLACK product: the web admin panel that workshop owners and staff use, plus
the server API that the Command Center backend and the mobile app call.

Stack: Next.js 16 (App Router, run with --webpack), React 19, TypeScript, Tailwind CSS 4,
Firebase client SDK + firebase-admin (Firestore, Auth, Storage, FCM push), Stripe
(subscriptions and SMS packages), ZeptoMail (transactional email), TextBee (SMS), pdfkit,
pdf-lib, puppeteer-core and @sparticuz/chromium (PDF generation), Google Maps, reCAPTCHA,
Yeastar (phone), dnd-kit, date-fns-tz.

Scripts: npm run dev | build | start | lint   (dev:clean clears .next first)

Roles in the code: super_admin, workshop_owner, branch_admin, staff, call_center_admin,
call_center_agent (also customer accounts for the public booking portal).
Multi-tenant: a "workshop" = the owner's Firebase UID (ownerUid). Most data is scoped by it.

Main Firestore collections: users, bookings, customers, branches, services, staff_check_ins,
conversations, bookingActivities, auditLogs, superAdminAuditLogs, subscription_plans,
estimates, cc_direct_chats, notifications, leave_requests, bookingRequests,
call_center_agents/{uid}. Security rules: firestore.rules, firestore.indexes.json.

Folder layout:
  app/                 pages: dashboard, bookings (pending / confirmed / completed /
                       cancelled / awaiting-staff / staff-rejected / service-reminder),
                       branches, services, staff (attendance, leave, timesheets), customers,
                       invoices, quotations, estimates, items, sms, sms-packages, billing,
                       subscription, tenants, audit-logs, super-admin-audit-logs,
                       agent-activities, greeting-messages, custom-messages, settings,
                       setup, login, signup, book-now/[slug] (public customer booking portal)
  app/api/             Next.js route handlers:
     call-center/*     the "BMS Black API" that command-center-backend proxies to. Auth is a
                       Firebase ID token in "Authorization: Bearer"; the tenant comes from
                       ?ownerUid= or the X-Tenant-Id header. Covers auth, did-lookup,
                       workshops, branches, services, customers, bookings (availability,
                       create, confirm, cancel, complete, reschedule, additional-issues),
                       chats, customer-notifications, agent-activities (+ recordings),
                       call-logs, webhooks, public/health, public/request-data (the
                       machine-readable contract).
     bookings/*, book-now/*, invoices, quotations, stripe/*, billing/*, sms*,
     support-chat/*, chats/cc/*, staff/*, notifications/*, cron/* (service reminders,
     suspend overdue), yeastar/*, setup/create-super-admin, ...
  components/          UI (Sidebar, AuthGuard, booking components, document pages, ...)
  lib/                 shared logic: firebase.ts / firebaseAdmin.ts, callCenterAuth.ts and
                       other callCenter*.ts helpers, bookings.ts, branches.ts, services.ts,
                       supportChat*, smsService.ts, stripe/, serviceReminders/, yeastar/,
                       pdfService.ts, rateLimiter*, securityMiddleware.ts, auditLog*.ts
  middleware.ts        Content Security Policy and security headers
  scripts/             create-super-admin scripts and helpers

Docs to read first:
  CALL_CENTER_API.md                   the contract the Command Center relies on
  docs/CALL_CENTER_AGENT_API.md, docs/CALL_CENTER_CHAT_API.md
  docs/QUOTATION_INVOICE_PDF.md, docs/sms-packages/, subscription/readme/README.md
  postman/                             request collections

Env groups (names only): NEXT_PUBLIC_FIREBASE_*, FIREBASE_PROJECT_ID / CLIENT_EMAIL /
PRIVATE_KEY, STRIPE_*, ZEPTOMAIL_*, TEXTBEE_*, RECAPTCHA_SECRET_KEY, CRON_SECRET,
SETUP_SECRET_KEY, NEXT_PUBLIC_GOOGLE_MAPS_API_KEY, BOOKING_ENGINE_URL, NEXT_PUBLIC_APP_URL.

========================================================================
4. RULES WHEN WORKING ON THIS CODE
========================================================================
- Never print, commit or copy secrets from .env / .env.local.
- Never mix Firebase projects: a Black token or key must never be used for Blue or Pink,
  and the reverse.
- Tenant/owner/branch scope is always decided on the server (from auth or the DID), never
  from free client input or AI model output.
- Changes to the call-center API in the admin panel are a contract change for
  command-center-backend. Check both sides and update CALL_CENTER_API.md.
- Follow existing patterns: route -> service -> (pipeline) -> DB/proxy in the backend;
  App Router route handlers + lib/ helpers in the admin panel.
- Ask before running anything that writes to production Firebase/Supabase, sends real
  SMS/email, or charges Stripe.
- Don't commit or push unless I ask.

========================================================================
5. YOUR FIRST TASK
========================================================================
Do not change any code yet. Explore both workspaces and reply with:
  1. A short summary, in your own words, of what each project does and how they talk to
     each other (include one end-to-end example: an agent creates a booking for a Black
     workshop, from the Command Center UI down to Firestore).
  2. The auth flow in each project (Supabase -> Firebase bridge; Firebase Bearer + ownerUid).
  3. Anything in this introduction that the code contradicts.
  4. Questions you have, and the risky areas you noticed.
Then wait for my next instruction.
```
