# 01. Schema discovery (read only)

**Goal:** record the real database schema before anything changes it. No SQL for the `sales_*` tables is in the repo.

**Repo:** command-center-backend

## Read first
- `src/types/sales-suburb-workshop.types.ts`
- `src/types/sales-agent-suburb-assignment.types.ts`
- `src/types/sales-suburb-workshop-agent-contact.types.ts`
- `src/services/shared/*sales*`
- `src/routes/supabase/sales-*.routes.ts`
- `scripts/add-sophie-business-knowledge.sql`

## Do
1. Write these read-only queries for a human to run in the Supabase SQL editor, or run them if you have approved read access to staging:

```sql
select table_name, column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and (table_name like 'sales_%' or table_name in ('sophie_business_knowledge','did_mappings','ai_agent_activity'))
order by table_name, ordinal_position;

select conrelid::regclass, conname, pg_get_constraintdef(oid)
from pg_constraint
where connamespace = 'public'::regnamespace
order by 1, 2;

select tablename, indexname, indexdef from pg_indexes where schemaname = 'public' order by 1, 2;
select tablename, policyname, roles, cmd from pg_policies where schemaname = 'public';
select extname from pg_extension;
```

2. Save the findings in `docs/sales-agent-steps/schema-snapshot.md`. Schema only, no row data.
3. Note:
   - The real name of the AI activity table (check `ai-agent-activity.routes.ts`) and any check constraint on `mode` or `brand`.
   - The distinct values of `call_status`, which is free text.
   - Where `SALES_WORKSHOP_TENANT_ID` is hardcoded (`sales-suburb-workshops.routes.ts`) and in other files.
   - Who can read and write the sales routes today.

## Don't
- Change any table or code.
- Copy leads, phone numbers or emails into any file.

## Acceptance
- `schema-snapshot.md` lists every `sales_*` table with columns and constraints.

## Stop and report if
- A table in the types does not exist, or its columns differ from the types.
