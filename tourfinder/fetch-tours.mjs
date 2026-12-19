// Tour finder (a test, separate from Soups & Tunes): read each band's tour list from the band's
// own website, then gather every venue they play into one list.
//   node tourfinder/fetch-tours.mjs   ->  tourfinder/tours.json and tourfinder/venues.json
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { get, decode } from "../tunes/calendars.mjs";

const here = new URL(".", import.meta.url);
const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const clean = t => decode(String(t || "")).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim();
// "DES MOINES" -> "Des Moines"; leaves mixed-case names alone.
const title = t => t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s\-/(])([a-z])/g, (_, a, b) => a + b.toUpperCase()) : t;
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
      with: withLine ? withLine.replace(/^with\s+/i, "").split(/,\s*/).map(s => s.trim()).filter(Boolean) : [] });
  }
  return out;
}

/* The Seated tour plug-in: its own data feed, one entry per show. */
async function readSeated({ id }) {
  const d = JSON.parse(await get(`https://cdn.seated.com/api/tour/${id}?include=tour-events`));
  return (d.included || []).filter(x => x.type === "tour-events").map(({ attributes: a }) => {
    const [city, region = ""] = (a["formatted-address"] || "").split(/,\s*/);
    return { day: a["starts-at-date-local"], venue: a["venue-name"] || "", city: city || "", state: region, with: [] };
  });
}

/* A Bandsintown box on the band's own page: open the page in a browser (as a phone would) and read
   the dates it shows, like "Jun. 25 - 27, 2027 / Ten Mile Creek Revival 2027 / Laytonville, CA". */
async function readBitWidget({ url }) {
  const { chromium } = createRequire(import.meta.url)("playwright");
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext()).newPage();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(6000);
    for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 800); await page.waitForTimeout(700); }
    await page.waitForSelector(".bit-widget", { timeout: 30000 }).catch(() => {});
    // The plug-in can sit inside a frame (Wix sites), so look in every frame.
    let text = "";
    for (const f of page.frames()) {
      text = await f.locator(".bit-widget").first().innerText({ timeout: 5000 }).catch(() => "");
      if (text) break;
    }
    const lines = text.split("\n").map(l => l.trim()).filter(Boolean);
    const MON = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?$/i;
    const DATE = /^(?:[A-Za-z]{3},\s+)?(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:\s*-\s*(?:[A-Za-z]+\.?\s+)?\d{1,2})?,?\s+(\d{4})$/i;
    // "Bend, OR" or, outside the US, "El Sargento, Mexico".
    const TOWN = /^([A-Z][A-Za-z .'-]+),\s*([A-Z]{2}|[A-Z][a-z]+(?: [A-Z][a-z]+)*)$/;
    // Newer plug-in: "Dec." / "19" / (optional "2027"), no year when it's within the next 12 months.
    const guessYear = (m) => { const now = new Date(); return m < now.getMonth() + 1 ? now.getFullYear() + 1 : now.getFullYear(); };
    const out = [];
    lines.forEach((l, i) => {
      let m, day, year, at;
      const d = l.match(DATE);
      if (d) { m = MONTHS[d[1].slice(0, 3).toLowerCase()]; day = d[2]; year = d[3]; at = i + 1; }
      else if (MON.test(l) && /^\d{1,2}(\s*-\s*\d{1,2})?$/.test(lines[i + 1] || "")) {
        m = MONTHS[l.slice(0, 3).toLowerCase()]; day = lines[i + 1].match(/^\d+/)[0]; at = i + 2;
        if (/^\d{4}$/.test(lines[at] || "")) { year = lines[at]; at++; } else year = guessYear(m);
      } else return;
      const next = lines.slice(at, at + 4), t = next.findIndex(x => TOWN.test(x));
      if (t < 0 || (t === 0 && !next[1])) return;
      const [, cityRaw, state] = next[t].match(TOWN);
      // Usually venue then town; some sites show the town first.
      const [venueRaw, ...co] = next[t === 0 ? 1 : 0].split(/\s+with\s+/i);
      const city = title(cityRaw), venue = title(venueRaw);
      out.push({ day: iso(year, m, day), venue: clean(venue), city, state, with: co.map(clean) });
    });
    return out;
  } finally { await browser.close(); }
}

const READ = { page: readPage, seated: readSeated, bitwidget: readBitWidget };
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
const broken = Object.entries(report).filter(([, n]) => /^error/.test(n));
const md = [
  `# New this week (${today})`, "",
  before ? `${newShows.length} new shows since ${before.updated.slice(0, 10)}.` : "First scan, so nothing to compare yet.", "",
  "## Northwest", ...(newShows.filter(s => NW.has(s.state)).map(line)), newShows.some(s => NW.has(s.state)) ? "" : "None this week.", "",
  "## Everywhere else", ...newShows.filter(s => !NW.has(s.state)).map(line), "",
  "## Bands on the same bill to look up", ...[...coBills].map(([a, by]) => `- ${a} (with ${[...by].join(", ")})`), "",
  "## Couldn't read this week", ...(broken.length ? broken.map(([b, n]) => `- ${b}: ${n}`) : ["Every band site read fine."]), ""
].join("\n");
await writeFile(new URL("new-this-week.md", here), md);
if (process.env.GITHUB_OUTPUT) await writeFile(process.env.GITHUB_OUTPUT, `new=${newShows.length}\n`, { flag: "a" });

await writeFile(new URL("tours.json", here), JSON.stringify({ updated: new Date().toISOString(), report, tours }, null, 1) + "\n");
await writeFile(new URL("venues.json", here), JSON.stringify({ updated: new Date().toISOString(), venues: list }, null, 1) + "\n");
console.log(report, tours.length, "shows,", list.length, "venues in", new Set(list.map(v => v.state)).size, "states");
