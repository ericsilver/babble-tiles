// Checks docs/sim.js against answers produced by the installed game's own code.
//   build\managed\SimDump.exe build\managed "<...>\Towers of Babble\TowersOfBabble_Data" .      (writes build/check/sim_*.tsv,
//                                                                                                docs/data/sim.json, docs/data/mastery.txt)
//   node tools/test_sim.js [-v]
//
// A  System.Random: numbers, ranges, doubles and the state after 60 calls, 316 seeds
// B  the level seed (LevelContext.StableSeed)
// C  constants written into sim.js against the game's
// D  relic decks of the deterministic tier
// E  starting hands, both tiers, with each level's own rules
// F  tile draws from a known stream: refill, reroll, rack upgrade, shuffle, scramble, the wave's vowel, single draws
// G  relic offers, picks, the Indecisive bonus and the gift relic
// H  crystal letter-upgrade drafts, rerolls and prices
// I  the tags of every word (EscapeMenu.ComputeTags)
// J  hint candidates (RackHint) for racks under level rules
// K  the mastery bonus (WordMastery.Apply)
// L  the mastery goals file
// M  level rules read from the page's mod texts, every level
// N  word rules (GameController.WordRuleFail) and the quests of a level: major quest, order, hidden words, rewards, claims
// O  finding the attempt's seed from a starting hand (node tools/test_sim.js --full also searches all 2^31 seeds once)
"use strict";
const fs = require("fs"), path = require("path");
const root = path.dirname(__dirname);
const S = require(path.join(root, "docs", "sim.js")), E = require(path.join(root, "docs", "engine.js"));
const verbose = process.argv.includes("-v");
const check = path.join(root, "build", "check"), dataDir = path.join(root, "docs", "data");
const rows = (name) => fs.readFileSync(path.join(check, name), "utf8").split("\n").filter((l) => l && l[0] !== "#").map((l) => l.split("\t"));
const simData = JSON.parse(fs.readFileSync(path.join(dataDir, "sim.json"), "utf8"));
S.init(simData);
const meta = JSON.parse(fs.readFileSync(path.join(dataDir, "meta.json"), "utf8"));
const db = E.parseWords(fs.readFileSync(path.join(dataDir, "words.txt"), "utf8"), meta);
const levels = E.parseLevels(fs.readFileSync(path.join(dataDir, "levels.txt"), "utf8"), db);
let failed = 0;
const say = (ok, text, notes) => { console.log((ok ? "ok   " : "FAIL ") + text + (notes && notes.length ? "\n       " + notes.slice(0, verbose ? 40 : 6).join("\n       ") : "")); if (!ok) failed++; };
const tally = () => ({ ok: 0, n: 0, bad: [], hit(good, note) { this.n++; if (good) this.ok++; else if (this.bad.length < 40) this.bad.push(note()); } });
const dbl = new DataView(new ArrayBuffer(8));
const doubleBits = (v) => { dbl.setFloat64(0, v); return dbl.getBigUint64(0).toString(16).padStart(16, "0"); };
const modsOf = (text) => {
  const m = {};
  if (text && text !== "-") for (const kv of text.split(",")) {
    const [k, v] = kv.split("=");
    const key = k.charAt(0).toLowerCase() + k.slice(1);
    m[key] = k === "CurseChance" ? S.bitsToFloat(v) : k === "CurseLetter" ? v : k === "RerollCostGrowth" || k === "RackSizePenalty" ? +v : true;
  }
  return m;
};

