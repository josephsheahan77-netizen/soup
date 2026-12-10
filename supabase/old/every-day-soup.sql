-- Gorge Bowl: "every day" soups. A restaurant can have one soup that's always on the menu
-- (like beer cheese). It shows every day and never resets. The daily soup still works as before.
-- Run AFTER keep-it-kind.sql: SQL Editor > New query > paste > Run. Safe to run again.
--
-- Quick fixes:
--   see them:   select name, always_soup from restaurants where always_soup is not null;
--   clear one:  update restaurants set always_soup = null where name = 'Restaurant name';

begin;

alter table public.restaurants add column if not exists always_soup text
  check (always_soup is null or char_length(always_soup) between 1 and 40);

-- Set or clear a restaurant's every-day soup. Empty clears it.
create or replace function public.set_always_soup(p_restaurant_id uuid, p_soup text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare v text := nullif(btrim(coalesce(p_soup, '')), '');
begin
  if not exists (select 1 from restaurants where id = p_restaurant_id) then
    raise exception 'Pick the restaurant first';
  end if;
  if v is not null and not kind_text(v) then
    raise exception 'Keep it about soup, please';
  end if;
  update restaurants set always_soup = left(v, 40) where id = p_restaurant_id;
  return left(v, 40);
end $$;
revoke execute on function public.set_always_soup(uuid, text) from public;
grant execute on function public.set_always_soup(uuid, text) to anon, authenticated;

commit;
