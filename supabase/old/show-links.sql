-- Gorge Bowl: an optional tickets / info link on posted shows.
-- Run AFTER shows.sql and fix-show.sql: SQL Editor > New query > paste > Run. Safe to run again.
-- Links must start with http:// or https://, link shorteners are refused (so the site name people
-- see is where the link really goes), and the app shows that site name next to the link.

begin;

alter table public.shows add column if not exists url text check (url is null or char_length(url) <= 300);

create or replace view public.upcoming_shows with (security_invoker = true) as
  select id, act, venue, town, day, to_char(starts, 'HH24:MI') as time, url
  from public.shows
  where day between (now() at time zone 'America/Los_Angeles')::date
                and (now() at time zone 'America/Los_Angeles')::date + 60;
grant select on public.upcoming_shows to anon, authenticated;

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

-- post_show and fix_show gain p_url (the old versions are replaced so the app's calls stay unambiguous).
drop function if exists public.post_show(text, text, text, date, text);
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
revoke execute on function public.post_show(text, text, text, date, text, text) from public;
grant execute on function public.post_show(text, text, text, date, text, text) to anon, authenticated;

drop function if exists public.fix_show(uuid, text, text, text, date, text);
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
revoke execute on function public.fix_show(uuid, text, text, text, date, text, text) from public;
grant execute on function public.fix_show(uuid, text, text, text, date, text, text) to anon, authenticated;

commit;
