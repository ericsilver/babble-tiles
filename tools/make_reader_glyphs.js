// Letter shapes as the game draws them, cut from the reference screenshots in design/ref.
//   python tools/make_reader_cases.py && node tools/make_reader_glyphs.js
// Writes build/reader/game_glyphs.json: { "<screenshot>": [[letter, [400 ink values 0-255]], ...] },
// one entry per rack tile. tools/make_reader_templates.py averages them into docs/reader-data.js.
"use strict";
const fs = require("fs"), path = require("path");
const root = path.dirname(__dirname);
const R = require(path.join(root, "docs", "reader.js"));
const dir = path.join(root, "build", "reader", "cases");
const out = {};
for (const line of fs.readFileSync(path.join(dir, "cases.tsv"), "utf8").split("\n").filter(Boolean)) {
  const [name, w, h, rack] = line.split("\t");
  if (name.includes("_") || !rack) continue;                       // the unscaled screenshots only
  const buf = fs.readFileSync(path.join(dir, name + ".rgba"));
  const img = { data: new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.length), width: +w, height: +h };
  const got = R.readRack(img);
  if (!got || got.tiles.length !== rack.length) throw new Error(`${name}: found ${got ? got.tiles.length : 0} tiles, the rack has ${rack.length}`);
  out[name] = got.tiles.map((t, k) => [rack[k], Array.from(R.glyphInSquare(img, t.x, t.y, t.size).raw, (v) => Math.round(v * 255))]);
}
fs.writeFileSync(path.join(root, "build", "reader", "game_glyphs.json"), JSON.stringify(out));
console.log(Object.entries(out).map(([k, v]) => `${k}: ${v.map((g) => g[0]).join("")}`).join("\n"));
