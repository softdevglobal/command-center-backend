-- G12: cost records and the automatic pause codes. Run once in the Supabase SQL editor, after add-sales-pilot-controls.sql; safe to run again.
create table if not exists public.sales_costs (
  tenant_id text not null,
  action_id text not null check (char_length(action_id) between 1 and 200),
  talk_seconds integer check (talk_seconds >= 0),
  input_tokens bigint check (input_tokens >= 0),
  output_tokens bigint check (output_tokens >= 0),
  -- AUD. Null means the cost is not known.
  model_cost numeric(12, 6),
  voice_cost numeric(12, 6),
  phone_cost numeric(12, 6),
  recorded_at timestamptz not null default now(),
  primary key (tenant_id, action_id)
);
create index if not exists sales_costs_time_idx on public.sales_costs (tenant_id, recorded_at);
alter table public.sales_costs enable row level security;
revoke all on public.sales_costs from anon, authenticated;
grant select, insert, update, delete on public.sales_costs to service_role;

alter table public.sales_stops drop constraint if exists sales_stops_code_check;
alter table public.sales_stops add constraint sales_stops_code_check
  check (code in ('unauthorised_dial', 'unauthorised_send', 'wrong_billing', 'tenant_leak', 'misrepresented_feature', 'unresolved_record_state',
    'opt_out_rate', 'unknown_results', 'over_budget'));
