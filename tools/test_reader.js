// Runs docs/reader.js on the pictures written by tools/make_reader_cases.py.
//   python tools/make_reader_cases.py && node tools/make_reader_glyphs.js && python tools/make_reader_templates.py
//   node tools/test_reader.js [-v]
//
// A  the shipped letter shapes on pictures of the game (store screenshots and frames of the running game) and
//    their resized, windowed and recompressed variants
// B  held out: a screenshot is read with shapes that never saw it (font shapes plus the other screenshots' tiles)
// C  made-up racks holding all 26 letters and ?, drawn in six bold fonts
// B also reads every screenshot with the font-drawn shapes alone, which never saw any game tile.
"use strict";
const fs = require("fs"), path = require("path");
const root = path.dirname(__dirname);
const R = require(path.join(root, "docs", "reader.js"));
const E = require(path.join(root, "docs", "engine.js"));
const verbose = process.argv.includes("-v");
const dir = path.join(root, "build", "reader", "cases");
const meta = JSON.parse(fs.readFileSync(path.join(root, "docs", "data", "meta.json"), "utf8"));
const db = E.parseWords(fs.readFileSync(path.join(root, "docs", "data", "words.txt"), "utf8"), meta);
const levelNames = db.words.filter((w, i) => db.isLevel[i]);
const cases = fs.readFileSync(path.join(dir, "cases.tsv"), "utf8").split("\n").filter(Boolean).map((l) => { const [name, w, h, rack, level] = l.split("\t"); return { name, w: +w, h: +h, rack, level }; });
const load = (c) => { const buf = fs.readFileSync(path.join(dir, c.name + ".rgba")); return { data: new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.length), width: c.w, height: c.h }; };
const fromGame = R.SOURCES.tile.game, fromFont = R.SOURCES.tile.font;
let failed = 0;
const say = (ok, text) => { console.log((ok ? "ok   " : "FAIL ") + text); if (!ok) failed++; };

