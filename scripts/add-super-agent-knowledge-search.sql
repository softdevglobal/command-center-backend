-- Super Agent: allow the read-only "business.knowledge_search" action (a super admin asks one business's
-- published knowledge a question about an open incident). Run after scripts/add-super-agent.sql.
-- Only needed where add-super-agent.sql was applied before this change; harmless to run anyway.
-- Safe to run twice. A person applies it, to staging first. Never run it against production from an agent session.

alter table public.super_agent_actions drop constraint if exists super_agent_actions_type_check;
alter table public.super_agent_actions
  add constraint super_agent_actions_type_check check (type in ('owner.notify_mailbox_reconnect', 'business.knowledge_search'));
