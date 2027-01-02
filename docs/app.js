/* Babbletiles interface. Data and rules live in engine.js; this file is state, events and rendering. */
(function () {
  "use strict";
  const E = window.BabbleEngine, CFG = window.BR_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmt = (v, d = 2) => { const s = (+v).toFixed(d); return s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\.$/, ""); };
  const PAGE = 60, RACK_MAX = 45, RACK_COLS = 17;      // the game's rack is 17 slots to a row
  const TIER_COLOR = ["--t0", "--t1", "--t2", "--t3", "--t4", "--t5", "--t6", "--t7"];
  const SLOTS_BY_RANK = [1, 1, 2, 3, 3, 3, 4, 5, 5];
  const KIND_CLASS = (r) => (r.cursed ? "k-C" : "k-" + r.kind);
  const FIRST_STATS = ["damage", "attack_speed", "range", "toughness", "armor", "splash", "slow", "poison", "heal_aura", "burn_aura"];
  // The Rack Finder and the Metaword Finder list towers, harvesters and modifiers in a column each, and a filter that
  // touches one kind only sits at the top of that kind's column. These are the stat chips a column shows before
  // More stats is pressed; a column with few stats shows them all.
  const COL_FIRST = { T: ["damage", "attack_speed", "range", "toughness", "armor", "crit", "splash", "slow"], M: ["damage", "attack_speed", "range", "toughness", "armor", "harvest_amount", "harvest_speed", "slow"] };
  const COL_MANY = { T: "towers", H: "harvesters", M: "modifiers" };
  const COL_LABEL = { T: { attack_speed: "Atk Spd" }, H: { harvest_amount: "Amount", harvest_speed: "Speed" }, M: { attack_speed: "Atk Spd" } };      // shorter names where the column says the rest
  const kindCol = (i) => (db.kind[i] === 0 ? "T" : db.kind[i] === 1 ? "H" : "M");

  let db = null, levels = null, meta = null;
  // The planner lists one difficulty at a time: a press on a difficulty shows that one, and it opens on Abyssal. Beside the
  // eight difficulties are All (every difficulty the chosen rank can play) and Favorites (the words starred in this browser).
  const TIER_OPEN = 6, tiersOnly = (k) => [0, 1, 2, 3, 4, 5, 6, 7].map((x) => (x === k ? 1 : 0)), tiersUpTo = (k) => [0, 1, 2, 3, 4, 5, 6, 7].map((x) => (x <= k ? 1 : 0));
  const SP = window.BabbleSponsors || null;      // sponsored words (sponsors.js); a flag is decoration and never changes results
  const S = {
    mode: "rack", rack: "", kinds: { T: true, H: true, M: true }, res: {}, stats: new Set(), starts: "", ends: "", contains: "",
    minLen: 0, maxLen: 0, sort: "budget", level: "", useAll: false, hideBlocked: true, built: "",
    manual: {}, starter: {}, tiers: tiersOnly(TIER_OPEN), rank: 8, loadout: [], sel: -1,
    shown: { T: PAGE, H: PAGE, M: PAGE, L: PAGE * 2 }, allStats: false,
    quests: [], questAll: false, questKeep: true, adjacent: false, side: "rules",
    rackBase: null, plan: null, tint: {}, save: null, onlyOwned: false,
    pat: "", patShown: "", patBefore: true, patAfter: true, patMaxB: 0, patMaxA: 0, patMirror: false, patCan: false, patTalent: false,      // Metaword Finder: the letters placed, and its options (patMax 0 is no limit)
    colStats: { T: new Set(), H: new Set(), M: new Set() }, colMore: { T: false, H: false, M: false }, colSort: { T: "", H: "", M: "" },      // the stat chips of each column
    questOnly: "",                                   // one quest the list is limited to, while it is pressed
    sem: { text: "", hosts: [], only: true },        // Semantic bonus: the buildings named in the Modifiers column, and whether other modifiers are hidden
    tab: "T",                                        // the column in view where three do not fit side by side
    favs: new Set(), favOnly: false,                 // words starred in this browser, and the planner's Favorites view
    dd: "",                                          // the row of column filters that is open there, as "T-has"
  };
  // A narrow screen is one column wide, and is laid out as the game lays out its own screen: the tiles in a bar along the
  // bottom edge, and the level, its rules and the quests in one line of tabs at the top. The Rack Finder and the Metaword
  // Finder show their three columns one at a time there: a tab picks the column and carries its count, no kind of word is
  // switched off, and each row of a column's filters folds behind a button that opens it as a list of boxes to tick.
  // The planner lists towers and harvesters in one list at every width, so it keeps its Tower and Harvester chips.
  // Tabs pick the column wherever three columns do not fit side by side, which is wider than a narrow screen: a list under
  // COLS_FIT wide, as it is on a small laptop between the level's panel and the details. The width is the pane's own, scroll
  // bar included, so that a list growing long enough to scroll cannot flip the layout: three columns of 200, their two gaps,
  // the pane's padding and room for a scroll bar.
  const narrow = window.matchMedia("(max-width: 900px)"), small = window.matchMedia("(max-width: 560px)"), COLS_FIT = 3 * 200 + 2 * 12 + 2 * 14 + 17;
  // Before the columns give way, the level's panel does: under 1,289 px wide it folds into a line of tabs over the list in the
  // two finders (the styles do that), and a press on a tab opens or folds its panel.
  const folded = window.matchMedia("(max-width: 1288px)");
  let colsFit = true;
  const tabbed = () => S.mode !== "loadout" && (narrow.matches || !colsFit);
  /** Measure the list and keep body.tabbed, which the styles go by. True when it changed. */
  function syncFit() {
    const w = $("results").offsetWidth, was = document.body.classList.contains("tabbed");
    if (w > 0) colsFit = w >= COLS_FIT;
    document.body.classList.toggle("tabbed", tabbed());
    return was !== tabbed();
  }
  /** The tab a link opens on when it names none: Modifiers when it names a building for the semantic bonus, Towers otherwise. */
  const tabDefault = () => (S.sem.hosts.length && S.sem.only ? "M" : "T");
  /** The planner's view by difficulty: "fav", "all" (every difficulty up to the rank's), "t6" for one difficulty, or "mix" for
      a link made when several could be ticked at once. */
  function tierView() {
    if (S.favOnly) return "fav";
    const on = S.tiers.map((x, k) => (x ? k : -1)).filter((k) => k >= 0), cap = Math.min(S.rank, 7);
    if (on.length === 1) return "t" + on[0];
    return on.length === cap + 1 && on.every((k, j) => k === j) ? "all" : "mix";
  }
  /** Favorites are kept in this browser's own storage, and nowhere else. */
  const FAV_KEY = "babbletiles.favorites";
  function loadFavs() {
    S.favs.clear();
    try { const a = JSON.parse(localStorage.getItem(FAV_KEY) || "[]"); if (Array.isArray(a)) for (const w of a) if (typeof w === "string" && /^[a-z]{3,15}$/.test(w)) S.favs.add(w); } catch (e) { /* storage is off: favorites last until the page is closed */ }
  }
  function toggleFav(word) {
    if (S.favs.has(word)) S.favs.delete(word); else { S.favs.add(word); favTold(word); }
    try { localStorage.setItem(FAV_KEY, JSON.stringify([...S.favs])); } catch (e) { /* kept for this visit only */ }
    renderChips(); render(); refreshDetail();
  }
  // A count of favorites across all players needs a counting service, which is set in config.js (favCounter) and is off
  // without it. With it on, the first time this browser stars a word the service is told the word, and nothing else; the
  // count comes back and shows beside the star. A word's count is also asked for when its details open.
  const FAVC = CFG.favCounter && CFG.favCounter.url && CFG.favCounter.namespace ? CFG.favCounter : null, favCount = new Map(), favAsked = new Set();
  const favUrl = (verb, word) => `${String(FAVC.url).replace(/\/+$/, "")}/${verb}/${encodeURIComponent(FAVC.namespace)}/${encodeURIComponent(word)}`;
  function favTold(word) {
    if (!FAVC) return;
    let told = [];
    try { told = JSON.parse(localStorage.getItem(FAV_KEY + ".counted") || "[]"); } catch (e) { told = []; }
    if (!Array.isArray(told) || told.includes(word)) return;      // one count for a word from one browser, however often it is starred
    fetch(favUrl("hit", word)).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (!j || typeof j.value !== "number") return;
      favCount.set(word, j.value); favAsked.add(word);
      try { localStorage.setItem(FAV_KEY + ".counted", JSON.stringify(told.concat(word).slice(-2000))); } catch (e) { /* counted again next visit */ }
      render(); refreshDetail();
    }).catch(() => {});
  }
  function favAsk(word) {
    if (!FAVC || favAsked.has(word)) return;
    favAsked.add(word);
    fetch(favUrl("get", word)).then((r) => (r.ok ? r.json() : r.status === 404 ? { value: 0 } : null)).then((j) => {
      if (!j || typeof j.value !== "number") return;
      favCount.set(word, j.value); render(); refreshDetail();
    }).catch(() => { favAsked.delete(word); });
  }
  /** The star of a word, for a card or the details: pressed when it is a favorite, with the count of players who starred it when that is known. */
  function favHtml(i, word, big) {
    const on = S.favs.has(word), n = favCount.get(word), W = word.toUpperCase();
    return `<button type="button" class="fav${big ? " big" : ""}" data-fav="${i}" aria-pressed="${on ? "true" : "false"}" aria-label="${on ? `${W} is a favorite. Press to take the star off` : `Make ${W} a favorite`}" title="${on ? "A favorite of yours. Press to take the star off." : "Make this a favorite"}${n ? ` Starred by ${n.toLocaleString("en-US")} ${n === 1 ? "player" : "players"}.` : ""}">` +
      `<span aria-hidden="true">${on ? "\u2605" : "\u2606"}</span>${n ? `<small>${n.toLocaleString("en-US")}</small>` : ""}</button>`;
  }
  /** The chosen quests as engine keys, most wanted first ("letter:x" for a use-this-letter quest). */
  const questKeys = () => S.quests.slice();
  const isLetterQuest = (k) => /^letter:[a-z]$/.test(k), isWordQuest = (k) => /^word:[a-z]{3,15}$/.test(k);

  // ------------------------------------------------------------------------------------------
  // Rules in force: the chosen level's plus the hand-set ones
  // ------------------------------------------------------------------------------------------
  function levelInfo() {
    if (!db || !S.level) return null;
    const i = db.index.get(S.level);
    return i === undefined ? null : E.levelOf(db, levels, i);
  }
  function rulesNow(levelOnly) {
    const lv = levelInfo(), r = lv && lv.mods ? E.rulesFrom(lv.mods) : { tiles: [], immune: 0 };
    if (levelOnly) return r;
    const m = S.manual, s = S.starter;
    if (m.minLen > 3) r.minLen = Math.max(r.minLen || 0, m.minLen);
    if (m.minPts > 0) r.minPts = Math.max(r.minPts || 0, m.minPts);
    if (m.valN > 0 && (!r.valN || m.valN > r.valN || m.valMin > r.valMin)) { r.valN = Math.max(r.valN || 0, m.valN); r.valMin = Math.max(r.valMin || 0, m.valMin); }
    if (m.double === "req") r.reqDouble = true;
    if (m.double === "no") r.noDouble = true;
    if (m.start === "v") r.startVowel = true;
    if (m.start === "c") r.startCons = true;
    if (m.end === "v") r.endVowel = true;
    if (m.end === "c") r.endCons = true;
    if (m.letter) r.reqLetter = m.letter;
    if (m.ufirst) r.uniqueTowerFirst = true;
    if (m.ulen) r.uniqueTowerLen = true;
    if (m.umod) r.uniqueModLen = true;
    if (s.double) r.sDouble = true;
    if (s.unique) r.sUnique = true;
    if (s.max6) r.sMaxLen = 6;
    if (s.ends) r.sSameEnds = true;
    if (s.vowel) r.sVowel = true;
    if (s.first) r.sFirst = s.first;
    return r;
  }
  const builtWords = () => S.built.toLowerCase().split(/[^a-z]+/).filter((w) => w && db.index.has(w));

  // ------------------------------------------------------------------------------------------
  // Search and render
  // ------------------------------------------------------------------------------------------
  let last = { ids: new Int32Array(0), blocked: 0 };
  /** The Metaword Finder takes no filters: the letters placed decide its list. The one limit it keeps is the game's
      metaword quest (AN 8+ LETTER META WORD), when that quest was pressed: rows of 8 or more letters. */
  const META_QUEST = "w8p";
  const metaQuestOn = () => S.mode === "meta" && S.questOnly === META_QUEST;
  /** Is anything narrowing the rack's words besides the level and the hand-set restrictions? */
  function filtersActive() { return filterCount() > 0; }
  /** How many filters are on, for the Reset filters button. The planner and the two finders keep their stat filters apart. */
  function filterCount() {
    if (S.mode === "meta") return metaQuestOn() ? 1 : 0;
    const loadout = S.mode === "loadout";
    let n = (loadout ? !(S.kinds.T && S.kinds.H) : !tabbed() && !(S.kinds.T && S.kinds.H && S.kinds.M)) ? 1 : 0;
    n += Object.values(S.res).filter(Boolean).length + (S.starts ? 1 : 0) + (S.ends ? 1 : 0) + (S.contains ? 1 : 0);
    n += (S.minLen > 3 ? 1 : 0) + (S.maxLen > 0 && S.maxLen < 15 ? 1 : 0) + (S.adjacent ? 1 : 0);
    if (loadout) n += S.stats.size + (tierView() !== "t" + TIER_OPEN ? 1 : 0);
    else n += S.colStats.T.size + S.colStats.H.size + S.colStats.M.size + (S.useAll && S.mode === "rack" ? 1 : 0) + (S.questOnly ? 1 : 0) + (semFiltering() ? 1 : 0);
    if (!S.questOnly || loadout) n += S.quests.length > 0 && S.questKeep ? 1 : 0;
    return n;
  }
  /** Does one column have a filter of its own on? */
  const colFiltered = (k) => S.mode !== "meta" && (S.colStats[k].size > 0 || (k === "H" && Object.values(S.res).some(Boolean)) || (k === "M" && semFiltering()));
  /** A column stays in view while a filter of its own has emptied it, so that the filter can be undone there, and the Modifiers column
      while its bonus box is being used, so that the box does not leave with the column half way through a word. */
  const colKept = (k) => colFiltered(k) || (k === "M" && (!!S.sem.text || document.activeElement === $("sem-in")));
  const manualActive = () => { const m = S.manual; return !!(m.minLen > 3 || m.minPts > 0 || m.valN > 0 || m.double || m.start || m.end || m.letter || m.ufirst || m.ulen || m.umod); };
  /** How many words the tiles spell with the filters off: restrictions kept, then without the hand-set ones, then with nothing applied. */
  function looseCounts() {
    const built = builtWords(), count = (rules, apply) => E.search(db, { rack: S.rack, rules, applyWordRules: apply, built }).ids.length;
    return { noFilters: count(rulesNow(), S.hideBlocked), noManual: count(rulesNow(true), S.hideBlocked), all: count(null, false) };
  }
  function runSearch() {
    const rules = rulesNow(), loadout = S.mode === "loadout";
    let kinds = tabbed() ? "" : (S.kinds.T ? "T" : "") + (S.kinds.H ? "H" : "") + (!loadout && S.kinds.M ? "QA" : "");
    if (!kinds) kinds = loadout ? "TH" : "THQA";
    const q = {
      kinds, res: Object.keys(S.res).filter((c) => S.res[c]).join(""),
      starts: S.starts, ends: S.ends, contains: S.contains, minLen: S.minLen, maxLen: S.maxLen,
      rules, sort: S.sort === "alpha" ? "alpha" : S.sort, dir: S.sort === "alpha" ? 1 : -1,
      quests: questKeys(), questAll: S.questAll, questKeep: S.questKeep, adjacent: S.adjacent,
    };
    if (loadout) q.stats = [...S.stats];
    else {
      q.statsBy = { T: [...S.colStats.T], H: [...S.colStats.H], M: [...S.colStats.M] };
      // A quest that is pressed stands alone: only the words that move it are listed, whatever the other quests say.
      if (S.questOnly) Object.assign(q, { quests: [S.questOnly], questAll: false, questKeep: true });
    }
    let res;
    if (S.mode === "meta") {
      Object.assign(q, { kinds: "THQA", res: "", starts: "", ends: "", contains: "", minLen: 0, maxLen: 0, adjacent: false, statsBy: { T: [], H: [], M: [] },
        quests: metaQuestOn() ? [META_QUEST] : [], questAll: false, questKeep: true });
      res = metaSearch(q);
    }
    else if (loadout) {
      res = E.search(db, Object.assign(q, { levelsOnly: true, tiers: S.favOnly ? tiersUpTo(7) : S.tiers, applyStarterRules: true }));
      if (S.favOnly) res.ids = res.ids.filter((i) => S.favs.has(db.words[i]));
    }
    else res = E.search(db, Object.assign(q, { rack: S.rack, useAll: S.useAll, applyWordRules: S.hideBlocked, built: builtWords() }));
    if (!loadout && S.mode !== "meta" && semFiltering()) { const best = semNow(); if (best) res.ids = res.ids.filter((i) => db.kind[i] < 2 || best.has(i)); }
    return res;
  }

  // ------------------------------------------------------------------------------------------
  // Metaword Finder. A row of three or more buildings spells a metaword from their first letters, and every
  // building in the row gains half of that word's bonuses. The player types the letters already placed, with
  // a gap for each empty space; the words that fit are the rows still possible. The level's word rules are
  // not applied to a metaword: it is spelled by buildings, not by tiles.
  // ------------------------------------------------------------------------------------------
  let metaPat = null, metaStarts = null;
  const metaPattern = () => (metaPat && metaPat.text === S.pat ? metaPat : (metaPat = E.patternOf(S.pat)));
  /** Room beside the placed letters for the engine: true for none, a number for at most that many spaces, false for any amount. */
  const patB = () => (!S.patBefore ? true : S.patMaxB > 0 ? S.patMaxB : false), patA = () => (!S.patAfter ? true : S.patMaxA > 0 ? S.patMaxA : false);
  const metaOpts = () => ({ pattern: metaPattern(), patStart: patB(), patEnd: patA(), patMirror: S.patMirror });
  /** The letters placed as the field shows them: capitals, with ? or _ for a gap as typed. */
  const patText = () => S.patShown || S.pat.toUpperCase();
  /** First letters the rack can start a building with now, as counts of towers and harvesters: { a: 12, ... }. Null with no tiles. */
  function rackStarts() {
    if (!E.rackOf(S.rack).size) return null;
    const ids = E.search(db, { rack: S.rack, kinds: "TH", rules: rulesNow(), applyWordRules: true, built: builtWords() }).ids, n = {};
    for (let k = 0; k < ids.length; k++) { const c = db.words[ids[k]].charAt(0); n[c] = (n[c] || 0) + 1; }
    return n;
  }
  /** The letters of a word that no placed building supplies yet, each once, in word order. */
  function metaNeeds(word, f) {
    const P = f.reversed ? metaPattern().back : metaPattern(), need = [];
    for (let k = 0; k < word.length; k++) { const j = k - f.at; if (!(j >= 0 && j < P.len && P.code[j] >= 0) && !need.includes(word.charAt(k))) need.push(word.charAt(k)); }
    return need;
  }
  function metaSearch(q) {
    Object.assign(q, metaOpts());
    const byAdds = S.sort === "adds";
    if (byAdds) q.sort = "budget";
    const res = E.search(db, q);
    if (S.patCan && metaStarts) res.ids = res.ids.filter((i) => { const f = E.fitWord(db.words[i], q.pattern, q.patStart, q.patEnd, q.patMirror); return metaNeeds(db.words[i], f).every((c) => metaStarts[c]); });
    if (byAdds) {
      // Fewest buildings still to add first; among equals the stronger word, which is the order the search gave.
      const rank = new Map(); res.ids.forEach((i, k) => rank.set(i, k));
      res.ids = Int32Array.from(Array.from(res.ids).sort((a, b) => (db.len[a] - db.len[b]) || (rank.get(a) - rank.get(b))));
    }
    return res;
  }
  /** A word in a card, with the letters already placed greyed and the letters still to build underlined. */
  function metaWordHtml(word, f) {
    const P = f.reversed ? metaPattern().back : metaPattern();
    let h = "";
    for (let k = 0; k < word.length; k++) {
      const j = k - f.at, ch = word.charAt(k);
      h += j >= 0 && j < P.len && P.code[j] >= 0 ? `<span class="pl">${ch}</span>` : `<span class="nw${metaStarts && !metaStarts[ch] ? " no" : ""}">${ch}</span>`;
    }
    return h;
  }
  /** The room limits in words, for the line above the list: " with up to 2 spaces before and none after". */
  function roomText() {
    const one = (on, max, side) => (!on ? `none ${side}` : max > 0 ? `up to ${max} ${max === 1 ? "space" : "spaces"} ${side}` : "");
    const parts = [one(S.patBefore, S.patMaxB, "before"), one(S.patAfter, S.patMaxA, "after")].filter(Boolean);
    return parts.length ? " with " + parts.join(" and ") : "";
  }
  function metaEmptyHtml() {
    return `<div class="empty"><h2>Spell a word with your buildings</h2>
      <p>Three or more buildings in a row make a <b>metaword</b> when their first letters spell a word, read left to right or top to bottom. Every building in the row then gains half of that word's bonuses.</p>
      <p>Type the first letter of each building you have placed, in order, with <b>?</b> or <b>_</b> for each empty space between them. <b>B_TH</b> finds BATH and BOTH, and longer rows such as BATHS and SABBATH that need more buildings at either end. <b>???</b> is three empty spaces: every word a row there could spell.</p>
      ${metaQuestOn() ? `<p>Only rows of 8 or more letters will be listed, for the quest <b>AN 8+ LETTER META WORD</b>. <button type="button" class="more" data-act="quest-all">List every length</button></p>` : ""}
      <div class="try"><span class="lab" style="align-self:center;font-size:11px;font-weight:700;color:#68718a">TRY</span>
      ${["???", "b_th", "t_w_r", "qu", "f__st"].map((x) => `<button type="button" class="chip" data-pat="${x}">${x.toUpperCase()}</button>`).join("")}</div></div>`;
  }
  /** Nothing fits: say which limit is in the way and how many words fit without it. */
  function metaNoneHtml() {
    const shown = esc(patText()), n = (x) => `<b>${x.toLocaleString("en-US")}</b> ${x === 1 ? "word fits" : "words fit"}`;
    const plain = E.search(db, metaOpts()).ids.length, open = E.search(db, { pattern: metaPattern(), patMirror: S.patMirror }).ids.length;
    let text, btns = "";
    if (plain > 0 && S.patCan && metaStarts && !filtersActive()) {
      text = `No word that fits ${shown} needs only letters your rack can start a building with. Without that limit ${n(plain)}.`;
      btns = `<button type="button" class="btn" data-act="pat-can-off">Show them all</button>`;
    } else if (plain > 0 && S.patCan && metaStarts) {
      text = `No word of 8 or more letters that fits ${shown} needs only letters your rack can start a building with. Without those two limits ${n(plain)}.`;
      btns = `<button type="button" class="btn" data-act="quest-all">List every length</button><button type="button" class="btn ghost" data-act="pat-can-off">Any letters</button>`;
    } else if (plain > 0) {
      text = `No word that fits ${shown} has 8 or more letters, which the quest AN 8+ LETTER META WORD asks for. Of any length ${n(plain)}.`;
      btns = `<button type="button" class="btn" data-act="quest-all">List every length</button>`;
    } else if (open > 0) {
      text = `No word fits ${shown} with ${!S.patBefore || !S.patAfter ? "the row closed on that side" : "that little room beside it"}. With any amount of room on both sides ${n(open)}.`;
      btns = `<button type="button" class="btn" data-act="pat-open">Allow any room on both sides</button>`;
    } else text = `No word of 3 or more letters ${metaPattern().fixed ? `has the letters ${shown} in those places` : `fits ${shown}`}.`;
    return `<div class="empty"><h2>No words</h2><p>${text}</p>${btns ? `<div class="jump">${btns}</div>` : ""}</div>`;
  }
  /** In a word's details: which of its letters are placed, which are still to build, and what the rack can start. */
  function metaDetailHtml(r) {
    const pat = metaPattern(), f = pat.len ? E.fitWord(r.word, pat, patB(), patA(), S.patMirror) : null;
    const parts = metaGainParts(r), share = S.patTalent ? "62.5% (one half, raised by the ELOQUENT talent)" : "half";
    const gain = (parts.length ? `<p>As a metaword it gives every building in its row <b>${esc(parts.join(", ").toLowerCase())}</b>.</p>` : `<p>As a metaword it gives its row nothing: the word has no bonus over a plain building.</p>`) +
      `<p class="hint">That is ${share} of ${r.kind === "Q" || r.kind === "A" ? "what this modifier adds" : "what this word's stats add over a plain building, and of its specials"}.${S.patTalent ? "" : " The ELOQUENT talent raises the share to 62.5%: tick it in the Metaword Finder."} A building in a row and a column gains from both, and the CRUCIVERBALIST relic triples the gains of a building that stands in two metawords.</p>`;
    if (!f) return `<div class="d-sec"><h3>As a metaword</h3>${gain}</div>`;
    const P = f.reversed ? pat.back : pat, need = metaNeeds(r.word, f);
    let row = "";
    for (let k = 0; k < r.word.length; k++) {
      const j = k - f.at, placed = j >= 0 && j < P.len && P.code[j] >= 0, ch = r.word.charAt(k);
      row += `<span class="mini${placed ? "" : " need" + (metaStarts && !metaStarts[ch] ? " no" : "")}">${ch.toUpperCase()}</span>`;
    }
    const left = r.word.length - P.fixed;
    const btn = (ch) => { const c = metaStarts ? metaStarts[ch] || 0 : -1; return `<button type="button" class="btn ghost small" data-act="start-with" data-letter="${ch}"${c === 0 ? " disabled" : ""}>${ch.toUpperCase()}${c >= 0 ? ` · ${c.toLocaleString("en-US")}` : ""}</button>`; };
    return `<div class="d-sec"><h3>As a metaword</h3><p class="mw-row">${row}</p>` +
      `<p>${left} of its ${r.word.length} buildings ${left === 1 ? "is" : "are"} still to add: the dashed letters are the first letters they need${f.reversed ? ". This row reads right to left or bottom to top" : ""}.</p>` +
      `<p class="mw-need"><span>${metaStarts ? "Buildings your rack spells that start with" : "Buildings that start with"}</span> ${need.map(btn).join(" ")}</p>${gain}</div>`;
  }

  /** The share of a word's bonuses that its row gains: one half, and 62.5% with the ELOQUENT talent. */
  const metaStrength = () => (S.patTalent ? 0.625 : 0.5);
  const META_STAT = { toughness: "HP", harvest_range: "Harvest Range" };
  const metaStat = (k) => META_STAT[k] || E.STAT_LABEL[k] || k.replace(/_/g, " ");
  /** What every building in a row gains while the row spells this word, as the game lists it: +3 range, +45.16 slow. */
  const metaGainParts = (r) => E.metaGain(r, meta.base, metaStrength()).map(([stat, op, v]) => `${op === "mult" ? "\u00d7" + fmt(v) : "+" + fmt(v)} ${metaStat(stat)}`);

  function statBits(r, rules, asMeta) {
    const out = [], B = meta.base;
    if (asMeta) {
      const g = metaGainParts(r);
      for (const x of g) out.push(`<span class="sp mg">${esc(x.toUpperCase())}</span>`);
      if (!g.length) out.push("<span>no gain for the row</span>");
    } else if (r.kind === "T") {
      if (Math.abs(r.damage - B.T.d) > 0.005) out.push(`<span>DMG <b>${fmt(r.damage)}</b></span>`);
      if (Math.abs(r.interval - B.T.i) > 0.0005) out.push(`<span>ATK SPD <b>${fmt(r.attackSpeed)}</b></span>`);
      if (Math.abs(r.range - B.T.r) > 0.005) out.push(`<span>RANGE <b>${fmt(r.range)}</b></span>`);
      if (Math.abs(r.health - B.T.h) > 0.05) out.push(`<span>HP <b>${fmt(r.health)}</b></span>`);
      if (Math.abs(r.armor - B.T.a) > 0.005) out.push(`<span>ARMOR <b>${fmt(r.armor)}</b></span>`);
    } else if (r.kind === "H") {
      out.push(`<span class="sp">${r.resources.join(" + ").toUpperCase()}</span>`);
      if (Math.abs(r.amount - B.H.m) > 0.005) out.push(`<span>AMOUNT <b>${fmt(r.amount)}</b></span>`);
      if (Math.abs(r.interval - B.H.i) > 0.0005) out.push(`<span>EVERY <b>${fmt(r.interval)}s</b></span>`);
      if (Math.abs(r.range - B.H.r) > 0.005) out.push(`<span>RANGE <b>${fmt(r.range)}</b></span>`);
      if (Math.abs(r.health - B.H.h) > 0.05) out.push(`<span>HP <b>${fmt(r.health)}</b></span>`);
      if (r.armor > 0.005) out.push(`<span>ARMOR <b>${fmt(r.armor)}</b></span>`);
    } else {
      for (const [stat, op, v] of r.deltas) out.push(`<span class="sp">${op === "mult" ? "×" + fmt(v, 3) : (v >= 0 ? "+" : "") + fmt(v)} ${E.STAT_LABEL[stat].toUpperCase()}</span>`);
    }
    if (!asMeta) for (const [name, v] of r.specials) out.push(`<span class="sp">${E.STAT_LABEL[name].toUpperCase()} ${fmt(v)}</span>`);
    if (!out.length) out.push("<span>plain stats</span>");
    if (r.cursed && !r.isLevel) out.push(`<span class="nocol" title="No level has this name, so this cursed word never joins your collection. It is made from the rack only.">cannot be collected</span>`);
    if (asMeta) return out.join("");          // a metaword is not made from tiles: quests, upgraded letters and the level's rules do not touch it
    questsShown().forEach((k, at) => {
      if (isLetterQuest(k)) { const c = db.counts[r.i * 26 + k.charCodeAt(7) - 97]; if (c) out.push(`<span class="qb" title="Quest ${at + 1}">${c} × ${k.charAt(7).toUpperCase()}</span>`); }
      else if (isWordQuest(k)) { if (k.slice(5) === r.word) out.push(`<span class="qb" title="Quest ${at + 1}">the quest's word</span>`); }
      else if (db.qmask[r.i] & E.QBIT[k]) out.push(`<span class="qb" title="Quest ${at + 1}">${esc(questLabel(k))}</span>`);
    });
    if ((r.kind === "Q" || r.kind === "A") && S.mode !== "loadout") { const best = semNow(); for (const x of (best && best.get(r.i)) || []) out.push(semBadge(x)); }
    const up = upgradedIn(r.word);
    if (up) out.push(`<span class="upb" title="Tiles of letters you have upgraded with crystal">${up} upgraded</span>`);
    if (rules && rules.immune && (db.smask[r.i] & rules.immune)) out.push(`<span class="warn">enemies immune</span>`);
    if (rules && S.mode === "rack" && !S.hideBlocked) {
      const why = E.wordRuleFail(r.word, rules) || E.builtFail(db, r.i, rules, builtWords());
      if (why) out.push(`<span class="warn">refused: ${esc(why.replace(/ this level$/, "").replace(/^Words /, "").toLowerCase())}</span>`);
    }
    return out.join("");
  }

  /** The letter block of a word. A word that holds a secret class by its own stats carries the ornaments the game
      draws behind such a building: a ring of spikes that turns for the first class, a hovering ring for a second. */
  function blkHtml(r, big) {
    const reg = E.regaliaOf(r);
    if (!reg.length) return `<span class="blk${big ? " big" : ""}" aria-hidden="true">${r.word.charAt(0)}</span>`;
    const vars = reg.slice(0, 2).map((g, k) => g.stops.map((c, j) => `--r${k ? "b" : "a"}${j + 1}:${c}`).join(";")).join(";");
    return `<span class="blk reg${big ? " big" : ""}" style="${vars}" title="Secret class: ${esc(reg.map((g) => g.name).join(", "))}"><i class="rg rg-s"></i>${reg.length > 1 ? '<i class="rg rg-o"></i>' : ""}${r.word.charAt(0)}</span>`;
  }
  function cardHtml(i, rules, rackSize) {
    const r = E.record(db, i), loadout = S.mode === "loadout";
    const fit = S.mode === "meta" ? E.fitWord(r.word, metaPattern(), patB(), patA(), S.patMirror) : null;
    const meta2 = fit ? `${r.length - (fit.reversed ? metaPattern().back : metaPattern()).fixed} to build${fit.reversed ? " · backwards" : ""}` : loadout
      ? `<span class="tdot" style="--tc:var(${TIER_COLOR[r.tier]})">${esc(meta.tiers[r.tier].name)}</span>`
      : `${r.length} · ${r.points} pts${rackSize && r.length === rackSize ? ' <span class="all">ALL TILES</span>' : ""}`;
    const sp = SP && SP.of(r.word);
    const star = S.save && S.save.mastery[r.word] === 7 ? ' <span class="star" title="Mastered">★</span>' : "", own = loadout && S.save && S.save.unlocked.has(r.word) ? ' <span class="own" title="In your collection">owned</span>' : "";
    const card = `<button type="button" class="card ${KIND_CLASS(r)}${sp ? " sponsored" : ""}" data-i="${i}"${i === S.sel ? ' aria-current="true"' : ""}${sp && sp.color ? ` style="--fc:${sp.color}"` : ""}>` +
      `${blkHtml(r)}<span class="w">${fit ? metaWordHtml(r.word, fit) : r.word}${star}${own}</span>${sp ? SP.flag(sp) : ""}<span class="meta">${meta2}</span>` +
      `<span class="st"${S.mode === "meta" ? ' title="What every building in the row gains from this word"' : ""}>${statBits(r, rules, S.mode === "meta")}</span>${sp ? sponsorAdHtml(sp) : ""}</button>`;
    const W = r.word.toUpperCase(), inL = loadout && S.loadout.includes(r.word), full = loadout && !inL && S.loadout.length >= 5;
    const slot = !loadout ? "" : `<button type="button" class="lo${inL ? " in" : ""}" data-lo="${i}"${full ? " disabled" : ""} aria-label="${inL ? `Take ${W} out of the loadout` : `Put ${W} in the loadout`}" title="${inL ? "In your loadout. Press to take it out." : full ? "The loadout is full: take a building out first" : "Put this building in a loadout slot"}">${inL ? "\u2212" : "+"}</button>`;
    const acts = `<span class="cact">${favHtml(i, r.word)}${slot}</span>`;
    if (loadout || fit) return `<div class="cardw${loadout ? " a2" : ""}">${card}${acts}</div>`;
    return `<div class="cardw">${card}<button type="button" class="rm" data-rm="${i}" title="Take the letters of ${W} off the rack, as if you had played it">Remove these letters</button>${acts}</div>`;
  }

  const canShare = () => !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
  function render() {
    if (!db) return;
    const loadout = S.mode === "loadout", rules = rulesNow();
    const out = $("out"), status = $("status"), cols = $("cols");
    renderPlan(); paintReset(); paintLevelTab(); paintDd();
    $("ktabs").hidden = true;
    const metaMode = S.mode === "meta";
    if (metaMode && !metaPattern().len) {
      last = { ids: new Int32Array(0), blocked: 0 };
      for (const k of "THM") $("n-" + k).textContent = "0";
      status.textContent = ""; cols.hidden = true;
      out.innerHTML = metaEmptyHtml();
      return;
    }
    if (metaMode) metaStarts = rackStarts();
    if (!loadout && !metaMode && !E.rackOf(S.rack).size) {
      last = { ids: new Int32Array(0), blocked: 0 };
      for (const k of "THM") $("n-" + k).textContent = "0";
      status.textContent = ""; cols.hidden = true;
      out.innerHTML = `<div class="empty"><h2>No tiles yet</h2>
        <p><b>Type your letters</b> and they appear on the rack below${canShare() ? ", or <b>share your rack</b> and the page reads your tiles and the level from the game's window as you play" : ""}. A screenshot of the game works too: paste it with Ctrl+V or drop it on the page.</p>
        <div class="jump">${canShare() ? `<button type="button" class="btn" data-act="share">Share your rack</button>` : ""}<button type="button" class="btn ghost" data-focus="rack">Type your letters</button><button type="button" class="btn ghost" data-act="planner">Loadout planner</button></div>
        <div class="try"><span class="lab" style="align-self:center;font-size:11px;font-weight:700;color:#68718a">TRY</span>
        ${["erwygrebgepuoo", "ttikieqrta", "ncespouf", "axefort"].map((x) => `<button type="button" class="chip" data-rack="${x}">${x.toUpperCase()}</button>`).join("")}</div>
        <p class="hint">${meta.counts.words.toLocaleString("en-US")} playable words from game build ${esc(meta.gameBuild || "?")}: ${meta.counts.towers.toLocaleString("en-US")} towers, ${meta.counts.harvesters.toLocaleString("en-US")} harvesters, ${(meta.counts.quality + meta.counts.action).toLocaleString("en-US")} modifiers.</p></div>`;
      return;
    }
    last = runSearch();
    if (loadout && S.onlyOwned && S.save) last.ids = last.ids.filter((i) => S.save.unlocked.has(db.words[i]));
    const ids = last.ids, rackSize = loadout ? 0 : E.rackOf(S.rack).size;
    if (loadout) {
      cols.hidden = true;
      const n = ids.length, show = Math.min(n, S.shown.L);
      status.innerHTML = `<b>${n.toLocaleString("en-US")}</b> collectible ${n === 1 ? "building" : "buildings"}` +
        (last.blocked ? `, ${last.blocked.toLocaleString("en-US")} more ruled out by the starting-building restrictions` : "") + "." + cursedNoteHtml();
      let h = `<div class="cols" style="grid-template-columns:repeat(auto-fill,minmax(250px,1fr))">`;
      for (let k = 0; k < show; k++) h += cardHtml(ids[k], rules, 0);
      h += "</div>";
      if (show < n) h += `<button type="button" class="btn ghost showmore" data-more="L">Show ${Math.min(PAGE * 2, n - show)} more</button>`;
      if (!n) h = S.favOnly && ![...S.favs].some((w) => db.index.has(w) && db.isLevel[db.index.get(w)])
        ? `<div class="empty"><h2>No favorites yet</h2><p>Press the star on a building to keep it here. Favorites are kept in this browser.</p><div class="jump"><button type="button" class="btn" data-view="t${TIER_OPEN}">Show ${esc(meta.tiers[TIER_OPEN].name)} buildings</button></div></div>`
        : plannerNoneHtml();
      out.innerHTML = h;
      return;
    }
    const groups = { T: [], H: [], M: [] };
    for (let k = 0; k < ids.length; k++) groups[kindCol(ids[k])].push(ids[k]);
    for (const k of "THM") $("n-" + k).textContent = groups[k].length.toLocaleString("en-US");
    if (metaMode) status.innerHTML = `<b>${ids.length.toLocaleString("en-US")}</b> ${ids.length === 1 ? "word fits" : "words fit"} <b>${esc(patText())}</b>${roomText()}. ` +
      (metaPattern().fixed ? "Grey letters are placed and underlined letters are still to build" : "No letter is placed yet, so every letter is still to build") +
      (metaStarts ? "; a red one starts no building your rack can spell now." : ".") + questOnlyHtml() + cursedNoteHtml();
    else status.innerHTML = `<b>${ids.length.toLocaleString("en-US")}</b> ${ids.length === 1 ? "word" : "words"} from <b>${esc(S.rack.toUpperCase())}</b>` +
      (last.blocked ? `. ${last.blocked.toLocaleString("en-US")} more are refused by the level's rules.` : ".") + questOnlyHtml() + cursedNoteHtml();
    const best = metaMode ? null : semNow();
    if (!metaMode) orderColumns(groups, best);
    paintSem(groups.M, best);
    const anyKind = S.kinds.T || S.kinds.H || S.kinds.M;      // with every kind switched off the search lists them all, as before
    const has = (k) => groups[k].length > 0 || colKept(k);
    // Side by side, a column shows while its kind is on and it has words, or a filter of its own to undo. Behind tabs, the column
    // of the chosen tab shows whenever any column would, empty or not, so that a tab never leads nowhere.
    const live = tabbed() ? ([..."THM"].some(has) ? [S.tab] : []) : [..."THM"].filter((k) => (metaMode || S.kinds[k] || !anyKind) && has(k));
    out.innerHTML = ids.length ? sponsorRow(ids) : metaMode ? metaNoneHtml() : noWordsHtml();
    cols.hidden = !live.length;
    paintTabs(groups, live.length > 0);
    for (const k of "THM") {
      const g = groups[k], on = live.includes(k), none = $("cz-" + k);
      $("col-" + k).hidden = !on;
      if (!on) { $("cards-" + k).innerHTML = ""; continue; }
      $("cn-" + k).textContent = g.length.toLocaleString("en-US");
      $("cb-" + k).textContent = colBy(k, best);
      const show = Math.min(g.length, S.shown[k]);
      let h = "";
      for (let j = 0; j < show; j++) h += cardHtml(g[j], rules, rackSize);
      if (show < g.length) h += `<button type="button" class="btn ghost showmore" data-more="${k}">Show ${Math.min(PAGE * 2, g.length - show)} more</button>`;
      $("cards-" + k).innerHTML = h;
      none.hidden = g.length > 0;
      if (!g.length) none.innerHTML = colFiltered(k) ? `No ${COL_MANY[k]} pass the filters of this column. <button type="button" class="more" data-colclear="${k}">Clear them</button>` : `No ${COL_MANY[k]} to list.`;
    }
  }
  /** The tabs, where three columns do not fit: one for each column, with its count and a mark while the column has a filter of
      its own on. A column is a tab's panel only while the tabs are in use; side by side it is named by its own heading. */
  function paintTabs(groups, on) {
    const tabs = tabbed();
    $("ktabs").hidden = !(tabs && on);
    for (const k of "THM") {
      const t = $("kt-" + k), n = groups[k].length, col = $("col-" + k), filtered = colFiltered(k);
      $("kn-" + k).textContent = n.toLocaleString("en-US");
      t.setAttribute("aria-selected", S.tab === k ? "true" : "false");
      t.classList.toggle("none", !n); t.classList.toggle("f", filtered);
      t.title = filtered ? `A filter of the ${COL_MANY[k]} is on` : "";
      if (tabs) { col.setAttribute("role", "tabpanel"); col.setAttribute("aria-labelledby", "kt-" + k); }
      else { col.removeAttribute("role"); col.setAttribute("aria-labelledby", "ch-" + k); }
    }
  }
  /** Another column, where tabs pick it. A list the player has scrolled into is put back at its top edge, under the tabs. */
  function setTab(k) {
    if (!"THM".includes(k) || k === S.tab) return;
    const cols = $("cols"), strip = $("ktabs"), gap = () => cols.getBoundingClientRect().top - strip.getBoundingClientRect().bottom;
    const rest = tabbed() && !cols.hidden && !strip.hidden ? parseFloat(getComputedStyle(strip).marginBottom) || 0 : -1;
    const deep = rest >= 0 && gap() < rest - 1;      // the top of the list has gone under the tabs
    const at = document.activeElement;
    if (at && at !== document.body && cols.contains(at)) at.blur();      // a field in the column being put away lets go, and a phone's keyboard with it
    S.tab = k; if (S.dd !== "M-sem") S.dd = "";
    paintDd(); update();
    if (deep && !cols.hidden) (narrow.matches ? window : $("results")).scrollBy(0, gap() - rest);
    tabsStuck();
  }
  /** The height of the bar a narrow screen fixes to its bottom edge (the tiles, or the planner's loadout): the page ends that much higher. */
  function syncHud() {
    const hud = document.querySelector(S.mode === "loadout" ? ".hud.only-loadout" : ".hud.only-rack");
    if (hud && hud.offsetHeight) document.documentElement.style.setProperty("--rack-h", hud.offsetHeight + "px");
  }
  /** Where a browser lays the page out behind its on-screen keyboard, the rack's bar is lifted by the keyboard's height, so
      that the tiles stay in sight while they are typed. Where the page shrinks to make room instead, the lift is nothing. */
  function syncKeyboard() {
    const vv = window.visualViewport;
    const lift = vv && Math.abs(vv.scale - 1) < 0.01 ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
    document.documentElement.style.setProperty("--kb", lift + "px");
  }
  /** The tabs cast a shadow on the list while it scrolls under them. */
  function tabsStuck() {
    const strip = $("ktabs");
    if (strip.hidden || !tabbed()) { strip.classList.remove("stuck"); return; }
    const top = narrow.matches ? 0 : $("results").getBoundingClientRect().top;
    strip.classList.toggle("stuck", strip.getBoundingClientRect().top <= top + 0.5 && $("cols").getBoundingClientRect().top < strip.getBoundingClientRect().bottom);
  }
  /** Which row of column filters is open on a narrow screen. One at a time; another tab closes it. */
  function paintDd() {
    for (const b of document.querySelectorAll(".dd-btn")) {
      const on = S.dd === b.dataset.dd;
      b.setAttribute("aria-expanded", on ? "true" : "false");
      $("dd-" + b.dataset.dd).classList.toggle("open", on);
    }
    // A list that hangs over the cards can be longer than a column of two or three words. The column is kept as tall as the
    // list, so that the page can scroll all of it clear of the rack's bar.
    for (const k of "THM") {
      const col = $("col-" + k), open = narrow.matches ? col.querySelector(".dd-panel.open:not(.dd-rows)") : null;
      col.style.minHeight = open && open.offsetParent ? Math.ceil(open.getBoundingClientRect().bottom - col.getBoundingClientRect().top + 10) + "px" : "";
    }
  }
  function setDd(k) {
    S.dd = k || ""; paintDd();
    // A list that would open under the rack's bar: the page moves up to make room, as far as the tabs allow.
    const panel = S.dd && narrow.matches ? $("dd-" + S.dd) : null, bar = document.querySelector(".hud.only-rack");
    if (!panel || !bar) return;
    const over = panel.getBoundingClientRect().bottom - (bar.getBoundingClientRect().top - 8);
    const can = panel.closest(".colf").getBoundingClientRect().top - ($("ktabs").offsetHeight + 6);      // the tabs stay at the top edge
    if (over > 0 && can > 0) window.scrollBy({ top: Math.min(over, can), behavior: "smooth" });
  }
  /** What a filter button says is chosen: nothing, the one, or the first and how many more. */
  const ddText = (labels, none) => (!labels.length ? none : labels.length === 1 ? labels[0] : `${labels[0]} +${labels.length - 1}`);
  /** The planner lists nothing: say whether buildings match at the difficulties that are not in view, and offer them. */
  function plannerNoneHtml() {
    const view = tierView(), name = /^t[0-7]$/.test(view) ? meta.tiers[+view.charAt(1)].name : "";
    let other = 0;
    if (!S.favOnly && S.tiers.some((x) => !x)) {
      const was = S.tiers; S.tiers = tiersUpTo(7);
      let ids = runSearch().ids; S.tiers = was;
      if (S.onlyOwned && S.save) ids = ids.filter((i) => S.save.unlocked.has(db.words[i]));
      other = ids.length;
    }
    const n = other.toLocaleString("en-US");
    const text = S.favOnly ? "None of your favorites passes the filters." : other ? `No ${name ? esc(name) + " " : ""}building matches. ${n} ${other === 1 ? "matches" : "match"} at ${name ? "other difficulties" : "the difficulties not shown"}.` : "No building matches. Loosen the filters.";
    return `<div class="empty"><h2>No buildings match</h2><p>${text}</p><div class="jump">${other ? `<button type="button" class="btn" data-view="every">Show every difficulty</button>` : ""}` +
      `<button type="button" class="btn${other ? " ghost" : ""}" data-act="reset-filters">Reset filters</button></div></div>`;
  }
  /** The order inside each column. While the list is in its plain order by strength, a stat chip pressed in a column puts
      that column in the stat's order. Buildings named for the semantic bonus put the modifiers that fit them first and keep
      the list's own order among them (strength, quests moved, or fewest to build), unless the player chose another Sort. */
  function orderColumns(groups, best) {
    for (const k of "THM") if (colSorted(k) && groups[k].length > 1) groups[k] = Array.from(E.sortIds(db, Int32Array.from(groups[k]), S.colSort[k], -1));
    if (best && fitFirst()) { const f = (i) => { const a = best.get(i); return a ? Math.max(a[0].fraction, a[0].high / 2) : -1; }; groups.M.sort((x, y) => f(y) - f(x)); }
  }
  const colSorted = (k) => !!S.colSort[k] && S.sort === "budget";
  /** Modifiers that fit a named building lead their column unless the player picked an order of their own. */
  const fitFirst = () => (S.sort === "budget" || S.sort === "adds" || S.sort === "quests") && !colSorted("M");
  function colBy(k, best) {
    if (colSorted(k)) return "by " + E.STAT_LABEL[S.colSort[k]].toLowerCase();
    if (k === "M" && best && fitFirst() && !semFiltering()) return "those that fit first";
    return "";
  }
  /** After the count: the one quest the list is limited to, with the way back. */
  /** How many cursed words the game has, and how many of them name a level (only those can be collected). */
  let cursedTally = null;
  function cursedCounts() {
    if (!cursedTally && db) {
      cursedTally = { all: 0, levels: 0 };
      for (let i = 0; i < db.n; i++) if (db.smask[i] & E.BIT.curse) { cursedTally.all++; if (db.isLevel[i]) cursedTally.levels++; }
    }
    return cursedTally || { all: 0, levels: 0 };
  }
  /** Shown while a filter asks for Curse or for cursed words: most of them can never join a collection. */
  function cursedNoteHtml() {
    if (S.mode === "meta") return "";
    const loadout = S.mode === "loadout";
    const on = loadout ? S.stats.has("curse") : S.colStats.T.has("curse") || questsShown().includes("cursed");
    if (!on) return "";
    const c = cursedCounts(), rest = c.all - c.levels;
    return ` <span class="cnote">` + (loadout
      ? `Curse comes only from cursed words. ${c.levels} of the game's ${c.all} name a level and join your collection when you clear it; the other ${rest} have no level and cannot be collected, so they are not in this planner.`
      : `Curse comes only from cursed words. ${rest} of the game's ${c.all} have no level, so they cannot be collected or brought in a loadout: they are made from the rack only. The other ${c.levels} are collected by clearing the level of that name.`) + `</span>`;
  }
  function questOnlyHtml() {
    if (S.mode === "meta") return metaQuestOn() ? ` Only rows of 8 or more letters, for the quest <b>AN 8+ LETTER META WORD</b>. <button type="button" class="more" data-act="quest-all">List every length</button>` : "";
    return S.questOnly ? ` Only the words for the quest <b>${esc(questLabel(S.questOnly).toUpperCase())}</b>. <button type="button" class="more" data-act="quest-all">List all words</button>` : "";
  }

  /** Nothing to list: say what is in the way and how many words there would be without it. */
  function noWordsHtml() {
    const c = looseCounts(), n = (x) => `<b>${x.toLocaleString("en-US")}</b> ${x === 1 ? "word" : "words"}`, tiles = esc(S.rack.toUpperCase());
    let text, btns = "";
    if (c.noFilters > 0) {
      text = `No word from ${tiles} passes your filters. Without the filters these tiles spell ${n(c.noFilters)}.`;
      btns = `<button type="button" class="btn" data-act="reset-filters">Reset filters</button>`;
    } else if (c.noManual > 0) {
      text = `No word from ${tiles} passes the restrictions you set by hand. Without them these tiles spell ${n(c.noManual)}.`;
      btns = `<button type="button" class="btn" data-act="clear-restrictions">Clear restrictions</button>` + (filtersActive() ? `<button type="button" class="btn ghost" data-act="reset-filters">Reset filters</button>` : "");
    } else if (c.all > 0) {
      text = `The level's rules refuse all ${n(c.all)} these tiles can spell.`;
      btns = `<button type="button" class="btn" data-act="show-refused">Show the refused words</button>`;
    } else text = `${tiles} spells no word of 3 or more letters.`;
    return `<div class="empty"><h2>No words</h2><p>${text}</p>${btns ? `<div class="jump">${btns}</div>` : ""}</div>`;
  }

  // ------------------------------------------------------------------------------------------
  // Use every tile: the fewest words that empty the rack
  // ------------------------------------------------------------------------------------------
  function planKinds() {
    if (S.plan && S.plan.kinds === "T") return "T";
    if (S.plan && S.plan.kinds === "TH") return "TH";
    return undefined;
  }
  function renderPlan() {
    const box = $("plan");
    if (!S.plan || S.mode !== "rack" || !db) { box.hidden = true; box.innerHTML = ""; $("b-cover").classList.remove("on"); return; }
    $("b-cover").classList.add("on");
    const size = E.rackOf(S.rack).size, rules = rulesNow();
    const seg = `<span class="seg" role="group" aria-label="Words to use">${[["", "Any word"], ["TH", "Towers and harvesters"], ["T", "Towers only"]].map(([v, l]) => `<button type="button" data-plan="${v}" aria-pressed="${(S.plan.kinds || "") === v}">${l}</button>`).join("")}</span>`;
    let h = `<h2><span>Use every tile</span>${seg}<button class="x" type="button" data-act="plan-close" aria-label="Close">&times;</button></h2>`;
    if (size < 3) h += `<p class="plan-sum">Put at least three tiles on the rack.</p>`;
    else {
      const r = E.coverRack(db, { rack: S.rack, kinds: planKinds(), rules, applyWordRules: S.hideBlocked, built: builtWords() });
      const used = size - r.unused.length, what = S.plan.kinds === "T" ? "tower" : S.plan.kinds === "TH" ? "tower or harvester" : "word";
      if (!r.words.length) h += `<p class="plan-sum">No ${what} can be spelled from these tiles${S.hideBlocked && rules && E.hasWordRules(rules) ? " under the level's rules" : ""}.</p>`;
      else {
        h += `<p class="plan-sum">` + (r.unused ? `<b>${r.words.length} ${r.words.length === 1 ? what : what + "s"}</b> use ${used} of the ${size} tiles. Left over: <b class="left">${esc(r.unused.toUpperCase().split("").join(" "))}</b>. No set of ${what}s uses more.` :
          `<b>${r.words.length} ${r.words.length === 1 ? what : what + "s"}</b> ${r.words.length === 1 ? "uses" : "use"} all ${size} tiles${r.words.length > 1 ? "; no smaller set does" : ""}.`) + (r.exact ? "" : " This rack is large, so this is a good split rather than a proven best one.") + `</p>`;
        h += `<div class="plan-words">${r.words.map((i) => cardHtml(i, rules, 0)).join("")}</div>`;
        if (r.others.length) h += `<p class="plan-alt"><span class="lab">Or</span> ${r.others.map((ws) => `<span class="alt">${ws.map((i) => `<button type="button" class="wlink" data-i="${i}">${db.words[i].toUpperCase()}</button>`).join(" + ")}</span>`).join("")}</p>`;
        h += `<p class="hint">Build them in any order: each is spelled from the tiles the others leave. Press Remove these letters on a word as you play it.</p>`;
      }
    }
    box.innerHTML = h; box.hidden = false;
  }

  // ------------------------------------------------------------------------------------------
  // Detail panel
  // ------------------------------------------------------------------------------------------
  const pct = (x) => fmt(x * 100, 1) + "%";
  function specialText(name, v) {
    const r = 0.35 * v;
    switch (name) {
      case "crit": return `${pct(E.critChance(v))} of hits deal ×${fmt(E.critMult(v), 2)} damage.`;
      case "splash": return `Each hit also deals ${pct(Math.min(0.4, 0.15 + 0.0125 * v))} of its damage within ${fmt(0.85 * Math.sqrt(v))} units.`;
      case "pierce": return `Each shot passes through up to ${fmt(v)} more enemies in a line 7 units long.`;
      case "chain": return `Each shot bounces up to ${fmt(v)} times to enemies within 3.5 units, 10% weaker per bounce.`;
      case "multishot": return `Each attack fires ${fmt(v)} extra shots at other enemies in range.`;
      case "slow": return `Hits slow the enemy by ${fmt(E.slowPct(v), 1)}% for 2 seconds (80% at 300).`;
      case "stun": return `${fmt(Math.min(100, v), 1)}% chance per hit to stun for 0.6 seconds.`;
      case "knockback": return `Hits push enemies back ${fmt(0.06 * v)} units. Minibosses and bosses are immune.`;
      case "poison": return `Each hit deals ${fmt(v)} poison damage per second for 3 seconds.`;
      case "armor_shred": return `Hits remove ${fmt(v)} enemy armor for 4 seconds, and the tower deals ${fmt(2 * v, 1)}% more damage to minibosses and bosses.`;
      case "heal_aura": return `Heals buildings within ${fmt(r)} units by ${fmt((5 * v) / 12)} HP per second, itself included.`;
      case "dmg_buff_aura": return `Other buildings within ${fmt(r)} units deal ${fmt(Math.min(200, 2 * v), 1)}% more damage.`;
      case "firerate_buff_aura": return `Other buildings within ${fmt(r)} units gain ${fmt(Math.min(200, (35 * v) / 12), 1)}% attack speed.`;
      case "armor_buff_aura": return `Other buildings within ${fmt(r)} units gain ${fmt(v / 6)} armor.`;
      case "slow_aura": return `Enemies within ${fmt(r)} units are slowed by ${fmt(100 * (v <= 12 ? (0.4 * v) / 12 : Math.min(0.66, 0.66 - 0.26 * Math.pow(1 - (Math.min(v, 50) - 12) / 38, 2))), 1)}%.`;
      case "burn_aura": return `Enemies within ${fmt(v <= 15 ? 4.55 + 0.13 * v : 6.5 + 1.56 * Math.log(1 + (v - 15) / 12))} units take ${fmt((7.56 * v) / 12)} burn damage per second.`;
      case "harvest_aura": return `Other harvesters within ${fmt(3.5 + 0.1 * v)} units harvest ${fmt(Math.min(200, (20 * v) / 12), 1)}% more and faster.`;
      case "multi_harvest": return `Each harvest also takes from up to ${fmt(v)} more resource nodes in range.`;
      case "curse": return `Enemies it hits take ${fmt(v)}% more damage from every source for 5 seconds.`;
    }
    return "";
  }

  function levelHtml(lv, forWord) {
    if (!lv) return "";
    const t = meta.tiers[lv.tier];
    let h = `<dl class="stats"><dt>Difficulty</dt><dd><span class="tdot" style="--tc:var(${TIER_COLOR[lv.tier]})">${esc(t.name)}</span> <small>letter values ${lv.points}, score ${fmt(lv.score, 1)}</small></dd>` +
      `<dt>Rank needed</dt><dd>${lv.rank} <small>${esc(meta.rankNames[lv.rank])}</small></dd><dt>Waves</dt><dd>${lv.waves}</dd>`;
    if (lv.mods) h += `<dt>Faction</dt><dd>${esc(lv.faction)}</dd><dt>Terrain</dt><dd>${esc(lv.terrain)}</dd>`;
    h += "</dl>";
    if (!lv.mods) h += `<p class="lv-note">Loading level mods.</p>`;
    else if (lv.mods.length) h += `<ul class="mods">${lv.mods.map((m) => `<li>${esc(m.text)}</li>`).join("")}</ul>`;
    else h += `<p class="lv-note">No level mods${forWord ? "" : "; enemies attack from one side"}.</p>`;
    return h;
  }

  function renderDetail() {
    const body = $("d-body");
    if (S.sel < 0 || !db) return;
    const r = E.record(db, S.sel), B = meta.base, kc = KIND_CLASS(r);
    const d = (v, base, dec = 2) => { const x = v - base; return Math.abs(x) < 0.005 ? "" : ` <small class="${x > 0 ? "up" : "down"}">(${x > 0 ? "+" : ""}${fmt(x, dec)})</small>`; };
    $("d-title").textContent = r.kind === "T" ? (r.cursed ? "Cursed tower" : "Tower") : r.kind === "H" ? "Harvester" : "Modifier";
    let h = `<div class="${kc}"><div class="d-head"><div><div class="d-wrow"><h3 class="d-word"${r.length > 10 ? ' style="font-size:19px"' : ""}>${r.word}</h3>${favHtml(r.i, r.word, true)}</div>` +
      `<p class="d-kind">${esc(r.cursed ? "cursed tower" : r.kindName)} · ${r.length} letters · ${r.points} letter points · strength ${fmt(r.budget, 1)}</p></div>` +
      `${blkHtml(r, true)}${SP && SP.of(r.word) ? SP.flag(SP.of(r.word), "big") : ""}</div>`;
    h += sponsorHtml(r, "top") || sponsorHtml(r, "offer");
    if (S.mode === "meta") h += metaDetailHtml(r);
    if (r.kind === "T") {
      h += `<dl class="stats"><dt>HP</dt><dd>${fmt(r.health)}${d(r.health, B.T.h)}</dd><dt>Armor</dt><dd>${fmt(r.armor)}${d(r.armor, B.T.a)}</dd>` +
        `<dt>Dmg</dt><dd>${fmt(r.damage)}${d(r.damage, B.T.d)}</dd><dt>Atk Spd</dt><dd>${fmt(r.attackSpeed)} <small>(${fmt(r.aps)}/sec)</small></dd>` +
        `<dt>Range</dt><dd>${fmt(r.range)}${d(r.range, B.T.r)}${r.range > E.BASE_RANGE + 0.005 ? ` <small>reaches ${fmt(r.reach)}</small>` : ""}</dd>` +
        `<dt>Est. DPS</dt><dd>${fmt(r.dps, 1)} <small>one target, before armor</small></dd></dl>`;
    } else if (r.kind === "H") {
      h += `<dl class="stats"><dt>Harvests</dt><dd>${esc(r.resources.join(", "))}</dd><dt>Amount</dt><dd>${fmt(r.amount)}${d(r.amount, B.H.m)} <small>counts as ${Math.round(r.amount)}</small></dd>` +
        `<dt>Interval</dt><dd>${fmt(r.interval)}s${Math.abs(r.interval - B.H.i) > 0.0005 ? ` <small class="${r.interval < B.H.i ? "up" : "down"}">(${r.interval < B.H.i ? "" : "+"}${fmt(r.interval - B.H.i)}s)</small>` : ""}</dd>` +
        `<dt>Range</dt><dd>${fmt(r.range)}${d(r.range, B.H.r)}</dd><dt>HP</dt><dd>${fmt(r.health)}${d(r.health, B.H.h)}</dd><dt>Armor</dt><dd>${fmt(r.armor)}</dd>` +
        `<dt>Est. rate</dt><dd>${fmt(r.rate, 1)} <small>wood per minute; ore and crystal are slower</small></dd></dl>`;
    }
    if (r.deltas.length || r.specials.length) {
      h += `<div class="d-sec"><h3>${r.kind === "T" || r.kind === "H" ? "Specials" : "What it adds to a building"}</h3>`;
      for (const [stat, op, v] of r.deltas) {
        const label = E.STAT_LABEL[stat];
        let note = "";
        if (stat === "attack_speed") { const a = op === "mult" ? 2 * v : 2 + v; note = ` On a plain tower: 2 to ${fmt(a)} (${fmt(E.apsOf(a))} attacks per second).`; }
        else if (stat === "damage") note = ` On a plain tower: 15 to ${fmt(op === "mult" ? 15 * v : 15 + v)}.`;
        else if (stat === "range") note = ` On a plain tower: 5.32 to ${fmt(op === "mult" ? 5.32 * v : 5.32 + v)}.`;
        else if (stat === "toughness") note = ` On a plain tower: 100 to ${fmt(op === "mult" ? 100 * v : 100 + v)}.`;
        else if (stat === "harvest_speed") { const f = op === "mult" ? 1 + 1.5 * (v - 1) : 1 + 1.8 * v; note = ` On a plain harvester: one harvest every 3.2s becomes ${fmt(Math.max(0.3, 3.2 / f))}s.`; }
        else if (stat === "harvest_amount") note = ` On a plain harvester: 2 to ${fmt(op === "mult" ? 2 * v : 2 + v)}.`;
        h += `<p class="sp-line"><b>${op === "mult" ? "×" + fmt(v, 3) : (v >= 0 ? "+" : "") + fmt(v)} ${esc(label)}</b>${note}</p>`;
      }
      for (const [name, v] of r.specials) h += `<p class="sp-line"><b>${esc(E.STAT_LABEL[name])} ${fmt(v)}</b> ${specialText(name, v)}</p>`;
      h += "</div>";
    }
    if (r.cursed) h += `<div class="d-sec"><h3>Cursed word</h3><p>Built as a tower with plain stats and a Curse. Each cursed tower also rolls one random penalty when built:</p><ul class="mods">${meta.curseEffects.map((x) => `<li class="info">${esc(x)}</li>`).join("")}</ul>` +
      (r.isLevel ? `<p>Clearing the level ${r.word.toUpperCase()} adds it to your collection. Brought in a loadout it is still a cursed tower and rolls a penalty at the start of the level.</p>`
        : `<p class="nocol-p"><b>It cannot be collected.</b> No level is named ${r.word.toUpperCase()}, so it never joins your collection or a loadout. It is made from the rack only. ${cursedCounts().all - cursedCounts().levels} of the game's ${cursedCounts().all} cursed words are like this.</p>`) + `</div>`;
    if (r.classes && r.classes.length) {
      const need = (c) => c[2].map(([k, v]) => (k === "harvest_interval" ? `a harvest every ${fmt(v)}s or less` : `${(E.STAT_LABEL[k] || k.replace(/_/g, " ")).toLowerCase()} ${fmt(v)}+`)).join(" and ");
      h += `<div class="d-sec d-cls"><h3>Secret ${r.classes.length === 1 ? "class" : "classes"} met by its own stats</h3>` + r.classes.map((name) => { const c = E.CLASSES.find((x) => x[0] === name); return `<p><span class="cls">${esc(name)}</span> ${esc(c[3])} <small>Needs ${esc(need(c))}.</small></p>`; }).join("") +
        `<p class="hint">The game draws ornaments behind the letter of a building that holds a class, as shown beside the word. It tests a building's final stats, so modifiers, upgrades and relics can add classes this word does not have alone.</p></div>`;
    }
    const ups = [...new Set(r.word)].filter((ch) => S.tint[ch] || (S.link && S.link.letters && S.link.letters[ch.toUpperCase()]));
    if (ups.length) {
      // With the game link the upgrades are known exactly: add up what this word's tiles bring.
      let total = "";
      const SIM = simReady();
      if (SIM && S.link && Object.keys(S.link.letters).length) {
        const b = SIM.letterBonus(r.word, S.link.letters), parts = [];
        for (const k of ["damage", "range", "armor", "hp", "attack_speed", "harvest_amount"]) if (b[k]) parts.push(`+${fmt(b[k])} ${k.replace(/_/g, " ")}`);
        if (b.harvest_reduce) parts.push(`${fmt(b.harvest_reduce)}s off the harvest interval`);
        for (const k of Object.keys(b.specials)) parts.push(`+${fmt(b.specials[k])} ${(E.STAT_LABEL[k] || k.replace(/_/g, " ")).toLowerCase()}`);
        if (parts.length) total = `<p>Built from these tiles it gains <b>${esc(parts.join(", "))}</b> on top of the stats above.</p>`;
      }
      h += `<div class="d-sec"><h3>Upgraded letters in this word</h3>${ups.map((ch) => `<p class="sp-line"><b>${ch.toUpperCase()}</b> ${esc(upgradeText(ch))}</p>`).join("")}${total}</div>`;
    }
    h += semDetailHtml(r);
    const qs = E.questsOf(db, S.sel).filter((k) => k !== "class");
    if (qs.length) h += `<div class="d-sec"><h3>Quests this word counts toward</h3>${qs.map((k) => (S.mode === "loadout" ? `<span class="cls" title="${esc(questTip(k))}">${esc(questLabel(k))}</span>` :
      `<button type="button" class="cls qpick" data-qonly="${k}" aria-pressed="${S.questOnly === k}" title="${esc(questTip(k))} Press to list only the words for this quest.">${esc(questLabel(k))}</button>`)).join("")}</div>`;
    h += masteryHtml(r);
    if (r.isLevel) h += `<div class="d-sec"><h3>Level Preview</h3><p>Clear the level ${r.word.toUpperCase()} to add this building to your collection.</p>${levelHtml(E.levelOf(db, levels, S.sel), true)}</div>`;
    else if (r.kind === "Q" || r.kind === "A") h += `<div class="d-sec"><p>Modifiers are not levels. Attach one to a building; a building holds two.</p></div>`;
    h += `<div class="actions">`;
    if (S.mode === "rack" && E.search(db, { rack: S.rack, minLen: r.length, maxLen: r.length, starts: r.word }).ids.includes(S.sel)) h += `<button type="button" class="btn" data-act="remove">Remove these letters</button>`;
    if (r.isLevel) {
      const inL = S.loadout.includes(r.word);
      h += `<button type="button" class="btn" data-act="loadout">${inL ? "Remove from loadout" : "Add to loadout"}</button>` +
        `<button type="button" class="btn ghost" data-act="level">Play this level</button>`;
    }
    h += `<a class="btn ghost" style="text-decoration:none" href="https://en.wiktionary.org/wiki/${r.word}" target="_blank" rel="noopener">Definition</a></div></div>`;
    body.innerHTML = h;
    $("detail").classList.add("open");
    favAsk(r.word);
  }
  /** Draw the details again because something they show has arrived or changed. On a narrow screen the details are a sheet:
      one the player has closed stays closed, where renderDetail, which answers a press on a word, would bring it back up. */
  function refreshDetail() {
    if (S.sel < 0 || !db) return;
    const open = $("detail").classList.contains("open");
    renderDetail();
    $("detail").classList.toggle("open", open);
  }

  // ------------------------------------------------------------------------------------------
  // Semantic bonus. A modifier whose word fits its building's word gives the building up to +50% damage, or harvest
  // on a harvester. semantic.js ranks the modifiers for a building the way the game's code does. Its data is fetched
  // when a building is first named: the modifiers' vectors (1.4 MB) and the named pairs (0.4 MB) once, then 128
  // bytes for each building.
  // ------------------------------------------------------------------------------------------
  const SEM = window.BabbleSemantic || null;
  const sem = { loader: null, ranks: new Map(), wait: new Set(), error: "", best: null, bestKey: "", timer: 0, played: [] };      // played: buildings taken off the rack with Remove these letters
  function semFiltering() { return S.sem.only && S.sem.hosts.length > 0 && S.mode !== "loadout"; }
  /** The buildings named in the Modifiers column: the words typed there that are towers or harvesters, eight at most. */
  function semParse() {
    const hosts = [];
    if (db) for (const w of S.sem.text.toLowerCase().split(/[^a-z]+/)) { const i = w ? db.index.get(w) : undefined; if (i !== undefined && db.kind[i] < 2 && !hosts.includes(w)) hosts.push(w); }
    S.sem.hosts = hosts.slice(0, 8);
  }
  /** What was typed in the box. The search waits for a pause in the typing, so that half a word is not looked up. */
  function setSem(text, now) {
    S.sem.text = String(text || "").toUpperCase().replace(/[^A-Z]+/g, " ").trim().slice(0, 80);
    clearTimeout(sem.timer); sem.timer = 0;
    const go = () => {
      const had = S.sem.hosts.length;
      sem.timer = 0; semParse(); sem.error = ""; sem.best = null; S.shown.M = PAGE;
      if (!had && S.sem.hosts.length) S.sem.only = true;      // a building named afresh starts out as a filter
      update(); refreshSemDetail();
    };
    if (now) go(); else sem.timer = setTimeout(go, 350);
  }
  /** The modifiers that fit one building: a Map from semantic.js, or null while its data is on the way (the page is drawn again when it lands). */
  function semOf(word) {
    if (sem.ranks.has(word)) return sem.ranks.get(word);
    const i = db.index.get(word);
    if (!SEM || sem.wait.has(word) || sem.error || i === undefined || db.kind[i] > 1) return null;
    sem.wait.add(word);
    if (!sem.loader) sem.loader = SEM.loader("data/", CFG.dataVersion);
    sem.loader.load().then((st) => {
      const rows = SEM.hostRows(db);
      if (st.M.hosts !== db.semHosts) throw new Error("mismatch");
      return sem.loader.vec(rows[i]).then((hv) => { sem.ranks.set(word, SEM.pairing(st.M, st.pairs, word, hv)); });
    }).catch((e) => {
      // Said only while the word is still wanted: a building typed and replaced since is no longer anyone's concern.
      if (S.sem.hosts.includes(word) || (S.sel >= 0 && db.words[S.sel] === word)) sem.error = e && e.message === "mismatch" ? "The pairing data does not match this word list. Reload the page." : "The pairing data did not load. Check the connection and try again.";
    }).then(() => { sem.wait.delete(word); sem.best = null; update(); refreshSemDetail(); });
    return null;
  }
  /** Redraw the semantic-bonus part of the open details in place: the rest of the panel, and whether it is open, stay as they are. */
  function refreshSemDetail() {
    const box = document.querySelector("#d-body .d-sem");
    if (!box || S.sel < 0 || !db) return;
    const h = semDetailHtml(E.record(db, S.sel));
    if (h) box.outerHTML = h; else box.remove();
  }
  /** What the modifiers give the buildings named: Map(word index -> [{ host, fraction, low, high, via }], the largest first).
      Null with no building named, and while the data is on the way. */
  function semNow() {
    const hosts = S.sem.hosts;
    if (!SEM || !db || !hosts.length || S.mode === "loadout") return null;
    const key = hosts.join(" ");
    if (sem.best && sem.bestKey === key) return sem.best;
    const maps = hosts.map(semOf);
    if (maps.some((m) => !m)) return null;
    const out = new Map();
    hosts.forEach((host, k) => {
      for (const [w, e] of maps[k]) {
        const i = db.index.get(w);
        if (e.high <= 0 || i === undefined || db.kind[i] < 2) continue;
        let a = out.get(i); if (!a) out.set(i, (a = []));
        a.push({ host, fraction: e.fraction, low: e.low, high: e.high, via: e.via });
      }
    });
    for (const a of out.values()) a.sort((x, y) => (y.fraction - x.fraction) || (y.high - x.high));
    sem.best = out; sem.bestKey = key;
    return out;
  }
  const semWhat = (host) => (db.kind[db.index.get(host)] === 1 ? "harvest amount" : "damage");
  /** "+50%" for a share of the bonus. A word tied for a last place carries a question mark: the game may leave it off its list. */
  function semPct(x) { const p = SEM.percentOf(x.fraction); return p ? `+${p}%${x.low === 0 ? "?" : ""}` : `+${SEM.percentOf(x.high)}%?`; }
  function semTip(x, host) {
    const H = host.toUpperCase(), what = semWhat(host);
    return x.low === 0 ? `Tied for the last place on the game's list for ${H}: the game gives +${SEM.percentOf(x.high)}% ${what} or nothing.` : `Semantic bonus: +${SEM.percentOf(x.fraction)}% ${what} for ${H}.`;
  }
  function semBadge(x) { return `<span class="semb" title="${esc(semTip(x, x.host))}">${semPct(x)} ${db.kind[db.index.get(x.host)] === 1 ? "HARVEST" : "DMG"} · ${esc(x.host.toUpperCase())}</span>`; }
  /** The Modifiers column's own row for the bonus: what was typed, and what came of it. */
  function paintSem(mods, best) {
    const inp = $("sem-in"), only = $("sem-only"), note = $("sem-note"), ddb = document.querySelector('[data-dd="M-sem"]');
    if (!SEM) { inp.closest(".colf-row").hidden = true; note.hidden = true; ddb.hidden = true; return; }
    $("dv-M-sem").textContent = ddText(S.sem.hosts.map((w) => w.toUpperCase()), ""); ddb.classList.toggle("on", S.sem.hosts.length > 0);
    if (document.activeElement !== inp) inp.value = S.sem.text;
    only.hidden = !S.sem.hosts.length; only.setAttribute("aria-pressed", S.sem.only ? "true" : "false");
    const typed = S.sem.text.toLowerCase().split(/[^a-z]+/).filter(Boolean), odd = typed.find((w) => !S.sem.hosts.includes(w));
    // Buildings the page already knows of, one press away: those the game link reports, those played from this rack, the loadout, and the words listed as built.
    const st = S.link && S.link.st, linked = st && st.game === "level" ? ((st.board && st.board.buildings) || []).map((b) => b.word).concat((st.level && st.level.loadout) || []).map((w) => String(w || "").toLowerCase()) : [];
    const known = [...new Set([...linked, ...sem.played, ...S.loadout, ...builtWords()])].filter((w) => { const i = db.index.get(w); return i !== undefined && db.kind[i] < 2 && !S.sem.hosts.includes(w); }).slice(0, 6);
    const sug = $("sem-sug"); sug.hidden = !known.length || S.sem.hosts.length >= 8;
    sug.innerHTML = known.length ? `<span class="lab">Yours</span>` + known.map((w) => `<button type="button" class="chip" data-semadd="${w}" title="Name ${w.toUpperCase()} as a building you have">+ ${w.toUpperCase()}</button>`).join("") : "";
    let t;
    if (!typed.length) t = "Name a building you have. A modifier that fits its word adds up to +50% damage, or harvest.";
    else if (!S.sem.hosts.length) t = db.index.has(odd) ? `${odd.toUpperCase()} is a modifier. Name the tower or harvester it would go on.` : `${odd.toUpperCase()} is not in the game's word list.`;
    else if (!best) t = sem.error || "Loading the game's pairing data.";
    else {
      const n = mods.filter((i) => best.has(i)).length, names = S.sem.hosts.map((h) => h.toUpperCase()).join(", ");
      t = `${n.toLocaleString("en-US")} of the modifiers ${S.mode === "meta" ? "listed" : "your tiles spell"} ${n === 1 ? "fits" : "fit"} ${names}` +
        (S.sem.hosts.length === 1 ? `, of the ${best.size.toLocaleString("en-US")} in the game that do.` : ".") + (odd ? ` ${odd.toUpperCase()} is not a tower or harvester.` : "");
    }
    note.textContent = t;
    // One press from a named building to the whole list of modifiers that fit it, in its details.
    if (best && S.sem.hosts.length) note.insertAdjacentHTML("beforeend", " " + S.sem.hosts.map((h) => `<button type="button" class="more" data-i="${db.index.get(h)}" title="Every modifier that fits ${h.toUpperCase()}, in its details">All for ${h.toUpperCase()}</button>`).join(" "));
  }
  /** In a word's details: for a building, the modifiers that fit it; for a modifier, what it gives the buildings named. */
  function semDetailHtml(r) {
    if (!SEM) return "";
    const hint = `<p class="hint">A modifier gives its semantic bonus to the first building it is placed on each round. The Poetic relic makes the bonus four times as large.</p>`;
    if (r.kind === "Q" || r.kind === "A") {
      if (S.mode === "loadout") return "";
      if (!S.sem.hosts.length) return `<div class="d-sec d-sem"><h3>Semantic bonus</h3><p>On a building whose word it fits, a modifier also gives +30% to +50% damage, or harvest amount on a harvester. Name your building in the Modifiers column to see whether this one fits it.</p></div>`;
      const best = semNow();
      if (!best) return `<div class="d-sec d-sem"><h3>Semantic bonus</h3><p class="hint">${esc(sem.error || "Loading the game's pairing data.")}</p></div>`;
      const mine = best.get(r.i) || [];
      return `<div class="d-sec d-sem"><h3>Semantic bonus</h3>` + S.sem.hosts.map((host) => {
        const x = mine.find((y) => y.host === host);
        return `<p class="sp-line">${x ? `<b class="semt">${semPct(x)} ${semWhat(host)}</b> on ${host.toUpperCase()}.${x.low === 0 ? " " + esc(semTip(x, host)) : ""}` : `No semantic bonus on ${host.toUpperCase()}.`}</p>`;
      }).join("") + hint + `</div>`;
    }
    const W = r.word.toUpperCase(), what = r.kind === "H" ? "harvest amount" : "damage", p = sem.ranks.get(r.word);
    let h = `<div class="d-sec d-sem"><h3>Semantic bonus</h3>`;
    if (!p) return h + `<p>A modifier whose word fits ${W} gives it up to +50% ${what}.</p>` + (sem.wait.has(r.word) ? `<p class="hint">Loading the game's pairing data.</p>` :
      `${sem.error ? `<p class="hint">${esc(sem.error)}</p>` : ""}<p><button type="button" class="btn ghost small" data-act="sem-show">${sem.error ? "Try again" : "Show the modifiers that fit"}</button></p>`) + `</div>`;
    const all = [];
    for (const [w, e] of p) { const i = db.index.get(w); if (e.high > 0 && i !== undefined && db.kind[i] >= 2) all.push({ w, i, e }); }
    all.sort((a, b) => (b.e.fraction - a.e.fraction) || (a.w < b.w ? -1 : 1));
    const full = all.filter((x) => x.e.fraction === 1), part = all.filter((x) => x.e.fraction > 0 && x.e.fraction < 1), tied = all.filter((x) => x.e.low === 0);
    const link = (x, pct) => `<button type="button" class="wlink" data-i="${x.i}">${x.w.toUpperCase()}</button>${pct ? `<small>${semPct(x.e)}</small>` : ""}`;
    h += `<p><b>${(full.length + part.length).toLocaleString("en-US")}</b> modifiers fit ${W}: ${full.length.toLocaleString("en-US")} give it the full +50% ${what} and ${part.length.toLocaleString("en-US")} give +30% to +49%.</p>`;
    if (S.mode !== "loadout" && E.rackOf(S.rack).size) {
      const can = new Set(E.search(db, { rack: S.rack, kinds: "QA", rules: rulesNow(), applyWordRules: S.hideBlocked, built: builtWords() }).ids), mine = all.filter((x) => can.has(x.i));
      h += mine.length ? `<p class="semw"><span class="lab2">Your tiles spell ${mine.length} of them</span>${mine.map((x) => link(x, true)).join(" ")}</p>` : `<p>Your tiles spell none of them now.</p>`;
    }
    h += `<details class="semall"><summary>All ${full.length.toLocaleString("en-US")} at +50%</summary><p class="semw">${full.map((x) => link(x)).join(" ")}</p></details>`;
    if (part.length) h += `<details class="semall"><summary>The ${part.length.toLocaleString("en-US")} at +30% to +49%</summary><p class="semw">${part.map((x) => link(x, true)).join(" ")}</p></details>`;
    if (tied.length) h += `<p class="hint">Tied for a last place on one of the game's lists, so the game may count ${tied.length === 1 ? "it" : "them"} or not: ${tied.map((x) => x.w.toUpperCase()).join(", ")}.</p>`;
    return h + `<p><button type="button" class="btn ghost small" data-act="sem-use">List these in the Modifiers column</button></p>` + hint + `</div>`;
  }

  /** The sponsored words among the results, in the order the results are in, as one row above the columns.
      The columns themselves are never reordered for a sponsor. */
  let sponMark = null;
  function sponsorRow(ids) {
    const d = SP && SP.data;
    if (!d) return "";
    if (!sponMark) { sponMark = new Uint8Array(db.words.length); for (const w of Object.keys(d.words)) if (db.index.has(w)) sponMark[db.index.get(w)] = 1; }
    const hit = [];
    for (let k = 0; k < ids.length; k++) if (sponMark[ids[k]]) hit.push(ids[k]);
    if (!hit.length) return "";
    const show = hit.slice(0, 10);
    return `<p class="spon-row"><span>Sponsored words here</span>${show.map((i) => `<button type="button" class="spon-chip" data-i="${i}">${SP.flag(SP.of(db.words[i]))}<span>${db.words[i]}</span></button>`).join("")}` +
      `${hit.length > show.length ? `<span>and ${hit.length - show.length} more</span>` : ""}</p>`;
  }

  /** The sponsor's line on a sponsored word's card. Under 1,400 px wide, where the row of sponsored words over the list is
      left out, the card gleams and shows this while it is pointed at; the details carry the sponsor's link. */
  function sponsorAdHtml(sp) {
    const who = [sp, ...sp.also].map((x) => x.name || "a player who gave no name").join(", ");
    let site = "";
    try { site = sp.url ? new URL(sp.url).hostname.replace(/^www\./, "") : ""; } catch (e) { site = ""; }
    return `<span class="spon-ad"><b>Sponsored by ${esc(who)}</b>${sp.kind ? ` <span class="spon-kind">${esc(sp.kind)}</span>` : ""}` +
      `${sp.line ? ` <span class="spon-line">${esc(sp.line)}</span>` : ""}${site ? ` <span class="spon-url">${esc(site)}</span>` : ""}</span>`;
  }
  /** A sponsored word names its sponsor under the heading. Any other word offers the flag, when sponsoring is open. */
  function sponsorHtml(r, where) {
    const sp = SP && SP.of(r.word);
    if (where === "top") {
      if (!sp) return "";
      const one = (x) => (x.name ? (x.url ? `<a href="${esc(x.url)}" target="_blank" rel="sponsored noopener">${esc(x.name)}</a>` : `<b>${esc(x.name)}</b>`) : "a player who gave no name");
      return `<div class="spon"${sp.color ? ` style="--fc:${sp.color}"` : ""}><p class="spon-who">Sponsored by ${[sp, ...sp.also].map(one).join(", ")}${sp.kind ? ` <span class="spon-kind">${esc(sp.kind)}</span>` : ""}</p>` +
        `${sp.line ? `<p class="spon-line">${esc(sp.line)}</p>` : ""}</div>`;
    }
    if (sp || !SP || !SP.open()) return "";
    return `<details class="spon-offer"><summary>${SP.flag({ name: "", color: "" })} Sponsor this word for ${SP.price()}</summary><p>A small flag goes on ${r.word.toUpperCase()} for everyone who looks it up, with your name if you give one. A flag does not change a word's stats or where it sorts.</p>` +
      `${SP.offer(r.word, "sp-d")}<p class="spon-fine"><a href="sponsors.html">How sponsoring works</a></p></details>`;
  }

  /** Word mastery: what a mastered copy of the word is built with, and the three goals that master it. */
  function masteryHtml(r) {
    if (!r.isLevel || r.cursed || (r.kind !== "T" && r.kind !== "H")) return "";
    const SIM = simReady();
    if (!SIM) { loadSim().then(() => { if (S.sel === r.i) refreshDetail(); }).catch(() => {}); return ""; }
    const m = SIM.masteredWord(db, r.i), mask = (S.save && S.save.mastery[r.word]) | 0, done = mask === 7;
    let h = `<div class="d-sec"><h3>Word mastery${done ? ' <span class="star" title="You have mastered this word">★ mastered</span>' : ""}</h3>`;
    if (m) {
      const ch = [], add = (label, now, was, dec) => { if (Math.abs(now - was) > 0.004) ch.push(`<span>${label} <b>${fmt(now, dec)}</b> <small>from ${fmt(was, dec)}</small></span>`); };
      if (r.kind === "T") { add("DMG", m.damage, r.damage); add("ATK SPD", E.attackSpeedOf(m.interval), r.attackSpeed); add("RANGE", m.range, r.range); }
      else { add("AMOUNT", m.amount, r.amount); if (Math.abs(m.interval - r.interval) > 0.0004) ch.push(`<span>EVERY <b>${fmt(m.interval)}s</b> <small>from ${fmt(r.interval)}s</small></span>`); add("RANGE", m.range, r.range); }
      add("HP", m.health, r.health); add("ARMOR", m.armor, r.armor);
      for (let k = 0; k < r.specials.length; k++) { const [name, v] = r.specials[k], mv = m.specials[k] ? m.specials[k][1] : v * 1.4; ch.push(`<span>${esc(E.STAT_LABEL[name].toUpperCase())} <b>${fmt(mv)}</b> <small>from ${fmt(v)}</small></span>`); }
      h += ch.length ? `<p>${done ? "Built" : "Once mastered it is built"} with every lead over a plain ${r.kind === "T" ? "tower" : "harvester"} grown by 40%, from the rack or the loadout:</p><p class="mstats">${ch.join("")}</p>` :
        `<p>Mastery grows by 40% whatever a word does better than a plain ${r.kind === "T" ? "tower" : "harvester"}. This word has plain stats, so mastering it changes nothing.</p>`;
    }
    if (!mastery) {
      h += `<p><button type="button" class="btn ghost small" data-act="mastery-goals">Show its three mastery goals</button></p>`;
    } else {
      const goals = SIM.masteryGoals(db, mastery, r.i);
      if (goals) {
        const W = r.word.toUpperCase(), lv = (g) => (g.level < 0 ? "a level" : `<button type="button" class="wlink" data-lvgo="${g.word}">${g.word.toUpperCase()}</button>`);
        const text = [(g) => `Clear ${lv(g)} with ${W} as the only word in your loadout.`, (g) => `Score ${g.score} or more on ${lv(g)} with ${W} in your loadout.`, (g) => `Clear ${lv(g)} and complete its major quest with ${W} in your loadout.`];
        h += `<ol class="mgoals">${goals.map((g, k) => `<li${mask & (1 << k) ? ' class="done"' : ""}>${text[k](g)}</li>`).join("")}</ol>`;
      }
    }
    return h + `<p class="hint">Mastery opens at rank 5. Doing all three goals with the word in your loadout masters it.</p></div>`;
  }
  /** The player's own progress: from the game's save file, or from the game link. */
  /** The ELOQUENT talent is the player's own, so it is kept in this browser between visits. */
  const TALENT_KEY = "babbletiles.eloquent";
  function talentKept() { try { return localStorage.getItem(TALENT_KEY) === "1"; } catch (e) { return false; } }
  /** keep: the player ticked the box, so the choice is stored. A save file or the game link sets it for this visit only. */
  function setTalent(on, keep) {
    S.patTalent = !!on;
    if (keep) try { if (on) localStorage.setItem(TALENT_KEY, "1"); else localStorage.removeItem(TALENT_KEY); } catch (e) { /* private mode: the tick still holds for this visit */ }
    const box = $("pat-talent"); if (box) box.checked = S.patTalent;
  }
  function setSave(save, source) {
    if (typeof save.eloquent === "boolean" && save.eloquent !== S.patTalent) setTalent(save.eloquent, false);
    S.save = { rank: save.rank | 0, unlocked: new Set((save.unlocked || []).map((w) => String(w).toLowerCase())), mastery: save.mastery || {}, rackBonus: save.rackBonus | 0, source };
    $("own-row").hidden = false;
    $("l-save-note").textContent = `${S.save.unlocked.size} buildings unlocked, ${Object.values(S.save.mastery).filter((m) => m === 7).length} mastered, rank ${S.save.rank} (${source.replace(", updated", "")}).`;
    if (S.rank !== S.save.rank && source !== "game link, updated") { const was = tierView(); S.rank = Math.min(8, S.save.rank); $("rank").value = String(S.rank); rankChanged(was); renderChips(); }
    update(); refreshDetail();
  }
  /** Fixed on a level of the top tier: the starting letters and the order relics are offered in come from the level's name. */
  function fixedHtml(lv) {
    const SIM = simReady();
    if (!SIM) { loadSim().then(renderLevel).catch(() => {}); return `<p class="lv-note">Loading this level's fixed draws.</p>`; }
    try {
      const mods = SIM.modsFromTexts(lv.mods, lv.word), base = SIM.startingHand({ levelWord: lv.word, difficulty: 7, mods, rackBonus: 0 }).tiles, more = SIM.startingHand({ levelWord: lv.word, difficulty: 7, mods, rackBonus: 4 }).tiles;
      const mini = (t, cls) => [...t].map((ch) => `<span class="mini${cls || ""}">${ch}</span>`).join("");
      const deck = SIM.relicDecks(lv.word).deck, per = mods.oneRelicChoice ? 1 : 3, name = (i) => { const r = SIM.data.relics[i]; return `<span class="relic" title="${esc(r.desc)}">${esc(r.name.charAt(0) + r.name.slice(1).toLowerCase())}</span>`; };
      const usable = deck.filter((i) => !(mods.oneRelicChoice && SIM.data.relics[i].id === "scorched"));
      let offers = "";
      for (let k = 0; k < 5; k++) offers += `<li><small>${SIM.data.relicBuyCosts[Math.min(k, SIM.data.relicBuyCosts.length - 1)]} ore</small> ${usable.slice(k * per, k * per + per).map(name).join("")}</li>`;
      return `<details class="fixed" data-open="fixed"${open.fixed ? " open" : ""}><summary>Fixed on this Void level</summary><p class="gline"><span class="lab2">Starting letters</span>${mini(base)}${more.length > base.length ? mini(more.slice(base.length), " dim") : ""}<small>${more.length > base.length ? "the paler tiles come with the +2 rack talents" : ""}</small></p>` +
        `<p class="gline"><span class="lab2">Relic offers, in order</span></p><ol class="offers">${offers}</ol><p class="hint">Void levels deal the same starting letters and offer relics in the same order to everyone. A relic you already hold is skipped, and Collector is offered only while you hold fewer than four.</p></details>`;
    } catch (e) { return ""; }
  }

  /** A quest's title as the game writes it, with this level's count, letter or word filled in. */
  function gameQuestTitle(q) {
    const info = meta.quests.list.find((x) => x.id === q.kind) || { title: q.name || "" };
    return info.title.replace(/^\d+(?= )/, String(q.target)).replace(/^(USE|HOLD|MINE OUT) \d+/, (m, a) => `${a} ${q.target}`).replace("{L}", q.letter || "?").replace("<WORD>", (q.word || "").toUpperCase());
  }
  /** The finder's key for a game quest, or "" when the quest does not depend on the word made. */
  function gameQuestKey(q) {
    const info = meta.quests.list.find((x) => x.id === q.kind), word = String(q.word || "").toLowerCase();
    if (!info) return "";
    if ((q.kind === 25 || q.kind === 28) && word && db.index.has(word)) return "word:" + word;
    return info.key === "letter" ? (q.letter ? "letter:" + String(q.letter).toLowerCase() : "") : info.key;
  }
  const open = { fixed: false, quests: false, seed: false };
  /** A quest's title as something to press: it limits the list to the words for that quest. A quest that no word moves stays plain text,
      except the one that asks for a metaword, which opens the Metaword Finder on rows long enough. */
  function questPick(key, html, metaQuest) {
    if (key) return `<button type="button" class="qpick" data-qonly="${esc(key)}" aria-pressed="${S.questOnly === key}" title="List only the words for this quest">${html}</button>`;
    if (metaQuest) return `<button type="button" class="qpick" data-qmeta="1" title="Open the Metaword Finder on rows of 8 or more letters">${html}</button>`;
    return html;
  }
  let levelQuestsNow = null;
  /** The quests a level gives. They follow from its name, so they are the same on every attempt. */
  function questsHtml(lv) {
    const SIM = simReady();
    levelQuestsNow = null;
    if (!SIM) { loadSim().then(renderLevel).catch(() => {}); return ""; }
    let q;
    try { q = SIM.levelQuests({ levelWord: lv.word, difficulty: lv.tier, mods: SIM.modsFromTexts(lv.mods, lv.word) }); } catch (e) { return ""; }
    if (!q.major && !q.minors.length) return "";
    levelQuestsNow = q;
    const title = (x) => questPick(gameQuestKey(x), esc(gameQuestTitle(x)), x.kind === 30);
    const hold = q.majorIf.map((x) => `<li class="major"><span>${esc(gameQuestTitle(x))} <small>major, if the map holds that much ${esc(x.resource)}</small></span></li>`).join("");
    const major = q.major ? `<li class="major"><span>${title(q.major)} <small>major${q.majorIf.length ? ", otherwise" : ""}</small></span></li>` : "";
    const minors = q.minors.map((m) => `<li><span>${title(m)}</span><b>+${esc(String(m.reward).toLowerCase())}</b>${m.kind === 28 && m.word ? `<span class="answer">answer <b>${esc(m.word.toUpperCase())}</b></span>` : ""}</li>`).join("");
    const showing = new Set(q.minors.map((m) => m.kind)), later = q.order.filter((k) => !showing.has(k)).slice(0, 6).map((k) => meta.quests.list.find((x) => x.id === k)).filter(Boolean);
    return `<details class="fixed" data-open="quests"${open.quests ? " open" : ""}><summary>Quests on this level</summary><ul class="glist">${hold}${major}${minors}</ul>` +
      (later.length ? `<p class="gline"><span class="lab2">Minor quests after these, in order</span>${later.map((x) => `<span class="relic" title="${esc(x.tip)}">${esc(x.title.replace("MAKE '<WORD>'", "MAKE A NAMED WORD"))}</span>`).join("")}</p>` : "") +
      `<p><button type="button" class="btn ghost small" data-act="use-level-quests">Put these in my quests</button></p>` +
      `<p class="hint">Press a quest to list only the words for it. A level's quests follow from its name, so every attempt gets the same ones, the Mystery Word included. Quests appear from rank 4.</p></details>`;
  }
  /**
   * The attempt's seed, worked out from the starting letters (tiers below Void). The seed decides the relic offers and the
   * letter-upgrade cards, so finding it shows them before they are bought. The search runs in background workers.
   */
  let hunt = null;
  function seedHtml(lv) {
    if (lv.tier >= 7 || (S.link && S.link.game === "level")) return "";
    const SIM = simReady();
    if (!SIM || !SIM.findDraftSeeds) return "";
    let body;
    if (hunt && hunt.level === lv.word) {
      if (hunt.running) body = `<p class="gline">Searching for the seed that deals <b>${esc(hunt.hand)}</b>: ${Math.round((100 * hunt.done) / hunt.total)}% <button type="button" class="btn ghost small" data-act="seed-stop">Stop</button></p>`;
      else if (!hunt.seeds.length) body = `<p class="gline">No seed deals <b>${esc(hunt.hand)}</b> in that order on this level. The rack has to be exactly as the level dealt it: nothing played, moved, shuffled or sorted.</p><p><button type="button" class="btn ghost small" data-act="seed-find">Search again</button></p>`;
      else {
        const mods = SIM.modsFromTexts(lv.mods, lv.word), name = (i) => { const r = SIM.data.relics[i]; return `<span class="relic" title="${esc(r.desc)}">${esc(r.name.charAt(0) + r.name.slice(1).toLowerCase())}</span>`; };
        body = `<p class="gline">${hunt.seeds.length === 1 ? "One seed deals" : hunt.seeds.length + " seeds deal"} <b>${esc(hunt.hand)}</b>${hunt.seeds.length > 1 ? ". They differ in what they offer; your first relic offer or upgrade draft shows which is yours" : ""}.</p>` + hunt.seeds.map((seed) => {
          let o, d;
          try { o = SIM.rollOffer({ levelWord: lv.word, difficulty: lv.tier, draftSeed: seed, active: [], mods }); d = SIM.rollCards({ draftSeed: seed, crystalUpgrades: 0, buffs: {}, mods }); } catch (e) { return ""; }
          return `<div class="gdraw"><span class="lab">Seed ${seed}</span><small>first relic offer</small>${o.offer.filter((i) => i >= 0).map(name).join("")}<small>first letter upgrade cards</small>${d.cards.map((x) => `<span class="relic"><span class="mini t-${esc(x.tierName)}">${esc(x.letter)}</span>+${fmt(x.value)} ${esc(String(x.title || x.key).toLowerCase())}</span>`).join("")}</div>`;
        }).join("") + `<p class="hint">A restart before wave 3 starts keeps the seed, so it deals these letters and offers again.</p>`;
      }
    } else body = `<p class="gline">On this tier the relic offers and the letter-upgrade cards follow from a seed drawn for the attempt, and the seed can be worked out from your starting letters. With the rack showing exactly what the level dealt, in the order dealt:</p><p><button type="button" class="btn ghost small" data-act="seed-find">Find the seed</button></p>`;
    return `<details class="fixed" data-open="seed"${open.seed ? " open" : ""}><summary>This attempt's relic offers and upgrade cards</summary>${body}</details>`;
  }
  function stopHunt() { if (hunt) { for (const w of hunt.workers) w.terminate(); hunt.workers = []; hunt.running = false; } }
  function startHunt() {
    const lv = levelInfo(), SIM = simReady(), hand = S.rack.toUpperCase();
    if (!lv || !lv.mods || !SIM) return;
    stopHunt();
    const mods = SIM.modsFromTexts(lv.mods, lv.word);
    hunt = { level: lv.word, hand, done: 0, total: 64, seeds: [], running: /^[A-Z]{6,}$/.test(hand), workers: [] };
    open.seed = true;
    if (!hunt.running) { renderLevel(); return; }
    // 10 tiles are dealt, plus 2 for each rack talent, less the level's rack penalty: the hand's length tells the talents
    const rackBonus = Math.max(0, hand.length - 10 + (mods.rackSizePenalty || 0)), span = 2147483648 / hunt.total;
    const src = `importScripts(${JSON.stringify(new URL("sim.js?v=2", location.href).href)});onmessage=function(e){var m=e.data;if(m.data)BabbleSim.init(m.data);var r=BabbleSim.findDraftSeeds(m.job);postMessage({seeds:r.seeds});};`;
    let next = 0;
    const mine = hunt, give = (w, first) => { if (next >= mine.total) return false; const k = next++; w.postMessage({ data: first ? SIM.data : null, job: { hand, mods, rackBonus, from: k * span, to: (k + 1) * span } }); return true; };
    const n = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));
    for (let k = 0; k < n; k++) {
      let w;
      try { w = new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" }))); } catch (e) { break; }
      w.onmessage = (e) => {
        if (hunt !== mine) return;
        mine.done++; for (const sd of e.data.seeds) if (!mine.seeds.includes(sd)) mine.seeds.push(sd);
        if (!give(w, false) && mine.done >= mine.total) stopHunt();
        renderLevel();
      };
      w.onerror = () => { if (hunt === mine) { stopHunt(); renderLevel(); } };
      mine.workers.push(w); give(w, true);
    }
    if (!mine.workers.length) mine.running = false;
    renderLevel();
  }

  // ------------------------------------------------------------------------------------------
  // Level panel
  // ------------------------------------------------------------------------------------------
  function renderLevel() {
    const info = $("lv-info"), note = $("lv-note"), name = E.cleanWord($("lv-name").value);
    note.className = "lv-note";
    document.body.removeAttribute("data-terrain");
    if (!db) return;
    if (!name) {
      info.innerHTML = "";
      note.textContent = S.mode !== "loadout" ? "Every word is also a level. Type the one you are playing to apply its word rules." : "Type the level you plan to play to apply its starting-building rules.";
      return;
    }
    const i = db.index.get(name);
    if (i === undefined || !db.isLevel[i]) {
      info.innerHTML = "";
      if (S.level) note.textContent = "";
      else { note.className = "lv-note err"; note.textContent = i === undefined ? (name.length < 3 ? "Level names have 3 or more letters." : `${name.toUpperCase()} is not in the game's word list.`) : `${name.toUpperCase()} is a ${db.kind[i] >= 2 ? "modifier" : "cursed word"}, so it is not a level.`; }
      return;
    }
    const lv = E.levelOf(db, levels, i), t = meta.tiers[lv.tier];
    if (lv.terrain) document.body.setAttribute("data-terrain", lv.terrain);
    let h = `<div class="lv-facts"><span>Difficulty: <b style="color:var(${TIER_COLOR[lv.tier]})">${esc(t.name)}</b></span><span>Waves: <b>${lv.waves}</b></span>`;
    if (lv.mods) h += `<span>Faction: <b>${esc(lv.faction)}</b></span><span>Terrain: <b>${esc(lv.terrain)}</b></span>`;
    h += `</div>`;
    if (!lv.mods) h += `<p class="lv-note">Loading level mods.</p>`;
    else if (!lv.mods.length) h += `<p class="mods-h">Level Mods:</p><p class="lv-note" style="margin-top:2px">None. Only the 3-letter minimum applies.</p>`;
    else {
      const rack = S.mode !== "loadout";
      h += `<p class="mods-h">Level Mods:</p><ul class="mods">` + lv.mods.map((m) => {
        const one = E.rulesFrom([m]);
        const applied = rack ? (E.hasWordRules(one) || one.uniqueTowerFirst || one.uniqueTowerLen || one.uniqueModLen) : E.hasStarterRules(one);
        const cls = applied ? "rule" : one.tiles.length ? "tilerule" : "info";
        return `<li class="${cls}">${esc(m.text)}</li>`;
      }).join("") + "</ul>";
      const r = E.rulesFrom(lv.mods);
      if (rack && (r.uniqueTowerFirst || r.uniqueTowerLen || r.uniqueModLen)) h += `<p class="hint">List the words you have built under Restrictions so the unique-letter and unique-length rules can be checked.</p>`;
      if (!rack && r.loadoutLimit) h += `<p class="hint">This level lets you bring ${r.loadoutLimit} starting buildings.</p>`;
      if (rack && SEM && lv.mods.some((m) => /^Towers without a semantic bonus/.test(m.text))) h += `<p class="hint">Name a tower in the Modifiers column (+50% bonus with) to list the modifiers that give it a semantic bonus.</p>`;
    }
    if (lv.mods && lv.tier === 7) h += fixedHtml(lv);
    if (lv.mods && S.mode !== "loadout") h += questsHtml(lv) + seedHtml(lv);
    info.innerHTML = h;
    note.textContent = "";
  }

  /** The line of tabs over the level's panels. Where the level's panel is folded, its first tab is the level: the word Level until one is
      set, then the level's name with the colour of its difficulty. The Rules tab carries a mark while a word rule is in force. */
  function paintLevelTab() {
    const t = $("st-level"), i = S.level ? db.index.get(S.level) : undefined, set = i !== undefined && !!db.isLevel[i];
    t.classList.toggle("set", set);
    $("st-lvname").textContent = set ? S.level.toUpperCase() : "";
    if (set) t.style.setProperty("--tc", `var(${TIER_COLOR[db.tier[i]]})`); else t.style.removeProperty("--tc");
    t.title = set ? `The level you are playing: ${S.level.toUpperCase()}` : "The level you are playing";
    if (set) t.setAttribute("aria-label", `Level: ${S.level.toUpperCase()}`); else t.removeAttribute("aria-label");
    const r = rulesNow(), on = !!(E.hasWordRules(r) || r.uniqueTowerFirst || r.uniqueTowerLen || r.uniqueModLen);
    $("st-rn").className = on ? "n dot" : "n"; $("st-rn").title = on ? "A word rule is in force" : "";
  }
  /** Where the level's panel is folded, the level's name and facts are the panel of that first tab. One panel of the line is open at a time. */
  function foldLevel(open) {
    const lv = $("level");
    lv.classList.toggle("lv-open", !!open);
    if (open) { lv.classList.remove("open"); $("lv-toggle").setAttribute("aria-expanded", "false"); }
    $("st-level").setAttribute("aria-selected", open ? "true" : "false");
    // The panel stands before its tab in the page, so the keyboard is put inside it: in the name field while no level is set,
    // on the panel itself otherwise (a phone shows no keyboard for that).
    if (open) { if (!S.level) $("lv-name").focus(); else $("lv-block").focus({ preventScroll: true }); }
  }
  /** Between the narrow screen and the full one, an open panel of that line hangs over the list: is one open there now? */
  const hangs = () => folded.matches && !narrow.matches && S.mode !== "loadout" && ($("level").classList.contains("open") || $("level").classList.contains("lv-open"));
  /** Fold whichever panel of the line is open. */
  function foldLine() { $("level").classList.remove("open"); $("lv-toggle").setAttribute("aria-expanded", "false"); foldLevel(false); }
  function suggest() {
    const box = $("lv-sugg"), p = E.cleanWord($("lv-name").value);
    if (!db || p.length < 2 || p === S.level) { box.hidden = true; return; }
    let lo = 0, hi = db.n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (db.words[mid] < p) lo = mid + 1; else hi = mid; }
    const hits = [];
    for (let i = lo; i < db.n && hits.length < 8 && db.words[i].startsWith(p); i++) if (db.isLevel[i]) hits.push(i);
    if (!hits.length) { box.hidden = true; return; }
    box.innerHTML = hits.map((i) => `<li><button type="button" data-lv="${db.words[i]}"><span>${db.words[i]}</span><small style="color:var(${TIER_COLOR[db.tier[i]]})">${esc(meta.tiers[db.tier[i]].name)}</small></button></li>`).join("");
    box.hidden = false;
  }
  function setLevel(w) {
    S.level = w || "";
    $("lv-name").value = S.level.toUpperCase();
    $("lv-sugg").hidden = true;
    renderLevel(); update();
  }

  // ------------------------------------------------------------------------------------------
  // Rack and loadout bars
  // ------------------------------------------------------------------------------------------
  const cleanRack = (s) => String(s).toLowerCase().replace(/[ _*]/g, "?").replace(/[^a-z?]/g, "").slice(0, RACK_MAX);
  const TIER_NAMES = ["", "silver", "gold", "diamond"];
  /** The crystal upgrade on a letter, as far as it is known: exact from the game link, or only its tier from the tile's tint. */
  function letterUpgrade(ch) {
    const u = S.link && S.link.letters ? S.link.letters[ch.toUpperCase()] : null;
    if (u) return { tier: TIER_NAMES[u.tier] || "silver", key: u.key, value: u.value };
    return S.tint[ch] ? { tier: S.tint[ch] } : null;
  }
  /** How many tiles of a word carry an upgraded letter. */
  function upgradedIn(word) { let n = 0; for (const ch of word) if (letterUpgrade(ch)) n++; return n; }
  function upgradeText(ch) {
    const u = letterUpgrade(ch);
    if (!u) return "";
    if (u.key) return `${u.tier}: +${fmt(u.value)} ${String(u.key).replace(/_/g, " ")} for each ${ch.toUpperCase()} in the word.`;
    return `${u.tier} tile on the game's rack, so this letter has a crystal upgrade. The game's LIST button shows what it adds.`;
  }
  function renderRack() {
    const rack = $("rack"), input = $("rack-in");
    const n = S.rack.length, many = small.matches && n >= 20, cols = small.matches ? (many ? 15 : 10) : RACK_COLS;      // a phone held upright: 10 to a row, 15 from 20 tiles up; wider screens keep the game's 17
    // Side by side with its buttons the rack always ends in an empty slot for the next letter. In the bar of a narrow screen a row of nothing but empty slots is left out.
    const rows = Math.max(1, Math.ceil((n + (n < RACK_MAX && !narrow.matches ? 1 : 0)) / cols)), total = Math.min(RACK_MAX, rows * cols);
    rack.classList.toggle("many", many);
    let h = "";
    for (let k = 0; k < total; k++) {
      if (k < n) {
        const ch = S.rack.charAt(k), wild = ch === "?", up = wild ? null : letterUpgrade(ch);
        h += `<button type="button" class="tile${wild ? " wild" : ""}${up ? " t-" + up.tier : ""}" data-k="${k}" title="${watch || (S.link && S.link.game === "level") ? "Click to take the game's tiles again" : "Click to remove"}${up ? ". " + esc(upgradeText(ch)) : ""}" aria-label="${wild ? "any-letter tile" : ch.toUpperCase()}"><b>${wild ? "?" : ch}</b>${wild ? "" : `<small>${E.PTS[ch.charCodeAt(0) - 97]}</small>`}</button>`;
      } else h += `<span class="slot${k === n ? " next" : ""}"></span>`;
    }
    if (!n) h += `<span class="ghost" aria-hidden="true">Type your letters</span>`;
    rack.innerHTML = h;
    if (cleanRack(input.value) !== S.rack) input.value = S.rack.toUpperCase();
    $("rack-lab").textContent = n ? "Your tiles" : "Type your letters";
    $("rack-n").textContent = n ? `${n} ${n === 1 ? "tile" : "tiles"}` : "? stands for any letter";
    document.querySelector(".hud.only-rack").classList.toggle("await", !n);
    $("b-reset").hidden = S.rackBase === null || S.rackBase === S.rack;
  }
  /** Set the rack. opts.keepBase: a word's letters were taken off, so Reset the rack can put them back. */
  function setRack(s, opts) {
    opts = opts || {};
    S.rack = cleanRack(s);
    if (!opts.keepBase) S.rackBase = null;
    for (const k of "THM") S.shown[k] = PAGE;
    if (S.rack) hideSplash();
    renderRack(); update();
    if (opts.focus) focusRack();
  }
  function focusRack() {
    const el = $("rack-in");
    el.focus({ preventScroll: true });
    try { el.setSelectionRange(el.value.length, el.value.length); } catch (e) { /* no caret to place */ }
  }
  /** Take a word's letters off the rack, as when it is played in the game. */
  function removeWord(i) {
    const w = db.words[i], r = rulesNow();
    if (S.rackBase === null) S.rackBase = S.rack;
    if (db.kind[i] < 2) sem.played = [w].concat(sem.played.filter((x) => x !== w)).slice(0, 6);      // a building now on the map: offered in the Modifiers column
    if (r.uniqueTowerFirst || r.uniqueTowerLen || r.uniqueModLen) { const b = $("r-built"); b.value = (b.value.trim() + " " + w.toUpperCase()).trim(); readManual(); }
    setRack(E.removeLetters(S.rack, w), { keepBase: true });
  }

  // ------------------------------------------------------------------------------------------
  // Start screen
  // ------------------------------------------------------------------------------------------
  function showSplash() {
    S.splash = true;
    $("splash").hidden = false; document.body.classList.add("splashing");
    $("sp-share").hidden = !canShare();
    $("sp-share-note").textContent = canShare() ? "" : "This browser cannot share a window. Type your letters or paste a screenshot.";
    $("sp-type").value = "";
    if (window.matchMedia && window.matchMedia("(pointer: fine)").matches) $("sp-type").focus();
  }
  function hideSplash() {
    if (!S.splash) return;
    S.splash = false;
    $("splash").hidden = true; document.body.classList.remove("splashing");
  }

  /** The rank changed: All goes on meaning every difficulty the rank can play, and a difficulty beyond the rank gives way to the rank's own. */
  function rankChanged(was) {
    const cap = Math.min(S.rank, 7);
    if (was === "all") S.tiers = tiersUpTo(cap);
    else if (S.tiers.some((x, k) => x && k > cap)) S.tiers = tiersOnly(cap);
    S.shown.L = PAGE * 2;
  }
  /** One press on the planner's difficulty row: a difficulty, All, or Favorites. */
  function setView(v) {
    S.favOnly = v === "fav";
    if (v === "all") S.tiers = tiersUpTo(Math.min(S.rank, 7));
    else if (v === "every") S.tiers = tiersUpTo(7);      // all eight, also those beyond the rank: the way out of a view that lists nothing
    else if (/^t[0-7]$/.test(v)) S.tiers = tiersOnly(+v.charAt(1));
    S.shown.L = PAGE * 2; renderChips(); update();
  }
  function slotLimit() {
    const r = rulesNow();
    return Math.min(SLOTS_BY_RANK[S.rank], r.loadoutLimit || 5);
  }
  function renderSlots() {
    if (!db) return;
    const limit = slotLimit(), rules = rulesNow();
    let h = "", bad = 0;
    for (let k = 0; k < 5; k++) {
      const w = S.loadout[k];
      if (w) {
        const r = E.record(db, db.index.get(w)), ok = E.starterAllowed(w, rules) && k < limit;
        if (!ok) bad++;
        h += `<button type="button" class="lslot ${KIND_CLASS(r)}" data-slot="${k}" title="Remove ${w.toUpperCase()}"${ok ? "" : ' style="border-color:#ff8c84"'}><span class="blk" aria-hidden="true">${w.charAt(0)}</span><span class="nm">${w}</span></button>`;
      } else h += k < limit ? `<button type="button" class="lslot empty-slot" data-slotadd="1" title="Type a building's name to put it here, or press + on a building in the list"><b aria-hidden="true">+</b><span>empty slot</span></button>` : `<span class="lslot empty-slot locked">locked</span>`;
    }
    $("slots").innerHTML = h;
    $("l-note").textContent = bad ? `${bad} of these cannot start on the chosen level or rank.` :
      !S.loadout.length ? "Press + on a building, or type its name, to fill a slot." : `${limit} of 5 slots open at this rank${rules.loadoutLimit ? " and level" : ""}.`;
  }
  /** Put a building in the loadout or take it out. The list's plus and minus follow; details that are closed stay closed. */
  function toggleLoadout(w) {
    const k = S.loadout.indexOf(w);
    if (k >= 0) S.loadout.splice(k, 1);
    else if (S.loadout.length < 5) S.loadout.push(w);
    renderSlots(); if (S.mode === "loadout") render(); refreshDetail(); saveHash();
  }
  /** The buildings whose names start with what is typed in the loadout's field: collectible ones, a few at a time. */
  function slotSuggest() {
    const box = $("l-sugg"), p = E.cleanWord($("l-add").value);
    if (!db || p.length < 2) { box.hidden = true; return []; }
    let lo = 0, hi = db.n;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (db.words[mid] < p) lo = mid + 1; else hi = mid; }
    const hits = [];
    for (let i = lo; i < db.n && hits.length < 6 && db.words[i].startsWith(p); i++) if (db.isLevel[i] && !S.loadout.includes(db.words[i])) hits.push(i);
    box.innerHTML = hits.map((i) => { const r = E.record(db, i); return `<li><button type="button" data-slotword="${db.words[i]}"><span>${db.words[i]}</span><small style="color:var(${TIER_COLOR[db.tier[i]]})">${esc(r.kind === "H" ? "harvester" : "tower")} · ${esc(meta.tiers[db.tier[i]].name)}</small></button></li>`; }).join("");
    box.hidden = !hits.length;
    return hits;
  }
  function slotAdd(word) {
    const note = $("l-note"), i = db.index.get(word);
    if (i === undefined || !db.isLevel[i]) { note.textContent = word ? `${word.toUpperCase()} is not a building you can collect.` : ""; return; }
    if (S.loadout.includes(word)) { note.textContent = `${word.toUpperCase()} is already in the loadout.`; return; }
    if (S.loadout.length >= 5) { note.textContent = "The loadout is full: press a slot to empty it first."; return; }
    toggleLoadout(word);
    $("l-add").value = ""; $("l-sugg").hidden = true;
  }

  // ------------------------------------------------------------------------------------------
  // Controls
  // ------------------------------------------------------------------------------------------
  let kindStats = null;
  /** The stats some word of one kind has, in the order its column lists them: a harvester's own stats first. */
  function colStatKeys(c) {
    if (!db) return [];
    if (!kindStats) {
      const m = { T: 0, H: 0, M: 0 };
      for (let i = 0; i < db.n; i++) m[kindCol(i)] |= db.smask[i];
      kindStats = {};
      for (const k of "THM") kindStats[k] = E.STAT_KEYS.filter((x) => m[k] & E.BIT[x]);
      kindStats.H.sort((a, b) => (/harvest/.test(b) ? 1 : 0) - (/harvest/.test(a) ? 1 : 0));
    }
    return kindStats[c];
  }
  function chip(label, cls, attrs, on) { return `<button type="button" class="chip ${cls}" ${attrs} aria-pressed="${on ? "true" : "false"}">${esc(label)}</button>`; }
  function renderChips() {
    const loadout = S.mode === "loadout";
    $("kinds").innerHTML = chip("Tower", "k-T", 'data-kind="T"', S.kinds.T) + chip("Harvester", "k-H", 'data-kind="H"', S.kinds.H) + (loadout ? "" : chip("Modifier", "k-M", 'data-kind="M"', S.kinds.M));
    // The planner lists both kinds of building together, so its resource and stat chips are in the bar. The two finders keep them in the columns.
    const res = chip("Wood", "r-w", 'data-res="w"', S.res.w) + chip("Ore", "r-o", 'data-res="o"', S.res.o) + chip("Crystal", "r-c", 'data-res="c"', S.res.c);
    $("res").innerHTML = loadout ? res : ""; $("res-H").innerHTML = loadout ? "" : res;
    const gathers = [["w", "Wood"], ["o", "Ore"], ["c", "Crystal"]].filter((x) => S.res[x[0]]).map((x) => x[1]);
    $("dv-H-res").textContent = ddText(gathers, "any"); document.querySelector('[data-dd="H-res"]').classList.toggle("on", gathers.length > 0);
    const keys = S.allStats ? E.STAT_KEYS : E.STAT_KEYS.filter((k) => FIRST_STATS.includes(k) || S.stats.has(k));
    $("stats").innerHTML = loadout ? keys.map((k) => chip(E.STAT_LABEL[k], "", `data-stat="${k}"`, S.stats.has(k))).join("") : "";
    $("stats-more").textContent = S.allStats ? "Fewer stats" : "More stats";
    $("stats-more").setAttribute("aria-expanded", S.allStats);
    for (const c of "THM") {
      const all = colStatKeys(c), first = COL_FIRST[c], shown = !first || S.colMore[c] || narrow.matches ? all : all.filter((k) => first.includes(k) || S.colStats[c].has(k));
      $("cs-" + c).innerHTML = loadout ? "" : shown.map((k) => chip(COL_LABEL[c][k] || E.STAT_LABEL[k], "", `data-stat="${k}" data-col="${c}"`, S.colStats[c].has(k))).join("");
      const picked = all.filter((k) => S.colStats[c].has(k)).map((k) => COL_LABEL[c][k] || E.STAT_LABEL[k]), key = c + (c === "M" ? "-adds" : "-has");
      $("dv-" + key).textContent = ddText(picked, "any"); document.querySelector(`[data-dd="${key}"]`).classList.toggle("on", picked.length > 0);
      const more = document.querySelector(`[data-morestats="${c}"]`);
      more.hidden = !first || all.length <= first.length;
      more.textContent = S.colMore[c] ? "Fewer stats" : "More stats"; more.setAttribute("aria-expanded", S.colMore[c]);
    }
    $("f-adj").setAttribute("aria-pressed", S.adjacent ? "true" : "false");
    renderQuests();
    if (meta) {
      // One press shows one difficulty. All is every difficulty the chosen rank can play, and Favorites the buildings starred in this browser.
      const view = tierView(), cap = Math.min(S.rank, 7), mine = db ? [...S.favs].filter((w) => db.index.has(w) && db.isLevel[db.index.get(w)]).length : 0;
      $("tiers").innerHTML = `<button type="button" class="chip tier all" data-view="all" aria-pressed="${view === "all" ? "true" : "false"}" title="Every difficulty rank ${S.rank} can play">${cap < 7 ? "Up to " + esc(meta.tiers[cap].name) : "All"}</button>` +
        meta.tiers.map((t, k) => `<button type="button" class="chip tier" style="--tc:var(${TIER_COLOR[k]})" data-view="t${k}" aria-pressed="${!S.favOnly && view !== "all" && S.tiers[k] ? "true" : "false"}" title="${t.levels.toLocaleString("en-US")} levels, rank ${k} needed">${esc(t.name)}</button>`).join("") +
        `<button type="button" class="chip tier favs" data-view="fav" aria-pressed="${view === "fav" ? "true" : "false"}" title="The buildings you have starred, at every difficulty">\u2605 Favorites${mine ? " " + mine : ""}</button>`;
    }
  }
  /** Text for a quest test; the points quest carries the game's number. */
  function questLabel(k) {
    if (isLetterQuest(k)) return `Uses the letter ${k.charAt(7).toUpperCase()}`;
    if (isWordQuest(k)) return `Make ${k.slice(5).toUpperCase()}`;
    return k === "pts" && meta ? `${meta.quests.pointsWord}+ points` : E.QUEST_LABEL[k];
  }
  /** The game's own quest titles and wording for a quest test, for tooltips. */
  function questTip(k) {
    if (isLetterQuest(k)) return `Words that contain ${k.charAt(7).toUpperCase()}: the USE quests count every copy of the letter in a word.`;
    if (isWordQuest(k)) return `The one word a quest asks for: ${k.slice(5).toUpperCase()} (MAKE a named word, or the answer to a MYSTERY WORD).`;
    const what = E.QUESTS.find((q) => q[0] === k)[2].replace("the quest's number", meta ? String(meta.quests.pointsWord) : "the quest's number");
    const qs = meta ? meta.quests.list.filter((q) => q.key === k && q.offered) : [];
    const names = qs.map((q) => `${q.title.replace("<WORD>", "a named word")} (${q.pool} quest): ${q.tip}`).join(" | ");
    return `Words with ${what}.` + (names ? " " + names : "") + (k === "class" ? " No word has three classes alone; modifiers add the rest." : "");
  }
  // ------------------------------------------------------------------------------------------
  // Mystery Word look-up. The quest shows a definition and the word's length. data/mystery.txt holds, for each
  // word the quest can ask for, the distinct words of its definition cut to 6 letters (tools/build_mystery.py),
  // so a few words typed from the definition find the word. The definitions themselves are not on the site.
  // ------------------------------------------------------------------------------------------
  let mystery = null, mysteryLoading = null;
  const defLook = { text: "", len: 0 };
  function loadMystery() {
    if (mystery) return Promise.resolve(mystery);
    if (!mysteryLoading) mysteryLoading = fetch("data/mystery.txt" + (CFG.dataVersion ? "?v=" + CFG.dataVersion : "")).then((r) => { if (!r.ok) throw new Error("mystery " + r.status); return r.text(); }).then((t) => {
      const lines = t.split("\n").filter(Boolean), stop = new Set(lines[0].split(" ").slice(1));
      mystery = { stop, list: lines.slice(1).map((l) => { const a = l.split(" "); return { word: a[0], stems: a.slice(1) }; }) };
      return mystery;
    }).catch((e) => { mysteryLoading = null; throw e; });
    return mysteryLoading;
  }
  /** The words typed from a definition, as the index keeps them: lower case, common words out, 6 letters at most. */
  function defTokens(text, M) {
    const out = [];
    for (const w of String(text).toLowerCase().match(/[a-z]+/g) || []) { if (w.length >= 2 && !M.stop.has(w) && !out.includes(w.slice(0, 6))) out.push(w.slice(0, 6)); }
    return out;
  }
  /** Quest words ranked by how many of the typed words their definition has: [{ word, hit, of }], best first. */
  function defMatches(text, len, M) {
    const toks = defTokens(text, M), out = [];
    if (!toks.length) return out;
    for (const e of M.list) {
      if (len && e.word.length !== len) continue;
      let hit = 0, whole = 0;
      for (const t of toks) {
        if (e.stems.includes(t)) { hit++; whole++; }
        else if (t.length < 6 && e.stems.some((s) => s.startsWith(t))) hit++;      // a word still being typed
      }
      if (hit) out.push({ word: e.word, hit, whole, of: toks.length, n: e.stems.length });
    }
    return out.sort((a, b) => b.hit - a.hit || b.whole - a.whole || a.n - b.n || (a.word < b.word ? -1 : 1));
  }
  function renderDef() {
    const box = $("q-def-out");
    if (!box) return;
    for (const b of $("q-def-len").children) b.setAttribute("aria-pressed", +b.dataset.v === defLook.len ? "true" : "false");
    if (!defLook.text.trim()) { box.innerHTML = ""; return; }
    if (!mystery) { box.innerHTML = `<p class="hint">Loading the look-up.</p>`; loadMystery().then(renderDef).catch(() => { box.innerHTML = `<p class="hint">The look-up could not be loaded. Reload the page to try again.</p>`; }); return; }
    const all = defMatches(defLook.text, defLook.len, mystery), toks = defTokens(defLook.text, mystery);
    if (!toks.length) { box.innerHTML = `<p class="hint">Those are all common words. Add one that is particular to the definition.</p>`; return; }
    if (!all.length) { box.innerHTML = `<p class="hint">No Mystery Word's definition has ${toks.length === 1 ? "that word" : "any of those words"}. Check the spelling, or try other words from it.</p>`; return; }
    const best = all[0].hit, top = all.filter((m) => m.hit === best), show = top.slice(0, 8);
    const canSpell = (w) => E.rackOf(S.rack).size > 0 && E.search(db, { rack: S.rack, starts: w, minLen: w.length, maxLen: w.length }).ids.some((i) => db.words[i] === w);
    const head = top.length === 1 && best === toks.length ? "One word fits:" : best === toks.length ? `${top.length} words have ${toks.length === 1 ? "that word" : "all " + toks.length + " words"}; add another to narrow them:` : `Closest, with ${best} of your ${toks.length} words:`;
    box.innerHTML = `<p class="hint">${head}</p><div class="defwords">${show.map((m) => `<button type="button" class="chip q" data-defword="${m.word}" aria-pressed="${S.quests.includes("word:" + m.word) ? "true" : "false"}" title="Make ${m.word.toUpperCase()} a quest">${m.word.toUpperCase()}${canSpell(m.word) ? ' <small>on your rack</small>' : ""}</button>`).join("")}</div>` +
      (top.length > show.length ? `<p class="hint">and ${top.length - show.length} more.</p>` : "");
  }

  const QUEST_GROUPS = [["Length", ["len3", "len4", "len5", "len6", "len7", "w7p", "w8p", "w12p"]], ["Repeats", ["triple", "quad", "pairs", "bookend", "palin"]],
    ["Letters", ["pts", "yonly", "vowelheavy"]], ["Named", ["goal", "mystery", "cursed", "class"]]];
  /** The Quests tab: the player's quests in order of want, and the list to add from. */
  function renderQuests() {
    if (!meta) return;
    const n = S.quests.length;
    $("q-mine").innerHTML = S.quests.map((k, at) => `<li><span class="qn">${at + 1}</span>` +
      `<button type="button" class="qt" data-qonly="${esc(k)}" aria-pressed="${S.questOnly === k}" title="${esc(questTip(k))} Press to list only the words for this quest.">${esc(questLabel(k))}</button>` +
      `<button type="button" data-qup="${at}" aria-label="Move ${esc(questLabel(k))} up"${at ? "" : " disabled"}>&#9650;</button>` +
      `<button type="button" data-qdown="${at}" aria-label="Move ${esc(questLabel(k))} down"${at < n - 1 ? "" : " disabled"}>&#9660;</button>` +
      `<button type="button" class="qx" data-qdel="${at}" aria-label="Remove ${esc(questLabel(k))}" title="Remove this quest">&#10005;</button></li>`).join("");
    $("q-none").hidden = n > 0; $("q-how").hidden = n === 0; $("q-opts").hidden = n < 2;
    // The same quests above the list, in both finders: press one to list only its words, X to remove it.
    const shown = questsShown();
    $("qchips").innerHTML = shown.length ? shown.map((k) => `<span class="qchip"><button type="button" class="qc-l" data-qonly="${esc(k)}" aria-pressed="${S.questOnly === k}" title="${esc(questTip(k))} Press to list only the words for this quest.">${esc(questLabel(k))}</button>` +
      `<button type="button" class="qc-x" data-qrm="${esc(k)}" aria-label="Remove the quest ${esc(questLabel(k))}" title="Remove this quest">&#10005;</button></span>`).join("") : `<span class="qnone">none picked</span>`;
    $("st-qn").textContent = n ? String(n) : "";
    $("line-quests").classList.toggle("none", !shown.length);
    $("q-add").innerHTML = QUEST_GROUPS.map(([name, keys]) => `<div class="qgrp"><span class="lab">${name}</span>${keys.map((k) =>
      `<button type="button" class="chip q" data-quest="${k}" aria-pressed="${S.quests.includes(k) ? "true" : "false"}" title="${esc(questTip(k))}">${esc(questLabel(k))}</button>`).join("")}</div>`).join("");
    for (const b of $("q-mode").children) b.setAttribute("aria-pressed", (b.dataset.v === "all") === S.questAll ? "true" : "false");
    for (const b of document.querySelectorAll("[data-qonly]")) b.setAttribute("aria-pressed", b.dataset.qonly === S.questOnly ? "true" : "false");      // the level's list, the Game tab and a word's details show it too
    $("q-keep").checked = S.questKeep;
    renderDef();
  }
  /** The quests that mark the cards: the player's own, and a pressed one that is not among them (one pressed in the level's list, say). */
  const questsShown = () => (S.questOnly && !S.quests.includes(S.questOnly) ? S.quests.concat(S.questOnly) : S.quests);
  /** Press a quest to list only the words for it; press it again for every word. */
  function setQuestOnly(key) {
    S.questOnly = S.questOnly === key ? "" : key;
    questsChanged();
  }
  function removeQuest(key) {
    const at = S.quests.indexOf(key);
    if (at >= 0) S.quests.splice(at, 1);
    if (S.questOnly === key) S.questOnly = "";
    questsChanged();
  }
  /** Bring the Quests tab into view (on a narrow screen it is folded away). */
  function openQuests() {
    setSide("quests"); foldLevel(false);
    $("level").classList.add("open"); $("lv-toggle").setAttribute("aria-expanded", "true");
    $("side-quests").scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  function setSide(side) {
    S.side = side === "quests" || (side === "game" && !$("st-game").hidden) ? side : "rules";
    for (const k of ["rules", "quests", "game"]) { $("side-" + k).hidden = S.side !== k; $("st-" + k).setAttribute("aria-selected", S.side === k); }
    if (S.side === "game") renderGame();
  }
  function renderSort() {
    const opts = [["budget", "Strength"], ["length", "Length"], ["points", "Letter points"], ["alpha", "A to Z"], ["dps", "Tower DPS"], ["rate", "Harvest rate"], ["quests", "Quests moved"]];
    if (S.mode === "meta") opts.splice(0, opts.length, ["adds", "Fewest to build"], ["budget", "Strength"], ["points", "Letter points"], ["alpha", "A to Z"], ["dps", "Tower DPS"], ["rate", "Harvest rate"], ["quests", "Quests moved"]);
    $("sort").innerHTML = opts.map(([v, l]) => `<option value="${v}">${l}</option>`).join("") +
      `<optgroup label="By stat">${E.STATS.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}</optgroup>`;
    $("sort").value = S.sort;
  }
  /** A quest was picked or dropped: sort by quests moved while any is chosen, and back to strength after. */
  function questsChanged() {
    const any = S.quests.length > 0 || !!S.questOnly;
    if (any && S.sort === "budget") S.sort = "quests";
    if (!any && S.sort === "quests") S.sort = "budget";
    $("sort").value = S.sort; S.shown.L = PAGE * 2;
    for (const k of "THM") S.shown[k] = PAGE;
    renderChips(); update();
  }
  function toggleQuest(k) {
    const at = S.quests.indexOf(k);
    if (at >= 0) S.quests.splice(at, 1);
    else { if (!S.quests.length) S.questKeep = true; S.quests.push(k); }   // a first quest starts out hiding the words that do not move it
    questsChanged();
  }
  function setMode(m) {
    S.mode = m === "loadout" ? "loadout" : m === "meta" ? "meta" : "rack";
    // The Metaword Finder opens sorted by how few buildings a word still needs; the other modes have no such order.
    if (S.mode === "meta") { if (!S.metaOpen && (S.sort === "budget" || S.sort === "quests")) S.sort = "adds"; S.metaOpen = true; }
    else { S.metaOpen = false; if (S.sort === "adds") S.sort = S.quests.length ? "quests" : "budget"; }
    document.body.classList.remove("mode-rack", "mode-loadout", "mode-meta");
    document.body.classList.add("mode-" + S.mode);
    syncFit(); syncHud();
    if ($("level").classList.contains("open")) foldLevel(false);      // the planner's Restrictions button and the finders' line share the panels: one open at a time
    for (const t of document.querySelectorAll(".tabs button")) t.setAttribute("aria-selected", t.dataset.mode === S.mode);
    if (S.mode !== "rack") hideSplash();
    $("pat").value = patText(); $("pat-before").checked = S.patBefore; $("pat-after").checked = S.patAfter; $("pat-mirror").checked = S.patMirror; $("pat-can").checked = S.patCan; $("pat-talent").checked = S.patTalent;
    paintRoom();
    renderSort(); renderChips(); renderLevel(); update();
  }
  /** Every filter off. The player's quests stay listed and go on deciding the order; they stop hiding words. */
  function resetFilters() {
    S.kinds = { T: true, H: true, M: true }; S.res = {}; S.stats = new Set(); S.starts = S.ends = S.contains = ""; S.minLen = S.maxLen = 0;
    for (const c of "THM") { S.colStats[c].clear(); S.colSort[c] = ""; S.shown[c] = PAGE; }
    S.questOnly = ""; S.sem.only = false;      // the buildings named for the semantic bonus stay, and go on marking the modifiers that fit
    S.sort = S.mode === "meta" ? "adds" : S.quests.length ? "quests" : "budget"; S.tiers = tiersOnly(TIER_OPEN); S.favOnly = false; S.rank = 8;
    S.questAll = false; S.questKeep = false; S.adjacent = false; S.useAll = false;
    for (const id of ["f-starts", "f-ends", "f-contains", "f-min", "f-max"]) $(id).value = "";
    $("sort").value = S.sort; $("rank").value = "8"; $("o-all").checked = false;
    renderChips(); update();
  }
  function clearRestrictions() { $("r-clear").click(); }
  /** The Reset filters button says how many filters are on, and stands out while any is. */
  function paintReset() {
    const n = filterCount(), b = $("reset");
    b.textContent = n ? `Reset filters (${n})` : "Reset filters";
    b.classList.toggle("on", n > 0);
    b.title = n ? `Turn off the ${n === 1 ? "filter" : n + " filters"} that ${n === 1 ? "is" : "are"} on` : "No filter is on";
  }
  function readManual() {
    const seg = (id) => { const b = $(id).querySelector('[aria-pressed="true"]'); return b ? b.dataset.v : ""; };
    S.manual = {
      minLen: +$("r-minlen").value || 3, minPts: +$("r-minpts").value || 0, valN: +$("r-valn").value, valMin: +$("r-valmin").value,
      double: seg("r-double"), start: seg("r-start"), end: seg("r-end"), letter: E.cleanWord($("r-letter").value).charAt(0),
      ufirst: $("r-ufirst").checked, ulen: $("r-ulen").checked, umod: $("r-umod").checked,
    };
    S.built = $("r-built").value;
    S.starter = { double: $("s-double").checked, unique: $("s-unique").checked, max6: $("s-max6").checked, ends: $("s-ends").checked, vowel: $("s-vowel").checked, first: E.cleanWord($("s-first").value).charAt(0) };
  }

  let hashTimer = 0;
  function saveHash() {
    clearTimeout(hashTimer);
    hashTimer = setTimeout(() => {
      const p = new URLSearchParams();
      if (S.mode === "loadout") p.set("m", "l");
      if (S.mode === "meta") {
        p.set("m", "p");
        if (S.pat) p.set("p", (S.patShown || S.pat).toLowerCase());
        if (!S.patBefore) p.set("pb", "0"); else if (S.patMaxB > 0) p.set("pb", String(S.patMaxB));
        if (!S.patAfter) p.set("pa", "0"); else if (S.patMaxA > 0) p.set("pa", String(S.patMaxA));
        if (S.patMirror) p.set("pm", "1");
        if (S.patCan) p.set("pc", "1");
        if (S.patTalent) p.set("pe", "1");
      }
      if (S.rack) p.set("r", S.rack);
      if (S.level) p.set("lv", S.level);
      if (S.loadout.length) p.set("lo", S.loadout.join("."));
      if (S.favOnly) p.set("fv", "1");      // whose favorites a link shows is up to the browser that opens it
      else if (tierView() !== "t" + TIER_OPEN) p.set("t", S.tiers.map((x) => (x ? 1 : 0)).join(""));
      if (S.quests.length) p.set("q", S.quests.join("."));
      if (S.questAll) p.set("qa", "1");
      if (!S.questKeep) p.set("qk", "0");
      if (S.adjacent) p.set("dd", "1");
      if (S.questOnly) p.set("qo", S.questOnly);
      if (S.sem.hosts.length) { p.set("sb", S.sem.hosts.join(".")); if (!S.sem.only) p.set("so", "0"); }
      if (tabbed() && S.tab !== tabDefault()) p.set("kt", S.tab);      // the column in view where tabs pick it
      const h = p.toString();
      history.replaceState(null, "", h ? "#" + h : location.pathname + location.search);
    }, 250);
  }
  function loadHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    if (p.get("m") === "l") S.mode = "loadout";
    if (p.get("m") === "p") S.mode = "meta";
    S.pat = E.patternOf(p.get("p")).text; S.patShown = patClean(p.get("p") || ""); S.patBefore = p.get("pb") !== "0"; S.patAfter = p.get("pa") !== "0"; S.patMirror = p.get("pm") === "1"; S.patCan = p.get("pc") === "1"; S.patTalent = p.get("pe") === "1" || (!p.has("pe") && talentKept());
    S.patMaxB = roomNum(p.get("pb")); S.patMaxA = roomNum(p.get("pa"));
    if (p.get("r")) S.rack = cleanRack(p.get("r"));
    if (p.get("lv")) S.level = E.cleanWord(p.get("lv"));
    if (p.get("lo")) S.loadout = p.get("lo").split(".").map(E.cleanWord).filter(Boolean).slice(0, 5);
    if (/^[01]{8}$/.test(p.get("t") || "") && p.get("t").includes("1")) S.tiers = [...p.get("t")].map((c) => +c);
    S.favOnly = p.get("fv") === "1";
    S.quests = [...new Set((p.get("q") || "").split(".").filter((k) => E.QUEST_KEYS.includes(k) || isLetterQuest(k) || isWordQuest(k)))];
    const ql = E.cleanWord(p.get("ql")).charAt(0);          // links made before quests could be ordered
    if (ql && !S.quests.includes("letter:" + ql)) S.quests.push("letter:" + ql);
    S.questAll = p.get("qa") === "1"; S.questKeep = p.get("qk") !== "0"; S.adjacent = p.get("dd") === "1";
    const qo = p.get("qo") || "";
    S.questOnly = E.QUEST_KEYS.includes(qo) || isLetterQuest(qo) || isWordQuest(qo) ? qo : "";
    if (S.quests.length || S.questOnly) S.sort = "quests";
    S.sem.text = (p.get("sb") || "").split(".").map(E.cleanWord).filter(Boolean).slice(0, 8).join(" ").toUpperCase(); S.sem.only = p.get("so") !== "0";
    S.tabGiven = /^[THM]$/.test(p.get("kt") || "") ? p.get("kt") : "";
    semLinked();
    S.want = E.cleanWord(p.get("w"));                        // w=word opens that word's details (links from the sponsors page)
  }

  function update() {
    render(); renderSlots(); saveHash();
  }
  /** What the letters field shows: capitals, ? and _ kept as typed, other gap marks written as _, at most 15. */
  const patClean = (t) => String(t == null ? "" : t).toUpperCase().replace(/[ .*-]/g, "_").replace(/[^A-Z_?]/g, "").slice(0, 15);
  /** A room limit from a field or a link: 1 to 14 spaces, or 0 for no limit. */
  const roomNum = (v) => { const n = Math.floor(+v); return n >= 1 && n <= 14 ? n : 0; };
  /** The limit boxes show beside a ticked "room" box and read empty when there is no limit. */
  function paintRoom() {
    for (const [box, num, on, max] of [["pat-before", "pat-maxb", S.patBefore, S.patMaxB], ["pat-after", "pat-maxa", S.patAfter, S.patMaxA]]) {
      $(box).checked = on; $(num).parentNode.hidden = !on;
      if (document.activeElement !== $(num)) $(num).value = max > 0 ? String(max) : "";
    }
  }
  /** The letters placed changed (typed, or a sample picked). The field shows them in capitals with ? or _ for a gap. */
  function setPat(text, typing) {
    S.patShown = patClean(text); S.pat = E.patternOf(S.patShown).text;
    const el = $("pat"), shown = S.patShown;
    if (el.value !== shown) { const at = el.selectionStart; el.value = shown; if (typing && at != null) el.setSelectionRange(at, at); }
    S.shown.T = S.shown.H = S.shown.M = PAGE;
    if (!typing) el.focus();
    update();
  }
  /** The buildings a link names for the semantic bonus, and what follows from them where tabs or folded boxes are in use: the
      tab in view (unless the link names one) and the bonus box open. Run again once the word list is in, which is what tells
      a building from any other word. */
  function semLinked() {
    semParse();
    S.tab = S.tabGiven || tabDefault();
    S.dd = S.sem.hosts.length ? "M-sem" : "";
  }
  /** A link opened in a tab that already shows the page changes only the hash. */
  function applyHash() {
    if (!db) return;
    S.mode = "rack"; S.rack = ""; S.rackBase = null; S.level = ""; S.loadout = []; S.tiers = tiersOnly(TIER_OPEN);
    if (S.sort === "quests") S.sort = "budget";
    loadHash(); sem.error = "";
    $("sem-in").value = S.sem.text;      // the link's buildings, also while the field is being typed in
    if (location.hash.slice(1)) hideSplash();      // a link that carries something opens on it, not on the start screen
    $("sort").value = S.sort;
    S.loadout = S.loadout.filter((w) => db.index.has(w) && db.isLevel[db.index.get(w)]);
    if (S.level && !(db.index.has(S.level) && db.isLevel[db.index.get(S.level)])) S.level = "";
    $("lv-name").value = S.level.toUpperCase();
    renderRack(); setMode(S.mode);
    if (S.want && db.index.has(S.want)) { S.sel = db.index.get(S.want); renderDetail(); }
  }

  // ------------------------------------------------------------------------------------------
  // Reading the game: a screenshot, or the game's window shared with the page. All of it runs here in
  // the browser (reader.js); no picture is sent anywhere.
  // ------------------------------------------------------------------------------------------
  let readerLoading = null, watch = null, levelList = null;
  const READ_MAX_H = 1600, WATCH_MS = 500;
  function loadReader() {
    if (window.BabbleReader) return Promise.resolve(window.BabbleReader);
    if (!readerLoading) readerLoading = new Promise((res, rej) => {
      const add = (src, next) => { const el = document.createElement("script"); el.src = src; el.onload = next; el.onerror = () => { readerLoading = null; rej(new Error("reader")); }; document.head.appendChild(el); };
      add("reader-data.js?v=2", () => add("reader.js?v=3", () => res(window.BabbleReader)));
    });
    return readerLoading;
  }
  const levelWords = () => levelList || (levelList = db.words.filter((w, i) => db.isLevel[i]));
  function note(text, keepBar) { $("watch-note").textContent = text; $("watchbar").hidden = !text && !keepBar; }
  const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;

  /** The strip of the picture that holds the rack, shown small so a reader can see what was read. */
  function drawView(cv, rack) {
    const view = $("watch-view"), ctx = view.getContext("2d");
    if (!rack) { view.width = 120; view.height = 40; ctx.fillStyle = "#2a2a2a"; ctx.fillRect(0, 0, 120, 40); return; }
    const xs = rack.tiles.map((t) => t.x), ys = rack.tiles.map((t) => t.y), pad = rack.size * 0.25;
    const x0 = Math.max(0, Math.min(...xs) - pad), y0 = Math.max(0, Math.min(...ys) - pad);
    const x1 = Math.min(cv.width, Math.max(...xs) + rack.size + pad), y1 = Math.min(cv.height, Math.max(...ys) + rack.size + pad);
    const k = Math.min(2, 80 / (y1 - y0), 900 / (x1 - x0));
    view.width = Math.max(40, Math.round((x1 - x0) * k)); view.height = Math.max(20, Math.round((y1 - y0) * k));
    ctx.drawImage(cv, x0, y0, x1 - x0, y1 - y0, 0, 0, view.width, view.height);
    ctx.lineWidth = 2;
    for (const t of rack.tiles) { ctx.strokeStyle = t.score < 0.6 || t.score - t.next < 0.04 ? "#d32f2f" : "#2e7d32"; ctx.strokeRect((t.x - x0) * k + 1, (t.y - y0) * k + 1, t.size * k - 2, t.size * k - 2); }
  }
  /** Letters whose tiles the game shows tinted: an upgrade bought with crystal. */
  function takeTints(rack) {
    if (rack.dim) return false;               // a dimmed rack shows no tints: keep the ones read before
    const tint = {};
    for (const t of rack.tiles) if (t.tint === "silver" || t.tint === "gold" || t.tint === "diamond") tint[t.ch] = t.tint;
    const same = Object.keys(tint).length === Object.keys(S.tint).length && Object.keys(tint).every((k) => S.tint[k] === tint[k]);
    if (!same) { S.tint = tint; return true; }
    return false;
  }
  const tintText = () => { const ks = Object.keys(S.tint).sort(); return ks.length ? ` Upgraded: ${ks.map((k) => `${k.toUpperCase()} (${S.tint[k]})`).join(", ")}.` : ""; };

  /** A quick fingerprint of the part of the frame that holds the rack and the level name: the frame is read again only when it changes. */
  function bandPrint(img, g) {
    const W = img.width, H = img.height, d = img.data;
    const x0 = Math.max(0, Math.round(g.x0 - g.pitch * 11)), x1 = Math.min(W, Math.round(g.x0 + g.pitch * 17.5));
    let h = 2166136261;
    const band = (ya, yb) => { for (let y = Math.max(0, Math.round(ya)); y < Math.min(H, Math.round(yb)); y += 3) for (let x = x0, p = (y * W + x0) * 4; x < x1; x += 3, p += 12) h = Math.imul(h ^ ((d[p] >> 2) + (d[p + 1] >> 2) * 64 + (d[p + 2] >> 2) * 4096), 16777619); };
    band(g.y0 - g.pitch * 0.2, g.y0 + g.pitch * 3.1);
    band(g.y0 - g.pitch * 15.4, g.y0 - g.pitch * 12.9);
    return h | 0;
  }

  /** Read one picture of the game and apply it. live: a frame of the shared window. force: take what is read now. */
  function applyRead(img, cv, live, force) {
    const R = window.BabbleReader, w = watch;
    const got = R.readGame(img, levelWords(), live && w ? w.geom : null);
    let rack = got.rack;
    // A shared window can show other things. The game keeps its rack along the bottom.
    if (live && rack && rack.y0 < img.height * 0.5) rack = null;
    const level = rack && got.level && got.level.sure ? got.level.word : "";
    if (!live) {
      drawView(cv, rack);
      if (!rack) { note("No rack found in that picture. It needs to show the game's bottom bar with your tiles."); return got; }
      takeTints(rack);
      setRack(rack.letters);
      if (level && level !== S.level) setLevel(level);
      note(`Read ${plural(rack.tiles.length, "tile")}: ${rack.letters.toUpperCase()}.` + (level ? ` Level ${level.toUpperCase()}.` : "") + tintText() + (rack.unsure ? ` ${plural(rack.unsure, "tile")} outlined in red ${rack.unsure === 1 ? "was" : "were"} hard to read: check ${rack.unsure === 1 ? "it" : "them"}.` : ""));
      return got;
    }
    if (!w) return got;
    w.reads++; w.readAt = Date.now();
    let letters = rack ? rack.letters : null;
    if (!rack && w.geom && R.slotsEmpty(img, w.slots)) letters = "";
    if (rack) {
      w.geom = { x0: rack.x0, y0: rack.y0, size: rack.size, pitch: rack.pitch };
      w.slots = { tiles: rack.tiles.map((t) => ({ x: t.x, y: t.y })), size: rack.size };
      drawView(cv, rack);
    }
    // Act on what two frames in a row agree on, so a tile caught mid-slide is not read. A click on the rack takes the frame as it is.
    const agreed = letters !== null && (force || letters === w.last);
    if (agreed && (force || letters !== w.applied)) {
      w.applied = letters;
      const tinted = rack ? takeTints(rack) : false;
      if (letters !== S.rack || tinted || force) setRack(letters);
    } else if (rack && letters === w.applied && takeTints(rack)) { renderRack(); render(); }
    w.settled = letters !== null && letters === w.last;
    w.last = letters;
    if (level && (force || level === w.lastLevel) && level !== S.level) setLevel(level);
    w.lastLevel = level;
    w.text = letters === null ? "No rack in view right now; your letters stay as they are." :
      letters === "" ? "The rack is empty." :
      `${plural(letters.length, "tile")}: ${letters.toUpperCase()}.` + (level ? ` Level ${level.toUpperCase()}.` : "") + tintText() + (rack && rack.unsure ? ` ${plural(rack.unsure, "tile")} outlined in red hard to read.` : "") +
      (letters !== null && S.rack !== letters ? " The rack below differs from the game: click the tiles to take the game's again." : "");
    paintWatch();
    return got;
  }
  function paintWatch() {
    const w = watch, el = $("watch-state");
    if (S.link) return;                      // the link's exact reading is what the line reports
    if (!w) { el.hidden = true; return; }
    const age = w.readAt ? Math.max(0, Math.round((Date.now() - w.seenAt) / 1000)) : -1;
    el.hidden = false;
    el.textContent = w.reads ? `Watching the game · checked ${age < 2 ? "just now" : age + " s ago"}` : "Watching the game · waiting for the first picture";
    note("Watching. " + (w.text || "Looking for the rack."), true);
  }

  async function readPicture(blob) {
    if (!db) return;
    try { await loadReader(); } catch (e) { note("The reader did not load. Check the connection and try again."); return; }
    let bmp;
    try { bmp = await createImageBitmap(blob); } catch (e) { note("That file is not a picture this browser can open."); return; }
    const k = Math.min(1, READ_MAX_H / bmp.height, 5200 / bmp.width), cv = document.createElement("canvas");
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    const ctx = cv.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
    if (S.mode === "loadout") setMode("rack");
    hideSplash();
    return applyRead(ctx.getImageData(0, 0, cv.width, cv.height), cv, false, false);
  }
  /** For tests: read a picture already drawn on a canvas. */
  function readCanvas(cv, live) { return applyRead(cv.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, cv.width, cv.height), cv, !!live, false); }

  /** Calls fn every ms from a worker, whose clock the browser does not slow down when the page is in the background. */
  function ticker(ms, fn) {
    try {
      const wk = new Worker(URL.createObjectURL(new Blob([`setInterval(function(){postMessage(0)},${ms})`], { type: "text/javascript" })));
      wk.onmessage = fn;
      return () => wk.terminate();
    } catch (e) { const t = setInterval(fn, ms); return () => clearInterval(t); }
  }

  async function startWatch() {
    if (!db || watch) return;
    if (!canShare()) { note("This browser cannot share a window. Type your letters or paste a screenshot."); return; }
    // The browser's window picker must open straight from the click, so the reader loads alongside it.
    const reader = loadReader().catch(() => null);
    let stream;
    try {
      // Windows and tabs only: on a whole screen this page's own rack would be in the picture too.
      stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: "window", frameRate: { ideal: 5, max: 10 } }, audio: false, monitorTypeSurfaces: "exclude", selfBrowserSurface: "exclude" });
    } catch (e) { note(e && e.name === "NotAllowedError" ? "No window was shared." : "This browser could not share a window."); return; }
    if (!(await reader)) { for (const t of stream.getTracks()) t.stop(); note("The reader did not load. Check the connection and try again."); return; }
    const video = document.createElement("video"), track = stream.getVideoTracks()[0];
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    try { await video.play(); } catch (e) { /* frames still arrive */ }
    watch = { stream, track, video, cv: document.createElement("canvas"), stop: null, last: null, applied: null, lastLevel: "", geom: null, slots: null, print: 0, settled: false, reads: 0, readAt: 0, seenAt: 0, text: "", whole: (track.getSettings() || {}).displaySurface === "monitor" };
    track.addEventListener("ended", () => stopWatch("The shared window closed."));
    $("b-watch").textContent = "Stop sharing"; $("b-watch").classList.add("on");
    document.body.classList.add("watching");
    if (S.mode === "loadout") setMode("rack");
    hideSplash(); renderRack(); paintWatch();
    // Polls on its own from here on: twice a second, and at once when the page comes back into view.
    watch.stop = ticker(WATCH_MS, () => watchTick(false));
    watchTick(false);
  }
  function watchTick(force) {
    const w = watch;
    if (!w) return;
    const vw = w.video.videoWidth, vh = w.video.videoHeight;
    if (!vw || !vh) { paintWatch(); return; }
    const k = Math.min(1, READ_MAX_H / vh), cw = Math.round(vw * k), ch = Math.round(vh * k);
    if (w.cv.width !== cw || w.cv.height !== ch) { w.cv.width = cw; w.cv.height = ch; w.geom = null; w.slots = null; }
    const ctx = w.cv.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(w.video, 0, 0, cw, ch);
    const img = ctx.getImageData(0, 0, cw, ch);
    w.seenAt = Date.now();
    // Nothing moved on the bar since a settled read: no need to read it again.
    const print = w.geom ? bandPrint(img, w.geom) : 0;
    if (!force && w.geom && w.settled && print === w.print) { paintWatch(); return; }
    w.print = print;
    applyRead(img, w.cv, true, force);
    if (w.whole && w.reads === 1) note("Watching. You shared a whole screen: if this page is on that screen too, share the game's window instead.", true);
  }
  /** Take the game's tiles as they are on screen now, over anything typed or removed here. */
  function resyncWatch() { if (watch) { watch.settled = false; watchTick(true); } }
  function stopWatch(msg) {
    if (!watch) return;
    if (watch.stop) watch.stop();
    for (const t of watch.stream.getTracks()) t.stop();
    watch = null;
    $("b-watch").textContent = "Share your rack"; $("b-watch").classList.remove("on");
    document.body.classList.remove("watching");
    $("watch-state").hidden = true;
    renderRack(); paintLink();
    note(msg || "");
  }

  /** A quest pressed where quests are listed. The one that asks for a metaword opens the Metaword Finder on rows long enough for it. */
  function pressQuest(b) {
    if (b.dataset.qmeta) { if (S.mode !== "meta") setMode("meta"); if (S.questOnly !== "w8p") setQuestOnly("w8p"); return; }
    if (S.mode === "loadout") setMode("rack");
    setQuestOnly(b.dataset.qonly);
  }
  function wire() {
    document.querySelector(".tabs").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { setMode(b.dataset.mode); if (S.mode === "meta") $("pat").focus(); } });
    // The column tabs: the arrow keys move along them, and the list is drawn again when the screen or the list crosses a width.
    $("ktabs").addEventListener("keydown", (e) => {
      const on = e.target.closest("[data-ktab]"), at = "THM".indexOf(on ? on.dataset.ktab : S.tab);
      const to = e.key === "ArrowRight" ? at + 1 : e.key === "ArrowLeft" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? 2 : -1;
      if (to < 0 || to > 2 || to === at) return;
      e.preventDefault(); setTab("THM"[to]); $("kt-" + "THM"[to]).focus();
    });
    const crossed = () => { syncFit(); renderRack(); if (db) { renderChips(); update(); } };
    if (narrow.addEventListener) { narrow.addEventListener("change", crossed); small.addEventListener("change", renderRack); } else { narrow.addListener(crossed); small.addListener(renderRack); }
    if (window.ResizeObserver) new ResizeObserver(() => { if (syncFit()) crossed(); }).observe($("results")); else window.addEventListener("resize", () => { if (syncFit()) crossed(); });
    syncFit();
    $("results").addEventListener("scroll", tabsStuck, { passive: true });
    if (window.ResizeObserver) { const ro = new ResizeObserver(syncHud); for (const h of document.querySelectorAll(".hud")) ro.observe(h); } else window.addEventListener("resize", syncHud);
    syncHud();
    window.addEventListener("scroll", tabsStuck, { passive: true });
    if (window.visualViewport) { window.visualViewport.addEventListener("resize", syncKeyboard); window.visualViewport.addEventListener("scroll", syncKeyboard); }
    // A list of boxes closes on a press anywhere else, and on Escape. The bonus box stays until its own button is pressed.
    document.addEventListener("click", (e) => { if (S.dd && S.dd !== "M-sem" && !e.target.closest(".dd-btn, .dd-panel")) setDd(""); }, true);
    // A panel that hangs over the list folds on a press that starts outside it. A drag that starts inside, as when text in one
    // of its fields is selected, may end anywhere.
    document.addEventListener("pointerdown", (e) => { if (hangs() && !e.target.closest("#level")) foldLine(); }, true);
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (S.dd && S.dd !== "M-sem") { const b = document.querySelector(`[data-dd="${S.dd}"]`); setDd(""); if (b) b.focus(); }
      else if (hangs() && e.target.closest && e.target.closest("#level")) { const t = $("level").classList.contains("lv-open") ? $("st-level") : $("st-" + S.side); foldLine(); t.focus(); }
    });
    // rack: the tiles are the text field. A field kept out of sight holds the letters so that phones show a keyboard.
    const rin = $("rack-in");
    rin.addEventListener("input", () => setRack(rin.value));
    rin.addEventListener("focus", () => $("rack").classList.add("focus"));
    rin.addEventListener("blur", () => $("rack").classList.remove("focus"));
    $("rackcol").addEventListener("click", (e) => {
      if (e.target.closest(".rack-btns") || e.target.closest("button.pill")) return;
      // While the game is shared, a click on the tiles takes the game's tiles again.
      if (S.link && S.link.game === "level") { linkLook(true); return; }
      if (watch) { resyncWatch(); return; }
      const t = e.target.closest(".tile");
      if (t) setRack(S.rack.slice(0, +t.dataset.k) + S.rack.slice(+t.dataset.k + 1), { focus: true });
      else if (e.target.closest(".rack") || e.target.closest(".rack-top")) focusRack();
    });
    $("b-shuffle").addEventListener("click", () => { const a = [...S.rack]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } setRack(a.join(""), { keepBase: true }); });
    $("b-alpha").addEventListener("click", () => setRack([...S.rack].sort().join(""), { keepBase: true }));
    $("b-empty").addEventListener("click", () => setRack("", { focus: true }));
    $("b-reset").addEventListener("click", () => { if (S.rackBase !== null) setRack(S.rackBase); });
    $("b-cover").addEventListener("click", () => {
      S.plan = S.plan ? null : { kinds: "" }; render();
      // The answer is drawn over the list. A narrow screen scrolls as one page, so the page goes to it.
      if (S.plan) { if (narrow.matches) $("plan").scrollIntoView({ block: "start", behavior: "smooth" }); else $("results").scrollTo({ top: 0, behavior: "smooth" }); }
    });
    $("b-hint").addEventListener("click", openHint);
    document.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") { if (!$("hint").hidden) closeHint(); else if (S.splash) hideSplash(); return; }
      if (S.mode !== "rack" || !$("hint").hidden) return;
      const tag = (e.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "select" || tag === "textarea") return;
      // Typing anywhere on the page goes to the rack (to the start screen's field while that is up).
      if (/^[a-zA-Z?]$/.test(e.key) || (e.key === "Backspace" && S.rack && !S.splash)) { if (S.splash) $("sp-type").focus(); else focusRack(); }
    });
    // start screen
    $("sp-type").addEventListener("input", (e) => { const v = cleanRack(e.target.value); if (v) { setRack(v); focusRack(); } });
    $("sp-share").addEventListener("click", startWatch);
    $("sp-plan").addEventListener("click", (e) => { e.preventDefault(); setMode("loadout"); });
    // screen reading
    $("b-watch").hidden = !canShare();
    $("b-watch").addEventListener("click", () => (watch ? stopWatch("Stopped sharing.") : startWatch()));
    document.addEventListener("visibilitychange", () => { if (!document.hidden && watch) watchTick(false); });
    $("b-shot").addEventListener("click", () => $("shot-file").click());
    $("shot-file").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) readPicture(f); });
    document.addEventListener("paste", (e) => {
      const item = [...((e.clipboardData && e.clipboardData.items) || [])].find((x) => x.kind === "file" && x.type.startsWith("image/"));
      if (item) { e.preventDefault(); readPicture(item.getAsFile()); }
    });
    const hasFile = (e) => e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    document.addEventListener("dragover", (e) => { if (hasFile(e)) { e.preventDefault(); document.querySelector(".hud.only-rack").classList.add("dropping"); } });
    document.addEventListener("dragleave", () => document.querySelector(".hud.only-rack").classList.remove("dropping"));
    document.addEventListener("drop", (e) => {
      if (!hasFile(e)) return;
      e.preventDefault(); document.querySelector(".hud.only-rack").classList.remove("dropping");
      const f = [...e.dataTransfer.files].find((x) => x.type.startsWith("image/"));
      if (f) readPicture(f);
    });
    // hint
    $("hint").addEventListener("click", (e) => {
      if (e.target === e.currentTarget || e.target.closest("[data-ha='close']")) { closeHint(); return; }
      const b = e.target.closest("button");
      if (!b || !hint || !simReady()) return;
      if (b.dataset.hk) { hint.kind = b.dataset.hk; hint.tag = null; if (simReady().hintTags(db, hint.options, hint.kind).tags.length) hint.stage = "tag"; else { hint.word = hintPick(); hint.stage = "word"; } }
      else if (b.dataset.ht !== undefined) { hint.tag = b.dataset.ht || null; hint.word = hintPick(); hint.stage = "word"; }
      else if (b.dataset.ha === "again") hint.word = hintPick();
      else if (b.dataset.ha === "back") { hint.options = hintOptionsNow(simReady()); hint.stage = "kind"; }
      else if (b.dataset.ha === "show") { S.sel = hint.word; closeHint(); renderDetail(); return; }
      renderHint();
    });
    // options
    $("o-all").addEventListener("change", (e) => { S.useAll = e.target.checked; update(); });
    $("o-rules").addEventListener("change", (e) => { S.hideBlocked = e.target.checked; update(); });
    // filters
    $("results").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.dataset.ktab) setTab(b.dataset.ktab);
      else if (b.dataset.dd) {
        if (S.dd === "M-sem" && document.activeElement === $("sem-in")) $("sem-in").blur();      // the field lets go before its box is put away
        setDd(S.dd === b.dataset.dd ? "" : b.dataset.dd);
        if (S.dd === "M-sem" && !S.sem.text) $("sem-in").focus();
      }
      else if (b.dataset.kind) { S.kinds[b.dataset.kind] = !S.kinds[b.dataset.kind]; renderChips(); update(); }
      else if (b.dataset.res) { S.res[b.dataset.res] = !S.res[b.dataset.res]; renderChips(); update(); }
      else if (b.dataset.stat && b.dataset.col) {
        // A stat chip in a column: that kind of word must have the stat, and the column goes into the stat's order.
        const k = b.dataset.stat, c = b.dataset.col, set = S.colStats[c];
        if (set.has(k)) { set.delete(k); if (S.colSort[c] === k) S.colSort[c] = [...set].pop() || ""; }
        else { set.add(k); S.colSort[c] = k; }
        S.shown[c] = PAGE; renderChips(); update();
      } else if (b.dataset.stat) {
        const k = b.dataset.stat;
        if (S.stats.has(k)) { S.stats.delete(k); if (S.sort === k) S.sort = "budget"; }
        else { S.stats.add(k); if (S.sort === "budget" || E.STAT_KEYS.includes(S.sort)) S.sort = k; }
        $("sort").value = S.sort; renderChips(); update();
      }
      else if (b.dataset.morestats) { const c = b.dataset.morestats; S.colMore[c] = !S.colMore[c]; renderChips(); }
      else if (b.dataset.colclear) {
        const c = b.dataset.colclear;
        S.colStats[c].clear(); S.colSort[c] = ""; if (c === "H") S.res = {}; if (c === "M") S.sem.only = false;
        renderChips(); update();
      }
      else if (b.dataset.qonly !== undefined) setQuestOnly(b.dataset.qonly);
      else if (b.dataset.qrm !== undefined) removeQuest(b.dataset.qrm);
      else if (b.id === "q-open") openQuests();
      else if (b.id === "sem-only") { S.sem.only = !S.sem.only; S.shown.M = PAGE; update(); }
      else if (b.dataset.semadd) { setSem(S.sem.text + " " + b.dataset.semadd, true); $("sem-in").value = S.sem.text; }
      else if (b.dataset.act === "quest-all") setQuestOnly(S.questOnly);
      else if (b.dataset.view) setView(b.dataset.view);
      else if (b.dataset.fav) toggleFav(db.words[+b.dataset.fav]);
      else if (b.dataset.lo) toggleLoadout(db.words[+b.dataset.lo]);
      else if (b.id === "f-adj") { S.adjacent = !S.adjacent; S.shown.L = PAGE * 2; renderChips(); update(); }
      else if (b.dataset.focus === "rack") focusRack();
      else if (b.dataset.more) { S.shown[b.dataset.more] += PAGE * 2; render(); }
      else if (b.dataset.rack) setRack(b.dataset.rack, { focus: true });
      else if (b.dataset.pat) setPat(b.dataset.pat);
      else if (b.dataset.act === "pat-can-off") { S.patCan = false; $("pat-can").checked = false; update(); }
      else if (b.dataset.act === "pat-open") { S.patBefore = S.patAfter = true; S.patMaxB = S.patMaxA = 0; paintRoom(); update(); }
      else if (b.dataset.rm) removeWord(+b.dataset.rm);
      else if (b.dataset.plan !== undefined) { S.plan = { kinds: b.dataset.plan }; render(); }
      else if (b.dataset.act === "plan-close") { S.plan = null; render(); }
      else if (b.dataset.act === "reset-filters") resetFilters();
      else if (b.dataset.act === "clear-restrictions") clearRestrictions();
      else if (b.dataset.act === "show-refused") { S.hideBlocked = false; $("o-rules").checked = false; update(); }
      else if (b.dataset.act === "share") startWatch();
      else if (b.dataset.act === "planner") setMode("loadout");
      else if (b.dataset.i) { S.sel = +b.dataset.i; for (const c of document.querySelectorAll('.card[aria-current="true"]')) c.removeAttribute("aria-current"); if (b.classList.contains("card")) b.setAttribute("aria-current", "true"); renderDetail(); }
    });
    // quests tab
    // Where the level's panel is folded into this line of tabs, a tab opens its panel and a second press folds it again.
    document.querySelector(".sidetabs").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      const lv = $("level");
      if (b.dataset.side === "level") { foldLevel(!lv.classList.contains("lv-open")); return; }
      const fold = folded.matches, same = lv.classList.contains("open") && S.side === b.dataset.side;
      setSide(b.dataset.side);
      if (fold) { foldLevel(false); lv.classList.toggle("open", !same); $("lv-toggle").setAttribute("aria-expanded", !same); }
    });
    $("side-game").addEventListener("click", (e) => {
      const q = e.target.closest("button[data-qonly], button[data-qmeta]");
      if (q) { pressQuest(q); return; }
      const b = e.target.closest("button[data-i]"); if (b) { S.sel = +b.dataset.i; renderDetail(); }
    });
    $("side-quests").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const move = (at, to) => { if (to < 0 || to >= S.quests.length) return; const [k] = S.quests.splice(at, 1); S.quests.splice(to, 0, k); questsChanged(); };
      if (b.dataset.quest) { if (S.questOnly === b.dataset.quest && S.quests.includes(b.dataset.quest)) S.questOnly = ""; toggleQuest(b.dataset.quest); }
      else if (b.dataset.qonly !== undefined) setQuestOnly(b.dataset.qonly);
      else if (b.dataset.qup) move(+b.dataset.qup, +b.dataset.qup - 1);
      else if (b.dataset.qdown) move(+b.dataset.qdown, +b.dataset.qdown + 1);
      else if (b.dataset.qdel) removeQuest(S.quests[+b.dataset.qdel]);
      else if (b.parentNode.id === "q-mode") { S.questAll = b.dataset.v === "all"; questsChanged(); }
      else if (b.parentNode.id === "q-def-len") { defLook.len = +b.dataset.v; renderDef(); }
      else if (b.dataset.defword) {
        const k = "word:" + b.dataset.defword;
        if (S.quests.includes(k)) removeQuest(k);
        else { if (!S.quests.length) S.questKeep = true; S.quests.push(k); questsChanged(); }
      }
      else if (b.id === "q-letter-add") addLetterQuest();
      else if (b.id === "q-word-add") addWordQuest();
      else if (b.id === "q-clear") { S.quests = []; S.questOnly = ""; S.questAll = false; S.questKeep = true; questsChanged(); }
    });
    const addLetterQuest = () => { const el = $("q-letter"), c = E.cleanWord(el.value).charAt(0); el.value = ""; if (c && !S.quests.includes("letter:" + c)) { if (!S.quests.length) S.questKeep = true; S.quests.push("letter:" + c); questsChanged(); } };
    $("q-letter").addEventListener("keydown", (e) => { if (e.key === "Enter") addLetterQuest(); });
    const addWordQuest = () => {
      const el = $("q-word"), w = E.cleanWord(el.value);
      if (!w) return;
      if (!db.index.has(w)) { el.setCustomValidity("Not in the game's word list"); el.reportValidity(); return; }
      el.setCustomValidity(""); el.value = "";
      if (!S.quests.includes("word:" + w)) { if (!S.quests.length) S.questKeep = true; S.quests.push("word:" + w); questsChanged(); }
    };
    $("q-word").addEventListener("keydown", (e) => { e.target.setCustomValidity(""); if (e.key === "Enter") addWordQuest(); });
    $("q-keep").addEventListener("change", (e) => { S.questKeep = e.target.checked; update(); });
    $("q-def").addEventListener("input", (e) => { defLook.text = e.target.value; renderDef(); });
    $("q-def").addEventListener("focus", () => { loadMystery().catch(() => {}); });
    $("stats-more").addEventListener("click", () => { S.allStats = !S.allStats; renderChips(); });
    $("sem-in").addEventListener("input", (e) => setSem(e.target.value, false));
    $("sem-in").addEventListener("keydown", (e) => { if (e.key === "Enter") setSem(e.target.value, true); });
    $("sem-in").addEventListener("blur", (e) => { if (e.target.value.toUpperCase().replace(/[^A-Z]+/g, " ").trim() !== S.sem.text || sem.timer) setSem(e.target.value, true); });
    $("tools-toggle").addEventListener("click", (e) => { const open = $("tools").classList.toggle("open"); e.currentTarget.textContent = open ? "Fewer filters" : "More filters"; e.currentTarget.setAttribute("aria-expanded", open); });
    $("reset").addEventListener("click", resetFilters);
    $("pat").addEventListener("input", (e) => setPat(e.target.value, true));
    for (const [id, key] of [["pat-before", "patBefore"], ["pat-after", "patAfter"], ["pat-mirror", "patMirror"], ["pat-can", "patCan"]]) $(id).addEventListener("change", (e) => { S[key] = e.target.checked; S.shown.T = S.shown.H = S.shown.M = PAGE; paintRoom(); update(); });
    $("pat-talent").addEventListener("change", (e) => { setTalent(e.target.checked, true); update(); refreshDetail(); });
    for (const [id, key] of [["pat-maxb", "patMaxB"], ["pat-maxa", "patMaxA"]]) $(id).addEventListener("input", (e) => { S[key] = roomNum(e.target.value); S.shown.T = S.shown.H = S.shown.M = PAGE; update(); });
    const text = (id, key) => $(id).addEventListener("input", (e) => { S[key] = E.cleanWord(e.target.value); S.shown.L = PAGE * 2; update(); });
    text("f-starts", "starts"); text("f-ends", "ends"); text("f-contains", "contains");
    $("f-min").addEventListener("input", (e) => { S.minLen = +e.target.value || 0; update(); });
    $("f-max").addEventListener("input", (e) => { S.maxLen = +e.target.value || 0; update(); });
    $("sort").addEventListener("change", (e) => { S.sort = e.target.value; update(); });
    $("rank").addEventListener("change", (e) => { const was = tierView(); S.rank = +e.target.value; rankChanged(was); renderChips(); update(); });
    // level
    const ln = $("lv-name");
    ln.addEventListener("input", () => {
      const w = E.cleanWord(ln.value), i = db ? db.index.get(w) : undefined;
      S.level = i !== undefined && db.isLevel[i] ? w : "";
      renderLevel(); suggest(); update();
    });
    ln.addEventListener("keydown", (e) => { if (e.key === "Enter") { const first = $("lv-sugg").querySelector("button"); if (first && !$("lv-sugg").hidden && !S.level) setLevel(first.dataset.lv); else $("lv-sugg").hidden = true; } if (e.key === "Escape" && !$("lv-sugg").hidden) { $("lv-sugg").hidden = true; e.stopPropagation(); } });      // Escape puts the suggestions away first; a second one folds the panel
    $("lv-sugg").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) setLevel(b.dataset.lv); });
    $("lv-info").addEventListener("toggle", (e) => { const k = e.target.dataset && e.target.dataset.open; if (k) open[k] = e.target.open; }, true);
    $("lv-info").addEventListener("click", (e) => {
      const q = e.target.closest("button[data-qonly], button[data-qmeta]");
      if (q) { pressQuest(q); return; }
      const b = e.target.closest("button[data-act]");
      if (!b) return;
      if (b.dataset.act === "seed-find") loadSim().then(startHunt);
      else if (b.dataset.act === "seed-stop") { stopHunt(); renderLevel(); }
      else if (b.dataset.act === "use-level-quests" && levelQuestsNow) {
        const q = levelQuestsNow, keys = [];
        for (const x of [q.major].concat(q.minors)) { const k = x ? gameQuestKey(x) : ""; if (k && !keys.includes(k)) keys.push(k); }
        S.quests = keys; S.questKeep = false; setSide("quests"); questsChanged();
      }
    });
    $("lv-toggle").addEventListener("click", (e) => { foldLevel(false); const open = $("level").classList.toggle("open"); e.currentTarget.setAttribute("aria-expanded", open); });
    // restrictions
    $("level").addEventListener("click", (e) => {
      const b = e.target.closest(".seg button");
      if (!b || b.closest("#side-quests")) return;
      for (const x of b.parentNode.children) x.setAttribute("aria-pressed", x === b);
      readManual(); update();
    });
    const manualEdit = (e) => { if (e.target.id !== "lv-name" && !e.target.closest("#side-quests")) { readManual(); update(); } };
    $("level").addEventListener("input", manualEdit);
    $("level").addEventListener("change", manualEdit);
    const clear = (ids, segs) => () => {
      for (const id of ids) { const el = $(id); if (el.type === "checkbox") el.checked = false; else el.value = el.id === "r-minlen" ? 3 : el.id === "r-minpts" ? 0 : el.tagName === "SELECT" ? el.options[0].value : ""; }
      for (const id of segs) for (const x of $(id).children) x.setAttribute("aria-pressed", x.dataset.v === "");
      readManual(); update();
    };
    $("r-clear").addEventListener("click", clear(["r-minlen", "r-minpts", "r-valn", "r-valmin", "r-letter", "r-ufirst", "r-ulen", "r-umod", "r-built"], ["r-double", "r-start", "r-end"]));
    $("s-clear").addEventListener("click", clear(["s-double", "s-unique", "s-max6", "s-ends", "s-vowel", "s-first"], []));
    // detail
    $("d-close").addEventListener("click", () => $("detail").classList.remove("open"));
    if (SP) SP.wire($("d-body"));
    $("d-body").addEventListener("click", (e) => {
      const go = e.target.closest("button[data-lvgo]");
      if (go) { setLevel(go.dataset.lvgo); return; }
      const q = e.target.closest("button[data-qonly]");
      if (q) { pressQuest(q); return; }
      const fv = e.target.closest("button[data-fav]");
      if (fv) { toggleFav(db.words[+fv.dataset.fav]); return; }
      const other = e.target.closest("button[data-i]");
      if (other) { S.sel = +other.dataset.i; renderDetail(); return; }
      const b = e.target.closest("button[data-act]");
      if (!b || S.sel < 0) return;
      const w = db.words[S.sel];
      if (b.dataset.act === "remove") { removeWord(S.sel); renderDetail(); }
      else if (b.dataset.act === "sem-show") { sem.error = ""; semOf(w); refreshSemDetail(); }
      else if (b.dataset.act === "sem-use") {
        // From a building to the modifiers that fit it: the Modifiers column of the Rack Finder, limited to them.
        S.sem.text = w.toUpperCase(); semParse(); S.sem.only = true; S.kinds.M = true; S.tab = "M"; S.dd = "M-sem"; sem.best = null; S.shown.M = PAGE; $("sem-in").value = S.sem.text;
        if (S.mode === "loadout") setMode("rack"); else { renderChips(); update(); }
        $("detail").classList.remove("open");
      }
      else if (b.dataset.act === "start-with") {
        // From a metaword to the buildings that can fill one of its spaces: the Rack Finder, limited to that first letter.
        S.starts = b.dataset.letter; $("f-starts").value = S.starts.toUpperCase(); S.kinds = { T: true, H: true, M: false };
        if (S.tab === "M") S.tab = "T";
        if (!$("tools").classList.contains("open")) $("tools-toggle").click();
        setMode("rack");
      }
      else if (b.dataset.act === "mastery-goals") { b.disabled = true; b.textContent = "Loading"; loadMastery().then(() => renderDetail()).catch(() => { b.textContent = "The goals did not load"; }); }
      else if (b.dataset.act === "loadout") toggleLoadout(w);
      else if (b.dataset.act === "level") { setLevel(w); $("detail").classList.remove("open"); window.scrollTo({ top: 0 }); }
    });
    // loadout
    $("slots").addEventListener("click", (e) => {
      if (e.target.closest("button[data-slotadd]")) { $("l-add").focus(); return; }
      const b = e.target.closest("button[data-slot]"); if (b) toggleLoadout(S.loadout[+b.dataset.slot]);
    });
    // The loadout's own field: a building's name, with the first few that start that way offered over it.
    $("l-add").addEventListener("input", slotSuggest);
    $("l-add").addEventListener("keydown", (e) => {
      if (e.key === "Escape") { $("l-sugg").hidden = true; return; }
      if (e.key !== "Enter") return;
      const typed = E.cleanWord(e.target.value), hits = slotSuggest();
      slotAdd(db.index.has(typed) && db.isLevel[db.index.get(typed)] ? typed : hits.length ? db.words[hits[0]] : typed);
    });
    $("l-sugg").addEventListener("click", (e) => { const b = e.target.closest("button[data-slotword]"); if (b) { slotAdd(b.dataset.slotword); $("l-add").focus(); } });
    window.addEventListener("storage", (e) => { if (e.key === FAV_KEY) { loadFavs(); if (db) { renderChips(); render(); refreshDetail(); } } });      // starred in another tab
    $("l-save").addEventListener("click", () => $("save-file").click());
    $("save-file").addEventListener("change", (e) => {
      const f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      Promise.all([f.text(), loadSim()]).then(([text, SIM]) => setSave(SIM.readSave(text), "save file")).catch(() => { $("l-save-note").textContent = "That file is not a Towers of Babble save.json."; });
    });
    $("own-only").addEventListener("change", (e) => {
      S.onlyOwned = e.target.checked;
      if (S.onlyOwned && tierView() !== "fav") { S.tiers = tiersUpTo(Math.min(S.rank, 7)); renderChips(); }      // what you have unlocked, at every difficulty your rank can play
      S.shown.L = PAGE * 2; update();
    });
    $("l-clear").addEventListener("click", () => { S.loadout = []; renderSlots(); if (S.mode === "loadout") render(); refreshDetail(); saveHash(); });
    $("l-copy").addEventListener("click", async (e) => {
      const b = e.currentTarget;
      clearTimeout(hashTimer);
      const p = new URLSearchParams({ m: "l" });
      if (S.level) p.set("lv", S.level);
      if (S.loadout.length) p.set("lo", S.loadout.join("."));
      const url = location.origin + location.pathname + "#" + p.toString();
      try { await navigator.clipboard.writeText(url); b.textContent = "Copied"; } catch (err) { prompt("Copy this link", url); }
      setTimeout(() => { b.textContent = "Copy link"; }, 1500);
    });
  }

  // ------------------------------------------------------------------------------------------
  // Hint: one suggestion at a time, the way the game's HINT button works, without its crystal cost
  // ------------------------------------------------------------------------------------------
  const HINT_KINDS = [["tower", "Tower", "T"], ["harvester", "Harvester", "H"], ["mod", "Modifier", "QA"]];
  let hint = null;
  /** What the game's hint would choose from: every word the rack spells that the level accepts, cursed words left out. */
  function hintOptionsNow(SIM) {
    const byKind = {}, rules = rulesNow(), built = builtWords();
    for (const [k, , kinds] of HINT_KINDS) byKind[k] = [...E.search(db, { rack: S.rack, kinds, rules, applyWordRules: true, built }).ids].filter((i) => !SIM.isCursed(db, i));
    return { kinds: HINT_KINDS.map((x) => x[0]).filter((k) => byKind[k].length), byKind };
  }
  function openHint() {
    if (!db) return;
    hint = { stage: "load", kind: "", tag: null, word: -1, options: null };
    renderHint(); $("hint").hidden = false;
    loadSim().then((SIM) => { if (!hint) return; hint.options = hintOptionsNow(SIM); hint.stage = "kind"; renderHint(); }).catch(() => { if (hint) { hint.stage = "fail"; renderHint(); } });
  }
  function closeHint() { $("hint").hidden = true; hint = null; }
  /** The game reveals one of the words that fit, with odds in proportion to the square of the word's length. */
  function hintPick() {
    const list = simReady().hintWords(db, hint.options, hint.kind, hint.tag);
    let x = Math.random();
    for (const e of list) { x -= e.chance; if (x <= 0) return e.i; }
    return list.length ? list[list.length - 1].i : -1;
  }
  function renderHint() {
    const body = $("hint-body"), SIM = simReady(); let h = "";
    if (hint.stage === "load") h = `<p>Loading the game's hint rules.</p>`;
    else if (hint.stage === "fail") h = `<p>The hint rules did not load. Check the connection and try again.</p>`;
    else if (!E.rackOf(S.rack).size) h = `<p>Put your tiles on the rack first.</p>`;
    else if (hint.stage === "kind") {
      h = hint.options.kinds.length ? `<p>What do you want to build?</p><div class="hint-row">${HINT_KINDS.filter((x) => hint.options.kinds.includes(x[0])).map(([k, l]) => `<button type="button" class="btn" data-hk="${k}">${l}</button>`).join("")}</div>` :
        `<p>These tiles spell no word the level accepts. In the game the HINT button would show nothing and charge nothing.</p>`;
    } else if (hint.stage === "tag") {
      const t = SIM.hintTags(db, hint.options, hint.kind);
      h = `<p>Pick a trait for your ${HINT_KINDS.find((x) => x[0] === hint.kind)[1].toLowerCase()}, or take any.</p><div class="hint-row">${t.tags.map((tag) => `<button type="button" class="chip" data-ht="${esc(tag)}">${esc(tag.replace(/_/g, " "))}</button>`).join("")}<button type="button" class="chip" data-ht="" aria-pressed="true">Any</button></div>` +
        (t.tags.length > t.shown ? `<p class="hint">The game shows eight of these at a time, picked at random (a harvester's resources always among them).</p>` : "");
    } else {
      const r = E.record(db, hint.word);
      h = `<p class="hint-word ${KIND_CLASS(r)}"><span class="blk" aria-hidden="true">${r.word.charAt(0)}</span><b>${r.word.toUpperCase()}</b></p>` +
        `<div class="hint-row"><button type="button" class="btn" data-ha="again">Another</button><button type="button" class="btn ghost" data-ha="show">Show its stats</button><button type="button" class="btn ghost" data-ha="back">Start over</button></div>`;
    }
    body.innerHTML = h + `<p class="hint">Hints here are free and unlimited. In the game the first hint of a level is free and the next four cost 50, 125, 250 and 500 crystal. A hint closed before its word is shown is refunded in full, so opening HINT, choosing a kind and reading the traits costs nothing there either. A kind whose words have no traits is the exception: its word is shown at once and the hint is spent.</p>`;
  }

  // ------------------------------------------------------------------------------------------
  // Game link. An optional companion program on the player's own computer (not part of this repository) reads the running game
  // and answers at /state: the exact rack, the level, the quests, letter upgrades, and the state of the
  // game's random draws. The page asks for it only when the page itself is opened from that computer.
  // ------------------------------------------------------------------------------------------
  const LINK_PORT = 8766, LINK_MS = 500;
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && !/[?&]nolink\b/.test(location.search);   // ?nolink: for tests
  const linkUrl = () => (String(location.port) === String(LINK_PORT) ? "/state" : `http://127.0.0.1:${LINK_PORT}/state`);
  let link = null, simLoading = null;
  /** The game's draw, relic, upgrade, hint and mastery rules (sim.js) and their tables (data/sim.json): loaded on first need. */
  function loadSim() {
    if (window.BabbleSim && window.BabbleSim.data) return Promise.resolve(window.BabbleSim);
    if (!simLoading) simLoading = new Promise((res, rej) => {
      const fail = () => { simLoading = null; rej(new Error("sim")); };
      const el = document.createElement("script"); el.src = "sim.js?v=2"; el.onerror = fail;
      el.onload = () => fetch("data/sim.json" + (CFG.dataVersion ? "?v=" + CFG.dataVersion : "")).then((r) => r.json()).then((j) => { window.BabbleSim.init(j); res(window.BabbleSim); }).catch(fail);
      document.head.appendChild(el);
    });
    return simLoading;
  }
  const simReady = () => (window.BabbleSim && window.BabbleSim.data ? window.BabbleSim : null);
  let mastery = null, masteryLoading = null;
  /** The three mastery goals of every level word (data/mastery.txt, 1.6 MB): fetched when first asked for. */
  function loadMastery() {
    if (mastery) return Promise.resolve(mastery);
    if (!masteryLoading) masteryLoading = loadSim().then((SIM) => fetch("data/mastery.txt" + (CFG.dataVersion ? "?v=" + CFG.dataVersion : "")).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); }).then((t) => (mastery = SIM.parseMastery(t, db)))).catch((e) => { masteryLoading = null; throw e; });
    return masteryLoading;
  }
  async function linkLook(force) {
    if (!link || link.busy) return;
    link.busy = true;
    let st = null;
    try { const r = await fetch(linkUrl(), { cache: "no-store" }); st = await r.json(); } catch (e) { st = null; }
    link.busy = false;
    if (!link) return;
    if (!st || !st.ok) {
      // The helper is not running (or stopped): look again now and then, quietly.
      if (S.link) { S.link = null; $("st-game").hidden = true; if (S.side === "game") setSide("rules"); renderRack(); render(); paintLink(); }
      return;
    }
    applyLink(st, force);
  }
  /** The quest keys of this site for the quests the game has given, the major one first. */
  function linkQuestKey(q) {
    const info = meta.quests.list.find((x) => x.name === q.kindName);
    const named = (q.kindName === "DefinitionWord" || q.kindName === "SpecificWord") && q.word ? String(q.word).toLowerCase() : "";
    return !info ? "" : named && db.index.has(named) ? "word:" + named : info.key === "letter" ? (q.letter ? "letter:" + String(q.letter).toLowerCase() : "") : info.key;
  }
  function linkQuestKeys(st) {
    const out = [];
    for (const q of (st.quests && st.quests.active) || []) {
      if (q.stateName && q.stateName !== "Active") continue;
      const key = linkQuestKey(q);
      if (key && !out.includes(key)) { if (q.major) out.unshift(key); else out.push(key); }
    }
    return out;
  }
  function applyLink(st, force) {
    const first = !S.link;
    S.link = { st, game: st.game, letters: (st.letters && st.letters.upgrades) || {} };
    if (first) { $("st-game").hidden = false; loadSim().then(() => { if (S.side === "game") renderGame(); }).catch(() => {}); }
    if (st.meta && st.meta.unlocked) {
      const sig = st.meta.unlocked.length + "|" + JSON.stringify(st.meta.mastery || {}) + "|" + st.meta.rank + "|" + (st.meta.talentPicks || []).join("");
      if (sig !== link.meta) { const again = !!link.meta; link.meta = sig; setSave({ rank: st.meta.rank, unlocked: st.meta.unlocked, mastery: Object.fromEntries(Object.entries(st.meta.mastery || {}).map(([w, m]) => [w.toLowerCase(), m])), rackBonus: st.meta.rackBonus, eloquent: Array.isArray(st.meta.talentPicks) ? st.meta.rank >= 5 && st.meta.talentPicks[4] === 0 : undefined }, again ? "game link, updated" : "game link"); }
    }
    let redraw = first;
    if (st.game === "level" && st.rack) {
      const letters = cleanRack(String(st.rack.tiles || "") + String(st.rack.staging || ""));
      if (force || letters !== link.applied) { link.applied = letters; if (letters !== S.rack || force) { if (S.mode === "loadout") setMode("rack"); setRack(letters); redraw = false; } }
      const lv = String((st.level && st.level.word) || "").toLowerCase();
      if (lv && lv !== link.level) { link.level = lv; if (db.index.has(lv) && db.isLevel[db.index.get(lv)] && lv !== S.level) setLevel(lv); }
      // The game's quests go into the Quests tab when they change; the player's order among them is kept.
      const keys = linkQuestKeys(st), sig = keys.join(".");
      if (sig !== link.quests) {
        link.quests = sig;
        const kept = S.quests.filter((k) => keys.includes(k)), added = keys.filter((k) => !kept.includes(k));
        if (!S.quests.length && added.length) S.questKeep = false;      // quests from the game start out ordering the list, not hiding words
        S.quests = kept.concat(added);
        if (S.questOnly && !keys.includes(S.questOnly)) S.questOnly = "";      // a pressed quest the game no longer holds
        questsChanged(); redraw = false;
      }
      const up = JSON.stringify(S.link.letters);
      if (up !== link.up) { link.up = up; redraw = true; }
    }
    if (redraw) { renderRack(); render(); }
    paintLink();
    if (S.side === "game") renderGame();
  }
  function paintLink() {
    const el = $("watch-state");
    if (S.link) { el.hidden = false; el.textContent = S.link.game === "level" ? "Linked to the game · exact tiles" : S.link.game === "not_running" ? "Game link on · the game is not running" : "Game link on · no level in play"; }
    else if (!watch) el.hidden = true;
    document.body.classList.toggle("watching", !!(watch || (S.link && S.link.game === "level")));
  }
  function startLink() {
    if (link || !isLocal) return;
    link = { stop: null, applied: null, level: "", quests: null, up: "", meta: "", busy: false };
    // A helper that is not there fails fast on this computer; once it answers, the page follows it twice a second.
    let slow = 0;
    link.stop = ticker(LINK_MS, () => { if (S.link || ++slow % 10 === 1) linkLook(false); });
    linkLook(false);
  }
  const QUEST_TITLE = (q) => { const info = meta.quests.list.find((x) => x.name === q.kindName); return info ? info.title.replace(/^\d+ /, "").replace("{L}", q.letter || "?").replace("<WORD>", (q.word || "").toUpperCase()).replace(/^USE \d+/, "USE") : q.kindName; };
  /** The Game tab: what the link reads from the running game, and what its random draws will give next. */
  function renderGame() {
    const box = $("side-game");
    if (!S.link) { box.innerHTML = ""; return; }
    const st = S.link.st;
    if (st.game !== "level") { box.innerHTML = `<h2>Game link</h2><p class="lv-note">${st.game === "not_running" ? "Towers of Babble is not running." : "No level is in play. Start a level and this tab fills in."}</p>`; return; }
    const res = st.resources || {}, w = st.waves || {}, tiles = (t) => [...String(t || "")].map((ch) => `<span class="mini">${esc(ch.toUpperCase())}</span>`).join("");
    let h = `<h2>From the running game</h2><p class="gline"><b>${esc(String(st.level.word || "").toUpperCase())}</b> · wave ${w.wave || "?"} of ${w.total || "?"} · ${esc(String(w.phaseName || "").toLowerCase())}</p>` +
      `<p class="gline">Wood <b>${res.wood | 0}</b> · Ore <b>${res.ore | 0}</b> · Crystal <b>${res.crystal | 0}</b></p>`;
    // quests, with progress and the answers the game holds
    const qs = (st.quests && st.quests.active) || [];
    if (qs.length) h += `<h2>Quests</h2><ul class="glist">${qs.map((q) => {
      const secret = q.kindName === "DefinitionWord" && q.word ? ` <span class="answer" title="The word the definition describes">answer <b>${esc(q.word.toUpperCase())}</b>${E.search(db, { rack: S.rack, starts: q.word, minLen: q.word.length, maxLen: q.word.length }).ids.length ? " · on your rack now" : ""}</span>` : "";
      return `<li${q.major ? ' class="major"' : ""}><span>${questPick(linkQuestKey(q), esc(QUEST_TITLE(q)), q.kindName === "MetaWord8Plus")}${q.major ? " <small>major</small>" : ""}</span><b>${q.progress}/${q.target}</b>${secret}</li>`;
    }).join("")}</ul>`;
    // the minor quests the level hands out next, in the order the game has already fixed
    const order = (st.quests && st.quests.minorOrder) || [], at = (st.quests && st.quests.minorCursor) | 0;
    const coming = order.slice(at, at + 4).map((q) => meta.quests.list.find((x) => x.name === q.kindName)).filter(Boolean);
    if (coming.length) h += `<p class="gline"><span class="lab2">Next minor quests</span> ${coming.map((x) => `<span class="relic" title="${esc(x.tip)}">${esc(x.title.replace("MAKE '<WORD>'", "MAKE A NAMED WORD").replace(/USE (\d+) \{L\}s/, "USE $1 OF A LETTER"))}</span>`).join("")}<small>in this order, as each one is claimed; one the level's rules rule out is skipped</small></p>`;
    // letter upgrades
    const ups = Object.entries(S.link.letters);
    h += `<h2>Letter upgrades</h2>` + (ups.length ? `<ul class="glist">${ups.sort().map(([ch, u]) => `<li><span><span class="mini t-${TIER_NAMES[u.tier] || "silver"}">${esc(ch)}</span> ${esc(TIER_NAMES[u.tier] || "")}</span><b>+${fmt(u.value)} ${esc(String(u.key).replace(/_/g, " "))}</b></li>`).join("")}</ul>` : `<p class="lv-note">None yet. Letters upgraded with crystal show here, and their tiles are tinted on the rack.</p>`);
    // what the random draws give next
    h += `<div id="g-next">${simReady() ? predictHtml(st, simReady(), tiles) : `<p class="lv-note">Loading the draw rules.</p>`}</div>`;
    const hint = st.hint || {}, costs = [0, 50, 125, 250, 500];
    h += `<h2>Hint</h2><p class="gline">${hint.used >= costs.length ? "All five hints of this level are used." : `The next hint costs <b>${costs[hint.used | 0]}</b> crystal (${hint.used | 0} of 5 used).`}</p>`;
    h += `<p class="hint">Read from the game's memory by the helper on this computer. Nothing is written to the game and nothing leaves this computer.</p>`;
    box.innerHTML = h;
  }
  const camel = (o) => { const out = {}; for (const k of Object.keys(o || {})) out[k.charAt(0).toLowerCase() + k.slice(1)] = o[k]; return out; };
  /** What the game's random streams give next, worked out from their state in the game's memory. */
  function predictHtml(st, SIM, tiles) {
    const mods = camel(st.level.mods), rel = (st.relics && st.relics.active) || [], res = st.resources || {}, w = st.waves || {};
    const state = { rack: st.rack.tiles, staging: st.rack.staging, capacity: st.rack.capacity, mods, roundVowel: st.rack.roundVowel, letterUses: st.rack.letterUses,
      minted: rel.includes("minted"), wooden: rel.includes("wooden"), rerollCost: st.rack.rerollCost, rackUpgrades: st.rack.rackUpgrades };
    const row = (label, body, note) => `<div class="gdraw"><span class="lab">${label}</span>${body}${note ? `<small>${note}</small>` : ""}</div>`;
    const afford = (cost, have, what) => `${cost} ${what}` + (cost > have ? ` (you have ${have})` : "");
    let h = `<h2>Next draws</h2>`;
    try {
      const g = st.rng && st.rng.game;
      if (g && g.seedArray) {
        if (st.rack.tiles) { const r = SIM.reroll(g, state); h += row("Reroll gives", tiles(r.rack), afford(r.cost, res.ore | 0, "ore")); }
        const up = SIM.rackUpgrade(g, state);
        if (up.ok) h += row("+Rack adds", tiles(up.drawn), afford(up.cost, res.wood | 0, "wood"));
        if (st.rack.tiles.length + (st.rack.staging || "").length < st.rack.capacity) { const e = SIM.endWave(g, state); h += row("Refill when the wave ends", tiles(e.drawn), "if nothing else draws first"); }
        h += `<p class="hint">Reroll, +Rack, the refill and SHUFFLE all take from one stream, in the order you use them. Each SHUFFLE changes what the others give, so shuffling until the reroll looks good is possible.</p>`;
      }
      const rs = { levelWord: st.level.word, difficulty: st.level.mods.Difficulty, deterministic: !!(st.relics && st.relics.deterministic), deckPos: (st.relics && st.relics.deckPos) | 0, rng: st.rng && st.rng.relicDraft, active: rel, priceFree: (st.relics && st.relics.priceFree) | 0, mods };
      const relic = (i) => { const r = SIM.data.relics[i]; return r ? `<span class="relic" title="${esc(r.desc)}">${esc(r.name.charAt(0) + r.name.slice(1).toLowerCase())}</span>` : ""; };
      if (st.relics && st.relics.draftOpen) h += row("Relic offer on screen", (st.relics.offer || []).filter(Boolean).map((id) => relic(SIM.relicIndex(id))).join(""));
      else if (rs.rng && rs.rng.seedArray) { const o = SIM.rollOffer(rs); h += row("Next relic offer", o.offer.filter((i) => i >= 0).map(relic).join("") || "none left", afford(SIM.relicCost(rs), res.ore | 0, "ore") + (rs.deterministic ? "; fixed for this level" : "")); }
      const c = st.rng && st.rng.card;
      if (st.letters && st.letters.draft && st.letters.draft.open) h += row("Upgrade cards on screen", (st.letters.draft.cards || []).map((x) => `<span class="relic">${esc(x.letter)} ${esc(String(x.typeName || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase())} +${fmt(x.value)}</span>`).join(""));
      else if (c && c.seedArray) {
        const d = SIM.rollCards({ rng: c, crystalUpgrades: st.letters.crystalUpgrades | 0, buffs: st.letters.upgrades || {}, mods, crystalline: rel.includes("crystalline") });
        if (d.opened && d.cards.length) h += row("Next letter upgrade cards", d.cards.map((x) => `<span class="relic" title="${esc(x.tierName)}${x.upgrade ? ", raises the letter's tier" : ""}"><span class="mini t-${esc(x.tierName)}">${esc(x.letter)}</span>+${fmt(x.value)} ${esc(String(x.title || x.key).toLowerCase())}</span>`).join(""), afford(d.cost, res.crystal | 0, "crystal") + "; each card can be rerolled once");
      }
      // the seed of the attempt's hand, relic and card streams
      const lock = st.seeds ? st.seeds.draftLock : undefined;
      if (typeof lock === "number") {
        const redrawn = (w.wave | 0) >= 4 || ((w.wave | 0) === 3 && w.phaseName !== "Prep");
        if (!redrawn) h += `<p class="gline"><span class="lab2">Attempt seed</span><b>${lock}</b><small>Until wave 3 starts, a restart of this level deals the same starting letters, relic offers and upgrade cards.</small></p>`;
        else if (!SIM.isDeterministicTier(st.level.mods.Difficulty)) {
          const hand = SIM.startingHand({ levelWord: st.level.word, difficulty: st.level.mods.Difficulty, draftSeed: lock, mods, rackBonus: (st.meta && st.meta.rackBonus) | 0 });
          const o1 = SIM.rollOffer({ levelWord: st.level.word, difficulty: st.level.mods.Difficulty, draftSeed: lock, active: [], mods });
          h += `<p class="gline"><span class="lab2">Next attempt (seed ${lock})</span>${tiles(hand.tiles)}<small>starting letters if you play this level again; first relic offer ${o1.offer.filter((i) => i >= 0).map((i) => SIM.data.relics[i].name.toLowerCase()).join(", ")}</small></p>`;
        }
      }
    } catch (e) { h += `<p class="lv-note">The next draws could not be worked out for this state (${esc(e.message)}).</p>`; }
    return h;
  }

  function ads() {
    if (!CFG.adsenseClient) return;
    const s = document.createElement("script");
    s.async = true; s.crossOrigin = "anonymous";
    s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + encodeURIComponent(CFG.adsenseClient);
    document.head.appendChild(s);
    if (CFG.adSlotRail) {
      $("ad-rail").innerHTML = `<ins class="adsbygoogle" style="display:block" data-ad-client="${esc(CFG.adsenseClient)}" data-ad-slot="${esc(CFG.adSlotRail)}" data-ad-format="auto" data-full-width-responsive="true"></ins>`;
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    }
  }

  async function boot() {
    wire(); loadFavs(); loadHash(); renderChips(); renderSort(); renderRack(); setSide(S.quests.length ? "quests" : "rules");
    // The start screen shows unless a link already carries a rack, a level or the planner.
    if (!location.hash.slice(1)) showSplash();
    window.addEventListener("hashchange", applyHash);
    $("lv-name").value = S.level.toUpperCase();
    try {
      const v = CFG.dataVersion ? "?v=" + CFG.dataVersion : "";
      const [m, w] = await Promise.all([fetch("data/meta.json" + v).then((r) => r.json()), fetch("data/words.txt" + v).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })]);
      meta = m; db = E.parseWords(w, meta);
      window.BR = { db, S, E, get levels() { return levels; }, readPicture, readCanvas, setRack, startWatch, stopWatch, resyncWatch, get watch() { return watch; }, get link() { return link; }, loadSave: (text) => loadSim().then((SIM) => setSave(SIM.readSave(text), "save file")), applyLink: (st) => { if (!link) link = { stop: null, applied: null, level: "", quests: null, up: "", busy: false }; applyLink(st, false); } };
    } catch (err) {
      $("status").textContent = "The word list did not load. Reload the page to try again.";
      return;
    }
    $("rank").innerHTML = meta.rankNames.map((n, k) => `<option value="${k}">${k} ${esc(n)} (up to ${esc(meta.tiers[Math.min(k, 7)].name)})</option>`).join("");
    $("rank").value = String(S.rank);
    $("fine-data").innerHTML = `Data from game build ${esc(meta.gameBuild || "?")}, read ${esc(meta.built)}. <a href="about.html">About and privacy</a>`;
    S.loadout = S.loadout.filter((w) => db.index.has(w) && db.isLevel[db.index.get(w)]);
    if (S.level && !(db.index.has(S.level) && db.isLevel[db.index.get(S.level)])) S.level = "";
    if (S.want && db.index.has(S.want)) S.sel = db.index.get(S.want);
    semLinked();
    setMode(S.mode);
    renderChips();
    if (S.sel >= 0) renderDetail();      // a link that asks for a word's details opens them; what arrives later only redraws them
    startLink();
    if (SP) SP.load().then((d) => { if (d) { render(); refreshDetail(); } });
    if (S.mode === "rack" && !S.rack && !S.splash && window.matchMedia && window.matchMedia("(pointer: fine)").matches) focusRack();
    fetch("data/levels.txt" + (CFG.dataVersion ? "?v=" + CFG.dataVersion : "")).then((r) => r.text()).then((t) => {
      levels = E.parseLevels(t, db);
      renderLevel(); update(); refreshDetail();
    }).catch(() => { $("lv-note").textContent = "Level mods did not load; difficulty tiers still work."; });
    ads();
  }
  boot();
})();
