-- Sales call types and conversation styles (docs/SALES_AGENT_CALL_PLANS_AND_RAG_IMPROVEMENTS.md section 2).
-- Adds the brief fields to sales_outbound_call_plans. Safe to run twice. A person applies it, to staging first.
-- Never run it against production from an agent session.
--
-- ORDER MATTERS: apply this together with or BEFORE deploying the code that writes these columns. insertPlan lists
-- its columns explicitly, so a database without them rejects every new call plan. Apply after scripts/add-sales-agent.sql.
--
-- Existing plans get call_type 'callback' and style 'direct', the neutral values: no stage rule, no special wording.

alter table public.sales_outbound_call_plans add column if not exists call_type text not null default 'callback';
alter table public.sales_outbound_call_plans add column if not exists conversation_style text not null default 'direct';
alter table public.sales_outbound_call_plans add column if not exists objective text not null default '';
alter table public.sales_outbound_call_plans add column if not exists talking_points jsonb not null default '[]'::jsonb;
alter table public.sales_outbound_call_plans add column if not exists must_avoid jsonb not null default '[]'::jsonb;
alter table public.sales_outbound_call_plans add column if not exists context_note text not null default '';

do $$
declare
  item record;
begin
  for item in select * from (values
    ('sales_outbound_call_plans_call_type_check', $c$check (call_type in ('intro', 'qualification', 'demo_booking', 'demo_followup', 'trial_checkin', 'payment_nudge', 'callback', 'winback'))$c$),
    ('sales_outbound_call_plans_style_check', $c$check (conversation_style in ('direct', 'consultative'))$c$),
    ('sales_outbound_call_plans_brief_check', $c$check (
        char_length(objective) <= 300 and char_length(context_note) <= 500
        and jsonb_typeof(talking_points) = 'array' and jsonb_array_length(talking_points) <= 5
        and jsonb_typeof(must_avoid) = 'array' and jsonb_array_length(must_avoid) <= 5)$c$)
  ) as checks(name, definition)
  loop
    if not exists (select 1 from pg_constraint where conname = item.name and conrelid = 'public.sales_outbound_call_plans'::regclass) then
      execute format('alter table public.sales_outbound_call_plans add constraint %I %s', item.name, item.definition);
    end if;
  end loop;
end;
$$;

-- Richer call outcomes: four new outcome values, plus objections, sentiment and next step on each outcome.
alter table public.sales_call_outcomes add column if not exists objections jsonb not null default '[]'::jsonb;
alter table public.sales_call_outcomes add column if not exists sentiment text;
alter table public.sales_call_outcomes add column if not exists next_step text not null default '';

alter table public.sales_call_outcomes drop constraint if exists sales_call_outcomes_outcome_check;
alter table public.sales_call_outcomes add constraint sales_call_outcomes_outcome_check
  check (outcome in ('interested', 'not_interested', 'call_back_later', 'wrong_person', 'no_decision', 'voicemail', 'other',
                     'demo_booked', 'needs_human', 'gatekeeper', 'already_customer'));

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sales_call_outcomes_detail_check' and conrelid = 'public.sales_call_outcomes'::regclass) then
    alter table public.sales_call_outcomes add constraint sales_call_outcomes_detail_check
      check ((sentiment is null or sentiment in ('positive', 'neutral', 'negative'))
             and char_length(next_step) <= 300
             and jsonb_typeof(objections) = 'array' and jsonb_array_length(objections) <= 5);
  end if;
end;
$$;

-- Rollback for the outcome changes (first delete or update any outcome rows that use the four new values):
--   alter table public.sales_call_outcomes drop constraint if exists sales_call_outcomes_detail_check;
--   alter table public.sales_call_outcomes drop column if exists objections, drop column if exists sentiment, drop column if exists next_step;
--   alter table public.sales_call_outcomes drop constraint if exists sales_call_outcomes_outcome_check;
--   alter table public.sales_call_outcomes add constraint sales_call_outcomes_outcome_check check (outcome in ('interested', 'not_interested', 'call_back_later', 'wrong_person', 'no_decision', 'voicemail', 'other'));
--
-- Rollback for the call plan columns (drops only what this script added):
--   alter table public.sales_outbound_call_plans
--     drop constraint if exists sales_outbound_call_plans_call_type_check,
--     drop constraint if exists sales_outbound_call_plans_style_check,
--     drop constraint if exists sales_outbound_call_plans_brief_check,
--     drop column if exists call_type, drop column if exists conversation_style, drop column if exists objective,
--     drop column if exists talking_points, drop column if exists must_avoid, drop column if exists context_note;
