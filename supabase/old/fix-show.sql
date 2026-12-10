-- Gorge Bowl: "Fix details" on a posted show (wrong time, missing town, typo in the band's name).
-- Run AFTER shows.sql: SQL Editor > New query > paste > Run. Safe to run again.
-- Same idea as soups: anyone can correct a show, the same kindness rules apply,
-- and calendar shows (from venue websites) aren't touched; they fix themselves each morning.

begin;

-- Corrections count toward the same 20-an-hour limit as posting.
drop trigger if exists shows_rate_fix on public.shows;
create trigger shows_rate_fix before update on public.shows for each row execute function public.check_rate();

create or replace function public.fix_show(
  p_id uuid, p_act text, p_venue text, p_town text default '', p_day date default null, p_time text default null)
returns json
language plpgsql security definer set search_path = public as $$
declare v_today date := (now() at time zone 'America/Los_Angeles')::date; v_starts time; r shows;
begin
  p_act := btrim(coalesce(p_act, '')); p_venue := btrim(coalesce(p_venue, '')); p_town := btrim(coalesce(p_town, ''));
  if p_act = '' then raise exception 'Who''s playing?'; end if;
  if p_venue = '' then raise exception 'Pick the place'; end if;
  if p_day is null or p_day < v_today or p_day > v_today + 90 then raise exception 'Pick today or a day in the next three months'; end if;
  begin v_starts := nullif(btrim(coalesce(p_time, '')), '')::time;
  exception when others then v_starts := null; end;
  update shows set act = left(p_act, 60), venue = left(p_venue, 50), town = left(p_town, 30), day = p_day, starts = v_starts
   where id = p_id and day >= v_today
  returning * into r;
  if r.id is null then raise exception 'That show is gone or already over'; end if;
  return json_build_object('id', r.id, 'act', r.act, 'venue', r.venue, 'town', r.town, 'day', r.day,
                           'time', to_char(r.starts, 'HH24:MI'));
exception when unique_violation then
  raise exception 'That show is already on the list';
end $$;
revoke execute on function public.fix_show(uuid, text, text, text, date, text) from public;
grant execute on function public.fix_show(uuid, text, text, text, date, text) to anon, authenticated;

commit;
