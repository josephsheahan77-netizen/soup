// Temporary: run the real reader on the two bands from GitHub's computer.
import { readBitWidget } from "../readers.mjs";
for (const url of ["https://www.pertnearsandstone.com/tour", "https://www.brokencompassbluegrass.com/tour"]) {
  const r = await readBitWidget({ url }); console.log("RESULT", url, r.length, JSON.stringify(r.slice(0, 2)));
}
