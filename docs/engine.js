/* Babbletiles engine: word data, rack matching, level rules and stat math.
 * No DOM. Runs in the browser (window.BabbleEngine) and in Node (module.exports) for tests.
 * Rule semantics follow the game's own code; tools/test_engine.js checks them against answers
 * dumped from the installed game. */
(function (root) {
  "use strict";

  const PTS = [1, 3, 3, 2, 1, 4, 2, 4, 1, 8, 5, 1, 3, 1, 1, 3, 10, 1, 1, 1, 1, 4, 4, 8, 4, 10];
  const KIND = { T: 0, H: 1, Q: 2, A: 3 };
  const KIND_NAME = ["tower", "harvester", "modifier (adjective)", "modifier (verb)"];
  const LENGTH_WEIGHT = 1.5;      // LevelMods.LengthWeight
  const BUDGET_COEF = 1.05;       // budget = 1.05 x letter points x length
  const DISPLAY_WAVES = [5, 7, 8, 10, 12, 13, 14, 16]; // WaveManager.DisplayWaveOf(total waves) per tier
  const BASE_RANGE = 5.32, RANGE_EXP = 0.49, APS_EXP = 0.78, APS_CAP = 10;

  // Filterable stats, in display order. Index = bit in db.smask.
  const STATS = [
    ["damage", "Damage"], ["attack_speed", "Attack Speed"], ["range", "Range"], ["toughness", "HP"], ["armor", "Armor"],
    ["crit", "Crit"], ["splash", "Splash"], ["pierce", "Pierce"], ["chain", "Chain"], ["multishot", "Multishot"],
    ["slow", "Slow"], ["stun", "Stun"], ["knockback", "Knockback"], ["poison", "Poison"], ["armor_shred", "Shred"],
    ["heal_aura", "Heal Aura"], ["dmg_buff_aura", "Damage Aura"], ["firerate_buff_aura", "Atk Spd Aura"],
    ["armor_buff_aura", "Armor Aura"], ["slow_aura", "Slow Aura"], ["burn_aura", "Burn Aura"], ["curse", "Curse"],
    ["harvest_amount", "Harvest Amount"], ["harvest_speed", "Harvest Speed"], ["harvest_aura", "Harvest Aura"],
    ["multi_harvest", "Multi Harvest"],
  ];
  const STAT_KEYS = STATS.map((s) => s[0]);
  const STAT_LABEL = Object.fromEntries(STATS);
  const BIT = Object.fromEntries(STAT_KEYS.map((k, i) => [k, 1 << i]));
  const RES_BIT = { w: 1, o: 2, c: 4 };
  const RES_NAME = { w: "wood", o: "ore", c: "crystal" };
  // What a plain-stat modifier is measured against when sorting ("on a plain building").
  const PLAIN_BASE = { damage: 15, attack_speed: 2, range: BASE_RANGE, toughness: 100, armor: 1, harvest_amount: 2 };
  const CC = BIT.stun | BIT.knockback | BIT.slow | BIT.slow_aura;
  const DOT = BIT.poison | BIT.burn_aura;

  // Secret classes: [name, who (T tower, H harvester, B both), [[stat, minimum]], effect]. harvest_interval is a maximum.
  const CLASSES = [
    ["Shady Doctor", "T", [["poison", 30], ["heal_aura", 3]], "Enemies it poisons heal towers in its aura for 0.25% of poison damage (max 40 HP/s)."],
    ["Purgatory", "B", [["burn_aura", 3], ["heal_aura", 3]], "Enemies inside its burn or heal aura cannot heal."],
    ["Thorns", "B", [["armor", 10], ["toughness", 500]], "Each hit it takes deals 10 damage back to the attacker."],
    ["Artillery", "T", [["range", 14], ["splash", 5]], "Up to 100% more damage the farther away the target is."],
    ["Chain Lightning", "T", [["crit", 175], ["chain", 3]], "Chained hits deal full damage instead of 10% less each bounce."],
    ["Shatter", "T", [["stun", 25], ["knockback", 5]], "Deals 250% extra damage to slowed enemies."],
    ["Dizzy", "T", [["multishot", 4], ["slow", 125]], "Enemies hit wander and stop attacking for 0.75 s (minibosses and bosses immune)."],
    ["Aurabot", "B", [["dmg_buff_aura", 4], ["firerate_buff_aura", 4]], "All auras on this building reach 66% farther."],
    ["Sniper", "T", [["armor_shred", 10], ["pierce", 4]], "Deals 100% extra damage to elites, minibosses and bosses."],
    ["Specialist", "T", [["chain", 2], ["multishot", 2], ["splash", 2]], "Up to 100% faster attacks, by number of living enemies (max at 40)."],
    ["Immortal", "B", [["heal_aura", 3], ["armor", 8], ["toughness", 300]], "Takes 66% less damage from minibosses and bosses."],
    ["Clapback", "T", [["knockback", 5], ["toughness", 400]], "First time each wave it drops to 50% HP, knocks back nearby non-boss enemies."],
    ["Ramping Toxicity", "T", [["attack_speed", 4], ["poison", 30]], "Each attack adds 0.5 poison until the wave ends."],
    ["Freezerburn", "T", [["burn_aura", 3], ["slow_aura", 3]], "Its burn aura deals 200% more damage to slowed enemies."],
    ["Main Tank", "B", [["burn_aura", 3], ["toughness", 450]], "Takes 80% of the damage dealt to other buildings inside its burn aura."],
    ["Shredder", "T", [["armor_shred", 25]], "Its shred can push enemy armor below zero."],
    ["Support", "B", [["heal_aura", 5], ["armor_buff_aura", 5]], "Stops attacking or harvesting; heal and armor auras up to 150% stronger."],
    ["Heavy Armor", "B", [["armor", 10], ["armor_buff_aura", 5]], "Up to 150% more max HP, by total armor (max at 50 armor)."],
    ["Speculator", "H", [["crit", 135], ["harvest_amount", 7]], "Harvests can crit for bonus resources."],
    ["Weightlifter", "H", [["armor", 10], ["harvest_interval", 1]], "Each harvest gives it +2 armor for the rest of the wave."],
  ];

  // Quests that depend on the word made (Quests.OnWordFormed). Index = bit in db.qmask.
  // [key, chip label, what the word must be]
  const QUESTS = [
    ["len3", "3 letters", "exactly 3 letters"], ["len4", "4 letters", "exactly 4 letters"], ["len5", "5 letters", "exactly 5 letters"],
    ["len6", "6 letters", "exactly 6 letters"], ["len7", "7 letters", "exactly 7 letters"],
    ["w7p", "7+ letters", "7 or more letters"], ["w8p", "8+ letters", "8 or more letters"], ["w12p", "12+ letters", "12 or more letters"],
    ["triple", "Triple letter", "the same letter 3 or more times"], ["quad", "Quadruple letter", "the same letter 4 or more times"],
    ["pairs", "Double pair", "two different letters, each used twice or more"], ["pts", "High points", "letter points at or above the quest's number"],
    ["yonly", "Y only vowel", "no A, E, I, O or U, and at least one Y"], ["vowelheavy", "Vowel-heavy", "6 or more letters with at most two consonants (Y is not counted as one)"],
    ["bookend", "Bookended", "the same first and last letter"], ["palin", "Palindrome", "reads the same backwards"],
    ["goal", "Goal word", "one of the 8-letter words a quest can name"], ["mystery", "Mystery word", "a 4- or 5-letter word a definition quest can ask for"],
    ["cursed", "Cursed word", "a cursed word"], ["class", "Has a class", "a tower or harvester that meets a secret class with its own stats"],
  ];
  const QUEST_KEYS = QUESTS.map((q) => q[0]);
  const QUEST_LABEL = Object.fromEntries(QUESTS.map((q) => [q[0], q[1]]));
  const QBIT = Object.fromEntries(QUEST_KEYS.map((k, i) => [k, 1 << i]));
  const ADJ_BIT = 1 << 24;        // two of the same letter side by side: a pattern, not a quest
  const scratch = new Uint8Array(26);

  const isVowel5 = (c) => c === "a" || c === "e" || c === "i" || c === "o" || c === "u";
  const scrabble = (w) => { let s = 0; for (let i = 0; i < w.length; i++) s += PTS[w.charCodeAt(i) - 97] || 0; return s; };
  const levelScore = (w) => scrabble(w) + LENGTH_WEIGHT * w.length;
  const cleanWord = (s) => String(s || "").toLowerCase().replace(/[^a-z]/g, "");

  // ------------------------------------------------------------------------------------------
  // Quests
  // ------------------------------------------------------------------------------------------
  /** Quest tests a word passes, as bits (QBIT), plus ADJ_BIT. qm = meta.quests with goalSet and mysterySet.
   *  Mirrors Quests.OnWordFormed: a repeat is counted anywhere in the word; Y is neither a vowel nor
   *  a consonant for the vowel-heavy test. The cursed and class bits come from the word's data. */
  function questBitsOf(w, qm) {
    const L = w.length; let q = 0, p = 0;
    if (L >= 7) q |= QBIT.w7p;
    if (L >= 8) q |= QBIT.w8p;
    if (L >= 12) q |= QBIT.w12p;
    if (L >= 3 && L <= 7) q |= QBIT.len3 << (L - 3);
    scratch.fill(0);
    let maxRep = 0, pairs = 0, cons = 0, vow = 0, adj = false;
    for (let i = 0; i < L; i++) {
      const c = w.charCodeAt(i) - 97;
      if (c < 0 || c > 25) continue;
      p += PTS[c];
      const n = ++scratch[c];
      if (n > maxRep) maxRep = n;
      if (n === 2) pairs++;
      if (c === 0 || c === 4 || c === 8 || c === 14 || c === 20) vow++; else if (c !== 24) cons++;
      if (i && w.charCodeAt(i - 1) - 97 === c) adj = true;
    }
    if (maxRep >= 3) q |= QBIT.triple;
    if (maxRep >= 4) q |= QBIT.quad;
    if (pairs >= 2) q |= QBIT.pairs;
    if (p >= ((qm && qm.pointsWord) || 14)) q |= QBIT.pts;
    if (!vow && scratch[24]) q |= QBIT.yonly;
    if (L >= 6 && cons <= 2) q |= QBIT.vowelheavy;
    if (L && w.charCodeAt(0) === w.charCodeAt(L - 1)) q |= QBIT.bookend;
    if (L >= 3) { let a = 0, b = L - 1; while (a < b && w.charCodeAt(a) === w.charCodeAt(b)) { a++; b--; } if (a >= b) q |= QBIT.palin; }
    if (qm) { if (qm.goalSet.has(w)) q |= QBIT.goal; if (qm.mysterySet.has(w)) q |= QBIT.mystery; }
    if (adj) q |= ADJ_BIT;
    return q;
  }
  /** The class test needs every building's classes, so it is filled in on first use. No word reaches the
   *  triple-class quest's three classes alone; modifiers supply the rest, so one class or more is what is marked. */
  function ensureClassBits(db) {
    if (db.classN) return;
    db.classN = new Uint8Array(db.n);
    for (let i = 0; i < db.n; i++) if (db.kind[i] < 2 && db.tok[i]) {
      const c = record(db, i).classes.length;
      if (c) { db.classN[i] = c; db.qmask[i] |= QBIT.class; }
    }
  }
  /** Quest keys ("w7p", "palin", ..., "letter:x" for a use-this-letter quest, "word:xyz" for a quest that names
   *  one word) -> a selection for search(). */
  function questSel(keys, db) {
    const sel = { mask: 0, letters: [], words: [], n: 0 };
    for (const k of keys || []) {
      if (QBIT[k]) { sel.mask |= QBIT[k]; sel.n++; }
      else if (/^letter:[a-z]$/.test(k)) { sel.letters.push(k.charCodeAt(7) - 97); sel.n++; }
      else if (/^word:[a-z]+$/.test(k)) { const i = db ? db.index.get(k.slice(5)) : undefined; sel.words.push(i === undefined ? -1 : i); sel.n++; }
    }
    return sel;
  }
  /** How far one word moves the selected quests: one per quest test passed, plus one per copy of a quest
   *  letter. With the class test selected, a second class on the same building counts as one more. */
  function questProgress(db, i, sel) {
    let x = db.qmask[i] & sel.mask, c = 0;
    while (x) { x &= x - 1; c++; }
    for (const l of sel.letters) c += db.counts[i * 26 + l];
    if (sel.words.length && sel.words.includes(i)) c++;
    if ((sel.mask & QBIT.class) && db.classN && db.classN[i] > 1) c += db.classN[i] - 1;
    return c;
  }
  /** A word's standing against quests listed most wanted first: quest k adds 2^(n-1-k) when the word moves it. */
  function questRank(db, i, keys) {
    const n = Math.min(keys.length, 30); let r = 0;
    for (let k = 0; k < n; k++) {
      const key = keys[k];
      const hit = QBIT[key] ? db.qmask[i] & QBIT[key] : /^letter:[a-z]$/.test(key) ? db.counts[i * 26 + key.charCodeAt(7) - 97] : key === "word:" + db.words[i];
      if (hit) r += Math.pow(2, n - 1 - k);
    }
    return r;
  }
  /** Quest keys a word counts toward (every word-based quest, not only the selected ones). */
  function questsOf(db, i) {
    ensureClassBits(db);
    return QUEST_KEYS.filter((k) => db.qmask[i] & QBIT[k]);
  }

  // ------------------------------------------------------------------------------------------
  // Loading
  // ------------------------------------------------------------------------------------------
  /** words.txt -> column store. meta is data/meta.json. */
  function parseWords(text, meta) {
    const lines = text.split("\n");
    if (!lines[lines.length - 1]) lines.pop();
    const n = lines.length;
    const db = {
      n, meta, words: new Array(n), tok: new Array(n), kind: new Uint8Array(n), isLevel: new Uint8Array(n),
      len: new Uint8Array(n), pts: new Uint8Array(n), tier: new Uint8Array(n), mask: new Int32Array(n),
      counts: new Uint8Array(n * 26), smask: new Int32Array(n), res: new Uint8Array(n), levelLine: new Int32Array(n),
      dmg: new Float32Array(n), rng: new Float32Array(n), ivl: new Float32Array(n), hp: new Float32Array(n),
      arm: new Float32Array(n), amt: new Float32Array(n), index: new Map(), cols: new Map(), nLevels: 0,
      qmask: new Int32Array(n), classN: null,
    };
    const qm = meta.quests || null;
    if (qm && !qm.goalSet) { qm.goalSet = new Set(qm.goalWords); qm.mysterySet = new Set(qm.mysteryWords.split(" ")); }
    const specialKey = meta.specials, deltaKey = meta.deltas, bT = meta.base.T, bH = meta.base.H;
    const mins = meta.tiers.map((t) => t.min);
    let lv = 0;
    for (let i = 0; i < n; i++) {
      const line = lines[i], sp = line.indexOf(" ");
      const w = line.slice(0, sp), kc = line.charAt(sp + 1), rest = line.length > sp + 3 ? line.slice(sp + 3) : "";
      const k = KIND[kc.toUpperCase()];
      db.words[i] = w; db.tok[i] = rest; db.kind[i] = k; db.index.set(w, i);
      const L = w.length; db.len[i] = L;
      let p = 0, m = 0;
      for (let j = 0; j < L; j++) { const c = w.charCodeAt(j) - 97; p += PTS[c]; m |= 1 << c; db.counts[i * 26 + c]++; }
      db.pts[i] = p; db.mask[i] = m;
      const sc = p + LENGTH_WEIGHT * L; let t = 0;
      while (t + 1 < mins.length && sc >= mins[t + 1]) t++;
      db.tier[i] = t;
      const level = kc === "T" || kc === "H";
      db.isLevel[i] = level ? 1 : 0; db.levelLine[i] = level ? lv++ : -1;
      let sm = 0;
      if (k === 0) { db.dmg[i] = bT.d; db.rng[i] = bT.r; db.ivl[i] = bT.i; db.hp[i] = bT.h; db.arm[i] = bT.a; }
      else if (k === 1) { db.amt[i] = bH.m; db.rng[i] = bH.r; db.ivl[i] = bH.i; db.hp[i] = bH.h; db.arm[i] = bH.a; }
      if (rest) {
        const toks = rest.split(" ");
        for (let j = 0; j < toks.length; j++) {
          const tk = toks[j], c = tk.charAt(0);
          if (c <= "Z") { sm |= BIT[specialKey[c]]; continue; }           // special (granted)
          if (k >= 2) { sm |= BIT[deltaKey[c]]; continue; }               // modifier on a plain stat
          if (c === "t") { let r = 0; for (let q = 1; q < tk.length; q++) r |= RES_BIT[tk.charAt(q)]; db.res[i] = r; continue; }
          const v = +tk.slice(1);
          if (c === "d") db.dmg[i] = v; else if (c === "r") db.rng[i] = v; else if (c === "i") db.ivl[i] = v;
          else if (c === "h") db.hp[i] = v; else if (c === "a") db.arm[i] = v; else if (c === "m") db.amt[i] = v;
        }
      }
      if (k === 0) {
        if (db.dmg[i] > bT.d + 0.005) sm |= BIT.damage;
        if (db.ivl[i] < bT.i - 0.0005) sm |= BIT.attack_speed;
        if (db.rng[i] > bT.r + 0.005) sm |= BIT.range;
        if (db.hp[i] > bT.h + 0.05) sm |= BIT.toughness;
        if (db.arm[i] > bT.a + 0.005) sm |= BIT.armor;
      } else if (k === 1) {
        if (db.amt[i] > bH.m + 0.005) sm |= BIT.harvest_amount;
        if (db.ivl[i] < bH.i - 0.0005) sm |= BIT.harvest_speed;
        if (db.rng[i] > bH.r + 0.005) sm |= BIT.range;
        if (db.hp[i] > bH.h + 0.05) sm |= BIT.toughness;
        if (db.arm[i] > bH.a + 0.005) sm |= BIT.armor;
      }
      db.smask[i] = sm;
      db.qmask[i] = questBitsOf(w, qm) | (sm & BIT.curse ? QBIT.cursed : 0);
    }
    db.nLevels = lv;
    return db;
  }

  /** levels.txt -> accessor. Line k belongs to the k-th level word of words.txt. */
  function parseLevels(text, db) {
    const lines = text.split("\n");
    if (!lines[lines.length - 1]) lines.pop();
    if (lines.length !== db.nLevels) throw new Error("Level data does not match word data");
    return { lines };
  }

  // ------------------------------------------------------------------------------------------
  // Stats
  // ------------------------------------------------------------------------------------------
  const critChance = (c) => 0.1 + 0.4 * Math.min(1, Math.max(0, c / 1000));
  const critMult = (c) => 1 + (0.1 + (7 * c) / 1000) / critChance(c);
  const attackSpeedOf = (interval) => 2 + (1 / interval - 1);
  const apsOf = (attackSpeed) => Math.min(APS_CAP, Math.pow(Math.max(0.01, attackSpeed) / 2, APS_EXP));
  const reachOf = (range) => (range <= BASE_RANGE ? range : BASE_RANGE * Math.pow(range / BASE_RANGE, RANGE_EXP));
  /** Seconds per harvest of wood: travel + cooldown (Harvester stats, community guide for build 256). */
  const harvestCycle = (interval) => Math.max(0.25, interval) + 0.85 + 1.65 * Math.sqrt(Math.min(1, interval / 3.2));
  const slowPct = (s) => (s <= 40 ? s / 100 : Math.min(0.8, 0.8 - 0.4 * (1 - Math.pow((Math.min(s, 300) - 40) / 260, 2)))) * 100;

  function tokens(db, i) {
    const specials = [], deltas = [], rest = db.tok[i];
    if (!rest) return { specials, deltas };
    const k = db.kind[i], sk = db.meta.specials, dk = db.meta.deltas;
    for (const tk of rest.split(" ")) {
      const c = tk.charAt(0);
      if (c <= "Z") specials.push([sk[c], +tk.slice(1)]);
      else if (k >= 2) deltas.push([dk[c], tk.charAt(1) === "*" ? "mult" : "add", +tk.slice(2)]);
    }
    return { specials, deltas };
  }

  /** Everything about one word, for display. */
  function record(db, i) {
    const k = db.kind[i], w = db.words[i], { specials, deltas } = tokens(db, i);
    const r = {
      i, word: w, kind: "THQA"[k], kindName: KIND_NAME[k], length: w.length, points: db.pts[i],
      score: db.pts[i] + LENGTH_WEIGHT * w.length, budget: BUDGET_COEF * db.pts[i] * w.length, tier: db.tier[i],
      isLevel: !!db.isLevel[i], specials, deltas, cursed: specials.some((s) => s[0] === "curse"),
    };
    const sp = Object.fromEntries(specials);
    if (k === 0) {
      r.damage = db.dmg[i]; r.range = db.rng[i]; r.interval = db.ivl[i]; r.health = db.hp[i]; r.armor = db.arm[i];
      r.attackSpeed = attackSpeedOf(r.interval); r.aps = apsOf(r.attackSpeed); r.reach = reachOf(r.range);
      r.dps = r.damage * r.aps * (1.1 + 0.007 * Math.min(1000, sp.crit || 0));
    } else if (k === 1) {
      r.amount = db.amt[i]; r.interval = db.ivl[i]; r.range = db.rng[i]; r.health = db.hp[i]; r.armor = db.arm[i];
      r.resources = ["w", "o", "c"].filter((c) => db.res[i] & RES_BIT[c]).map((c) => RES_NAME[c]);
      r.rate = (Math.round(r.amount) / harvestCycle(r.interval)) * 60;
    }
    if (k < 2) r.classes = classesOf(r, sp);
    return r;
  }

  function classValue(r, sp, key) {
    if (key === "toughness") return r.health;
    if (key === "armor") return r.armor;
    if (key === "range") return r.range;
    if (key === "attack_speed") return r.attackSpeed || 0;
    if (key === "harvest_amount") return r.amount || 0;
    if (key === "harvest_interval") return r.interval;
    return sp[key] || 0;
  }
  /** Secret classes a building meets with its own stats (no mods, upgrades or relics). */
  function classesOf(r, sp) {
    const side = r.kind;
    return CLASSES.filter(([, who, reqs]) => (who === "B" || who === side) &&
      reqs.every(([key, need]) => (key === "harvest_interval" ? classValue(r, sp, key) <= need : classValue(r, sp, key) >= need - 1e-6)))
      .map((c) => c[0]);
  }

  // ---- What the game draws on a building that holds a secret class: ornaments behind its letter ("class regalia",
  // SuperTowerFX in the game's code). Their colours are those of the building's finish when the finish has a body
  // colour, and otherwise of each class. The finish rule below is the game's TowerFinish.ComputePreview, cut down
  // to the body colour: the special with the largest budget among the ones that colour a letter, or for a tower
  // with none, its strongest plain stat.
  const FINISH_COST = { damage: 2, attack_speed: 22, range: 6, toughness: 0.167, armor: 3, splash: 12, slow: 0.4, stun: 0.6, poison: 1.3, chain: 10, pierce: 10, crit: 0.25,
    armor_shred: 2, multishot: 13, knockback: 3, heal_aura: 5, armor_buff_aura: 5, slow_aura: 5, burn_aura: 5, dmg_buff_aura: 6, firerate_buff_aura: 6, harvest_aura: 6 };
  const BODY_KEYS = ["crit", "poison", "slow", "stun", "heal_aura", "armor_buff_aura", "slow_aura", "burn_aura", "dmg_buff_aura", "firerate_buff_aura", "harvest_aura"];
  const CLASS_KEY = { "Shady Doctor": "poison", Purgatory: "burn_aura", Thorns: "armor", Artillery: "range", "Chain Lightning": "crit", Shatter: "stun", Dizzy: "slow", Aurabot: "dmg_buff_aura",
    Sniper: "damage", Specialist: "attack_speed", Immortal: "heal_aura", Clapback: "armor_buff_aura", "Ramping Toxicity": "poison", Freezerburn: "slow_aura", "Main Tank": "burn_aura",
    Shredder: "armor", Support: "heal_aura", "Heavy Armor": "armor_buff_aura", Speculator: "crit", Weightlifter: "armor" };
  // The four colour stops of the game's regalia gradient for each colour key.
  const REGALIA = { damage: ["#FAFF4D", "#FF9711", "#A61A0B", "#E2074B"], attack_speed: ["#E3915A", "#D9232E", "#8D1755", "#CB1ACF"], range: ["#0044FF", "#00E0E0", "#008044", "#FFFFFF"],
    armor: ["#11111F", "#8CA0B8", "#5B7578", "#172619"], crit: ["#DBCA00", "#FFE030", "#FF4F00", "#CF2814"], poison: ["#00FF39", "#31C300", "#6C8B1E", "#082B02"],
    slow: ["#C6ECFF", "#20B7E9", "#21574B", "#284D21"], stun: ["#F99BFF", "#9A40FF", "#3E3CD1", "#254A4D"], heal_aura: ["#51CA25", "#7DDBC5", "#FFFFFF", "#5AB26F"],
    slow_aura: ["#7B8EE2", "#4FA8D8", "#338C82", "#00033C"], burn_aura: ["#FFCB7D", "#FF6952", "#A6355B", "#3F194D"], dmg_buff_aura: ["#A87227", "#FF7870", "#A64750", "#4B214D"],
    firerate_buff_aura: ["#FF3473", "#F45FD3", "#873E9F", "#1C2449"], armor_buff_aura: ["#E7BCFF", "#B5A6FF", "#6C7DA6", "#0042DD"], harvest_aura: ["#9BDF79", "#B9D54C", "#2B6A00", "#FFEE00"] };
  /** The colour key of a building's letter in the game, or "" when it keeps its plain colour. */
  function finishBody(r) {
    const sig = (b) => Math.max(0, Math.min(1, (b - 12.5) / 112.5));
    let key = "", best = 0;
    for (const [name, v] of r.specials || []) { const b = v * (FINISH_COST[name] || 1); if (v > 0 && BODY_KEYS.includes(name) && sig(b) > 0 && b > best) { best = b; key = name; } }
    if (key || r.kind !== "T") return key;
    const dev = [2 * (r.damage - 15), 22 * (1 / r.interval - 1), 6 * (r.range - BASE_RANGE), 0.167 * (r.health - 100), 3 * (r.armor - 1)].map((x) => Math.max(0, x));
    if (Math.max.apply(null, dev) < 12.5) return "";
    let top = 0;
    for (const [k, v] of [["damage", sig(dev[0])], ["attack_speed", sig(dev[1])], ["range", sig(dev[2])], ["armor", sig(dev[4])]]) if (v > top) { top = v; key = k; }
    return key;
  }
  /** The ornaments for a word's classes: [{ name, key, stops }], one for each class, or [] when it has none. */
  function regaliaOf(r) {
    if (!r.classes || !r.classes.length) return [];
    const body = finishBody(r);
    return r.classes.map((name) => { const key = body || CLASS_KEY[name]; return { name, key, stops: REGALIA[key] || REGALIA.damage }; });
  }

  /** Sortable number for a stat on every word (cached). Higher is better; NaN where it does not apply. */
  function column(db, key) {
    if (db.cols.has(key)) return db.cols.get(key);
    const n = db.n, out = new Float32Array(n).fill(NaN), sk = db.meta.specials, dk = db.meta.deltas;
    const bit = BIT[key] | 0;
    for (let i = 0; i < n; i++) {
      const k = db.kind[i];
      if (key === "budget") { out[i] = BUDGET_COEF * db.pts[i] * db.len[i]; continue; }
      if (key === "length") { out[i] = db.len[i]; continue; }
      if (key === "points") { out[i] = db.pts[i]; continue; }
      if (key === "score") { out[i] = db.pts[i] + LENGTH_WEIGHT * db.len[i]; continue; }
      if (key === "dps") { if (k === 0) out[i] = record(db, i).dps; continue; }
      if (key === "rate") { if (k === 1) out[i] = record(db, i).rate; continue; }
      if (k < 2) {
        if (key === "toughness") { out[i] = db.hp[i]; continue; }
        if (key === "armor") { out[i] = db.arm[i]; continue; }
        if (key === "range") { out[i] = db.rng[i]; continue; }
        if (k === 0 && key === "damage") { out[i] = db.dmg[i]; continue; }
        if (k === 0 && key === "attack_speed") { out[i] = attackSpeedOf(db.ivl[i]); continue; }
        if (k === 1 && key === "harvest_amount") { out[i] = db.amt[i]; continue; }
        if (k === 1 && key === "harvest_speed") { out[i] = 1 / db.ivl[i]; continue; }
      }
      if (!(db.smask[i] & bit) || !db.tok[i]) continue;
      for (const tk of db.tok[i].split(" ")) {
        const c = tk.charAt(0);
        if (c <= "Z") { if (sk[c] === key) out[i] = +tk.slice(1); }
        else if (k >= 2 && dk[c] === key) {
          const v = +tk.slice(2), mult = tk.charAt(1) === "*";
          if (key === "harvest_speed") out[i] = mult ? 1.5 * (v - 1) : 1.8 * v;   // share of interval removed, as a speed-up
          else out[i] = mult ? (v - 1) * PLAIN_BASE[key] : v;                       // bonus on a plain building
        }
      }
    }
    db.cols.set(key, out);
    return out;
  }

  // ------------------------------------------------------------------------------------------
  // Level rules
  // ------------------------------------------------------------------------------------------
  const NO_RULES = Object.freeze({});
  /** Level mods (objects with .text) or plain description strings -> rule flags. */
  /**
   * MetaWords.MakeSource: what every building in a row gains while the row's first letters spell this word.
   * strength is the share of the word's bonuses that is handed on: one half, or 0.625 with the ELOQUENT talent
   * (+25% meta-word effect). A tower or harvester word gives that share of what its stats add over a plain
   * building of its kind and of its specials; a modifier word gives it of what the modifier adds. A stat the word
   * does not raise is left out, as the game leaves it out.
   * Returns [[stat, "add" | "mult" | "special", value]] in the game's order.
   */
  function metaGain(r, base, strength) {
    const f = Math.fround, s = f(strength), adds = [], mults = [], specials = [];
    const add = (stat, v) => { v = f(v); if (!(v < 0.005)) { const e = adds.find((x) => x[0] === stat); if (e) e[2] = f(e[2] + v); else adds.push([stat, "add", v]); } };
    const special = (stat, v) => { v = f(v); if (!(v < 0.005)) { const e = specials.find((x) => x[0] === stat); if (e) e[2] = f(e[2] + v); else specials.push([stat, "special", v]); } };
    if (r.kind === "Q" || r.kind === "A") {
      for (const [stat, op, v] of r.deltas) {
        if (op === "add") add(stat, f(f(v) * s));
        else { const m = f(1 + f(f(f(v) - 1) * s)); if (!(m < 1.005)) { const e = mults.find((x) => x[0] === stat); if (e) e[2] = f(e[2] * m); else mults.push([stat, "mult", m]); } }
      }
      for (const [name, v] of r.specials) special(name, f(f(v) * s));
      return adds.concat(mults, specials);
    }
    if (r.kind === "T") {
      const B = base.T;
      add("damage", f(f(f(r.damage) - f(B.d)) * s));
      add("range", f(f(f(r.range) - f(B.r)) * s));
      add("attack_speed", f(f(f(1 / Math.max(0.01, f(r.interval))) - f(1 / Math.max(0.01, f(B.i)))) * s));
      add("toughness", f(f(f(r.health) - f(B.h)) * s));
      add("armor", f(f(f(r.armor) - f(B.a)) * s));
    } else {
      const B = base.H;
      add("harvest_amount", f(f(f(r.amount) - f(B.m)) * s));
      add("harvest_speed", f(f(f(f(f(B.i) / Math.max(0.01, f(r.interval))) - 1) / f(1.2)) * s));
      add("harvest_range", f(f(f(r.range) - f(B.r)) * s));
      add("toughness", f(f(f(r.health) - f(B.h)) * s));
      add("armor", f(f(f(r.armor) - f(B.a)) * s));
    }
    for (const [name, v] of r.specials) special(name, f(f(v) * s));
    return adds.concat(mults, specials);
  }

  function rulesFrom(descs) {
    const r = { tiles: [], immune: 0 };
    for (const d0 of descs || []) {
      const d = typeof d0 === "string" ? d0 : d0.text;
      let m;
      if ((m = /^Only words (\d+)\+ letters allowed/.exec(d))) r.minLen = +m[1];
      else if ((m = /^Words must total (\d+)\+ letter points/.exec(d))) r.minPts = +m[1];
      else if ((m = /^Words need a letter worth (\d+)\+ points/.exec(d))) { r.valN = 1; r.valMin = +m[1]; }
      else if ((m = /^Words need two letters worth (\d+)\+ points/.exec(d))) { r.valN = 2; r.valMin = +m[1]; }
      else if (/^Words must use the same letter twice/.test(d)) r.reqDouble = true;
      else if (/^Words cannot repeat a letter/.test(d)) r.noDouble = true;
      else if (/^Words must start with a vowel/.test(d)) r.startVowel = true;
      else if (/^Words must start with a consonant/.test(d)) r.startCons = true;
      else if (/^Words must end with a vowel/.test(d)) r.endVowel = true;
      else if (/^Words must end with a consonant/.test(d)) r.endCons = true;
      else if ((m = /^Every word you make must include the letter '(\w)'/.exec(d))) r.reqLetter = m[1].toLowerCase();
      else if (/^Towers must all start with different letters/.test(d)) r.uniqueTowerFirst = true;
      else if (/^Each new tower needs a unique word length/.test(d)) r.uniqueTowerLen = true;
      else if (/^Each new modifier needs a unique word length/.test(d)) r.uniqueModLen = true;
      else if (/^Your starting buildings must have the same letter twice in a row/.test(d)) r.sDouble = true;
      else if (/^Your starting buildings can't have more than one of the same letter/.test(d)) r.sUnique = true;
      else if ((m = /^Your starting buildings must be (\d+) letters or less/.exec(d))) r.sMaxLen = +m[1];
      else if (/^Your starting buildings must begin and end with the same letter/.test(d)) r.sSameEnds = true;
      else if ((m = /^Your starting buildings must start with the letter '(\w)'/.exec(d))) r.sFirst = m[1].toLowerCase();
      else if (/^Your starting buildings must start with a vowel/.test(d)) r.sVowel = true;
      else if ((m = /^You can only bring in (\d+) starting buildings/.exec(d))) r.loadoutLimit = +m[1];
      else if (/^Starting towers can only hold one mod/.test(d)) r.starterOneMod = true;
      else if (/^Enemies are immune to poison/.test(d)) r.immune |= DOT;
      else if (/^Enemies are immune to stun/.test(d)) r.immune |= CC;
      else if ((m = /^Your towers have (\d+) base damage/.exec(d))) r.baseDamage = +m[1];
      else if ((m = /^Your towers have (\d+) base range/.exec(d))) r.baseRange = +m[1];
      else if ((m = /^Your buildings have (\d+) base HP/.exec(d))) r.baseHp = +m[1];
      else if (/^(You never receive|Your rack never holds|Each wave only one vowel|\d+% of drawn tiles|A letter used)/.test(d)) r.tiles.push(d);
    }
    return r;
  }
  const hasWordRules = (r) => !!(r.minLen || r.minPts || r.valN || r.reqDouble || r.noDouble || r.startVowel || r.startCons ||
    r.endVowel || r.endCons || r.reqLetter);
  const hasStarterRules = (r) => !!(r.sDouble || r.sUnique || r.sMaxLen || r.sSameEnds || r.sFirst || r.sVowel);

  /** GameController.WordRuleFail, in the game's order of checks: why a spelled word is refused on a level, or "".
   *  Y counts as a vowel and as a consonant. A "double letter" is any letter used twice, adjacent or not. */
  function wordRuleFail(word, r) {
    const L = word.length, minLen = Math.max(3, r.minLen || 0);
    if (L < minLen) return `Words must be ${minLen}+ letters this level`;
    if (r.reqLetter && word.indexOf(r.reqLetter) < 0) return `Words must include the letter ${r.reqLetter.toUpperCase()}`;
    if (r.minPts && scrabble(word) < r.minPts) return `Words must total ${r.minPts}+ letter points`;
    if (r.valN) {
      let c = 0;
      for (let i = 0; i < L; i++) if (PTS[word.charCodeAt(i) - 97] >= r.valMin) c++;
      if (c < r.valN) return r.valN === 1 ? `Words need a letter worth ${r.valMin}+ points` : `Words need ${r.valN} letters worth ${r.valMin}+ points`;
    }
    if (r.reqDouble || r.noDouble) {
      let rep = false;
      for (let i = 1; i < L && !rep; i++) if (word.indexOf(word.charAt(i)) < i) rep = true;
      if (r.reqDouble && !rep) return "Words must use the same letter twice this level";
      if (r.noDouble && rep) return "Words cannot use the same letter twice this level";
    }
    const a = word.charAt(0), z = word.charAt(L - 1);
    if (r.startVowel && !(isVowel5(a) || a === "y")) return "Words must start with a vowel this level";
    if (r.startCons && isVowel5(a)) return "Words must start with a consonant this level";
    if (r.endVowel && !(isVowel5(z) || z === "y")) return "Words must end with a vowel this level";
    if (r.endCons && isVowel5(z)) return "Words must end with a consonant this level";
    return "";
  }

  /** LevelMods.StarterWordAllowed: may this collected word start in the loadout? Y is not a vowel here. */
  function starterAllowed(word, r) {
    const L = word.length;
    if (!L) return false;
    if (r.sSameEnds && word.charAt(0) !== word.charAt(L - 1)) return false;
    if (r.sVowel && !isVowel5(word.charAt(0))) return false;
    if (r.sFirst && word.charAt(0) !== r.sFirst) return false;
    if (r.sMaxLen > 0 && L > r.sMaxLen) return false;
    if (r.sDouble) { let ok = false; for (let i = 1; i < L && !ok; i++) ok = word.charAt(i) === word.charAt(i - 1); if (!ok) return false; }
    if (r.sUnique) for (let i = 0; i < L; i++) if (word.indexOf(word.charAt(i), i + 1) >= 0) return false;
    return true;
  }

  /** Rules that depend on what is already on the board. built = list of words made this level. */
  function builtFail(db, i, r, built) {
    if (!built || !built.length) return "";
    const k = db.kind[i], w = db.words[i];
    for (const b of built) {
      const j = db.index.get(b);
      if (j === undefined) continue;
      const kb = db.kind[j];
      if (k === 0 && kb === 0) {
        if (r.uniqueTowerFirst && b.charAt(0) === w.charAt(0)) return "Towers must all start with different letters";
        if (r.uniqueTowerLen && b.length === w.length) return "Each new tower needs a unique word length";
      }
      if (k >= 2 && kb >= 2 && r.uniqueModLen && b.length === w.length) return "Each new modifier needs a unique word length";
    }
    return "";
  }

  /** The level a word generates: tier, waves, faction, terrain and mods. levels may be null (mods unknown). */
  function levelOf(db, levels, i) {
    if (!db.isLevel[i]) return null;
    const meta = db.meta, t = db.tier[i];
    const out = {
      word: db.words[i], tier: t, tierName: meta.tiers[t].name, rank: t, points: db.pts[i],
      score: db.pts[i] + LENGTH_WEIGHT * db.len[i], waves: DISPLAY_WAVES[t], mods: null, faction: "", terrain: "",
    };
    if (levels) {
      const line = levels.lines[db.levelLine[i]];
      out.faction = meta.factions[+line.charAt(0)]; out.terrain = meta.terrains[+line.charAt(1)];
      out.mods = [];
      if (line.length > 2) for (const tk of line.slice(2).split(";")) {
        const c = tk.indexOf(":"), id = +(c < 0 ? tk : tk.slice(0, c)), params = c < 0 ? [] : tk.slice(c + 1).split(",");
        let p = 0;
        const text = meta.templates[id].replace(/'\?'|#/g, (m) => (m === "#" ? params[p++] : `'${params[p++]}'`));
        out.mods.push({ id, text, loadoutOnly: meta.loadoutOnly.includes(id) });
      }
    }
    return out;
  }

  // ------------------------------------------------------------------------------------------
  // Search
  // ------------------------------------------------------------------------------------------
  /** Letters and ? wildcards -> counts. */
  function rackOf(s) {
    const counts = new Uint8Array(26); let wild = 0, mask = 0, size = 0;
    for (const ch of String(s || "").toLowerCase()) {
      if (ch === "?" || ch === "*" || ch === "_") { wild++; size++; }
      else if (ch >= "a" && ch <= "z") { const c = ch.charCodeAt(0) - 97; counts[c]++; mask |= 1 << c; size++; }
    }
    return { counts, wild, mask, size };
  }
  function patternTest(raw) {
    const p = String(raw || "").toLowerCase().replace(/[^a-z?*]/g, "");
    return p;
  }

  /**
   * Find words. q:
   *   rack        string of letters (and ? for any letter); omit or "" to search every word
   *   kinds       string of kind letters to keep, e.g. "TH" (default all)
   *   stats       array of stat keys the word must have (all of them)
   *   statsBy     stat keys asked of one kind of word only: { T: [...], H: [...], M: [...] } for towers, harvesters
   *               and modifiers. A word must have all the keys listed for its own kind; the other kinds are unaffected
   *   res         string of resource letters; a harvester must gather at least one (towers and mods are unaffected)
   *   starts, ends, contains   plain letters
   *   minLen, maxLen
   *   rules       from rulesFrom(); word rules are applied when applyWordRules, starter rules when applyStarterRules
   *   built       words already made this level (for the unique-letter and unique-length rules)
   *   tiers       array of 8 booleans: keep words whose own level is in an allowed tier (loadout mode)
   *   levelsOnly  keep only words that are levels (towers and harvesters you can collect)
   *   useAll      keep only words that use every tile of the rack
   *   quests      array of quest keys (QUEST_KEYS, "letter:x" for a use-this-letter quest, "word:xyz" for a quest
   *               that names one word), most wanted first;
   *               a word is kept when it counts toward any of them, or toward every one when questAll is set.
   *               With questKeep === false no word is dropped: the quests only decide the order (sort "quests").
   *   adjacent    keep only words with two of the same letter side by side
   *   sort        stat key, "budget", "length", "points", "alpha", "dps", "rate" or "quests"; dir 1 ascending, -1 descending
   * Returns { ids: Int32Array (sorted), blocked: number hidden by level rules }.
   */
  /** Letters already placed, with a gap for each empty space between them: "b_th". A building on the map
      counts as its first letter, and a row of buildings that spells a word is a metaword. Space, ?, ., - and *
      are read as gaps; anything else that is not a letter is dropped. */
  function patternOf(s) {
    const text = String(s == null ? "" : s).toLowerCase().replace(/[ ?.*-]/g, "_").replace(/[^a-z_]/g, "").slice(0, 15);
    const code = new Int8Array(text.length), counts = new Uint8Array(26);
    let mask = 0, fixed = 0;
    for (let k = 0; k < text.length; k++) {
      const c = text.charCodeAt(k) - 97;
      code[k] = c >= 0 && c < 26 ? c : -1;
      if (code[k] >= 0) { mask |= 1 << c; counts[c]++; fixed++; }
    }
    return { text, len: text.length, fixed, mask, counts, code };
  }
  /** Room beside the placed letters, as a count of spaces: true is none, a number is that many, anything else is no limit. */
  const roomOf = (v) => (v === true ? 0 : typeof v === "number" && v >= 0 ? v : 99);
  /** Where the placed letters sit in a word: the first offset at which every placed letter lines up, or -1.
      atStart says how much can be added before the first placed space and atEnd how much after the last:
      true for nothing, a number for at most that many spaces, false for any amount. */
  function fitPattern(word, pat, atStart, atEnd) {
    const L = word.length, P = pat.len;
    if (L < P) return -1;
    const lo = Math.max(0, L - P - roomOf(atEnd)), hi = Math.min(L - P, roomOf(atStart));
    for (let p = lo; p <= hi; p++) {
      let ok = true;
      for (let j = 0; j < P; j++) { const c = pat.code[j]; if (c >= 0 && word.charCodeAt(p + j) - 97 !== c) { ok = false; break; } }
      if (ok) return p;
    }
    return -1;
  }
  /** How a word takes the placed letters: { at, reversed } or null. With mirror, a row may also be read
      backwards (the MIRRORED relic), so the word may fit the pattern written right to left. */
  function fitWord(word, pat, atStart, atEnd, mirror) {
    let at = fitPattern(word, pat, atStart, atEnd);
    if (at >= 0) return { at, reversed: false };
    if (!mirror) return null;
    if (!pat.back) pat.back = patternOf([...pat.text].reverse().join(""));
    at = fitPattern(word, pat.back, atEnd, atStart);
    return at >= 0 ? { at, reversed: true } : null;
  }

  function search(db, q) {
    const n = db.n, rack = q.rack ? rackOf(q.rack) : null;
    const pat = q.pattern && typeof q.pattern === "object" ? q.pattern : q.pattern ? patternOf(q.pattern) : null;
    const kinds = q.kinds == null ? 15 : [...q.kinds].reduce((m, c) => m | (1 << KIND[c]), 0);
    let need = 0; for (const s of q.stats || []) need |= BIT[s] | 0;
    const maskOf = (keys) => { let m = 0; for (const s of keys || []) m |= BIT[s] | 0; return m; };
    const by = q.statsBy, needBy = by ? [maskOf(by.T), maskOf(by.H), maskOf(by.M), maskOf(by.M)] : null;
    let res = 0; for (const c of q.res || "") res |= RES_BIT[c] | 0;
    const starts = patternTest(q.starts), ends = patternTest(q.ends), contains = patternTest(q.contains);
    const minLen = Math.max(q.minLen || 0, 3), maxLen = Math.min(q.maxLen || 15, rack ? rack.size : 15);
    const rules = q.rules || NO_RULES, wr = q.applyWordRules && hasWordRules(rules), sr = q.applyStarterRules && hasStarterRules(rules);
    const br = q.applyWordRules && q.built && q.built.length && (rules.uniqueTowerFirst || rules.uniqueTowerLen || rules.uniqueModLen);
    const tiers = q.tiers || null;
    const qs = q.quests && q.quests.length ? questSel(q.quests, db) : null, qAll = !!q.questAll, adjacent = !!q.adjacent, keepQ = q.questKeep !== false;
    if (qs && (qs.mask & QBIT.class)) ensureClassBits(db);
    const out = new Int32Array(n); let m = 0, blocked = 0;
    const counts = db.counts, rc = rack && rack.counts, wild = rack ? rack.wild : 0, notRack = rack ? ~rack.mask : 0;
    for (let i = 0; i < n; i++) {
      const L = db.len[i];
      if (L < minLen || L > maxLen) continue;
      if (!((kinds >> db.kind[i]) & 1)) continue;
      if (rack) {
        if (q.useAll && L !== rack.size) continue;
        if (!wild && (db.mask[i] & notRack)) continue;
        let miss = 0; const o = i * 26;
        for (let c = 0; c < 26; c++) { const d = counts[o + c] - rc[c]; if (d > 0 && (miss += d) > wild) break; }
        if (miss > wild) continue;
      }
      if (pat) {
        // The placed letters must line up somewhere in the word, and the word must add at least one letter.
        if (L <= pat.fixed || (db.mask[i] & pat.mask) !== pat.mask) continue;
        if (!fitWord(db.words[i], pat, q.patStart, q.patEnd, q.patMirror)) continue;
      }
      if (need && (db.smask[i] & need) !== need) continue;
      if (needBy) { const nk = needBy[db.kind[i]]; if (nk && (db.smask[i] & nk) !== nk) continue; }
      if (res && db.kind[i] === 1 && !(db.res[i] & res)) continue;
      if (q.levelsOnly && !db.isLevel[i]) continue;
      if (tiers && !tiers[db.tier[i]]) continue;
      if (adjacent && !(db.qmask[i] & ADJ_BIT)) continue;
      if (qs && qs.n && keepQ) {
        const hit = db.qmask[i] & qs.mask, o = i * 26;
        if (qAll) {
          if (hit !== qs.mask) continue;
          let all = true; for (const l of qs.letters) if (!counts[o + l]) { all = false; break; }
          for (const wi of qs.words) if (wi !== i) all = false;
          if (!all) continue;
        } else if (!hit) {
          let any = qs.words.length > 0 && qs.words.includes(i);
          if (!any) for (const l of qs.letters) if (counts[o + l]) { any = true; break; }
          if (!any) continue;
        }
      }
      const w = db.words[i];
      if (starts && !w.startsWith(starts)) continue;
      if (ends && !w.endsWith(ends)) continue;
      if (contains && w.indexOf(contains) < 0) continue;
      if (wr && wordRuleFail(w, rules)) { blocked++; continue; }
      if (br && builtFail(db, i, rules, q.built)) { blocked++; continue; }
      if (sr && !starterAllowed(w, rules)) { blocked++; continue; }
      out[m++] = i;
    }
    const ids = out.slice(0, m);
    if (q.sort === "quests" && qs && qs.n) {
      // Most wanted quest first: a word that moves quest 1 outranks any word that does not, then quest 2, and
      // so on; ties go to the word that moves the chosen quests furthest, then to the stronger word.
      const tie = column(db, "budget"), words = db.words, prog = new Map(), rank = new Map();
      for (let k = 0; k < m; k++) { prog.set(ids[k], questProgress(db, ids[k], qs)); rank.set(ids[k], questRank(db, ids[k], q.quests)); }
      ids.sort((a, b) => (rank.get(b) - rank.get(a)) || (prog.get(b) - prog.get(a)) || (tie[b] - tie[a]) || (words[a] < words[b] ? -1 : 1));
    } else sortIds(db, ids, q.sort === "quests" ? "budget" : q.sort || "budget", q.dir || -1);
    return { ids, blocked };
  }

  function sortIds(db, ids, key, dir) {
    const words = db.words;
    if (key === "alpha") { ids.sort((a, b) => (words[a] < words[b] ? -dir : words[a] > words[b] ? dir : 0)); return ids; }
    const col = column(db, key), tie = column(db, "budget");
    // Words without the stat go last whichever way the sort runs.
    ids.sort((a, b) => {
      const x = col[a], y = col[b], nx = x !== x, ny = y !== y;
      if (nx || ny) return nx && ny ? (tie[b] - tie[a]) || (words[a] < words[b] ? -1 : 1) : nx ? 1 : -1;
      return (x - y) * dir || (tie[b] - tie[a]) || (words[a] < words[b] ? -1 : 1);
    });
    return ids;
  }

  // ------------------------------------------------------------------------------------------
  // Using every tile
  // ------------------------------------------------------------------------------------------
  /** The rack after a word is played from it: each letter leaves once; a missing letter takes a ? tile. */
  function removeLetters(rack, word) {
    const a = [...String(rack || "").toLowerCase()];
    for (const ch of String(word || "").toLowerCase()) {
      let k = a.indexOf(ch);
      if (k < 0) k = a.indexOf("?");
      if (k >= 0) a.splice(k, 1);
    }
    return a.join("");
  }

  /**
   * The fewest words that use every tile of a rack, or as many tiles as can be used when not all can.
   * q: rack, kinds, rules, applyWordRules, built (as for search()), maxMs (time allowed, default 900),
   *    alternatives (how many other equally good splits to return, default 3).
   * Returns { words: [ids], unused: "letters left over", exact: true when the answer is proven best,
   *           others: [[ids], ...], candidates: number of spellable words considered }.
   * Each word must be spellable from the tiles the earlier ones leave. The unique-first-letter and
   * unique-length level rules are applied across the chosen words as well as against the built ones.
   */
  function coverRack(db, q) {
    const rack = rackOf(q.rack), n = rack.size, rules = q.rules || NO_RULES;
    const empty = { words: [], unused: String(q.rack || ""), exact: true, others: [], candidates: 0 };
    if (n < 3) return empty;
    const ids = search(db, { rack: q.rack, kinds: q.kinds, rules, applyWordRules: q.applyWordRules, built: q.built, sort: "budget" }).ids;
    if (!ids.length) return empty;
    const uniq = !!(q.applyWordRules && (rules.uniqueTowerFirst || rules.uniqueTowerLen || rules.uniqueModLen));
    // One candidate per set of letters (the strongest word spelled with them), or every word when a rule makes
    // the first letter matter. Longest first, so that a split with few words is found early.
    const seenKey = new Set(), cands = [], budget = column(db, "budget");
    for (let k = 0; k < ids.length; k++) {
      const i = ids[k], o = i * 26;
      if (!uniq) { let key = ""; for (let c = 0; c < 26; c++) if (db.counts[o + c]) key += String.fromCharCode(97 + c) + db.counts[o + c]; if (seenKey.has(key)) continue; seenKey.add(key); }
      cands.push(i);
    }
    cands.sort((a, b) => (db.len[b] - db.len[a]) || (budget[b] - budget[a]));
    const byLetter = Array.from({ length: 26 }, () => []);
    for (const i of cands) { const o = i * 26; for (let c = 0; c < 26; c++) if (db.counts[o + c]) byLetter[c].push(i); }
    const maxLen = db.len[cands[0]];
    const R = new Int8Array(27); for (let c = 0; c < 26; c++) R[c] = rack.counts[c]; R[26] = rack.wild;
    const firstBuilt = new Set(), lenBuiltT = new Set(), lenBuiltM = new Set();
    const t0 = Date.now(), maxMs = q.maxMs || 900; let ticks = 0, timedOut = false;
    const INF = 99, memo = new Map();
    const keyOf = (s, st) => { let k = ""; for (let c = 0; c < 27; c++) if (R[c]) k += String.fromCharCode(97 + c) + R[c]; return k + "|" + s + (uniq ? "|" + st.f + "|" + st.t + "|" + st.m : ""); };
    /** Fewest words that use up what is left of the rack with at most s tiles left over. */
    function best(left, s, st) {
      if (left === 0) return 0;
      if (left <= s) return 0;
      if (left < 3) return INF;
      const key = keyOf(s, st), hit = memo.get(key);
      if (hit !== undefined) return hit;
      if ((++ticks & 255) === 0 && Date.now() - t0 > maxMs) { timedOut = true; throw new Error("time"); }
      let L = 0; while (L < 26 && !R[L]) L++;
      let out = INF;
      if (L === 26) {
        // only ? tiles are left: any word of that many letters does
        const b = R[26], w = cands.find((i) => db.len[i] <= b && db.len[i] >= b - s);
        out = w === undefined ? INF : 1;
      } else {
        for (const i of byLetter[L]) {
          const len = db.len[i];
          if (len > left) continue;
          const o = i * 26; let miss = 0;
          for (let c = L; c < 26; c++) { const d = db.counts[o + c] - R[c]; if (d > 0 && (miss += d) > R[26]) break; }
          if (miss > R[26]) continue;
          // letters below L are already used up, so the word may not need any beyond the ? tiles
          let low = 0; for (let c = 0; c < L; c++) low += db.counts[o + c];
          if (low + miss > R[26]) continue;
          let st2 = st;
          if (uniq) {
            const kd = db.kind[i], w = db.words[i];
            if (kd === 0) {
              const fb = 1 << (w.charCodeAt(0) - 97), lb = 1 << len;
              if (rules.uniqueTowerFirst && (st.f & fb)) continue;
              if (rules.uniqueTowerLen && (st.t & lb)) continue;
              st2 = { f: st.f | (rules.uniqueTowerFirst ? fb : 0), t: st.t | (rules.uniqueTowerLen ? lb : 0), m: st.m };
            } else if (kd >= 2 && rules.uniqueModLen) {
              if (st.m & (1 << len)) continue;
              st2 = { f: st.f, t: st.t, m: st.m | (1 << len) };
            }
          }
          const took = new Int8Array(27);
          for (let c = 0; c < 26; c++) { const need = db.counts[o + c]; if (!need) continue; const have = Math.min(need, R[c]); took[c] = have; took[26] += need - have; }
          for (let c = 0; c < 27; c++) R[c] -= took[c];
          const sub = best(left - len, s, st2);
          for (let c = 0; c < 27; c++) R[c] += took[c];
          if (sub + 1 < out) { out = sub + 1; if (out === 1 || out <= Math.ceil((left - s) / maxLen)) break; }
        }
        if (s > 0) {
          R[L]--; const sub = best(left - 1, s - 1, st); R[L]++;
          if (sub < out) out = sub;
        }
      }
      memo.set(key, out);
      return out;
    }
    const st0 = { f: 0, t: 0, m: 0 };
    if (uniq) for (const b of q.built || []) {
      const j = db.index.get(b); if (j === undefined) continue;
      if (db.kind[j] === 0) { if (rules.uniqueTowerFirst) st0.f |= 1 << (b.charCodeAt(0) - 97); if (rules.uniqueTowerLen) st0.t |= 1 << b.length; }
      else if (db.kind[j] >= 2 && rules.uniqueModLen) st0.m |= 1 << b.length;
    }
    let skips = -1, count = INF;
    try {
      for (let s = 0; s <= n; s++) { const v = best(n, s, st0); if (v < INF) { skips = s; count = v; break; } }
    } catch (e) { if (!timedOut) throw e; }
    if (skips < 0) {
      // Out of time: take the longest word that fits, again and again. A fair answer, not a proven one.
      const words = []; let left = String(q.rack).toLowerCase();
      for (;;) {
        const r2 = rackOf(left); let pick = -1;
        for (const i of cands) { const o = i * 26; if (db.len[i] > r2.size) continue; let miss = 0; for (let c = 0; c < 26; c++) { const d = db.counts[o + c] - r2.counts[c]; if (d > 0 && (miss += d) > r2.wild) break; } if (miss <= r2.wild) { pick = i; break; } }
        if (pick < 0) break;
        words.push(pick); left = removeLetters(left, db.words[pick]);
      }
      return { words, unused: left, exact: false, others: [], candidates: cands.length };
    }
    // Walk the table again to list splits that reach the best count, strongest total first.
    const found = [], want = (q.alternatives === undefined ? 3 : q.alternatives) + 1, cap = 400; let walked = 0;
    function walk(left, s, st, acc, unused) {
      if (found.length >= cap || ++walked > 20000) return;
      if (left === 0 || left <= s) { let u = unused; for (let c = 0; c < 27; c++) for (let k = 0; k < R[c]; k++) u += c === 26 ? "?" : String.fromCharCode(97 + c); found.push({ words: acc.slice(), unused: u }); return; }
      const target = memo.get(keyOf(s, st));
      if (target === undefined || target >= INF) return;
      let L = 0; while (L < 26 && !R[L]) L++;
      if (L === 26) { const b = R[26], w = cands.find((i) => db.len[i] <= b && db.len[i] >= b - s); if (w !== undefined) { acc.push(w); found.push({ words: acc.slice(), unused: unused + "?".repeat(b - db.len[w]) }); acc.pop(); } return; }
      for (const i of byLetter[L]) {
        const len = db.len[i]; if (len > left) continue;
        const o = i * 26; let miss = 0, low = 0;
        for (let c = 0; c < L; c++) low += db.counts[o + c];
        for (let c = L; c < 26; c++) { const d = db.counts[o + c] - R[c]; if (d > 0) miss += d; }
        if (low + miss > R[26]) continue;
        let st2 = st;
        if (uniq) {
          const kd = db.kind[i], w = db.words[i];
          if (kd === 0) { const fb = 1 << (w.charCodeAt(0) - 97), lb = 1 << len; if ((rules.uniqueTowerFirst && (st.f & fb)) || (rules.uniqueTowerLen && (st.t & lb))) continue; st2 = { f: st.f | (rules.uniqueTowerFirst ? fb : 0), t: st.t | (rules.uniqueTowerLen ? lb : 0), m: st.m }; }
          else if (kd >= 2 && rules.uniqueModLen) { if (st.m & (1 << len)) continue; st2 = { f: st.f, t: st.t, m: st.m | (1 << len) }; }
        }
        const took = new Int8Array(27);
        for (let c = 0; c < 26; c++) { const need = db.counts[o + c]; if (!need) continue; const have = Math.min(need, R[c]); took[c] = have; took[26] += need - have; }
        for (let c = 0; c < 27; c++) R[c] -= took[c];
        const sub = left - len === 0 || left - len <= s ? 0 : memo.get(keyOf(s, st2));
        if (sub !== undefined && sub + 1 === target) { acc.push(i); walk(left - len, s, st2, acc, unused); acc.pop(); }
        for (let c = 0; c < 27; c++) R[c] += took[c];
      }
      if (s > 0) {
        R[L]--;
        const sub = left - 1 === 0 || left - 1 <= s - 1 ? 0 : memo.get(keyOf(s - 1, st));
        if (sub !== undefined && sub === target) walk(left - 1, s - 1, st, acc, unused + String.fromCharCode(97 + L));
        R[L]++;
      }
    }
    walk(n, skips, st0, [], "");
    const total = (f) => f.words.reduce((t, i) => t + budget[i], 0);
    const seen = new Set(), list = [];
    for (const f of found.sort((a, b) => total(b) - total(a))) {
      const key = f.words.slice().sort((a, b) => a - b).join(",");
      if (seen.has(key)) continue;
      seen.add(key); list.push(f);
      if (list.length >= want) break;
    }
    if (!list.length) return empty;
    for (const f of list) f.words.sort((a, b) => (db.len[b] - db.len[a]) || (budget[b] - budget[a]));
    return { words: list[0].words, unused: list[0].unused, exact: !timedOut, others: list.slice(1).map((f) => f.words), candidates: cands.length };
  }

  const api = {
    PTS, STATS, STAT_KEYS, STAT_LABEL, BIT, CLASSES, DISPLAY_WAVES, BASE_RANGE, KIND_NAME,
    scrabble, levelScore, cleanWord, parseWords, parseLevels, record, tokens, column, classesOf, regaliaOf, finishBody, CLASS_KEY, REGALIA,
    critChance, critMult, attackSpeedOf, apsOf, reachOf, harvestCycle, slowPct,
    metaGain, rulesFrom, hasWordRules, hasStarterRules, wordRuleFail, starterAllowed, builtFail, levelOf, rackOf, search, sortIds,
    QUESTS, QUEST_KEYS, QUEST_LABEL, QBIT, ADJ_BIT, questBitsOf, questSel, questProgress, questRank, questsOf, ensureClassBits,
    removeLetters, coverRack, patternOf, fitPattern, fitWord,
    IMMUNE: { CC, DOT },
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BabbleEngine = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
