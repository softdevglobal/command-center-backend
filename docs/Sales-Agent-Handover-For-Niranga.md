# Sales Agent: what Sri built, and what connects to your screens

**For:** Niranga. **From:** Sri. **Written:** 30 December 2026.

## 1. Read this first

- The work is on branch `sales-agent-fixes` in `command-center-backend` and `bmspro-voice-bridge`. It is committed and pushed. Pull that branch before you start.
- Automated tests pass. Nothing has been tried against a real database, a real call or a real text.
- Two SQL scripts must be run before the offers and costs features work (section 8).

## 2. What connects to your tasks

| Your task | What you get from the engine | What the engine needs from you |
|---|---|---|
| G02 Lead view | The confirmed need, saved on the lead | A lead brief API that returns it |
| G03-B Question editor | Discovery rules in voice, switched off | A published policy with a version |
| G04 Fact cards | Nothing new | A published fact set with a version |
| G05 Demos | The confirmed need, demo records | The need-to-demo mapping |
| G07-B Offer screen | The server check | Rows in `sales_offers` |
| G10-B Funnel view | `GET /funnel-events` | Nothing |
| G11 Training Centre | `GET /exceptions`, `GET /tasks` | Published versions for each call to use |
| G12-B Cost view and pause | `GET /costs`, pause and stop APIs | Labels for new codes |

## 3. How to call the APIs

All paths below start with `/api/sales/trade`.

- They accept a **Trade super admin's Firebase token** only. The Trade admin panel already forwards it through its `app/api/sales/*` routes, so add a proxy route there for each new path.
- **If a screen goes in the Command Center frontend, these APIs will not accept its sign-in.** We need to agree how to handle that before you build there.
- Errors return `{ "error": "...", "code": "..." }`.
- The Trade panel forwards only listed paths. Add `funnel-events` and `costs` to `app/api/sales/pilot/[...path]/route.ts`, `exceptions` to `app/api/sales/agent/[...path]/route.ts`, and `consents` to `app/api/sales/leads/[[...path]]/route.ts`.
- The call script APIs are different: they are at `/api/super-admin/sales-call-scripts` and take a Command Center super admin sign-in.

## 4. Lead view and demos (G02, G05)

When a prospect describes a problem on a call, it is saved on the lead record in `qualification.need`:

```json
{
  "need_id": "need_001",
  "status": "CONFIRMED",
  "source": "call",
  "conversation_id": "conv_001",
  "timestamp": "2026-01-15T10:00:00Z",
  "confirmed_by": "prospect",
  "pain": "Misses calls while on jobs",
  "approved_demo_id": null
}
```

- `status` is `CONFIRMED`, `INFERRED`, `UNKNOWN` or `DISPUTED`. Show a confirmed need differently from the others.
- `confirmed_by` is null unless the status is `CONFIRMED`.
- `approved_demo_id` is always null today. Filling it is part of your G05.
- **No current API returns this.** The lead list and timeline do not include it, so your lead brief API needs to read it.
- Discovery is off until Sathi approves DISCOVERY-V1, so real calls will not create needs yet. Use sample data.

## 5. Offer screen (G07-B)

Your screen creates and approves offers. Put your backend code in new files and write to this table:

| Column in `sales_offers` | Meaning | Rule |
|---|---|---|
| `tenant_id` | The Sales tenant (`AI_SALES_TENANT_ID`) | Set by the server, never the screen |
| `offer_id` | Your ID for the offer | 1 to 80 characters |
| `description` | The exact words Tinara may say | 1 to 300 characters |
| `eligibility` | Who can get it | Only `new_business` today |
| `use_limit` | Total number of times it may be used | 0 or more. This is `limit` in the shared format |
| `expires_at` | Exact end time | Required |
| `approved` | Whether it may be used | Default false |
| `approved_by`, `approved_at` | Who approved it and when | Fill both when approving |

