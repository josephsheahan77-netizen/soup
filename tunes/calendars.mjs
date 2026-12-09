// Gorge Bowl: readers for the common kinds of venue calendars, plus a checker that looks at a
// venue's website and works out which kind (if any) it has. Used by fetch-shows.mjs and venue-watch.mjs.

export const TZ = "America/Los_Angeles";
export const get = async (url, as = "text") => {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (GorgeBowl calendar reader)" }, redirect: "follow" });
  if (!res.ok) throw new Error(`${res.status} from ${url}`);
  return as === "json" ? res.json() : res.text();
};
export const decode = s => String(s || "").replace(/&amp;/g, "&").replace(/&#0?39;|&rsquo;|&#8217;/g, "'").replace(/&quot;|&#8220;|&#8221;/g, '"')
  .replace(/&#8211;|&ndash;/g, "–").replace(/&#8212;|&mdash;/g, "—").replace(/&nbsp;/g, " ").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
export const localDayTime = ms => {
  const d = new Date(ms);
  return { day: d.toLocaleDateString("en-CA", { timeZone: TZ }),
           time: d.toLocaleTimeString("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }) };
};
const cleanAct = t => t.replace(/^live music\s*(with|featuring|feat\.?|:|-)\s*/i, "").replace(/^\*?sold out\*?\s*[-–]?\s*/i, "").trim();

/* iCal (.ics): WordPress "The Events Calendar" (?ical=1), Google Calendar, and most calendar apps. */
export async function readIcal({ url }, venue, town) {
  const ics = (await get(url)).replace(/\r?\n[ \t]/g, "");
  if (!/BEGIN:VCALENDAR/.test(ics)) throw new Error("not an iCal feed");
  return ics.split("BEGIN:VEVENT").slice(1).map(ev => {
    const f = k => (ev.match(new RegExp("^" + k + "[^:\\n]*:(.*)$", "m")) || [])[1] || "";
    const m = f("DTSTART").match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})\d{2}(Z)?)?/);
    if (!m) return null;
    const title = f("SUMMARY").replace(/\\,/g, ",").replace(/\\;/g, ";").trim();
    const when = m[6] ? localDayTime(Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]))   // UTC time: convert to Pacific
                      : { day: `${m[1]}-${m[2]}-${m[3]}`, time: m[4] ? `${m[4]}:${m[5]}` : "" };
    return { act: cleanAct(title), title, venue, town, ...when, url: f("URL").trim() };
  }).filter(Boolean);
}

/* Squarespace events page: add ?format=json and it lists upcoming events. */
export async function readSquarespace({ page }, venue, town) {
  const data = await get(page.replace(/\?.*$/, "") + "?format=json", "json");
  if (!Array.isArray(data.upcoming)) throw new Error("no Squarespace event list");
  const origin = new URL(page).origin;
  return data.upcoming.map(e => ({ act: cleanAct(decode(e.title)), title: e.title || "", venue, town,
    ...localDayTime(e.startDate), url: e.fullUrl ? origin + e.fullUrl : page }));
}

/* Event Calendar App widget (used by Trout Lake Hall): JSON, a few pages long. */
export async function readEventCalendarApp({ id, uuid }, venue, town) {
  const out = [];
  let url = `https://api.eventcalendarapp.com/events?id=${id}&widgetUuid=${uuid}`;
  for (let page = 0; url && page < 6; page++) {
    const data = await get(url, "json");
    for (const e of data.events || []) {
      const t = String(e.timezoneStart || "").match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
      if (t) out.push({ act: cleanAct(decode(e.summary)), title: e.summary || "", venue, town, day: t[1], time: t[2], url: e.url || "" });
    }
    url = data.pages && data.pages.nextPage;
  }
  return out;
}

/* Wix Events (used by The Ruins): each event in the page carries an "add to Google Calendar" link
   with its title and start time, plus a slug for its own page. */
