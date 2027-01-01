// Checks the count of favorites across players against a stand-in counting service.
//   node tools/test_favcount.js
// Serves docs/ on a port of its own, with config.js answering as if favCounter were set, and keeps the counts in memory.
// No outside service is asked. The count is off on the site until config.js names a service.
"use strict";
const http = require("http"), fs = require("fs"), path = require("path"), os = require("os");
const { launch, sleep } = require("./live/cdp.js");
const root = path.resolve(__dirname, "..", "docs"), PORT = 8797;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".txt": "text/plain", ".svg": "image/svg+xml", ".png": "image/png" };
const counts = new Map(), asked = [];
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"), m = /^\/counter\/(hit|get)\/([^/]+)\/([^/]+)$/.exec(u.pathname);
  if (m) {
    asked.push(m[1] + " " + m[2] + " " + m[3]);
    if (m[1] === "hit") counts.set(m[3], (counts.get(m[3]) || 0) + 1);
    const has = counts.has(m[3]);
    res.writeHead(has ? 200 : 404, { "content-type": "application/json", "access-control-allow-origin": "*" });
    res.end(JSON.stringify(has ? { value: counts.get(m[3]) } : { error: "Key not found" }));
    return;
  }
  if (u.pathname === "/config.js") {
    const text = fs.readFileSync(path.join(root, "config.js"), "utf8");
    if (!text.includes("favCounter: null")) { res.writeHead(500); res.end("config.js no longer reads favCounter: null"); return; }
    res.writeHead(200, { "content-type": "text/javascript" });
    res.end(text.replace("favCounter: null", `favCounter: { url: "http://127.0.0.1:${PORT}/counter/", namespace: "stand-in" }`));
    return;
  }
  const file = path.resolve(root, "." + (u.pathname === "/" ? "/index.html" : decodeURIComponent(u.pathname)));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});

(async () => {
  await new Promise((ok) => server.listen(PORT, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${PORT}`;
  const c = await launch({ profile: path.join(os.tmpdir(), "babble-rack-favcount-test"), url: base + "/index.html?nolink#m=l", headless: true, port: 9339, extra: ["--window-size=1440,900", "--hide-scrollbars"] });
  let failed = 0; const say = (ok, t) => { console.log((ok ? "ok   " : "FAIL ") + t); if (!ok) failed++; };
  const ev = (js) => c.evaluate(js, true);
  try {
    await c.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    for (let k = 0; k < 60 && !(await ev(`!!(window.BR && BR.db && BR.levels && document.querySelector("#out .card"))`)); k++) await sleep(250);
    await ev(`(() => { try { localStorage.clear(); } catch (e) {} BR.S.favs.clear(); document.querySelector('#tiers [data-view="t6"]').click(); })()`);
    await sleep(400);
    const words = JSON.parse(await ev(`JSON.stringify([...document.querySelectorAll("#out .card")].slice(0, 3).map((x) => BR.db.words[+x.dataset.i]))`));
    counts.set(words[1], 41);                               // other players have starred the second building
    asked.length = 0;
    // a first star is told to the service once, and the count that comes back shows on the star
    await ev(`document.querySelector("#out .fav").click()`);
    for (let k = 0; k < 20 && !(await ev(`!!document.querySelector("#out .fav small")`)); k++) await sleep(150);
    const a1 = await ev(`(() => { const b = document.querySelector("#out .fav"); return b.getAttribute("aria-pressed") + " " + (b.querySelector("small") || {}).textContent + " | " + b.title; })()`);
    say(a1 === "true 1 | A favorite of yours. Press to take the star off. Starred by 1 player." && asked.join(",") === "hit stand-in " + words[0], "a first star tells the counting service the word, and the count that comes back shows beside the star: " + a1 + " | asked: " + asked.join(","));
    // taking the star off and putting it back is not counted again
    await ev(`document.querySelector("#out .fav").click()`);
    await sleep(200);
    await ev(`document.querySelector("#out .fav").click()`);
    await sleep(500);
    say(asked.length === 1 && counts.get(words[0]) === 1, "a star taken off and put back is counted once for this browser: asked " + asked.length + " time, count " + counts.get(words[0]));
    // opening a word's details asks for its count
    await ev(`document.querySelectorAll("#out .card")[1].click()`);
    for (let k = 0; k < 20 && !(await ev(`!!document.querySelector("#d-body .fav.big small")`)); k++) await sleep(150);
    const a2 = await ev(`(document.querySelector("#d-body .fav.big small") || {}).textContent + " in the details, " + (document.querySelectorAll("#out .fav")[1].querySelector("small") || {}).textContent + " on the card, pressed " + document.querySelector("#d-body .fav.big").getAttribute("aria-pressed")`);
    say(a2 === "41 in the details, 41 on the card, pressed false" && asked[1] === "get stand-in " + words[1], "a word's details ask for its count and show it, starred by this browser or not: " + a2);
    // a word nobody has starred: the service answers 404 and no count is shown
    await ev(`document.querySelectorAll("#out .card")[2].click()`);
    await sleep(600);
    const a3 = await ev(`String(!!document.querySelector("#d-body .fav.big small")) + " " + document.querySelector("#d-body .d-word").textContent`);
    say(a3 === "false " + words[2] && asked[2] === "get stand-in " + words[2], "a word nobody has starred shows no count: " + a3);
    // the About page says that a counting service is used, only while one is set
    await ev(`location.href = ${JSON.stringify(base + "/about.html")}`);
    await sleep(1200);
    const a4 = await ev(`(() => { const p = document.getElementById("fav-count"); return String(!!p && !p.hidden && p.offsetParent !== null); })()`);
    const off = fs.readFileSync(path.join(root, "about.html"), "utf8").includes('<p id="fav-count" hidden>');
    say(a4 === "true" && off, "the About page names the counting service while one is set, and keeps that paragraph hidden otherwise: shown " + a4 + ", hidden in the page as published " + off);
    const errs = c.events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => (e.params.exceptionDetails.exception && e.params.exceptionDetails.exception.description) || e.params.exceptionDetails.text);
    say(!errs.length, "no script errors" + (errs.length ? "\n" + errs.join("\n") : ""));
  } catch (e) { console.log("FAILED", e.message); failed++; }
  await c.close();
  server.close();
  console.log(failed ? failed + " FAILED" : "all favorite-count checks passed");
  process.exit(failed ? 1 : 0);
})();
