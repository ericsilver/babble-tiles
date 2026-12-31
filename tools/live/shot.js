// node tools/live/shot.js <profileDir> <url> <out.png> [width] [height] [js to run first]
// A picture of a page from a throwaway headless Chrome, after optional script.
"use strict";
const { launch, sleep } = require("./cdp.js"), fs = require("fs");
(async () => {
  const [profile, url, out, w, h, js] = process.argv.slice(2);
  const c = await launch({ profile, url, headless: true, port: 9334, extra: [`--window-size=${w || 1440},${h || 900}`, "--hide-scrollbars"] });
  try {
    await c.send("Emulation.setDeviceMetricsOverride", { width: +(w || 1440), height: +(h || 900), deviceScaleFactor: 1, mobile: false });
    await sleep(1500);
    if (js) { const r = await c.evaluate(js, true); if (r !== undefined) console.log("js ->", typeof r === "string" ? r : JSON.stringify(r)); await sleep(700); }
    const errs = c.events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => e.params.exceptionDetails.exception && e.params.exceptionDetails.exception.description || e.params.exceptionDetails.text);
    if (errs.length) console.log("PAGE ERRORS:\n" + errs.join("\n"));
    const shot = await c.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(out, Buffer.from(shot.data, "base64"));
    console.log("saved", out);
  } catch (e) { console.log("FAILED", e.message); }
  await c.close();
})();
