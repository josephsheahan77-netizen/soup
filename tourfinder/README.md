# Tour finder (a test)

Separate from Soups & Tunes; nothing in the app uses this.

Idea: follow a few bands, read their tours from their own websites, and collect every venue they
play. Those venues become a list you can search when you're in a new town, and their own calendars
show other shows in the same style.

- `bands.json`: the bands and how each one's tour page works.
- `fetch-tours.mjs`: reads the tours. Run: `NODE_USE_ENV_PROXY=1 node tourfinder/fetch-tours.mjs`
- `tours.json`: every upcoming show found. `venues.json`: each venue once, who plays there, who shares the bill.

Next: find each venue's website and check whether its calendar can be read.

## Weekly scan
`.github/workflows/tours.yml` runs every Monday morning (it only runs once it's on main).
- It reads every band in `bands.json` from the band's own website.
- It writes `new-this-week.md` with new shows (Northwest first) and bands sharing a bill that aren't on the list yet.
- When there are new shows, it opens a "New shows booked" issue, so GitHub emails you.

**Adding bands:** any similar band that turns up on a co-bill or a festival gets its own website checked before it's added. Tour dates come from the band's own site, not ticket or listing sites. Bands with no site of their own are marked `screenshot`.

## Venues
`venues-northwest.json` lists Joe's Northwest venues, with how each one's calendar can be read.

## Adding bands and venues from the page
The private page has an **Add** tab. People paste a band's or venue's website, or share it to the page from an Android phone.
- Links go into Supabase. Run `supabase/tour-finder.sql` once in the SQL Editor to set that up.
- Every Monday, `add-links.mjs` checks each new link's own website. It works out how that site lists its dates and adds the band to `bands.json` if it can read them; venues go into `venues-northwest.json`.
- Anything it can't read shows under "Added from the page" in `new-this-week.md`, marked "needs a look".

## Regions
The page groups shows by region: Northwest, California & Nevada, Mountain West, Midwest, South, Northeast, Elsewhere. Each person picks their own home base, and that choice stays on their phone.

## Venue calendars
`venue-shows.mjs` reads the calendar of every venue in `venues-northwest.json` that has a `feed`, and writes `venue-shows.json`. It runs in the Monday scan.
- Calendar types: Etix pages, standard event data (Tixr), WordPress events calendar, McMenamins pages, plus the iCal, Squarespace, Wix and event-calendar-app readers from Tunes.
- It drops trivia, talks, closures and the like, but always keeps a show in a style you like. Run it with `SHOW_DROPPED=1` to see what was dropped.
- Shows by your bands are marked, and the page adds them to Shows. Bands like Fruition and Boot Juice, whose own sites can't be read, still turn up that way.
- Styles (bluegrass, Americana, jam) come from words in the show's name or the venue's own tags, so many shows have none.
