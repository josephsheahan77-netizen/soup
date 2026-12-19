// Tour finder: links people added on the private page ("Add a band or venue").
// For each new link it checks the website itself:
//   band  -> finds how the site shows its tour (Seated, Bandsintown plug-in, or dates on the page),
//            reads it once to be sure, and adds the band to bands.json.
//   venue -> notes what kind of calendar the site uses and adds it to venues-northwest.json.
// Anything it can't read is listed as "needs a look" in new-this-week.md.
//   node tourfinder/add-links.mjs            (reads the list from Supabase)
//   TF_LINKS_FILE=links.json node ...        (reads a local list instead, for testing)
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { get, decode, READ, today } from "./readers.mjs";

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
  try { html = await get(url); } catch (e) { return { html, why: e.message }; }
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

async function addBand(link, bands) {
  if (bands.some(b => host(b.site) && host(b.site) === host(link.url))) return "already on the list";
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
  bands.push({ name, site: new URL("/", link.url).href.replace(/\/$/, ""), tour: found.tour, added: today });
  return `added as "${name}" (${shows} upcoming shows)`;
}

const CALENDARS = [
  [/wp-json\/tribe|tribe-events/i, "WordPress events calendar"], [/etix\.com/i, "Etix"], [/tixr\.com/i, "Tixr"],
  [/ticketweb/i, "TicketWeb"], [/eventbrite\./i, "Eventbrite"], [/seetickets/i, "See Tickets"], [/dice\.fm/i, "DICE"],
  [/"@type"\s*:\s*"(Music)?Event"/i, "event data in the page"], [/eventcalendarapp/i, "event calendar app"],
  [/ticketmaster\./i, "Ticketmaster links"], [/squarespace/i, "Squarespace"], [/wix\.com/i, "Wix"]];

async function addVenue(link, list) {
  if (list.venues.some(v => host(v.site) === host(link.url))) return "already on the list";
  let html = "";
  try { html = await get(link.url); } catch (e) { return `needs a look: ${e.message}`; }
  const calendar = (CALENDARS.find(([re]) => re.test(html)) || [, ""])[1];
  const name = link.name || siteName(html, link.url) || host(link.url);
  list.venues.push({ name, town: "", site: link.url, calendar, status: calendar ? "readable" : "check", added: today });
  return `added as "${name}"${calendar ? ` (calendar: ${calendar})` : " (calendar type not found yet)"}`;
}

const checked = await readJson("links-checked.json", {});
const bandFile = await readJson("bands.json", { bands: [] });
const venueFile = await readJson("venues-northwest.json", { venues: [] });
const thisWeek = [];
let all = [];
try { all = await links(); } catch (e) { console.log("Couldn't get the added links:", e.message); }
for (const link of all) {
  const k = link.url.toLowerCase();
  if (checked[k]) continue;
  let result;
  try { result = link.kind === "venue" ? await addVenue(link, venueFile) : await addBand(link, bandFile.bands); }
  catch (e) { result = `needs a look: ${e.message.split("\n")[0]}`; }
  checked[k] = { kind: link.kind, checked: today, result };
  thisWeek.push({ ...link, result });
  console.log(link.kind, link.url, "->", result);
}
await writeJson("bands.json", bandFile);
await writeJson("venues-northwest.json", venueFile);
await writeJson("links-checked.json", checked);
await writeJson("links-this-week.json", thisWeek);
console.log(thisWeek.length, "new links checked");
