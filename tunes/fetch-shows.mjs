// Gorge Bowl: pulls upcoming shows from venue calendars into tunes/shows.json.
// Runs once a day on GitHub (see .github/workflows/shows.yml). No packages needed: `node tunes/fetch-shows.mjs`.
// Add one-off shows or regular nights by hand in tunes/manual.json.
import { readFile, writeFile } from "node:fs/promises";

const TZ = "America/Los_Angeles";
const DAYS_AHEAD = 60;
const here = new URL(".", import.meta.url);
const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const lastDay = (() => { const d = new Date(today + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + DAYS_AHEAD); return d.toISOString().slice(0, 10); })();
// Things on venue calendars that aren't live music.
const NOT_MUSIC = /trivia|market|yoga|run club|\brun\b|quiz|bingo|karaoke|winery tour|makers tour|art tour|history pub|breakfast|santa|workshop|class|tasting|dinner|brunch|comedy|movie|film|paint|craft|meeting|private|closed|fundraiser auction|pop-up|winery wednesday|line dancing|\bvs\.?\b|game night|watch the game|photos with|gift-o|sprinkle|days off/i;

const get = async (url, as = "text") => {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (GorgeBowl calendar reader)" } });
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  return as === "json" ? res.json() : res.text();
};
const decode = s => s.replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;|&#8217;/g, "'").replace(/&quot;|&#8220;|&#8221;/g, '"')
  .replace(/&#8211;|&ndash;/g, "–").replace(/&#8212;|&mdash;/g, "—").replace(/&nbsp;/g, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const localDayTime = ms => {
  const d = new Date(ms);
  return {
    day: d.toLocaleDateString("en-CA", { timeZone: TZ }),
    time: d.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false })
  };
};

/* Double Mountain (Hood River): an iCal feed. */
async function doubleMountain() {
  const ics = (await get("https://doublemountainbrewery.com/events/hood-river/?ical=1")).replace(/\r?\n[ \t]/g, "");
  return ics.split("BEGIN:VEVENT").slice(1).map(ev => {
    const f = k => (ev.match(new RegExp("^" + k + "[^:\\n]*:(.*)$", "m")) || [])[1] || "";
    const start = f("DTSTART").match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
    if (!start) return null;
    const title = f("SUMMARY").replace(/\\,/g, ",").replace(/\\;/g, ";").trim();
    return {
      act: title.replace(/^live music\s*(with|featuring|feat\.?|:|-)\s*/i, "").trim(),
      title, venue: "Double Mountain", town: "Hood River",
      day: `${start[1]}-${start[2]}-${start[3]}`, time: start[4] ? `${start[4]}:${start[5]}` : "",
      url: f("URL").trim()
    };
  }).filter(Boolean);
}

/* Walking Man (Stevenson): a Squarespace events page, which can answer in JSON. */
async function walkingMan() {
  const data = await get("https://www.walkingmanbeer.com/music?format=json", "json");
  return (data.upcoming || []).map(e => ({
    act: decode(e.title || ""), venue: "Walking Man", town: "Stevenson",
    ...localDayTime(e.startDate), url: e.fullUrl ? "https://www.walkingmanbeer.com" + e.fullUrl : ""
  }));
}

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

/* Trout Lake Hall: its calendar service (Event Calendar App) answers in JSON, a few pages long. */
async function troutLakeHall() {
  const out = [];
  let url = "https://api.eventcalendarapp.com/events?id=10864&widgetUuid=26d7de9e-195e-41c3-abfc-0a17e6a79124";
  for (let page = 0; url && page < 6; page++) {
    const data = await get(url, "json");
    for (const e of data.events || []) {
      const t = String(e.timezoneStart || "").match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);   // local start time
      if (!t) continue;
      out.push({ act: decode(e.summary || "").replace(/^\*?sold out\*?\s*[-–]?\s*/i, ""), title: e.summary || "",
        venue: "Trout Lake Hall", town: "Trout Lake", day: t[1], time: t[2], url: e.url || "https://www.troutlakehall.com" });
    }
    url = data.pages && data.pages.nextPage;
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

const sources = { "Double Mountain": doubleMountain, "Walking Man": walkingMan, "McMenamins Edgefield": edgefield,
  "Trout Lake Hall": troutLakeHall, "Everybody's Brewing": everybodys };
const report = {}; let shows = [];
for (const [name, fn] of Object.entries(sources)) {
  try { const got = (await fn()).filter(s => s.act && !NOT_MUSIC.test(s.title || s.act)); report[name] = got.length; shows.push(...got); }
  catch (e) { report[name] = "error: " + e.message; }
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
