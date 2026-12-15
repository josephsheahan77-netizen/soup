-- ============================================================================================
-- Gorge Bowl: the whole database in one file.
--
-- HOW TO USE: Supabase > SQL Editor > New query > paste ALL of this > Run.
--   It ends with one line that says "Gorge Bowl database is up to date".
--   Run it again any time: it only adds what's missing and refreshes the code.
--   It never deletes restaurants, soups, shows, visits or any other saved data.
--
-- WHEN SOMETHING CHANGES: this is the only file. A new feature gets added here, and you run
--   this file again. The old step-by-step files are in supabase/old/ for the record only.
--
-- CHECK IT ANY TIME:  select * from health_check();
--
-- Handy lines (SQL Editor):
--   your private stats link:        select make_stats_link();
--   a restaurant's private link:    select make_restaurant_link('pFriem');
--   see what soups are on today:    select r.name, m.soup, m.always from todays_menu m join restaurants r on r.id = m.restaurant_id order by 1;
--   take one soup off:              update soups set ended_on = (now() at time zone 'America/Los_Angeles')::date where id = 'paste-the-id';
--   see posted shows:               select * from shows where day >= current_date order by day;
--   remove a show:                  delete from shows where id = 'paste-the-id';
--   don't count a phone (yours):    update devices set hidden = true where device = (select device from visits group by device order by sum(views) desc limit 1);
--   numbers:                        select * from daily_stats order by day desc limit 14;
--                                   select * from busy_hours;  select * from share_totals;
--
-- Rules the public lives by: they can read restaurants, today's soups and upcoming shows, and do
-- everything else only through the functions below (which check kindness, limits and keys).
-- ============================================================================================

begin;


-- ============================================================================================
-- 1. TABLES (where everything is saved)
-- ============================================================================================

-- Restaurants. (always_soup is from before several soups per restaurant; it's emptied below.)
create table if not exists public.restaurants (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(btrim(name)) between 1 and 60),
  town       text not null default '' check (char_length(town) <= 40),
  address    text not null default '' check (char_length(address) <= 120),
  lat        double precision,
  lon        double precision,
  created_at timestamptz not null default now()
);
alter table public.restaurants add column if not exists always_soup text check (always_soup is null or char_length(always_soup) between 1 and 40);
create unique index if not exists restaurants_name_town_key on public.restaurants (lower(btrim(name)), lower(town));

-- Soups. One row per soup posted. A soup runs from day to until_day (up to a week), or every
-- day if always is true, until ended_on.
create table if not exists public.soups (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  day           date not null default (now() at time zone 'America/Los_Angeles')::date,
  soup          text not null check (char_length(btrim(soup)) between 1 and 40),
  special       text check (special is null or char_length(special) <= 60),
  posted_by     text not null check (posted_by in ('restaurant', 'customer')),
  checks        integer not null default 0 check (checks >= 0),
  created_at    timestamptz not null default now()
);
alter table public.soups add column if not exists until_day date;
update public.soups set until_day = day where until_day is null;
alter table public.soups alter column until_day set not null;
alter table public.soups drop constraint if exists soups_until_after_day;
alter table public.soups add constraint soups_until_after_day check (until_day >= day and until_day <= day + 6);
alter table public.soups add column if not exists always   boolean not null default false;
alter table public.soups add column if not exists ended_on date;
create index if not exists soups_day_restaurant_idx on public.soups (day, restaurant_id, created_at desc);
create index if not exists soups_until_idx on public.soups (until_day);

-- Every-day soups saved the old way (one per restaurant) become soup rows.
insert into public.soups (restaurant_id, day, until_day, soup, posted_by, always)
select r.id, (now() at time zone 'America/Los_Angeles')::date, (now() at time zone 'America/Los_Angeles')::date, r.always_soup, 'customer', true
from public.restaurants r
where r.always_soup is not null
  and not exists (select 1 from public.soups s where s.restaurant_id = r.id and s.always and lower(s.soup) = lower(r.always_soup));
update public.restaurants set always_soup = null where always_soup is not null;

-- Specials ("half sandwich + cup"), per restaurant per day.
create table if not exists public.specials (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  day           date not null,
  special       text not null check (char_length(special) between 1 and 60),
  primary key (restaurant_id, day)
);
-- "✓ That's right": one count per restaurant per day.
create table if not exists public.menu_checks (
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  day           date not null,
  checks        integer not null default 0 check (checks >= 0),
  primary key (restaurant_id, day)
);

-- Private restaurant links: only a fingerprint (hash) of each link is kept, never the link.
create table if not exists public.restaurant_keys (
  restaurant_id uuid primary key references public.restaurants(id) on delete cascade,
  key_hash      text not null unique,
  created_at    timestamptz not null default now()
);

