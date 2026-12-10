-- Gorge Bowl: several soups per restaurant, each with its own length (today, 2-5 days, or every day).
-- Run AFTER every-day-soup.sql (and keep-it-kind.sql, rate-limit.sql). Safe to run again.
-- Old posts keep working; every-day soups set before this (restaurants.always_soup) move over automatically.
--
-- Quick fixes:
--   see what's on today:  select r.name, m.soup, m.always from todays_menu m join restaurants r on r.id = m.restaurant_id order by 1;
--   take one soup off:    update soups set ended_on = (now() at time zone 'America/Los_Angeles')::date where id = 'paste-the-id';

begin;

-- Each soup row can now be an every-day soup, and can be ended early.
alter table public.soups add column if not exists always   boolean not null default false;
alter table public.soups add column if not exists ended_on date;

-- Specials ("half sandwich + cup") are per restaurant per day, apart from the soups.
create table if not exists public.specials (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  day           date not null,
  special       text not null check (char_length(special) between 1 and 60),
  primary key (restaurant_id, day)
);
-- "✓ That's right" is one count per restaurant per day, for its whole list.
create table if not exists public.menu_checks (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  day           date not null,
  checks        integer not null default 0 check (checks >= 0),
  primary key (restaurant_id, day)
);
alter table public.specials    enable row level security;
alter table public.menu_checks enable row level security;
drop policy if exists "anyone can read specials" on public.specials;
create policy "anyone can read specials" on public.specials for select using (true);
drop policy if exists "anyone can read menu checks" on public.menu_checks;
create policy "anyone can read menu checks" on public.menu_checks for select using (true);
revoke all on public.specials, public.menu_checks from anon, authenticated;
grant select on public.specials, public.menu_checks to anon, authenticated;

-- Every soup on today, one row per soup (newest wins if the same name was posted twice).
create or replace view public.todays_menu with (security_invoker = true) as
  with t as (select (now() at time zone 'America/Los_Angeles')::date as d)
  select * from (
    select distinct on (s.restaurant_id, lower(s.soup))
           s.id, s.restaurant_id, s.soup, s.always, s.day, s.until_day, s.posted_by, s.created_at
    from public.soups s, t
    where (s.ended_on is null or s.ended_on > t.d)
      and (s.always and s.day <= t.d or t.d between s.day and s.until_day)
    order by s.restaurant_id, lower(s.soup), s.created_at desc
  ) m order by restaurant_id, always desc, created_at;
grant select on public.todays_menu to anon, authenticated;

-- Today's special and check count per restaurant.
create or replace view public.todays_notes with (security_invoker = true) as
  with t as (select (now() at time zone 'America/Los_Angeles')::date as d)
  select coalesce(sp.restaurant_id, mc.restaurant_id) as restaurant_id, sp.special, coalesce(mc.checks, 0) as checks
  from (select restaurant_id, special from public.specials, t where day = t.d) sp
  full join (select restaurant_id, checks from public.menu_checks, t where day = t.d) mc using (restaurant_id);
grant select on public.todays_notes to anon, authenticated;

-- Move every-day soups set the old way into soup rows.
insert into public.soups (restaurant_id, day, until_day, soup, posted_by, always)
select r.id, (now() at time zone 'America/Los_Angeles')::date, (now() at time zone 'America/Los_Angeles')::date, r.always_soup, 'customer', true
from public.restaurants r
where r.always_soup is not null
  and not exists (select 1 from public.soups s where s.restaurant_id = r.id and s.always and lower(s.soup) = lower(r.always_soup));
update public.restaurants set always_soup = null where always_soup is not null;

-- Post a restaurant's whole list. p_soups: [{"soup":"Clam chowder","days":1}, {"soup":"Beer cheese","days":"always"}]
-- Soups already on and unchanged stay as they are; ones left out come off; new ones go on.
create or replace function public.post_menu(p_restaurant_id uuid, p_soups jsonb, p_special text default null, p_key text default null)
returns json
language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'America/Los_Angeles')::date; v_by text := 'customer'; v_max int := 5;
        e jsonb; v_soup text; v_always boolean; v_days int; v_until date; r record; n int := 0;
