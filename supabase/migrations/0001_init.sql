-- One shared demo bakery. `version` prevents visitors from overwriting each other's changes.
create table public.bakery_state (
  id integer primary key check (id = 1),
  version integer not null,
  state jsonb not null,
  updated_at timestamptz not null default now()
);

create table public.usage_by_day (
  day date primary key,
  spent_usd numeric not null default 0
);
create table public.usage_by_visitor (
  day date not null,
  visitor text not null, -- keyed hash, never an IP address
  messages integer not null default 0,
  primary key (day, visitor)
);

-- No policies: only the server, using the secret key, can read or write.
alter table public.bakery_state enable row level security;
alter table public.usage_by_day enable row level security;
alter table public.usage_by_visitor enable row level security;

-- Counts one message and reserves its highest possible cost, or refuses, in one step.
create function public.reserve_usage(p_day date, p_visitor text, p_limit integer, p_cost numeric, p_budget numeric)
returns text language plpgsql set search_path = '' as $$
declare
  v_spent numeric;
  v_messages integer;
begin
  insert into public.usage_by_day (day) values (p_day) on conflict do nothing;
  select spent_usd into v_spent from public.usage_by_day where day = p_day for update;
  select messages into v_messages from public.usage_by_visitor where day = p_day and visitor = p_visitor;
  if coalesce(v_messages, 0) >= p_limit then return 'visitor_limit'; end if;
  if v_spent + p_cost > p_budget then return 'budget'; end if;
  update public.usage_by_day set spent_usd = spent_usd + p_cost where day = p_day;
  insert into public.usage_by_visitor (day, visitor, messages) values (p_day, p_visitor, 1)
    on conflict (day, visitor) do update set messages = public.usage_by_visitor.messages + 1;
  delete from public.usage_by_visitor where day < p_day - 7;
  return 'ok';
end $$;

create function public.settle_usage(p_day date, p_difference numeric)
returns void language sql set search_path = '' as $$
  update public.usage_by_day set spent_usd = greatest(0, spent_usd + p_difference) where day = p_day;
$$;

revoke execute on function public.reserve_usage(date, text, integer, numeric, numeric) from public;
revoke execute on function public.settle_usage(date, numeric) from public;
do $$ begin
  if exists (select from pg_roles where rolname = 'service_role') then
    revoke all on public.bakery_state, public.usage_by_day, public.usage_by_visitor from anon, authenticated;
    revoke execute on function public.reserve_usage(date, text, integer, numeric, numeric), public.settle_usage(date, numeric) from anon, authenticated;
    grant all on public.bakery_state, public.usage_by_day, public.usage_by_visitor to service_role;
    grant execute on function public.reserve_usage(date, text, integer, numeric, numeric), public.settle_usage(date, numeric) to service_role;
  end if;
end $$;
