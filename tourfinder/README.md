# Tour finder (a test)

Separate from Soups & Tunes; nothing in the app uses this.

Idea: follow a few bands, read their tours from their own websites, and collect every venue they
play. Those venues become a list you can search when you're in a new town, and their own calendars
show other shows in the same style.

- `bands.json`: the bands and how each one's tour page works.
- `fetch-tours.mjs`: reads the tours. Run: `NODE_USE_ENV_PROXY=1 node tourfinder/fetch-tours.mjs`
- `tours.json`: every upcoming show found. `venues.json`: each venue once, who plays there, who shares the bill.

Next: find each venue's website and check whether its calendar can be read.
