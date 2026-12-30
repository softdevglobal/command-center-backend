-- G08: consent per channel and purpose, with when and how it was given. Run once in the Supabase SQL editor; safe to run again.
create table if not exists public.sales_consents (
  tenant_id text not null,
  lead_id text not null,
  channel text not null check (channel in ('call', 'sms', 'email')),
  purpose text not null check (purpose in ('requested', 'marketing')),
  status text not null check (status in ('granted', 'withdrawn')),
  source text not null check (char_length(source) <= 100),
  evidence text not null default '' check (char_length(evidence) <= 300),
  recorded_at timestamptz not null default now(),
  primary key (tenant_id, lead_id, channel, purpose)
);
alter table public.sales_consents enable row level security;
revoke all on public.sales_consents from anon, authenticated;
grant select, insert, update, delete on public.sales_consents to service_role;
