-- Removes everything that add-super-rag.sql, add-sales-agent.sql, add-super-agent.sql,
-- add-super-agent-mailbox-removed.sql and add-super-agent-knowledge-search.sql created: the rollback.
--
-- Every row in these tables is deleted with them, including the Super RAG knowledge index (rebuild it with
-- scripts/backfill-super-rag.ts after adding the tables again). Nothing that existed before those scripts is
-- touched. The `vector` extension stays, because other things may use it.
--
-- A person runs it in the Supabase SQL editor, and only to undo the setup. Turn off AI_SALES_TRADE_ENABLED,
-- SUPER_AGENT_ENABLED and AI_SUPER_RAG_ENABLED and stop both workers first. No CASCADE: if anything else
-- depends on these tables, it stops instead of removing that too.

begin;

drop function if exists public.claim_sales_tasks(integer, integer);
drop function if exists public.claim_sales_call_plans(integer, integer);
drop function if exists public.claim_agent_link_events(integer, integer);
drop function if exists public.claim_super_agent_actions(integer, integer);
drop function if exists public.match_super_knowledge(extensions.vector, text, integer, double precision);

drop table if exists
  public.sales_lead_memory, public.sales_outbound_call_plans, public.sales_stage_events, public.sales_call_outcomes, public.sales_contact_permissions,
  public.sales_suppressions, public.sales_tasks, public.sales_events_inbox, public.sales_audit_events, public.sales_agent_settings,
  public.sales_pipeline_leads,
  public.super_agent_audit_log, public.super_agent_actions, public.super_agent_incidents, public.super_agent_settings,
  public.agent_link_events,
  public.super_knowledge_chunks;

commit;
