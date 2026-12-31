// node tools/live/chrome_app.js <profileDir> [out.png]
// End-to-end check of "Share your rack" against the running game: a separate Chrome opens the page, the
// share dialog picks the game's window by itself (--auto-select-desktop-capture-source), and the page's own
// state is compared with a direct picture of the game window read by the same reader in Node.
"use strict";
const { launch, sleep } = require("./cdp.js"), fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const root = path.dirname(path.dirname(__dirname));
(async () => {
  const [profile, out] = process.argv.slice(2);
  const c = await launch({ profile, url: process.env.BR_URL || "http://127.0.0.1:8765/index.html?nolink", port: 9335, extra: ["--window-size=1500,1150"] });
  const state = async () => JSON.parse(await c.evaluate(`JSON.stringify({ rack: BR.S.rack, level: BR.S.level, splash: !!BR.S.splash, note: document.getElementById("watch-note").textContent, state: document.getElementById("watch-state").textContent,
      video: BR.watch ? [BR.watch.video.videoWidth, BR.watch.video.videoHeight] : null, reads: BR.watch ? BR.watch.reads : -1, seenAgo: BR.watch ? Date.now() - BR.watch.seenAt : -1, tint: BR.S.tint, hidden: document.hidden })`));
  let failed = 0; const say = (ok, t) => { console.log((ok ? "ok   " : "FAIL ") + t); if (!ok) failed++; };
  try {
    await sleep(1500);
    const s0 = await state();
    say(s0.splash, "the start screen is up on a bare address");
    await c.evaluate(`document.getElementById("sp-share").click()`, true);
    await sleep(3500);
    // what the game shows right now, read straight from its window
    const png = path.join(root, "build", "live", "app_ref.png");
    execFileSync(path.join(root, "build", "live", "GrabWindow.exe"), ["TowersOfBabble", png], { stdio: "pipe" });
    const ref = execFileSync("node", [path.join(root, "tools", "live", "read_png.js"), png]).toString();
    const refRack = (ref.match(/rack : (\S+)/) || [])[1] || "", refLevel = (ref.match(/level: (\S+) fit/) || [])[1] || "";
    const s1 = await state();
    console.log("     page:", JSON.stringify(s1));
    console.log("     game window read directly: rack", refRack, "level", refLevel);
    say(!s1.splash, "the start screen closes once the window is shared");
    say(s1.video && s1.video[0] > 0, `frames arrive at ${s1.video}`);
    say(refRack !== "(none)" && s1.rack === refRack, `page rack ${s1.rack.toUpperCase()} equals the game's ${refRack.toUpperCase()}`);
    say(!refLevel || s1.level === refLevel, `page level ${s1.level.toUpperCase()} equals the game's ${refLevel.toUpperCase()}`);
    // a hand edit stays until the tiles are clicked
    await c.evaluate(`BR.setRack("zzz")`);
    await sleep(1600);
    const s2 = await state();
    say(s2.rack === "zzz", "letters changed by hand stay while the game does not change");
    await c.evaluate(`document.getElementById("rack").click()`, true);
    await sleep(400);
    const s3 = await state();
    say(s3.rack === refRack, `a click on the tiles takes the game's tiles again (${s3.rack.toUpperCase()})`);
    if (out) { const shot = await c.send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(out, Buffer.from(shot.data, "base64")); }
    // page in the background: the clock keeps running
    const win = await c.send("Browser.getWindowForTarget");
    await c.send("Browser.setWindowBounds", { windowId: win.windowId, bounds: { windowState: "minimized" } });
    await sleep(4000);
    const s4 = await state();
    say(s4.seenAgo >= 0 && s4.seenAgo < 1500, `with the browser minimized the page still looks at the game (last look ${s4.seenAgo} ms ago, hidden=${s4.hidden})`);
    await c.send("Browser.setWindowBounds", { windowId: win.windowId, bounds: { windowState: "normal" } });
    await sleep(500);
    await c.evaluate(`document.getElementById("b-watch").click()`, true);
    await sleep(300);
    const s5 = await state();
    say(s5.video === null, "Stop sharing ends the watch");
    const errs = c.events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => (e.params.exceptionDetails.exception && e.params.exceptionDetails.exception.description) || e.params.exceptionDetails.text);
    say(!errs.length, "no script errors on the page" + (errs.length ? "\n" + errs.join("\n") : ""));
  } catch (e) { console.log("FAILED", e.message); failed++; }
  await c.close();
  process.exit(failed ? 1 : 0);
})();
