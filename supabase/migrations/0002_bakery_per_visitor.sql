-- Each visitor gets a private copy of the demo bakery, found by a random ID in a cookie.
create table public.bakeries (
  id uuid primary key,
  version integer not null,
  state jsonb not null,
  updated_at timestamptz not null default now()
);
create index bakeries_updated_at on public.bakeries (updated_at);
alter table public.bakeries enable row level security; -- no policies: server only

-- Stores a visitor's first change. Old copies are removed, and p_max limits how many can exist.
create function public.create_bakery(p_id uuid, p_state jsonb, p_max integer)
returns boolean language plpgsql set search_path = '' as $$
begin
  delete from public.bakeries where updated_at < now() - interval '2 days';
  delete from public.bakeries where id in (select id from public.bakeries order by updated_at desc offset greatest(p_max - 1, 0));
  insert into public.bakeries (id, version, state) values (p_id, 1, p_state) on conflict do nothing;
  return found;
end $$;

revoke execute on function public.create_bakery(uuid, jsonb, integer) from public;
do $$ begin
  if exists (select from pg_roles where rolname = 'service_role') then
    revoke all on public.bakeries from anon, authenticated;
    revoke execute on function public.create_bakery(uuid, jsonb, integer) from anon, authenticated;
    grant all on public.bakeries to service_role;
    grant execute on function public.create_bakery(uuid, jsonb, integer) to service_role;
  end if;
end $$;