-- Posted shows (venue calendars come in separately as tunes/shows.json).
create table if not exists public.shows (
  id         uuid primary key default gen_random_uuid(),
  act        text not null check (char_length(act) between 1 and 60),
  venue      text not null check (char_length(venue) between 1 and 50),
  town       text not null default '' check (char_length(town) <= 30),
  day        date not null,
  starts     time,
  created_at timestamptz not null default now()
);
alter table public.shows add column if not exists url text check (url is null or char_length(url) <= 300);
create unique index if not exists shows_once on public.shows (day, lower(venue), lower(act));   -- same act, place and day only once

-- Posting limit: a scrambled, salted fingerprint of the connection (never the address), kept a day.
create table if not exists public.post_salt (salt text not null);
insert into public.post_salt (salt)
  select replace(gen_random_uuid()::text, '-', '') where not exists (select 1 from public.post_salt);
create table if not exists public.post_log (
  bucket text not null,
  at     timestamptz not null default now()
);
create index if not exists post_log_bucket_at on public.post_log (bucket, at);

-- Visitor counts: a random ID made on each phone. No names, no addresses.
create table if not exists public.devices (
  device    text primary key check (char_length(device) between 8 and 64),
  first_day date not null default (now() at time zone 'America/Los_Angeles')::date
);
alter table public.devices add column if not exists hidden boolean not null default false;   -- yours: left out of the numbers
create table if not exists public.visits (
  day    date not null default (now() at time zone 'America/Los_Angeles')::date,
  device text not null references public.devices(device) on delete cascade,
  views  integer not null default 1,
  primary key (day, device)
);
-- Time of day: just a tally per hour, no phone IDs.
create table if not exists public.visit_hours (
  day   date     not null,
  hour  smallint not null check (hour between 0 and 23),
  opens integer  not null default 1,
  primary key (day, hour)
);
-- Shares: opened the Share screen, shared, copied the link, tapped Tickets & info.
create table if not exists public.share_taps (
  day    date not null default (now() at time zone 'America/Los_Angeles')::date,
  kind   text not null check (kind in ('opened', 'shared', 'copied', 'tickets')),
  device text not null,
  taps   int  not null default 1,
  primary key (day, kind, device)
);
-- Which side people look at: Soups or Tunes. Same anonymous phone ID, totals only.
create table if not exists public.tab_views (
  day    date not null default (now() at time zone 'America/Los_Angeles')::date,
  tab    text not null check (tab in ('soups', 'tunes')),
  device text not null,
  views  int  not null default 1,
  primary key (day, tab, device)
);
-- Posts made in the app: soups, shows and show edits, by a restaurant (its private link) or a
-- person. Your own posts are the ones from your phone (devices.hidden). Nothing about the post itself.
create table if not exists public.post_taps (
  day    date not null default (now() at time zone 'America/Los_Angeles')::date,
  what   text not null check (what in ('soup', 'show', 'edit')),
  who    text not null check (who in ('restaurant', 'person')),
  device text not null,
  posts  int  not null default 1,
  primary key (day, what, who, device)
);
-- Your private stats link (just one, stored as a fingerprint).
create table if not exists public.stats_keys (
  id         int  primary key default 1 check (id = 1),
  key_hash   text not null,
  created_at timestamptz not null default now()
);

-- Who can see what: the public reads restaurants, soups, specials, checks and shows. Nothing else.
alter table public.restaurants     enable row level security;
alter table public.soups           enable row level security;
alter table public.specials        enable row level security;
alter table public.menu_checks     enable row level security;
alter table public.shows           enable row level security;
alter table public.restaurant_keys enable row level security;
alter table public.post_salt       enable row level security;
alter table public.post_log        enable row level security;
alter table public.devices         enable row level security;
alter table public.visits          enable row level security;
alter table public.visit_hours     enable row level security;
alter table public.share_taps      enable row level security;
alter table public.stats_keys      enable row level security;
alter table public.tab_views       enable row level security;
alter table public.post_taps       enable row level security;
drop policy if exists "anyone can read restaurants" on public.restaurants;
create policy "anyone can read restaurants" on public.restaurants for select to anon, authenticated using (true);
drop policy if exists "anyone can read soups" on public.soups;
create policy "anyone can read soups" on public.soups for select to anon, authenticated using (true);
drop policy if exists "anyone can read specials" on public.specials;
create policy "anyone can read specials" on public.specials for select using (true);
drop policy if exists "anyone can read menu checks" on public.menu_checks;
create policy "anyone can read menu checks" on public.menu_checks for select using (true);
drop policy if exists "anyone can read shows" on public.shows;
create policy "anyone can read shows" on public.shows for select using (true);
revoke all on public.restaurants, public.soups, public.specials, public.menu_checks, public.shows,
              public.restaurant_keys, public.post_salt, public.post_log, public.devices, public.visits,
              public.visit_hours, public.share_taps, public.stats_keys, public.tab_views, public.post_taps
              from anon, authenticated;
grant select on public.restaurants, public.soups, public.specials, public.menu_checks, public.shows to anon, authenticated;


