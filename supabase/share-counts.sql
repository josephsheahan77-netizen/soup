-- Gorge Bowl: count shares. How many people open the Share screen, actually share (text, Messages,
-- Facebook...), copy the link, or tap a show's "Tickets & info". Private: only you can see it, in the SQL Editor.
-- Same rules as the visit count: a random ID kept on the phone, no names, your own phone left out.
-- Run AFTER visits.sql: SQL Editor > New query > paste > Run. Safe to run again.
--
-- To look (SQL Editor):
--   select * from share_stats;          -- day by day, last 30 days
--   select * from share_totals;         -- all-time totals

begin;

create table if not exists public.share_taps (
  day    date not null default (now() at time zone 'America/Los_Angeles')::date,
  kind   text not null check (kind in ('opened', 'shared', 'copied', 'tickets')),
  device text not null,
  taps   int  not null default 1,
  primary key (day, kind, device)
);
alter table public.share_taps enable row level security;
revoke all on public.share_taps from anon, authenticated;   -- nobody reads or writes it directly

create or replace function public.log_share(p_device text, p_kind text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if p_device is null or char_length(p_device) not between 8 and 64 then return; end if;
  if p_kind not in ('opened', 'shared', 'copied', 'tickets') then return; end if;
  insert into share_taps (kind, device) values (p_kind, p_device)
  on conflict (day, kind, device) do update set taps = least(share_taps.taps + 1, 50);
end $$;
revoke execute on function public.log_share(text, text) from public;
grant execute on function public.log_share(text, text) to anon, authenticated;

-- Day by day, last 30 days. "people" = different phones; your phone (devices.hidden) is left out.
create or replace view public.share_stats with (security_invoker = true) as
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
revoke all on public.share_stats from anon, authenticated;

create or replace view public.share_totals with (security_invoker = true) as
  select count(distinct s.device) filter (where kind = 'opened')  as people_opened_share,
         count(distinct s.device) filter (where kind = 'shared')  as people_shared,
         count(distinct s.device) filter (where kind = 'copied')  as people_copied_link,
         coalesce(sum(taps) filter (where kind = 'shared'), 0)    as times_shared,
         coalesce(sum(taps) filter (where kind = 'copied'), 0)    as times_copied,
         coalesce(sum(taps) filter (where kind = 'tickets'), 0)   as ticket_taps
  from share_taps s
  where not exists (select 1 from devices d where d.device = s.device and d.hidden);
revoke all on public.share_totals from anon, authenticated;

commit;
