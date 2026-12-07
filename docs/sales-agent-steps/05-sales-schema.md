# 05. Sales tables

**Goal:** turn the call lists into a pipeline without breaking the human agents' screens.

**Repo:** command-center-backend

## Read first
- `schema-snapshot.md` from step 01
- `src/services/shared/*sales*`

## Do
Create `scripts/add-sales-agent.sql`. Only add things; do not rename or drop.

| Change | Columns or rules |
|---|---|
| `sales_suburb_workshops` | `product` (`black`, `trade`, `pink`; existing rows `black`), `stage` (`screen`, `qualify`, `demo`, `trial`, `paid`, `active`, `lost`; default `screen`) |
| `sales_suburb_workshop_agent_contact` | `actor_type` (`human`, `ai`; default `human`) |
| `sales_stage_events` | id, tenant_id, lead_id, from_stage, to_stage, actor_type, actor_id, reason, created_at |
| `sales_contact_permissions` | id, tenant_id, lead_id, channel (`call`, `sms`, `email`), status (`granted`, `refused`, `unknown`), source, do_not_call_checked_at, updated_at |
| `sales_tasks` | id, tenant_id, lead_id, type (`follow_up`, `demo`, `handover`), due_at, status, attempts, lease_until, dedupe_key (unique), notes |
| `sales_events_inbox` | event_id (primary key), type, product, payload, received_at, processed_at |

Match the id types found in step 01. Index `stage`, `(status, due_at)` and `lead_id`.

## Don't
- Make `agent_id` optional or invent a fake human agent without asking. Report how AI outcomes can be stored under the current constraints and let the human choose.

## Acceptance
- The script runs twice on staging without errors.
- Existing `/api/sales-*` requests still work.
- `npm run build` and `npm run test:ai` pass.

## Stop and report if
- A required column on the contact table (such as `agent_id`) blocks AI-recorded calls.
- Leads without a suburb or workshop name cannot be stored, since inbound callers may have neither.
