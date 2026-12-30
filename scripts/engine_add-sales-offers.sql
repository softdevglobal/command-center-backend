-- G07: approved offers and their use. Run once in the Supabase SQL editor; safe to run again.
create table if not exists public.sales_offers (
  tenant_id text not null,
  offer_id text not null check (char_length(offer_id) between 1 and 80),
  description text not null check (char_length(description) between 1 and 300),
  eligibility text not null check (eligibility in ('new_business')),
  -- The total number of times the offer may be used.
  use_limit integer not null check (use_limit >= 0),
  expires_at timestamptz not null,
  approved boolean not null default false,
  approved_by text,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, offer_id)
);

-- One row per lead: a lead can not hold two offers, or the same offer twice.
create table if not exists public.sales_offer_redemptions (
  tenant_id text not null,
  lead_id text not null,
  offer_id text not null,
  call_id text not null,
  accepted_at timestamptz not null default now(),
  primary key (tenant_id, lead_id),
  foreign key (tenant_id, offer_id) references public.sales_offers (tenant_id, offer_id)
);

alter table public.sales_offers enable row level security;
alter table public.sales_offer_redemptions enable row level security;
revoke all on public.sales_offers, public.sales_offer_redemptions from anon, authenticated;
grant select, insert, update, delete on public.sales_offers, public.sales_offer_redemptions to service_role;

-- Takes one use of an offer. The offer row is locked, so two calls at once can not pass the limit.
create or replace function public.claim_sales_offer(p_tenant_id text, p_offer_id text, p_lead_id text, p_call_id text, p_accepted_at timestamptz)
returns text language plpgsql set search_path = public as $$
declare
  offer public.sales_offers%rowtype;
  held text;
begin
  select * into offer from public.sales_offers where tenant_id = p_tenant_id and offer_id = p_offer_id for update;
  if not found or not offer.approved or offer.expires_at <= now() then return 'refused'; end if;

  select offer_id into held from public.sales_offer_redemptions where tenant_id = p_tenant_id and lead_id = p_lead_id;
  if found then return case when held = p_offer_id then 'already' else 'combined' end; end if;

  if (select count(*) from public.sales_offer_redemptions where tenant_id = p_tenant_id and offer_id = p_offer_id) >= offer.use_limit then
    return 'limit';
  end if;

  insert into public.sales_offer_redemptions (tenant_id, lead_id, offer_id, call_id, accepted_at)
  values (p_tenant_id, p_lead_id, p_offer_id, p_call_id, p_accepted_at)
  on conflict (tenant_id, lead_id) do nothing;
  -- Another offer claimed for this lead at the same moment.
  if not found then return 'combined'; end if;
  return 'claimed';
end;
$$;
revoke all on function public.claim_sales_offer(text, text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.claim_sales_offer(text, text, text, text, timestamptz) to service_role;
