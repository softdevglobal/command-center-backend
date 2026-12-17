-- Clears the test data from the Sales Agent and Super Agent tables, before going live.
--
-- Use it when these tables were set up on the live database for testing, and everything in them so far
-- is test data: test leads, call plans, follow-ups, product events, incidents, actions and their audit.
-- It keeps the tables, the Super RAG knowledge index (super_knowledge_chunks: real published knowledge)
-- and both settings rows (set back to not paused).
--
-- A person runs it in the Supabase SQL editor. Check the counts in step 1 first; never run it after real
-- leads or incidents have started arriving.

-- 1. What will be cleared. Every row here should be test data.
select 'sales_pipeline_leads' as table_name, count(*) from public.sales_pipeline_leads
union all select 'sales_outbound_call_plans', count(*) from public.sales_outbound_call_plans
union all select 'sales_stage_events', count(*) from public.sales_stage_events
union all select 'sales_call_outcomes', count(*) from public.sales_call_outcomes
union all select 'sales_lead_memory', count(*) from public.sales_lead_memory
union all select 'sales_contact_permissions', count(*) from public.sales_contact_permissions
union all select 'sales_suppressions', count(*) from public.sales_suppressions
union all select 'sales_tasks', count(*) from public.sales_tasks
union all select 'sales_events_inbox', count(*) from public.sales_events_inbox
union all select 'sales_audit_events', count(*) from public.sales_audit_events
union all select 'agent_link_events', count(*) from public.agent_link_events
union all select 'super_agent_incidents', count(*) from public.super_agent_incidents
union all select 'super_agent_actions', count(*) from public.super_agent_actions
union all select 'super_agent_audit_log', count(*) from public.super_agent_audit_log;

-- 2. Clear them. No CASCADE: if any other table points at these, this stops instead of clearing it too.
begin;
truncate table
  public.sales_lead_memory, public.sales_outbound_call_plans, public.sales_stage_events, public.sales_call_outcomes, public.sales_contact_permissions,
  public.sales_suppressions, public.sales_tasks, public.sales_events_inbox, public.sales_audit_events, public.sales_pipeline_leads,
  public.super_agent_audit_log, public.super_agent_actions, public.super_agent_incidents, public.agent_link_events;
update public.sales_agent_settings set paused = false;
update public.super_agent_settings set paused = false, updated_by = 'system', updated_at = now();
commit;