-- ============================================================================================
-- 2. VIEWS (ready-made lists the app and you read)
--    Rebuilt fresh each run, so an old version can never linger.
-- ============================================================================================

drop view if exists public.todays_soups cascade;
drop view if exists public.todays_menu cascade;
drop view if exists public.todays_notes cascade;
drop view if exists public.upcoming_shows cascade;
drop view if exists public.daily_stats cascade;
drop view if exists public.busy_hours cascade;
drop view if exists public.busy_weekdays cascade;
drop view if exists public.share_stats cascade;
drop view if exists public.share_totals cascade;

-- Today's soup per restaurant: any post whose run covers today; the newest post wins.
create view public.todays_soups with (security_invoker = true) as
  select distinct on (restaurant_id)
         id, restaurant_id, soup, special, posted_by, checks, created_at, until_day
  from public.soups
  where (now() at time zone 'America/Los_Angeles')::date between day and until_day
  order by restaurant_id, created_at desc;

-- Every soup on today, one row per soup (newest wins if the same name was posted twice).
create view public.todays_menu with (security_invoker = true) as
  with t as (select (now() at time zone 'America/Los_Angeles')::date as d)
  select * from (
    select distinct on (s.restaurant_id, lower(s.soup))
           s.id, s.restaurant_id, s.soup, s.always, s.day, s.until_day, s.posted_by, s.created_at
    from public.soups s, t
    where (s.ended_on is null or s.ended_on > t.d)
      and (s.always and s.day <= t.d or t.d between s.day and s.until_day)
    order by s.restaurant_id, lower(s.soup), s.created_at desc
  ) m order by restaurant_id, always desc, created_at;

-- Today's special and check count per restaurant.
create view public.todays_notes with (security_invoker = true) as
  with t as (select (now() at time zone 'America/Los_Angeles')::date as d)
  select coalesce(sp.restaurant_id, mc.restaurant_id) as restaurant_id, sp.special, coalesce(mc.checks, 0) as checks
  from (select restaurant_id, special from public.specials, t where day = t.d) sp
  full join (select restaurant_id, checks from public.menu_checks, t where day = t.d) mc using (restaurant_id);

create view public.upcoming_shows with (security_invoker = true) as
  select id, act, venue, town, day, to_char(starts, 'HH24:MI') as time, url
  from public.shows
  where day between (now() at time zone 'America/Los_Angeles')::date
                and (now() at time zone 'America/Los_Angeles')::date + 60;

-- Your numbers, one row per day.
create view public.daily_stats with (security_invoker = true) as
  select v.day,
         count(*)                                    as visitors,
         count(*) filter (where d.first_day = v.day) as new_visitors,
         sum(v.views)                                as views,
         (select count(*) from soups s where s.day = v.day) as soups_posted
  from visits v join devices d on d.device = v.device
  where not d.hidden
  group by v.day;

-- By hour of the day, last 30 days.
create view public.busy_hours with (security_invoker = true) as
  select to_char(make_time(hour, 0, 0), 'FMHH12 am') as time_of_day,
         sum(opens)                                 as opens,
         round(100.0 * sum(opens) / nullif((select sum(opens) from visit_hours
               where day >= (now() at time zone 'America/Los_Angeles')::date - 30), 0)) as percent
  from visit_hours
  where day >= (now() at time zone 'America/Los_Angeles')::date - 30
  group by hour
  order by hour;

-- By day of the week, last 30 days.
create view public.busy_weekdays with (security_invoker = true) as
  select to_char(day, 'FMDay') as weekday, sum(opens) as opens
  from visit_hours
  where day >= (now() at time zone 'America/Los_Angeles')::date - 30
  group by to_char(day, 'FMDay'), extract(isodow from day)
  order by extract(isodow from day);

-- Day by day, last 30 days. "people" = different phones; your phone (devices.hidden) is left out.
create view public.share_stats with (security_invoker = true) as
  select s.day,
         count(distinct s.device) filter (where kind = 'opened')  as opened_share,
         count(distinct s.device) filter (where kind = 'shared')  as shared,
         count(distinct s.device) filter (where kind = 'copied')  as copied_link,
         count(distinct s.device) filter (where kind = 'tickets') as ticket_taps
  from share_taps s
  where s.day >= (now() at time zone 'America/Los_Angeles')::date - 30
    and not exists (select 1 from devices d where d.device = s.device and d.hidden)
  group by s.day
  order by s.day desc;

create view public.share_totals with (security_invoker = true) as
  select count(distinct s.device) filter (where kind = 'opened')  as people_opened_share,
         count(distinct s.device) filter (where kind = 'shared')  as people_shared,
         count(distinct s.device) filter (where kind = 'copied')  as people_copied_link,
         coalesce(sum(taps) filter (where kind = 'shared'), 0)    as times_shared,
         coalesce(sum(taps) filter (where kind = 'copied'), 0)    as times_copied,
         coalesce(sum(taps) filter (where kind = 'tickets'), 0)   as ticket_taps
  from share_taps s
  where not exists (select 1 from devices d where d.device = s.device and d.hidden);