// ---- A
{
  let rackOk = 0, rackN = 0, tilesOk = 0, tilesN = 0, nameOk = 0, nameN = 0, nameMissed = [], wrongName = [], badRack = [], ms = 0, minScore = 1, minGap = 1;
  let minLetter = 1, absentN = 0, absentWorst = 0; const absentWrong = [];
  for (const c of cases.filter((x) => !x.name.startsWith("synth_"))) {
    const img = load(c), t0 = process.hrtime.bigint();
    // CENSORABLE (an old screenshot) is a modifier in the current word list, so it is added for the decode.
    const isLevel = c.level && db.index.has(c.level) && db.isLevel[db.index.get(c.level)];
    const got = R.readGame(img, c.level && !isLevel ? levelNames.concat([c.level]) : levelNames);
    ms += Number(process.hrtime.bigint() - t0) / 1e6;
    const letters = got.rack ? got.rack.letters : "";
    rackN++; tilesN += c.rack.length;
    if (letters === c.rack) { rackOk++; tilesOk += c.rack.length; } else { badRack.push(`${c.name}: ${letters || "(none)"} for ${c.rack || "(none)"}`); for (let k = 0; k < c.rack.length; k++) if (letters.length === c.rack.length && letters[k] === c.rack[k]) tilesOk++; }
    if (got.rack) for (const t of got.rack.tiles) { minScore = Math.min(minScore, t.score); minGap = Math.min(minGap, t.score - t.next); }
    const read = got.level && got.level.sure ? got.level.word : "";
    if (c.rack && c.level) { nameN++; if (read === c.level) { nameOk++; minLetter = Math.min(minLetter, got.level.worst); } else if (!read) nameMissed.push(c.name); }
    if (read && read !== c.level) wrongName.push(`${c.name}: ${read}`);
    // The same picture against the real list alone: a name that is not a level now must be left blank, not swapped for a near one.
    if (c.level && !isLevel && got.rack) {
      const plain = R.bestWord(R.readLevelName(img, got.rack), levelNames);
      absentN++;
      if (plain && plain.sure) absentWrong.push(`${c.name}: ${plain.word} (fit ${plain.score.toFixed(2)}, worst letter ${plain.worst.toFixed(2)})`);
      else if (plain) absentWorst = Math.max(absentWorst, plain.worst);
    }
    if (verbose) console.log(`  ${c.name.padEnd(14)} rack ${(letters || "-").padEnd(15)} level ${got.level ? got.level.word + " " + got.level.score.toFixed(2) + "/" + got.level.margin.toFixed(3) + "/" + got.level.worst.toFixed(2) + (got.level.sure ? "" : " (not sure)") : "-"}`);
  }
  console.log("A. Pictures of the game (store screenshots and frames of the running game), shipped letter shapes");
  say(rackOk === rackN, `racks read exactly: ${rackOk}/${rackN}; tiles ${tilesOk}/${tilesN}` + (badRack.length ? "\n       " + badRack.join("\n       ") : ""));
  say(!wrongName.length, `wrong level names: ${wrongName.length}` + (wrongName.length ? "  " + wrongName.join(", ") : ""));
  console.log(`     level names read where a rack is showing: ${nameOk}/${nameN}` + (nameMissed.length ? `; not read (left blank) on ${nameMissed.join(", ")}` : "") + `; weakest letter in a name that was read ${minLetter.toFixed(2)}`);
  say(!absentWrong.length, `names on screen that are not levels in the current list are left blank: ${absentN - absentWrong.length}/${absentN}` + (absentWrong.length ? "\n       " + absentWrong.join("\n       ") : ` (nearest listed name's worst letter at most ${absentWorst.toFixed(2)})`));
  console.log(`     weakest tile match ${minScore.toFixed(2)}, smallest lead over the runner-up ${minGap.toFixed(2)}, ${(ms / rackN).toFixed(1)} ms per picture`);
}
// ---- B
{
  const glyphs = JSON.parse(fs.readFileSync(path.join(root, "build", "reader", "game_glyphs.json"), "utf8"));
  const font = JSON.parse(fs.readFileSync(path.join(root, "build", "reader", "font_shapes.json"), "utf8"));
  const shipped = R.shippedShapes("tile");
  console.log("B. Held out: each screenshot read with letter shapes that never saw it");
  for (const held of Object.keys(glyphs).filter((k) => glyphs[k].length > 2)) {
    const sums = {};
    // another picture of the same rack (the same moment through a browser) is left out with it
    const rackIn = (shot) => glyphs[shot].map((g) => g[0]).join("");
    for (const [shot, list] of Object.entries(glyphs)) if (shot !== held && rackIn(shot) !== rackIn(held)) for (const [ch, pix] of list) { const a = (sums[ch] = sums[ch] || { t: new Float64Array(pix.length), n: 0 }); pix.forEach((v, i) => { a.t[i] += v; }); a.n++; }
    R.setShapes("tile", Object.keys(font).map((ch) => ({ ch, raw: sums[ch] ? Array.from(sums[ch].t, (v) => v / sums[ch].n / 255) : font[ch].map((v) => v / 255) })));
    let ok = 0, n = 0, tOk = 0, tN = 0; const bad = [];
    for (const c of cases.filter((x) => x.name === held || x.name.startsWith(held + "_"))) {
      const got = R.readRack(load(c)), letters = got ? got.letters : "";
      n++; tN += c.rack.length;
      if (letters === c.rack) { ok++; tOk += c.rack.length; } else { bad.push(`${c.name}: ${letters}`); for (let k = 0; k < c.rack.length; k++) if (letters.length === c.rack.length && letters[k] === c.rack[k]) tOk++; }
    }
    const known = [...new Set(glyphs[held].map((g) => g[0]))].filter((ch) => sums[ch]).join(""), unseen = [...new Set(glyphs[held].map((g) => g[0]))].filter((ch) => !sums[ch]).join("");
    say(ok === n, `${held}: racks ${ok}/${n}, tiles ${tOk}/${tN}  (letters seen in another screenshot: ${known || "none"}; read from font shapes alone: ${unseen || "none"})` + (bad.length ? "\n       " + bad.join("\n       ") : ""));
  }
  // The font-drawn shapes on their own: none of them comes from a screenshot.
  R.setShapes("tile", Object.keys(font).map((ch) => ({ ch, raw: font[ch].map((v) => v / 255) })));
  let ok = 0, n = 0, tOk = 0, tN = 0, minScore = 1, minGap = 1; const bad = [];
  for (const c of cases.filter((x) => !x.name.startsWith("synth_"))) {
    const got = R.readRack(load(c)), letters = got ? got.letters : "";
    n++; tN += c.rack.length;
    if (letters === c.rack) { ok++; tOk += c.rack.length; } else { bad.push(`${c.name}: ${letters}`); for (let k = 0; k < c.rack.length; k++) if (letters.length === c.rack.length && letters[k] === c.rack[k]) tOk++; }
    if (got) for (const t of got.tiles) { minScore = Math.min(minScore, t.score); minGap = Math.min(minGap, t.score - t.next); }
  }
  say(ok === n, `font shapes only (${R.SOURCES.tile.fontName}): racks ${ok}/${n}, tiles ${tOk}/${tN}; weakest match ${minScore.toFixed(2)}, smallest lead ${minGap.toFixed(2)}` + (bad.length ? "\n       " + bad.join("\n       ") : ""));
  R.setShapes("tile", shipped);
}
// ---- C
{
  console.log(`C. Made-up racks with every letter. Shapes from the game: ${fromGame.toUpperCase()}; from ${R.SOURCES.tile.fontName}: ${fromFont.toUpperCase()}`);
  let fontOk = 0, fontN = 0;
  for (const c of cases.filter((x) => x.name.startsWith("synth_"))) {
    const got = R.readRack(load(c)), letters = got ? got.letters : "";
    let ok = 0, okFont = 0, nFont = 0; const miss = [];
    for (let k = 0; k < c.rack.length; k++) {
      const hit = letters.length === c.rack.length && letters[k] === c.rack[k];
      if (hit) ok++; else miss.push(c.rack[k].toUpperCase() + (letters.length === c.rack.length ? ">" + letters[k].toUpperCase() : ""));
      if (fromFont.includes(c.rack[k])) { nFont++; if (hit) okFont++; }
    }
    fontOk += okFont; fontN += nFont;
    console.log(`     ${c.name.padEnd(22)} ${ok}/${c.rack.length} tiles; font-shaped letters ${okFont}/${nFont}` + (miss.length ? "; missed " + miss.join(" ") : "") + (letters.length !== c.rack.length ? `  (found ${letters.length} tiles: ${letters})` : ""));
  }
  const arial = cases.filter((x) => x.name.startsWith("synth_arial")).every((c) => { const got = R.readRack(load(c)); return got && [...c.rack].every((ch, k) => !fromFont.includes(ch) || got.letters[k] === ch); });
  say(arial, `font-shaped letters are read on the Arial Bold racks`);
  console.log(`     across all six fonts: ${fontOk}/${fontN} of the font-shaped letters`);
}
// ---- D. The rack's own look: rows 17 slots wide, upgraded letters, and the dimmed rack (pictures from design/ref/live/more.tsv)
{
  const byName = (n) => cases.find((x) => x.name === n), have = ["live2", "live3", "live4", "live5"].every(byName);
  if (!have) console.log("D. (skipped: the later pictures of the running game are not on this machine)");
  else {
    console.log("D. Rows of 17, upgraded letters and the dimmed rack");
    const lit = R.readRack(load(byName("live2"))), dim3 = R.readRack(load(byName("live3"))), dim4 = R.readRack(load(byName("live4"))), two = R.readRack(load(byName("live5")));
    say(lit && lit.letters.length === 16 && lit.tiles.every((t) => t.row === 0) && lit.tiles[15].col === 15, `16 tiles in one row are read to the last: ${lit && lit.letters}`);
    const tints = (r) => r.tiles.filter((t) => t.tint).map((t) => t.ch + ":" + t.tint).join(" ");
    say(lit && !lit.dim && tints(lit) === "z:gold s:silver m:silver", `a lit rack shows its upgraded letters: ${lit && tints(lit)}`);
    say(dim3 && dim3.dim && dim3.letters === byName("live3").rack && !tints(dim3) && dim4 && dim4.dim && dim4.letters === byName("live4").rack && !tints(dim4),
      `a dimmed rack is read from one picture, and none of its tiles counts as upgraded: ${dim3 && dim3.letters}, ${dim4 && dim4.letters}`);
    // while a shared window is watched the page passes the rack's place from the frame before
    const g = lit && { x0: lit.x0, y0: lit.y0, size: lit.size, pitch: lit.pitch }, again = R.readRack(load(byName("live3")), g);
    say(again && again.dim && again.letters === byName("live3").rack && !tints(again), `the same with the rack's place known from an earlier frame`);
    say(two && two.letters === byName("live5").rack && two.tiles.filter((t) => t.row === 1).map((t) => t.ch + (t.tint ? ":" + t.tint : "")).join(" ") === "z:gold s:silver o" && two.tiles.filter((t) => t.row === 0).length === 17,
      `two rows: 17 in the first, and the second row read from its first slot although its first two tiles are tinted: ${two && two.letters}`);
  }
}
process.exit(failed ? 1 : 0);
