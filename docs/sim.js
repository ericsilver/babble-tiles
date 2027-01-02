/* Babbletiles sim: the game's random streams and what is drawn from them, ported from the game's code.
 * No DOM and no network. Runs in the browser (window.BabbleSim) and in Node (module.exports).
 * tools/test_sim.js checks every part against answers produced by the installed game's own code
 * (tools/extract/SimDump.cs).
 *
 *   NetRandom            the game's System.Random (same numbers for the same seed; a state can be continued)
 *   stableSeed, streams  the level seed and the per-attempt streams (starting hand, relic drafts, letter cards)
 *   tiles                DrawTile and everything that calls it: starting hand, refill, reroll, rack upgrade, shuffle
 *   findDraftSeeds       the attempt's seed, found from the starting hand
 *   relics               the relic deck of the deterministic tier, the next offer in any tier
 *   cards                the crystal "upgrade letters" draft
 *   hint                 the words and tags the in-game HINT button chooses from
 *   quests               the major quest and the minor quests of a level, in the order they appear, with their hidden words
 *   mastery              the stat bonus of a mastered word, the three goals of a word, save-file progress
 *
 * Data tables (relic texts, costs, exact curse chances) come from data/sim.json: call init(json) once.
 * Functions that read word data take the engine's db (BabbleEngine.parseWords).
 *
 * Arithmetic the game does in 32-bit floats is done in 32-bit floats here (Math.fround), so that a
 * comparison against a random number falls the same way. */
