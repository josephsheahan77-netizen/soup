// Pull artist names out of a playlist (Spotify, Apple Music, YouTube, Amazon Music)
// or a festival's lineup page. Only public pages; nothing needs a login.
import { createRequire } from "node:module";
import { get, decode } from "./readers.mjs";
import { findArtist } from "./musicbrainz.mjs";

const uniq = list => [...new Map(list.map(n => [n.toLowerCase(), n])).values()];
// "Billy Strings, Don Julin" / "A feat. B" / "A & B" (only split & when both sides are
// already artists elsewhere in the list would be safer; we keep "&" names whole).
const splitArtists = t => decode(t).split(/,\s+|\s+(?:feat\.?|ft\.?|featuring|with|x)\s+/i).map(s => s.replace(/\u00a0/g, " ").trim()).filter(Boolean);

async function render(url, fn) {
  const { chromium } = createRequire(import.meta.url)("playwright");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ locale: "en-US" });
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(5000);
    for (let i = 0; i < 15; i++) { await page.mouse.wheel(0, 1200); await page.waitForTimeout(500); }
    return await fn(page);
  } finally { await browser.close(); }
}

async function spotify(url) {
  const m = url.match(/(playlist|album|artist)\/([A-Za-z0-9]+)/);
  if (!m) throw new Error("not a Spotify playlist link");
  const html = await get(`https://open.spotify.com/embed/${m[1]}/${m[2]}`);
  const data = JSON.parse(html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  const e = data.props.pageProps.state.data.entity;
  if (m[1] === "artist") return { title: e.name, artists: [e.name] };
  return { title: e.name || e.title, artists: (e.trackList || []).flatMap(t => splitArtists(t.subtitle || "")) };
}

async function apple(url) {
  const html = await get(url);
  const names = [...html.matchAll(/"artistName":"((?:[^"\\]|\\.)*)"/g)].map(m => JSON.parse(`"${m[1]}"`));
  const title = decode((html.match(/<meta property="og:title" content="([^"]+)/) || [])[1] || "").replace(/ (on|-) Apple Music.*$/, "");
  return { title, artists: names.flatMap(splitArtists) };
}

async function youtube(url) {
  const id = new URL(url).searchParams.get("list");
  if (!id) throw new Error("not a YouTube playlist link");
  const html = await get(`https://www.youtube.com/playlist?list=${id}&hl=en`);
  const data = JSON.parse(html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/)[1]);
  const vids = [];
  (function walk(o) {
    if (!o || typeof o !== "object") return;
    if (o.playlistVideoRenderer) {                                      // older layout
      const v = o.playlistVideoRenderer;
      vids.push({ channel: v.shortBylineText?.runs?.[0]?.text || "", title: v.title?.runs?.[0]?.text || "" });
    } else if (o.lockupViewModel) {                                     // newer layout
      const m = o.lockupViewModel.metadata?.lockupMetadataViewModel;
      vids.push({ channel: m?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text?.content || "",
        title: m?.title?.content || "" });
    }
    for (const k in o) walk(o[k]);
  })(data);
  // The uploader is often a fan, so the band usually comes from the title: "Artist - Song", "Artist, Song".
  // Names that aren't real artists are dropped later, when MusicBrainz is asked about them.
  const artists = vids.flatMap(({ channel, title }) => {
    if (/ - Topic$/.test(channel)) return [channel.replace(/ - Topic$/, "")];
    if (/VEVO$/i.test(channel)) return [channel.replace(/VEVO$/i, "")];
    const lead = title.match(/^(.+?)\s*(?:\s[-–—|:]\s|,\s|\s"|\s\()/);
    return lead ? splitArtists(lead[1]) : [];
  });
  const title = (html.match(/<meta property="og:title" content="([^"]+)/) || [])[1] || "";
  return { title: decode(title), artists };
}

async function amazon(url) {
  return render(url, async page => ({
    title: (await page.title()).replace(/ on Amazon Music.*$/i, ""),
    artists: (await page.$$eval("a[href*='/artists/']", as => as.map(a => a.textContent.trim()))).flatMap(splitArtists),
  }));
}

