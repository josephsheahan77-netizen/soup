// Tour finder (a test, separate from Soups & Tunes): read each band's tour list from the band's
// own website, then gather every venue they play into one list.
//   node tourfinder/fetch-tours.mjs   ->  tourfinder/tours.json and tourfinder/venues.json
import { readFile, writeFile } from "node:fs/promises";
import { get, decode } from "../tunes/calendars.mjs";

const here = new URL(".", import.meta.url);
const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const clean = t => decode(String(t || "")).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim();
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/* Dates written on the page, like:
   Mar 21, 2027 / Kansas City, MO / Warehouse On Broadway / with Yonder Mountain String Band, ... / Tickets
   A festival shows its name before the town, and sometimes no venue. */
async function readPage({ url }) {
  const html = (await get(url)).replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const lines = html.replace(/<[^>]+>/g, "\n").split("\n").map(l => decode(l).trim()).filter(Boolean);
  const DATE = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/i;
  const TOWN = /^([A-Z][A-Za-z .'-]+),\s*([A-Z]{2})$/;
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const d = lines[i].match(DATE);
    if (!d) continue;
    const block = [];
    for (let j = i + 1; j < lines.length && j < i + 8 && !DATE.test(lines[j]); j++) {
      if (/^(tickets?|rsvp|sold out|buy|notify me|more info)$/i.test(lines[j])) break;
      block.push(lines[j]);
    }
    const t = block.findIndex(l => TOWN.test(l));
    if (t < 0) continue;
    const [, city, state] = block[t].match(TOWN);
    const before = block.slice(0, t), after = block.slice(t + 1);
    const withLine = after.find(l => /^with\s/i.test(l)) || "";
    const venue = after.find(l => !/^with\s/i.test(l)) || before[0] || "";
    out.push({ day: iso(d[3], MONTHS[d[1].slice(0, 3).toLowerCase()], d[2]), venue, city, state,
      event: before[0] && before[0] !== venue ? before[0] : undefined,
      with: withLine ? withLine.replace(/^with\s+/i, "").split(/,\s*|\s+&\s+(?=[A-Z])/).map(s => s.trim()).filter(Boolean) : [] });
  }
  return out;
}

/* The Seated tour plug-in: its own data feed, one entry per show. */
async function readSeated({ id }) {
  const d = JSON.parse(await get(`https://cdn.seated.com/api/tour/${id}?include=tour-events`));
  return (d.included || []).filter(x => x.type === "tour-events").map(({ attributes: a }) => {
    const [city, state] = (a["formatted-address"] || "").split(/,\s*/);
    return { day: a["starts-at-date-local"], venue: a["venue-name"] || "", city: city || "", state: (state || "").slice(0, 2), with: [] };
  });
}

const READ = { page: readPage, seated: readSeated };
const { bands } = JSON.parse(await readFile(new URL("bands.json", here), "utf8"));
const tours = [], report = {};
for (const b of bands) {
  const read = READ[b.tour.type];
  if (!read) { report[b.name] = `not read (${b.tour.type})`; continue; }
  try {
    const got = (await read(b.tour)).map(s => ({...s, venue: clean(s.venue), city: clean(s.city), event: s.event && clean(s.event),
      with: s.with.map(clean).filter(Boolean)})).filter(s => s.day >= today && s.venue);
    got.forEach(s => tours.push({ band: b.name, ...s }));
    report[b.name] = got.length;
  } catch (e) { report[b.name] = "error: " + e.message; }
}
tours.sort((a, b) => a.day.localeCompare(b.day));

/* Every venue once, with who plays there and who they share the bill with. */
const key = s => `${s.venue}|${s.city}|${s.state}`.toLowerCase();
const venues = new Map();
for (const s of tours) {
  const v = venues.get(key(s)) || { venue: s.venue, city: s.city, state: s.state, bands: [], also: [], shows: 0 };
  if (!v.bands.includes(s.band)) v.bands.push(s.band);
  for (const a of s.with) if (!v.also.includes(a)) v.also.push(a);
  v.shows++; venues.set(key(s), v);
}
const list = [...venues.values()].sort((a, b) => a.state.localeCompare(b.state) || a.city.localeCompare(b.city));
await writeFile(new URL("tours.json", here), JSON.stringify({ updated: new Date().toISOString(), report, tours }, null, 1) + "\n");
await writeFile(new URL("venues.json", here), JSON.stringify({ updated: new Date().toISOString(), venues: list }, null, 1) + "\n");
console.log(report, tours.length, "shows,", list.length, "venues in", new Set(list.map(v => v.state)).size, "states");
