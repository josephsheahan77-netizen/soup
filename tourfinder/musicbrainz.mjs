// MusicBrainz: the free, open music database. Used to find an artist's own website
// and what genres people tag them with. Their rule: no more than one request a second,
// and a User-Agent that says who we are. They are often busy, so we wait and try again.
const UA = { "User-Agent": "NextShow/1.0 ( https://soupsandtunes.com/nextshow )", Accept: "application/json" };
const wait = ms => new Promise(r => setTimeout(r, ms));
let last = 0;

async function mb(path) {
  for (let i = 0; i < 6; i++) {
    const gap = Date.now() - last; if (gap < 1200) await wait(1200 - gap);
    last = Date.now();
    const r = await fetch("https://musicbrainz.org/ws/2/" + path, { headers: UA }).catch(() => null);
    if (r?.ok) return r.json();
    await wait(2500 * (i + 1));
  }
  throw new Error("MusicBrainz is busy");
}

const squash = t => String(t).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
  .replace(/&/g, "and").replace(/^the\s+/, "").replace(/[^a-z0-9]/g, "");

// Only an exact name match counts; "The" and punctuation don't matter.
export async function findArtist(name, { site = false } = {}) {
  const s = await mb(`artist/?query=${encodeURIComponent(`artist:"${name.replace(/"/g, "")}"`)}&limit=5&fmt=json`);
  const a = (s.artists || []).find(x => x.score >= 90 && (squash(x.name) === squash(name) || (x.aliases || []).some(y => squash(y.name) === squash(name))));
  if (!a) return null;
  const tags = (a.tags || []).sort((x, y) => y.count - x.count).map(t => t.name.toLowerCase());
  const out = { id: a.id, name: a.name, tags, genres: genresOf(tags) };
  if (site) {
    const d = await mb(`artist/${a.id}?inc=url-rels&fmt=json`);
    const home = (d.relations || []).filter(r => r.type === "official homepage" && !r.ended).map(r => r.url.resource);
    // A band's own site, not a label, Facebook or Bandcamp page.
    out.site = home.find(u => !/facebook|instagram|twitter|bandcamp|myspace|linktr|youtube|spotify/i.test(u)) || "";
  }
  return out;
}

// Genre names people can pick on the page, and the words that put an act in them.
export const GENRES = {
  bluegrass: /bluegrass|newgrass|jamgrass|string band|\bpickin|old[- ]time|\bgrass\b/,
  americana: /americana|alt[- ]country|\broots\b|folk|singer[- ]songwriter|outlaw|red dirt/,
  jam: /\bjam\b|jam band|jamband|grateful|dead\b|\bphish|jerry|improv/,
  country: /country|honky|western swing|outlaw/,
  rock: /\brock\b|punk|garage|grunge|indie|alternative|psych|shoegaze|post-punk|emo\b/,
  metal: /metal|thrash|doom|sludge|grindcore|hardcore|deathcore|black metal|stoner/,
  edm: /electronic|\bedm\b|house|techno|dubstep|drum (and|&|n) bass|\bdnb\b|trance|bass music|electronica|\bdj\b|\bdance\b|downtempo|breakbeat|jungle|livetronica/,
  hiphop: /hip[- ]?hop|\brap\b|rapper|trap\b|boom bap|\bmc\b/,
  jazz: /jazz|swing|bebop|big band/,
  blues: /blues|soul|funk|r&b|rhythm and blues|motown/,
  reggae: /reggae|ska\b|dub\b|dancehall/,
  latin: /latin|cumbia|salsa|mariachi|reggaeton|norte[nñ]o|banda\b/,
};
export function genresOf(tags) {
  const text = (Array.isArray(tags) ? tags.slice(0, 8).join(" | ") : String(tags)).toLowerCase();
  return Object.keys(GENRES).filter(g => GENRES[g].test(text));
}
