-- Next Show: links people add on the private page (bands, venues, playlists, festivals).
-- Separate from Soups & Tunes (gorge-bowl.sql). Safe to run again.
-- Paste all of this into Supabase > SQL Editor > Run.
--
-- Nobody's name is stored: just the link, band or venue, and an optional name for it.
-- The weekly scan reads the list, checks each site, and adds what it can read.

create table if not exists public.tf_links (
  id         bigint generated always as identity primary key,
  url        text not null,
  kind       text not null,
  name       text,
  created_at timestamptz not null default now()
);
create unique index if not exists tf_links_url on public.tf_links (lower(url));
-- A festival's band names, pasted by hand when its website shows the lineup as pictures.
alter table public.tf_links add column if not exists names text;
-- Which kinds of link are allowed (re-made each run, so new kinds can be added).
alter table public.tf_links drop constraint if exists tf_links_kind_check;
alter table public.tf_links add constraint tf_links_kind_check check (kind in ('band', 'venue', 'playlist', 'festival'));

alter table public.tf_links enable row level security;
revoke all on public.tf_links from anon, authenticated;

-- Add a link. Quietly ignores junk, repeats, and floods.
drop function if exists public.tf_add(text, text, text);
create or replace function public.tf_add(p_url text, p_kind text, p_name text default null, p_names text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare v_url text := btrim(p_url);
begin
  if v_url is null or v_url !~* '^https?://[a-z0-9.-]+\.[a-z]{2,}(/|$)' or char_length(v_url) > 300 then return 'bad link'; end if;
  if p_kind not in ('band', 'venue', 'playlist', 'festival') then return 'bad kind'; end if;
  if (select count(*) from tf_links where created_at > now() - interval '1 day') >= 100 then return 'busy'; end if;
  insert into tf_links (url, kind, name, names)
  values (v_url, p_kind, nullif(left(btrim(coalesce(p_name, '')), 100), ''),
          case when p_kind = 'festival' then nullif(left(btrim(coalesce(p_names, '')), 4000), '') end)
  on conflict do nothing;
  return 'ok';
end $$;

-- The scan's list (checked every 15 minutes for new ones): links from the last 120 days.
drop function if exists public.tf_links_recent();
create or replace function public.tf_links_recent()
returns table (url text, kind text, name text, names text, added date)
language sql stable security definer set search_path = public as $$
  select url, kind, name, names, created_at::date from tf_links
  where created_at > now() - interval '120 days' order by created_at;
$$;

revoke execute on function public.tf_add(text, text, text, text) from public;
revoke execute on function public.tf_links_recent() from public;
grant execute on function public.tf_add(text, text, text, text) to anon, authenticated;
grant execute on function public.tf_links_recent() to anon, authenticated;

select 'Next Show is set up (playlists and festivals too)' as done;