-- ============================================================================================
-- 3. FUNCTIONS (the only way anyone changes anything)
-- ============================================================================================

-- Older versions with fewer settings: removed so the app's calls always reach the current ones.
drop function if exists public.post_soup(uuid, text, text, text);
drop function if exists public.post_soup(uuid, text, text, text, text);
drop function if exists public.post_show(text, text, text, date, text);
drop function if exists public.fix_show(uuid, text, text, text, date, text);

-- ---------- helpers ----------

create or replace function public.kind_text(p text)
returns boolean language sql immutable as $$
  select
  -- no links or emails
  coalesce(p, '') !~* '(https?://|www\.|\m[a-z0-9-]+\.(com|net|org|io|co|app|xyz|biz|info|us|ly|gg|me)\M|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})'
  -- no phone numbers: 7+ digits written together, like 541-555-1234 or (541) 555 1234
  and coalesce(p, '') !~ '([0-9][ .()-]{0,2}){7,}'
  -- no SHOUTING: 10+ letters and none lowercase
  and not (length(regexp_replace(coalesce(p, ''), '[^A-Za-z]', '', 'g')) >= 10 and coalesce(p, '') !~ '[a-z]')
  -- no crude words or complaints
  and coalesce(p, '') !~* (
    '\m(' ||
    -- crude words (with common endings)
    'fuck\w*|f+u+c+k+|shit\w*|bullshit|bitch\w*|cunt\w*|asshole\w*|dick|dicks|dickhead|pussy|piss\w*|bastard\w*|' ||
    'whore\w*|slut\w*|fag\w*|nigg\w*|retard\w*|twat\w*|wank\w*|motherf\w*|' ||
    -- complaints (this is an information app, not a review site)
    'sucks|suck|worst|disgusting|gross|nasty|terrible|awful|horrible|crap|crappy|garbage|trash|vomit|puke|food\s*poisoning' ||
    ')\M')
$$;

create or replace function public.key_fingerprint(p_key text)
returns text language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')
$$;

-- Checks a link; hands back a clean one, or null when left blank.
create or replace function public.clean_show_url(p_url text) returns text
language plpgsql immutable set search_path = public as $$
declare u text := btrim(coalesce(p_url, ''));
begin
  if u = '' then return null; end if;
  if u !~* '^https?://' then u := 'https://' || u; end if;
  if char_length(u) > 300 or u ~ '\s' or u !~* '^https?://[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#]|$)' then
    raise exception 'That link doesn''t look right. Paste the whole web address';
  end if;
  if u ~* '^https?://(www\.)?(bit\.ly|tinyurl\.com|t\.co|goo\.gl|ow\.ly|is\.gd|buff\.ly|rebrand\.ly|cutt\.ly|shorturl\.at|tiny\.cc|lnkd\.in)/' then
    raise exception 'Please paste the full link, not a shortened one';
  end if;
  return u;
end $$;

create or replace function public.check_kind() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_table_name = 'soups' then
    if not kind_text(new.soup) or not kind_text(new.special) then
      raise exception 'Keep it about soup, please';
    end if;
  elsif tg_table_name = 'restaurants' then
    if not kind_text(new.name) then
      raise exception 'Keep it about soup, please';
    end if;
  end if;
  return new;
end $$;

-- Keep it kind: same rules as soups (no links, phone numbers, shouting, crude words or complaints).
create or replace function public.check_kind_show() returns trigger
language plpgsql set search_path = public as $$
begin
  if not kind_text(new.act) or not kind_text(new.venue) then
    raise exception 'Keep it about the music, please';
  end if;
  return new;
end $$;

create or replace function public.check_rate() returns trigger
language plpgsql security definer set search_path = public as $$
declare ip text; b text; n integer;
begin
  ip := split_part(coalesce(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ''), ',', 1);
  if btrim(ip) = '' then return new; end if;   -- not from the app (e.g. you in the SQL Editor): no limit
  b := encode(sha256(convert_to(btrim(ip) || (select salt from post_salt limit 1) || current_date::text, 'UTF8')), 'hex');
  select count(*) into n from post_log where bucket = b and at > now() - interval '1 hour';
  if n >= 20 then
    raise exception 'Lots of posts from here right now. Try again in a little while';
  end if;
  insert into post_log (bucket) values (b);
  delete from post_log where at < now() - interval '1 day';
  return new;
end $$;

-- ---------- soups and restaurants ----------

-- Add a restaurant, or return the existing one with the same name and town.
create or replace function public.add_restaurant(
  p_name text, p_town text default '', p_address text default '',
  p_lat double precision default null, p_lon double precision default null)
