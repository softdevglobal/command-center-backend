# Schema snapshot (step 01)

**Status: from code, not yet confirmed against the database.** These findings come from the repos. The queries at the end have not been run yet. Until someone runs them on staging and pastes the results into "Database results", treat every table below as what the code expects, not what the database has.

Schema only. No row data.

## Sources read

| Source | What it gives |
|---|---|
| `command-center/supabase/migrations/202605*_sales_*.sql` (frontend repo) | The SQL that created every `sales_*` table, plus policies, triggers and functions. This is the only SQL for these tables in any repo. |
| `command-center/src/integrations/supabase/types.ts` | Generated types, last regenerated on 2026-06-02. It matches the migrations. It is older than `sophie_business_knowledge` and `ai_agent_activity_events`, so it does not list them. |
| `command-center-backend/src/types/sales-*.types.ts` and `src/services/shared/*sales*` | What the backend reads and writes. |
| `command-center-backend/scripts/add-sophie-business-knowledge.sql` | The knowledge table. |
| `command-center-backend/src/routes/ai/ai-agent-activity.routes.ts` | The AI activity table. No SQL for it exists in any repo. |

## Id and key conventions

- `tenant_id`, `agent_id` and most `sales_*` ids are **TEXT**, not uuid. Default ids carry a prefix: `'sales-workshop-' || gen_random_uuid()`, `'sales-lead-' || ...`, and so on.
- `sales_lead_interactions.id`, `sophie_business_knowledge.id` and `ai_agent_activity_events.id` are **uuid**.
- `tenant_id` references `public.tenants(id)` with `on delete cascade`. `agent_id` references `public.agents(id)`.
- New tables in steps 02 and 05 should use TEXT for `tenant_id`, `agent_id` and any `lead_id` that points at a `sales_*` row.

## Sales tables

There are **nine** `sales_*` tables. The backend only uses three of them. The other six belong to a separate lead pipeline that the frontend reads and writes **directly through Supabase**, with row level security, not through the backend.

### Used by the backend

#### `sales_suburb_workshops`
| Column | Type | Null | Default |
|---|---|---|---|
| id | text | no | `'sales-workshop-' \|\| gen_random_uuid()` |
| tenant_id | text | no | references `tenants(id)` on delete cascade |
| suburb | text | no | `''` |
| suburb_normalized | text | generated | `lower(trim(suburb))` stored |
| workshop_name | text | no | `''` |
| phone_number | text | no | `''` |
| owner_name | text | no | `''` |
| owner_email | text | no | `''` |
| location | text | no | `''` |
| website | text | no | `''` |
| created_at | timestamptz | no | `now()` |
| updated_at | timestamptz | no | `now()`, set by trigger `sales_suburb_workshops_touch_trg` |

- Check `sales_suburb_workshops_suburb_nonempty`: `length(trim(suburb)) > 0`.
- The unique key on `(tenant_id, suburb_normalized)` was dropped by later migrations. Several workshops can share a suburb.
- Indexes: `sales_suburb_workshops_tenant_idx (tenant_id)`, `sales_suburb_workshops_tenant_suburb_norm_idx (tenant_id, suburb_normalized)`.
- RLS on. Policies: staff select, agent select (suburbs assigned to them), staff insert, update and delete.
- Backend type matches.

#### `sales_agent_suburb_assignments`
| Column | Type | Null | Default |
|---|---|---|---|
| id | text | no | `'sales-suburb-' \|\| gen_random_uuid()` |
| tenant_id | text | no | references `tenants(id)` on delete cascade |
| agent_id | text | no | references `agents(id)` on delete cascade |
| suburb | text | no | `''` |
| created_at | timestamptz | no | `now()` |

- Unique `(tenant_id, agent_id, suburb)`.
- Index `sales_suburb_assignment_tenant_idx (tenant_id)`.
- RLS on. Policies `sales_suburb_select` and `sales_suburb_write`.
- Backend type matches.

#### `sales_suburb_workshop_agent_contact` (singular name)
| Column | Type | Null | Default |
|---|---|---|---|
| id | text | no | `'sales-ws-contact-' \|\| gen_random_uuid()` |
| tenant_id | text | no | references `tenants(id)` on delete cascade |
| workshop_id | text | no | references `sales_suburb_workshops(id)` on delete cascade |
| agent_id | text | **no** | references `agents(id)` on delete cascade |
| first_called_at | timestamptz | yes | |
| follow_up_at | timestamptz | yes | added 2026-05-13 |
| call_status | text | yes | added 2026-05-14 |
| remarks | text | no | `''` |
| created_at | timestamptz | no | `now()` |
| updated_at | timestamptz | no | `now()`, set by trigger `sales_ws_contact_touch_trg` |

