// Tour finder (a test, separate from Soups & Tunes): read each band's tour list from the band's
// own website, then gather every venue they play into one list.
//   node tourfinder/fetch-tours.mjs   ->  tourfinder/tours.json and tourfinder/venues.json
import { readFile, writeFile } from "node:fs/promises";
import { READ, today, clean } from "./readers.mjs";

const here = new URL(".", import.meta.url);
const { bands } = JSON.parse(await readFile(new URL("bands.json", here), "utf8"));
const tours = [], report = {};
// Last scan's shows, so a band whose site reads empty this time keeps them.
const last = await readFile(new URL("tours.json", here), "utf8").then(JSON.parse).catch(() => null);
for (const b of bands) {
  const read = READ[b.tour.type];
  if (!read) { report[b.name] = `not read (${b.tour.type})`; continue; }
  try {
    const got = (await read(b.tour)).map(s => ({...s, venue: clean(s.venue), city: clean(s.city), event: s.event && clean(s.event),
      with: s.with.map(clean).filter(Boolean)})).filter(s => s.day >= today && s.venue);
    if (!got.length) throw new Error("read 0 shows");
    got.forEach(s => tours.push({ band: b.name, ...s }));
    report[b.name] = got.length;
  } catch (e) {
    const kept = (last?.tours || []).filter(s => s.band === b.name && s.day >= today);
    kept.forEach(s => tours.push(s));
    report[b.name] = `error: ${e.message}` + (kept.length ? ` (kept last scan's ${kept.length})` : "");
  }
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
/* What's new since the last scan. The weekly scan commits new-this-week.md. */
const showKey = s => `${s.band}|${s.day}|${s.venue}`.toLowerCase();
const before = last;
const seen = new Set((before?.tours || []).map(showKey));
const newShows = before ? tours.filter(s => !seen.has(showKey(s))) : [];
const NW = new Set(["OR", "WA", "ID", "MT", "BC"]);
const line = s => `- ${s.day} · **${s.band}** · ${s.venue}, ${s.city}, ${s.state}${s.with.length ? " (with " + s.with.join(", ") + ")" : ""}`;
// Bands on the same bill that aren't on the list yet: look up their own sites and add them.
const norm = t => t.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]/g, "");
const known = new Set(bands.map(b => norm(b.name)));
const coBills = new Map();
for (const s of tours) for (const raw of s.with) {
  const a = raw.replace(/\s*\([^)]*\)/g, "").replace(/^special guests?\s+/i, "").trim();
  if (!a || known.has(norm(a)) || a.length > 50) continue;
  coBills.set(a, (coBills.get(a) || new Set()).add(s.band));
}
// Everything checked in the last 7 days (links are now checked every morning, not just on Mondays).
const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
// Names only: links people add are private.
const newVenues = await readFile(new URL("venues-northwest.json", here), "utf8").then(JSON.parse).then(j => j.venues).catch(() => []);
const added = [...bands.filter(b => b.added >= weekAgo).map(b => `band: ${b.name}${b.from ? " (" + b.from + ")" : ""}`),
  ...newVenues.filter(v => v.added >= weekAgo).map(v => `venue: ${v.name}${v.town ? ", " + v.town : ""}${v.status === "check" ? " (calendar needs a look)" : ""}`)];
const broken = Object.entries(report).filter(([, n]) => /^error/.test(n));
const md = [
  `# New this week (${today})`, "",
  before ? `${newShows.length} new shows since ${before.updated.slice(0, 10)}.` : "First scan, so nothing to compare yet.", "",
  "## Northwest", ...(newShows.filter(s => NW.has(s.state)).map(line)), newShows.some(s => NW.has(s.state)) ? "" : "None this week.", "",
  "## Everywhere else", ...newShows.filter(s => !NW.has(s.state)).map(line), "",
  "## Added from the page", ...(added.length ? added.map(l => `- ${l}`) : ["Nothing added this week."]), "",
  "## Bands on the same bill to look up", ...[...coBills].map(([a, by]) => `- ${a} (with ${[...by].join(", ")})`), "",
  "## Couldn't read this week", ...(broken.length ? broken.map(([b, n]) => `- ${b}: ${n}`) : ["Every band site read fine."]), ""
].join("\n");
await writeFile(new URL("new-this-week.md", here), md);
if (process.env.GITHUB_OUTPUT) await writeFile(process.env.GITHUB_OUTPUT, `new=${newShows.length}\nadded=${added.length}\n`, { flag: "a" });

await writeFile(new URL("tours.json", here), JSON.stringify({ updated: new Date().toISOString(), report, tours }, null, 1) + "\n");
await writeFile(new URL("venues.json", here), JSON.stringify({ updated: new Date().toISOString(), venues: list }, null, 1) + "\n");
console.log(report, tours.length, "shows,", list.length, "venues in", new Set(list.map(v => v.state)).size, "states");
