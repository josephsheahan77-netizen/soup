// Next Show: read the calendars of the venues in venues-northwest.json (the ones with a "feed"),
// keep the music, and mark shows by your bands or in styles you like.
//   node tourfinder/venue-shows.mjs   ->  tourfinder/venue-shows.json
import { readFile, writeFile } from "node:fs/promises";
import { get, READERS, localDayTime } from "../tunes/calendars.mjs";
import { findArtist, GENRES, genresOf } from "./musicbrainz.mjs";

const here = new URL(".", import.meta.url);
const TZ = "America/Los_Angeles";
const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const DAYS_AHEAD = 200;
const lastDay = (() => { const d = new Date(today + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + DAYS_AHEAD); return d.toISOString().slice(0, 10); })();
const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const decode = s => String(s || "").replace(/<!--[\s\S]*?-->/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&ndash;/g, "–").replace(/&rsquo;/g, "'")
  .replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const guessYear = m => { const y = +today.slice(0, 4); return m < +today.slice(5, 7) ? y + 1 : y; };
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const NOT_MUSIC = /trivia|market|yoga|run club|\brun\b|quiz|bingo|karaoke|winery tour|makers tour|art tour|history pub|breakfast|santa|workshop|class|tasting|dinner|brunch|comedy|movie|film|paint|craft|meeting|private|closed|fundraiser auction|pop-up|winery wednesday|line dancing|\bvs\.?\b|game night|watch the game|photos with|gift-o|sprinkle|days off|storytell|comedian|comedic|dating show|game show|speakeasy/i;

/* Venues that sell through Etix: each show has a ticket link, with its name and date just before it.
   Only the stretch since the previous ticket link belongs to a show, so titles don't bleed together. */
const DATE = new RegExp(String.raw`\b(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*,?\s+)?(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b|\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b`, "gi");
function readEtixPage(html) {
  const out = new Map();
  let lastEnd = 0;
  for (const m of html.matchAll(/<a\b[^>]*href="https:\/\/www\.etix\.com\/ticket\/p\/(\d+)\/([a-z0-9-]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const [, id, slug, inner] = m;
    const segRaw = html.slice(Math.max(lastEnd, m.index - 12000), m.index);
    lastEnd = m.index + m[0].length;
    if (out.has(id)) continue;
    const tag = m[0].slice(0, m[0].indexOf(">"));
    const generic = t => !t || /^(buy|get)?\s*tickets?$|^more info|^rsvp|^sold out$|^on sale|^event link$/i.test(t);
    let act = decode(inner);
    if (generic(act)) act = decode((tag.match(/(?:title|aria-label)="(?:Event link: )?([^"]+)"/) || [])[1] || "");
    if (generic(act)) { const t = [...segRaw.matchAll(/(?:title|alt)=["']([^"']{3,})["']/g)].filter(x => !/logo|buy tickets|more info/i.test(x[1])).pop(); act = t ? decode(t[1]) : ""; }
    if (generic(act)) act = slug.replace(/-(portland|bend|eugene|troutdale)-.*$/, "").replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());
    const moved = act.match(/^(?:RESCHEDULED|MOVED|POSTPONED) TO (\d{1,2})\/(\d{1,2})\/(\d{2,4})/i);
    const ds = [...decode(segRaw).matchAll(DATE)];
    let mo, da, yr;
    if (moved) { mo = +moved[1]; da = +moved[2]; yr = +moved[3] < 100 ? 2000 + +moved[3] : +moved[3]; }
    else if (ds.length) {
      const d = ds[ds.length - 1];
      if (d[1]) { mo = MON[d[1].slice(0, 3).toLowerCase()]; da = +d[2]; yr = d[3] && +d[3]; }
      else { mo = +d[4]; da = +d[5]; yr = d[6] && (+d[6] < 100 ? 2000 + +d[6] : +d[6]); }
    } else continue;
    if (!(mo >= 1 && mo <= 12 && da >= 1 && da <= 31)) continue;
    act = act.replace(/^SOLD OUT:?\s*/i, "").replace(/^Tickets for\s+/i, "").replace(/^(RESCHEDULED|POSTPONED|MOVED)[^:]*:\s*/i, "");
    out.set(id, { day: iso(yr || guessYear(mo), mo, da), time: "", act, url: `https://www.etix.com/ticket/p/${id}/${slug}` });
  }
  return [...out.values()];
}
async function etix({ pages }) {
  const all = [];
  for (const p of pages) { try { all.push(...readEtixPage(await get(p))); } catch (e) { if (p === pages[0]) throw e; } }
  return all;
}

/* Standard event data in the page (schema.org Event), used by Tixr sites like The Get Down and Volcanic. */
async function jsonld({ url }) {
  const html = await get(url), out = [];
  const walk = x => {
    if (Array.isArray(x)) return x.forEach(walk);
    if (!x || typeof x !== "object") return;
    if (x["@graph"]) walk(x["@graph"]);
    const t = [].concat(x["@type"] || []);
    if (t.some(y => /Event$/.test(y)) && x.startDate && x.name) {
      const s = String(x.startDate), m = s.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2}))?/);
      const when = /[zZ]|[+-]\d{2}:?\d{2}$/.test(s) && s.includes("T") ? localDayTime(Date.parse(s)) : { day: m[1], time: m[2] ? `${m[2]}:${m[3]}` : "" };
      out.push({ ...when, act: decode(x.name), url: x.url || x.offers?.url || url });
    }
  };
  for (const [, j] of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) { try { walk(JSON.parse(j)); } catch {} }
  return out;
}

