// Drives a separate Chrome (its own throwaway profile) over the DevTools protocol, so the page's
// "Watch game window" can be tested against the running game without a person clicking the share dialog.
// Chrome's --auto-select-desktop-capture-source picks the window whose title holds the given text.
"use strict";
const { spawn } = require("child_process"), fs = require("fs"), path = require("path"), http = require("http");
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";

const getJson = (url) => new Promise((res, rej) => http.get(url, (r) => { let s = ""; r.on("data", (c) => (s += c)); r.on("end", () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } }); }).on("error", rej));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch({ profile, url, source = "TowersOfBabble", port = 9333, headless = false, extra = [] }) {
  fs.mkdirSync(profile, { recursive: true });
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--auto-select-desktop-capture-source=${source}`,
    "--no-first-run", "--no-default-browser-check", "--disable-features=Translate", "--window-position=3180,110", "--window-size=1500,1150", ...extra];
  if (headless) args.push("--headless=new");
  args.push(url);
  const proc = spawn(CHROME, args, { detached: false, stdio: "ignore" });
  let page = null;
  for (let k = 0; k < 60 && !page; k++) {
    await sleep(250);
    try { page = (await getJson(`http://127.0.0.1:${port}/json/list`)).find((t) => t.type === "page" && t.url.startsWith(url.split("#")[0].split("?")[0])); } catch (e) { /* not up yet */ }
  }
  if (!page) { proc.kill(); throw new Error("Chrome did not start"); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const waiting = new Map(), events = [];
  ws.onmessage = (m) => { const o = JSON.parse(m.data); if (o.id && waiting.has(o.id)) { const w = waiting.get(o.id); waiting.delete(o.id); o.error ? w.rej(new Error(JSON.stringify(o.error))) : w.res(o.result); } else if (o.method) events.push(o); };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; waiting.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const evaluate = async (expression, userGesture = false) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture });
    if (r.exceptionDetails) throw new Error("page error: " + (r.exceptionDetails.exception && r.exceptionDetails.exception.description || r.exceptionDetails.text));
    return r.result.value;
  };
  await send("Runtime.enable"); await send("Page.enable");
  // The local test server sends no cache headers, so a stale script could be served from the profile's cache.
  await send("Network.enable"); await send("Network.setCacheDisabled", { cacheDisabled: true });
  await send("Page.reload", { ignoreCache: true });
  for (let k = 0; k < 40; k++) { await sleep(150); try { if ((await send("Runtime.evaluate", { expression: "document.readyState", returnByValue: true })).result.value === "complete") break; } catch (e) { /* mid-navigation */ } }
  events.length = 0;
  const close = async () => { try { await send("Browser.close"); } catch (e) { /* gone */ } await sleep(300); try { proc.kill(); } catch (e) { /* gone */ } };
  return { send, evaluate, events, close, proc };
}
const savePngDataUrl = (url, file) => fs.writeFileSync(file, Buffer.from(url.split(",")[1], "base64"));
module.exports = { launch, sleep, savePngDataUrl };
