-- Saves recognised speech for Sales calls. Apply before deploying the transcript endpoints.
begin;
create table if not exists public.sales_call_transcripts (
  call_id uuid primary key,
  tenant_id text not null,
  lead_id text not null references public.sales_pipeline_leads(id) on delete cascade,
  plan_id text not null references public.sales_outbound_call_plans(id) on delete cascade,
  turns jsonb not null check (jsonb_typeof(turns) = 'array' and jsonb_array_length(turns) <= 500),
  ended_at timestamptz not null,
  payload_hash text not null check (payload_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now()
);
create index if not exists sales_call_transcripts_plan_idx on public.sales_call_transcripts(tenant_id,lead_id,plan_id);
alter table public.sales_call_transcripts enable row level security;
revoke all on public.sales_call_transcripts from public, anon, authenticated;
grant select, insert on public.sales_call_transcripts to service_role;
commit;
