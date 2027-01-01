// Tour finder: links people added on the private page ("Add a band or venue").
// For each new link it checks the website itself:
//   band  -> finds how the site shows its tour (Seated, Bandsintown plug-in, or dates on the page),
//            reads it once to be sure, and adds the band to bands.json.
//   venue -> works out how to read the venue's calendar and adds it to venues-northwest.json.
//   playlist -> (Spotify, Apple Music, YouTube, Amazon Music) every artist on it is looked up on
//            MusicBrainz for their own website, then checked like a band.
//   festival -> the lineup is read the same way and saved to festivals.json for the "I wish I could" tab.
//
// Privacy: links people add are private. Only links you've approved in Supabase are opened.
// Public files get a random ID (via), never the link, and logs show only the website's domain.
// It runs in three steps so the job key never sits alongside the website visits:
//   node tourfinder/add-links.mjs --fetch    (needs TF_JOB_KEY) saves approved links to a temp file outside
//                                            the repo, and counts links waiting for your OK
//   node tourfinder/add-links.mjs            (no key) opens each saved link and writes results to a temp file
//   node tourfinder/add-links.mjs --record   (needs TF_JOB_KEY) records the results in Supabase
//   TF_LINKS_FILE=links.json node ...        (checks a local list instead, for testing)
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { appendFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { get, decode, READ, today } from "./readers.mjs";
import { sniff } from "../tunes/calendars.mjs";
import { findArtist } from "./musicbrainz.mjs";
import { artistsFrom } from "./playlists.mjs";

const here = new URL(".", import.meta.url);
const SUPABASE = process.env.TF_SUPABASE || "https://tejtuiucbhaszlxolkou.supabase.co";   // TF_SUPABASE: only for testing
const KEY = "sb_publishable_5TJ0qE7DynhKzA1Et5-VdQ__rbgAS_6"; // public key; can only call the allowed functions

const readJson = async (name, fallback) => readFile(new URL(name, here), "utf8").then(JSON.parse).catch(() => fallback);
const writeJson = (name, data) => writeFile(new URL(name, here), JSON.stringify(data, null, 1) + "\n");
const host = u => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };

// Temp files live outside the repo, so they're never saved or published.
const TMP = process.env.RUNNER_TEMP || tmpdir();
const LINKS_FILE = process.env.TF_LINKS_FILE || join(TMP, "tf-links.json"), RESULTS_FILE = join(TMP, "tf-results.json");
// Logs are public on GitHub: show a website's domain, never a full link.
const scrub = t => String(t).replace(/https?:\/\/[^\s"')<>]+/gi, u => host(u) || "a link");
async function job(fn, args) {
  const res = await fetch(`${SUPABASE}/rest/v1/rpc/${fn}`, {
    method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_key: process.env.TF_JOB_KEY, ...args }) });
  if (!res.ok) throw new Error(`Supabase said ${res.status} to ${fn}`);
  const t = await res.text(); return t ? JSON.parse(t) : null;
}
// A public site (band, venue, festival) is saved without tracking bits after "?" or "#".
const plain = u => { try { const x = new URL(u); x.search = ""; x.hash = ""; return x.href; } catch { return u; } };

// The site's own name, from its page title, choosing the part that matches the web address:
// "Live Bluegrass Experience - Yonder Mountain String Band" on yondermountain.com -> "Yonder Mountain String Band".
function siteName(html, url) {
  const squash = t => t.toLowerCase().replace(/^the/, "").replace(/[^a-z0-9]/g, "");
  const stem = squash(host(url).split(".")[0]).replace(/(music|official|band|pdx)$/, "");
  const t = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/&#0?39;/g, "'");
  const parts = t.split(/\s+[|–—-]\s+/).map(s => s.trim()).filter(Boolean);
  const match = parts.find(p => stem && (squash(p).includes(stem) || stem.includes(squash(p))));
  if (match) return match.replace(/\s+pdx$/i, "");
  const og = html.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i);
  return og ? decode(og[1]) : parts[0] || "";
}

