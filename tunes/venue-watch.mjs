// Gorge Bowl: keeps tunes/venues.json up to date.
// 1. Finds venues that show up in posted shows (the app's "Post a show") or manual.json but aren't on the list yet.
// 2. For any venue with a website that hasn't been checked (or not in 30 days), looks for a calendar
//    the app can read. If it finds one, the venue switches to "auto" and fetch-shows.mjs starts importing it.
// 3. Opens (or updates) a GitHub issue listing venues that need a person: no website on file, or nothing readable.
// Runs each morning before fetch-shows.mjs (see .github/workflows/shows.yml).
import { readFile, writeFile } from "node:fs/promises";
import { TZ, sniff } from "./calendars.mjs";

const here = new URL(".", import.meta.url);
const root = new URL("..", here);
const today = new Date().toLocaleDateString("en-CA", { timeZone: TZ });
const daysSince = d => d ? Math.round((Date.parse(today) - Date.parse(d)) / 864e5) : Infinity;
const key = n => String(n || "").toLowerCase().replace(/&/g, "and").replace(/[’']/g, "")
  .replace(/\b(the|brewing|brewery|brewers|company|co|pub|bar|taproom|tasting room)\b/g, "").replace(/[^a-z0-9]/g, "");

const file = new URL("venues.json", here);
const data = JSON.parse(await readFile(file, "utf8"));
const venues = data.venues;
const known = new Map();
for (const v of venues) for (const n of [v.name, ...(v.aliases || [])]) known.set(key(n), v);

/* Venues people have used: posted shows (public read, same key the app uses) and manual.json. */
const used = [];
try {
  const html = await readFile(new URL("index.html", root), "utf8");
  const url = (html.match(/const DB_URL = "([^"]+)"/) || [])[1], k = (html.match(/const DB_KEY = "([^"]+)"/) || [])[1];
  if (url && k) {
    const res = await fetch(url.replace(/\/+$/, "") + "/rest/v1/upcoming_shows?select=venue,town", { headers: { apikey: k } });
    if (res.ok) used.push(...await res.json());
  }
} catch (e) { console.log("couldn't read posted shows:", e.message); }
try { used.push(...(JSON.parse(await readFile(new URL("manual.json", here), "utf8")).shows || [])); } catch {}

const added = [];
for (const s of used) {
  if (!s.venue || known.has(key(s.venue))) continue;
  const v = { name: s.venue, town: s.town || "", website: "", status: "new", firstSeen: today };
  venues.push(v); known.set(key(v.name), v); added.push(v.name);
}

/* Check websites: new venues, and anything not readable yet that hasn't been looked at in 30 days. */
const found = [];
for (const v of venues) {
  if (!v.website || v.status === "auto" || v.status === "custom") continue;
  if (v.status !== "new" && daysSince(v.checked) < 30) continue;
  const r = await sniff(v.website);
  v.checked = today; v.lastCheck = r.notes.join("; ");
  if (r.feed) { v.status = "auto"; v.feed = r.feed; found.push(v.name); }
  else if (v.status === "new") v.status = "no-calendar";
}

/* Who needs a person: just added without a website, or checked and nothing readable, and not flagged before. */
const needs = venues.filter(v => !v.flagged && (v.status === "new" || (v.firstSeen && v.status === "no-calendar")));
for (const v of needs) v.flagged = today;

await writeFile(file, JSON.stringify(data, null, 1) + "\n");
console.log({ added, found, flagged: needs.map(v => v.name) });

/* Tell Joe on GitHub (it emails the repo owner). */
const token = process.env.GITHUB_TOKEN, repo = process.env.GITHUB_REPOSITORY;
if (token && repo && (needs.length || found.length)) {
  const api = (path, opts = {}) => fetch(`https://api.github.com/repos/${repo}${path}`, { ...opts,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" } }).then(r => r.json());
  const lines = [
    `**${today}**`,
    ...found.map(n => `- ✅ **${n}**: found a calendar the app can read. Its shows now import automatically.`),
    ...needs.map(v => v.website
      ? `- 🔎 **${v.name}** (${v.town || "town?"}): checked ${v.website}, ${v.lastCheck || "nothing readable"}. Shows will need posting by hand.`
      : `- ➕ **${v.name}** (${v.town || "town?"}): new venue from a posted show, no website on file. Add its website in \`tunes/venues.json\` (status \`new\`) and it gets checked next morning, or ask Claude to look it up.`)
  ];
  const open = await api(`/issues?state=open&labels=venues&per_page=1`);
  if (Array.isArray(open) && open[0]) await api(`/issues/${open[0].number}/comments`, { method: "POST", body: JSON.stringify({ body: lines.join("\n") }) });
  else await api(`/issues`, { method: "POST", body: JSON.stringify({ title: "Music venues to check", labels: ["venues"],
    body: "New venues from posted shows, and what the morning check found on their websites.\n\n" + lines.join("\n") }) });
}
