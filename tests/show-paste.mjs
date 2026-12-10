// Checks "Paste a post" for shows against real posts: node tests/show-paste.mjs
// Add a post that came out wrong to show-paste-samples.json (with what it should say), fix the parser, run again.
import { readFileSync } from "node:fs";
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const src = html.slice(html.indexOf("function parseShowText("), html.indexOf('/* "Paste a post": fill the show'));
const vs = html.indexOf("venues: [");
const venues = eval(html.slice(vs + 8, html.indexOf("\n  ]", vs) + 4));
const parseShowText = eval("(" + src + ")");
const { today, samples } = JSON.parse(readFileSync(new URL("./show-paste-samples.json", import.meta.url), "utf8"));
let bad = 0;
for (const { text, want } of samples) {
  const r = parseShowText(text, today, venues);
  const got = { act: r.act || "", venue: r.venue || r.otherVenue || "", day: r.day || "", time: r.time || "" };
  const off = Object.keys(want).filter(k => got[k] !== want[k]);
  if (off.length) { bad++; console.log("MISS", JSON.stringify(text.slice(0, 60)), "\n  got ", got, "\n  want", want); }
}
console.log(`${samples.length - bad}/${samples.length} posts read right`);
process.exit(bad ? 1 : 0);