export async function readWixEvents({ page }, venue, town) {
  const html = await get(page), origin = new URL(page).origin, out = [];
  const slugs = [...html.matchAll(/"slug":"([^"]+)"/g)].map(m => ({ at: m.index, slug: m[1] }));
  for (const m of html.matchAll(/"calendarLinks":\{"google":"([^"]+)"/g)) {
    const q = new URL(m[1].replace(/\\\//g, "/").replace(/\\u0026/g, "&")).searchParams;
    const d = (q.get("dates") || "").match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})\d{2}(Z)?/);
    if (!d || !q.get("text")) continue;
    const when = d[6] ? localDayTime(Date.UTC(+d[1], d[2] - 1, +d[3], +d[4], +d[5])) : { day: `${d[1]}-${d[2]}-${d[3]}`, time: `${d[4]}:${d[5]}` };
    const slug = slugs.filter(x => x.at < m.index).pop();
    out.push({ act: cleanAct(q.get("text")), title: q.get("text"), venue, town, ...when, url: slug ? `${origin}/event-details/${slug.slug}` : page });
  }
  if (!out.length && !/wix/i.test(html)) throw new Error("no Wix events");
  return out;
}

export const READERS = { ical: readIcal, squarespace: readSquarespace, eventcalendarapp: readEventCalendarApp, wixevents: readWixEvents };

/* Look at a venue's website and find a calendar we can read. Returns {type, ...} or null, plus notes. */
export async function sniff(website) {
  const notes = [];
  let origin;
  try { origin = new URL(/^https?:/.test(website) ? website : "https://" + website).origin; }
  catch { return { feed: null, notes: ["website address looks wrong"] }; }
  const paths = ["", "/events", "/music", "/live-music", "/calendar", "/shows", "/events-calendar"];
  const tries = [];
  let reached = 0;
  for (const p of paths) {
    let html;
    try { html = await get(origin + p); reached++; } catch { continue; }
    const page = origin + p;
    const uuid = (html.match(/data-widgetuuid="([0-9a-f-]{36})"/i) || [])[1];
    const calId = (html.match(/eventCalId\s*=\s*(\d+)/) || [])[1];
    if (uuid && calId) tries.push({ type: "eventcalendarapp", id: +calId, uuid });
    for (const m of html.matchAll(/calendar\.google\.com\/calendar\/(?:u\/\d\/)?embed\?[^"'\s>]*?src=([^&"'\s>]+)/g))
      tries.push({ type: "ical", url: `https://calendar.google.com/calendar/ical/${m[1]}/public/basic.ics` });
    for (const m of html.matchAll(/href="([^"]*(?:\?ical=1|\.ics)[^"]*)"/g))
      tries.push({ type: "ical", url: new URL(decode(m[1]).replace(/^webcal:/, "https:"), page).href });
    if (/tribe-events|wp-json\/tribe\/events/.test(html)) tries.push({ type: "ical", url: origin + "/events/?ical=1" });
    if (/squarespace/i.test(html)) {
      tries.push({ type: "squarespace", page });
      for (const m of html.matchAll(/href="(\/[a-z0-9-]*(?:event|music|show|calendar|live|happening)[a-z0-9-]*)"/gi))
        tries.push({ type: "squarespace", page: origin + m[1] });
    }
    if (/"calendarLinks":\{"google"/.test(html)) tries.push({ type: "wixevents", page });
    if (/eventbrite\.com\/o\//.test(html)) notes.push("sells tickets on Eventbrite");
    if (/facebook\.com\/[^"]*\/events/.test(html)) notes.push("links to Facebook events");
  }
  if (!reached) return { feed: null, notes: ["website didn't load"] };
  const seen = new Set();
  for (const t of tries) {
    const key = JSON.stringify(t); if (seen.has(key)) continue; seen.add(key);
    try { const ev = await READERS[t.type](t, "x", "x"); if (Array.isArray(ev)) return { feed: t, notes: [...notes, `${ev.length} events found`] }; }
    catch { /* not this one */ }
  }
  return { feed: null, notes: notes.length ? notes : ["no calendar the app can read"] };
}