// Look in the page and, if needed, in the rendered page and its frames.
async function findTour(url) {
  let html = "";
  try { html = await get(url); }
  catch (e) {
    // Many sites (and old MusicBrainz links) say http:// but only answer on https://.
    if (!/^http:/.test(url)) return { html, why: e.message };
    return findTour(url.replace(/^http:/, "https:"));
  }
  const seated = html.match(/data-artist-id=["']([0-9a-f-]{36})["']/i);
  if (seated && /seated/i.test(html)) return { html, tour: { type: "seated", id: seated[1] } };
  if (/bit-widget|bandsintown\.com\/(widget|artist)/i.test(html)) return { html, tour: { type: "bitwidget", url } };
  try { if ((await READ.page({ url })).length) return { html, tour: { type: "page", url } }; } catch {}
  // Rendered: plug-ins that only appear once the page runs (Wix, Squarespace frames).
  const { chromium } = createRequire(import.meta.url)("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(6000);
    for (let i = 0; i < 8; i++) { await page.mouse.wheel(0, 900); await page.waitForTimeout(500); }
    for (const f of page.frames()) {
      if (await f.locator(".bit-widget").count().catch(() => 0)) return { html, tour: { type: "bitwidget", url } };
      const id = await f.locator("[data-artist-id]").first().getAttribute("data-artist-id", { timeout: 1000 }).catch(() => null);
      if (id && /^[0-9a-f-]{36}$/i.test(id)) return { html, tour: { type: "seated", id } };
    }
  } catch (e) { return { html, why: e.message.split("\n")[0] }; } finally { await browser.close(); }
  return { html, why: "no tour dates found on the page" };
}

async function addBand(link, bands, extra = {}) {
  const had = bands.find(b => host(b.site) && host(b.site) === host(link.url));
  if (had) { if (!extra.from && had.from) delete had.from; return "already on the list"; }
  let found = await findTour(link.url);
  // A home page with nothing on it: try its /tour page.
  if (!found.tour && new URL(link.url).pathname.replace(/\/$/, "") === "") {
    const tourUrl = new URL("/tour", link.url).href, more = await findTour(tourUrl);
    if (more.tour) found = { ...more, html: found.html || more.html };
  }
  const name = link.name || siteName(found.html, link.url) || host(link.url);
  if (!found.tour) return `needs a look: ${found.why}`;
  let shows = 0;
  try { shows = (await READ[found.tour.type](found.tour)).filter(s => s.day >= today).length; } catch {}
  if (!extra.genres) { try { extra.genres = (await findArtist(name))?.genres; } catch {} }
  bands.push({ name, site: new URL("/", link.url).href.replace(/\/$/, ""), tour: found.tour, added: today,
    ...(extra.genres?.length ? { genres: extra.genres } : {}), ...(extra.from ? { from: extra.from } : {}), ...((extra.via || link.id) ? { via: extra.via || link.id } : {}) });
  return `added as "${name}" (${shows} upcoming shows)`;
}

const CALENDARS = [
  [/wp-json\/tribe|tribe-events/i, "WordPress events calendar"], [/etix\.com/i, "Etix"], [/tixr\.com/i, "Tixr"],
  [/ticketweb/i, "TicketWeb"], [/eventbrite\./i, "Eventbrite"], [/seetickets/i, "See Tickets"], [/dice\.fm/i, "DICE"],
  [/"@type"\s*:\s*"(Music)?Event"/i, "event data in the page"], [/eventcalendarapp/i, "event calendar app"],
  [/ticketmaster\./i, "Ticketmaster links"], [/squarespace/i, "Squarespace"], [/wix\.com/i, "Wix"]];

// Find a calendar the weekly scan can read, trying the kinds Next Show knows first.
async function findFeed(site) {
  const origin = new URL(site).origin, pages = [...new Set([site, origin + "/", origin + "/events", origin + "/calendar", origin + "/shows"])];
  let town = "";
  try {
    const r = await fetch(origin + "/wp-json/tribe/events/v1/events?per_page=5");
    if (r.ok) { const j = await r.json(); if (Array.isArray(j.events)) {
      const v = j.events.find(e => e.venue?.city)?.venue; if (v) town = `${v.city}, ${v.stateprovince || v.state || ""}`.replace(/, $/, "");
      return { feed: { type: "tribe", site: origin }, town, calendar: "WordPress events calendar", count: j.total ?? j.events.length }; } }
  } catch {}
  for (const page of pages) {
    let html; try { html = await get(page); } catch { continue; }
    for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
      try { for (const e of [JSON.parse(m[1])].flat().flatMap(x => x["@graph"] || [x])) {
        const a = e.location?.address; if (!town && a?.addressLocality) town = `${a.addressLocality}, ${a.addressRegion || ""}`.replace(/, $/, "");
        if (/Event/.test(String(e["@type"]))) { var events = (events || 0) + 1; }
      } } catch {}
    }
    if (typeof events !== "undefined" && events >= 2) return { feed: { type: "jsonld", url: page }, town, calendar: "event data in the page", count: events };
    const etix = new Set([...html.matchAll(/etix\.com\/ticket\/p\/(\d+)/g)].map(m => m[1]));
    if (etix.size >= 3) return { feed: { type: "etix", pages: [page] }, town, calendar: "Etix list in the page", count: etix.size };
  }
  const { feed, notes } = await sniff(site).catch(() => ({ feed: null, notes: [] }));
  if (feed) return { feed, town, calendar: feed.type, count: (notes.find(n => /events found/.test(n)) || "").split(" ")[0] };
  return { feed: null, town, why: notes.join("; ") };
}

async function addVenue(link, list) {
  if (list.venues.some(v => host(v.site) === host(link.url))) return "already on the list";
  let html = "";
  try { html = await get(link.url); } catch (e) { return `needs a look: ${e.message}`; }
  const calendar = (CALENDARS.find(([re]) => re.test(html)) || [, ""])[1];
  const name = link.name || siteName(html, link.url) || host(link.url);
  const found = await findFeed(link.url);
  list.venues.push({ name, town: found.town || "", site: link.url, calendar: found.calendar || calendar,
    status: found.feed ? "readable" : "check", ...(found.feed ? { feed: found.feed } : { note: found.why || "calendar not readable yet" }), added: today });
  return found.feed ? `added as "${name}"${found.town ? " in " + found.town : ""}, calendar read (${found.count || "some"} events)`
    : `added as "${name}", but its calendar needs a look (${found.why || calendar || "type not found"})`;
}

// A playlist or festival: every artist gets looked up for their own website, then checked like a band.
const MAX_ARTISTS = +(process.env.TF_MAX_ARTISTS || 40);
async function addList(link, bands, festivals) {
  const got = await artistsFrom(link.url, link.kind, link.names);
  const title = link.name || got.title || host(link.url);
  const known = new Set(bands.map(b => b.name.toLowerCase()));
  const from = link.kind === "festival" ? { festival: title } : null;
  const results = { added: [], known: [], noSite: [], unreadable: [] }, lineup = [];
  for (const name of got.artists.slice(0, link.kind === "festival" ? +(process.env.TF_MAX_ARTISTS || 120) : MAX_ARTISTS)) {
    let a = null;
    if (known.has(name.toLowerCase())) { results.known.push(name); lineup.push(name); continue; }
    try { a = await findArtist(name, { site: true }); }
    catch { results.unreadable.push(name); if (link.kind === "festival") lineup.push(name); continue; }
    if (!a) { if (link.kind === "festival") { lineup.push(name); results.noSite.push(name); } continue; }   // not an artist (YouTube junk)
    lineup.push(a.name);
    if (known.has(a.name.toLowerCase())) { results.known.push(a.name); continue; }
    if (!a.site) { results.noSite.push(a.name); continue; }
    const r = await addBand({ url: a.site, name: a.name }, bands, { genres: a.genres, from: from ? `festival: ${title}` : "", via: link.id }).catch(e => "needs a look: " + e.message);
    (/^added/.test(r) ? results.added : /already/.test(r) ? results.known : results.unreadable).push(a.name);
    known.add(a.name.toLowerCase());
  }
  if (link.kind === "festival") {
    const f = festivals.festivals.find(x => x.url === link.url);
    const entry = { name: title, url: link.url, when: got.when || "", where: got.where || "", lineup: [...new Set(lineup)], checked: today };
    f ? Object.assign(f, entry) : festivals.festivals.push(entry);
  }
  const n = (k, word) => results[k].length ? `${results[k].length} ${word}` : "";
  return `${link.kind} "${title}": ` + [n("added", "bands added"), n("known", "already followed"), n("noSite", "with no website found"),
    n("unreadable", "couldn't be read")].filter(Boolean).join(", ") + (got.artists.length ? "" : "no artists found");
}

const out = t => process.env.GITHUB_OUTPUT ? appendFile(process.env.GITHUB_OUTPUT, t) : null;

if (process.argv.includes("--fetch")) {
  // Step 1 (has the key): approved links to a temp file, and how many new ones wait for an OK.
  let waiting = [], held = {};
  if (!process.env.TF_JOB_KEY) console.log("No job key yet (TF_JOB_KEY), so no links are checked. See supabase/SETUP.md.");
  else {
    try { waiting = await job("tf_job_links"); held = await job("tf_job_waiting", { p_mark: true }); }
    catch (e) { console.log("Couldn't get the added links:", scrub(e.message)); }
  }
  await writeFile(LINKS_FILE, JSON.stringify(waiting));
  const nHeld = Object.values(held).reduce((a, n) => a + n, 0);
  console.log(waiting.length, "approved links to check;", nHeld, "new links waiting for your OK");
  if (nHeld) await writeFile(join(TMP, "held-email.md"), `${nHeld} new link${nHeld > 1 ? "s were" : " was"} added on Next Show and ` +
    `${nHeld > 1 ? "are" : "is"} waiting for your OK (${Object.entries(held).map(([k, n]) => `${n} ${k}${n > 1 ? "s" : ""}`).join(", ")}).\n\n` +
    "To look at them: Supabase → Table Editor → tf_links. Tick **approved** on the ones that are fine; they're checked the next morning.\n\n" +
    "(The links themselves are never shown here, because this page is public.)\n");
  await out(`pending=${waiting.length}\nvenues=${waiting.filter(l => l.kind === "venue").length}\nheld=${nHeld}\n`);
  process.exit(0);
}

if (process.argv.includes("--record")) {
  // Step 3 (has the key): what was found for each link goes back to Supabase.
  const results = await readFile(RESULTS_FILE, "utf8").then(JSON.parse).catch(() => []);
  let n = 0;
  for (const r of results) { try { await job("tf_job_result", { p_id: r.id, p_result: r.result }); n++; } catch {} }
  console.log(`Recorded ${n} of ${results.length} results.`);
  process.exit(0);
}

// Step 2 (no key): open each approved link.
const waiting = await readFile(LINKS_FILE, "utf8").then(JSON.parse).catch(() => []);
const bandFile = await readJson("bands.json", { bands: [] });
const venueFile = await readJson("venues-northwest.json", { venues: [] });
const festFile = await readJson("festivals.json", { festivals: [] });
const results = [];
for (const link of waiting) {
  if (link.kind !== "playlist") link.url = plain(link.url);
  let result;
  try {
    result = link.kind === "venue" ? await addVenue(link, venueFile)
      : link.kind === "playlist" || link.kind === "festival" ? await addList(link, bandFile.bands, festFile)
      : await addBand(link, bandFile.bands);
  } catch (e) { result = `needs a look: ${e.message.split("\n")[0]}`; }
  result = scrub(result);
  results.push({ id: link.id, result });
  console.log(link.kind, host(link.url), "->", result);
  // Save after each link, so a slow playlist doesn't lose the ones before it.
  await writeJson("bands.json", bandFile); await writeJson("venues-northwest.json", venueFile);
  await writeJson("festivals.json", festFile); await writeFile(RESULTS_FILE, JSON.stringify(results));
}
