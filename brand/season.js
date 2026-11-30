/* Soups & Tunes: the seasons. One file, used by every page, so the whole brand changes together.
   To change a season's colors or photo, edit this file only. See BRAND.md.

   The colors follow the calendar. Each season holds its own palette, and over the last three
   weeks before the next season starts, the colors slowly blend into the next one.
   The header photo changes on the first day of a season (December always gets the ornaments). */
const SEASONS = (() => {
  const PALETTES = {
    winter: {band:"#2f4256", bandInk:"#f5f1e8", ground:"#f3f0e8", card:"#fffdf8", line:"#d8d4c8", a1:"#2e5a47", a2:"#33363a", a3:"#8fa7ba"},   // slate blue, evergreen, charcoal, ivory
    spring: {band:"#4c6848", bandInk:"#fbf9ee", ground:"#f5f7ec", card:"#ffffff", line:"#dce2cb", a1:"#4f7f32", a2:"#a9bc94", a3:"#ecd56a"},   // sage, fresh green, pale yellow
    summer: {band:"#1d6f7a", bandInk:"#ffffff", ground:"#f7fcfc", card:"#ffffff", line:"#cde8ea", a1:"#0e7480", a2:"#7cc4e8", a3:"#f4e47a"},   // cool aqua, sky blue, pale lemon, white
    fall:   {band:"#3d4226", bandInk:"#f6ecd6", ground:"#f8efdf", card:"#fffaf1", line:"#e3cfa8", a1:"#b5521a", a2:"#6b7a3a", a3:"#d99a2b"}    // olive, burnt orange, harvest gold, cream
  };
  /* What each color is for (the CSS variable it fills). */
  const VAR_NAMES = {band:"--band", bandInk:"--band-ink", ground:"--ground", card:"--card", line:"--line", a1:"--a1", a2:"--a2", a3:"--a3"};
  /* Season start dates: equinoxes and solstices (month is 0-based). */
  const STARTS = [["spring",2,20],["summer",5,21],["fall",8,22],["winter",11,21]];
  const BLEND_DAYS = 21;
  /* Header photos (Joe's own photos; never stock). Every season has one now; swap a file here to change it. */
  const PHOTOS = {spring: "photos/spring-balsamroot.jpg", summer: "photos/summer-river.jpg", fall: "photos/fall-maple.jpg", winter: "photos/winter-snow.jpg", december: "photos/winter-ornaments.jpg"};
  const CAPTIONS = {"photos/spring-balsamroot.jpg": "Cover · Balsamroot", "photos/summer-river.jpg": "Cover · The river", "photos/fall-maple.jpg": "Cover · Fall maple", "photos/winter-snow.jpg": "Cover · First snow", "photos/winter-ornaments.jpg": "Cover · December"};

  function state(d){
    const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const starts = [];
    for (const y of [day.getFullYear() - 1, day.getFullYear(), day.getFullYear() + 1])
      for (const [name, m, dd] of STARTS) starts.push({name, at: new Date(y, m, dd)});
    starts.sort((a,b) => a.at - b.at);
    const i = starts.findIndex(s => s.at > day) - 1;
    const cur = starts[i], next = starts[i + 1];
    const daysLeft = Math.round((next.at - day) / 86400000);
    const t = daysLeft <= BLEND_DAYS ? (BLEND_DAYS - daysLeft + 1) / (BLEND_DAYS + 1) : 0;
    return {season: cur.name, next: next.name, t};
  }
  function mix(a, b, t){
    const p = h => [1,3,5].map(i => parseInt(h.slice(i, i + 2), 16));
    const [x, y] = [p(a), p(b)];
    return "#" + x.map((v, k) => Math.round(v + (y[k] - v) * t).toString(16).padStart(2, "0")).join("");
  }
  /* Everything a page needs for a given day. `base` is the path back to the site root ("" or "../"). */
  function look(d = new Date(), base = ""){
    const {season, next, t} = state(d);
    const from = PALETTES[season], to = PALETTES[next], vars = {};
    for (const k in VAR_NAMES) vars[VAR_NAMES[k]] = mix(from[k], to[k], t);
    const photo = d.getMonth() === 11 ? PHOTOS.december : PHOTOS[season] || "";
    const band = vars["--band"];
    return {season, next, t, vars, band, photo: photo ? base + photo : "", caption: CAPTIONS[photo] || "",
      headerImage: photo ? `linear-gradient(180deg,${band}00 15%,${band}99 55%,${band} 80%),url(${base + photo})` : "none"};
  }
  /* Paint a page: colors on <body>, the photo on <header>, the phone's top bar color. */
  function apply(d = new Date(), base = ""){
    const L = look(d, base);
    for (const k in L.vars) document.body.style.setProperty(k, L.vars[k]);
    const hdr = document.querySelector("header");
    if (hdr){ hdr.classList.toggle("photo", !!L.photo); hdr.style.setProperty("--hdr-photo", L.headerImage); }
    const cover = document.getElementById("coverNote"); if (cover) cover.textContent = L.caption;
    const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute("content", L.band);
    return L;
  }
  return {PALETTES, look, apply, state};
})();
