-- Next Show, privacy step 1: links people add stay private.
-- Run this ONCE in Supabase > SQL Editor, after reading it. Safe to run again. Nothing is deleted.
--
-- What it does:
--   1. Each added link gets a random ID. Public files only ever show that ID, never the link.
--   2. The old public list of added links (tf_links_recent) is switched off.
--   3. The daily GitHub job gets its own key. The key opens only three small job functions
--      (approved links, counts, record a result). The database keeps only a scrambled copy of it.
--   4. You approve links by ticking "approved" in Table Editor > tf_links.
--
-- After running it:  select tf_new_job_key();   -- shows a key ONCE; save it as the GitHub secret TF_JOB_KEY.

-- 1. New columns (existing rows get a random ID automatically).
alter table public.tf_links add column if not exists sub_id   uuid not null default gen_random_uuid();
alter table public.tf_links add column if not exists approved boolean not null default false;
alter table public.tf_links add column if not exists told     boolean not null default false;  -- counted in an email already
alter table public.tf_links add column if not exists checked  date;
alter table public.tf_links add column if not exists result   text;
create unique index if not exists tf_links_sub on public.tf_links (sub_id);

-- 2. Nobody can read the list with the public key any more.
revoke execute on function public.tf_links_recent() from anon, authenticated, public;
drop function if exists public.tf_links_recent();

-- Add a link from the page. Returns {"status":"ok","id":"<random id>"}; the phone keeps the ID.
-- (If the same link was added before, it returns that link's ID.)
create or replace function public.tf_submit(p_url text, p_kind text, p_name text default null, p_names text default null)
returns json
language plpgsql security definer set search_path = public as $$
declare v_said text; v_id uuid;
begin
  v_said := tf_add(p_url, p_kind, p_name, p_names);
  if v_said <> 'ok' then return json_build_object('status', v_said); end if;
  select sub_id into v_id from tf_links where lower(url) = lower(btrim(p_url));
  return json_build_object('status', 'ok', 'id', v_id);
end $$;
revoke execute on function public.tf_submit(text, text, text, text) from public;
grant  execute on function public.tf_submit(text, text, text, text) to anon, authenticated;

-- 3. The job key. Only the scrambled copy is stored.
create table if not exists public.tf_job_keys (key_hash text primary key, created_at timestamptz not null default now());
alter table public.tf_job_keys enable row level security;
revoke all on public.tf_job_keys from anon, authenticated;

create or replace function public.tf_job_ok(p_key text)
returns boolean language sql stable security definer set search_path = public as $$
  select p_key is not null and char_length(p_key) >= 32
     and exists (select 1 from tf_job_keys where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex'));
$$;
revoke execute on function public.tf_job_ok(text) from public, anon, authenticated;

-- Make a new key (replaces any old one). Run it yourself in the SQL Editor; the website can't.
create or replace function public.tf_new_job_key()
returns text language plpgsql security definer set search_path = public as $$
declare v text := encode(sha256(convert_to(gen_random_uuid()::text || gen_random_uuid()::text || clock_timestamp()::text, 'UTF8')), 'hex');
begin
  delete from tf_job_keys;
  insert into tf_job_keys (key_hash) values (encode(sha256(convert_to(v, 'UTF8')), 'hex'));
  return v;
end $$;
revoke execute on function public.tf_new_job_key() from public, anon, authenticated;

-- Approved links not checked yet (the job opens only these).
create or replace function public.tf_job_links(p_key text)
returns table (id uuid, url text, kind text, name text, names text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not tf_job_ok(p_key) then raise exception 'not allowed'; end if;
  return query select l.sub_id, l.url, l.kind, l.name, l.names from tf_links l
    where l.approved and l.checked is null and l.created_at > now() - interval '120 days' order by l.created_at;
end $$;

-- How many new links wait for your OK, by kind (no links). p_mark: count them as emailed.
create or replace function public.tf_job_waiting(p_key text, p_mark boolean default false)
returns json language plpgsql security definer set search_path = public as $$
declare v json;
begin
  if not tf_job_ok(p_key) then raise exception 'not allowed'; end if;
  select coalesce(json_object_agg(kind, n), '{}') into v
    from (select kind, count(*) n from tf_links where not approved and not told and checked is null group by kind) k;
  if p_mark then update tf_links set told = true where not approved and not told and checked is null; end if;
  return v;
end $$;

-- Record what the job found for one link.
create or replace function public.tf_job_result(p_key text, p_id uuid, p_result text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not tf_job_ok(p_key) then raise exception 'not allowed'; end if;
  update tf_links set checked = (now() at time zone 'America/Los_Angeles')::date, result = left(p_result, 300) where sub_id = p_id;
end $$;

revoke execute on function public.tf_job_links(text), public.tf_job_waiting(text, boolean), public.tf_job_result(text, uuid, text) from public;
grant  execute on function public.tf_job_links(text), public.tf_job_waiting(text, boolean), public.tf_job_result(text, uuid, text) to anon, authenticated;

-- Links added before this change: none are opened unless you tick "approved", and they aren't
-- counted in the first email (you can still see them in Table Editor > tf_links).
update tf_links set told = true where created_at < '2027-01-02';

select 'Privacy step 1 is set up. Next: select tf_new_job_key();' as done;

-- UNDO (only if needed): brings back the old public list. The new columns can stay.
-- create or replace function public.tf_links_recent() returns table (url text, kind text, name text, names text, added date)
--   language sql stable security definer set search_path = public as $$
--   select url, kind, name, names, created_at::date from tf_links where created_at > now() - interval '120 days' order by created_at; $$;
-- grant execute on function public.tf_links_recent() to anon, authenticated;
