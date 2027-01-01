// Checks the Semantic Bonus look-up (docs/semantic.js with docs/data/sem-*).
//   node tools/test_semantic.js [--game "<...>\Towers of Babble"] [--sample 400]
// The site's own files are always checked. Where tools\extract\extract.ps1 has run, the shares the game's own code
// gives (SemanticBuffs.Fraction, run offline by SimDump for a sample of buildings) are compared with the site's.
// With the game installed, the pairings of another sample are also worked out a second way, straight from the game's
// resources.assets, and the pairs the game has recorded in this computer's save file, if any, must come out as pairs.
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const root = path.dirname(__dirname), data = path.join(root, "docs", "data");
const E = require(path.join(root, "docs", "engine.js")), SEM = require(path.join(root, "docs", "semantic.js"));
const arg = (name, dflt) => { const k = process.argv.indexOf(name); return k > 0 ? process.argv[k + 1] : dflt; };
let failed = 0;
const say = (ok, text) => { console.log((ok ? "ok   " : "FAIL ") + text); if (!ok) failed++; };

const meta = JSON.parse(fs.readFileSync(path.join(data, "meta.json"), "utf8"));
const db = E.parseWords(fs.readFileSync(path.join(data, "words.txt"), "utf8"), meta);
const modsFile = fs.readFileSync(path.join(data, "sem-mods.bin")), hostsFile = fs.readFileSync(path.join(data, "sem-hosts.bin"));
const M = SEM.parseMods(modsFile.buffer.slice(modsFile.byteOffset, modsFile.byteOffset + modsFile.length));
const pairs = SEM.parsePairs(fs.readFileSync(path.join(data, "sem-pairs.txt"), "utf8"));
const rows = SEM.hostRows(db), W = 2 * M.dims;
const hostVec = (word) => { const i = db.index.get(word); if (i === undefined || rows[i] < 0) return null; return new Int8Array(hostsFile.buffer, hostsFile.byteOffset + rows[i] * W, W); };
const pairingOf = (word) => SEM.pairing(M, pairs, word, hostVec(word));

// ---- the site's own files
say(M.hosts === db.semHosts && hostsFile.length === db.semHosts * W, `sem-hosts.bin holds ${db.semHosts.toLocaleString("en-US")} buildings of ${W} bytes, one for each tower and harvester of words.txt`);
say(M.n === M.rows[0].length + M.rows[1].length && M.n > 5000, `sem-mods.bin holds ${M.n.toLocaleString("en-US")} eligible modifiers: ${M.rows[0].length.toLocaleString("en-US")} adjectives and ${M.rows[1].length.toLocaleString("en-US")} verbs`);
{
  let bad = 0, off = 0;
  for (let k = 0; k < M.n; k++) { const i = db.index.get(M.words[k]); if (i === undefined || db.kind[i] < 2) off++; else if ((db.kind[i] === 3 ? 1 : 0) !== M.kind[k]) bad++; }
  say(bad === 0, `every eligible modifier has the kind words.txt gives it (${off} cannot be attached: too short to spell, or cursed)`);
  let n = 0, unknown = 0;
  for (const [h, ms] of pairs) { const i = db.index.get(h); if (i === undefined || db.kind[i] > 1) unknown++; for (const m of ms) { n++; const j = db.index.get(m); if (j === undefined || db.kind[j] < 2) unknown++; } }
  say(unknown === 0 && n > 1000, `sem-pairs.txt names ${n.toLocaleString("en-US")} pairs, each a building and a modifier of words.txt`);
}
say([1, 50, 51, 100, 150, 151, 0].map((r) => SEM.fractionOf(r, 150).toFixed(3)).join(" ") === "1.000 1.000 0.996 0.800 0.600 0.000 0.000" && SEM.fractionOf(50, 50) === 1 && SEM.fractionOf(51, 50) === 0,
  "a share is all of the bonus to place 50, falls to 0.6 at place 150, and is nothing past the list");
{
  // The game's own example (its Semantic Bonuses help text): the mod SAVORY on the building SOUP.
  const p = pairingOf("soup"), e = p.get("savory");
  say(!!e && SEM.percentOf(e.fraction) === 50, `the game's own example: SAVORY on SOUP gives +${e ? SEM.percentOf(e.fraction) : 0}% (place ${e ? e.place : "-"} of its ${e ? e.via : ""} list)`);
  const n = [...p.values()].filter((x) => x.fraction > 0).length, full = [...p.values()].filter((x) => x.fraction === 1).length;
  say(n >= 300 && n <= 450 && full >= 100, `SOUP pairs with ${n} modifiers, ${full} of them at the full +50%`);
  const named = pairs.get("soup") || [];
  say(named.length > 0 && named.every((m) => p.get(m) && p.get(m).fraction === 1), `its ${named.length} named pairs all give the full bonus: ${named.slice(0, 6).join(", ")}`);
  say(pairingOf("zzzz").size === 0 && SEM.pairing(M, pairs, "soup", null).size === named.length, "a building with no vector pairs only by name");
}

