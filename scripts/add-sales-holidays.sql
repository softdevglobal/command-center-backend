-- Public holidays added from Trade's Sales tab. The calling check adds them to AI_SALES_HOLIDAYS and
-- AI_SALES_HOLIDAY_YEARS. Run once in the Supabase SQL editor; safe to run again.
create table if not exists public.sales_holidays (
  holiday_date date not null,
  -- '' is a national holiday; otherwise one Australian state or territory.
  state text not null default '' check (state in ('', 'NSW', 'ACT', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT')),
  name text not null default '' check (char_length(name) <= 100),
  created_by text not null,
  created_at timestamptz not null default now(),
  primary key (holiday_date, state)
);

-- Years a person has confirmed the holiday list is complete for.
create table if not exists public.sales_holiday_years (
  year integer primary key check (year between 2024 and 2100),
  confirmed_by text not null,
  confirmed_at timestamptz not null default now()
);

-- Server access only: no policies, so only the service role can read or write.
alter table public.sales_holidays enable row level security;
alter table public.sales_holiday_years enable row level security;
revoke all on public.sales_holidays, public.sales_holiday_years from anon, authenticated;
grant select, insert, update, delete on public.sales_holidays, public.sales_holiday_years to service_role;
