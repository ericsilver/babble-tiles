// Drives the page in a throwaway headless Chrome and checks what a visitor would see.
//   node tools/test_ui.js [profileDir] [dir for pictures]
// Needs the local server:  python -m http.server 8765 --bind 127.0.0.1 --directory docs
"use strict";
const { launch, sleep } = require("./live/cdp.js"), fs = require("fs"), path = require("path"), os = require("os");
const profile = process.argv[2] || path.join(os.tmpdir(), "babble-rack-ui-test"), shots = process.argv[3] || "";
const BASE = process.env.BR_URL || "http://127.0.0.1:8765/index.html?nolink";   // nolink: the page must not follow a running game during these checks
(async () => {
  const c = await launch({ profile, url: BASE, headless: true, port: 9336, extra: ["--window-size=1440,900", "--hide-scrollbars"] });
  let failed = 0; const say = (ok, t) => { console.log((ok ? "ok   " : "FAIL ") + t); if (!ok) failed++; };
  const ev = (js, gesture) => c.evaluate(js, !!gesture);
  const shot = async (name) => { if (!shots) return; const r = await c.send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(shots, name + ".png"), Buffer.from(r.data, "base64")); };
  const go = async (hash) => { await ev(`location.hash = ${JSON.stringify(hash)}`); await sleep(350); };
  const type = async (text) => { for (const ch of text) { await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch }); await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch }); } await sleep(250); };
  const key = async (k, code) => { await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, windowsVirtualKeyCode: code }); await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, windowsVirtualKeyCode: code }); await sleep(150); };
  try {
    await c.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    for (let k = 0; k < 40 && !(await ev(`!!(window.BR && BR.db && BR.levels)`)); k++) await sleep(250);
    // ---- start screen
    say(await ev(`!document.getElementById("splash").hidden && BR.S.splash === true`), "a bare address opens on the start screen");
    say(await ev(`["sp-share", "sp-type", "sp-plan"].every((id) => { const el = document.getElementById(id); return el && el.offsetParent !== null; })`), "it offers a Share your rack button, a field to type into and a link to the loadout planner");
    await shot("1-start");
    await type("ttik");
    say(await ev(`document.getElementById("splash").hidden && BR.S.rack === "ttik"`), "typing on the start screen puts the letters on the rack and closes it");
    await type("ieqrta");
    say(await ev(`BR.S.rack === "ttikieqrta" && document.querySelectorAll("#rack .tile").length === 10`), "typing goes on as tiles on the rack: TTIKIEQRTA, 10 tiles");
    say(await ev(`!document.querySelector(".typebar") && getComputedStyle(document.getElementById("rack-in")).opacity === "0"`), "there is no separate text box: the tiles are the field");
    say(await ev(`[...document.querySelectorAll("#rack .tile")].map((t) => t.querySelector("b").textContent + t.querySelector("small").textContent).join(" ") === "t1 t1 i1 k5 i1 e1 q10 r1 t1 a1"`), "each tile carries its letter and its points");
    say(await ev(`(() => { const t = document.querySelector("#rack .tile"), cs = getComputedStyle(t); return cs.backgroundColor === "rgb(232, 220, 169)" && getComputedStyle(t.querySelector("b")).color === "rgb(0, 0, 0)" && Math.abs(t.offsetWidth - t.offsetHeight) <= 1; })()`), "tiles use the game's face colour, black letters and a square shape");
    await key("Backspace", 8);
    say(await ev(`BR.S.rack === "ttikieqrt"`), "Backspace takes the last tile off");
    await type("a");
    const n0 = await ev(`BR.S.rack + "|" + document.getElementById("status").textContent`);
    say(/^ttikieqrta\|99 words/.test(n0), "99 words from TTIKIEQRTA: " + n0.split("|")[1]);
    await shot("2-rack");
    // ---- remove these letters / reset the rack
    const pos = JSON.parse(await ev(`(() => { const w = [...document.querySelectorAll(".cardw")].find((x) => x.querySelector(".w").textContent === "kiter"); w.scrollIntoView({ block: "center" }); const r = w.getBoundingClientRect(); return JSON.stringify({ x: r.left + 40, y: r.top + r.height / 2 }); })()`));
    await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pos.x, y: pos.y });
    await sleep(300);
    say(await ev(`(() => { const w = [...document.querySelectorAll(".cardw")].find((x) => x.querySelector(".w").textContent === "kiter"); return getComputedStyle(w.querySelector(".rm")).opacity === "1" && w.querySelector(".rm").textContent === "Remove these letters"; })()`), "with the pointer on a word, its Remove these letters button shows");
    say(await ev(`getComputedStyle([...document.querySelectorAll(".cardw")].find((x) => x.querySelector(".w").textContent === "taker").querySelector(".rm")).opacity === "0" && document.getElementById("b-reset").hidden`), "other words do not show theirs, and Reset the rack is not offered yet");
    await shot("3-remove-hover");
    const rm = JSON.parse(await ev(`(() => { const b = [...document.querySelectorAll(".cardw")].find((x) => x.querySelector(".w").textContent === "kiter").querySelector(".rm").getBoundingClientRect(); return JSON.stringify({ x: b.left + b.width / 2, y: b.top + b.height / 2 }); })()`));
    await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x: rm.x, y: rm.y, button: "left", clickCount: 1 });
    await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: rm.x, y: rm.y, button: "left", clickCount: 1 });
    await sleep(300);
    say(await ev(`BR.S.rack === "tiqta" && !document.getElementById("b-reset").hidden`), "pressing it takes K I T E R off the rack (TIQTA left) and Reset the rack appears");
    await ev(`[...document.querySelectorAll(".rm")].find((b) => b.closest(".cardw").querySelector(".w").textContent === "tit").click()`);
    await sleep(200);
    say(await ev(`BR.S.rack === "qa" && !document.getElementById("b-reset").hidden`), "a second word comes off the rack too (QA left)");
    await ev(`document.getElementById("b-reset").click()`);
    await sleep(200);
    say(await ev(`BR.S.rack === "ttikieqrta" && document.getElementById("b-reset").hidden`), "Reset the rack puts all ten tiles back and the button goes away");
    // ---- use every tile
    await ev(`document.getElementById("b-cover").click()`);
    await sleep(300);
    const plan = await ev(`document.getElementById("plan").hidden ? "" : document.querySelector(".plan-sum").textContent + " | " + [...document.querySelectorAll(".plan-words .w")].map((x) => x.textContent).join("+")`);
    say(/^3 words use all 10 tiles/.test(plan) && plan.split("| ")[1].replace(/\+/g, "").length === 10, "Use every tile: " + plan);
    await shot("4-use-every-tile");
    await ev(`document.querySelector('#plan [data-plan="T"]').click()`);
    await sleep(300);
    const planT = await ev(`document.querySelector(".plan-sum").textContent + " | " + [...document.querySelectorAll(".plan-words .w")].map((x) => x.textContent).join("+")`);
    say(/2 towers use 9 of the 10 tiles\. Left over: Q/.test(planT), "towers only: " + planT);
    await ev(`document.querySelector('#plan [data-act="plan-close"]').click()`);
    // ---- no words: say how many without the filters, and offer the reset
    await ev(`document.querySelector('[data-stat="heal_aura"]').click(); document.querySelector('[data-stat="burn_aura"]').click()`);
    await sleep(300);
    const none = await ev(`(() => { const e = document.querySelector("#out .empty"); return e ? e.querySelector("p").textContent + " | " + [...e.querySelectorAll("button")].map((b) => b.textContent).join(",") : ""; })()`);
    say(/Without the filters these tiles spell 99 words\. \| Reset filters/.test(none), "no words: " + none);
    await shot("5-no-words");
    await ev(`document.querySelector('#out [data-act="reset-filters"]').click()`);
    await sleep(300);
    say(/^99 words/.test(await ev(`document.getElementById("status").textContent`)), "Reset filters brings the 99 words back");
    await ev(`document.getElementById("r-minlen").value = 9; document.getElementById("r-minlen").dispatchEvent(new Event("input", { bubbles: true }))`);
    await sleep(300);
    const none2 = await ev(`(() => { const e = document.querySelector("#out .empty"); return e ? e.querySelector("p").textContent + " | " + [...e.querySelectorAll("button")].map((b) => b.textContent).join(",") : ""; })()`);
    say(/restrictions you set by hand\. Without them these tiles spell 99 words\. \| Clear restrictions/.test(none2), "no words under a hand-set restriction: " + none2);
    await ev(`document.querySelector('#out [data-act="clear-restrictions"]').click()`);
    await sleep(300);
    // ---- quests tab
    await ev(`document.getElementById("st-quests").click()`);
    await sleep(150);
    say(await ev(`!document.getElementById("side-quests").hidden && document.getElementById("side-rules").hidden && document.querySelectorAll("#q-add .chip").length === 20`), "the sidebar has a Quests tab beside Level rules, listing the 20 word quests to add");
    await ev(`document.querySelector('#q-add [data-quest="len4"]').click(); document.querySelector('#q-add [data-quest="triple"]').click(); document.getElementById("q-letter").value = "k"; document.getElementById("q-letter-add").click()`);
    await sleep(300);
    const q1 = await ev(`[...document.querySelectorAll("#q-mine .qt")].map((x) => x.textContent).join(" > ") + " | first tower " + document.querySelector(".col.k-T .w").textContent + " | sort " + document.getElementById("sort").value`);
    say(/^4 letters > Triple letter > Uses the letter K \| first tower \w{4} \| sort quests/.test(q1), "quests in order of want: " + q1);
    await ev(`document.querySelector('#q-mine [data-qup="2"]').click(); document.querySelector('#q-mine [data-qup="1"]').click()`);
    await sleep(300);
    const q2 = await ev(`[...document.querySelectorAll("#q-mine .qt")].map((x) => x.textContent).join(" > ") + " | first tower " + document.querySelector(".col.k-T .w").textContent + " | hash " + location.hash`);
    say(/^Uses the letter K > 4 letters > Triple letter \| first tower \w*k\w* /.test(q2), "moved up, the letter quest leads the order: " + q2);
    await shot("6-quests");
    const before = await ev(`document.getElementById("q-keep").checked + " " + document.getElementById("status").textContent`);
    await ev(`document.getElementById("q-keep").click()`);
    await sleep(300);
    const after = await ev(`document.getElementById("q-keep").checked + " " + document.getElementById("status").textContent`);
    say(/^true 59 words/.test(before) && /^false 99 words/.test(after), `quests hide the words that move none, or only set the order: ${before} -> ${after}`);
    await ev(`document.getElementById("q-clear").click(); document.getElementById("st-rules").click()`);
    // ---- hint: kind, then a trait, then one word
    await ev(`document.getElementById("b-hint").click()`);
    for (let k = 0; k < 30 && !(await ev(`document.querySelectorAll("#hint [data-hk]").length > 0`)); k++) await sleep(200);
    say(await ev(`!document.getElementById("hint").hidden && [...document.querySelectorAll("#hint [data-hk]")].map((b) => b.dataset.hk).join(",") === "tower,harvester,mod"`), "Hint asks what to build: tower, harvester or modifier");
    await ev(`document.querySelector('#hint [data-hk="tower"]').click()`);
    await sleep(200);
    const traits = await ev(`[...document.querySelectorAll("#hint [data-ht]")].map((b) => b.dataset.ht || "any").join(", ")`);
    say(/damage/.test(traits) && /any$/.test(traits), "then offers the traits found among the rack's towers: " + traits);
    await shot("7-hint-traits");
    await ev(`document.querySelector('#hint [data-ht="splash"]').click()`);
    await sleep(200);
    const hw = await ev(`(document.querySelector("#hint .hint-word b") || {}).textContent || ""`);
    say(/^[A-Z]{3,10}$/.test(hw) && await ev(`(() => { const i = BR.db.index.get(${JSON.stringify(hw.toLowerCase())}); return BR.E.search(BR.db, { rack: "ttikieqrta", kinds: "T", stats: ["splash"] }).ids.includes(i); })()`), "and then names one tower with that trait that the rack can spell: " + hw);
    await shot("7-hint");
    await key("Escape", 27);
    say(await ev(`document.getElementById("hint").hidden`), "Escape closes the hint");
    // ---- planner link from the start screen, deep links skip the start screen
    await ev(`location.hash = ""; location.reload()`);
    await sleep(1500);
    for (let k = 0; k < 40 && !(await ev(`!!(window.BR && BR.db)`)); k++) await sleep(250);
    await ev(`document.getElementById("sp-plan").click()`);
    await sleep(300);
    say(await ev(`BR.S.mode === "loadout" && document.getElementById("splash").hidden`), "the start screen's planner link opens the loadout planner");
    await shot("8-planner");
    await ev(`location.hash = "r=axefort"; location.reload()`);
    await sleep(1500);
    for (let k = 0; k < 40 && !(await ev(`!!(window.BR && BR.db)`)); k++) await sleep(250);
    say(await ev(`document.getElementById("splash").hidden && BR.S.rack === "axefort"`), "a link that carries a rack skips the start screen");
    // ---- planner: mastery in a word's details, the player's save
    await go("m=l");
    await ev(`document.getElementById("f-starts").value = "kiter"; document.getElementById("f-starts").dispatchEvent(new Event("input", { bubbles: true }))`);
    await sleep(400);
    await ev(`[...document.querySelectorAll("#out .card")].find((c) => c.querySelector(".w").textContent.trim() === "kiter").click()`);
    for (let k = 0; k < 30 && !(await ev(`/Word mastery/.test(document.getElementById("d-body").textContent)`)); k++) await sleep(200);
    const ms = await ev(`(document.querySelector("#d-body .mstats") || {}).textContent || ""`);
    say(/DMG 32\.92 from 27\.8/.test(ms) && /MULTISHOT 3\.05 from 2\.18/.test(ms), "a word's details show its mastered stats: " + ms.replace(/\s+/g, " "));
    await ev(`document.querySelector('#d-body [data-act="mastery-goals"]').click()`);
    for (let k = 0; k < 50 && !(await ev(`document.querySelectorAll("#d-body .mgoals li").length === 3`)); k++) await sleep(200);
    const goals = await ev(`[...document.querySelectorAll("#d-body .mgoals li")].map((x) => x.textContent).join(" / ")`);
    say(/^Clear [A-Z]+ with KITER as the only word in your loadout\. \/ Score \d+ or more on [A-Z]+ with KITER in your loadout\. \/ Clear [A-Z]+ and complete its major quest with KITER in your loadout\.$/.test(goals), "and, on request, its three mastery goals: " + goals);
    await shot("9-mastery");
    await ev(`BR.loadSave(JSON.stringify({ keys: ["sns_unlocked_v1", "sns_rank_v2", "sns_mastery_v3", "sns_talents_v3"], values: ["OAT,GUN,KITER", "5", "kiter:7,gun:3", "0,1,1,1,0,-1,-1,-1"] })).then(() => "ok")`);
    await sleep(300);
    const sv = await ev(`document.getElementById("l-save-note").textContent + " | " + [...document.querySelectorAll("#out .card .w")].map((x) => x.textContent.replace(/\\s+/g, " ").trim()).find((t) => /^kiter /.test(t)) + " | rank " + document.getElementById("rank").value`);
    say(/^3 buildings unlocked, 1 mastered, rank 5 \(save file\)\. \| kiter ★ ?owned \| rank 5/.test(sv), "a loaded save marks unlocked and mastered buildings and sets the rank: " + sv);
    await ev(`document.getElementById("f-starts").value = ""; document.getElementById("f-starts").dispatchEvent(new Event("input", { bubbles: true })); document.getElementById("own-only").click()`);
    await sleep(300);
    say(/^3 collectible buildings/.test(await ev(`document.getElementById("status").textContent`)), "and can limit the planner to the buildings you have unlocked");
    // ---- a Void level: fixed starting letters and relic order
    const voidWord = await ev(`BR.db.words.find((w, i) => BR.db.isLevel[i] && BR.db.tier[i] === 7 && w.length === 9)`);
    await go("r=abc&lv=" + voidWord);
    for (let k = 0; k < 40 && !(await ev(`!!document.querySelector("#lv-info .fixed .mini")`)); k++) await sleep(200);
    const fx = await ev(`(() => { const f = document.querySelector("#lv-info .fixed"); return f ? f.querySelectorAll(".mini:not(.dim)").length + " letters, " + f.querySelectorAll(".mini.dim").length + " more with talents, " + f.querySelectorAll(".offers li").length + " offers: " + [...f.querySelectorAll(".mini:not(.dim)")].map((x) => x.textContent).join("") : ""; })()`);
    say(/^\d+ letters, \d+ more with talents, 5 offers: [A-Z]+$/.test(fx), `a Void level (${voidWord.toUpperCase()}) shows its fixed starting letters and relic order: ` + fx);
    // ---- a level's quests follow from its name (checked here against what a running game held for ACHALASIA)
    await go("r=autmvvluiw&lv=achalasia");
    for (let k = 0; k < 40 && !(await ev(`!!document.querySelector("#lv-info [data-open=quests]")`)); k++) await sleep(200);
    await ev(`document.querySelector("#lv-info [data-open=quests] summary").click()`);
    await sleep(200);
    const lq = await ev(`[...document.querySelectorAll("#lv-info [data-open=quests] .glist li")].map((x) => x.innerText.replace(/\\s+/g, " ").trim()).join(" / ")`);
    say(/^12 FOUR-LETTER WORDS MAJOR \/ 2 TRIPLE-LETTER WORDS \+damage \/ MYSTERY WORD \+range answer DUKE$/i.test(lq), "the level panel lists the level's quests, the Mystery Word answer included: " + lq);
    await ev(`document.querySelector("#lv-info [data-act=use-level-quests]").click()`);
    await sleep(300);
    say(await ev(`JSON.stringify(BR.S.quests) === '["len4","triple","word:duke"]' && !document.getElementById("side-quests").hidden`), "Put these in my quests fills the Quests tab: 4 letters, Triple letter, Make DUKE");
    await ev(`document.getElementById("q-clear").click(); document.getElementById("st-rules").click()`);
    // ---- a screenshot dropped or pasted on the page
    const live = path.join(path.dirname(__dirname), "design", "ref", "live", "live1.png");
    if (fs.existsSync(live)) {
      const url = "data:image/png;base64," + fs.readFileSync(live).toString("base64");
      await ev(`fetch(${JSON.stringify(url)}).then((r) => r.blob()).then((b) => BR.readPicture(b)).then(() => "done")`);
      await sleep(300);
      const got = await ev(`BR.S.rack + " " + BR.S.level + " | " + document.getElementById("watch-note").textContent`);
      say(/^autmvvluiw achalasia \| Read 10 tiles/.test(got), "a picture of the running game (2560 x 1080) is read: " + got);
    } else console.log("     (no live picture in design/ref/live: the screenshot check was skipped)");
    // ---- Metaword Finder: the letters already placed, with gaps
    await go("m=p");
    say(await ev(`document.body.classList.contains("mode-meta") && document.getElementById("tab-meta").getAttribute("aria-selected") === "true" && /Spell a word with your buildings/.test(document.getElementById("out").textContent) && document.getElementById("pat").offsetParent !== null`), "the third tab opens the Metaword Finder, which asks for the letters placed");
    await ev(`document.getElementById("pat").focus()`);
    await type("b th");
    const m1 = await ev(`document.getElementById("pat").value + " | " + document.getElementById("status").textContent.slice(0, 22) + " | " + ["bath", "both", "beth", "baths"].map((w) => ([...document.querySelectorAll(".card .w")].some((x) => x.textContent === w) ? w : "-" + w)).join(" ")`);
    say(m1 === "B_TH | 117 words fit B_TH. Gr | bath both beth baths", "typing B, a space, T, H gives B_TH and the words that fit: " + m1);
    const m2 = await ev(`(() => { const w = [...document.querySelectorAll(".card")].find((x) => x.querySelector(".w").textContent === "baths"); return [...w.querySelectorAll(".w .pl")].map((x) => x.textContent).join("") + " placed, " + [...w.querySelectorAll(".w .nw")].map((x) => x.textContent).join("") + " to build, " + w.querySelector(".meta").textContent + ", sort " + document.getElementById("sort").value; })()`);
    say(m2 === "bth placed, as to build, 2 to build, sort adds", "a card greys the letters placed and underlines the letters to build, fewest to build first: BATHS " + m2);
    await ev(`document.getElementById("pat-after").click()`);
    await sleep(300);
    const m3 = await ev(`document.getElementById("status").textContent.slice(0, 12) + " | " + [...document.querySelectorAll(".card .w")].map((x) => x.textContent).filter((w) => w === "sabbath" || w === "baths").join(" ")`);
    say(m3 === "15 words fit | sabbath", "with no room after, SABBATH stays and BATHS goes: " + m3);
    await go("m=p&p=b_th&r=sailbadges");
    await ev(`[...document.querySelectorAll(".card")].find((x) => x.querySelector(".w").textContent === "beth").click()`);
    await sleep(250);
    const m4 = await ev(`(() => { const d = document.getElementById("d-body"); return [...d.querySelectorAll(".mw-row .mini")].map((x) => (x.classList.contains("need") ? "[" + x.textContent + "]" : x.textContent)).join("") + " | " + [...d.querySelectorAll("[data-act=start-with]")].map((b) => b.textContent).join(",") + " | red " + document.querySelectorAll(".card .w .nw.no").length; })()`);
    say(/^B\[E\]TH \| E · \d+ \| red [1-9]\d*$/.test(m4), "a word's details show the row with the building still to add, and how many buildings the rack can start with that letter: " + m4);
    await shot("9-metaword");
    await ev(`document.querySelector("#d-body [data-act=start-with]").click()`);
    await sleep(300);
    const m5 = await ev(`document.body.className + " | starts " + BR.S.starts + " | " + document.getElementById("f-starts").value + " | sort " + document.getElementById("sort").value + " | " + [...document.querySelectorAll(".card .w")].every((x) => x.textContent.charAt(0) === "e")`);
    say(/^mode-rack \| starts e \| E \| sort budget \| true$/.test(m5), "its letter button opens the Rack Finder on buildings that start with that letter: " + m5);
    await ev(`document.getElementById("reset").click()`);
    await go("m=p&p=qzx");
    say(await ev(`/No word of 3 or more letters has the letters QZX in those places/.test(document.getElementById("out").textContent)`), "letters no word holds say so");
    await go("m=p&p=b_th&pb=0&pa=0&pc=1&r=zzz");
    const m6 = await ev(`document.getElementById("out").textContent.replace(/\\s+/g, " ").trim()`);
    say(/No word that fits B_TH needs only letters your rack can start a building with\. Without that limit 3 words fit\./.test(m6), "a limit that leaves nothing says how many words fit without it: " + m6.slice(0, 120));
    await go("");
    const errs = c.events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => (e.params.exceptionDetails.exception && e.params.exceptionDetails.exception.description) || e.params.exceptionDetails.text);
    say(!errs.length, "no script errors" + (errs.length ? "\n" + errs.join("\n") : ""));
  } catch (e) { console.log("FAILED", e.message); failed++; }
  await c.close();
  process.exit(failed ? 1 : 0);
})();
