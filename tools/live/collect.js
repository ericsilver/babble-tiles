// node tools/live/collect.js [seconds between looks] [max frames]
// Photographs the game window while someone plays and keeps one picture per distinct rack, so the reader
// can be tested on real tiles. Reads the screen only. Pictures go to build/live/frames with an index.tsv
// of what the reader made of each one (to be checked by eye; the reader's own answer is not ground truth).
"use strict";
const { execFileSync } = require("child_process"), fs = require("fs"), path = require("path");
const root = path.dirname(path.dirname(__dirname));
const R = require(path.join(root, "docs", "reader.js")), E = require(path.join(root, "docs", "engine.js"));
const { readPng } = require("./png.js");
const meta = JSON.parse(fs.readFileSync(path.join(root, "docs", "data", "meta.json"), "utf8"));
const db = E.parseWords(fs.readFileSync(path.join(root, "docs", "data", "words.txt"), "utf8"), meta);
const levelNames = db.words.filter((w, i) => db.isLevel[i]);
const every = (+process.argv[2] || 4) * 1000, max = +process.argv[3] || 150;
const dir = path.join(root, "build", "live", "frames"), tmp = path.join(root, "build", "live", "collect_tmp.png");
fs.mkdirSync(dir, { recursive: true });
const index = path.join(dir, "index.tsv");
let n = fs.existsSync(index) ? fs.readFileSync(index, "utf8").split("\n").filter(Boolean).length : 0, last = "";
function look() {
  if (n >= max) { console.log("enough frames"); process.exit(0); }
  try { execFileSync(path.join(root, "build", "live", "GrabWindow.exe"), ["TowersOfBabble", tmp], { stdio: "pipe" }); } catch (e) { return; }
  let img; try { img = readPng(tmp); } catch (e) { return; }
  const got = R.readGame(img, levelNames), letters = got.rack ? got.rack.letters : "", level = got.level && got.level.sure ? got.level.word : "";
  const sig = letters + "|" + (got.rack ? got.rack.tiles.map((t) => t.tint).join(",") : "");
  if (!letters || sig === last) return;
  last = sig;
  const name = `f${String(n).padStart(3, "0")}.png`;
  fs.copyFileSync(tmp, path.join(dir, name));
  const t = got.rack.tiles;
  fs.appendFileSync(index, [name, img.width, img.height, letters, level, got.rack.unsure, Math.min(...t.map((x) => x.score)).toFixed(2), Math.min(...t.map((x) => x.score - x.next)).toFixed(2), t.map((x) => x.tint || "-").join(""), new Date().toISOString()].join("\t") + "\n");
  n++;
}
look(); setInterval(look, every);
