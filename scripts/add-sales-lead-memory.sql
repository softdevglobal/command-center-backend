-- One short running summary per Sales lead, so Tinara can pick up where the last call stopped.
-- Written by the backend after each call's transcript is saved; read when the next call starts. Apply before deploying.
begin;
create table if not exists public.sales_lead_memory (
  tenant_id text not null,
  lead_id text not null references public.sales_pipeline_leads(id) on delete cascade,
  summary text not null default '' check (char_length(summary) <= 1000),
  interests text check (char_length(interests) <= 500),
  objections text check (char_length(objections) <= 500),
  next_step text check (char_length(next_step) <= 500),
  call_count int not null default 0,
  last_call_id text,
  last_call_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, lead_id)
);
alter table public.sales_lead_memory enable row level security;
revoke all on public.sales_lead_memory from public, anon, authenticated;
grant select, insert, update, delete on public.sales_lead_memory to service_role;
commit;
