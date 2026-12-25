-- What a visitor teaches the demo now lasts between production days, so copies are kept for 30 days without changes.
create or replace function public.create_bakery(p_id uuid, p_state jsonb, p_max integer)
returns boolean language plpgsql set search_path = '' as $$
begin
  delete from public.bakeries where updated_at < now() - interval '30 days';
  delete from public.bakeries where id in (select id from public.bakeries order by updated_at desc offset greatest(p_max - 1, 0));
  insert into public.bakeries (id, version, state) values (p_id, 1, p_state) on conflict do nothing;
  return found;
end $$;