- Only the commercial owner may approve. The engine checks `approved`, but **not who set it**, so your API must enforce that.
- One lead can hold one offer. Offers cannot be combined.
- Accepted offers are in `sales_offer_redemptions` (`lead_id`, `offer_id`, `accepted_at`). Showing use counts is useful.
- Accepting an offer **does not change billing**. Staff get a task to apply it.
- `new_business` means the lead is not in trial, paid or active.

**Please agree:** the shared offer format had no `tenant_id` or `description`. Sri added both, and reads `limit` as total uses.

## 6. Funnel view (G10-B)

`GET /funnel-events?from=<ISO time>&to=<ISO time>` (default: last 30 days)

```json
{
  "events": [
    { "event_id": "…", "stage": "reached", "tenant_id": "…", "lead_id": "…", "timestamp": "2026-12-07T00:00:00Z" }
  ],
  "truncated": false
}
```

**Count unique `lead_id` values per stage, not events.** A lead can have several events for one stage. If `truncated` is true, ask for a shorter period.

| `stage` | Means |
|---|---|
| `eligible` | A call to the lead was approved (Sri's definition, please confirm) |
| `reached` | A saved call result, not voicemail, wrong person or gatekeeper |
| `demo_offered` | A demo link confirmed as sent. A voice-only offer is not counted |
| `demo_completed` | The demo reported its task completed |
| `qualified`, `demo_booked`, `trial`, `paid`, `active` | The lead moved to that stage |

## 7. Cost view and pause (G12-B)

`GET /costs?from=<ISO time>&to=<ISO time>` (default: last 30 days)

```json
{
  "currency": "AUD",
  "records": [
    { "action_id": "dial:…", "model_cost": 0.28, "voice_cost": 0.6, "phone_cost": 0.2, "retries": 0, "error": null, "type": "dial", "delivery": "answered", "created_at": "…" }
  ],
  "knownTotal": 1.08,
  "unknownCosts": 0
}
```

- A cost of **null means unknown**, not zero. Show it as unknown.
- `knownTotal` is a minimum while `unknownCosts` is above 0.

| Pause and stops | Request |
|---|---|
| Read the pause state | `GET /settings` |
| Pause or resume | `POST /settings/pause` with `{ "paused": true }` |
| List stops | `GET /stops` |
| Clear a stop | `POST /stops/:stopId/clear` with `{ "reason": "at least 10 characters" }` |

- Resuming returns 409 `STOP_OPEN` while a stop is open. Clearing a stop does not resume, so these are two steps.
- **Add labels for three new stop codes:** `opt_out_rate`, `unknown_results`, `over_budget` (in the Trade panel, `components/sales/pilot-controls-panel.tsx`).

## 8. Staff lists and records (G11)

- `GET /exceptions`: failed, unknown and cancelled actions.
- `GET /tasks`: staff tasks. `POST /tasks/:taskId/done` completes one.

New tasks can appear for: an offer refused or to apply, a late billing event, a text reply, a callback that could not be made, and a price to confirm.

**If you build a script or call-notes editor:** warn the person when the text has a dollar amount or offer wording. The engine leaves that text out of the call without telling them.

New activity names that may need labels: `offer.checked`, `offer.refused`, `offer.accepted`, `offer.unconfirmed`, `product_event.held`, `contact.replied`.

**Database scripts** (Supabase SQL editor, in `command-center-backend/scripts`):

1. `engine_add-sales-offers.sql`
2. `engine_add-sales-costs.sql` (after `add-sales-pilot-controls.sql`)

Name your own scripts with `screens_`.

## 9. What Sri still needs from you

1. **G04:** a version for the published fact set.
2. **G03-B:** a version for the published discovery policy. Each call should record both (G10-A step 3).
3. **G07-B:** agreement on the offer columns in section 5, and who the commercial owner is.
4. **Screens:** which app each screen goes in (see section 3).

## 10. Not finished on Sri's side

- **G06:** quotes are now off until `AI_SALES_QUOTES_ENABLED=true` is set, after Sathi approves the price list.
- **G08:** email replies do not cancel follow-ups. Text replies do.
- **G01:** requested callbacks now follow calling hours. This reverses an earlier rule and needs confirmation.
- **QA tests:** none has been checked against the R03 test definitions.