// ---- A
{
  const t = tally(), st = tally();
  for (const [seed, ops, state, first] of rows("sim_random.tsv")) {
    const r = new S.NetRandom(+seed);
    st.hit([r.a[1], r.a[2], r.a[3], r.a[55]].join(",") === first, () => `seed ${seed}: seed array ${[r.a[1], r.a[2], r.a[3], r.a[55]]} for ${first}`);
    for (const op of ops.split(" ")) {
      const [what, want] = op.split("=");
      let got;
      if (what === "n") got = String(r.next());
      else if (what === "d") got = doubleBits(r.nextDouble());
      else if (what[0] === "b") got = String(r.next(+what.slice(1)));
      else { const m = /^r(-?\d+):(-?\d+)$/.exec(what); got = String(r.next(+m[1], +m[2])); }
      t.hit(got === want, () => `seed ${seed} ${what}: ${got} for ${want}`);
    }
    st.hit(r.fingerprint() === state, () => `seed ${seed}: state ${r.fingerprint()} for ${state}`);
    // a state exported and continued gives the same numbers as the original
    const a = new S.NetRandom(+seed), b = S.NetRandom.fromState(JSON.parse(JSON.stringify(a.toState())));
    for (let k = 0; k < 20; k++) a.next(); const c = a.clone(), d = S.NetRandom.fromState(a.toState());
    for (let k = 0; k < 20; k++) b.next();
    let same = b.fingerprint() === a.fingerprint();
    for (let k = 0; k < 30 && same; k++) { const x = a.next(1000); same = c.next(1000) === x && d.next(1000) === x; }
    st.hit(same, () => `seed ${seed}: a continued state differs`);
  }
  console.log("A. System.Random");
  say(t.ok === t.n, `calls: ${t.ok}/${t.n}`, t.bad);
  say(st.ok === st.n, `seed arrays, end states and continued states: ${st.ok}/${st.n}`, st.bad);
}
// ---- B
{
  const t = tally();
  for (const [word, seed] of rows("sim_seeds.tsv")) t.hit(S.stableSeed(word) === +seed, () => `${word}: ${S.stableSeed(word)} for ${seed}`);
  console.log("B. Level seed");
  say(t.ok === t.n, `StableSeed: ${t.ok}/${t.n}`, t.bad);
}
// ---- C
{
  const c = simData.consts, t = tally();
  const eq = (name, got, want) => t.hit(String(got) === String(want), () => `${name}: ${got} in sim.js, ${want} in the game`);
  eq("hand stream", S.SALT.hand, c["DraftLock.HandStream"]); eq("start hand salt", S.SALT.hand, c["GameController.StartHandSalt"]);
  eq("card stream", S.SALT.card, c["DraftLock.CardStream"]); eq("relic stream", S.SALT.relic, c["DraftLock.RelicStream"]);
  eq("deck salt", S.SALT.deck, c["Relics.DeckSalt"]); eq("grant salt", S.SALT.grant, c["Relics.GrantSalt"]); eq("indecisive salt", S.SALT.indecisive, c["Relics.IndecisiveSalt"]);
  eq("rack max", S.RACK.max, c["GameController.RackMax"]); eq("rack step", S.RACK.step, c["GameController.RackStep"]); eq("rack per row", S.RACK.perRow, c["GameController.RackPerRow"]);
  eq("rack capacity", S.RACK.capacity, simData.rack.capacity); eq("starting tiles", S.RACK.startingTiles, simData.rack.startingTiles);
  eq("exhaustion uses", S.RACK.exhaustionUses, c["LevelMods.LetterExhaustionUses"]); eq("clever refills", S.RACK.cleverRefillsPerTurn, c["GameController.CleverRefillsPerTurn"]);
  eq("rack clear reward", [S.RACK.clearReward.wood, S.RACK.clearReward.ore, S.RACK.clearReward.crystal], [c["GameController.RackClearWood"], c["GameController.RackClearOre"], c["GameController.RackClearCrystal"]]);
  eq("letter frequencies", JSON.stringify(S.FREQ), JSON.stringify(simData.letterFreq)); eq("letter values", JSON.stringify(S.VALUE), JSON.stringify(simData.letterValue));
  eq("hint costs", S.HINT.costs, simData.hintCosts); eq("hint kind order", S.HINT.kindOrder, simData.hintKindOrder); eq("hint resource tags", S.HINT.resourceTags, simData.hintResourceTags); eq("hint tags shown", S.HINT.maxTags, c["RackHint.MaxTags"]);
  eq("mastery bonus", S.MASTERY.bonus, Math.fround(c["WordMastery.BonusMult"])); eq("mastery save key", S.MASTERY.saveKey, c["WordMastery.ProgKey"]); eq("mastery goals", S.MASTERY.goals.length, c["WordMastery.GoalCount"]);
  eq("mastery score targets", simData.masteryScoreTargets.map((_, tier) => S.masteryScoreTarget(tier)), simData.masteryScoreTargets);   // one for each difficulty the game has, Divine (Paradise) included
  eq("deterministic tier", meta.tiers[S.DETERMINISTIC_TIER].name, "Void");
  eq("+RACK prices", simData.rackUpgradeCosts.map((_, l) => S.scaledCost(25, l + 1)), simData.rackUpgradeCosts);
  eq("UPGRADE LETTERS prices", simData.crystalDraftCosts.map((_, l) => S.scaledCost(4, l + 1)), simData.crystalDraftCosts);
  eq("kind defaults", JSON.stringify([meta.base.T.d, meta.base.T.r, meta.base.T.i, meta.base.T.h, meta.base.T.a, meta.base.H.h, meta.base.H.a, meta.base.H.m, meta.base.H.i, meta.base.H.r]),
    JSON.stringify([simData.defaults.TOWER.damage, simData.defaults.TOWER.range, simData.defaults.TOWER.attackInterval, simData.defaults.TOWER.health, simData.defaults.TOWER.armor,
      simData.defaults.HARVESTER.health, simData.defaults.HARVESTER.armor, simData.defaults.HARVESTER.harvestAmount, simData.defaults.HARVESTER.harvestInterval, simData.defaults.HARVESTER.harvestRange]));
  console.log("C. Constants");
  say(t.ok === t.n, `the game's values: ${t.ok}/${t.n}`, t.bad);
}
// ---- D
{
  const t = tally(); let det = 0;
  for (const [word, isDet, deck, grant, ind] of rows("sim_decks.tsv")) {
    const i = db.index.get(word), tier = db.tier[i];
    t.hit(S.isDeterministicTier(tier) === (isDet === "1"), () => `${word}: tier ${tier} deterministic ${isDet}`);
    if (isDet !== "1") { t.hit(deck === "" && grant === "", () => `${word}: decks outside the tier`); continue; }
    det++;
    const d = S.relicDecks(word);
    t.hit(d.deck.join(",") === deck, () => `${word}: deck`); t.hit(d.grantOrder.join(",") === grant, () => `${word}: grant order`); t.hit(d.indecisiveOrder.join(",") === ind, () => `${word}: indecisive order`);
  }
  console.log("D. Relic decks");
  say(t.ok === t.n, `decks of ${det} Void levels (${simData.relics.length} relics, three orders each), none in other tiers: ${t.ok}/${t.n}`, t.bad);
}
// ---- E
{
  const t = tally(); let nVoid = 0, special = 0;
  for (const [word, diff, draft, bonus, cap, mods, tiles, vowel] of rows("sim_hands.tsv")) {
    const m = modsOf(mods);
    if (+diff >= 7) nVoid++;
    if (mods !== "-") special++;
    const h = S.startingHand({ levelWord: word, difficulty: +diff, draftSeed: +draft, rackBonus: +bonus, mods: m });
    t.hit(h.tiles === tiles && h.capacity === +cap && (h.roundVowel || "-") === vowel, () => `${word} (tier ${diff}, seed ${draft}, bonus ${bonus}, ${mods}): ${h.tiles} ${h.roundVowel || "-"} cap ${h.capacity} for ${tiles} ${vowel} cap ${cap}`);
  }
  console.log("E. Starting hands");
  say(t.ok === t.n, `hands dealt: ${t.ok}/${t.n} (${nVoid} from the level word, ${t.n - nVoid} from an attempt seed; ${special} under tile rules)`, t.bad);
}
// ---- F
{
  const t = tally(), ends = tally(), byOp = {};
  let st = null, rng = null, id = "";
  for (const r of rows("sim_draws.tsv")) {
    if (r[0] === "S") {
      id = r[1];
      const uses = {}; if (r[7] !== "-") for (const m of r[7].matchAll(/([A-Z])(\d+)/g)) uses[m[1]] = +m[2];
      st = { rack: r[5] === "-" ? "" : r[5], staging: r[6] === "-" ? "" : r[6], capacity: +r[4], mods: modsOf(r[3]), roundVowel: r[8] === "-" ? "" : r[8], letterUses: uses,
        minted: r[9] === "1", wooden: r[10] === "1", rerollCost: +r[11], rackUpgrades: +r[12], ore: +r[13], wood: +r[14] };
      rng = new S.NetRandom(+r[2]).toState();
    } else if (r[0] === "O") {
      const op = r[1], want = { rack: r[2] === "-" ? "" : r[2], staging: r[3] === "-" ? "" : r[3], capacity: +r[4], roundVowel: r[5] === "-" ? "" : r[5], rerollCost: +r[6], rackUpgrades: +r[7], ore: +r[8], wood: +r[9] };
      let out = null, extra = "";
      const name = op.split(":")[0];
      if (name === "refill") out = S.refill(rng, st);
      else if (name === "reroll") out = S.reroll(rng, st);
      else if (name === "upgrade") out = S.rackUpgrade(rng, st);
      else if (name === "shuffle") out = S.shuffle(rng, st);
      else if (name === "scramble") out = S.scramble(rng, st);
      else if (name === "vowel") { const g = S.NetRandom.fromState(rng), s2 = S.tileState(st); S.rollRoundVowel(g, s2); out = Object.assign({}, st, { roundVowel: s2.roundVowel, rng: g.toState() }); }
      else if (name === "draw") { const g = S.NetRandom.fromState(rng), c = S.drawTile(g, S.tileState(st)); out = Object.assign({}, st, { rng: g.toState() }); if (c !== op.slice(5)) extra = ` drew ${c}`; }
      else if (name === "use") out = Object.assign({}, st, { rack: want.rack, rng });
      const good = !extra && out.rack === want.rack && out.staging === want.staging && out.capacity === want.capacity && (out.roundVowel || "") === want.roundVowel && out.rerollCost === want.rerollCost &&
        out.rackUpgrades === want.rackUpgrades && out.ore === want.ore && out.wood === want.wood;
      byOp[name] = (byOp[name] || 0) + 1;
      t.hit(good, () => `scenario ${id} ${op}:${extra} ${JSON.stringify({ rack: out.rack, staging: out.staging, capacity: out.capacity, roundVowel: out.roundVowel, rerollCost: out.rerollCost, rackUpgrades: out.rackUpgrades, ore: out.ore, wood: out.wood })} for ${JSON.stringify(want)}`);
      rng = out.rng;
      st = Object.assign({}, st, { rack: out.rack, staging: out.staging, capacity: out.capacity, roundVowel: out.roundVowel, rerollCost: out.rerollCost, rackUpgrades: out.rackUpgrades, ore: out.ore, wood: out.wood });
    } else if (r[0] === "E") ends.hit(S.NetRandom.fromState(rng).fingerprint() === r[1], () => `scenario ${id}: stream ends at ${S.NetRandom.fromState(rng).fingerprint()} for ${r[1]}`);
  }
  console.log("F. Tile draws");
  say(t.ok === t.n, `operations: ${t.ok}/${t.n} (${Object.keys(byOp).sort().map((k) => k + " " + byOp[k]).join(", ")})`, t.bad);
  say(ends.ok === ends.n, `stream state after each scenario: ${ends.ok}/${ends.n}`, ends.bad);
}
// ---- G
{
  const t = tally(), ends = tally(); let st = null, id = "", picked = null, nOffer = 0, nPick = 0, nBonus = 0, nGift = 0, nDet = 0;
  const list = rows("sim_offers.tsv");
  for (let n = 0; n < list.length; n++) {
    const r = list[n];
    if (r[0] === "S") {
      id = r[1];
      st = S.relicState({ levelWord: r[2], deterministic: r[3] === "1", oneRelicChoice: r[4] === "1", draftSeed: +r[5] });
      if (r[3] === "1") nDet++;
    } else if (r[0] === "O") {
      const cost = S.relicCost(st), pool = simData.relics.filter((x, i) => st.active.indexOf(i) < 0 && !(x.id === "scorched" && st.oneRelicChoice)).length;
      const out = S.rollOffer(st); nOffer++;
      t.hit(out.offer.join(",") === r[1] && out.state.deckPos === +r[2] && cost === +r[3] && pool === +r[4], () => `scenario ${id} offer: ${out.offer} pos ${out.state.deckPos} cost ${cost} pool ${pool} for ${r.slice(1)}`);
      st = out.state;
    } else if (r[0] === "P") {
      const out = S.pickRelic(st, +r[1]); nPick++;
      t.hit(st.offer[+r[1]] === +r[2], () => `scenario ${id} pick: slot ${r[1]} holds ${st.offer[+r[1]]} for ${r[2]}`);
      const next = list[n + 1];
      if (simData.relics[+r[2]].id === "indecisive") { nBonus++; t.hit(next && next[0] === "G" && out.granted === +next[1], () => `scenario ${id} Indecisive bonus: ${out.granted} for ${next && next[1]}`); }
      else t.hit(out.granted === -1 && !(next && next[0] === "G"), () => `scenario ${id}: unexpected bonus`);
      st = out.state;
    } else if (r[0] === "R") {
      const out = S.grantRandomRelic(st); nGift++;
      t.hit(out && out.granted === +r[1], () => `scenario ${id} gift: ${out && out.granted} for ${r[1]}`);
      if (out) st = out.state;
    } else if (r[0] === "E") ends.hit(S.NetRandom.fromState(st.rng).fingerprint() === r[1], () => `scenario ${id}: stream ends at ${S.NetRandom.fromState(st.rng).fingerprint()} for ${r[1]}`);
  }
  console.log("G. Relic offers");
  say(t.ok === t.n, `${nOffer} offers with deck position, price and pool size, ${nPick} picks, ${nBonus} Indecisive bonuses, ${nGift} gift relics: ${t.ok}/${t.n} (${nDet} runs in the deterministic tier, ${ends.n - nDet} in the others)`, t.bad);
  say(ends.ok === ends.n, `relic stream state after each run: ${ends.ok}/${ends.n}`, ends.bad);
}
// ---- H
{
  const t = tally(), ends = tally(); let id = "", rng = null, cu = 0, buffs = {}, crystalline = false, mods = {}, draft = null, nDraft = 0, nReroll = 0, nCards = 0, nUpgrade = 0, nEmpty = 0;
  const show = (d) => (d.cards.length ? d.cards.map((c) => `${c.letter}:${c.type}:${c.tier}:${c.upgrade ? 1 : 0}:${S.floatBits(c.value)}:${S.floatBits(c.old)}`).join(" ") : "-");
  for (const r of rows("sim_cards.tsv")) {
    if (r[0] === "S") {
      id = r[1]; rng = new S.NetRandom(+r[2]).toState(); cu = +r[3]; crystalline = r[4] === "1"; mods = { noLetterUpgradeRerolls: r[5] === "1" }; buffs = {};
      if (r[6] !== "-") for (const b of r[6].split(" ")) { const [l, key, bits, tier] = b.split(":"); buffs[l] = { key, value: S.bitsToFloat(bits), tier: +tier }; }
    } else if (r[0] === "D") {
      draft = S.rollCards({ rng, crystalUpgrades: cu, buffs, crystalline, mods });
      if (r[1] === "-") { t.hit(!draft.opened && draft.cost === 0, () => `scenario ${id}: a draft opened with nothing to offer`); continue; }
      if (!draft.cards.length) nEmpty++;
      nDraft++; nCards += draft.cards.length; nUpgrade += draft.cards.filter((c) => c.upgrade).length;
      t.hit(draft.opened && draft.cost === +r[1] && show(draft) === r[2], () => `scenario ${id} draft (upgrades ${cu}): cost ${draft.cost} ${show(draft)} for ${r[1]} ${r[2]}`);
      rng = draft.rng; cu = draft.crystalUpgrades;
    } else if (r[0] === "X") {
      draft = S.rerollCard(draft, +r[1]); nReroll++;
      t.hit(show(draft) === r[2], () => `scenario ${id} reroll of card ${r[1]}: ${show(draft)} for ${r[2]}`);
      rng = draft.rng;
    } else if (r[0] === "T") buffs = S.takeCard(draft, +r[1]);
    else if (r[0] === "E") { t.hit(cu === +r[1], () => `scenario ${id}: ${cu} drafts bought for ${r[1]}`); ends.hit(S.NetRandom.fromState(rng).fingerprint() === r[2], () => `scenario ${id}: stream ends at ${S.NetRandom.fromState(rng).fingerprint()} for ${r[2]}`); }
  }
  console.log("H. Letter-upgrade cards");
  say(t.ok === t.n, `${nDraft} drafts (${nCards} cards, ${nUpgrade} of them tier upgrades; letter, type, tier, value and price) and ${nReroll} rerolls; ${nEmpty} paid drafts that came up empty: ${t.ok}/${t.n}`, t.bad);
  say(ends.ok === ends.n, `card stream state after each run: ${ends.ok}/${ends.n}`, ends.bad);
  const sn = tally(), keys = ["damage", "range", "armor", "hp", "harvest_amount", "harvest_reduce", "attack_speed"];
  for (const [bs, word, stats, specials] of rows("sim_snapshot.tsv")) {
    const have = {};
    for (const b of bs.split(" ")) { const [l, key, bits, tier] = b.split(":"); have[l] = { key, value: S.bitsToFloat(bits), tier: +tier }; }
    const o = S.letterBonus(word, have), got = keys.map((k) => S.floatBits(o[k])).join(" "), names = Object.keys(o.specials).sort();
    sn.hit(got === stats && (names.length ? names.map((k) => k + ":" + S.floatBits(o.specials[k])).join(" ") : "-") === specials, () => `${word} with ${bs}: ${got} ${JSON.stringify(o.specials)} for ${stats} ${specials}`);
  }
  say(sn.ok === sn.n, `what upgraded letters add to a word (LetterBuffs.Snapshot): ${sn.ok}/${sn.n}`, sn.bad);
}
// ---- I
{
  const t = tally(); let short = 0, cursed = 0; const tagSet = new Set();
  for (const [word, tags] of rows("sim_tags.tsv")) {
    const i = db.index.get(word);
    if (i === undefined) { short++; continue; }
    if (S.isCursed(db, i)) { cursed++; continue; }
    const got = S.tagsOf(db, i).slice().sort().join(",");
    got.split(",").forEach((x) => tagSet.add(x));
    t.hit(got === tags, () => `${word}: ${got} for ${tags}`);
  }
  console.log("I. Word tags");
  say(t.ok === t.n, `tags of every word: ${t.ok}/${t.n} (${tagSet.size} different tags; not compared: ${short} two-letter words the page does not list, ${cursed} cursed words whose stats the page replaces)`, t.bad);
}
// ---- J
{
  const t = tally(); let words = 0, ruled = 0;
  for (const r of rows("sim_hints.tsv")) {
    const rack = r[0], level = r[1], kinds = r[2] === "-" ? "" : r[2];
    const lv = E.levelOf(db, levels, db.index.get(level)), rules = E.rulesFrom(lv.mods);
    if (E.hasWordRules(rules)) ruled++;
    const opt = S.hintOptions(db, rack, (i) => !E.wordRuleFail(db.words[i], rules));
    t.hit(opt.kinds.join(",") === kinds, () => `${rack} on ${level}: kinds ${opt.kinds} for ${kinds}`);
    for (const col of r.slice(3)) {
      const eq = col.indexOf("="), kind = col.slice(0, eq), [ws, tags] = col.slice(eq + 1).split("|");
      const got = opt.byKind[kind].map((i) => db.words[i]).sort().join(","), gotTags = S.hintTags(db, opt, kind).tags.slice().sort().join(",");
      words += opt.byKind[kind].length;
      t.hit(got === ws, () => `${rack} on ${level}, ${kind}: ${opt.byKind[kind].length} words for ${ws.split(",").length}`);
      t.hit(gotTags === tags, () => `${rack} on ${level}, ${kind} tags: ${gotTags} for ${tags}`);
      // every word is reachable through each of its tags, weights are length squared and chances add to 1
      const any = S.hintWords(db, opt, kind, null), sum = any.reduce((s, e) => s + e.chance, 0);
      t.hit(any.length === opt.byKind[kind].length && Math.abs(sum - 1) < 1e-9 && any.every((e) => e.weight === e.word.length * e.word.length), () => `${rack} on ${level}, ${kind}: weights`);
    }
  }
  console.log("J. Hint candidates");
  say(t.ok === t.n, `kinds, word lists and tag sets for ${rows("sim_hints.tsv").length} racks (${ruled} under word rules), ${words} candidate words: ${t.ok}/${t.n}`, t.bad);
  say(S.hintCost(0) === 0 && S.hintCost(1) === 50 && S.hintCost(4) === 500 && S.hintCost(5) === -1 && S.hintCost(2, 0.2) === 100, "hint prices: free, 50, 125, 250, 500, then none; a discount is taken off the price");
}
// ---- K
{
  const t = tally(), near = tally(), names = ["health", "armor", "damage", "range", "attackInterval", "harvestAmount", "harvestRange", "harvestInterval"];
  for (const [word, kind, inS, inP, outS, outP, mastered] of rows("sim_apply.tsv")) {
    const def = { kind, specials: inP === "-" ? null : inP.split(" ").map((x) => { const [n, b] = x.split(":"); return [n, S.bitsToFloat(b)]; }) };
    inS.split(" ").forEach((b, k) => { def[names[k]] = S.bitsToFloat(b); });
    const o = S.masteredStats(def, simData.defaults[kind] || {});
    const gotS = names.map((n) => S.floatBits(o[n])).join(" "), gotP = o.specials && o.specials.length ? o.specials.map((x) => x[0] + ":" + S.floatBits(x[1])).join(" ") : "-";
    t.hit(gotS === outS && gotP === outP && (o.mastered ? "1" : "0") === mastered, () => `${word} (${kind}): ${gotS} | ${gotP} | ${o.mastered} for ${outS} | ${outP} | ${mastered}`);
    // the same from the page's own word data
    const i = db.index.get(word);
    if (i === undefined || S.isCursed(db, i) || db.kind[i] > 1) continue;
    const w = S.masteredWord(db, i), want = outS.split(" ").map(S.bitsToFloat);
    const pairs = db.kind[i] === 0 ? [[w.health, want[0]], [w.armor, want[1]], [w.damage, want[2]], [w.range, want[3]], [w.interval, want[4]]] : [[w.health, want[0]], [w.armor, want[1]], [w.amount, want[5]], [w.range, want[6]], [w.interval, want[7]]];
    near.hit(pairs.every(([a, b]) => Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(b))), () => `${word}: ${pairs}`);
  }
  console.log("K. Mastery bonus");
  say(t.ok === t.n, `WordMastery.Apply, bit for bit: ${t.ok}/${t.n} words (towers and harvesters boosted, modifiers unchanged)`, t.bad);
  say(near.ok === near.n, `the same from the page's word data, within 0.1%: ${near.ok}/${near.n}`, near.bad);
}
// ---- L
{
  const t = tally(), mastery = S.parseMastery(fs.readFileSync(path.join(dataDir, "mastery.txt"), "utf8"), db);
  const types = ["solo", "score", "major"]; let none = 0;
  const seen = new Set();
  for (const [word, tier, a, b, c] of rows("sim_goals.tsv")) {
    const i = db.index.get(word), g = S.masteryGoals(db, mastery, i);
    seen.add(i);
    t.hit(!!g && db.tier[i] === +tier && g.map((x) => x.word || "-").join(" ") === [a, b, c].join(" ") && g.every((x, k) => x.type === types[k]) && g[1].score === simData.masteryScoreTargets[+tier],
      () => `${word}: ${g && g.map((x) => x.word).join(" ")} for ${a} ${b} ${c}`);
  }
  for (let i = 0; i < db.n; i++) if (db.isLevel[i] && !seen.has(i)) { none++; t.hit(S.masteryGoals(db, mastery, i) === null && S.isCursed(db, i), () => `${db.words[i]}: goals for a word the game does not let you master`); }
  console.log("L. Mastery goals");
  say(t.ok === t.n, `goal levels and score targets read back from mastery.txt: ${t.ok}/${t.n} level words (${none} cursed level words have none)`, t.bad);
}
// ---- M
{
  const t = tally(), fields = [["CurseLetter", "curseLetter"], ["OneVowelPerRound", "oneVowelPerRound"], ["UniqueRackLetters", "uniqueRackLetters"], ["NoOnePointConsonants", "noOnePointConsonants"], ["LetterExhaustion", "letterExhaustion"],
    ["ScrambleRackOnWord", "scrambleRackOnWord"], ["RerollsIncludeStaged", "rerollsIncludeStaged"], ["RerollCostGrowth", "rerollCostGrowth"], ["RackSizePenalty", "rackSizePenalty"], ["RackUpgradesHalved", "rackUpgradesHalved"],
    ["OneRelicChoice", "oneRelicChoice"], ["NoLetterUpgradeRerolls", "noLetterUpgradeRerolls"],
    ["MinWordLen", "minWordLen"], ["MinScrabbleSum", "minScrabbleSum"], ["ValuableLettersRequired", "valuableLettersRequired"], ["RequireDoubleLetter", "requireDoubleLetter"], ["ForbidDoubleLetter", "forbidDoubleLetter"],
    ["WordsStartVowel", "wordsStartVowel"], ["WordsEndVowel", "wordsEndVowel"], ["WordsStartConsonant", "wordsStartConsonant"], ["WordsEndConsonant", "wordsEndConsonant"], ["RequiredLetter", "requiredLetter"],
    ["OneModPerTower", "oneModPerTower"], ["ModdedTowerLimit", "moddedTowerLimit"]];
  const numeric = new Set(["RerollCostGrowth", "RackSizePenalty", "MinWordLen", "MinScrabbleSum", "ValuableLettersRequired", "ModdedTowerLimit"]), text = new Set(["CurseLetter", "RequiredLetter"]);
  let curse = 0;
  for (const line of fs.readFileSync(path.join(root, "build", "extract", "levels.tsv"), "utf8").split("\n")) {
    if (!line) continue;
    const p = line.split("\t"), kv = {};
    for (const c of p.slice(4)) { const e = c.indexOf("="); kv[c.slice(0, e)] = c.slice(e + 1); }
    const i = db.index.get(p[0]), lv = E.levelOf(db, levels, i), m = S.normalizeMods(S.modsFromTexts(lv.mods, p[0]));
    let good = true;
    for (const [game, mine] of fields) {
      const want = kv[game] === undefined ? (text.has(game) ? "" : game === "RerollCostGrowth" ? 2 : numeric.has(game) ? 0 : false) : text.has(game) ? kv[game] : numeric.has(game) ? +kv[game] : true;
      if (m[mine] !== want) good = false;
    }
    // the game keeps "a letter worth 2+ points" as "more than 1"; sim.js keeps the number shown
    if (kv.ValuableLettersRequired !== undefined && m.valuableLetterMin !== +kv.ValuableLetterMin + 1) good = false;
    if (kv.CurseChance !== undefined) { curse++; if (m.curseChance !== Math.fround(+kv.CurseChance)) good = false; } else if (m.curseChance !== 0) good = false;
    t.hit(good, () => `${p[0]}: ${JSON.stringify(m)} for ${p.slice(4).join(" ")}`);
  }
  console.log("M. Level rules from mod texts");
  say(t.ok === t.n, `tile, relic and card rules of every level: ${t.ok}/${t.n} (${curse} with an exact tile-replacement chance)`, t.bad);
}
// ---- N
{
  const modsFor = (word) => S.normalizeMods(S.modsFromTexts(E.levelOf(db, levels, db.index.get(word)).mods, word));
  const t = tally(), cache = new Map();
  for (const [level, word, msg] of fs.readFileSync(path.join(check, "wordrule.tsv"), "utf8").split("\n").filter(Boolean).map((l) => l.split("\t"))) {
    if (!cache.has(level)) cache.set(level, modsFor(level));
    t.hit(S.wordAllowed(word, cache.get(level)) === !msg, () => `${word} on ${level}: ${S.wordAllowed(word, cache.get(level))} for "${msg}"`);
  }
  console.log("N. Quests of a level");
  say(t.ok === t.n, `word rules against GameController.WordRuleFail: ${t.ok}/${t.n}`, t.bad);
  const q = tally(), show = (x) => `${x.kind}:${x.target}:${x.letter || "-"}:${x.word || "-"}:${x.rewardStat}`, minors = (st) => (st.minors.length ? st.minors.map(show).join(" ") : "-");
  let nLevels = 0, nClaims = 0, hidden = 0, held = 0, seen = null;
  for (const r of rows("sim_quests.tsv")) {
    const [level, tier, supply, major, order, first] = r, claims = r.slice(6, -1);
    let st = S.levelQuests({ levelWord: level, difficulty: +tier, mods: modsFor(level), mapSupply: +supply });
    nLevels++; hidden += st.minors.filter((x) => x.word).length; if (st.major && S.QUEST.hold[st.major.kind]) held++;
    q.hit((st.major ? show(st.major) : "-") === major && st.order.join(",") === order && minors(st) === first, () => `${level} (tier ${tier}, supply ${supply}): ${st.major ? show(st.major) : "-"} | ${st.order} | ${minors(st)} for ${major} | ${order} | ${first}`);
    // with the map unknown, the major quest is either one of the listed "hold" quests or the quest given for an empty map
    const open = S.levelQuests({ levelWord: level, difficulty: +tier, mods: modsFor(level) }), empty = S.levelQuests({ levelWord: level, difficulty: +tier, mods: modsFor(level), mapSupply: 0 });
    q.hit((open.major ? show(open.major) : "-") === (empty.major ? show(empty.major) : "-") && (!st.major || !S.QUEST.hold[st.major.kind] || open.majorIf.some((x) => x.kind === st.major.kind && x.target === st.major.target)), () => `${level}: conditional major quest`);
    for (const c of claims) {
      const [slot, after] = c.split(">");
      st = S.claimMinorQuest(st, +slot); nClaims++; hidden += st.minors.slice(-1).filter((x) => x.word).length;
      q.hit(minors(st) === after, () => `${level} after claim ${nClaims}: ${minors(st)} for ${after}`);
    }
    if (level === "achalasia") seen = S.levelQuests({ levelWord: level, difficulty: +tier, mods: modsFor(level) });
  }
  say(q.ok === q.n, `major quest, minor order, first two minors and each next minor with its word and reward: ${q.ok}/${q.n} (${nLevels} levels, ${nClaims} claims, ${hidden} named or hidden words, ${held} "hold a resource" majors)`, q.bad);
  const rw = tally();
  for (const [stat, vals] of Object.entries(simData.questMinorRewards)) vals.forEach((v, claimed) => rw.hit(S.minorRewardValue(stat, claimed) === v, () => `${stat} after ${claimed} claims: ${S.minorRewardValue(stat, claimed)} for ${v}`));
  say(rw.ok === rw.n, `minor quest rewards by number of earlier claims: ${rw.ok}/${rw.n}`, rw.bad);
  // A level seen in the running game (2026-12-31, ACHALASIA, Very Hard): its quest panel read
  // MAJOR QUEST 12 FOUR-LETTER WORDS, 2 TRIPLE-LETTER WORDS, MYSTERY WORD.
  say(!!seen && seen.major.kind === 8 && seen.major.target === 12 && seen.minors.map((x) => x.kind).join(",") === "17,28" && seen.minors[0].target === 2,
    `the quests of ACHALASIA as the running game showed them: ${seen ? [seen.major.name + " " + seen.major.target].concat(seen.minors.map((x) => x.name + (x.word ? " (" + x.word + ")" : ""))).join(", ") : "not in the sample"}`);
}
// ---- O
{
  // the numbers stepped from seed to seed against the real generator
  const st = tally(), spots = [0, 1, 2, 161803300, 161803398, 161803399, 1073741824, 2147483400];
  let x = 987654321;
  for (let i = 0; i < 60; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; spots.push(x >>> 1); }
  for (const v0 of spots) S.scanSeeds(v0, Math.min(2147483648, v0 + 250), (v, out) => {
    const r = new S.NetRandom(v === 2147483648 ? -2147483648 : v); let same = true;
    for (let k = 0; k < S.SEED_K; k++) if (r.next() !== out[k]) same = false;
    st.hit(same, () => `seed ${v}: stepped numbers differ from the generator's`);
  });
  console.log("O. Seed from the starting hand");
  say(st.ok === st.n, `first ${S.SEED_K} numbers of a seed, stepped from its neighbour: ${st.ok}/${st.n} seeds`, st.bad);
  const t = tally(); let extra = 0, plain = 0, ruled = 0, sample = null;
  const hands = rows("sim_hands.tsv").filter((r) => +r[1] < 7);
  for (let n = 0; n < hands.length && t.n < 70; n += 97) {
    const [word, , draft, bonus, , mods, tiles] = hands[n];
    let v = (+draft ^ S.SALT.hand) | 0; v = v === -2147483648 ? 2147483647 : Math.abs(v);
    const from = Math.max(0, v - 120000), to = Math.min(2147483648, v + 120000);
    const r = S.findDraftSeeds({ hand: tiles, mods: modsOf(mods), rackBonus: +bonus, from, to });
    if (mods === "-") { plain++; if (!sample && +bonus === 0) sample = { tiles, draft: +draft }; } else ruled++;
    extra += r.streams.length - 1;
    t.hit(r.streams.includes(v) && r.seeds.includes(+draft), () => `${word} ${tiles} (${mods}): seed ${draft} not found near stream ${v}; found ${r.streams}`);
  }
  say(t.ok === t.n, `the true seed found from its hand in a window of 240,000 seeds around it: ${t.ok}/${t.n} hands (${plain} under plain rules, ${ruled} under tile rules; ${extra} other seeds matched)`, t.bad);
  if (process.argv.includes("--full") && sample) {
    const t0 = Date.now(), r = S.findDraftSeeds({ hand: sample.tiles });
    say(r.seeds.includes(sample.draft), `all 2^31 seeds searched for the hand ${sample.tiles} in ${((Date.now() - t0) / 1000).toFixed(0)} s on one core: ${r.streams.length} stream seed(s), ${r.seeds.length} candidate attempt seeds, the true one among them`);
  }
}
// ---- P. Metaword gains: MetaWords.MakeSource run by the game's own code, with and without the ELOQUENT talent
{
  const t = tally(); let n = 0, skipped = 0, none = 0, withMult = 0; const kinds = {};
  const parse = (txt, op) => (txt === "-" ? [] : txt.split(" ").map((x) => { const k = x.lastIndexOf(":"); return [x.slice(0, k), op, S.bitsToFloat(x.slice(k + 1))]; }));
  // a gain close to the size the game drops can fall on either side of the cut once the page's rounded word data is used
  const small = (e) => (e[1] === "mult" ? Math.abs(e[2] - 1) < 0.012 : Math.abs(e[2]) < 0.012);
  let hahas = "";
  for (const [word, kind, eloquent, adds, mults, specials] of rows("sim_meta.tsv")) {
    const i = db.index.get(word);
    if (i === undefined) { skipped++; continue; }
    const r = E.record(db, i), want = parse(adds, "add").concat(parse(mults, "mult"), parse(specials, "special"));
    const got = E.metaGain(r, meta.base, eloquent === "1" ? 0.625 : 0.5);
    const key = (e) => e[0] + "/" + e[1], G = new Map(got.map((e) => [key(e), e])), Wm = new Map(want.map((e) => [key(e), e]));
    let ok = true;
    for (const e of want) { const g = G.get(key(e)); if (!g) { if (!small(e)) ok = false; } else if (Math.abs(g[2] - e[2]) > Math.max(0.006, 1e-3 * Math.abs(e[2]))) ok = false; }
    for (const e of got) if (!Wm.has(key(e)) && !small(e)) ok = false;
    t.hit(ok, () => `${word} (${kind}${eloquent === "1" ? ", talent" : ""}): page ${JSON.stringify(got)} game ${JSON.stringify(want)}`);
    if (eloquent === "0") { n++; kinds[kind] = (kinds[kind] || 0) + 1; if (!want.length) none++; if (mults !== "-") withMult++; }
    if (word === "hahas" && eloquent === "1") hahas = got.map((e) => `+${Math.round(e[2] * 100) / 100} ${e[0]}`).join(", ");
  }
  console.log("P. Metaword gains");
  say(t.ok === t.n && n > 5000, `what a row gains from its word, at one half and with the talent: ${t.ok}/${t.n} (${n} words: ${Object.entries(kinds).map(([k, v]) => v + " " + k.toLowerCase()).join(", ")}; ${withMult} with a multiplier, ${none} that give nothing; ${skipped / 2} not in the page's list)`, t.bad);
  say(hahas === "+3 range, +45.16 slow", `HAHAS with the talent, as a running game showed it: ${hahas}`);
}
console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
