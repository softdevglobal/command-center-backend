-- Super Agent: accept "mailbox.removed" reports (the owner disconnected a mailbox on purpose), which close
-- the open incident instead of leaving it open. Run after scripts/add-super-agent.sql.
-- Only needed where add-super-agent.sql was applied before 5 December 2026; harmless to run anyway.
-- Safe to run twice. A person applies it, to staging first. Never run it against production from an agent session.

alter table public.agent_link_events drop constraint if exists agent_link_events_type_check;
alter table public.agent_link_events
  add constraint agent_link_events_type_check check (type in ('mailbox.disconnected', 'mailbox.reconnected', 'mailbox.removed'));
