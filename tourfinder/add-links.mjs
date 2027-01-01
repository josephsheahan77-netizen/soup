// Tour finder: links people added on the private page ("Add a band or venue").
// For each new link it checks the website itself:
//   band  -> finds how the site shows its tour (Seated, Bandsintown plug-in, or dates on the page),
//            reads it once to be sure, and adds the band to bands.json.
//   venue -> works out how to read the venue's calendar and adds it to venues-northwest.json.
//   playlist -> (Spotify, Apple Music, YouTube, Amazon Music) every artist on it is looked up on
//            MusicBrainz for their own website, then checked like a band.
//   festival -> the lineup is read the same way and saved to festivals.json for the "I wish I could" tab.
// Anything it can't read is listed as "needs a look" in new-this-week.md.
//   node tourfinder/add-links.mjs            (reads the list from Supabase)
//   TF_LINKS_FILE=links.json node ...        (reads a local list instead, for testing)
//   node tourfinder/add-links.mjs --count    (only says how many links are waiting; quick, for the 15-minute check)
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { appendFile } from "node:fs/promises";
import { get, decode, READ, today } from "./readers.mjs";
import { sniff } from "../tunes/calendars.mjs";
import { findArtist } from "./musicbrainz.mjs";
import { artistsFrom } from "./playlists.mjs";

const here = new URL(".", import.meta.url);
const SUPABASE = "https://tejtuiucbhaszlxolkou.supabase.co";
const KEY = "sb_publishable_5TJ0qE7DynhKzA1Et5-VdQ__rbgAS_6"; // public key; can only call the allowed functions

const readJson = async (name, fallback) => readFile(new URL(name, here), "utf8").then(JSON.parse).catch(() => fallback);
const writeJson = (name, data) => writeFile(new URL(name, here), JSON.stringify(data, null, 1) + "\n");
const host = u => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };

async function links() {
  if (process.env.TF_LINKS_FILE) return JSON.parse(await readFile(process.env.TF_LINKS_FILE, "utf8"));
  const res = await fetch(`${SUPABASE}/rest/v1/rpc/tf_links_recent`, {
    method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" }, body: "{}" });
  if (!res.ok) throw new Error(`Supabase said ${res.status} (run supabase/tour-finder.sql?)`);
  return res.json();
}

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
    ...(extra.genres?.length ? { genres: extra.genres } : {}), ...(extra.from ? { from: extra.from } : {}), via: extra.via || link.url });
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
    const r = await addBand({ url: a.site, name: a.name }, bands, { genres: a.genres, from: from ? `festival: ${title}` : "", via: link.url }).catch(e => "needs a look: " + e.message);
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

const checked = await readJson("links-checked.json", {});
let all = [];
try { all = await links(); } catch (e) { console.log("Couldn't get the added links:", e.message); }
// Now that anyone can use Next Show, a link is only opened once it's OK'd (listed in approved.json).
// New ones wait, and GitHub emails a list of them once.
const approved = new Set((await readJson("approved.json", { urls: [] })).urls.map(u => u.toLowerCase()));
const unchecked = all.filter(l => !checked[l.url.toLowerCase()]);
const waiting = unchecked.filter(l => approved.has(l.url.toLowerCase()));
const held = unchecked.filter(l => !approved.has(l.url.toLowerCase()));
if (process.argv.includes("--count")) {
  const told = await readJson("links-held.json", { urls: [] });
  const fresh = held.filter(l => !told.urls.includes(l.url.toLowerCase()));
  console.log(waiting.length, "links OK'd and waiting;", held.length, "waiting for an OK,", fresh.length, "of them new");
  if (fresh.length) {
    await writeFile(new URL("held-email.md", here), "These links were added on Next Show and are waiting for your OK before they're opened. " +
      "Tell Claude which ones are fine.\n\n" + held.map(l => `- ${l.kind}: ${l.name ? l.name + " · " : ""}${l.url}${l.names ? " (with a pasted lineup)" : ""}`).join("\n") + "\n");
    await writeJson("links-held.json", { urls: [...new Set([...told.urls, ...fresh.map(l => l.url.toLowerCase())])] });
  }
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT,
    `pending=${waiting.length}\nvenues=${waiting.filter(l => l.kind === "venue").length}\nheld=${fresh.length}\n`);
  process.exit(0);
}
const bandFile = await readJson("bands.json", { bands: [] });
const venueFile = await readJson("venues-northwest.json", { venues: [] });
const festFile = await readJson("festivals.json", { festivals: [] });
const thisWeek = [];
for (const link of waiting) {
  const k = link.url.toLowerCase();
  let result;
  try {
    result = link.kind === "venue" ? await addVenue(link, venueFile)
      : link.kind === "playlist" || link.kind === "festival" ? await addList(link, bandFile.bands, festFile)
      : await addBand(link, bandFile.bands);
  } catch (e) { result = `needs a look: ${e.message.split("\n")[0]}`; }
  checked[k] = { kind: link.kind, checked: today, result };
  thisWeek.push({ ...link, result });
  console.log(link.kind, link.url, "->", result);
  // Save after each link, so a slow playlist doesn't lose the ones before it.
  await writeJson("bands.json", bandFile); await writeJson("venues-northwest.json", venueFile);
  await writeJson("festivals.json", festFile); await writeJson("links-checked.json", checked);
}
await writeJson("links-this-week.json", thisWeek);
