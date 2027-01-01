/* Sponsored words: a small flag on a word that someone has paid to sponsor.
   The data is docs/data/sponsors.json:
     price       dollars for one word
     packs       bulk prices: [{ words: 25, price: 10 }, { words: 1000, price: 100 }]
     letterCost  how rare each letter is in the tile bag, as whole numbers; a word's cost is the sum for its letters,
                 and a lower cost means more racks can spell it (tools/sponsors/sponsor.py costs writes the table)
     venmo       the Venmo username payments go to; empty switches payment off (flags and the price list still show)
     noteTag     the word that starts the payment note, so a payment can be matched to its words
     sponsors    named sponsors with a link: { id: { name, kind, line, url, color } }
     words       { word: { by: sponsor id } | { name: "shown name" } | {} , plus on: "YYYY-MM-DD", also: [more sponsors] }
   A flag is decoration only. It never changes a word's stats, the filters or the sort order.

   A payment note reads "babble: WORD WORD ... - Name". An item with a star is a pattern: SEA* is every word that
   starts with SEA, *ING every word that ends in ING, *OO* every word with OO in it, and * alone is any word. A
   payment covers so many words (wordsFor); the words written out are taken first, then each pattern in turn adds
   words that have no sponsor yet, the ones most racks can spell first. tools/sponsors/sponsor.py reads the same
   note by the same rules, and tools/test_sponsors.py checks the two against each other. */