returns public.restaurants
language plpgsql security definer set search_path = public as $$
declare r public.restaurants;
begin
  p_name := btrim(coalesce(p_name, ''));
  p_town := btrim(coalesce(p_town, ''));
  if p_name = '' then raise exception 'Restaurant name is required'; end if;
  select * into r from restaurants
   where lower(btrim(name)) = lower(p_name) and lower(town) = lower(p_town);
  if found then return r; end if;
  insert into restaurants (name, town, address, lat, lon)
  values (left(p_name, 60), left(p_town, 40), left(btrim(coalesce(p_address, '')), 120), p_lat, p_lon)
  returning * into r;
  return r;
end $$;

-- The app asks: which restaurant does this link belong to?
create or replace function public.restaurant_for_key(p_key text)
returns table (id uuid, name text, town text)
language sql stable security definer set search_path = public as $$
  select r.id, r.name, r.town
  from restaurant_keys k join restaurants r on r.id = k.restaurant_id
  where k.key_hash = key_fingerprint(p_key)
$$;

create or replace function public.make_restaurant_link(
  p_name text, p_site text default 'https://soupsandtunes.com/gorge/')
returns text
language plpgsql security definer set search_path = public as $$
declare r public.restaurants; n integer; k text;
begin
  select count(*) into n from restaurants where lower(btrim(name)) = lower(btrim(p_name));
  if n = 0 then raise exception 'No restaurant named "%". Check the spelling in the restaurants table.', p_name; end if;
  if n > 1 then raise exception 'More than one restaurant is named "%". Ask Claude to pick by town.', p_name; end if;
  select * into r from restaurants where lower(btrim(name)) = lower(btrim(p_name));
  k := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into restaurant_keys (restaurant_id, key_hash) values (r.id, key_fingerprint(k))
  on conflict (restaurant_id) do update set key_hash = excluded.key_hash, created_at = now();
  return p_site || '#r=' || k;
end $$;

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

create or replace function public.post_soup(
  p_restaurant_id uuid, p_soup text, p_special text default null,
  p_key text default null, p_posted_by text default null, p_days integer default 1)
returns public.todays_soups
language plpgsql security definer set search_path = public as $$
declare cur public.todays_soups; res public.todays_soups; v_by text := 'customer';
        v_today date := (now() at time zone 'America/Los_Angeles')::date; v_days integer;
begin
  p_soup := btrim(coalesce(p_soup, ''));
  p_special := nullif(btrim(coalesce(p_special, '')), '');
  if p_soup = '' then raise exception 'Soup name is required'; end if;
  if p_key is not null and exists (
    select 1 from restaurant_keys where restaurant_id = p_restaurant_id and key_hash = key_fingerprint(p_key)
  ) then v_by := 'restaurant'; end if;
  v_days := greatest(1, least(case when v_by = 'restaurant' then 7 else 5 end, coalesce(p_days, 1)));
  select * into cur from todays_soups where restaurant_id = p_restaurant_id;
  if found and cur.posted_by = 'restaurant' and v_by = 'customer' then
    raise exception 'The restaurant already posted today''s soup';
  end if;
  insert into soups (restaurant_id, day, until_day, soup, special, posted_by)
  values (p_restaurant_id, v_today, v_today + (v_days - 1), left(p_soup, 40), left(p_special, 60), v_by);
  select * into res from todays_soups where restaurant_id = p_restaurant_id;
  return res;
end $$;

-- Checks work on any day a soup is running, not only the day it was posted.
create or replace function public.check_soup(p_soup_id uuid, p_delta integer)
returns integer
language plpgsql security definer set search_path = public as $$
declare n integer; v_today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if p_delta not in (-1, 1) then raise exception 'Delta must be 1 or -1'; end if;
  update soups set checks = greatest(0, checks + p_delta)
   where id = p_soup_id and v_today between day and until_day
  returning checks into n;
  return n;
end $$;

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

-- ---------- tunes ----------

create or replace function public.post_show(
  p_act text, p_venue text, p_town text default '', p_day date default null, p_time text default null, p_url text default null)
returns json
language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'America/Los_Angeles')::date; v_day date; v_starts time; v_url text; r shows;
begin
  p_act := btrim(coalesce(p_act, '')); p_venue := btrim(coalesce(p_venue, '')); p_town := btrim(coalesce(p_town, ''));
  v_day := coalesce(p_day, v_today);
  if p_act = '' then raise exception 'Who''s playing?'; end if;
  if p_venue = '' then raise exception 'Pick the place'; end if;
  if v_day < v_today or v_day > v_today + 90 then raise exception 'Pick today or a day in the next three months'; end if;
  v_url := clean_show_url(p_url);
  begin v_starts := nullif(btrim(coalesce(p_time, '')), '')::time;
  exception when others then v_starts := null; end;
  insert into shows (act, venue, town, day, starts, url)
  values (left(p_act, 60), left(p_venue, 50), left(p_town, 30), v_day, v_starts, v_url)
  on conflict do nothing
  returning * into r;
  if r.id is null then   -- already posted: add the link if it had none, hand back the one that's there
    update shows set url = coalesce(url, v_url)
     where day = v_day and lower(venue) = lower(left(p_venue, 50)) and lower(act) = lower(left(p_act, 60))
    returning * into r;
  end if;
  return json_build_object('id', r.id, 'act', r.act, 'venue', r.venue, 'town', r.town, 'day', r.day,
                           'time', to_char(r.starts, 'HH24:MI'), 'url', r.url);
