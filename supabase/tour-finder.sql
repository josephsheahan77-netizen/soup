-- Tour finder: links people add from the private page ("Add a band or venue").
-- Separate from Soups & Tunes (gorge-bowl.sql). Safe to run again.
-- Paste all of this into Supabase > SQL Editor > Run.
--
-- Nobody's name is stored: just the link, band or venue, and an optional name for it.
-- The weekly scan reads the list, checks each site, and adds what it can read.

create table if not exists public.tf_links (
  id         bigint generated always as identity primary key,
  url        text not null,
  kind       text not null check (kind in ('band', 'venue')),
  name       text,
  created_at timestamptz not null default now()
);
create unique index if not exists tf_links_url on public.tf_links (lower(url));

alter table public.tf_links enable row level security;
revoke all on public.tf_links from anon, authenticated;

-- Add a link. Quietly ignores junk, repeats, and floods.
create or replace function public.tf_add(p_url text, p_kind text, p_name text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare v_url text := btrim(p_url);
begin
  if v_url is null or v_url !~* '^https?://[a-z0-9.-]+\.[a-z]{2,}(/|$)' or char_length(v_url) > 300 then return 'bad link'; end if;
  if p_kind not in ('band', 'venue') then return 'bad kind'; end if;
  if (select count(*) from tf_links where created_at > now() - interval '1 day') >= 100 then return 'busy'; end if;
  insert into tf_links (url, kind, name)
  values (v_url, p_kind, nullif(left(btrim(coalesce(p_name, '')), 100), ''))
  on conflict do nothing;
  return 'ok';
end $$;

-- The weekly scan's list: links from the last 120 days.
create or replace function public.tf_links_recent()
returns table (url text, kind text, name text, added date)
language sql stable security definer set search_path = public as $$
  select url, kind, name, created_at::date from tf_links
  where created_at > now() - interval '120 days' order by created_at;
$$;

revoke execute on function public.tf_add(text, text, text) from public;
revoke execute on function public.tf_links_recent() from public;
grant execute on function public.tf_add(text, text, text) to anon, authenticated;
grant execute on function public.tf_links_recent() to anon, authenticated;

select 'Tour finder is set up' as done;
