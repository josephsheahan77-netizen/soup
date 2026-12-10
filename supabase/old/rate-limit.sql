-- Gorge Bowl: a generous posting limit, so one spammer can't flood the board.
-- Up to 20 new soups or restaurants per hour from one internet connection. Normal people never hit it.
-- Privacy: the connection address is never stored. Only a scrambled fingerprint (with a secret
-- salt and the date mixed in) is kept, and anything older than a day is deleted.
-- Run once in Supabase: SQL Editor > New query > paste > Run. Safe to run again.

create table if not exists public.post_salt (salt text not null);
insert into public.post_salt (salt)
  select replace(gen_random_uuid()::text, '-', '') where not exists (select 1 from public.post_salt);
create table if not exists public.post_log (
  bucket text not null,
  at     timestamptz not null default now()
);
create index if not exists post_log_bucket_at on public.post_log (bucket, at);
alter table public.post_salt enable row level security;   -- no policies: the public can't see these
alter table public.post_log  enable row level security;
revoke all on public.post_salt, public.post_log from anon, authenticated;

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

drop trigger if exists soups_rate on public.soups;
create trigger soups_rate before insert on public.soups for each row execute function public.check_rate();
drop trigger if exists restaurants_rate on public.restaurants;
create trigger restaurants_rate before insert on public.restaurants for each row execute function public.check_rate();