// A festival lineup page: names are in headings, links, list items or image alt text.
// Everything that could be a name is checked against MusicBrainz; only real artists stay.
async function festival(url, pasted = []) {
  const found = await render(url, async page => {
    const texts = [];
    for (const f of page.frames()) {
      texts.push(...await f.$$eval("h1,h2,h3,h4,h5,h6,a,li,strong,b,span,p,div", els => els
        .filter(e => e.children.length === 0 || e.matches("a,li,h1,h2,h3,h4,h5,h6"))
        .map(e => e.innerText || "")).catch(() => []));
      texts.push(...await f.$$eval("img[alt]", els => els.map(e => e.alt)).catch(() => []));
      // Names that only appear in links: /artist-page/sierra-hull, /artists/billy-strings
      texts.push(...await f.$$eval("a[href]", els => els.map(e => e.getAttribute("href"))
        .map(h => (h.match(/\/(?:artists?|artist-page|performers?|bands?|lineup)\/([a-z0-9-]{3,60})\/?$/i) || [])[1])
        .filter(Boolean).map(x => x.replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase()))).catch(() => []));
    }
    const ld = await page.$$eval("script[type='application/ld+json']", s => s.map(x => x.textContent)).catch(() => []);
    return { texts, ld, title: await page.title(), body: await page.innerText("body").catch(() => "") };
  });
  let when = "", where = "", name = "";
  for (const t of found.ld) {
    try {
      for (const e of [JSON.parse(t)].flat()) if (/Event|Festival/.test(e["@type"])) {
        name ||= e.name; when ||= (e.startDate || "").slice(0, 10);
        const a = e.location?.address; where ||= a ? [a.addressLocality, a.addressRegion].filter(Boolean).join(", ") : e.location?.name || "";
        for (const p of [e.performer].flat().filter(Boolean)) found.texts.unshift(p.name || p);
      }
    } catch {}
  }
  const STOP = /^(home|tickets?|lineup|line-up|info|faq|about|contact|camping|schedule|news|shop|merch|menu|more|buy|sponsors?|volunteer|vendors?|press|lodging|travel|directions|policies|map|gallery|photos|videos?|sign up|subscribe|privacy|terms|accessibility|donate|day \d|friday|saturday|sunday|thursday|monday|with|and|tba|more to come|presented by.*|.*\b(festival|fest|tickets|camping|parking|passes|pass)\b.*)$/i;
  const cands = uniq(found.texts.flatMap(t => String(t).split(/\n|\s+[•·|]\s+|,\s+/))
    .map(t => t.replace(/\s+/g, " ").replace(/^[-–•*\s]+|[-–•*\s]+$/g, "").trim())
    .filter(t => t.length >= 2 && t.length <= 45 && !/[@:/?!]|^\d|\d{3,}|\.com/.test(t) && !STOP.test(t) && t.split(" ").length <= 6));
  // Band names pasted on the Add tab beat anything read off the page.
  const artists = pasted.length ? [...pasted] : [];
  for (const c of pasted.length ? [] : cands.slice(0, 150)) {
    try { const a = await findArtist(c); if (a) artists.push(a.name); } catch { break; }
  }
  if (!when) {
    const m = found.body.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:\s*[-–]\s*(?:[A-Za-z]+\.?\s+)?\d{1,2})?,?\s+20\d\d\b/i);
    when = m ? m[0] : "";
  }
  return { title: name || found.title.split(/\s+[|–—-]\s+/)[0], artists, when, where };
}

export async function artistsFrom(url, kind = "playlist", names = "") {
  const h = new URL(url).hostname;
  const pasted = uniq(String(names || "").split(/\n|,|;|•|·|\|/).map(t => t.replace(/^[-*\d.)\s]+/, "").replace(/\s+/g, " ").trim()).filter(t => t.length > 1 && t.length < 80));
  let out;
  if (kind === "festival") out = await festival(url, pasted).catch(e => { if (pasted.length) return { title: "", artists: pasted, when: "", where: "" }; throw e; });
  else if (/spotify\.com$/.test(h)) out = await spotify(url);
  else if (/music\.apple\.com$/.test(h)) out = await apple(url);
  else if (/youtube\.com$|youtu\.be$/.test(h)) out = await youtube(url);
  else if (/amazon\./.test(h)) out = await amazon(url);
  else throw new Error("only Spotify, Apple Music, YouTube or Amazon Music playlists");
  // Most-played first (a playlist with 60 Billy Strings songs lists him once, at the top).
  const count = new Map();
  for (const a of out.artists.filter(a => a && !/^various artists$/i.test(a))) count.set(a, (count.get(a) || 0) + 1);
  return { ...out, artists: uniq([...count].sort((a, b) => b[1] - a[1]).map(([a]) => a)) };
}
