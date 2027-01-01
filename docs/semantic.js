/* Babbletiles: the game's Semantic Bonus. A modifier whose word fits its building's word gives the building up to
 * +50% damage, or +50% harvest on a harvester. This file works out which modifiers do, the way the game's own code
 * does (SemanticBuffs and SemanticDB), from the game's word vectors and its list of named pairs.
 *
 * For a building the game ranks the modifiers it calls eligible (about 10,000 common ones) by how close each one's
 * vector is to the building's, adjectives and verbs apart:
 *   - the 150 closest of each kind give a bonus: all of it for places 1 to 50, then falling in a line to six
 *     tenths of it at place 150;
 *   - a second set of vectors ("bare") is ranked the same way, and its 50 closest of each kind give all of it;
 *   - a pair on the game's list of named pairs gives all of it.
 * The largest of the three counts. All of it is +50%.
 *
 * No DOM. Runs in the browser (window.BabbleSemantic) and in Node (module.exports) for tools/test_semantic.js.
 * The data is built by tools/build_semantic.py. */
(function (root) {
  "use strict";
  const TOP = 150, FULL = 50, BARE_TOP = 50, MIN_FRACTION = 0.6, PER_MOD = 0.5;      // SemanticBuffs.TopN, FullN, BareTopN, MinFraction, PerModMax
  const KINDS = ["adjective", "verb"];                                               // MODIFIER_QUALITY, MODIFIER_ACTION

  /** SemanticBuffs.FractionForRank: the share of the bonus for place r on a list of n. */
  const fractionOf = (r, n) => (r <= 0 || r > n ? 0 : r <= FULL || n <= FULL ? 1 : 1 + (MIN_FRACTION - 1) * ((r - FULL) / (n - FULL)));
  /** The percentage the game writes for a share, as in "+50% damage". */
  const percentOf = (fraction) => Math.round(fraction * PER_MOD * 100);

  /** sem-mods.bin -> the eligible modifiers: words, kinds (0 adjective, 1 verb) and both sets of vectors. */
  function parseMods(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    if (u8.length < 20 || String.fromCharCode(u8[0], u8[1], u8[2], u8[3]) !== "BSM1") throw new Error("sem-mods.bin is not in the expected format");
    const n = dv.getUint32(4, true), dims = dv.getUint32(8, true), hosts = dv.getUint32(12, true), namesLen = dv.getUint32(16, true);
    let pos = 20, names = "";
    for (let k = 0; k < namesLen; k += 8192) names += String.fromCharCode.apply(null, u8.subarray(pos + k, pos + Math.min(namesLen, k + 8192)));
    pos += namesLen;
    const words = names.split("\n");
    if (words.length !== n || u8.length !== pos + n + 2 * n * dims) throw new Error("sem-mods.bin is cut short");
    const kind = u8.subarray(pos, pos + n); pos += n;
    const main = new Int8Array(buf, pos, n * dims), bare = new Int8Array(buf, pos + n * dims, n * dims);
    const rows = [[], []], index = new Map();
    for (let k = 0; k < n; k++) { rows[kind[k]].push(k); index.set(words[k], k); }
    return { n, dims, hosts, words, kind, main, bare, rows: rows.map((r) => Int32Array.from(r)), index };
  }
  /** sem-pairs.txt -> Map(building -> [modifiers]). */
  function parsePairs(text) {
    const out = new Map();
    for (const line of String(text).split("\n")) { const p = line.trim().split(" "); if (p.length > 1) out.set(p[0], p.slice(1)); }
    return out;
  }

  /** The n rows nearest to a building's vector, nearest first; equal closeness keeps the rows' own order.
   *  Returns { rows, first, last, tiedOut }. Rows of equal closeness are a tie, and the game orders a tie in a way
   *  this file cannot follow, so a tied row may hold any place of its tie: first[k] and last[k] are the first and
   *  the last place rows[k] can hold. When the tie runs past the end of the list, last[k] is n + 1 (the row may
   *  not be listed at all) and tiedOut holds the rows of that tie that were left off. */
  function nearest(vecs, dims, rows, hv, off, n) {
    const m = rows.length, dots = new Int32Array(m), order = new Int32Array(m);
    for (let k = 0; k < m; k++) {
      let s = 0; const o = rows[k] * dims;
      for (let j = 0; j < dims; j++) s += vecs[o + j] * hv[off + j];
      dots[k] = s; order[k] = k;
    }
    order.sort((a, b) => (dots[b] - dots[a]) || (a - b));
    const take = Math.min(n, m), out = { rows: new Int32Array(take), first: new Int32Array(take), last: new Int32Array(take), tiedOut: [] };
    for (let k = 0; k < take;) {
      let e = k + 1;
      while (e < m && dots[order[e]] === dots[order[k]]) e++;      // places k + 1 to e share one closeness
      for (let j = k; j < e; j++) {
        if (j < take) { out.rows[j] = rows[order[j]]; out.first[j] = k + 1; out.last[j] = e > take ? take + 1 : e; }
        else out.tiedOut.push(rows[order[j]]);
      }
      if (e > take) out.tiedFrom = k + 1;
      k = e;
    }
    return out;
  }
  const hasVector = (hv, off, dims) => { for (let j = 0; j < dims; j++) if (hv[off + j]) return true; return false; };

  /**
   * Every modifier that gives a building a semantic bonus.
   *   M      from parseMods
   *   pairs  from parsePairs (or null)
   *   host   the building's word
   *   hv     the building's two vectors, main then bare (Int8Array of 2 x dims), or null when it has none
   * Returns Map(modifier word -> { fraction, low, high, via, place, kind }):
   *   fraction  the share of +50% this file works out (1 is all of it)
   *   low, high the least and the most the game can give: they differ from fraction only for a word that is tied
   *             with others on a list, and by much only when the tie is for the last place
   *   via       "pair" (a named pair), "main" or "bare" (the list that gives the share), place on that list
   *   kind      0 adjective, 1 verb
   */
  function pairing(M, pairs, host, hv) {
    const out = new Map();
    const note = (row, word, fraction, low, high, via, place) => {
      let e = out.get(word);
      if (!e) { e = { fraction: 0, low: 0, high: 0, via: "", place: 0, kind: row < 0 ? -1 : M.kind[row] }; out.set(word, e); }
      if (fraction > e.fraction) { e.fraction = fraction; e.via = via; e.place = place; }
      if (low > e.low) e.low = low;
      if (high > e.high) e.high = high;
    };
    if (hv) for (const [via, vecs, off, n] of [["main", M.main, 0, TOP], ["bare", M.bare, M.dims, BARE_TOP]]) {
      if (!hasVector(hv, off, M.dims)) continue;
      for (let kind = 0; kind < 2; kind++) {
        const near = nearest(vecs, M.dims, M.rows[kind], hv, off, n), len = near.rows.length;
        for (let k = 0; k < len; k++) note(near.rows[k], M.words[near.rows[k]], fractionOf(k + 1, n), near.last[k] > len ? 0 : fractionOf(near.last[k], n), fractionOf(near.first[k], n), via, k + 1);
        for (const row of near.tiedOut) note(row, M.words[row], 0, 0, fractionOf(near.tiedFrom, n), via, 0);
      }
    }
    for (const w of (pairs && pairs.get(host)) || []) { const row = M.index.has(w) ? M.index.get(w) : -1; note(row, w, 1, 1, 1, "pair", 0); }
    return out;
  }

  /** For a word list (engine db): each building's row in sem-hosts.bin, -1 for a modifier. */
  function hostRows(db) {
    if (db.semRow) return db.semRow;
    const rows = new Int32Array(db.n); let k = 0;
    for (let i = 0; i < db.n; i++) rows[i] = db.kind[i] < 2 ? k++ : -1;
    db.semRow = rows; db.semHosts = k;
    return rows;
  }

  /**
   * Fetches the data for a page. base is the data folder's address ending in "/", version goes on the addresses.
   * The modifiers and the named pairs are one download each. A building's vectors are 128 bytes of a 15 MB file:
   * they are asked for as a byte range, and a server that sends the whole file instead is kept in memory.
   */
  function loader(base, version, fetchFn) {
    const get = fetchFn || ((u, o) => fetch(u, o)), v = version ? "?v=" + encodeURIComponent(version) : "";
    let ready = null, whole = null, known = false, gate = Promise.resolve();
    const st = { M: null, pairs: null };
    const vecs = new Map();
    function load() {
      if (!ready) ready = Promise.all([
        get(base + "sem-mods.bin" + v).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.arrayBuffer(); }),
        get(base + "sem-pairs.txt" + v).then((r) => { if (!r.ok) throw new Error("HTTP " + r.status); return r.text(); }),
      ]).then(([b, t]) => { st.M = parseMods(b); st.pairs = parsePairs(t); return st; }).catch((e) => { ready = null; throw e; });
      return ready;
    }
    async function fetchVec(row) {
      const W = 2 * st.M.dims, a = row * W, url = base + "sem-hosts.bin" + v;
      let r = await get(url, { headers: { Range: "bytes=" + a + "-" + (a + W - 1) } });
      if (r.status === 206) {
        let part = null;
        try { part = new Int8Array(await r.arrayBuffer()); } catch (e) { part = null; }
        if (part && part.length === W) return part;
        r = await get(url);      // a part that cannot be used (a host that compresses the file, say): take the whole file instead
      }
      if (!r.ok || r.status === 206) throw new Error("HTTP " + r.status);
      const all = new Int8Array(await r.arrayBuffer());      // the server sent the whole file: keep it
      if (all.length !== st.M.hosts * W) throw new Error("sem-hosts.bin does not match sem-mods.bin");
      whole = all;
      return whole.subarray(a, a + W);
    }
    /** The two vectors of the building at a row of sem-hosts.bin. */
    function vec(row) {
      return load().then(() => {
        const W = 2 * st.M.dims, cut = () => whole.subarray(row * W, row * W + W);
        if (row < 0 || row >= st.M.hosts) throw new Error("no such building row");
        if (whole) return cut();
        if (vecs.has(row)) return vecs.get(row);
        // Until one answer has shown whether this server sends ranges, requests go one at a time, so that a server
        // that sends the whole file is asked for it once.
        const ask = () => (whole ? cut() : fetchVec(row).then((b) => { known = true; return b; }));
        const p = known ? ask() : (gate = gate.then(ask, ask));
        vecs.set(row, p); p.catch(() => vecs.delete(row));
        return p;
      });
    }
    return { load, vec, get data() { return st.M ? st : null; } };
  }

  const api = { TOP, FULL, BARE_TOP, MIN_FRACTION, PER_MOD, KINDS, fractionOf, percentOf, parseMods, parsePairs, nearest, pairing, hostRows, loader };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BabbleSemantic = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