- Unique `(workshop_id, agent_id)`.
- Check on `call_status`: `call_status is null or call_status in ('confirmed', 'rejected')`.
- Indexes: `sales_ws_contact_tenant_idx`, `sales_ws_contact_agent_idx`, `sales_ws_contact_follow_up_idx`.
- RLS on. An agent can select, insert and update only their own rows, and only for workshops in their suburbs. Grant: select, insert and update to `authenticated`.
- Functions: `mark_sales_suburb_workshop_called`, `update_sales_suburb_workshop_remarks`, `set_sales_suburb_workshop_follow_up` and `set_sales_suburb_workshop_call_status`. Each one resolves the agent from `auth.uid()`.
- Backend type matches, with one caveat: it types `call_status` as any string, but the database only accepts `confirmed`, `rejected` or null.

### Lead pipeline, used directly by the frontend

`sales_leads` already has a pipeline. It has a `journey_stage` column, a do-not-call flag and follow-up dates. Step 05 needs to take this into account (see "Open questions").

#### `sales_leads`
| Column | Type | Null | Default |
|---|---|---|---|
| id | text | no | `'sales-lead-' \|\| gen_random_uuid()` |
| tenant_id | text | no | references `tenants(id)` on delete cascade |
| campaign_id | text | yes | references `sales_campaigns(id)` on delete set null |
| display_name | text | no | `''` |
| phone | text | no | `''` |
| email | text | yes | |
| suburb | text | no | `''` (empty is allowed) |
| do_not_call | boolean | no | `false` |
| assigned_agent_id | text | yes | references `agents(id)` on delete set null |
| journey_stage | enum `lead_journey_stage` | no | `'assigned'` |
| follow_up_at | timestamptz | yes | |
| notes | text | no | `''` |
| customer_response_summary | text | no | `''` |
| first_called_at | timestamptz | yes | |
| last_contacted_at | timestamptz | yes | |
| created_at, updated_at | timestamptz | no | `now()`, with an update trigger |

- `lead_journey_stage` is `assigned`, `called`, `answered`, `interested`, `trial_offered`, `trial_started`, `site_visit_booked` or `converted`.
- Triggers:
  - `sales_leads_prevent_dnc_assignment_trg` stops a do-not-call lead being assigned.
  - `sales_leads_agent_update_guard_trg` stops agents changing assignment, tenant, campaign or do-not-call. They can only claim an unassigned lead in their own suburbs.
- Indexes on `tenant_id`, `campaign_id` and `assigned_agent_id`.

#### `sales_lead_interactions`
- Columns:
  - `id` uuid
  - `lead_id` text, references `sales_leads` on delete cascade
  - `tenant_id` text
  - `agent_id` text, nullable
  - `outcome` enum `lead_call_outcome`, not null
  - `notes` text
  - `customer_response` text
  - `created_at`
- `lead_call_outcome` is `no_answer`, `answered_short`, `not_interested`, `interested`, `trial_offered`, `trial_started`, `site_visit_booked`, `call_back_later` or `converted`.
- Indexes on `lead_id` and `tenant_id`.

#### `sales_campaigns`
- Columns: `id` text, `tenant_id` text, `name` text, `is_active` boolean (default true), `created_at`, `updated_at`.
- Index on `tenant_id`.

#### `sales_trials`
- Columns:
  - `id` text
  - `tenant_id` text
  - `lead_id` text, **unique**, references `sales_leads`
  - `agent_id` text, nullable
  - `status` text, default `'active'`, no check
  - `started_at`
  - `created_at`

#### `sales_site_visits`
- Columns:
  - `id` text
  - `tenant_id` text
  - `lead_id` text, references `sales_leads`
  - `agent_id` text, nullable
  - `status` text, default `'scheduled'`, no check
  - `booked_at`
  - `created_at`

#### `sales_commission_events`
- Columns:
  - `id` text
  - `tenant_id` text
  - `lead_id` text, references `sales_leads`
  - `agent_id` text, nullable
  - `status` text, default `'Pending Review'`, no check
  - `created_at`