(function (root) {
  "use strict";
  const CFG = root.BR_CONFIG || {};
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const NAME_MAX = 24, NOTE_MAX = 280;      // Venmo's limit on a note
  let data = null, loading = null;

  function load() {
    if (!loading) {
      loading = fetch("data/sponsors.json", { cache: "no-cache" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => { data = j && j.words ? j : null; return data; })
        .catch(() => null);
    }
    return loading;
  }

  const color = (c) => (/^#[0-9a-f]{3,8}$/i.test(c || "") ? c : "");
  const link = (u) => (/^https:\/\//i.test(u || "") ? u : "");

  function view(e) {
    const s = (e.by && data.sponsors && data.sponsors[e.by]) || null;
    return { id: s ? e.by : "", name: String((s ? s.name : e.name) || ""), kind: s ? String(s.kind || "") : "", line: s ? String(s.line || "") : "",
      url: s ? link(s.url) : "", color: s ? color(s.color) : "", on: String(e.on || "") };
  }
  /** The sponsor of a word, or null. `also` lists anyone who sponsored the same word later. */
  function of(word) {
    const e = data && data.words && Object.prototype.hasOwnProperty.call(data.words, word) ? data.words[word] : null;
    if (!e) return null;
    const v = view(e);
    v.also = (e.also || []).map(view);
    return v;
  }

  const label = (sp) => "Sponsored" + (sp.name ? " by " + sp.name : "");
  /** The flag: a pennant on a pole. The cloth moves unless the visitor asked for reduced motion. */
  function flag(sp, cls) {
    return `<span class="flag${cls ? " " + cls : ""}" role="img" aria-label="${esc(label(sp))}" title="${esc(label(sp))}"${sp.color ? ` style="--fc:${sp.color}"` : ""}>` +
      `<svg viewBox="0 0 12 14" aria-hidden="true"><path class="pole" d="M1.6 .6v13"/><path class="cloth" d="M2.3 1l9.2 2.7-9.2 2.7z"/></svg></span>`;
  }

  /* ---------- prices ---------- */
  const unit = () => Number(data && data.price) > 0 ? Number(data.price) : 1;
  /** Bulk prices, the largest first. */
  const packs = () => ((data && data.packs) || []).filter((p) => p && p.words > 0 && p.price > 0).map((p) => ({ words: Math.floor(p.words), price: Number(p.price) })).sort((a, b) => b.price - a.price);
  const money = (x) => "$" + (Math.round(x * 100) % 100 ? x.toFixed(2) : String(Math.round(x)));
  const price = () => money(unit());
  /** How many words a payment covers: the largest packs first, then single words. */
  function wordsFor(amount) {
    let left = Math.round(Number(amount) * 100), n = 0;
    if (!(left > 0)) return 0;
    for (const p of packs()) { const c = Math.round(p.price * 100), k = Math.floor(left / c); n += k * p.words; left -= k * c; }
    return n + Math.floor(left / Math.round(unit() * 100));
  }

  /* ---------- the note ---------- */
  /** A shown name: letters, digits, spaces and . ' & - only, so a note cannot carry a link or markup. */
  const cleanName = (s) => String(s || "").replace(/[^A-Za-z0-9 .'&-]/g, "").replace(/\s+/g, " ").replace(/^[\s-]+/, "").slice(0, NAME_MAX);
  /** The items of a list as typed: words, and patterns with a star, each once, in order. */
  function items(text) {
    const out = [];
    for (let t of String(text || "").toLowerCase().replace(/\band\b/g, " ").match(/[a-z*]+/g) || []) { t = t.replace(/\*+/g, "*"); if (!out.includes(t)) out.push(t); }
    return out;
  }
  const isPattern = (t) => t.indexOf("*") >= 0;
  /** The note for a list of items (a word, or an array of words and patterns) and a name. */
  const payNote = (what, name) => `${(data && data.noteTag) || "babble"}: ${(Array.isArray(what) ? what : [what]).map((t) => String(t).toUpperCase()).join(" ")}` + (cleanName(name).trim() ? ` - ${cleanName(name).trim()}` : "");
  const payable = () => !!(data && data.venmo && /^[A-Za-z0-9_-]{3,40}$/.test(data.venmo));
  /** The Venmo link that opens a payment with the amount and the note filled in. Empty when payment is off. */
  function payLink(what, name, amount) {
    if (!payable()) return "";
    // audience=private keeps the payment out of the payer's public Venmo feed unless they choose otherwise.
    return `https://venmo.com/${data.venmo}?txn=pay&audience=private&amount=${amount > 0 ? amount : unit()}&note=${encodeURIComponent(payNote(what, name))}`;
  }
  const open = () => payable();

  /* ---------- which words a list takes ---------- */
  let words = null, ranked = null, wordSet = null, wordLoading = null;
  /** Gives the module the game's word list (an array of lower-case words). The page loads it; tests pass it in. */
  function useWords(list) { words = list; wordSet = new Set(list); ranked = null; }
  const costOf = (w) => { const c = (data && data.letterCost) || {}; let s = 0; for (let k = 0; k < w.length; k++) s += c[w[k]] | 0; return s; };
  /** Every word, the ones most racks can spell first: by letter cost, then A to Z. */
  function rankedWords() {
    if (!ranked) {
      const cost = new Map(); for (const w of words) cost.set(w, costOf(w));
      ranked = words.slice().sort((a, b) => cost.get(a) - cost.get(b) || (a < b ? -1 : a > b ? 1 : 0));
    }
    return ranked;
  }
  const patternRe = (p) => new RegExp("^" + p.split("*").join("[a-z]*") + "$");
  /**
   * The words a list of items takes with room for `budget` words.
   * Returns { words, second, unknown, over, unused }: the words in the order taken, the written-out ones that already
   * have a sponsor (listed second), the written-out ones that are not in the game's list, whether more words were
   * written out than the payment covers, and how many paid-for words the list leaves unnamed.
   */
  function resolve(list, budget) {
    const explicit = list.filter((t) => !isPattern(t)), pats = list.filter(isPattern);
    const unknown = explicit.filter((w) => !wordSet.has(w)), over = explicit.length > budget;
    const out = explicit.filter((w) => wordSet.has(w)).slice(0, Math.max(0, budget)), taken = new Set(out);
    const second = out.filter((w) => data && data.words && Object.prototype.hasOwnProperty.call(data.words, w));
    for (const p of pats) {
      if (out.length >= budget) break;
      const re = patternRe(p);
      for (const w of rankedWords()) {
        if (out.length >= budget) break;
        if (taken.has(w) || !re.test(w) || (data && data.words && Object.prototype.hasOwnProperty.call(data.words, w))) continue;
        out.push(w); taken.add(w);
      }
    }
    return { words: out, second, unknown, over, unused: Math.max(0, budget - out.length) };
  }

  /** The small form that builds a payment link for one word. `id` keeps two forms on a page apart. */
  function offer(word, id) {
    return `<label class="spon-name" for="${id}-name">Name to show with the flag (optional)</label>` +
      `<input type="text" id="${id}-name" class="spon-in" maxlength="${NAME_MAX}" autocomplete="off" spellcheck="false" data-spon-word="${esc(word)}" data-spon-pay="${id}-pay">` +
      `<p><a class="btn" id="${id}-pay" href="${esc(payLink(word, ""))}" target="_blank" rel="noopener">Pay ${price()} on Venmo</a></p>` +
      `<p class="spon-fine">Venmo opens with the note <b class="spon-note" id="${id}-note">${esc(payNote(word, ""))}</b>. Leave the note as written so the payment is matched to the word. The flag goes up within a day.</p>`;
  }
  /** Typing a name rewrites the link and the note shown beside it. */
  function wire(el) {
    el.addEventListener("input", (ev) => {
      const t = ev.target;
      if (!t.dataset || !t.dataset.sponWord) return;
      const clean = cleanName(t.value);
      if (clean !== t.value) t.value = clean;
      const a = document.getElementById(t.dataset.sponPay), n = document.getElementById(t.dataset.sponPay.replace(/-pay$/, "-note"));
      if (a) a.href = payLink(t.dataset.sponWord, clean);
      if (n) n.textContent = payNote(t.dataset.sponWord, clean);
    });
  }

  /* ---------- the sponsors page ---------- */
  function loadWords() {
    if (!wordLoading) {
      wordLoading = fetch("data/words.txt" + (CFG.dataVersion ? "?v=" + CFG.dataVersion : "")).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); })
        .then((t) => { const list = []; for (const line of t.split("\n")) { const k = line.indexOf(" "); if (k > 0) list.push(line.slice(0, k)); } useWords(list); return wordSet; })
        .catch((e) => { wordLoading = null; throw e; });
    }
    return wordLoading;
  }
  const chip = (w, sp) => `<a class="spon-chip" href="./#r=${w}&amp;w=${w}" title="${esc(label(sp))}: open ${w.toUpperCase()} in the finder">${flag(sp)}<span>${w}</span></a>`;
  const count = (n, one, many) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many || one + "s"}`;

  /** The form that takes a list of words, shows which words it covers and builds the payment. */
  function builder(buy) {
    const sizes = [{ words: 1, price: unit(), each: true }].concat(packs().slice().reverse());
    buy.innerHTML = `<div class="spon-sizes" id="sp-size" role="group" aria-label="How many words">` +
      sizes.map((s, k) => `<button type="button" data-k="${k}" aria-pressed="${k ? "false" : "true"}"><b>${s.each ? "1 word" : count(s.words, "word")}</b><span>${money(s.price)}${s.each ? " each" : ""}</span>${s.each ? "" : `<small>${money(s.price / s.words)} a word</small>`}</button>`).join("") + `</div>` +
      `<label class="spon-name" for="sp-words">Words to sponsor</label>` +
      `<textarea id="sp-words" class="spon-in spon-words" rows="3" maxlength="600" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="TYPE A WORD"></textarea>` +
      `<p class="spon-fine" id="sp-star">A star stands for any letters: <b>SEA*</b> is every word that starts with SEA, <b>*ING</b> every word that ends in ING, <b>*OO*</b> every word with OO in it. Patterns take words that have no sponsor yet, the ones most racks can spell first.</p>` +
      `<label class="spon-fill" id="sp-fill-row"><input type="checkbox" id="sp-fill" checked> Fill what is left with the words most racks can spell</label>` +
      `<div id="sp-answer" aria-live="polite"></div>` +
      `<label class="spon-name" for="sp-name">Name to show with the flags (optional)</label>` +
      `<input type="text" id="sp-name" class="spon-in" maxlength="${NAME_MAX}" autocomplete="off" spellcheck="false">` +
      `<div id="sp-pay-row"></div>`;
    const $ = (id) => document.getElementById(id);
    const input = $("sp-words"), answer = $("sp-answer"), nameIn = $("sp-name"), fill = $("sp-fill"), payRow = $("sp-pay-row");
    let size = 0;
    const draw = () => {
      const s = sizes[size], pack = !s.each;
      for (const b of $("sp-size").children) b.setAttribute("aria-pressed", +b.dataset.k === size ? "true" : "false");
      $("sp-fill-row").hidden = !pack; $("sp-star").hidden = !pack;
      input.placeholder = pack ? "MERMAID  SEA*  *ING" : "TYPE A WORD";
      const name = cleanName(nameIn.value); if (name !== nameIn.value) nameIn.value = name;
      let list = items(input.value);
      if (!pack) list = list.filter((t) => !isPattern(t));
      else if (fill.checked && !list.includes("*")) list.push("*");
      if (!list.length || (pack && list.length === 1 && list[0] === "*" && !input.value.trim() && !fill.checked)) { answer.innerHTML = ""; payRow.innerHTML = ""; return; }
      if (!wordSet) {
        answer.innerHTML = '<p class="spon-fine">Checking the word list.</p>';
        loadWords().then(draw).catch(() => { answer.innerHTML = "<p>The word list did not load. Reload the page to try again.</p>"; });
        return;
      }
      const budget = pack ? s.words : Math.max(1, list.length), cost = pack ? s.price : budget * unit();
      const r = resolve(list, budget), note = payNote(list, name), problems = [];
      if (r.unknown.length) problems.push(`${r.unknown.map((w) => `<b>${w.toUpperCase()}</b>`).join(", ")} ${r.unknown.length === 1 ? "is" : "are"} not in the game's word list, so ${r.unknown.length === 1 ? "it has" : "they have"} no card to put a flag on.`);
      if (r.over) problems.push(`That is more than ${count(budget, "word")}. Take some out, or pick a larger size.`);
      if (note.length > NOTE_MAX) problems.push(`The note would be ${note.length} characters and Venmo allows ${NOTE_MAX}. Use a pattern with a star in place of some of the words.`);
      let h = problems.map((p) => `<p class="spon-warn">${p}</p>`).join("");
      if (r.words.length) {
        const show = r.words.slice(0, 60);
        h += `<p><b>${count(r.words.length, "word")}</b>${pack ? ` of ${count(budget, "word")}` : ""} for <b>${money(cost)}</b>` + (r.unused && pack ? `. ${count(r.unused, "more word")} can be added: write more words or a pattern, or tick the box above.` : ".") + `</p>` +
          `<p class="spon-chips">${show.map((w) => `<span class="spon-chip${r.second.includes(w) ? " second" : ""}">${flag({ name: name, color: "" })}<span>${w}</span></span>`).join("")}${r.words.length > show.length ? `<span class="spon-more">and ${(r.words.length - show.length).toLocaleString("en-US")} more</span>` : ""}</p>`;
        if (r.second.length) h += `<p class="spon-fine">${r.second.map((w) => w.toUpperCase()).join(", ")} already ${r.second.length === 1 ? "has" : "have"} a sponsor. A second sponsor is listed beside the first.</p>`;
      } else if (!problems.length) h += `<p class="spon-warn">No word without a sponsor fits that.</p>`;
      answer.innerHTML = h;
      const ok = r.words.length > 0 && !problems.length;
      if (!payable()) payRow.innerHTML = `<p class="spon-closed"><b>Payment is not open yet.</b> The list above shows what this would sponsor${ok ? ` for ${money(cost)}` : ""}.</p>`;
      else if (!ok) payRow.innerHTML = "";
      else payRow.innerHTML = `<p><a class="btn" id="sp-pay" href="${esc(payLink(list, name, cost))}" target="_blank" rel="noopener">Pay ${money(cost)} on Venmo</a></p>` +
        `<p class="spon-fine">Venmo opens with the note <b class="spon-note" id="sp-note">${esc(note)}</b>. Leave the note as written so the payment is matched to the words. The flags go up within a day.</p>`;
    };
    $("sp-size").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { size = +b.dataset.k; draw(); } });
    for (const el of [input, nameIn]) el.addEventListener("input", draw);
    fill.addEventListener("change", draw);
    const q = new URLSearchParams(location.search);
    if (q.get("w")) input.value = q.get("w").toUpperCase().replace(/[^A-Z* ]/g, "").slice(0, 200);
    const n = +q.get("n"); if (n) { const k = sizes.findIndex((s) => s.words === n); if (k >= 0) size = k; }
    draw();
  }

  function page() {
    const list = document.getElementById("sp-list"), buy = document.getElementById("sp-buy");
    if (!list) return;
    load().then(() => {
      if (!data) { list.innerHTML = "<p>The list of sponsored words did not load. Reload the page to try again.</p>"; return; }
      for (const el of document.querySelectorAll("[data-spon-price]")) el.textContent = price();
      const all = Object.keys(data.words).sort(), named = new Map(), players = new Map();
      for (const w of all) {
        const sp = of(w);
        for (const x of [sp].concat(sp.also)) {
          const into = x.id ? named : players, key = x.id || x.name || "";
          if (!into.has(key)) into.set(key, { sp: x, words: [] });
          into.get(key).words.push(w);
        }
      }
      const chips = (g) => { const show = g.words.slice(0, 80); return `<p class="spon-chips">${show.map((w) => chip(w, g.sp)).join("")}${g.words.length > show.length ? `<span class="spon-more">and ${(g.words.length - show.length).toLocaleString("en-US")} more</span>` : ""}</p>`; };
      let h = `<p class="spon-count"><b>${all.length.toLocaleString("en-US")}</b> sponsored ${all.length === 1 ? "word" : "words"}.</p>`;
      const order = Object.keys(data.sponsors || {});
      for (const g of [...named.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0])).map((x) => x[1])) {
        const sp = g.sp;
        h += `<section class="spon-group"${sp.color ? ` style="--fc:${sp.color}"` : ""}><h3>${flag(sp, "mid")} ${sp.url ? `<a href="${esc(sp.url)}" target="_blank" rel="sponsored noopener">${esc(sp.name)}</a>` : esc(sp.name)}` +
          `${sp.kind ? ` <span class="spon-kind">${esc(sp.kind)}</span>` : ""}</h3>${sp.line ? `<p class="spon-line">${esc(sp.line)}</p>` : ""}${chips(g)}</section>`;
      }
      // Players: the ones with the most words first, then by name; flags with no name last.
      const folk = [...players.values()].sort((a, b) => (!a.sp.name) - (!b.sp.name) || b.words.length - a.words.length || (a.sp.name < b.sp.name ? -1 : 1));
      if (folk.length) h += `<section class="spon-group"><h3>Players</h3>` + folk.map((g) => `<div class="spon-player"><p class="spon-pname">${g.sp.name ? esc(g.sp.name) : '<span class="spon-anon">no name given</span>'} <small>${count(g.words.length, "word")}</small></p>${chips(g)}</div>`).join("") + `</section>`;
      if (!all.length) h += "<p>No word has a sponsor yet.</p>";
      list.innerHTML = h;
      if (buy) builder(buy);
    });
  }

  root.BabbleSponsors = { load, of, flag, label, cleanName, payNote, payLink, price, open, offer, wire, page, wordsFor, items, resolve, useWords, money, packs,
    get data() { return data; }, set data(d) { data = d; ranked = null; }, NAME_MAX, NOTE_MAX };
  if (root.document) { if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", page); else page(); }
})(typeof self !== "undefined" ? self : this);