end $$;

create or replace function public.fix_show(
  p_id uuid, p_act text, p_venue text, p_town text default '', p_day date default null, p_time text default null, p_url text default null)
returns json
language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'America/Los_Angeles')::date; v_starts time; v_url text; r shows;
begin
  p_act := btrim(coalesce(p_act, '')); p_venue := btrim(coalesce(p_venue, '')); p_town := btrim(coalesce(p_town, ''));
  if p_act = '' then raise exception 'Who''s playing?'; end if;
  if p_venue = '' then raise exception 'Pick the place'; end if;
  if p_day is null or p_day < v_today or p_day > v_today + 90 then raise exception 'Pick today or a day in the next three months'; end if;
  v_url := clean_show_url(p_url);
  begin v_starts := nullif(btrim(coalesce(p_time, '')), '')::time;
  exception when others then v_starts := null; end;
  update shows set act = left(p_act, 60), venue = left(p_venue, 50), town = left(p_town, 30), day = p_day, starts = v_starts, url = v_url
   where id = p_id and day >= v_today
  returning * into r;
  if r.id is null then raise exception 'That show is gone or already over'; end if;
  return json_build_object('id', r.id, 'act', r.act, 'venue', r.venue, 'town', r.town, 'day', r.day,
                           'time', to_char(r.starts, 'HH24:MI'), 'url', r.url);
exception when unique_violation then
  raise exception 'That show is already on the list';
end $$;

-- ---------- counts and your stats ----------

-- Same as before, plus one tick in the hour it was opened.
create or replace function public.log_visit(p_device text)
returns void
language plpgsql security definer set search_path = public as $$
declare v_now timestamp := now() at time zone 'America/Los_Angeles';
begin
  if p_device is null or char_length(p_device) not between 8 and 64 then return; end if;
  insert into devices (device) values (p_device) on conflict do nothing;
  insert into visits (device) values (p_device)
  on conflict (day, device) do update set views = visits.views + 1;
  if not exists (select 1 from devices where device = p_device and hidden) then
    insert into visit_hours (day, hour) values (v_now::date, extract(hour from v_now)::smallint)
    on conflict (day, hour) do update set opens = visit_hours.opens + 1;
  end if;
end $$;

create or replace function public.today_counts()
returns json
language sql stable security definer set search_path = public as $$
  with t as (select (now() at time zone 'America/Los_Angeles')::date as d)
  select json_build_object(
    'people', (select count(*)               from visits v join devices dv on dv.device = v.device, t where v.day = t.d and not dv.hidden),
    'views',  (select coalesce(sum(v.views),0) from visits v join devices dv on dv.device = v.device, t where v.day = t.d and not dv.hidden),
    'soups',  (select count(*)               from soups s, t where s.day = t.d)
  );
$$;