begin
  if not exists (select 1 from restaurants where id = p_restaurant_id) then raise exception 'Pick the restaurant first'; end if;
  if jsonb_typeof(p_soups) <> 'array' then raise exception 'Add at least one soup'; end if;
  if p_key is not null and exists (select 1 from restaurant_keys where restaurant_id = p_restaurant_id and key_hash = key_fingerprint(p_key))
    then v_by := 'restaurant'; v_max := 7; end if;
  if v_by = 'customer' and exists (select 1 from todays_menu where restaurant_id = p_restaurant_id and posted_by = 'restaurant' and not always)
    then raise exception 'The restaurant already posted today''s soups'; end if;

  -- What's wanted, cleaned up.
  create temp table if not exists want (soup text, always boolean, until_day date) on commit drop;
  truncate want;
  for e in select * from jsonb_array_elements(p_soups) loop
    v_soup := left(btrim(coalesce(e->>'soup', '')), 40);
    continue when v_soup = '' or exists (select 1 from want where lower(soup) = lower(v_soup));
    v_always := (e->>'days') = 'always';
    v_days := case when v_always then 1 else greatest(1, least(v_max, coalesce(nullif(e->>'days', '')::int, 1))) end;
    insert into want values (v_soup, v_always, v_today + (v_days - 1));
    n := n + 1;
  end loop;
  if n = 0 then raise exception 'Add at least one soup'; end if;
  if n > 6 then raise exception 'Up to 6 soups, please'; end if;

  -- Take off what's no longer wanted (or changed length). Today's own posts are simply removed.
  for r in select * from todays_menu where restaurant_id = p_restaurant_id loop
    if exists (select 1 from want w where lower(w.soup) = lower(r.soup) and w.always = r.always
               and (r.always or w.until_day = r.until_day)) then
      delete from want w where lower(w.soup) = lower(r.soup);   -- unchanged: keep the row
    elsif r.day = v_today and not r.always then
      delete from soups where id = r.id;
    else
      update soups set ended_on = v_today where id = r.id;
    end if;
  end loop;

  insert into soups (restaurant_id, day, until_day, soup, posted_by, always)
  select p_restaurant_id, v_today, case when always then v_today else until_day end, soup, v_by, always from want;

  p_special := nullif(btrim(coalesce(p_special, '')), '');
  if p_special is null then delete from specials where restaurant_id = p_restaurant_id and day = v_today;
  else
    if not kind_text(p_special) then raise exception 'Keep it about soup, please'; end if;
    insert into specials values (p_restaurant_id, v_today, left(p_special, 60))
    on conflict (restaurant_id, day) do update set special = excluded.special;
  end if;

  return (select json_build_object(
    'soups', coalesce((select json_agg(json_build_object('id', id, 'soup', soup, 'always', always, 'day', day,
                       'until_day', until_day, 'posted_by', posted_by, 'created_at', created_at))
                       from todays_menu where restaurant_id = p_restaurant_id), '[]'::json),
    'special', p_special));
end $$;
revoke execute on function public.post_menu(uuid, jsonb, text, text) from public;
grant execute on function public.post_menu(uuid, jsonb, text, text) to anon, authenticated;

-- "✓ That's right" for a restaurant's list today.
create or replace function public.check_menu(p_restaurant_id uuid, p_delta integer)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'America/Los_Angeles')::date; v int;
begin
  if p_delta not in (-1, 1) then raise exception 'Bad check'; end if;
  insert into menu_checks (restaurant_id, day, checks) values (p_restaurant_id, v_today, greatest(p_delta, 0))
  on conflict (restaurant_id, day) do update set checks = greatest(0, menu_checks.checks + p_delta)
  returning checks into v;
  return v;
end $$;
revoke execute on function public.check_menu(uuid, integer) from public;
grant execute on function public.check_menu(uuid, integer) to anon, authenticated;

commit;
