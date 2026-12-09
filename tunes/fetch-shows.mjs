// Gorge Bowl: pulls upcoming shows from venue calendars into tunes/shows.json.
// Runs once a day on GitHub (see .github/workflows/shows.yml). No packages needed: `node tunes/fetch-shows.mjs`.
// Which venues get read, and how, lives in tunes/venues.json (venue-watch.mjs keeps it up to date).
// Add one-off shows or regular nights by hand in tunes/manual.json.
import { readFile, writeFile } from "node:fs/promises";
import { TZ, get, decode, READERS } from "./calendars.mjs";

const DAYS_AHEAD = 60;
const here = new URL(".", import.meta.url);
const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const lastDay = (() => { const d = new Date(today + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + DAYS_AHEAD); return d.toISOString().slice(0, 10); })();
// Things on venue calendars that aren't live music.
const NOT_MUSIC = /trivia|market|yoga|run club|\brun\b|quiz|bingo|karaoke|winery tour|makers tour|art tour|history pub|breakfast|santa|workshop|class|tasting|dinner|brunch|comedy|movie|film|paint|craft|meeting|private|closed|fundraiser auction|pop-up|winery wednesday|line dancing|\bvs\.?\b|game night|watch the game|photos with|gift-o|sprinkle|days off|storytell|comedian|comedic|dating show|game show|speakeasy/i;