create or replace function public.log_share(p_device text, p_kind text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_device is null or char_length(p_device) not between 8 and 64 then return; end if;
  if p_kind not in ('opened', 'shared', 'copied', 'tickets') then return; end if;
  insert into share_taps (kind, device) values (p_kind, p_device)
  on conflict (day, kind, device) do update set taps = least(share_taps.taps + 1, 50);
end $$;

create or replace function public.log_tab(p_device text, p_tab text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_device is null or char_length(p_device) not between 8 and 64 then return; end if;
  if p_tab not in ('soups', 'tunes') then return; end if;
  insert into tab_views (tab, device) values (p_tab, p_device)
  on conflict (day, tab, device) do update set views = least(tab_views.views + 1, 200);
end $$;

create or replace function public.log_post(p_device text, p_what text, p_restaurant boolean default false)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_device is null or char_length(p_device) not between 8 and 64 then return; end if;
  if p_what not in ('soup', 'show', 'edit') then return; end if;
  insert into post_taps (what, who, device) values (p_what, case when p_restaurant then 'restaurant' else 'person' end, p_device)
  on conflict (day, what, who, device) do update set posts = least(post_taps.posts + 1, 50);
end $$;

create or replace function public.make_stats_link(p_site text default 'https://soupsandtunes.com/stats/')
returns text
language plpgsql security definer set search_path = public as $$
declare k text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  insert into stats_keys (id, key_hash) values (1, key_fingerprint(k))
  on conflict (id) do update set key_hash = excluded.key_hash, created_at = now();
  return p_site || '#k=' || k;
end $$;

-- Everything the stats page draws, in one go. Totals only; your phone (devices.hidden) left out.
create or replace function public.owner_stats(p_key text)
returns json
language plpgsql stable security definer set search_path = public as $$
declare v_today date := (now() at time zone 'America/Los_Angeles')::date;
begin
  if not exists (select 1 from stats_keys where key_hash = key_fingerprint(p_key)) then
    raise exception 'This stats link isn''t right (or a newer one was made)';
  end if;
  return json_build_object(
    'today', v_today,
    'days', coalesce((select json_agg(x order by x.day) from (
        select g.day::date as day,
               count(v.device) filter (where not d.hidden)                         as people,
               count(v.device) filter (where not d.hidden and d.first_day = g.day) as new_people,
               coalesce(sum(v.views) filter (where not d.hidden), 0)               as views,
               (select count(*) from soups s where s.day = g.day)                  as soups
        from generate_series(v_today - 29, v_today, interval '1 day') g(day)
        left join visits v on v.day = g.day
        left join devices d on d.device = v.device
        group by g.day) x), '[]'),
    'hours', coalesce((select json_agg(x order by x.hour) from (
        select h.hour, coalesce(sum(vh.opens), 0) as opens
        from generate_series(0, 23) h(hour)
        left join visit_hours vh on vh.hour = h.hour and vh.day > v_today - 30
        group by h.hour) x), '[]'),
    'weekdays', coalesce((select json_agg(x order by x.dow) from (
        select w.dow, coalesce(sum(vh.opens), 0) as opens
        from generate_series(1, 7) w(dow)
        left join visit_hours vh on extract(isodow from vh.day) = w.dow and vh.day > v_today - 30
        group by w.dow) x), '[]'),
    'shares', coalesce((select json_agg(x) from (
        select k.kind,
               count(distinct s.device) filter (where s.device is not null) as people,
               coalesce(sum(s.taps), 0)                                     as times
        from unnest(array['opened', 'shared', 'copied', 'tickets']) k(kind)
        left join share_taps s on s.kind = k.kind and s.day > v_today - 30
             and not exists (select 1 from devices d where d.device = s.device and d.hidden)
        group by k.kind) x), '[]'),
    'tabs', coalesce((select json_agg(x) from (
        select t.tab,
               count(distinct v.device) filter (where v.device is not null) as people,
               coalesce(sum(v.views), 0)                                    as views,
               count(distinct v.device) filter (where v.day > v_today - 7)  as people_week
        from unnest(array['soups', 'tunes']) t(tab)
        left join tab_views v on v.tab = t.tab and v.day > v_today - 30
             and not exists (select 1 from devices d where d.device = v.device and d.hidden)
        group by t.tab) x), '[]'),
    'posts', coalesce((select json_agg(x) from (
        select w.what,
               coalesce(sum(p.posts) filter (where p.who = 'restaurant'), 0)                 as restaurant,
               coalesce(sum(p.posts) filter (where p.who = 'person' and d.hidden), 0)        as you,
               coalesce(sum(p.posts) filter (where p.who = 'person' and d.hidden is not true), 0) as others,
               count(distinct p.device) filter (where p.who = 'person' and d.hidden is not true)  as other_people
        from unnest(array['soup', 'show', 'edit']) w(what)
        left join post_taps p on p.what = w.what and p.day > v_today - 30
        left join devices d on d.device = p.device
        group by w.what) x), '[]'),
    'shows_posted_ahead', (select count(*) from shows where day >= v_today),
    'phone_marked', exists (select 1 from devices where hidden),
    'all_time', json_build_object(
        'people', (select count(*) from devices where not hidden),
        'views',  (select coalesce(sum(v.views), 0) from visits v join devices d on d.device = v.device where not d.hidden),
        'soups',  (select count(*) from soups))
  );
end $$;

-- ---------- the health check ----------
-- select * from health_check();   -> one row per piece, ok or MISSING.
create or replace function public.health_check()
returns table (piece text, status text)
language sql stable set search_path = public as $$
  with want(piece, kind) as (values
    ('restaurants','table'),('soups','table'),('specials','table'),('menu_checks','table'),('restaurant_keys','table'),
    ('shows','table'),('post_salt','table'),('post_log','table'),('devices','table'),('visits','table'),
    ('visit_hours','table'),('share_taps','table'),('stats_keys','table'),('tab_views','table'),('post_taps','table'),
    ('todays_menu','view'),('todays_notes','view'),('todays_soups','view'),('upcoming_shows','view'),
    ('daily_stats','view'),('busy_hours','view'),('busy_weekdays','view'),('share_stats','view'),('share_totals','view'),
    ('post_menu','function'),('check_menu','function'),('post_soup','function'),('add_restaurant','function'),
    ('post_show','function'),('fix_show','function'),('log_visit','function'),('log_share','function'),
    ('log_tab','function'),('log_post','function'),
    ('today_counts','function'),('owner_stats','function'),('make_stats_link','function'),('make_restaurant_link','function'))
  select w.kind || ' ' || w.piece,
         case when (w.kind = 'table'    and to_regclass('public.' || w.piece) is not null)
                or (w.kind = 'view'     and to_regclass('public.' || w.piece) is not null)
                or (w.kind = 'function' and exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                                                    where n.nspname = 'public' and p.proname = w.piece))
              then 'ok' else 'MISSING' end
  from want w
  union all
  select 'hourly visit counting', case when pg_get_functiondef('public.log_visit(text)'::regprocedure) like '%visit_hours%' then 'ok' else 'MISSING' end
  union all
  select 'your phone left out of the numbers', case when exists (select 1 from devices where hidden) then 'ok' else 'not set yet (see the top of this file)' end
$$;


-- ============================================================================================
-- 4. AUTOMATIC CHECKS (run on every post: keep it kind, and the hourly limit)
-- ============================================================================================
drop trigger if exists soups_kind on public.soups;
create trigger soups_kind before insert or update of soup, special on public.soups
  for each row execute function public.check_kind();
drop trigger if exists restaurants_kind on public.restaurants;
create trigger restaurants_kind before insert or update of name on public.restaurants
  for each row execute function public.check_kind();
drop trigger if exists shows_kind on public.shows;
create trigger shows_kind before insert or update of act, venue on public.shows
  for each row execute function public.check_kind_show();
drop trigger if exists soups_rate on public.soups;
create trigger soups_rate before insert on public.soups for each row execute function public.check_rate();
drop trigger if exists restaurants_rate on public.restaurants;
create trigger restaurants_rate before insert on public.restaurants for each row execute function public.check_rate();
drop trigger if exists shows_rate on public.shows;
create trigger shows_rate before insert on public.shows for each row execute function public.check_rate();
drop trigger if exists shows_rate_fix on public.shows;
create trigger shows_rate_fix before update on public.shows for each row execute function public.check_rate();


-- ============================================================================================
-- 5. PERMISSIONS (who may call what)
-- ============================================================================================
-- The app (anyone) can read these lists:

grant select on public.todays_soups, public.todays_menu, public.todays_notes, public.upcoming_shows to anon, authenticated;
-- Only you, in the SQL Editor, can read these numbers:
revoke all on public.daily_stats, public.busy_hours, public.busy_weekdays, public.share_stats, public.share_totals from anon, authenticated;
-- The app (anyone) can call these:
revoke execute on function public.add_restaurant(text, text, text, double precision, double precision) from public;
grant  execute on function public.add_restaurant(text, text, text, double precision, double precision) to anon, authenticated;
revoke execute on function public.restaurant_for_key(text) from public;
grant  execute on function public.restaurant_for_key(text) to anon, authenticated;
revoke execute on function public.post_menu(uuid, jsonb, text, text) from public;
grant  execute on function public.post_menu(uuid, jsonb, text, text) to anon, authenticated;
revoke execute on function public.check_menu(uuid, integer) from public;
grant  execute on function public.check_menu(uuid, integer) to anon, authenticated;
revoke execute on function public.post_soup(uuid, text, text, text, text, integer) from public;
grant  execute on function public.post_soup(uuid, text, text, text, text, integer) to anon, authenticated;
revoke execute on function public.check_soup(uuid, integer) from public;
grant  execute on function public.check_soup(uuid, integer) to anon, authenticated;
revoke execute on function public.set_always_soup(uuid, text) from public;
grant  execute on function public.set_always_soup(uuid, text) to anon, authenticated;
revoke execute on function public.post_show(text, text, text, date, text, text) from public;
grant  execute on function public.post_show(text, text, text, date, text, text) to anon, authenticated;
revoke execute on function public.fix_show(uuid, text, text, text, date, text, text) from public;
grant  execute on function public.fix_show(uuid, text, text, text, date, text, text) to anon, authenticated;
revoke execute on function public.log_visit(text) from public;
grant  execute on function public.log_visit(text) to anon, authenticated;
revoke execute on function public.today_counts() from public;
grant  execute on function public.today_counts() to anon, authenticated;
revoke execute on function public.log_share(text, text) from public;
grant  execute on function public.log_share(text, text) to anon, authenticated;
revoke execute on function public.log_tab(text, text) from public;
grant  execute on function public.log_tab(text, text) to anon, authenticated;
revoke execute on function public.log_post(text, text, boolean) from public;
grant  execute on function public.log_post(text, text, boolean) to anon, authenticated;
revoke execute on function public.owner_stats(text) from public;
grant  execute on function public.owner_stats(text) to anon, authenticated;
-- Only you, in the SQL Editor, can make private links:
revoke execute on function public.make_restaurant_link(text, text) from public, anon, authenticated;
revoke execute on function public.make_stats_link(text) from public, anon, authenticated;
revoke execute on function public.health_check() from public, anon, authenticated;

commit;

select 'Gorge Bowl database is up to date' as result;
