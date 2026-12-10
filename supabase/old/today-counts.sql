-- Gorge Bowl: today's totals for the line at the bottom of the app
-- ("Today: 37 people looked · 52 views · 5 soups posted").
-- Shares only three numbers for today (Pacific time). No phone IDs; hidden phones (yours) left out.
-- Run AFTER visits.sql. Safe to run again.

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
revoke execute on function public.today_counts() from public;
grant execute on function public.today_counts() to anon, authenticated;
