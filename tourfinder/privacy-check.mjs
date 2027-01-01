// Safety net before anything is saved: stops the job if a public file holds a link someone added
// that should stay private (a playlist link, or a link in a band's "via").
//   node tourfinder/privacy-check.mjs
import { readFile, readdir } from "node:fs/promises";
const here = new URL(".", import.meta.url);
const PRIVATE = /https?:\/\/(open\.spotify\.com|music\.apple\.com|(music\.)?youtube\.com\/playlist|music\.amazon\.[a-z.]+|[^\s"]*[?&](si|pi)=)/i;
const bad = [];
for (const f of await readdir(here)) {
  if (!/\.(json|md)$/.test(f)) continue;
  const text = await readFile(new URL(f, here), "utf8");
  if (PRIVATE.test(text)) bad.push(`${f}: has a playlist or tracking link`);
}
const { bands } = JSON.parse(await readFile(new URL("bands.json", here), "utf8"));
for (const b of bands) if (b.via && /[/:.]/.test(b.via)) bad.push(`bands.json: ${b.name} has a link in "via"`);
if (bad.length) { console.log("Privacy check failed; nothing saved:\n" + bad.join("\n")); process.exit(1); }
console.log("Privacy check: no private links in public files.");
