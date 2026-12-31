// node tools/live/read_png.js <picture.png> [...]   prints what docs/reader.js reads from each picture
"use strict";
const path = require("path"), fs = require("fs");
const root = path.dirname(path.dirname(__dirname));
const R = require(path.join(root, "docs", "reader.js")), E = require(path.join(root, "docs", "engine.js"));
const { readPng } = require("./png.js");
const meta = JSON.parse(fs.readFileSync(path.join(root, "docs", "data", "meta.json"), "utf8"));
const db = E.parseWords(fs.readFileSync(path.join(root, "docs", "data", "words.txt"), "utf8"), meta);
const levelNames = db.words.filter((w, i) => db.isLevel[i]);
for (const f of process.argv.slice(2)) {
  const img = readPng(f), t0 = Date.now(), got = R.readGame(img, levelNames), ms = Date.now() - t0;
  console.log(path.basename(f), img.width + "x" + img.height, ms + " ms");
  console.log("  rack :", got.rack ? got.rack.letters + "  size " + got.rack.size + " pitch " + got.rack.pitch + (got.rack.unsure ? " UNSURE" : "") : "(none)");
  if (got.rack) console.log("  tiles:", got.rack.tiles.map((t) => `${t.ch}@${t.x},${t.y} ${t.score.toFixed(2)}/${t.next.toFixed(2)}${t.cream ? "" : "*"}`).join("  "));
  console.log("  level:", got.level ? `${got.level.word} fit ${got.level.score.toFixed(2)} margin ${got.level.margin.toFixed(3)} worst ${got.level.worst.toFixed(2)} sure=${got.level.sure}` : "(none)");
}