/* McMenamins Edgefield (Troutdale): the events list on its page. */
async function edgefield() {
  const html = await get("https://www.mcmenamins.com/edgefield");
  const out = [], seen = new Set();
  const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  // Each event card: a title, then "Sunday, November 29", then a time like "7pm" or "7:30-10pm".
  for (const card of html.split('class="tm-panel-titlebg"').slice(1)) {
    const href = (card.match(/href="(\/events\/\d+-[a-z0-9-]+)"/) || [])[1];
    const titles = [...card.matchAll(/<h3 class="uk-panel-title">([\s\S]*?)<\/h3>/g)].map(x => decode(x[1]));
    const date = titles.map(t => t.match(/^(?:Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day, ([A-Z][a-z]+) (\d{1,2})$/)).find(Boolean);
    if (!href || !date || seen.has(href)) continue;
    seen.add(href);
    const mon = months.indexOf(date[1]) + 1; if (!mon) continue;
    const thisYear = +today.slice(0, 4), year = mon < +today.slice(5, 7) ? thisYear + 1 : thisYear;
    const tm = (card.match(/uk-panel-time[^>]*>\s*(\d{1,2})(?::(\d{2}))?\s*(?:-[^<]*?)?(am|pm)/i) || []);
    const time = tm[1] ? `${String(+tm[1] % 12 + (tm[3].toLowerCase() === "pm" ? 12 : 0)).padStart(2, "0")}:${tm[2] || "00"}` : "";
    out.push({ act: titles[0].replace(/^Edgefield Concerts On The Lawn\s*/i, ""), title: titles[0],
      venue: "McMenamins Edgefield", town: "Troutdale",
      day: `${year}-${String(mon).padStart(2, "0")}-${String(date[2]).padStart(2, "0")}`, time,
      url: "https://www.mcmenamins.com" + href });
  }
  return out;
}

/* Everybody's (White Salmon): a plain list on its location page, like "December 7th - Bottleneck Blues Band". */
async function everybodys() {
  const page = "https://everybodysbrewing.com/pages/locations-white-salmon";
  const html = (await get(page)).replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const lines = html.replace(/<[^>]+>/g, "\n").split("\n").map(decode).filter(Boolean);
  const start = lines.findIndex(l => /live music every/i.test(l));
  const months = ["january","february","march","april","may","june","july","august","september","october","november","december"];
  const out = [];
  for (let i = start + 1; start >= 0 && i < lines.length && i < start + 80; i++) {
    const m = lines[i].match(/^([A-Z][a-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?\s*[-–]\s*(.*)$/);
    if (!m || months.indexOf(m[1].toLowerCase()) < 0) continue;
    const mon = months.indexOf(m[1].toLowerCase()) + 1, thisYear = +today.slice(0, 4);
    const year = mon < +today.slice(5, 7) ? thisYear + 1 : thisYear;
    const day = `${year}-${String(mon).padStart(2, "0")}-${String(m[2]).padStart(2, "0")}`;
    const act = (m[3] || lines[i + 1] || "").trim();
    const monday = new Date(day + "T12:00:00Z").getUTCDay() === 1;   // "Live music every Monday from 6-8pm"
    out.push({ act, venue: "Everybody's Brewing", town: "White Salmon", day, time: monday ? "18:00" : "", url: page });
  }
  return out;
}

/* Hood Crest Winery (Hood River): a written schedule on its Music page, like "Fri 12/4: Moe Dixon",
   or a day line followed by "Patrik's Banjo Band, 2:00 p.m. to 3:30 p.m." lines. */
async function hoodcrest() {
  const page = "https://www.hoodcrestwinery.com/music";
  const html = (await get(page)).replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ");
  const lines = html.replace(/<[^>]+>/g, "\n").split("\n").map(l => decode(l).replace(/\u200b/g, "").trim()).filter(Boolean);
  const to24 = (h, m, ap) => `${String(+h % 12 + (/p/i.test(ap) ? 12 : 0)).padStart(2, "0")}:${m || "00"}`;
  const out = [];
  let start = "", day = null;
  for (const l of lines) {
    const head = l.match(/^[A-Z ]*(?:JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER)[A-Z ]*\((\d{1,2}):(\d{2})\s*([ap])/);
    if (head){ start = to24(head[1], head[2], head[3]); day = null; continue; }
    const d = l.match(/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\.?\s+(\d{1,2})\/(\d{1,2}):\s*(.*)$/);
    if (d) {
      const mon = +d[1], thisYear = +today.slice(0, 4), year = mon < +today.slice(5, 7) - 1 ? thisYear + 1 : thisYear;
      day = `${year}-${String(mon).padStart(2, "0")}-${String(d[2]).padStart(2, "0")}`;
      const fallback = start || ([12, 1, 2].includes(mon) ? "15:30" : "16:30");
      if (d[3] && !/closed|to be announced|\btba\b/i.test(d[3])) out.push({ act: d[3].replace(/,\s*\d.*$/, ""), title: d[3], venue: "Hood Crest Winery", town: "Hood River", day, time: fallback, url: page });
      continue;
    }
    const sub = day && l.match(/^(.+?),\s*(\d{1,2}):(\d{2})\s*([ap])\.?m/i);
    if (sub) { out.push({ act: sub[1], title: sub[1], venue: "Hood Crest Winery", town: "Hood River", day, time: to24(sub[2], sub[3], sub[4]), url: page }); continue; }
    if (day && !/^(Tess Barr|GOOD TO KNOW|Play Video)/.test(l)) day = null;   // left the schedule
  }
  return out;
}

/* Venues with their own reader (their sites need special handling). */
const CUSTOM = { edgefield, everybodys, hoodcrest };
const registry = JSON.parse(await readFile(new URL("venues.json", here), "utf8")).venues;
const report = {}; let shows = [];
for (const v of registry) {
  const run = v.status === "auto" && v.feed && READERS[v.feed.type] ? () => READERS[v.feed.type](v.feed, v.name, v.town)
            : v.status === "custom" && CUSTOM[v.reader] ? () => CUSTOM[v.reader]() : null;
  if (!run) continue;
  try { const got = (await run()).filter(s => s.act && !NOT_MUSIC.test(s.title || s.act)); report[v.name] = got.length; shows.push(...got); }
  catch (e) { report[v.name] = "error: " + e.message; }
}
const manual = JSON.parse(await readFile(new URL("manual.json", here), "utf8"));
shows.push(...(manual.shows || []));

const seen = new Set();
shows = shows
  .filter(s => s.day >= today && s.day <= lastDay)
  .map(({ title, ...s }) => s)
  .filter(s => { const k = `${s.day}|${s.venue}|${s.act}`.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
  .sort((a, b) => a.day.localeCompare(b.day) || (a.time || "99").localeCompare(b.time || "99"));

/* Keep the last good shows from a venue whose calendar failed today. */
try {
  const old = JSON.parse(await readFile(new URL("shows.json", here), "utf8"));
  for (const [name, r] of Object.entries(report))
    if (typeof r === "string") shows.push(...(old.shows || []).filter(s => s.venue === name && s.day >= today));
} catch {}

await writeFile(new URL("shows.json", here), JSON.stringify({ updated: new Date().toISOString(), sources: report,
  shows, regulars: manual.regulars || [] }, null, 1) + "\n");
console.log(report, shows.length, "shows");