**Rules for all six tables:**
- RLS is on.
- Staff (super-admin, or the tenant's client-admin or supervisor through `sales_tenant_staff_access`) have full access.
- An agent sees leads assigned to them or in their suburbs, and can add interactions, trials, visits and commission events for those leads.
- Functions: `apply_sales_lead_outcome`, `mark_sales_lead_called`, `sales_lead_in_agent_suburb_patch`, `get_agent_id_for_auth` and `lead_journey_stage_rank`.

## Other tables the steps touch

### `sophie_business_knowledge` (from `scripts/add-sophie-business-knowledge.sql`)
| Column | Type | Null | Default |
|---|---|---|---|
| id | uuid | no | `gen_random_uuid()` |
| scope | text | no | |
| product | text | no | `'all'` |
| business_name | text | no | `''` |
| business_key | text | no | `''` |
| title | text | no | |
| content | text | no | |
| published | boolean | no | `false` |
| updated_by | uuid | yes | references `auth.users(id)` on delete set null |
| updated_at | timestamptz | no | `now()` |
| search_document | tsvector | generated | title weighted A, content weighted B |

Checks:
- `sophie_business_knowledge_scope_consistency_check`
- `sophie_business_knowledge_scope_allowed_check`: scope is `bms_pros` or `business`.
- `sophie_business_knowledge_product_check`: product is `all`, `black` or `trade`. **`pink` is not allowed yet.** Step 02 fixes this.
- `sophie_business_knowledge_title_check`: 3 to 200 characters.
- `sophie_business_knowledge_content_check`: 3 to 12,000 characters.

Indexes: `sophie_business_knowledge_search_idx` (gin) and `sophie_business_knowledge_scope_idx` (partial, where published).

RLS on. Revoked from `anon` and `authenticated`. Granted to `service_role`.

### `ai_agent_activity_events` (the step file calls it `ai_agent_activity`)
- **The real name is `ai_agent_activity_events`.** No SQL for it exists in any repo, so its constraints are unknown until the queries run.
- Columns the route writes:
  - `id` (uuid, upsert key)
  - `call_id`, `event_type`, `mode`, `brand`, `did`
  - `business_name`, `branch_name`, `model`, `tool_name`, `status`
  - `duration_ms`, `input_bytes`, `output_bytes`
  - `usage` (json)
  - `occurred_at`
- The route's zod schema limits these fields:
  - `mode` to `receptionist`, `trade` or `onboarding`.
  - `brand` to `black`, `trade` or `onboarding`.
  - `event_type` to `call_started`, `call_answered`, `call_ended`, `mcp_tool` or `usage_updated`.
- Step 08 adds `sales` to `mode`. The queries below show whether the database also has a check on `mode` or `brand`. If it does, step 08 needs SQL as well as code.

### `did_mappings`
- Columns: `did` (key), `tenant_id` (references `tenants`), `queue_id` (references `queues`), `label`, `branch_id`, `branch_name`, `owner_id`, `workshop_name`.
- The backend types `branch_id`, `branch_name`, `owner_id` and `workshop_name` as nullable. The frontend's generated types say they are not null. The column query settles it.

## Notes the step asked for

### `call_status` values
The step file says `call_status` is free text. **It is not.** The database check only allows `confirmed`, `rejected` or null, and the agent screen only offers those two. The query below lists the values actually stored and how many rows have each. It returns no lead data.

### Hardcoded tenant id
- `src/routes/supabase/sales-suburb-workshops.routes.ts:24` defines `SALES_WORKSHOP_TENANT_ID`.
- Line 274 uses it, so `POST /api/sales-suburb-workshops` always writes that tenant and ignores the `tenantId` in the body.
- `README.md:1456` documents it.
- No other copy exists in the backend or the frontend.
- PATCH still accepts a `tenantId` from a super admin.

### Who can read and write the sales data today
The backend uses the **service-role key**, so row level security does not apply to it. Its access checks are in the route code. Every sales route runs `attachSupabaseUser` first, which needs a signed-in Supabase user.

- "Super admin" means a role that `roleMayRegisterAgents` accepts: `SUPABASE_SUPER_ADMIN_ROLE`, or `super_admin`, `super-admin`, `superadmin` or `admin`.
- "Agent" means the `agent` role plus an `agents` row whose `user_id` is that user.

| Route | Read | Create | Update | Delete |
|---|---|---|---|---|
| `/api/sales-suburb-workshops` | Super admin: all. Agent: workshops in their assigned suburbs. | Super admin, or an agent for an assigned suburb. The tenant is forced to the hardcoded id. | Super admin | Super admin |
| `/api/sales-agent-suburb-assignments` | Super admin: all. Agent: their own. | Super admin | Super admin | Super admin |
| `/api/sales-suburb-workshop-agent-contacts` | Super admin: all. Agent: their own contacts. | Super admin (any agent), or an agent for themselves on an assigned workshop. | Super admin: any field. Agent: status, dates and remarks on their own rows. | Super admin |

**Direct Supabase access, from the frontend with the user's token and RLS:**
- `sales_leads` and the five tables with it are read and written this way by `src/services/salesWorkspaceApi.ts`, along with the `apply_sales_lead_outcome` and `mark_sales_lead_called` functions.
- The contact functions are also granted to `authenticated`.
- So a signed-in tenant client-admin or supervisor can write sales data without going through the backend.

## Open questions for later steps

1. **The AI cannot store a call on the contact table.** `sales_suburb_workshop_agent_contact.agent_id` is not null, references `agents(id)` and is part of the unique key. That is the step 05 "stop and report" case. Options for a person to choose from:
   - Make `agent_id` nullable and add `actor_type`.
   - Create a real `agents` row for the AI.
   - Store AI outcomes only in the new `sales_stage_events` and `sales_tasks` tables.
2. **Callers without a suburb.** `sales_suburb_workshops.suburb` must not be empty, so an inbound caller with no suburb cannot be stored as a workshop. `sales_leads.suburb` can be empty, but `sales_leads` needs a `tenant_id`, just like the workshops.
3. **Two pipelines.** Step 05 puts a new `stage` on `sales_suburb_workshops`, but `sales_leads.journey_stage` already exists, along with trials, site visits and do-not-call. Before step 05, decide which table is "the lead" that `lead_id` points to.
4. **The `sales` mode in the activity table.** Depends on the `ai_agent_activity_events` constraints, which the queries will show.
5. **pgvector.** Depends on whether the `vector` extension is available, which the queries will show.

## Queries to run (read only)

Run these in the Supabase SQL editor on **staging first**. They only read the catalogue, apart from query 6, which returns counts per status and no lead data. Paste the results into "Database results" below.

```sql
-- 1. Columns
select table_name, column_name, data_type, udt_name, is_nullable, column_default, is_generated
from information_schema.columns
where table_schema = 'public'
  and (table_name like 'sales\_%' or table_name in ('sophie_business_knowledge', 'did_mappings', 'ai_agent_activity_events', 'tenants', 'agents'))
order by table_name, ordinal_position;

-- 2. Constraints
select c.relname as table_name, k.conname, pg_get_constraintdef(k.oid) as definition
from pg_constraint k
join pg_class c on c.oid = k.conrelid
where k.connamespace = 'public'::regnamespace
  and (c.relname like 'sales\_%' or c.relname in ('sophie_business_knowledge', 'did_mappings', 'ai_agent_activity_events'))
order by 1, 2;

-- 3. Indexes
select tablename, indexname, indexdef
from pg_indexes
where schemaname = 'public'
  and (tablename like 'sales\_%' or tablename in ('sophie_business_knowledge', 'did_mappings', 'ai_agent_activity_events'))
order by 1, 2;

-- 4. Policies
select tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public'
  and (tablename like 'sales\_%' or tablename in ('sophie_business_knowledge', 'did_mappings', 'ai_agent_activity_events'))
order by 1, 2;

-- 5. Extensions, and whether pgvector can be enabled
select extname, extversion from pg_extension order by 1;
select name, default_version, installed_version from pg_available_extensions where name = 'vector';

-- 6. call_status values in use (counts only)
select call_status, count(*) from public.sales_suburb_workshop_agent_contact group by 1 order by 1;

-- 7. Enum values
select t.typname, e.enumlabel
from pg_type t join pg_enum e on e.enumtypid = t.oid
where t.typname in ('lead_journey_stage', 'lead_call_outcome', 'app_role')
order by 1, e.enumsortorder;

-- 8. Table grants
select table_name, grantee, string_agg(privilege_type, ', ' order by privilege_type) as privileges
from information_schema.role_table_grants
where table_schema = 'public'
  and (table_name like 'sales\_%' or table_name in ('sophie_business_knowledge', 'ai_agent_activity_events'))
  and grantee in ('anon', 'authenticated', 'service_role')
group by 1, 2 order by 1, 2;
```

## Database results

_Not run yet. Paste the output of each query here, then check it against the tables above. If a table is missing or its columns differ, stop and report before step 02._
