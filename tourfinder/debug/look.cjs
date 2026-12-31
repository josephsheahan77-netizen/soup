// Temporary: what does GitHub's computer see on these tour pages?
const { chromium } = require("playwright");
(async () => {
  const browser = await chromium.launch();
  for (const url of process.argv.slice(2)) {
    console.log("\n==== " + url);
    const page = await (await browser.newContext()).newPage();
    page.on("requestfailed", r => console.log("FAILED", r.resourceType(), r.url().slice(0, 140), r.failure()?.errorText));
    page.on("response", r => { if (/bandsintown|wixapps/.test(r.url())) console.log("RESP", r.status(), r.url().slice(0, 140)); });
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(6000);
    for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 800); await page.waitForTimeout(700); }
    for (const fr of await page.$$("iframe")) { await fr.scrollIntoViewIfNeeded().catch(() => {}); await page.waitForTimeout(1500); }
    await page.waitForTimeout(8000);
    for (const f of page.frames()) {
      const bw = await f.locator(".bit-widget").count().catch(() => -1), bd = await f.locator(".bth-day").count().catch(() => -1);
      const txt = (await f.evaluate(() => document.body?.innerText || "").catch(() => "")).replace(/\s+/g, " ").slice(0, 200);
      console.log("FRAME", f.url().slice(0, 120), "bit-widget:", bw, "bth-day:", bd, "|", txt);
    }
    console.log("IFRAMES", JSON.stringify(await page.$$eval("iframe", e => e.map(x => (x.title || "") + " " + (x.src || "").slice(0, 100)))));
    await page.close();
  }
  await browser.close();
})();