(function (root) {
  "use strict";
  const f = Math.fround;
  const MBIG = 2147483647, MSEED = 161803398;

  // ------------------------------------------------------------------------------------------
  // System.Random as shipped with the game (mscorlib: fields _seedArray, _inext, _inextp).
  // new Random() without a seed is seeded from the operating system's random bytes, so it cannot be guessed;
  // its state can still be read from memory and continued with fromState.
  // ------------------------------------------------------------------------------------------
  class NetRandom {
    constructor(seed) {
      const a = (this.a = new Int32Array(56));
      this.inext = 0; this.inextp = 21;
      if (seed === undefined || seed === null) return;
      seed |= 0;
      const sub = seed === -2147483648 ? MBIG : Math.abs(seed);
      let mj = (MSEED - sub) | 0, mk = 1, ii = 0;
      a[55] = mj;
      for (let i = 1; i < 55; i++) {
        ii += 21; if (ii >= 55) ii -= 55;
        a[ii] = mk;
        mk = (mj - mk) | 0;
        if (mk < 0) mk = (mk + MBIG) | 0;
        mj = a[ii];
      }
      for (let k = 1; k < 5; k++) for (let i = 1; i < 56; i++) {
        let n = i + 30; if (n >= 55) n -= 55;
        a[i] = (a[i] - a[1 + n]) | 0;
        if (a[i] < 0) a[i] = (a[i] + MBIG) | 0;
      }
    }
    /** state = { seedArray: 56 ints, inext, inextp }, e.g. read from the game's memory. */
    static fromState(s) {
      if (s instanceof NetRandom) return s.clone();
      const r = new NetRandom();
      const src = s.seedArray || s._seedArray || s.a;
      if (!src || src.length !== 56) throw new Error("A System.Random state needs 56 numbers");
      for (let i = 0; i < 56; i++) r.a[i] = src[i] | 0;
      r.inext = (s.inext !== undefined ? s.inext : s._inext) | 0; r.inextp = (s.inextp !== undefined ? s.inextp : s._inextp) | 0;
      return r;
    }
    toState() { return { seedArray: Array.from(this.a), inext: this.inext, inextp: this.inextp }; }
    clone() { const r = new NetRandom(); r.a.set(this.a); r.inext = this.inext; r.inextp = this.inextp; return r; }
    /** inext, inextp and an FNV-1a hash of the 56 numbers: a short fingerprint of the state. */
    fingerprint() {
      let h = 0x811c9dc5 | 0;
      for (let i = 0; i < 56; i++) for (let k = 0; k < 4; k++) h = Math.imul(h ^ ((this.a[i] >> (8 * k)) & 255), 16777619);
      return this.inext + "," + this.inextp + "," + (h >>> 0).toString(16).padStart(8, "0");
    }
    _sample() {
      let i = this.inext + 1; if (i >= 56) i = 1;
      let p = this.inextp + 1; if (p >= 56) p = 1;
      let r = (this.a[i] - this.a[p]) | 0;
      if (r === MBIG) r--;
      if (r < 0) r = (r + MBIG) | 0;
      this.a[i] = r; this.inext = i; this.inextp = p;
      return r;
    }
    /** Next(), Next(max) or Next(min, max). */
    next(a, b) {
      if (a === undefined) return this._sample();
      if (b === undefined) {
        if (a < 0) throw new RangeError("'maxValue' must be greater than zero.");
        return Math.trunc(this._sample() * 4.6566128752457969e-10 * a);
      }
      if (a > b) throw new RangeError("'minValue' cannot be greater than maxValue.");
      const range = b - a;
      if (range <= MBIG) return Math.trunc(this._sample() * 4.6566128752457969e-10 * range) + a;
      let r = this._sample();
      if (this._sample() % 2 === 0) r = -r;
      return (Math.trunc(((r + 2147483646) / 4294967293) * range) + a) | 0;
    }
    nextDouble() { return this._sample() * 4.6566128752457969e-10; }
  }
  const asRandom = (x) => (x instanceof NetRandom ? x : NetRandom.fromState(x));

  // ------------------------------------------------------------------------------------------
  // Seeds and streams
  // ------------------------------------------------------------------------------------------
  const SALT = {
    hand: 1212239428,        // DraftLock.HandStream, GameController.StartHandSalt: the starting hand
    card: 1128354372,        // DraftLock.CardStream: crystal letter-upgrade cards
    relic: 1380273225,       // DraftLock.RelicStream: relic offers outside the deterministic tier
    deck: 1145389899, grant: 1196573006, indecisive: 1229866053,   // Relics: the three decks of the deterministic tier
    mastery: 192985,         // WordMastery.Shuffled
  };
  const DETERMINISTIC_TIER = 7;   // Difficulty.Void: "Deterministic relics + starting letters"
  const isDeterministicTier = (difficulty) => difficulty >= DETERMINISTIC_TIER;

  /** LevelContext.StableSeed: FNV-1a over the letters A-Z of the word in upper case. A signed 32-bit number. */
  function stableSeed(word) {
    let h = -2128831035;
    if (word) for (let i = 0; i < word.length; i++) {
      let c = word.charCodeAt(i);
      if (c >= 97 && c <= 122) c -= 32;
      else if (c > 127) { const u = word.charAt(i).toUpperCase(); if (u.length === 1) c = u.charCodeAt(0); }
      if (c >= 65 && c <= 90) h = Math.imul(h ^ c, 16777619);
    }
    return h | 0;
  }
  /** DraftLock.NewStream: a stream of the attempt's seed. The seed is redrawn each time a wave numbered 3 or higher starts. */
  const draftStream = (draftSeed, salt) => new NetRandom((draftSeed ^ salt) | 0);
  /** LevelContext.Rng: a stream of the level word. */
  const levelStream = (levelWord, salt) => new NetRandom((stableSeed(levelWord) ^ salt) & 0x7fffffff);

  // ------------------------------------------------------------------------------------------
  // Tiles
  // ------------------------------------------------------------------------------------------
  const VOWELS = "AEIOU", CONSONANTS = "BCDFGHJKLMNPQRSTVWXYZ", RARE = "KJQXZ", ANY = "AEIOUBCDFGHJKLMNPQRSTVWXYZ", ONE_POINT = "LNSTR";
  const FREQ = { A: 9, B: 2, C: 2, D: 4, E: 12, F: 2, G: 3, H: 2, I: 9, J: 1, K: 1, L: 4, M: 2, N: 6, O: 8, P: 2, Q: 1, R: 6, S: 4, T: 6, U: 4, V: 2, W: 2, X: 1, Y: 2, Z: 1 };
  const VALUE = { A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 5, L: 1, M: 3, N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10 };
  const RACK = { capacity: 10, startingTiles: 10, max: 45, step: 2, perRow: 15, exhaustionUses: 5, cleverRefillsPerTurn: 2, clearReward: { wood: 10, ore: 10, crystal: 5 } };
  const VOWEL_SWAP = f(0.7);    // LevelMods.VowelSwapChance

  const letters = (s) => (Array.isArray(s) ? s.map((c) => c.toUpperCase()) : Array.from(String(s || "").toUpperCase()).filter((c) => c >= "A" && c <= "Z"));

  /** Letters.WeightedPick: a letter of the pool, by the tile frequencies. */
  function weightedPick(pool, rng) {
    let total = 0;
    for (let i = 0; i < pool.length; i++) total += FREQ[pool[i]] || 1;
    let r = rng.next(total);
    for (let i = 0; i < pool.length; i++) { r -= FREQ[pool[i]] || 1; if (r < 0) return pool[i]; }
    return pool.length ? pool[0] : "E";
  }
  /** Letters.Produce: outputClass is VOWEL, RARE, ANY or anything else for a consonant. */
  function produce(outputClass, rng) {
    const k = String(outputClass || "").toUpperCase();
    return weightedPick(k === "VOWEL" ? VOWELS : k === "RARE" ? RARE : k === "ANY" ? ANY : CONSONANTS, rng);
  }
  /** Chance that the next tile is a vowel, given the tiles held (rack and letters being spelled): 0.4 when 40% of them are vowels, between 0.3 and 0.7. */
  function vowelChance(held) {
    let v = 0, n = 0;
    for (const c of held) if (c >= "A" && c <= "Z") { n++; if (VOWELS.indexOf(c) >= 0) v++; }
    const frac = n <= 0 ? f(0.4) : f(v / n);
    let p = f(f(0.4) + f(f(0.35) * f(f(0.4) - frac)));
    if (p < f(0.3)) p = f(0.3);
    if (p > f(0.7)) p = f(0.7);
    return p;
  }
  /** Letters.DrawBalanced. */
  function drawBalanced(rng, held) { return weightedPick(rng.nextDouble() < vowelChance(held) ? VOWELS : CONSONANTS, rng); }

  /**
   * The level rules that touch tiles, relic drafts and letter cards.
   * In: an object with any of the fields below, or the level's mod texts (as BabbleEngine.levelOf gives them).
   * curseChance is approximate when it comes from a text ("16%"); exactCurseChance(level) has the real value.
   */
  function normalizeMods(m) {
    if (Array.isArray(m)) m = modsFromTexts(m);
    m = m || {};
    return {
      curseLetter: m.curseLetter ? String(m.curseLetter).toUpperCase() : "", curseChance: f(m.curseChance || 0),
      oneVowelPerRound: !!m.oneVowelPerRound, uniqueRackLetters: !!m.uniqueRackLetters, noOnePointConsonants: !!m.noOnePointConsonants,
      letterExhaustion: !!m.letterExhaustion, scrambleRackOnWord: !!m.scrambleRackOnWord, rerollsIncludeStaged: !!m.rerollsIncludeStaged,
      rerollCostGrowth: m.rerollCostGrowth || 2, rackSizePenalty: m.rackSizePenalty || 0, rackUpgradesHalved: !!m.rackUpgradesHalved,
      oneRelicChoice: !!m.oneRelicChoice, noLetterUpgradeRerolls: !!m.noLetterUpgradeRerolls,
      // word rules (GameController.WordRuleFail) and the two modifier rules that decide which quests a level can have.
      // valuableLetterMin is the number shown ("a letter worth 2+ points" -> 2); the game stores one less.
      minWordLen: m.minWordLen || 0, minScrabbleSum: m.minScrabbleSum || 0, valuableLettersRequired: m.valuableLettersRequired || 0, valuableLetterMin: m.valuableLetterMin || 0,
      requireDoubleLetter: !!m.requireDoubleLetter, forbidDoubleLetter: !!m.forbidDoubleLetter, wordsStartVowel: !!m.wordsStartVowel, wordsEndVowel: !!m.wordsEndVowel,
      wordsStartConsonant: !!m.wordsStartConsonant, wordsEndConsonant: !!m.wordsEndConsonant, requiredLetter: m.requiredLetter ? String(m.requiredLetter).toUpperCase() : "",
      oneModPerTower: !!m.oneModPerTower, moddedTowerLimit: m.moddedTowerLimit || 0,
    };
  }
  function modsFromTexts(texts, levelWord) {
    const m = {};
    for (const t0 of texts || []) {
      const t = typeof t0 === "string" ? t0 : t0.text;
      let x;
      if ((x = /^(\d+)% of drawn tiles become '(\w)'/.exec(t))) { m.curseLetter = x[2].toUpperCase(); m.curseChance = +x[1] / 100; }
      else if (/^Each wave only one vowel is offered/.test(t)) m.oneVowelPerRound = true;
      else if (/^Your rack never holds two of the same letter/.test(t)) m.uniqueRackLetters = true;
      else if (/^You never receive L, N, S, T or R tiles/.test(t)) m.noOnePointConsonants = true;
      else if (/^A letter used \d+ times in words is never drawn again/.test(t)) m.letterExhaustion = true;
      else if (/^Every word you make rerolls the rest of your rack/.test(t)) m.scrambleRackOnWord = true;
      else if (/^Rack rerolls also reroll your active word's letters/.test(t)) m.rerollsIncludeStaged = true;
      else if (/^Rack reroll prices rise faster/.test(t)) m.rerollCostGrowth = 4;
      else if ((x = /^Your starting rack is (\d+) slots smaller/.exec(t))) m.rackSizePenalty = +x[1];
      else if (/^Rack upgrades give \+1 slot instead of \+2/.test(t)) m.rackUpgradesHalved = true;
      else if (/^Relic drafts offer only 1 choice/.test(t)) m.oneRelicChoice = true;
      else if (/^Letter upgrades cannot be rerolled/.test(t)) m.noLetterUpgradeRerolls = true;
      else if ((x = /^Only words (\d+)\+ letters allowed/.exec(t))) m.minWordLen = +x[1];
      else if ((x = /^Words must total (\d+)\+ letter points/.exec(t))) m.minScrabbleSum = +x[1];
      else if ((x = /^Words need a letter worth (\d+)\+ points/.exec(t))) { m.valuableLettersRequired = 1; m.valuableLetterMin = +x[1]; }
      else if ((x = /^Words need two letters worth (\d+)\+ points/.exec(t))) { m.valuableLettersRequired = 2; m.valuableLetterMin = +x[1]; }
      else if (/^Words must use the same letter twice/.test(t)) m.requireDoubleLetter = true;
      else if (/^Words cannot repeat a letter/.test(t)) m.forbidDoubleLetter = true;
      else if (/^Words must start with a vowel/.test(t)) m.wordsStartVowel = true;
      else if (/^Words must start with a consonant/.test(t)) m.wordsStartConsonant = true;
      else if (/^Words must end with a vowel/.test(t)) m.wordsEndVowel = true;
      else if (/^Words must end with a consonant/.test(t)) m.wordsEndConsonant = true;
      else if ((x = /^Every word you make must include the letter '(\w)'/.exec(t))) m.requiredLetter = x[1].toUpperCase();
      else if (/^Towers can hold only 1 modifier/.test(t)) m.oneModPerTower = true;
      else if ((x = /^Only (\d+) of your towers can hold modifiers/.exec(t))) m.moddedTowerLimit = +x[1];
    }
    if (m.curseLetter && levelWord) { const exact = exactCurseChance(levelWord); if (exact !== null) m.curseChance = exact; }
    return m;
  }

  /** The state a draw reads. rack and staging are arrays of capital letters; staging is the word being spelled. */
  function tileState(s) {
    s = s || {};
    return {
      rack: letters(s.rack), staging: letters(s.staging), capacity: s.capacity === undefined ? RACK.capacity : s.capacity, mods: normalizeMods(s.mods),
      roundVowel: s.roundVowel && s.roundVowel !== "-" ? String(s.roundVowel).toUpperCase() : "", letterUses: Object.assign({}, s.letterUses),
      minted: !!s.minted, wooden: !!s.wooden, rerollCost: s.rerollCost || 0, rackUpgrades: s.rackUpgrades || 0,
      ore: s.ore === undefined ? Infinity : s.ore, wood: s.wood === undefined ? Infinity : s.wood,
    };
  }
  const letterBanned = (c, st) => (st.mods.noOnePointConsonants && ONE_POINT.indexOf(c) >= 0) || (st.mods.letterExhaustion && (st.letterUses[c] || 0) >= RACK.exhaustionUses);
  const heldDuplicate = (c, held, st) => st.mods.uniqueRackLetters && held.indexOf(c) >= 0;
  function roundVowel(c, rng, st) {
    if (!st.mods.oneVowelPerRound || !st.roundVowel) return c;
    if (c === st.roundVowel || VOWELS.indexOf(c) < 0) return c;
    return rng.nextDouble() < VOWEL_SWAP ? st.roundVowel : produce("CONSONANT", rng);
  }
  function uniqueFallback(c, held, rng, st) {
    if (!heldDuplicate(c, held, st)) return c;
    const free = [];
    for (let k = 65; k <= 90; k++) { const l = String.fromCharCode(k); if (held.indexOf(l) < 0 && !letterBanned(l, st)) free.push(l); }
    return free.length ? free[rng.next(free.length)] : c;
  }
  /** GameController.DrawTile: one tile from the stream, by the level's rules. Advances rng; st is not changed. */
  function drawTile(rng, st) {
    const held = st.rack.concat(st.staging), m = st.mods;
    let c = drawBalanced(rng, held);
    if (m.curseChance > 0 && rng.nextDouble() < m.curseChance) c = m.curseLetter;
    c = roundVowel(c, rng, st);
    for (let i = 0; i < 60 && (letterBanned(c, st) || heldDuplicate(c, held, st)); i++) c = roundVowel(drawBalanced(rng, held), rng, st);
    return uniqueFallback(c, held, rng, st);
  }
  /** GameController.RollRoundVowel: with "one vowel per wave", the wave's vowel. Uses the stream only under that rule. */
  function rollRoundVowel(rng, st) { if (st.mods.oneVowelPerRound) st.roundVowel = VOWELS[rng.next(VOWELS.length)]; return st.roundVowel; }

  const done = (st, rng, extra) => Object.assign({ rack: st.rack.join(""), staging: st.staging.join(""), capacity: st.capacity, roundVowel: st.roundVowel, rerollCost: st.rerollCost, rackUpgrades: st.rackUpgrades, ore: st.ore, wood: st.wood, rng: rng.toState() }, extra);

  /**
   * GameController.DealStartingHand.
   *   levelWord, difficulty (0-7)   which stream: tier 7 (Void) deals from the level word, the others from draftSeed
   *   draftSeed                     DraftLock's seed for the attempt (other tiers)
   *   mods                          level rules (object or mod texts)
   *   rackBonus                     +2 for each of the two "+2 starting rack size" talents
   *   startingTiles, rackCapacity   10 and 10 in the shipped game
   * Returns { tiles (string, in rack order), capacity, roundVowel, rng (the hand stream after dealing) }.
   */
  function startingHand(o) {
    const mods = normalizeMods(o.mods), bonus = o.rackBonus || 0;
    const startingTiles = o.startingTiles === undefined ? RACK.startingTiles : o.startingTiles;
    const capacity = Math.max(1, (o.rackCapacity === undefined ? RACK.capacity : o.rackCapacity) + bonus - mods.rackSizePenalty);
    const st = tileState({ capacity, mods });
    for (const w of o.seedWords || []) for (const ch of String(w)) {
      const c = ch.toUpperCase();
      if (c.toLowerCase() === c) continue;                          // not a letter
      if (!heldDuplicate(c, st.rack, st) && st.rack.length < capacity) st.rack.push(c);
    }
    const rng = o.rng ? asRandom(o.rng) : isDeterministicTier(o.difficulty) ? levelStream(o.levelWord, SALT.hand) : draftStream(o.draftSeed | 0, SALT.hand);
    rollRoundVowel(rng, st);
    while (st.rack.length < startingTiles + bonus && st.rack.length < capacity) st.rack.push(drawTile(rng, st));
    return { tiles: st.rack.join(""), capacity, roundVowel: st.roundVowel, rng: rng.toState() };
  }

  /**
   * The functions below take the rack stream (GameController._rng: a NetRandom or a state) and a tile state
   * { rack, staging, capacity, mods, roundVowel, letterUses, minted, wooden, rerollCost, rackUpgrades, ore, wood }
   * and return the new values of the same fields plus rng (the stream's state after the call). Nothing passed in is changed.
   * The same stream is used, in play order, by: the refill at the end of each wave (after the wave's vowel is rolled),
   * REROLL, +RACK, SHUFFLE, the "rerolls your rack" level rule, the Clever relic's refill, and the Teleporting relic.
   */
  /** GameController.RefillRack: draw until the rack is full. drawn = the new tiles. */
  function refill(rngState, state) {
    const rng = asRandom(rngState).clone(), st = tileState(state), drawn = [];
    while (st.rack.length < st.capacity) { const c = drawTile(rng, st); st.rack.push(c); drawn.push(c); }
    return done(st, rng, { drawn: drawn.join("") });
  }
  /** WaveManager.EndCombat and the end-of-wave part of GameController.Update: the reroll price drops one step, the wave's vowel is rolled, the rack is refilled. */
  function endWave(rngState, state) {
    const rng = asRandom(rngState).clone(), st = tileState(state), drawn = [];
    st.rerollCost = Math.max(0, Math.trunc(st.rerollCost / st.mods.rerollCostGrowth));
    rollRoundVowel(rng, st);
    while (st.rack.length < st.capacity) { const c = drawTile(rng, st); st.rack.push(c); drawn.push(c); }
    return done(st, rng, { drawn: drawn.join("") });
  }
  const keptOnReroll = (c, st) => st.minted && VALUE[c] > 1;     // the Minted relic keeps tiles worth more than 1 point
  function redraw(rng, st) {
    const keep = st.rack.filter((c) => keptOnReroll(c, st)), n = st.rack.length - keep.length;
    st.rack = keep;
    for (let i = 0; i < n; i++) st.rack.push(drawTile(rng, st));
  }
  /**
   * GameController.RerollRack (the REROLL button). Costs ore: free the first time, then 1, then times the level's growth
   * (2, or 4 under "reroll prices rise faster") after each reroll; the price drops one step at the end of each wave.
   * ok is false, and nothing changes, when the rack is empty or the ore is short.
   */
  function reroll(rngState, state) {
    const rng = asRandom(rngState).clone(), st = tileState(state);
    if (!st.rack.length || st.ore < st.rerollCost) return done(st, rng, { ok: false, cost: st.rerollCost });
    const cost = st.rerollCost;
    st.ore -= cost;
    redraw(rng, st);
    if (st.mods.rerollsIncludeStaged) for (let i = 0; i < st.staging.length; i++) if (!keptOnReroll(st.staging[i], st)) st.staging[i] = drawTile(rng, st);
    st.rerollCost = st.rerollCost ? st.rerollCost * st.mods.rerollCostGrowth : 1;
    return done(st, rng, { ok: true, cost });
  }
  /** GameController.ScrambleRack: the "every word you make rerolls the rest of your rack" rule, after a word is built. */
  function scramble(rngState, state) {
    const rng = asRandom(rngState).clone(), st = tileState(state);
    redraw(rng, st);
    return done(st, rng, {});
  }
  /** Rack.Shuffle (the SHUFFLE button). It takes one number from the stream for each tile but the first. */
  function shuffle(rngState, state) {
    const rng = asRandom(rngState).clone(), st = tileState(state), t = st.rack;
    for (let i = t.length - 1; i > 0; i--) { const j = rng.next(i + 1), x = t[i]; t[i] = t[j]; t[j] = x; }
    return done(st, rng, {});
  }
  /** GameController.ScaledCost: base x 2^level up to level 4, then x 1.35 per level. */
  function scaledCost(base, level) {
    if (level <= 4) return base << (level & 31);
    return roundHalfEven(f(f(base << 4) * f(Math.pow(f(1.35), level - 4))));
  }
  /** Relics.CostAfter: a price with its discount relic (Wooden, Crystalline: half; Orator: 40%). */
  const costAfter = (relicId, cost, has) => (has ? Math.ceil(f(f(cost) * (relicId === "orator" ? f(0.4) : f(0.5)))) : cost);
  /** Wood price of the next +RACK after `bought` of them. */
  const rackUpgradeCost = (bought, wooden) => costAfter("wooden", tableCost("rackUpgradeCosts", 25, bought), wooden);
  /** GameController.BuyRackUpgrade (the +RACK button): two more slots (one under the halving rule), filled at once. */
  function rackUpgrade(rngState, state) {
    const rng = asRandom(rngState).clone(), st = tileState(state), cost = rackUpgradeCost(st.rackUpgrades, st.wooden);
    if (st.capacity >= RACK.max || st.wood < cost) return done(st, rng, { ok: false, cost, drawn: "" });
    st.wood -= cost;
    const by = Math.min(st.mods.rackUpgradesHalved ? 1 : RACK.step, RACK.max - st.capacity), drawn = [];
    st.capacity += by;
    for (let i = 0; i < by; i++) { const c = drawTile(rng, st); if (st.rack.length < st.capacity) st.rack.push(c); drawn.push(c); }
    st.rackUpgrades++;
    return done(st, rng, { ok: true, cost, drawn: drawn.join("") });
  }
  function roundHalfEven(x) { const r = Math.round(x); return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r; }

  // ------------------------------------------------------------------------------------------
  // Finding the attempt's seed from the starting hand
  // ------------------------------------------------------------------------------------------
  // The generator's numbers are, for all but a handful of seeds, linear in the seed modulo 2^31 - 1: the constructor only
  // subtracts, and "add 2^31 - 1 when negative" is subtraction modulo that prime. Two of its subtractions involve a raw
  // negative number and can overflow 32 bits, which shifts the result by 2; whether they do is a comparison of two other
  // linear values. So the first numbers of every seed can be stepped from the previous seed's with a few additions, without
  // running the 275-step constructor. A seed that passes on its first tile is then checked exactly with the real generator.
  const SEED_K = 6;
  let FORMS = null;
  function seedForms() {
    if (FORMS) return FORMS;
    const Mb = 2147483647n, mod = (x) => ((x % Mb) + Mb) % Mb, sub = (p, q) => p.map((v, i) => mod(v - q[i]));
    const build = (neg) => {
      // a value is [a, b, c1, c2]: a * t + b + c1 * d1 + c2 * d2, where t is the seed term and d1, d2 the two overflow shifts
      const a = new Array(56).fill(null), T = [1n, 0n, 0n, 0n], cond = {};
      let mj = T, mk = [0n, 1n, 0n, 0n], ii = 0;
      if (!neg) a[55] = T;
      for (let i = 1; i < 55; i++) { ii += 21; if (ii >= 55) ii -= 55; a[ii] = mk; mk = sub(mj, mk); mj = a[ii]; }
      for (let k = 1; k < 5; k++) for (let i = 1; i < 56; i++) {
        let n = i + 30; if (n >= 55) n -= 55; n += 1;
        if (neg && k === 1 && i === 24) { cond.x = a[24]; const r = sub(a[24], T); a[24] = [r[0], r[1], mod(r[2] + 1n), r[3]]; }
        else if (neg && k === 1 && i === 55) { cond.y = a[n]; const r = sub(T, a[n]); a[55] = [r[0], r[1], r[2], mod(r[3] + 1n)]; }
        else a[i] = sub(a[i], a[n]);
      }
      const out = [];
      for (let k = 1; k <= SEED_K; k++) { a[k] = sub(a[k], a[k + 21]); out.push(a[k]); }
      return { out, cond };
    };
    return (FORMS = { pos: build(false), neg: build(true), Mb, mod });
  }
  const VOW_T = [], CON_T = [];
  for (const c of VOWELS) for (let k = 0; k < FREQ[c]; k++) VOW_T.push(c);
  for (const c of CONSONANTS) for (let k = 0; k < FREQ[c]; k++) CON_T.push(c);
  /** The first SEED_K numbers of seeds from..to-1 (absolute seed values), handed one seed at a time to visit(v, out). Internal; exported for tests. */
  function scanSeeds(from, to, visit) {
    const F = seedForms(), K = SEED_K, PIVOT = 161803398, out = new Float64Array(K);
    let v = from;
    while (v < to) {
      const neg = v > PIVOT, end = neg ? to : Math.min(to, PIVOT + 1), form = neg ? F.neg : F.pos;
      let t = neg ? PIVOT - v + MBIG : PIVOT - v;
      const at = (q) => Number(F.mod(q[0] * BigInt(t) + q[1])), cA = form.out.map((q) => Number(q[0])), L = new Float64Array(form.out.map(at));
      let X = neg ? at(form.cond.x) : 0, Y = neg ? at(form.cond.y) : 0;
      const xa = neg ? Number(form.cond.x[0]) : 0, ya = neg ? Number(form.cond.y[0]) : 0, OFF = new Float64Array(4 * K);
      if (neg) for (let sel = 0; sel < 4; sel++) for (let k = 0; k < K; k++) OFF[sel * K + k] = Number(F.mod(form.out[k][2] * (sel & 1 ? -2n : 0n) + form.out[k][3] * (sel & 2 ? 2n : 0n)));
      for (; v < end; v++) {
        if (neg) {
          const base = ((X > t ? 1 : 0) + (Y >= t + 2 ? 2 : 0)) * K;
          for (let k = 0; k < K; k++) { let o = L[k] + OFF[base + k]; if (o >= MBIG) o -= MBIG; out[k] = o; }
          X -= xa; if (X < 0) X += MBIG;
          Y -= ya; if (Y < 0) Y += MBIG;
        } else for (let k = 0; k < K; k++) out[k] = L[k];
        visit(v, out);
        for (let k = 0; k < K; k++) { let l = L[k] - cA[k]; if (l < 0) l += MBIG; L[k] = l; }
        t--;
      }
    }
  }
  /**
   * The seeds of the attempt that deal this starting hand (tiers below Void; in Void the hand comes from the level word).
   *   hand         the starting rack in the order dealt, before any tile is used, moved, shuffled or sorted
   *   mods         the level's rules (object or mod texts; give the level word to modsFromTexts for an exact curse chance)
   *   rackBonus, startingTiles, rackCapacity   as for startingHand
   *   from, to     the part of 0 .. 2^31 to search (default all of it; split it across workers: a full search is about a minute on one core)
   * Returns { seeds, streams, scanned }. streams are the hand-stream seeds found; each gives two candidate attempt seeds
   * (seeds: s and its mirror deal the same hand, but offer different relics and letter cards, so the first relic offer or
   * card draft tells them apart). With a seed: rollOffer({ draftSeed }) and rollCards({ draftSeed }) give what is to come.
   */
  function findDraftSeeds(o) {
    const hand = letters(o.hand).join(""), mods = normalizeMods(o.mods), first = hand[0];
    const from = Math.max(0, o.from || 0), to = Math.min(2147483648, o.to === undefined ? 2147483648 : o.to), streams = [];
    if (!hand) return { seeds: [], streams, scanned: 0 };
    const INV = 4.6566128752457969e-10, p0 = vowelChance([]), K = SEED_K, oneVowel = mods.oneVowelPerRound, curse = mods.curseChance > 0, noOne = mods.noOnePointConsonants;
    const plain = !oneVowel && !curse && !noOne && !mods.uniqueRackLetters && !(o.seedWords && o.seedWords.length);
    const pv = new Float64Array(16 * 16);            // chance of a vowel with i tiles held, n of them vowels
    for (let i = 1; i < 16; i++) for (let n = 0; n <= i; n++) pv[i * 16 + n] = vowelChance(Array.from({ length: i }, (_, q) => (q < n ? "A" : "B")));
    const exact = (v) => {
      const h = startingHand({ rng: new NetRandom(v), mods, rackBonus: o.rackBonus, startingTiles: o.startingTiles, rackCapacity: o.rackCapacity });
      if (h.tiles === hand) streams.push(v);
    };
    scanSeeds(from, to, (v, out) => {
      // the first tile, from the stepped numbers; -1 = more numbers needed than were stepped, so check exactly
      let k = 0, rv = "", c = "", undecided = false;
      if (oneVowel) rv = VOWELS[Math.trunc(out[k++] * INV * 5)];
      for (let tries = 0; ; tries++) {
        if (k + 2 > K) { undecided = true; break; }
        const a = out[k++], b = out[k++];
        c = a * INV < p0 ? VOW_T[Math.trunc(b * INV * 42)] : CON_T[Math.trunc(b * INV * 56)];
        if (tries === 0 && curse) { if (k >= K) { undecided = true; break; } if (out[k++] * INV < mods.curseChance) c = mods.curseLetter; }
        if (rv && c !== rv && VOWELS.indexOf(c) >= 0) {
          if (k >= K) { undecided = true; break; }
          if (out[k++] * INV < VOWEL_SWAP) c = rv;
          else { if (k >= K) { undecided = true; break; } c = CON_T[Math.trunc(out[k++] * INV * 56)]; }
        }
        if (!(noOne && ONE_POINT.indexOf(c) >= 0) || tries >= 60) break;
      }
      if (undecided) { exact(v); return; }
      if (c !== first) return;
      // under plain rules each later tile takes two numbers: check as many more tiles as the stepped numbers cover
      if (plain) for (let i = 1, vowels = VOWELS.indexOf(c) >= 0 ? 1 : 0; i < hand.length && k + 2 <= K; i++) {
        const a = out[k++], b = out[k++], d = a * INV < pv[i * 16 + vowels] ? VOW_T[Math.trunc(b * INV * 42)] : CON_T[Math.trunc(b * INV * 56)];
        if (d !== hand[i]) return;
        if (VOWELS.indexOf(d) >= 0) vowels++;
      }
      exact(v);
    });
    const seeds = [];
    for (const v of streams) { seeds.push((v ^ SALT.hand) | 0); if (v !== 0) seeds.push((-v ^ SALT.hand) | 0); }
    return { seeds, streams, scanned: to - from };
  }

  // ------------------------------------------------------------------------------------------
  // Data from sim.json
  // ------------------------------------------------------------------------------------------
  let DATA = null, RELIC_IX = null, BUFFS = null;
  const bitsToFloat = (hex) => { const b = new DataView(new ArrayBuffer(4)); b.setUint32(0, parseInt(hex, 16)); return b.getFloat32(0); };
  const floatBits = (v) => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v); return b.getUint32(0).toString(16).padStart(8, "0"); };
  /** Give the parsed data/sim.json. Needed by the relic, card, hint-cost and exact-curse functions. */
  function init(json) {
    DATA = json; MYSTERY = null;
    RELIC_IX = new Map(json.relics.map((r, i) => [r.id, i]));
    BUFFS = json.buffs.map((b, i) => Object.assign({}, b, { index: i, perBudget: bitsToFloat(b.perBudget), scale: bitsToFloat(b.scale) }));
    return api;
  }
  const need = () => { if (!DATA) throw new Error("BabbleSim.init(data/sim.json) has not been called"); return DATA; };
  const tableCost = (name, base, level) => (DATA && DATA[name] && level < DATA[name].length ? DATA[name][level] : scaledCost(base, level + 1));
  /** The exact chance (a 32-bit float) that a drawn tile is replaced on this level, or null when the level has no such rule. */
  function exactCurseChance(levelWord) { const h = need().curseChance[String(levelWord).toLowerCase()]; return h ? bitsToFloat(h) : null; }

  // ------------------------------------------------------------------------------------------
  // Relics
  // ------------------------------------------------------------------------------------------
  const relicIndex = (r) => (typeof r === "number" ? r : need() && RELIC_IX.has(r) ? RELIC_IX.get(r) : -1);
  const relicId = (i) => (i >= 0 && need().relics[i] ? DATA.relics[i].id : null);
  function fisherYates(n, rng) {
    const l = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = rng.next(i + 1), x = l[i]; l[i] = l[j]; l[j] = x; }
    return l;
  }
  /**
   * Relics.BuildDecks for a level of the deterministic tier: three orders of the whole relic list (indexes into relics).
   *   deck             what BUY RELIC offers, three at a time, skipping relics that cannot be offered
   *   grantOrder       what a "random relic" gift gives (the wave-5 talent): the first one not yet owned
   *   indecisiveOrder  the bonus relic of Indecisive: the first one that can be offered
   */
  function relicDecks(levelWord, count) {
    const n = count || need().relics.length;
    return { deck: fisherYates(n, levelStream(levelWord, SALT.deck)), grantOrder: fisherYates(n, levelStream(levelWord, SALT.grant)), indecisiveOrder: fisherYates(n, levelStream(levelWord, SALT.indecisive)) };
  }
  /** A relic state: { deterministic, deck, grantOrder, indecisiveOrder, deckPos, rng, active (indexes, in the order gained), priceFree, oneRelicChoice }. */
  function relicState(o) {
    const mods = normalizeMods(o.mods), det = o.deterministic !== undefined ? !!o.deterministic : isDeterministicTier(o.difficulty);
    const decks = det && !o.deck ? relicDecks(o.levelWord) : o;
    return {
      deterministic: det, deck: det ? decks.deck.slice() : [], grantOrder: det ? decks.grantOrder.slice() : [], indecisiveOrder: det ? decks.indecisiveOrder.slice() : [],
      deckPos: o.deckPos || 0, rng: o.rng ? asRandom(o.rng).clone() : draftStream(o.draftSeed | 0, SALT.relic),
      active: (o.active || []).map(relicIndex), priceFree: o.priceFree || 0, oneRelicChoice: o.oneRelicChoice !== undefined ? !!o.oneRelicChoice : mods.oneRelicChoice,
      offer: (o.offer || []).map(relicIndex),
    };
  }
  /** Relics.Offerable: not owned, not banned by the level (Scorched under "one choice"), and Collector only with fewer than 4 relics. */
  function offerable(i, s) {
    if (s.active.indexOf(i) >= 0) return false;
    const id = DATA.relics[i].id;
    if (id === "scorched" && s.oneRelicChoice) return false;
    return id === "collector" ? s.active.length < 4 : true;
  }
  /**
   * Relics.RollOffer: the relics BUY RELIC shows next (also what the Indecisive relic's one reroll shows).
   * In: a relic state (see relicState). Out: { offer: three indexes into relics (-1 = empty slot), state: the state after }.
   * Deterministic tier: the next relics of the deck. Other tiers: draws from the attempt's relic stream.
   */
  function rollOffer(o) {
    need();
    const s = relicState(o), n = s.oneRelicChoice ? 1 : 3, offer = [-1, -1, -1];
    let k = 0;
    if (s.deterministic) while (k < n) {
      let got = -1;
      while (s.deckPos < s.deck.length) { const r = s.deck[s.deckPos++]; if (offerable(r, s)) { got = r; break; } }
      offer[k] = got;
      if (got < 0) break;
      k++;
    }
    if (k < n) {
      const pool = [];
      for (let i = 0; i < DATA.relics.length; i++) if (offerable(i, s) && offer.indexOf(i) < 0) pool.push(i);
      for (; k < n && pool.length > 0; k++) { const j = s.rng.next(pool.length); offer[k] = pool[j]; pool.splice(j, 1); }
    }
    s.offer = offer;
    return { offer, ids: offer.map(relicId), state: exportRelic(s) };
  }
  const exportRelic = (s) => Object.assign({}, s, { rng: s.rng.toState() });
  /** Ore price of the next BUY RELIC. */
  function relicCost(o) {
    const s = relicState(o), costs = need().relicBuyCosts;
    return costAfter("orator", costs[Math.min(costs.length - 1, Math.max(0, s.active.length - s.priceFree))], s.active.indexOf(relicIndex("orator")) >= 0);
  }
  /**
   * Relics.Pick: take relic `slot` of the offer. Picking Indecisive also grants a bonus relic at once (granted: its index or -1):
   * deterministic tier, the first of indecisiveOrder that can be offered; other tiers, one draw from the relic stream.
   * Relics in the offer on screen and the ones in indecisiveSkips are never the bonus.
   */
  function pickRelic(o, slot) {
    need();
    const s = relicState(o), r = s.offer[slot];
    if (r === undefined || r < 0) return { granted: -1, state: exportRelic(s) };
    s.active.push(r);
    let granted = -1;
    if (DATA.relics[r].id === "indecisive") {
      const eligible = (i) => offerable(i, s) && s.offer.indexOf(i) < 0 && DATA.indecisiveSkips.indexOf(DATA.relics[i].id) < 0;
      if (s.deterministic) { for (const i of s.indecisiveOrder) if (eligible(i)) { granted = i; break; } }
      else { const list = []; for (let i = 0; i < DATA.relics.length; i++) if (eligible(i)) list.push(i); if (list.length) granted = list[s.rng.next(list.length)]; }
      if (granted >= 0) { s.active.push(granted); s.priceFree++; }
    }
    return { granted, state: exportRelic(s) };
  }
  /** Relics.GrantRandom in the deterministic tier (the wave-5 talent relic): the first of grantOrder not owned. In other tiers the game uses Unity's generator, which is not modelled: returns null there. */
  function grantRandomRelic(o) {
    const s = relicState(o);
    if (!s.deterministic) return null;
    for (const i of s.grantOrder) if (s.active.indexOf(i) < 0) { s.active.push(i); return { granted: i, state: exportRelic(s) }; }
    return { granted: -1, state: exportRelic(s) };
  }

  // ------------------------------------------------------------------------------------------
  // Crystal letter-upgrade cards (GameController.OpenCards / RollCrystalCard / RerollCard / ApplyCard)
  // ------------------------------------------------------------------------------------------
  const TIER_NAME = ["", "silver", "gold", "diamond"];
  const TIER_MULT = [f(1), f(1), f(1.6), f(2.65)];
  const typeFromKey = (key) => { const b = BUFFS.find((x) => x.key === key); return b ? b.index : 0; };
  const clamp01 = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
  /** Chance an aura type is kept when rolled for this letter: 25% for 1-point letters up to 70% for 10-point ones. */
  const auraKeepChance = (letter) => f(f(0.25) + f(f(f(0.7) - f(0.25)) * clamp01(f((VALUE[letter] - 1) / f(9)))));
  function crystalScale(letter) {
    const v = VALUE[letter], m = v === 1 ? f(1.6) : v >= 2 && v <= 4 ? f(1.15) : v === 5 ? f(1) : f(0.65);
    return f(f(v * m) / f(3));
  }
  /** GameController.CrystalTierValue: the size of a letter upgrade. type = index into buffs; tier 1 silver, 2 gold, 3 diamond. */
  function crystalTierValue(letter, type, tier) {
    need();
    let x = f(f(19.5) * crystalScale(letter));
    x = f(x * BUFFS[type].perBudget); x = f(x * BUFFS[type].scale); x = f(x * TIER_MULT[tier >= 3 ? 3 : tier === 2 ? 2 : 1]);
    return Math.max(f(0.25), f(roundHalfEven(f(x * 4)) / 4));
  }
  function rollBuffType(letter, rng) {
    let t = rng.next(BUFFS.length);
    if (BUFFS[t].aura && rng.nextDouble() > auraKeepChance(letter)) do t = rng.next(BUFFS.length); while (BUFFS[t].aura);
    return t;
  }
  function randomBuffType(letter, rng) {
    let t = rollBuffType(letter, rng);
    if (BUFFS[t].harvest && rng.nextDouble() > 0.75) do t = rollBuffType(letter, rng); while (BUFFS[t].harvest);
    return t;
  }
  const tierOfLetter = (buffs, c) => (buffs[c] ? buffs[c].tier : 0);
  const lettersAtTier = (buffs, tier) => Array.from(ANY).sort().filter((c) => tierOfLetter(buffs, c) === tier);
  const diamondUpgradable = (buffs) => lettersAtTier(buffs, 2).filter((c) => !BUFFS[typeFromKey(buffs[c].key)].harvest);
  const dKey = (letter, type, tier) => letter + "|" + type + "|" + tier;
  /** GameController.RollCrystalCard: card i of the draft, avoiding the letters in `shown`. Returns false when nothing can be offered. */
  function rollCrystalCard(d, i, shown) {
    const cu = d.crystalUpgrades, buffs = d.buffs, rng = d.rng;
    const avail = Array.from(ANY).sort().filter((c) => !buffs[c] && !shown.has(c));
    let ups = [];
    if (cu >= 2 || avail.length === 0) ups = ups.concat(lettersAtTier(buffs, 1));
    if (cu >= 6) ups = ups.concat(diamondUpgradable(buffs));
    ups = ups.filter((c) => !shown.has(c)).filter((c) => !d.discarded.has(dKey(c, typeFromKey(buffs[c].key), tierOfLetter(buffs, c) + 1)));
    if (!avail.length && !ups.length) return false;
    const upgradeChance = Math.min(f(0.65), f(f(0.25) + f(f(0.05) * Math.max(0, cu - 2))));
    let card = null;
    if (avail.length > 0 && !(ups.length > 0 && rng.nextDouble() < upgradeChance)) {
      while (avail.length > 0) {
        const letter = avail[rng.next(avail.length)];
        const goldStart = cu >= 8 ? rng.nextDouble() < Math.min(f(0.5), f(f(0.15) + f(f(0.05) * (cu - 8)))) : false;
        const tierFor = (t) => (BUFFS[t].harvest || goldStart ? 2 : 1);
        let t = randomBuffType(letter, rng);
        for (let k = 0; k < 8 && d.discarded.has(dKey(letter, t, tierFor(t))); k++) t = randomBuffType(letter, rng);
        const tier = tierFor(t);
        if (!d.discarded.has(dKey(letter, t, tier))) { card = { letter, type: t, tier, upgrade: false, old: 0 }; break; }
        avail.splice(avail.indexOf(letter), 1);
      }
    }
    if (!card) {
      if (!ups.length) return false;
      const c = ups[rng.next(ups.length)];
      card = { letter: c, type: typeFromKey(buffs[c].key), tier: tierOfLetter(buffs, c) + 1, upgrade: true, old: buffs[c].value };
    }
    card.value = crystalTierValue(card.letter, card.type, card.tier);
    card.key = BUFFS[card.type].key; card.title = BUFFS[card.type].title; card.tierName = TIER_NAME[card.tier];
    d.cards[i] = card;
    return true;
  }
  /** Crystal price of the next UPGRADE LETTERS after `bought` paid drafts: 8, 16, 32, 64, then x 1.35 each. Halved by the Crystalline relic. */
  const crystalDraftCost = (bought, crystalline) => costAfter("crystalline", tableCost("crystalDraftCosts", 4, bought), crystalline);
  /**
   * GameController.OpenCards(crystal): the UPGRADE LETTERS draft.
   *   rng               the attempt's card stream (GameController._cardRng), a NetRandom or a state; or draftSeed
   *   crystalUpgrades   paid drafts so far (GameController._crystalUpgrades)
   *   buffs             letters already upgraded: { A: { key, value, tier } } (LetterBuffs)
   *   free              a free draft (the wave-5 talent) does not raise crystalUpgrades
   *   crystalline       the Crystalline relic is owned (price only)
   *   mods              level rules (noLetterUpgradeRerolls)
   * Returns a draft: { cards: [{ letter, type, key, title, tier, tierName, upgrade, value, old }], cost, crystalUpgrades (after),
   *   buffs, rng (state after), ... }. A card with upgrade = true raises a letter already upgraded to its next tier.
   * Up to three cards; fewer when fewer letters can be offered. Feed the draft to rerollCard and takeCard.
   */
  function rollCards(o) {
    need();
    const d = {
      rng: o.rng ? asRandom(o.rng).clone() : draftStream(o.draftSeed | 0, SALT.card), crystalUpgrades: o.crystalUpgrades || 0,
      buffs: Object.assign({}, o.buffs), cards: [], discarded: new Set(), rerolled: [false, false, false], noRerolls: normalizeMods(o.mods).noLetterUpgradeRerolls,
    };
    const fresh = Array.from(ANY).filter((c) => !d.buffs[c]).length, silver = lettersAtTier(d.buffs, 1).length, gold = diamondUpgradable(d.buffs).length;
    d.cost = 0;
    if (!fresh && !silver && !gold) return finishDraft(d, false);         // nothing left to upgrade: the button does nothing
    d.cost = o.free ? 0 : crystalDraftCost(d.crystalUpgrades, !!o.crystalline);
    // Gold letters only count from the sixth paid draft on. Before that, with nothing else left, the game still takes the
    // crystal and opens a draft with no cards.
    const n = fresh + silver + (d.crystalUpgrades < 6 ? 0 : gold), count = Math.min(3, Math.max(1, n)), shown = new Set();
    for (let i = 0; i < count; i++) { if (!rollCrystalCard(d, i, shown)) break; shown.add(d.cards[i].letter); }
    if (!o.free) d.crystalUpgrades++;
    return finishDraft(d, true);
  }
  const finishDraft = (d, opened) => Object.assign({}, d, { opened, rng: d.rng.toState(), discarded: Array.from(d.discarded), cards: d.cards.map((c) => Object.assign({}, c)) });
  const resumeDraft = (d) => Object.assign({}, d, { rng: asRandom(d.rng).clone(), discarded: new Set(d.discarded), cards: d.cards.map((c) => Object.assign({}, c)), rerolled: d.rerolled.slice(), buffs: Object.assign({}, d.buffs) });
  /** GameController.RerollCard: each card can be rerolled once (never under "letter upgrades cannot be rerolled"). What it showed is not offered again in this draft. */
  function rerollCard(draft, i) {
    const d = resumeDraft(draft);
    if (!d.cards[i] || d.rerolled[i] || d.noRerolls) return finishDraft(d, true);
    d.rerolled[i] = true;
    d.discarded.add(dKey(d.cards[i].letter, d.cards[i].type, d.cards[i].tier));
    const shown = new Set(d.cards.map((c) => c.letter));
    if (!rollCrystalCard(d, i, shown)) { shown.delete(d.cards[i].letter); rollCrystalCard(d, i, shown); }
    return finishDraft(d, true);
  }
  /** GameController.ApplyCard: take card i. Returns the letter upgrades after it ({ A: { key, value, tier } }). */
  function takeCard(draft, i) {
    const c = draft.cards[i], buffs = Object.assign({}, draft.buffs);
    if (c) buffs[c.letter] = { key: c.key, value: c.value, tier: c.tier };
    return buffs;
  }
  /**
   * LetterBuffs.Snapshot: what the upgraded letters of a word add to it when it is built, once per occurrence of the letter.
   * Returns { damage, range, armor, hp, harvest_amount, harvest_reduce, attack_speed, specials: { name: value }, letters: [...] }.
   */
  function letterBonus(word, buffs) {
    const out = { damage: 0, range: 0, armor: 0, hp: 0, harvest_amount: 0, harvest_reduce: 0, attack_speed: 0, specials: {}, letters: [] };
    for (const c of letters(word)) {
      const b = buffs && buffs[c];
      if (!b) continue;
      out.letters.push({ letter: c, key: b.key, value: b.value, tier: b.tier });
      if (b.key in out && b.key !== "specials" && b.key !== "letters") out[b.key] = f(out[b.key] + b.value);
      else out.specials[b.key] = f((out.specials[b.key] || 0) + b.value);
    }
    return out;
  }

  // ------------------------------------------------------------------------------------------
  // Hint (RackHint) and word tags (EscapeMenu.ComputeTags)
  // ------------------------------------------------------------------------------------------
  const HINT = { costs: [0, 50, 125, 250, 500], kindOrder: ["tower", "harvester", "mod"], resourceTags: ["wood", "ore", "crystal"], maxTags: 8 };
  const DELTA_TAG = { damage: "damage", range: "range", attack_speed: "atk speed", armor: "armor", toughness: "health", harvest_amount: "harvest amt", harvest_speed: "harvest speed", harvest_range: "harvest range" };
  const RES_TAG = [[1, "wood"], [2, "ore"], [4, "crystal"]];
  const isCursed = (db, i) => { const t = db.tok[i]; return !!t && (t.charCodeAt(0) === 90 || t.indexOf(" Z") >= 0); };
  const hintKindOf = (db, i) => (db.kind[i] === 0 ? "tower" : db.kind[i] === 1 ? "harvester" : "mod");
  /**
   * The tags the game gives a word (dictionary chips, hint tags), from the engine's word data.
   * A tower or harvester is tagged for each stat above its kind's plain value, for each special, and a harvester for each resource.
   * A modifier is tagged for each stat it raises and each special it grants. Cursed words are not in the game's word table; they get their kind only.
   */
  function tagsOf(db, i) {
    const k = db.kind[i], tags = [hintKindOf(db, i)], meta = db.meta, rest = db.tok[i];
    if (isCursed(db, i)) return tags;
    if (k === 0) {
      const b = meta.base.T;
      if (db.arm[i] > f(f(b.a) + f(0.05))) tags.push("armor");
      if (db.hp[i] > f(f(b.h) + f(0.5))) tags.push("health");
      if (db.dmg[i] > f(f(b.d) + f(0.05))) tags.push("damage");
      if (db.rng[i] > f(f(b.r) + f(0.05))) tags.push("range");
      if (db.ivl[i] < f(f(b.i) - f(0.01))) tags.push("atk speed");
    } else if (k === 1) {
      const b = meta.base.H;
      if (db.arm[i] > f(f(b.a) + f(0.05))) tags.push("armor");
      if (db.hp[i] > f(f(b.h) + f(0.5))) tags.push("health");
      if (db.amt[i] > f(f(b.m) + f(0.05))) tags.push("harvest amt");
      if (db.ivl[i] < f(f(b.i) - f(0.01))) tags.push("harvest speed");
      if (db.rng[i] > f(f(b.r) + f(0.05))) tags.push("harvest range");
      for (const [bit, name] of RES_TAG) if (db.res[i] & bit) tags.push(name);
    }
    if (rest) for (const tk of rest.split(" ")) {
      const c = tk.charAt(0);
      if (c <= "Z") { const name = meta.specials[c]; if (name && tags.indexOf(name) < 0) tags.push(name); }
      else if (k >= 2) {
        const mult = tk.charAt(1) === "*", v = f(+tk.slice(2));
        if (mult ? v > f(1.001) : v > f(0.001)) { const t = DELTA_TAG[meta.deltas[c]]; if (t && tags.indexOf(t) < 0) tags.push(t); }
      }
    }
    return tags;
  }
  /**
   * new RackHint(letters, allowed): what the HINT button can choose from.
   *   rackLetters  the rack plus the letters being spelled
   *   allowed      optional (wordIndex) => boolean for the level's word rules (BabbleEngine.wordRuleFail) and, under
   *                "each new modifier needs a unique word length", a modifier length already on the board
   * Words of 3 letters or more that the letters can spell, never cursed words.
   * Returns { kinds: the kinds with at least one word, in the game's order, byKind: { tower: [word indexes], ... } }.
   * In the game: the first hint of a level is free, then 50, 125, 250 and 500 crystal (five hints a level). Opening the hint
   * and choosing a kind shows up to eight of that kind's tags; closing it before a word is revealed refunds the price and the use.
   */
  function hintOptions(db, rackLetters, allowed) {
    const have = new Uint8Array(26); let n = 0;
    for (const c of letters(rackLetters)) { have[c.charCodeAt(0) - 65]++; n++; }
    const byKind = { tower: [], harvester: [], mod: [] }, counts = db.counts;
    for (let i = 0; i < db.n; i++) {
      const L = db.len[i];
      if (L < 3 || L > n) continue;
      let ok = true;
      for (let k = 0, p = i * 26; k < 26; k++, p++) if (counts[p] > have[k]) { ok = false; break; }
      if (!ok || isCursed(db, i) || (allowed && !allowed(i))) continue;
      byKind[hintKindOf(db, i)].push(i);
    }
    return { kinds: HINT.kindOrder.filter((k) => byKind[k].length > 0), byKind };
  }
  const hintKinds = (db, rackLetters, allowed) => hintOptions(db, rackLetters, allowed).kinds;
  /**
   * RackHint.ChooseKind: every tag found among the kind's words. The game shows at most eight: for harvesters the resources
   * (wood, ore, crystal) come first, the rest are in random order.
   * Returns { tags: all of them (resources first, then by number of words), counts: { tag: words } }.
   */
  function hintTags(db, options, kind) {
    const counts = {};
    for (const i of options.byKind[kind] || []) for (const t of tagsOf(db, i)) if (HINT.kindOrder.indexOf(t) < 0) counts[t] = (counts[t] || 0) + 1;
    const first = kind === "harvester" ? HINT.resourceTags.filter((t) => counts[t]) : [];
    const rest = Object.keys(counts).filter((t) => first.indexOf(t) < 0).sort((a, b) => counts[b] - counts[a] || (a < b ? -1 : 1));
    return { tags: first.concat(rest), counts, shown: HINT.maxTags };
  }
  /**
   * RackHint.ChooseTag: the words a hint for this kind and tag reveals one of (tag null = any word of the kind).
   * The game picks one at random with weight = length squared. Returns [{ i, word, weight, chance }], most likely first.
   */
  function hintWords(db, options, kind, tag) {
    const list = [];
    let total = 0;
    for (const i of options.byKind[kind] || []) {
      if (tag && tagsOf(db, i).indexOf(tag) < 0) continue;
      const w = db.len[i] * db.len[i];
      total += w; list.push({ i, word: db.words[i], weight: w });
    }
    for (const e of list) e.chance = e.weight / total;
    return list.sort((a, b) => b.weight - a.weight || (a.word < b.word ? -1 : 1));
  }
  /** Crystal price of the next hint after `used` hints this level (-1 when none is left). discountPct = the communal hint discount, 0 to 1. */
  function hintCost(used, discountPct) { return used < HINT.costs.length ? roundHalfEven(f(f(HINT.costs[used]) * f(f(1) - f(discountPct || 0)))) : -1; }

  // ------------------------------------------------------------------------------------------
  // Quests (Quests.Init, SpawnMinor, ClaimMinor). A level's quests come from the level word alone.
  // ------------------------------------------------------------------------------------------
  const QUEST = { salt: 5367162, majorSalt: 2784657, rewardSalt: 3936254, unlockRank: 4, hold: { 13: ["wood", 1250], 14: ["ore", 1250], 15: ["crystal", 1000] } };
  const QUEST_TARGET = [13, 3, 5, 7, 12, 5, 3, 15, 12, 10, 7, 4, 3, 1250, 1250, 1000, 1, 2, 1, 2, 1, 1, 1, 3, 2, 1, 4, 3, 1, 5, 1, 1, 1, 6];
  const QUEST_LETTERS = { 1: "QXJZ", 2: "FHVWYK", 3: "DGBCMP" };
  const maxRepeat = (w) => { let m = 0; for (const c of w) { let n = 0; for (const d of w) if (d === c) n++; if (n > m) m = n; } return m; };
  const distinctVowels = (w) => new Set(Array.from(w.toUpperCase()).filter((c) => VOWELS.indexOf(c) >= 0)).size;
  /** GameController.WordRuleFail as yes/no: may this word be built under the level's word rules? m = normalizeMods(...). Y counts as a vowel and as a consonant for the start and end rules. */
  function wordAllowed(word, m) {
    const w = word.toUpperCase(), L = w.length;
    if (L < Math.max(3, m.minWordLen)) return false;
    if (m.requiredLetter && w.indexOf(m.requiredLetter) < 0) return false;
    if (m.minScrabbleSum) { let p = 0; for (const c of w) p += VALUE[c] || 0; if (p < m.minScrabbleSum) return false; }
    if (m.valuableLettersRequired) { let n = 0; for (const c of w) if ((VALUE[c] || 0) >= m.valuableLetterMin) n++; if (n < m.valuableLettersRequired) return false; }
    if (m.requireDoubleLetter || m.forbidDoubleLetter) { const rep = maxRepeat(w) >= 2; if (m.requireDoubleLetter && !rep) return false; if (m.forbidDoubleLetter && rep) return false; }
    const a = w[0], z = w[L - 1], v5 = (c) => VOWELS.indexOf(c) >= 0;
    if (m.wordsStartVowel && !(v5(a) || a === "Y")) return false;
    if (m.wordsStartConsonant && v5(a)) return false;
    if (m.wordsEndVowel && !(v5(z) || z === "Y")) return false;
    if (m.wordsEndConsonant && v5(z)) return false;
    return true;
  }
  /** Quests.ScaleMajorCount: a major quest's count below Very Hard, scaled by the tier's number of waves. */
  function scaleMajorCount(kind, target, difficulty) {
    if (difficulty >= 4 || kind === 32) return target;
    const w = need().tierWaves;
    return Math.max(1, Math.ceil(f(f(f(target) * f(f(w[difficulty]) / f(w[4]))) - f(0.001))));
  }
  /** Quests.EligibleKind without the three "hold a resource" kinds, which depend on the map. */
  function questEligible(k, m) {
    const bothEnds = (m.wordsStartVowel && m.wordsEndConsonant) || (m.wordsStartConsonant && m.wordsEndVowel), noRepeat = m.forbidDoubleLetter || m.uniqueRackLetters;
    switch (k) {
      case 1: return false;
      case 2: case 3: case 4: case 10: return !m.letterExhaustion;
      case 5: case 6: case 11: case 31: return !m.letterExhaustion && !m.noOnePointConsonants;
      case 7: case 8: case 9: return m.minWordLen <= k - 4 && !m.minScrabbleSum && !m.letterExhaustion;
      case 16: return !m.noOnePointConsonants;
      case 17: case 18: case 19: return !noRepeat;
      case 21: return !m.wordsStartVowel && !m.wordsEndVowel && (!m.requiredLetter || VOWELS.indexOf(m.requiredLetter) < 0);
      case 22: return !m.minScrabbleSum && !m.valuableLettersRequired && !(m.wordsStartConsonant && m.wordsEndConsonant) && (!m.requiredLetter || "AEIOUY".indexOf(m.requiredLetter) >= 0);
      case 23: return !noRepeat && !bothEnds;
      case 24: return !noRepeat && !bothEnds && m.minWordLen <= 3;
      case 26: return !m.oneModPerTower && !m.moddedTowerLimit;
      case 33: return !m.letterExhaustion;
      default: return true;
    }
  }
  function pickGoalWord(candidates, rng, m) {
    if (m.letterExhaustion) return null;
    const list = candidates.filter((w) => wordAllowed(w, m) && !(m.noOnePointConsonants && /[lnstr]/i.test(w)) && !(m.uniqueRackLetters && maxRepeat(w) >= 2) && !(m.oneVowelPerRound && distinctVowels(w) > 1));
    return list.length ? list[rng.next(list.length)] : null;
  }
  let MYSTERY = null;
  function makeQuest(k, major, rng, m, difficulty) {
    const q = { kind: k, name: DATA.questKindNames[k], major, target: QUEST_TARGET[k], letter: "", word: "", rewardStat: 0 };
    if (QUEST_LETTERS[k]) q.letter = QUEST_LETTERS[k][rng.next(QUEST_LETTERS[k].length)];
    else if (k === 4) { const pool = m.noOnePointConsonants ? "AEIOU" : "AEIOULNSTR"; q.letter = pool[rng.next(pool.length)]; }
    else if (k === 25 || k === 28) {
      if (!MYSTERY) MYSTERY = DATA.questMysteryWords.split(" ");
      q.word = pickGoalWord(k === 25 ? DATA.questGoalWords : MYSTERY, rng, m);
      if (!q.word) return null;
    }
    if (major) q.target = scaleMajorCount(k, q.target, difficulty);
    return q;
  }
  function spawnMinor(st) {
    const n = st.order.length;
    for (let tries = 0; tries < Math.max(1, n); tries++) {
      if (!n) return;
      const k = st.order[st.cursor % n];
      st.cursor++;
      if (st.minors.some((q) => q.kind === k)) continue;
      const q = makeQuest(k, false, st.rng, st.mods, st.difficulty);
      if (!q) continue;
      let r = st.rewardRng.next(DATA.questMinorStats.reduce((sum, e) => sum + e[1], 0)), stat = "Damage";
      for (const [name, weight] of DATA.questMinorStats) { if (r < weight) { stat = name; break; } r -= weight; }
      q.rewardStat = ["Damage", "Health", "Range", "Armor"].indexOf(stat); q.reward = stat;
      st.minors.push(q);
      return;
    }
  }
  const exportQuests = (st) => Object.assign({}, st, { rng: st.rng.toState(), rewardRng: st.rewardRng.toState(), minors: st.minors.map((q) => Object.assign({}, q)), order: st.order.slice() });
  /**
   * Quests.Init: the quests a level starts with. Quests need rank 4 (Archivist).
   *   levelWord, difficulty (0-7), mods (level rules: object or mod texts)
   *   mapSupply   optional { wood, ore, crystal }: the total held by the map's resource nodes. Three major quests
   *               (hold 1250 wood, 1250 ore or 1000 crystal, scaled below Very Hard) are only given when the map holds that much.
   *               Left out, they are passed over and listed in majorIf.
   * Returns {
   *   major      the major quest, or null: { kind, name, target, letter, word }
   *   majorIf    [{ kind, name, resource, target }]: "hold" quests that come before `major` in the level's order; the first whose
   *              resource the map has enough of is the major quest instead
   *   minors     the two minor quests showing: { kind, name, target, word, reward ("Damage" | "Health" | "Range" | "Armor") }.
   *              word is the hidden word of a MYSTERY WORD quest, or the word a "MAKE '...'" quest names.
   *   order      the level's order of minor quest kinds; a claimed quest is replaced by the next kind in it that is not showing
   *   rng, rewardRng, cursor, claimed   state for claimMinorQuest
   * }
   */
  function levelQuests(o) {
    need();
    const m = normalizeMods(o.mods), seed = stableSeed(o.levelWord), difficulty = o.difficulty | 0;
    const st = {
      levelWord: String(o.levelWord).toLowerCase(), difficulty, mods: m, rng: new NetRandom((seed ^ QUEST.salt) & 0x7fffffff), rewardRng: new NetRandom((seed ^ QUEST.rewardSalt) & 0x7fffffff),
      major: null, majorIf: [], minors: [], order: [], cursor: 0, claimed: 0,
    };
    if ((o.rank === undefined ? 8 : o.rank) < QUEST.unlockRank) return exportQuests(st);
    const mrng = new NetRandom((seed ^ QUEST.majorSalt) & 0x7fffffff), list = DATA.questMajorKinds.slice();
    for (let i = list.length - 1; i > 0; i--) { const j = mrng.next(i + 1), x = list[i]; list[i] = list[j]; list[j] = x; }
    const supply = typeof o.mapSupply === "number" ? { wood: o.mapSupply, ore: o.mapSupply, crystal: o.mapSupply } : o.mapSupply;
    for (const k of list) {
      if (QUEST.hold[k]) {
        const [res, base] = QUEST.hold[k], needs = scaleMajorCount(k, base, difficulty);
        if (!supply) { st.majorIf.push({ kind: k, name: DATA.questKindNames[k], resource: res, target: needs }); continue; }
        if ((supply[res] || 0) < needs) continue;
      } else if (!questEligible(k, m)) continue;
      const q = makeQuest(k, true, mrng, m, difficulty);
      if (q) { st.major = q; break; }
    }
    st.order = DATA.questMinorKinds.filter((k) => questEligible(k, m));
    for (let i = st.order.length - 1; i > 0; i--) { const j = st.rng.next(i + 1), x = st.order[i]; st.order[i] = st.order[j]; st.order[j] = x; }
    spawnMinor(st); spawnMinor(st);
    return exportQuests(st);
  }
  /** Quests.ClaimMinor: minor quest `slot` (0 or 1) is claimed; the next one of the level's order appears. Returns the new state. */
  function claimMinorQuest(state, slot) {
    const st = Object.assign({}, state, { rng: asRandom(state.rng).clone(), rewardRng: asRandom(state.rewardRng).clone(), minors: state.minors.map((q) => Object.assign({}, q)), order: state.order.slice() });
    if (!st.minors[slot]) return exportQuests(st);
    st.minors.splice(slot, 1);
    st.claimed++;
    spawnMinor(st);
    return exportQuests(st);
  }
  /** Quests.ClaimMajor: counts as a claim (rewards grow every third claim); no new major quest appears. */
  const claimMajorQuest = (state) => Object.assign({}, state, { major: null, claimed: state.claimed + 1 });
  /**
   * Quests.MinorRewardValue: what a minor quest gives when claimed after `claimed` earlier claims (major or minor):
   * 5 + claimed / 3 (whole) damage to all towers, or the same budget as health, range or armor for all buildings.
   * minorQuestPct = the communal "stats from minor quests" bonus, 0 to 1.25.
   */
  function minorRewardValue(stat, claimed, minorQuestPct) {
    const c = need().balanceCost, dmg = f(f(5 + Math.trunc((claimed || 0) / 3)) * f(f(1) + f(minorQuestPct || 0)));
    if (stat === "Damage" || stat === 0) return roundHalfEven(dmg);
    const budget = f(dmg * f(c.damage)), v = f(budget / f(stat === "Health" || stat === 1 ? c.toughness : stat === "Range" || stat === 2 ? c.range : c.armor));
    return stat === "Health" || stat === 1 ? roundHalfEven(v) : Math.max(0.25, roundHalfEven(f(v * 4)) / 4);
  }

  // ------------------------------------------------------------------------------------------
  // Word mastery (WordMastery)
  // ------------------------------------------------------------------------------------------
  const MASTERY = { bonus: f(1.4), goals: ["solo", "score", "major"], unlockRank: 5, allDone: 7, saveKey: "sns_mastery_v3" };
  const up = (v, base) => (v > base ? f(base + f(f(v - base) * MASTERY.bonus)) : v);
  const down = (v, base) => (v < base ? Math.max(f(0.05), f(base - f(f(base - v) * MASTERY.bonus))) : v);
  /**
   * WordMastery.Apply: the stats of a mastered tower or harvester. Every stat that beats its kind's plain value has its lead
   * multiplied by 1.4, and every special is multiplied by 1.4. Modifiers gain nothing. Applies whenever the word is built,
   * from the rack or the loadout.
   *   def   { kind: "TOWER" | "HARVESTER", health, armor, damage, range, attackInterval, harvestAmount, harvestRange, harvestInterval, specials: [[name, value]] }
   *   base  the same stat names for the kind (data/sim.json defaults, or meta.base of the word data)
   */
  function masteredStats(def, base) {
    const kind = def.kind === "T" ? "TOWER" : def.kind === "H" ? "HARVESTER" : def.kind, o = Object.assign({}, def, { mastered: false });
    if (kind !== "TOWER" && kind !== "HARVESTER") return o;
    o.health = up(f(def.health), f(base.health)); o.armor = up(f(def.armor), f(base.armor));
    if (kind === "TOWER") {
      o.damage = up(f(def.damage), f(base.damage)); o.range = up(f(def.range), f(base.range)); o.attackInterval = down(f(def.attackInterval), f(base.attackInterval));
    } else {
      o.harvestAmount = up(f(def.harvestAmount), f(base.harvestAmount)); o.harvestRange = up(f(def.harvestRange), f(base.harvestRange)); o.harvestInterval = down(f(def.harvestInterval), f(base.harvestInterval));
    }
    if (def.specials) o.specials = def.specials.map((s) => (Array.isArray(s) ? [s[0], f(f(s[1]) * MASTERY.bonus)] : Object.assign({}, s, { value: f(f(s.value) * MASTERY.bonus) })));
    o.mastered = true;
    return o;
  }
  /** The same for word i of the engine's data: { damage, range, interval, health, armor, amount, specials: [[name, value]] } in the page's numbers, or null for a modifier or cursed word. */
  function masteredWord(db, i) {
    const k = db.kind[i];
    if (k > 1 || isCursed(db, i)) return null;
    const b = k === 0 ? db.meta.base.T : db.meta.base.H, specials = [];
    if (db.tok[i]) for (const tk of db.tok[i].split(" ")) if (tk.charAt(0) <= "Z") specials.push([db.meta.specials[tk.charAt(0)], f(f(+tk.slice(1)) * MASTERY.bonus)]);
    const o = { health: up(db.hp[i], f(b.h)), armor: up(db.arm[i], f(b.a)), specials };
    if (k === 0) { o.damage = up(db.dmg[i], f(b.d)); o.range = up(db.rng[i], f(b.r)); o.interval = down(db.ivl[i], f(b.i)); }
    else { o.amount = up(db.amt[i], f(b.m)); o.range = up(db.rng[i], f(b.r)); o.interval = down(db.ivl[i], f(b.i)); }
    return o;
  }
  /** WordMastery.ScoreTarget: the score the second goal asks for, by the tier (0-7) of the word being mastered. */
  const masteryScoreTarget = (tier) => roundHalfEven(f(f(30 + 5 * tier) * f(0.75)));
  /** data/mastery.txt: line k holds the three goal levels of the k-th level word of words.txt, as level numbers in base 36 ("-" = none). */
  function parseMastery(text, db) {
    const lines = text.split("\n");
    if (!lines[lines.length - 1]) lines.pop();
    if (lines.length !== db.nLevels) throw new Error("Mastery data does not match word data");
    const levelWord = new Int32Array(db.nLevels);
    for (let i = 0; i < db.n; i++) if (db.levelLine[i] >= 0) levelWord[db.levelLine[i]] = i;
    return { lines, levelWord };
  }
  /**
   * WordMastery.GoalsFor: the three goals of level word i (a word is mastered when all three are done, with the word in the loadout):
   *   solo    clear `level` with this word as the only word in the loadout
   *   score   score `score` or more on `level` with this word in the loadout
   *   major   clear `level` and complete its major quest with this word in the loadout
   * Returns [{ type, level (word index or -1), word, score? }] or null when the word is not a level word.
   */
  function masteryGoals(db, mastery, i) {
    const k = db.levelLine[i];
    if (k < 0 || !mastery.lines[k]) return null;
    return mastery.lines[k].split(" ").map((cell, g) => {
      const lv = cell === "-" ? -1 : mastery.levelWord[parseInt(cell, 36)];
      const goal = { type: MASTERY.goals[g], level: lv, word: lv < 0 ? "" : db.words[lv] };
      if (g === 1) goal.score = masteryScoreTarget(db.tier[i]);
      return goal;
    });
  }
  /**
   * The game's save.json ({ keys: [...], values: [...] }) as { key: value }, plus what the page can use:
   *   rank, talents (option picked per row, -1 = none), rackBonus, unlocked (level words), lastLoadout,
   *   mastery { word: bit mask of goals done: 1 solo, 2 score, 4 major; 7 = mastered }, mastered (words)
   */
  function readSave(text) {
    const raw = typeof text === "string" ? JSON.parse(text) : text, data = {};
    (raw.keys || []).forEach((k, n) => { data[k] = raw.values[n]; });
    const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
    const rank = parseInt(data.sns_rank_v2 || "0", 10) || 0;
    const talents = list(data.sns_talents_v3).map((x) => parseInt(x, 10));
    const mastery = {};
    for (const e of list(data[MASTERY.saveKey])) { const c = e.lastIndexOf(":"), m = parseInt(e.slice(c + 1), 10); if (c > 0 && !isNaN(m)) mastery[e.slice(0, c).toLowerCase()] = m; }
    for (const e of list(data.sns_mastery_v2)) { const c = e.lastIndexOf(":"); if (c > 0 && parseInt(e.slice(c + 1), 10) === 15) mastery[e.slice(0, c).toLowerCase()] = MASTERY.allDone; }
    // A talent row counts once its rank is reached (row r needs rank r + 1). Rows 2 and 3, option 0: +2 starting rack size each.
    const picked = (row, opt) => rank >= row + 1 && talents[row] === opt;
    return {
      data, rank, talents, rackBonus: (picked(2, 0) ? 2 : 0) + (picked(3, 0) ? 2 : 0), eloquent: picked(4, 0),       // row 4, option 0: +25% meta-word effect
      unlocked: list(data.sns_unlocked_v1).map((w) => w.toLowerCase()), lastLoadout: list(data.sns_last_loadout_v1).map((w) => w.toLowerCase()),
      mastery, mastered: Object.keys(mastery).filter((w) => mastery[w] === MASTERY.allDone),
      masteryUnlocked: rank >= MASTERY.unlockRank,
    };
  }

  const api = {
    NetRandom, init, SALT, DETERMINISTIC_TIER, isDeterministicTier, stableSeed, draftStream, levelStream,
    FREQ, VALUE, RACK, weightedPick, produce, vowelChance, drawBalanced, normalizeMods, modsFromTexts, exactCurseChance, tileState, drawTile, rollRoundVowel,
    startingHand, refill, endWave, reroll, scramble, shuffle, rackUpgrade, rackUpgradeCost, scaledCost, costAfter,
    findDraftSeeds, scanSeeds, SEED_K,
    relicDecks, relicState, rollOffer, relicCost, pickRelic, grantRandomRelic, relicIndex, relicId,
    rollCards, rerollCard, takeCard, crystalDraftCost, crystalTierValue, auraKeepChance, letterBonus, TIER_NAME,
    HINT, tagsOf, hintOptions, hintKinds, hintTags, hintWords, hintCost, isCursed,
    QUEST, wordAllowed, questEligible, scaleMajorCount, levelQuests, claimMinorQuest, claimMajorQuest, minorRewardValue,
    MASTERY, masteredStats, masteredWord, masteryScoreTarget, parseMastery, masteryGoals, readSave,
    floatBits, bitsToFloat,
    get data() { return DATA; }, get buffs() { return BUFFS; },
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BabbleSim = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
