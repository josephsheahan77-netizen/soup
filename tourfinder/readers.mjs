// Tour finder: readers for the band websites (used by fetch-tours.mjs and add-links.mjs).
import { createRequire } from "node:module";
import { get, decode } from "../tunes/calendars.mjs";
export { get, decode };

export const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
export const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
export const clean = t => decode(String(t || "")).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim();
// "DES MOINES" -> "Des Moines"; leaves mixed-case names alone.
const title = t => t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s\-/(])([a-z])/g, (_, a, b) => a + b.toUpperCase()) : t;
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/* Dates written on the page, like:
   Mar 21, 2027 / Kansas City, MO / Warehouse On Broadway / with Yonder Mountain String Band, ... / Tickets
   A festival shows its name before the town, and sometimes no venue. */
export async function readPage({ url }) {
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
export async function readSeated({ id }) {
  const d = JSON.parse(await get(`https://cdn.seated.com/api/tour/${id}?include=tour-events`));
  return (d.included || []).filter(x => x.type === "tour-events").map(({ attributes: a }) => {
    const [city, region = ""] = (a["formatted-address"] || "").split(/,\s*/);
    return { day: a["starts-at-date-local"], venue: a["venue-name"] || "", city: city || "", state: region, with: [] };
  });
}

/* A Bandsintown box on the band's own page: open the page in a browser (as a phone would) and read
   the dates it shows, like "Jun. 25 - 27, 2027 / Ten Mile Creek Revival 2027 / Laytonville, CA". */
export async function readBitWidget({ url }) {
  const { chromium } = createRequire(import.meta.url)("playwright");
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext()).newPage();
    // The band's page downloads its own date list from Bandsintown to fill the box. Keep a copy: on some
    // computers (GitHub's) the box downloads the list but never draws it, so the list is the fallback.
    const listed = [];
    page.on("response", async r => {
      if (!/rest\.bandsintown\.com\/.*\/events/i.test(r.url())) return;
      const t = await r.text().catch(() => "");
      try { const a = JSON.parse(t.trim().startsWith("[") ? t : t.slice(t.indexOf("(") + 1, t.lastIndexOf(")"))); if (Array.isArray(a)) listed.push(...a); } catch {}
    });
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(6000);
    for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 800); await page.waitForTimeout(700); }
    // Wix only loads a plug-in's frame once it's on screen, so bring each frame into view.
    for (const fr of await page.$$("iframe")) { await fr.scrollIntoViewIfNeeded().catch(() => {}); await page.waitForTimeout(1500); }
    await page.waitForSelector(".bit-widget", { timeout: 30000 }).catch(() => {});
    // The Bandsintown app for Wix sites lays each show out in labeled pieces: day, month, venue, town (no year).
    for (const f of page.frames().filter(f => /bandsintown/i.test(f.url()))) {
      await f.waitForSelector(".bth-day", { timeout: 8000 }).catch(() => {});
      const rows = await f.$$eval("bit-hr", els => els.map(e => ["bth-day", "bth-month", "bth-venue", "bth-location"]
        .map(c => e.querySelector("." + c)?.textContent.trim() || ""))).catch(() => []);
      if (!rows.length) continue;
      const now = new Date();
      return rows.map(([d, mon, venue, where]) => {
        const m = MONTHS[mon.slice(0, 3).toLowerCase()], [city, state = ""] = where.split(/,\s*/);
        if (!m || !/^\d+$/.test(d) || !city) return null;
        return { day: iso(m < now.getMonth() + 1 ? now.getFullYear() + 1 : now.getFullYear(), m, d), venue: clean(venue), city: title(clean(city)), state: clean(state), with: [] };
      }).filter(Boolean);
    }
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
    if (!out.length && listed.length) return fromList(listed);
    return out;
  } finally { await browser.close(); }
}

// Bandsintown's date list, as the band's page downloads it: one entry per show.
function fromList(list) {
  const seen = new Set();
  return list.filter(e => e?.datetime && e.venue).map(e => {
    const v = e.venue, us = !v.country || /united states|^us$|^usa$/i.test(v.country);
    return { day: e.datetime.slice(0, 10), venue: clean(v.name || ""), city: title(clean(v.city || "")),
      state: clean(us || /canada/i.test(v.country) ? v.region || "" : v.country), with: (e.lineup || []).slice(1).map(clean) };
  }).filter(s => s.day >= today && !seen.has(s.day + s.venue) && seen.add(s.day + s.venue));
}

export const READ = { page: readPage, seated: readSeated, bitwidget: readBitWidget };
