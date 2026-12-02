-- Gorge Bowl: what time of day people open the app (for planning ads and reminders).
-- Only a tally per hour, Pacific time: "9 am: 14 opens". No phone IDs are stored here.
-- Phones marked hidden (yours) aren't counted. Run AFTER visits.sql. Safe to run again.
--
-- See it:
--   select * from busy_hours;      -- last 30 days, by hour of the day
--   select * from busy_weekdays;   -- last 30 days, by day of the week

begin;

create table if not exists public.visit_hours (
  day   date     not null,
  hour  smallint not null check (hour between 0 and 23),
  opens integer  not null default 1,
  primary key (day, hour)
);
alter table public.visit_hours enable row level security;   -- no policies: only you can read it
revoke all on public.visit_hours from anon, authenticated;

alter table public.devices add column if not exists hidden boolean not null default false;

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
revoke execute on function public.log_visit(text) from public;
grant execute on function public.log_visit(text) to anon, authenticated;

-- By hour of the day, last 30 days.
create or replace view public.busy_hours with (security_invoker = true) as
  select to_char(make_time(hour, 0, 0), 'FMHH12 am') as time_of_day,
         sum(opens)                                 as opens,
         round(100.0 * sum(opens) / nullif((select sum(opens) from visit_hours
               where day >= (now() at time zone 'America/Los_Angeles')::date - 30), 0)) as percent
  from visit_hours
  where day >= (now() at time zone 'America/Los_Angeles')::date - 30
  group by hour
  order by hour;
revoke all on public.busy_hours from anon, authenticated;

-- By day of the week, last 30 days.
create or replace view public.busy_weekdays with (security_invoker = true) as
  select to_char(day, 'FMDay') as weekday, sum(opens) as opens
  from visit_hours
  where day >= (now() at time zone 'America/Los_Angeles')::date - 30
  group by to_char(day, 'FMDay'), extract(isodow from day)
  order by extract(isodow from day);
revoke all on public.busy_weekdays from anon, authenticated;

commit;
