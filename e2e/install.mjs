// Is the site installable as an app (Chrome's own check)?
import { chromium } from "playwright-core";
const BASE = "http://localhost:3123";
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const p = await ctx.newPage();
await p.goto(BASE + "/login");
const cdp = await ctx.newCDPSession(p);
const errs = await cdp.send("Page.getInstallabilityErrors");
const man = await cdp.send("Page.getAppManifest");
console.log("manifest url:", man.url, "errors:", man.errors?.length ?? 0);
console.log("installability errors:", JSON.stringify(errs.installabilityErrors));
for (const path of ["/icon-192.png", "/icon-512.png", "/icon-maskable-512.png", "/icon-apple-180.png", "/icon-32.png"]) {
  const r = await p.request.get(BASE + path);
  console.log(path, r.status(), r.headers()["content-type"]);
}
const links = await p.locator('link[rel="icon"], link[rel="apple-touch-icon"], link[rel="manifest"]').evaluateAll((els) => els.map((e) => `${e.rel} ${e.getAttribute("href")}`));
console.log(links);
console.log(errs.installabilityErrors.length === 0 ? "INSTALLABLE" : "NOT INSTALLABLE");
if (errs.installabilityErrors.length > 0) process.exitCode = 1;
await b.close();
