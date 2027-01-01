// Checks docs/engine.js against answers dumped from the installed game (build/check, build/extract)
// and against brute force.   node tools/test_engine.js
"use strict";
const fs = require("fs"), path = require("path");
const root = path.dirname(__dirname);
const E = require(path.join(root, "docs", "engine.js"));
const read = (...p) => fs.readFileSync(path.join(root, ...p), "utf8");
const meta = JSON.parse(read("docs", "data", "meta.json"));
let t0 = Date.now();
const db = E.parseWords(read("docs", "data", "words.txt"), meta);
console.log(`parsed ${db.n} words in ${Date.now() - t0} ms`);
t0 = Date.now();
const levels = E.parseLevels(read("docs", "data", "levels.txt"), db);
console.log(`parsed ${levels.lines.length} levels in ${Date.now() - t0} ms`);
let fails = 0;
const check = (name, bad, total, sample) => { console.log(`${bad ? "FAIL" : "ok  "} ${name}: ${total - bad}/${total}` + (bad ? "  e.g. " + JSON.stringify(sample) : "")); if (bad) fails++; };

// 1. Every level: tier and mod text round-trip against the extractor's dump.
{
  const TI = ["VeryEasy", "Easy", "Normal", "Hard", "VeryHard", "Nightmare", "Abyssal", "Void"];
  let bad = 0, total = 0, sample = null;
  for (const line of read("build", "extract", "levels.tsv").split("\n")) {
    if (!line) continue;
    const p = line.split("\t"), kv = Object.fromEntries(p.slice(4).map((x) => [x.slice(0, x.indexOf("=")), x.slice(x.indexOf("=") + 1)]));
    const i = db.index.get(p[0]), lv = E.levelOf(db, levels, i);
    const want = kv.Descriptions ? kv.Descriptions.split("|") : [];
    total++;
    if (!lv || lv.tier !== TI.indexOf(kv.Difficulty) || lv.faction !== p[2] || lv.terrain !== p[3] || lv.mods.map((m) => m.text).join("|") !== want.join("|")) { bad++; sample = sample || [p[0], lv]; }
  }
  check("level tier, faction, terrain and mod text", bad, total, sample);
}
// 2. Word rules against GameController.WordRuleFail.
{
  let bad = 0, total = 0, sample = null; const cache = new Map();
  for (const line of read("build", "check", "wordrule.tsv").split("\n")) {
    if (!line) continue;
    const [lv, w, msg] = line.split("\t");
    if (!cache.has(lv)) cache.set(lv, E.rulesFrom(E.levelOf(db, levels, db.index.get(lv)).mods));
    const got = E.wordRuleFail(w, cache.get(lv));
    total++;
    if (got !== msg) { bad++; sample = sample || [lv, w, msg, got]; }
  }
  check("word rules vs the game (message text)", bad, total, sample);
}
// 3. Starter rules against LevelMods.StarterWordAllowed.
{
  let bad = 0, total = 0, sample = null; const cache = new Map();
  for (const line of read("build", "check", "starter.tsv").split("\n")) {
    if (!line) continue;
    const [lv, w, ok] = line.split("\t");
    if (!cache.has(lv)) cache.set(lv, E.rulesFrom(E.levelOf(db, levels, db.index.get(lv)).mods));
    total++;
    if (E.starterAllowed(w, cache.get(lv)) !== (ok === "1")) { bad++; sample = sample || [lv, w, ok]; }
  }
  check("starter rules vs the game", bad, total, sample);
}
// 4. Rack search against brute force.
{
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const bag = "eeeeeeeeeeeeaaaaaaaaaiiiiiiiiioooooooouuuunnnnnnrrrrrrttttttddddllllssssgggbbccffhhmmppvvwwyyjkqxz";
  let bad = 0, total = 0, sample = null;
  for (let r = 0; r < 40; r++) {
    let rack = ""; const size = 5 + Math.floor(rnd() * 12);
    for (let k = 0; k < size; k++) rack += bag[Math.floor(rnd() * bag.length)];
    if (r % 5 === 0) rack += "?";
    if (r % 10 === 0) rack += "?";
    const got = new Set(E.search(db, { rack }).ids);
    const have = {}; let wild = 0;
    for (const c of rack) if (c === "?") wild++; else have[c] = (have[c] || 0) + 1;
    let want = 0, miss = 0;
    for (let i = 0; i < db.n; i++) {
      const cnt = {}; let need = 0;
      for (const c of db.words[i]) { cnt[c] = (cnt[c] || 0) + 1; if (cnt[c] > (have[c] || 0)) need++; }
      const ok = need <= wild && db.words[i].length <= rack.length;
      if (ok) want++;
      if (ok !== got.has(i)) miss++;
    }
    total++;
    if (miss || want !== got.size) { bad++; sample = sample || [rack, want, got.size]; }
  }
  check("rack search vs brute force", bad, total, sample);
}
// 5. Spot checks on shown numbers (game loader: damage +10, range +1.32, harvester range bonus x1.4).
{
  const rec = (w) => E.record(db, db.index.get(w));
  const near = (a, b) => Math.abs(a - b) < 0.006;
  const cases = [
    ["fire damage 22.9", near(rec("fire").damage, 22.9)], ["fort armor 5.9, hp 188", near(rec("fort").armor, 5.9) && rec("fort").health === 188],
    ["plain tower base 15 / 5.32", near(rec("doctor").damage, 15) && near(rec("doctor").range, 5.32)],
    ["zuzim range 30.3, wood+ore+crystal", near(rec("zuzim").range, 30.3) && rec("zuzim").resources.length === 3],
    ["axe amount 3.5 wood", near(rec("axe").amount, 3.5) && rec("axe").resources.join() === "wood"],
    ["quick is x2.05 attack speed", JSON.stringify(rec("quick").deltas) === JSON.stringify([["attack_speed", "mult", 2.05]])],
    ["goon curse 75", rec("goon").cursed && rec("goon").specials[0][1] === 75],
    ["extropies is a Nightmare level", rec("extropies").tier === 5],
    ["2-letter words dropped", !db.index.has("aa")],
    ["tier counts match meta", meta.tiers.every((t, k) => t.levels === Array.from(db.tier).filter((x, i) => x === k && db.isLevel[i]).length)],
  ];
  const badOnes = cases.filter((c) => !c[1]).map((c) => c[0]);
  check("spot checks", badOnes.length, cases.length, badOnes);
}
// 6. Quest tests against the game's own Quests.OnWordFormed (one live quest per kind, every word).
{
  const lines = read("build", "check", "questcheck.tsv").split(/\r?\n/).filter(Boolean);
  const cols = lines[0].split("\t").slice(1);
  // quest kind id -> the site's key (meta.quests.list carries the same mapping)
  const keyOf = Object.fromEntries(meta.quests.list.map((q) => [q.id, q.key]));
  const qm = meta.quests;
  let bad = 0, total = 0, sample = null, wordsSeen = 0;
  for (let n = 1; n < lines.length; n++) {
    const p = lines[n].split("\t"), w = p[0], i = db.index.get(w);
    const bits = E.questBitsOf(w, qm) | (i !== undefined ? db.qmask[i] : 0);
    wordsSeen++;
    for (let c = 0; c < cols.length; c++) {
      const [id, arg] = cols[c].split(":"), want = +p[c + 1], key = keyOf[id];
      let got;
      if (key === "letter") { got = 0; for (const ch of w) if (ch === arg.toLowerCase()) got++; if (i !== undefined) got = E.questProgress(db, i, E.questSel(["letter:" + arg.toLowerCase()])); }
      else if (key === "goal" || key === "mystery") got = w === arg ? 1 : 0;           // the quest names one word
      else if (key === "cursed") { if (i === undefined) continue; got = bits & E.QBIT.cursed ? 1 : 0; }
      else got = bits & E.QBIT[key] ? 1 : 0;
      total++;
      if (got !== want) { bad++; sample = sample || [w, cols[c], key, want, got]; }
    }
  }
  check(`quest tests vs the game (${wordsSeen} words x ${cols.length} quests)`, bad, total, sample);
  // goal and mystery lists: every listed word is playable and of the stated length
  const goalOk = qm.goalWords.every((w) => db.index.has(w) && w.length === 8);
  const myst = qm.mysteryWords.split(" "), mystOk = myst.every((w) => db.index.has(w) && w.length >= 4 && w.length <= 5);
  check("goal-word and mystery-word lists", (goalOk ? 0 : 1) + (mystOk ? 0 : 1), 2, [qm.goalWords.length, myst.length]);
  // search with quest filters agrees with the bits
  const any = E.search(db, { quests: ["palin", "quad"] }).ids, all = E.search(db, { quests: ["palin", "bookend", "letter:z"], questAll: true }).ids;
  const anyWant = Array.from(db.qmask).filter((m) => m & (E.QBIT.palin | E.QBIT.quad)).length;
  const allWant = db.words.filter((w, k) => (db.qmask[k] & E.QBIT.palin) && w.includes("z")).length;
  const adj = E.search(db, { adjacent: true }).ids, adjWant = db.words.filter((w) => /(.)\1/.test(w)).length;
  const c3 = E.search(db, { quests: ["class"], sort: "quests" }).ids;
  check("quest search (any, every, adjacent)", (any.length === anyWant ? 0 : 1) + (all.length === allWant ? 0 : 1) + (adj.length === adjWant ? 0 : 1), 3, [any.length, anyWant, all.length, allWant, adj.length, adjWant]);
  console.log(`     palindromes ${E.search(db, { quests: ["palin"] }).ids.length}, quadruple ${E.search(db, { quests: ["quad"] }).ids.length}, with a class ${c3.length} (first: ${db.words[c3[0]]}, ${E.record(db, c3[0]).classes.length} classes), adjacent doubles ${adj.length}, Y-only ${E.search(db, { quests: ["yonly"] }).ids.length}, vowel-heavy ${E.search(db, { quests: ["vowelheavy"] }).ids.length}`);
}
// 7. Quest order, taking a word's letters off the rack, and the fewest words that use every tile.
{
  // Words that move the first quest come before any that do not, then the second quest decides.
  const order = Array.from(E.search(db, { rack: "erwygrebgepuoo", quests: ["bookend", "len4"], sort: "quests" }).ids);
  const rank = (i) => (db.qmask[i] & E.QBIT.bookend ? 2 : 0) + (db.qmask[i] & E.QBIT.len4 ? 1 : 0);
  let sorted = order.length > 10 && order.every((i) => rank(i) > 0);
  for (let k = 1; k < order.length; k++) if (rank(order[k]) > rank(order[k - 1])) sorted = false;
  const kept = E.search(db, { rack: "erwygrebgepuoo", quests: ["bookend"], questKeep: false, sort: "quests" }).ids, plain = E.search(db, { rack: "erwygrebgepuoo" }).ids;
  const lead = E.search(db, { rack: "erwygrebgepuoo", quests: ["bookend"] }).ids.length;
  const keepOk = kept.length === plain.length && Array.from(kept.slice(0, lead)).every((i) => db.qmask[i] & E.QBIT.bookend) && !(db.qmask[kept[lead]] & E.QBIT.bookend);
  const letterFirst = Array.from(E.search(db, { rack: "erwygrebgepuoo", quests: ["letter:g", "bookend"], sort: "quests" }).ids);
  const gFirst = db.words[letterFirst[0]].includes("g") && letterFirst.findIndex((i) => !db.words[i].includes("g")) > letterFirst.filter((i) => db.words[i].includes("g")).length - 1;
  check("quests most wanted first (order, order without hiding, a letter quest)", (sorted ? 0 : 1) + (keepOk ? 0 : 1) + (gFirst ? 0 : 1), 3, [sorted, keepOk, gFirst]);
  const rm = [E.removeLetters("ttikieqrta", "kite") === "tiqrta", E.removeLetters("abc?", "cab") === "?", E.removeLetters("ab?", "cab") === "", E.removeLetters("abc", "xyz") === "abc"];
  check("letters taken off the rack", rm.filter((x) => !x).length, rm.length, rm);
  // coverRack against trying every sequence of words on small racks.
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const bag = "aaaaaaaaabbccddddeeeeeeeeeeeeffggghhiiiiiiiiijkllllmmnnnnnnooooooooppqrrrrrrssssttttttuuuuvvwwxyyz";
  const brute = (rack, kinds) => {
    let best = [rack.length, 0]; const memo = new Set();
    (function go(left, words) {
      const key = [...left].sort().join("") + "|" + words; if (memo.has(key)) return; memo.add(key);
      if (left.length < best[0] || (left.length === best[0] && words < best[1])) best = [left.length, words];
      if (left.length < 3) return;
      for (const i of E.search(db, { rack: left, kinds }).ids) go(E.removeLetters(left, db.words[i]), words + 1);
    })(rack, 0);
    return best;
  };
  let bad = 0; const tests = 150, sample = [];
  for (let t = 0; t < tests; t++) {
    const len = 3 + Math.floor(rnd() * 6); let rack = "";
    for (let k = 0; k < len; k++) rack += bag[Math.floor(rnd() * bag.length)];
    if (t % 9 === 0) rack = rack.slice(0, -1) + "?";
    const kinds = t % 3 === 0 ? "T" : undefined, want = brute(rack, kinds), got = E.coverRack(db, { rack, kinds });
    let left = rack, playable = true;
    for (const i of got.words) { if (!E.search(db, { rack: left, kinds }).ids.includes(i)) playable = false; left = E.removeLetters(left, db.words[i]); }
    if (!(playable && got.exact && left.length === want[0] && got.words.length === want[1] && [...left].sort().join("") === [...got.unused].sort().join(""))) { bad++; sample.push(rack); }
  }
  check("fewest words that use every tile vs trying every sequence", bad, tests, sample.slice(0, 5));
  const live = E.coverRack(db, { rack: "ttikieqrta" }), towers = E.coverRack(db, { rack: "ttikieqrta", kinds: "T" });
  const uniq = E.coverRack(db, { rack: "erwygrebgepuoo", kinds: "T", rules: { uniqueTowerFirst: true }, applyWordRules: true });
  const firsts = uniq.words.map((i) => db.words[i][0]);
  check("use every tile: the rack from a live game, towers only, and towers that must start differently",
    (live.words.length === 3 && !live.unused ? 0 : 1) + (towers.words.length === 2 && towers.unused === "q" ? 0 : 1) + (new Set(firsts).size === firsts.length && uniq.words.length > 1 ? 0 : 1), 3,
    [live.words.map((i) => db.words[i]), towers.words.map((i) => db.words[i]), uniq.words.map((i) => db.words[i])]);
  console.log(`     TTIKIEQRTA: ${live.words.map((i) => db.words[i]).join(" + ")}; towers only: ${towers.words.map((i) => db.words[i]).join(" + ")} leaving ${towers.unused.toUpperCase()}`);
}
// 8. Letters already placed (the Metaword Finder): every pattern against a plain regular expression over the whole list.
{
  const cases = [["b_th", 0, 0, 0], ["b_th", 1, 0, 0], ["b_th", 0, 1, 0], ["b_th", 1, 1, 0], ["t_w_r", 0, 0, 0], ["qu", 0, 0, 0], ["_at", 0, 0, 0], ["f__st", 0, 0, 0],
    ["a", 0, 0, 0], ["zz_", 0, 0, 0], ["b_th", 0, 0, 1], ["drow", 0, 0, 1], ["e__e__e", 0, 0, 0], ["xq", 0, 0, 0], ["abcdefghijklmnop", 0, 0, 0]];
  let bad = 0, total = 0; const sample = [];
  for (const [p, s, e, m] of cases) {
    const pat = E.patternOf(p), rx = new RegExp((s ? "^" : "") + pat.text.replace(/_/g, "[a-z]") + (e ? "$" : ""));
    const back = new RegExp((e ? "^" : "") + [...pat.text].reverse().join("").replace(/_/g, "[a-z]") + (s ? "$" : ""));
    const want = new Set();
    for (let i = 0; i < db.n; i++) { const w = db.words[i]; if (w.length >= 3 && w.length > pat.fixed && (rx.test(w) || (m && back.test(w)))) want.add(i); }
    const got = E.search(db, { pattern: p, patStart: !!s, patEnd: !!e, patMirror: !!m }).ids;
    total += want.size + 1;
    if (!(got.length === want.size && [...got].every((i) => want.has(i)))) { bad++; sample.push([p, s, e, m, got.length, want.size]); }
  }
  check("placed letters with gaps vs a regular expression over every word", bad, total, sample);
  const names = (q) => [...E.search(db, q).ids].map((i) => db.words[i]);
  const open = names({ pattern: "b_th" }), st = names({ pattern: "b_th", patStart: true }), en = names({ pattern: "b_th", patEnd: true }), done = names({ pattern: "bath" });
  const f = E.fitWord("sabbath", E.patternOf("b_th"), false, false, false), both = names({ pattern: "b_th", rack: "bathsxq" });
  const tests = [["bath", "both", "baths", "bathe", "sabbath"].every((w) => open.includes(w)), st.includes("baths") && !st.includes("sabbath"), en.includes("sabbath") && !en.includes("baths"),
    !done.includes("bath") && done.includes("baths"), !!f && f.at === 3 && !f.reversed, E.patternOf(" B?t.h-*9!").text === "_b_t_h__", both.includes("baths") && !both.includes("bathe")];
  check("B_TH: BATH, BOTH, BATHS and SABBATH; no room before or after; a finished row; junk in the field; a rack as well", tests.filter((x) => !x).length, tests.length, tests);
  // Room limits: at most so many spaces before the first placed space and after the last. A row read backwards
  // (the MIRRORED relic) has its physical "before" at the end of the word, so the two limits swap for that reading.
  const lim = [["b_th", 1, 0, 0], ["b_th", 0, 1, 0], ["b_th", 3, 2, 0], ["b_th", 2, false, 0], ["b_th", false, 1, 0], ["___", 0, 0, 0], ["___", 0, 2, 0], ["___", 1, 1, 0], ["?a?", 2, 3, 0],
    ["b_th", 3, 1, 1], ["drow", 2, 0, 1], ["___", 0, 1, 1], ["qu", 0, 4, 0], ["_at", 5, 0, 0]];
  let bad2 = 0, total2 = 0; const sample2 = [];
  const span = (v) => (v === false ? "[a-z]*" : `[a-z]{0,${v}}`);
  for (const [p, b, a, m] of lim) {
    const pat = E.patternOf(p), body = pat.text.replace(/_/g, "[a-z]"), rev = [...pat.text].reverse().join("").replace(/_/g, "[a-z]");
    const rx = new RegExp("^" + span(b) + body + span(a) + "$"), back = new RegExp("^" + span(a) + rev + span(b) + "$");
    const want = new Set();
    for (let i = 0; i < db.n; i++) { const w = db.words[i]; if (w.length >= 3 && w.length > pat.fixed && (rx.test(w) || (m && back.test(w)))) want.add(i); }
    const got = E.search(db, { pattern: p, patStart: b, patEnd: a, patMirror: !!m }).ids;
    total2 += want.size + 1;
    if (!(got.length === want.size && [...got].every((i) => want.has(i)))) { bad2++; sample2.push([p, b, a, m, got.length, want.size]); }
  }
  check("placed letters with limits on the room before and after vs a regular expression", bad2, total2, sample2);
  const three = names({ pattern: "???", patStart: 0, patEnd: 0 }), upto5 = names({ pattern: "???", patStart: 0, patEnd: 2 }), all3 = names({ pattern: "???" });
  const f2 = E.fitWord("sabbath", E.patternOf("b_th"), 2, false, false), f3 = E.fitWord("sabbath", E.patternOf("b_th"), 3, 0, false);
  const lt = [three.length > 500 && three.every((w) => w.length === 3), upto5.every((w) => w.length >= 3 && w.length <= 5) && upto5.includes("bathe"), all3.length === db.n - [...db.words].filter((w) => w.length < 3).length,
    f2 === null, !!f3 && f3.at === 3, E.patternOf("???").text === "___" && E.patternOf("???").fixed === 0];
  check("??? alone: every word of 3 letters, of 3 to 5 with room for 2 more, every word with no limit; SABBATH needs 3 spaces before B_TH", lt.filter((x) => !x).length, lt.length, lt);
}
// 8b. Stats asked of one kind of word only (the filters in each column of the Rack Finder).
{
  const rack = "erwygrebgepuoo", kindOf = (i) => (db.kind[i] === 0 ? "T" : db.kind[i] === 1 ? "H" : "M");
  const all = [...E.search(db, { rack }).ids], cases = [{ T: ["damage"] }, { H: ["harvest_amount"] }, { M: ["damage", "range"] }, { T: ["damage", "splash"], H: ["harvest_speed"], M: ["slow"] }, { T: [], H: [], M: [] }];
  let bad = 0, total = 0; const sample = [];
  for (const by of cases) {
    const want = all.filter((i) => (by[kindOf(i)] || []).every((s) => db.smask[i] & E.BIT[s])), got = [...E.search(db, { rack, statsBy: by }).ids];
    total += want.length + 1;
    if (got.length !== want.length || !want.every((i) => got.includes(i))) { bad++; sample.push([by, got.length, want.length]); }
  }
  check("a stat asked of towers, harvesters or modifiers alone leaves the other kinds as they were", bad, total, sample);
}
// 9. Timing.
{
  t0 = Date.now();
  for (let k = 0; k < 20; k++) E.search(db, { rack: "erwygrebgepuoo", kinds: "TH", sort: "budget" });
  console.log(`rack search: ${((Date.now() - t0) / 20).toFixed(1)} ms each`);
  t0 = Date.now();
  const r = E.search(db, { kinds: "T", levelsOnly: true, tiers: [1, 1, 1, 1, 0, 0, 0, 0], stats: ["heal_aura"], sort: "heal_aura" });
  console.log(`loadout search: ${Date.now() - t0} ms, ${r.ids.length} hits, top: ${Array.from(r.ids.slice(0, 5)).map((i) => db.words[i]).join(", ")}`);
}
process.exit(fails ? 1 : 0);