/* WordPress "The Events Calendar" (WOW Hall, The Belfry): a public events list, with categories and tags. */
async function tribe({ site }) {
  const out = [];
  let next = `${site.replace(/\/$/, "")}/wp-json/tribe/events/v1/events?per_page=50&start_date=${today}`;
  for (let i = 0; next && i < 6; i++) {
    const d = await get(next, "json");
    for (const e of d.events || []) {
      const [day, t] = String(e.start_date).split(" ");
      out.push({ day, time: e.all_day ? "" : (t || "").slice(0, 5), act: decode(e.title), url: e.url,
        tags: [...(e.categories || []), ...(e.tags || [])].map(c => decode(c.name)).filter(Boolean) });
    }
    next = d.next_rest_url;
  }
  return out;
}

/* McMenamins location pages (Edgefield, Mission Theater, Grand Lodge): event cards with a title and a date. */
async function mcmenamins({ page }) {
  const html = await get(page), out = [], seen = new Set();
  const months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
  for (const card of html.split('class="tm-panel-titlebg"').slice(1)) {
    const href = (card.match(/href="(\/events\/\d+-[a-z0-9-]+)"/) || [])[1];
    const titles = [...card.matchAll(/<h3 class="uk-panel-title">([\s\S]*?)<\/h3>/g)].map(x => decode(x[1]));
    const date = titles.map(t => t.match(/^(?:Sun|Mon|Tues|Wednes|Thurs|Fri|Satur)day, ([A-Z][a-z]+) (\d{1,2})$/)).find(Boolean);
    if (!href || !date || seen.has(href)) continue;
    seen.add(href);
    const mon = months.indexOf(date[1]) + 1; if (!mon) continue;
    const tm = card.match(/uk-panel-time[^>]*>\s*(\d{1,2})(?::(\d{2}))?\s*(?:-[^<]*?)?(am|pm)/i) || [];
    const time = tm[1] ? `${String(+tm[1] % 12 + (tm[3].toLowerCase() === "pm" ? 12 : 0)).padStart(2, "0")}:${tm[2] || "00"}` : "";
    out.push({ day: iso(guessYear(mon), mon, date[2]), time, act: titles[0].replace(/^(Edgefield )?Concerts On The Lawn\s*/i, ""),
      url: "https://www.mcmenamins.com" + href });
  }
  return out;
}

// Not concerts, on top of the Tunes list: classes, talks, site buttons.
const NOT_SHOW = /search events|dance empowered|science pub|forest pub|\bpub talk|burlesque|\blecture|\bclass(es)?\b|dance lesson|^dry january$/i;

// The Tunes readers (iCal, Squarespace, event calendar app, Wix) take (feed, venue, town).
const READ = { etix, jsonld, tribe, mcmenamins,
  ...Object.fromEntries(Object.entries(READERS).map(([k, f]) => [k, feed => f(feed, "", "")])) };

/* Genres, spotted in the show's name. Only clear words here ("house" or "dance" in a show's
   name could mean anything); the rest come from the venue's own tags and from MusicBrainz. */
const STYLES = [
  ["bluegrass", /bluegrass|\bgrass\b|string band|stringband|banjo|mandolin|fiddle|old[- ]time|pickin/i],
  ["americana", /americana|alt[- ]country|roots|folk|singer[- ]songwriter|outlaw/i],
  ["jam", /\bjam\b|jam band|grateful|dead\b|\bphish|jerry|improv/i],
  ["country", /\bcountry\b|honky[- ]tonk|two[- ]step/i],
  ["rock", /\brock\b|punk|grunge|garage rock/i],
  ["metal", /\bmetal\b|thrash|doom|hardcore/i],
  ["edm", /\bedm\b|\bdj\b|techno|dubstep|drum (?:and|&|n) bass|\bdnb\b|\brave\b|electronic/i],
  ["hiphop", /hip[- ]?hop|\brap\b/i],
  ["jazz", /\bjazz\b/i], ["blues", /\bblues\b|\bfunk\b|\bsoul\b/i], ["reggae", /reggae|\bska\b/i]];

