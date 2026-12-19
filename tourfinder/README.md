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
