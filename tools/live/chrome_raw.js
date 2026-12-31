// node tools/live/chrome_raw.js <profileDir> <out.png> [headless]
// One frame of the game window exactly as Chrome's getDisplayMedia delivers it to a page.
"use strict";
const { launch, sleep, savePngDataUrl } = require("./cdp.js");
(async () => {
  const [profile, out, mode] = process.argv.slice(2);
  const c = await launch({ profile, url: "http://127.0.0.1:8765/about.html", headless: mode === "headless" });
  try {
    await sleep(800);
    const r = JSON.parse(await c.evaluate(`(async () => {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const t = s.getVideoTracks()[0];
      const v = document.createElement("video"); v.muted = true; v.srcObject = s; await v.play();
      await new Promise((r) => setTimeout(r, 1200));
      const cv = document.createElement("canvas"); cv.width = v.videoWidth; cv.height = v.videoHeight;
      cv.getContext("2d").drawImage(v, 0, 0);
      const out = { w: cv.width, h: cv.height, settings: t.getSettings(), label: t.label, url: cv.toDataURL("image/png") };
      t.stop();
      return JSON.stringify(out);
    })()`, true));
    savePngDataUrl(r.url, out);
    delete r.url; console.log(JSON.stringify(r));
  } catch (e) { console.log("FAILED", e.message); }
  await c.close();
})();
