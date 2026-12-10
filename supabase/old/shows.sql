-- Gorge Bowl: live music ("Tunes tonight"). Anyone can post a show; it drops off after its day.
-- Run AFTER keep-it-kind.sql and rate-limit.sql: SQL Editor > New query > paste > Run. Safe to run again.
-- Shows from venue calendars don't go here: they come in once a day as tunes/shows.json.
--
-- Quick fixes (run in the SQL Editor):
--   see what's posted:    select * from shows where day >= current_date order by day;
--   remove one:           delete from shows where id = 'paste-the-id-here';

begin;

create table if not exists public.shows (
  id         uuid primary key default gen_random_uuid(),
  act        text not null check (char_length(act) between 1 and 60),
  venue      text not null check (char_length(venue) between 1 and 50),
  town       text not null default '' check (char_length(town) <= 30),
  day        date not null,
  starts     time,
  created_at timestamptz not null default now()
);
-- The same act at the same place on the same day only counts once.
create unique index if not exists shows_once on public.shows (day, lower(venue), lower(act));

alter table public.shows enable row level security;
drop policy if exists "anyone can read shows" on public.shows;
create policy "anyone can read shows" on public.shows for select using (true);
revoke all on public.shows from anon, authenticated;
grant select on public.shows to anon, authenticated;

-- What the app reads: today through the next 60 days.
create or replace view public.upcoming_shows with (security_invoker = true) as
  select id, act, venue, town, day, to_char(starts, 'HH24:MI') as time
  from public.shows
  where day between (now() at time zone 'America/Los_Angeles')::date
                and (now() at time zone 'America/Los_Angeles')::date + 60;
grant select on public.upcoming_shows to anon, authenticated;

-- Keep it kind: same rules as soups (no links, phone numbers, shouting, crude words or complaints).
create or replace function public.check_kind_show() returns trigger
language plpgsql set search_path = public as $$
begin
  if not kind_text(new.act) or not kind_text(new.venue) then
    raise exception 'Keep it about the music, please';
  end if;
  return new;
end $$;
drop trigger if exists shows_kind on public.shows;
create trigger shows_kind before insert or update of act, venue on public.shows
  for each row execute function public.check_kind_show();

-- Same posting limit as soups (20 an hour from one connection).
drop trigger if exists shows_rate on public.shows;
create trigger shows_rate before insert on public.shows for each row execute function public.check_rate();

-- The only way to add a show.
create or replace function public.post_show(
  p_act text, p_venue text, p_town text default '', p_day date default null, p_time text default null)
returns json
language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'America/Los_Angeles')::date; v_day date; v_starts time; r shows;
begin
  p_act := btrim(coalesce(p_act, '')); p_venue := btrim(coalesce(p_venue, '')); p_town := btrim(coalesce(p_town, ''));
  v_day := coalesce(p_day, v_today);
  if p_act = '' then raise exception 'Who''s playing?'; end if;
  if p_venue = '' then raise exception 'Pick the place'; end if;
  if v_day < v_today or v_day > v_today + 90 then raise exception 'Pick today or a day in the next three months'; end if;
  begin v_starts := nullif(btrim(coalesce(p_time, '')), '')::time;
  exception when others then v_starts := null; end;
  insert into shows (act, venue, town, day, starts)
  values (left(p_act, 60), left(p_venue, 50), left(p_town, 30), v_day, v_starts)
  on conflict do nothing
  returning * into r;
  if r.id is null then   -- already posted: hand back the one that's there
    select * into r from shows where day = v_day and lower(venue) = lower(left(p_venue, 50)) and lower(act) = lower(left(p_act, 60));
  end if;
  return json_build_object('id', r.id, 'act', r.act, 'venue', r.venue, 'town', r.town, 'day', r.day,
                           'time', to_char(r.starts, 'HH24:MI'));
end $$;
revoke execute on function public.post_show(text, text, text, date, text) from public;
grant execute on function public.post_show(text, text, text, date, text) to anon, authenticated;

commit;