/* The headliner's name for looking up: "Billy Strings w/ Special Guest" -> "Billy Strings". */
const headliner = act => act.replace(/^(an evening with|.*\bpresents?:?)\s+/i, "")
  .split(/\s+(?:w\/|with|feat\.?|ft\.?|featuring|\+|and friends)\s+|:\s|\s[-–—|]\s|,\s|\s\/\s|\s\(/i)[0]
  .replace(/\s+(live|tour|in concert|album release.*|\d{4}.*)$/i, "").trim();

/* Genres from MusicBrainz, remembered in act-genres.json so each act is only looked up once.
   MB_LIMIT caps new lookups a run (they're slow: one a second). */
const cache = await readFile(new URL("act-genres.json", here), "utf8").then(JSON.parse).catch(() => ({}));
let lookups = +(process.env.MB_LIMIT ?? 300), misses = 0;
async function mbGenres(act) {
  const name = headliner(act), k = name.toLowerCase();
  if (name.length < 2 || name.length > 50 || /^\d|tba|tbd|private|closed/i.test(name)) return [];
  if (k in cache) return cache[k];
  if (lookups-- <= 0) return [];
  try { cache[k] = (await findArtist(name))?.genres || []; misses = 0; }
  catch { if (++misses >= 3) lookups = 0; return []; }   // busy three times running: stop asking this run
  return cache[k];
}

// Drop trivia, talks, closures and the like, but never a show in a style you like ("Grass with Class").
// SHOW_DROPPED=1 prints what was dropped.
function keep(s, v) {
  if (!(NOT_MUSIC.test(s.act) || NOT_SHOW.test(s.act))) return true;
  if (STYLES.slice(0, 3).some(([, re]) => re.test(s.act))) return true;
  if (process.env.SHOW_DROPPED) console.log("DROP", v.name, "|", s.act);
  return false;
}

const norm = t => t.toLowerCase().replace(/^the\s+/, "").replace(/[^a-z0-9]/g, "");
const { bands } = JSON.parse(await readFile(new URL("bands.json", here), "utf8"));
// Venues often shorten names: "Broken Compass" for Broken Compass Bluegrass.
const short = name => name.replace(/\s+(bluegrass|string band|band)$/i, "");
const yours = bands.map(b => [b.name, norm(short(b.name))]).filter(([, n]) => n.length > 5);
const bandGenres = Object.fromEntries(bands.map(b => [b.name, b.genres || []]));
// Bands on the lineups of festivals people wish they could go to ("I wish I could" tab).
const { festivals = [] } = await readFile(new URL("festivals.json", here), "utf8").then(JSON.parse).catch(() => ({}));
for (const f of festivals) for (const n of f.lineup || [])
  if (norm(n).length > 5 && !yours.some(([, y]) => y === norm(n))) yours.push([n, norm(n)]);
const { venues } = JSON.parse(await readFile(new URL("venues-northwest.json", here), "utf8"));
const last = await readFile(new URL("venue-shows.json", here), "utf8").then(JSON.parse).catch(() => null);

const shows = [], report = {};
for (const v of venues.filter(v => v.feed)) {
  const [town, state = ""] = v.town.split(/,\s*/);
  try {
    const got = (await READ[v.feed.type](v.feed)).filter(s => s.day >= today && s.day <= lastDay && s.act && keep(s, v));
    if (!got.length) throw new Error("read 0 shows");
    const seen = new Set();
    for (const s of got) {
      const k = s.day + "|" + norm(s.act); if (seen.has(k)) continue; seen.add(k);
      const text = [s.act, ...(s.tags || [])].join(" ");
      const band = (yours.find(([, n]) => norm(s.act).includes(n)) || [])[0];
      const styles = [...new Set([...STYLES.filter(([, re]) => re.test(text)).map(([n]) => n),
        ...genresOf((s.tags || []).join(" | ")), ...(band ? bandGenres[band] || [] : []), ...await mbGenres(s.act)])];
      shows.push({ venue: v.name, town, state, day: s.day, time: s.time || "", act: s.act, url: s.url || v.site,
        ...(band ? { band } : {}), ...(styles.length ? { styles } : {}) });
    }
    report[v.name] = seen.size;
  } catch (e) {
    // Site down or changed: keep its shows from last time so they don't vanish.
    const kept = (last?.shows || []).filter(s => s.venue === v.name && s.day >= today);
    shows.push(...kept);
    report[v.name] = `error: ${e.message.split("\n")[0]}` + (kept.length ? ` (kept last ${kept.length})` : "");
  }
}
shows.sort((a, b) => a.day.localeCompare(b.day) || a.venue.localeCompare(b.venue));
// Each venue's box office: its own tickets/calendar page (where its shows are sold).
const boxOffice = v => v.boxOffice || (v.feed && (v.feed.pages?.[0] || v.feed.url && !/\.ics|ical/.test(v.feed.url) && v.feed.url
  || v.feed.page || (v.feed.site && v.feed.site + "/events/"))) || v.site;
const venueList = venues.map(v => ({ name: v.name, town: v.town, site: v.site, boxOffice: boxOffice(v), phone: v.phone || "" }));
await writeFile(new URL("act-genres.json", here), JSON.stringify(cache, null, 0).replace(/\],"/g, '],\n"') + "\n");
await writeFile(new URL("venue-shows.json", here), JSON.stringify({ updated: new Date().toISOString(), report, venues: venueList, shows }, null, 1) + "\n");
console.log(report, shows.length, "venue shows,", shows.filter(s => s.band).length, "by your bands,", shows.filter(s => s.styles).length, "in your styles");