// ---- the game's own code: SemanticBuffs.Fraction run offline by tools/extract/SimDump.cs for a sample of buildings
{
  const file = path.join(root, "build", "check", "sem_fraction.tsv");
  if (!fs.existsSync(file)) console.log("     (no build/check/sem_fraction.tsv: run tools\\extract\\extract.ps1 to compare with the game's own code)");
  else {
    let hosts = 0, same = 0, within = 0, wrong = 0, entries = 0, edge = 0, other = 0; const bad = [];
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      if (!line || line[0] === "#") continue;
      const p = line.split("\t"), h = p[0], game = new Map(p.slice(1).filter(Boolean).map((x) => { const k = x.indexOf("="); return [x.slice(0, k), +x.slice(k + 1)]; }));
      const mine = pairingOf(h); hosts++;
      for (const w of new Set([...game.keys(), ...mine.keys()])) {
        const i = db.index.get(w);
        if ((i === undefined || db.kind[i] < 2) && !M.index.has(w)) continue;      // a named pair with a word the site does not list as a modifier
        const g = game.get(w) || 0, e = mine.get(w) || { fraction: 0, low: 0, high: 0 };
        entries++;
        if (e.low === 0 && e.high > 0) { edge++; if (Math.abs(g - e.fraction) > 1e-6) other++; }
        if (Math.abs(g - e.fraction) < 1e-6) same++;
        else if (g >= e.low - 1e-6 && g <= e.high + 1e-6) within++;
        else { wrong++; if (bad.length < 5) bad.push(`${h}+${w}: game ${g.toFixed(3)}, site ${e.fraction.toFixed(3)} (${e.low.toFixed(3)} to ${e.high.toFixed(3)})`); }
      }
    }
    say(wrong === 0 && hosts > 100, `the game's own SemanticBuffs.Fraction, run offline for ${hosts} buildings: ${same.toLocaleString("en-US")} of ${entries.toLocaleString("en-US")} shares the same, and ${within.toLocaleString("en-US")} tied with another modifier and inside the range given for the tie` +
      (bad.length ? "\n     " + bad.join("\n     ") : ""));
    console.log(`     (${edge} of those are tied for a last place; run under .NET the game's code put ${other} of them on the other side of the cut from this site. The game runs under Unity's Mono, which may order a tie another way.)`);
  }
}
// ---- fetching: a building's vectors as a byte range, on servers that send ranges and on servers that do not
async function fetching() {
  const files = { "sem-mods.bin": modsFile, "sem-pairs.txt": fs.readFileSync(path.join(data, "sem-pairs.txt")), "sem-hosts.bin": hostsFile };
  const slice = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
  /** A stand-in for fetch. kind: "ranges" answers a Range with 206, "whole" ignores it, "badpart" answers 206 with a body of the wrong length. */
  const server = (kind, log) => async (url, opts) => {
    const name = url.replace(/^.*\//, "").replace(/\?.*$/, ""), file = files[name], range = opts && opts.headers && opts.headers.Range;
    log.push(name + (range ? " range" : ""));
    if (log.fail && name === "sem-hosts.bin") { log.fail--; throw new Error("network"); }
    const body = (b, status) => ({ status, ok: status >= 200 && status < 300, arrayBuffer: async () => slice(b), text: async () => b.toString("utf8") });
    if (range && kind !== "whole") { const m = /bytes=(\d+)-(\d+)/.exec(range); return body(kind === "badpart" ? file.subarray(+m[1], +m[2] + 40) : file.subarray(+m[1], +m[2] + 1), 206); }
    return body(file, 200);
  };
  const want = (row) => Buffer.from(hostsFile.subarray(row * W, row * W + W)).toString("hex"), got = (v) => Buffer.from(v.buffer, v.byteOffset, v.length).toString("hex");
  const rowsAsked = [5, 77777, 118000, 5, 42];
  for (const [kind, expectHosts] of [["ranges", 4], ["whole", 1], ["badpart", 2]]) {
    const log = [], ld = SEM.loader("data/", "9", server(kind, log));
    const vs = await Promise.all(rowsAsked.map((r) => ld.vec(r)));
    const n = log.filter((x) => x.startsWith("sem-hosts.bin")).length;
    say(vs.every((v, k) => got(v) === want(rowsAsked[k])) && n === expectHosts, `a server that ${kind === "ranges" ? "sends ranges" : kind === "whole" ? "sends the whole file whatever is asked" : "sends a part that cannot be used"}: five buildings asked at once come back right, with ${n} request${n === 1 ? "" : "s"} for sem-hosts.bin`);
  }
  for (const kind of ["ranges", "whole"]) {
    const log = []; log.fail = 1;
    const ld = SEM.loader("data/", "9", server(kind, log));
    const first = await Promise.allSettled([ld.vec(5), ld.vec(6), ld.vec(7)]), failed = first.filter((x) => x.status === "rejected").length;
    const again = await ld.vec(5), whole = log.filter((x) => x === "sem-hosts.bin").length;
    say(failed === 1 && got(again) === want(5) && whole === 0, kind === "ranges" ? "a request that fails on a server that sends ranges fails for that building alone, is not made up for by a request for the whole file, and works when asked again" : "a request that fails on a server that sends whole files fails for that building alone, and the next one brings the file");
  }
}
// ---- the same thing worked out straight from the game's files
function findGame() {
  const g = arg("--game", "");
  if (g) return g;
  for (const lib of ["C:\\Program Files (x86)\\Steam", "D:\\SteamLibrary", "E:\\SteamLibrary"]) { const p = path.join(lib, "steamapps", "common", "Towers of Babble"); if (fs.existsSync(p)) return p; }
  return "";
}
function textAsset(res, name, ok) {
  const key = Buffer.concat([Buffer.alloc(4), Buffer.from(name, "ascii"), Buffer.alloc((4 - (name.length % 4)) % 4)]);
  key.writeInt32LE(name.length, 0);
  for (let pos = 0; ;) {
    const i = res.indexOf(key, pos);
    if (i < 0) return null;
    pos = i + 1;
    const at = i + key.length, n = res.readInt32LE(at);
    if (n > 0 && at + 4 + n <= res.length && ok(res.subarray(at + 4, at + 12))) return res.subarray(at + 4, at + 4 + n);
  }
}
/** The game's VectorSet.Load. */
function vectorSet(blob) {
  const count = blob.readInt32LE(4), dims = blob.readInt32LE(8), words = new Array(count), flags = new Uint8Array(count), q = new Int8Array(count * dims), index = new Map();
  let pos = 12;
  for (let k = 0; k < count; k++) {
    const n = blob[pos]; words[k] = blob.toString("utf8", pos + 1, pos + 1 + n); pos += 1 + n;
    flags[k] = blob[pos++];
    for (let j = 0; j < dims; j++) q[k * dims + j] = blob.readInt8(pos + j);
    pos += dims; index.set(words[k], k);
  }
  return { count, dims, words, flags, q, index };
}
const game = findGame();
if (!game) console.log("     (the game is not installed here: the comparison with its own files was skipped)");
else {
  const dataDir = path.join(game, "TowersOfBabble_Data"), sa = path.join(dataDir, "StreamingAssets");
  const black = new Set(fs.readFileSync(path.join(sa, "blacklist.txt"), "utf8").split(/\r?\n/).map((l) => l.trim()).filter((l) => l && l[0] !== "#").map((l) => l.toLowerCase()));
  const kind = new Map();
  for (const u of JSON.parse(fs.readFileSync(path.join(sa, "units.json"), "utf8")).units) { const w = (u.word || "").toLowerCase(); if (w && !black.has(w)) kind.set(w, u.kind); }
  const res = fs.readFileSync(path.join(dataDir, "resources.assets"));
  const isSSV = (b) => b.toString("latin1", 0, 3) === "SSV";
  const mainSet = vectorSet(textAsset(res, "semantic_vectors", isSSV)), bareSet = vectorSet(textAsset(res, "semantic_vectors_bare", isSSV));
  const named = new Map();
  for (const line of textAsset(res, "semantic_pairs", () => true).toString("utf8").split("\n")) { const t = line.indexOf("\t"); if (t > 0) named.set(line.slice(0, t), new Set(line.slice(t + 1).trim().split(" "))); }
  // SemanticBuffs.ModRows with BuildWin's eligibility test
  const modRows = (vs) => { const r = { MODIFIER_QUALITY: [], MODIFIER_ACTION: [] }; for (let k = 0; k < vs.count; k++) { const kd = kind.get(vs.words[k]); if (r[kd] && (vs.flags[k] & 1)) r[kd].push(k); } return r; };
  const mainRows = modRows(mainSet), bareRows = modRows(bareSet), f = Math.fround;
  /** Host.q / Host.a and Host.bq / Host.ba: Map(modifier -> place), for one kind. */
  function win(vs, rowsOf, host, n, exact) {
    const h = vs.index.get(host); if (h === undefined) return null;
    const sims = new Float32Array(vs.count), d = vs.dims;
    if (exact) for (const r of rowsOf) { let s = 0; for (let j = 0; j < d; j++) s += vs.q[r * d + j] * vs.q[h * d + j]; sims[r] = f(f(s) / f(16129)); }      // SimsToWordRows
    else {                                                                                                                                      // SimsToWord, in single precision
      const axis = new Float32Array(d); for (let j = 0; j < d; j++) axis[j] = f(f(vs.q[h * d + j]) / f(127));
      for (const r of rowsOf) { let s = f(0); for (let j = 0; j < d; j++) s = f(s + f(f(vs.q[r * d + j]) * axis[j])); sims[r] = f(s / f(127)); }
    }
    const order = rowsOf.slice().sort((a, b) => (sims[b] - sims[a]) || (a - b)), rank = new Map();
    for (let k = 0; k < Math.min(n, order.length); k++) rank.set(vs.words[order[k]], k + 1);
    return rank;
  }
  /** SemanticBuffs.Fraction for every modifier of one building: Map(modifier -> share). */
  function reference(host) {
    const out = new Map(), put = (w, x) => { if (x > (out.get(w) || 0)) out.set(w, x); };
    for (const kd of ["MODIFIER_QUALITY", "MODIFIER_ACTION"]) {
      const a = win(mainSet, mainRows[kd], host, 150, false), b = win(bareSet, bareRows[kd], host, 50, true);
      if (a) for (const [w, r] of a) put(w, SEM.fractionOf(r, 150));
      if (b) for (const [w, r] of b) put(w, SEM.fractionOf(r, 50));
    }
    for (const w of named.get(host) || []) put(w, 1);
    return out;
  }
  const sample = +arg("--sample", 400), hosts = db.words.filter((w, i) => db.kind[i] < 2);
  let seed = 12345; const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
  const picks = ["soup", "artillery", "chicken", "bor", "axon"].concat(Array.from({ length: sample }, () => hosts[Math.floor(rnd() * hosts.length)]));
  let same = 0, within = 0, wrong = 0, edge = 0, entries = 0; const bad = [];
  for (const h of picks) {
    const ref = reference(h), mine = pairingOf(h);
    for (const w of new Set([...ref.keys(), ...mine.keys()])) {
      const i = db.index.get(w); if (i === undefined || db.kind[i] < 2) { if (!M.index.has(w)) continue; }      // a named pair with a word the site does not list
      const r = ref.get(w) || 0, e = mine.get(w) || { fraction: 0, low: 0, high: 0 };
      entries++;
      if (e.low === 0 && e.high > 0) edge++;
      if (Math.abs(r - e.fraction) < 1e-9) same++;
      else if (r >= e.low - 1e-9 && r <= e.high + 1e-9) within++;
      else { wrong++; if (bad.length < 5) bad.push(`${h}+${w}: game ${r.toFixed(3)}, site ${e.fraction.toFixed(3)} (${e.low.toFixed(3)} to ${e.high.toFixed(3)})`); }
    }
  }
  say(wrong === 0, `${picks.length} buildings worked out from the game's own files: ${same.toLocaleString("en-US")} of ${entries.toLocaleString("en-US")} pairings the same, and ${within.toLocaleString("en-US")} tied with another modifier and inside the range given for the tie; ${edge} are tied for a last place, where the game may give the bonus or not` + (bad.length ? "\n     " + bad.join("\n     ") : ""));

  // ---- pairs the game itself has recorded for this player (SemanticLog)
  const save = path.join(os.homedir(), "AppData", "LocalLow", "EHG", "TowersOfBabble", "save.json");
  let known = "";
  try { const j = JSON.parse(fs.readFileSync(save, "utf8")); known = String(j.values[j.keys.indexOf("sns_semantic_known_v1")] || ""); } catch (e) { known = ""; }
  if (!known) console.log("     (no recorded pairs in a save file on this computer: that check was skipped)");
  else {
    let n = 0, hit = 0; const miss = [];
    for (const part of known.split("|")) {
      const eq = part.indexOf("="); if (eq <= 0) continue;
      const h = part.slice(0, eq).toLowerCase();
      for (const m of part.slice(eq + 1).split(",").filter(Boolean)) { n++; const e = pairingOf(h).get(m.toLowerCase()); if (e && e.high > 0) hit++; else miss.push(h + "+" + m); }
    }
    say(n > 0 && hit === n, `the ${n} pairs the game has recorded in this computer's save all come out as bonus pairs` + (miss.length ? ": not " + miss.join(", ") : ""));
  }
}
fetching().catch((e) => say(false, "the fetching checks threw: " + e.message)).then(() => {
  console.log(failed ? `${failed} FAILED` : "all semantic checks passed");
  process.exit(failed ? 1 : 0);
});
