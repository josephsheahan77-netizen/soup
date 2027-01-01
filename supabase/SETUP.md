# Turning on the shared soup database

Gorge Bowl uses **Supabase** (free plan) so everyone sees the same restaurants and soups.
Until it's set up, the app still works but saves only on each device.

## 1. Create the project (about 5 minutes)
1. Go to **supabase.com** and sign up (GitHub sign-in is easiest).
2. Click **New project**.
   - Name: `gorge-bowl`
   - Database password: click **Generate**, then save it somewhere safe (the app doesn't need it).
   - Region: **West US (Oregon)**
3. Wait a minute or two while it sets up.

## 2. Create everything: one file
1. In the left sidebar, open **SQL Editor** → **New query**.
2. Paste in **everything** from [`gorge-bowl.sql`](gorge-bowl.sql) and click **Run**.
3. It ends by saying **"Gorge Bowl database is up to date"**.

That one file is the whole database: tables, the rules, kindness filter, posting limit, visitor and
share counts, Tunes, restaurant links and your stats. **Run it again any time** (after a change, or
if something seems off). It only adds what's missing and refreshes the code; it never deletes
restaurants, soups, shows or counts.

Check it any time: `select * from health_check();` lists each piece as ok or MISSING.

The old step-by-step files (setup.sql, shows.sql, visits.sql...) are in [`old/`](old/) for the record
only. Don't run them: everything they did is in `gorge-bowl.sql`.

## 3. Connect the app
1. Open **Project Settings** → **API Keys** (on older projects: **Project Settings** → **API**).
2. Copy the **Project URL** (looks like `https://abcd1234.supabase.co`).
3. Copy the **publishable** key (starts with `sb_publishable_`) or, on older projects, the **anon public** key (starts with `eyJ`).
   - These two are meant to be public: they're built into every visitor's browser. The database rules in `gorge-bowl.sql` decide what the public can do.
   - **Never** share the `service_role` / secret key.
4. In `index.html`, fill them in near the top of the script:
   ```js
   const DB_URL = "https://abcd1234.supabase.co";
   const DB_KEY = "sb_publishable_...";
   ```
5. Commit. GitHub Pages updates in a minute or two.

## What the public can and can't do
- **Can:** see restaurants, today's soups and upcoming shows; add a restaurant; post soups; tap ✓; post or edit a show.
- **Can't:** edit or delete anything directly; see visitor or share numbers; post crude words, links in soups,
  phone numbers or shouting; post more than 20 things an hour from one connection; overwrite what a restaurant posted that day.
- "Today" is Pacific time.

# Your stats page (graphs)
In the SQL Editor run `select make_stats_link();`, open the link it gives you on your phone, and bookmark it.
It shows people per day, time of day, day of the week and sharing. Run it again for a new link
(the old one stops working). See it with sample numbers: soupsandtunes.com/stats/#demo

The same numbers as tables, in the SQL Editor:
```sql
select * from daily_stats order by day desc limit 14;   -- visitors, new visitors, views, soups posted
select * from busy_hours;                               -- time of day, last 30 days
select * from busy_weekdays;                            -- day of the week, last 30 days
select * from share_totals;                             -- shares, link copies, ticket taps
```
Your own phone is left out (devices.hidden). The line for that is at the top of `gorge-bowl.sql`.

# Restaurant links (verified restaurants)
Each restaurant can get a private link from you. Opening it on their phone makes that phone post as the
restaurant ("Posted by the restaurant", and customers can't overwrite it that day).
1. Make sure the restaurant is in the app.
2. SQL Editor: `select make_restaurant_link('pFriem Family Brewers');` (the exact name).
3. Text the link to the restaurant. Lost phone or staff change? Run it again; the old link stops working.

# Tunes: where shows come from
- Venue calendars come in every morning through `.github/workflows/shows.yml`, which writes `tunes/shows.json`.
  To run it right away: GitHub → **Actions** → **Update shows** → **Run workflow**.
- Shows people post (and edit) in the app are saved in the `shows` table.
- Add a show by hand in `tunes/manual.json`. Remove a posted show: `delete from shows where id = '...';`

# Quick fixes (SQL Editor one-liners)

Remove today's soup posts for a restaurant (e.g. something rude got through):
```sql
delete from soups where restaurant_id = (select id from restaurants where name ilike '%calzone%')
  and (now() at time zone 'America/Los_Angeles')::date between day and until_day;
```

Rename a restaurant:
```sql
update restaurants set name = 'Trillium Tavern' where name ilike '%trillium%';
```

Remove a restaurant (and its soups): find its id with
`select id, name, town from restaurants order by name;` then `delete from restaurants where id = '...';`

# Housekeeping
- Free projects pause after a week with no visits. If that happens, open the project in Supabase and click **Restore**.
- To remove a restaurant or a bad post you can also use **Table Editor** → select the row → delete.

# Turning on the photo reader (snap the soup board)

**Currently off, and the photo button is removed from the app.** The function code is kept here; after the steps below, the photo button needs to be added back to the app.

When someone snaps a photo of the soup board, the app sends it to a small function in your
Supabase project. That function asks Claude (Anthropic's AI) to read the board and fills in the
soup for them. Until this is set up, the app still works: people just type the soup.

## 1. Get an Anthropic API key
1. Go to **platform.claude.com** and sign up.
2. Add a little prepaid credit under **Billing** (start with $5).
3. Under **Settings → Limits**, set a **monthly spend limit** (for example $20) so costs can never surprise you.
4. Open **API Keys** → **Create Key**, name it `gorge-bowl`, and copy it (starts with `sk-ant-`).
   Keep it private: it goes only into Supabase, never into the app or GitHub.

## 2. Add the key to Supabase
1. In Supabase, open **Edge Functions** → **Secrets** (sometimes under **Project Settings → Edge Functions**).
2. Add a secret named `ANTHROPIC_API_KEY` with the key as its value. Save.

## 3. Create the function
1. In Supabase, open **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Name it exactly `read-soup-board`.
3. Replace the sample code with everything in [`functions/read-soup-board/index.ts`](functions/read-soup-board/index.ts) and click **Deploy**.
4. Open the function's **Details** (or settings) and turn **off** "Verify JWT" / "Enforce JWT verification".
   The app's public key isn't the kind that check expects. The function protects itself instead:
   it only answers the Gorge Bowl site, rejects oversized photos, and your spend limit caps costs.

## 4. Try it
Open the app on your phone, tap **Post a soup** → **Snap the soup board**, and take a photo of a board.
In a few seconds the soup should fill in with "Read from the board. Check it, then tap Post."

## Cost
Each photo costs roughly 1 to 2 cents. 50 photos a day is about $15 to $30 a month.

# Next Show photo reader (bands from a playlist screenshot or poster)

On Next Show, "📷 Add bands from a photo" sends the picture to a small function in your Supabase
project. The function asks Claude to list the band names, and the page shows them as a checklist.
The photo isn't saved. Until this is set up, the button just says the photo reader isn't switched on yet.

It uses the same Anthropic key as the soup-board reader above.

1. If you haven't yet, do steps 1 and 2 of the soup-board reader: get an Anthropic API key, set a
   monthly spend limit, and add it in Supabase as the secret `ANTHROPIC_API_KEY`.
2. In Supabase, open **Edge Functions** → **Deploy a new function** → **Via Editor**.
3. Name it exactly `read-band-photo`.
4. Replace the sample code with everything in [`functions/read-band-photo/index.ts`](functions/read-band-photo/index.ts) and click **Deploy**.
5. In the function's **Details** (or settings), turn **off** "Verify JWT" / "Enforce JWT verification".
   The function protects itself: it only answers soupsandtunes.com, rejects oversized photos, and your
   spend limit caps costs.
6. Try it: open Next Show, tap **📷 Add bands from a photo** under Find a band, and pick a screenshot of a playlist.

Cost: roughly 1 to 3 cents a photo.
