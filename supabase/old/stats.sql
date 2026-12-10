-- Gorge Bowl: your private stats page (graphs of visitors, time of day and shares).
-- Run AFTER visits.sql, visit-hours.sql and share-counts.sql: SQL Editor > New query > paste > Run. Safe to run again.
--
-- Then make your private link (only works from the SQL Editor):
--   select make_stats_link();
-- Open the link it gives you on your phone and bookmark it. Running it again makes a new link
-- and the old one stops working. The page only gets totals: no phone IDs, nothing about anyone.

begin;

create table if not exists public.stats_keys (
  id         int  primary key default 1 check (id = 1),   -- just one: yours
  key_hash   text not null,
  created_at timestamptz not null default now()
);
alter table public.stats_keys enable row level security;   -- no policies: the public can't see it
revoke all on public.stats_keys from anon, authenticated;

create or replace function public.key_fingerprint(p_key text)
returns text language sql immutable set search_path = public as $$
  select encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')
$$;

create or replace function public.make_stats_link(p_site text default 'https://soupsandtunes.com/stats/')
returns text
language plpgsql security definer set search_path = public as $$
declare k text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  insert into stats_keys (id, key_hash) values (1, key_fingerprint(k))
  on conflict (id) do update set key_hash = excluded.key_hash, created_at = now();
  return p_site || '#k=' || k;
end $$;
revoke execute on function public.make_stats_link(text) from public, anon, authenticated;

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
    'all_time', json_build_object(
        'people', (select count(*) from devices where not hidden),
        'views',  (select coalesce(sum(v.views), 0) from visits v join devices d on d.device = v.device where not d.hidden),
        'soups',  (select count(*) from soups))
  );
end $$;
revoke execute on function public.owner_stats(text) from public;
grant execute on function public.owner_stats(text) to anon, authenticated;

commit;
