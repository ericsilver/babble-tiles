/* Babbletiles screenshot reader: finds the letter rack and the level name in a picture of the game
 * and reads them. Pixel arithmetic only: no DOM and no network, so a picture never leaves the page.
 * Runs in the browser (window.BabbleReader) and in Node (module.exports) for tools/test_reader.js.
 *
 * What it looks for, as the game draws it:
 *   rack    a row of equal cream squares near the bottom of the screen, each with one dark capital
 *           letter and a small point value in its lower right corner; empty slots are flat gray
 *   level   the orange name at the top left of the screen
 * A letter's bounding box is stretched to 20 x 20 and compared with the shapes in reader-data.js;
 * the letter I, which stretches to a solid block, is recognised by its narrow box. */
(function (root) {
  "use strict";
  const NODE = typeof module !== "undefined" && module.exports;
  const DATA = NODE ? require("./reader-data.js") : root.BR_READER_DATA;
  const G = DATA.grid, GG = G * G;

  function loadSet(set) {
    const bin = typeof atob === "function" ? atob(set.pix) : Buffer.from(set.pix, "base64").toString("binary");
    const out = [];
    for (let k = 0; k < set.chars.length; k++) {
      const v = new Float32Array(GG);
      for (let i = 0; i < GG; i++) v[i] = bin.charCodeAt(k * GG + i) / 255;
      out.push({ ch: set.chars[k], v: unit(v) });
    }
    return out;
  }
  /** Subtract the mean and scale to length 1, so a dot product is a correlation. */
  function unit(v) {
    let mean = 0;
    for (let i = 0; i < v.length; i++) mean += v[i];
    mean /= v.length;
    let norm = 0;
    for (let i = 0; i < v.length; i++) { v[i] -= mean; norm += v[i] * v[i]; }
    norm = Math.sqrt(norm) || 1;
    for (let i = 0; i < v.length; i++) v[i] /= norm;
    return v;
  }
  const SETS = { tile: loadSet(DATA.sets.tile), title: loadSet(DATA.sets.title) };

  /** Connected groups of set cells in a w x h mask (8 neighbours). The mask is cleared as it is read. */
  function components(mask, w, h, minArea) {
    const out = [], stack = new Int32Array(w * h);
    for (let start = 0; start < w * h; start++) {
      if (!mask[start]) continue;
      let top = 0, area = 0, x0 = w, x1 = -1, y0 = h, y1 = -1;
      stack[top++] = start; mask[start] = 0;
      while (top) {
        const p = stack[--top], x = p % w, y = (p - x) / w;
        area++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (mask[q]) { mask[q] = 0; stack[top++] = q; }
          }
        }
      }
      if (area >= minArea) out.push({ x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1, area });
    }
    return out;
  }

  /** A bw x bh picture of ink (0..1) stretched to G x G by area averaging. */
  function fitVector(ink, bw, bh) {
    const v = new Float32Array(GG);
    for (let dy = 0; dy < G; dy++) {
      const sy0 = (dy * bh) / G, sy1 = ((dy + 1) * bh) / G;
      for (let dx = 0; dx < G; dx++) {
        const sx0 = (dx * bw) / G, sx1 = ((dx + 1) * bw) / G;
        let sum = 0, wsum = 0;
        for (let y = Math.floor(sy0); y < Math.ceil(sy1) && y < bh; y++) {
          const wy = Math.min(sy1, y + 1) - Math.max(sy0, y);
          for (let x = Math.floor(sx0); x < Math.ceil(sx1) && x < bw; x++) {
            const wx = Math.min(sx1, x + 1) - Math.max(sx0, x);
            sum += ink[y * bw + x] * wx * wy; wsum += wx * wy;
          }
        }
        v[dy * G + dx] = wsum ? sum / wsum : 0;
      }
    }
    return v;
  }
  const NARROW = 0.42;   // a capital I is about a quarter as wide as it is tall; the next narrowest letter is J at about 0.6
  /** Every letter of a set scored against a letter picture of the given width / height, best first. */
  function scores(v, set, aspect) {
    const out = [], thin = aspect < NARROW;
    for (const t of set) {
      let d = 0;
      if (t.ch === "i") d = thin ? 0.99 : -1;
      else if (thin) d = -1;
      else for (let i = 0; i < GG; i++) d += v[i] * t.v[i];
      out.push({ ch: t.ch, score: d });
    }
    out.sort((a, b) => b.score - a.score);
    return out;
  }

  const lumaAt = (d, p) => 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2];
  /** The game's tile face: light, warm and more red than green. Map greens and the gray bar fail it. */
  const isCream = (r, g, b) => r > 165 && g > 150 && b > 95 && b < 215 && r - b >= 36 && g - b >= 26 && r - g >= 1 && r - g <= 36;

  /** The same face while the game dims the rack (the pointer is over a building on the map, or a menu is open):
   *  lighter, and only a little warm. The bar's gray has no warmth at all; sand on the map is brighter. */
  const isDim = (r, g, b) => r >= 194 && r <= 227 && b >= 174 && b <= 209 && r - b >= 9 && r - b <= 29 && g - b >= 7 && g - b <= 25 && r - g >= -3 && r - g <= 11;

  /** The bar the rack sits on, the gaps between tiles and the tiles' shadows: light and nearly without colour.
   *  A recompressed picture smears a little of a tile's cream into the gap beside it, so "nearly": cream
   *  itself is 63 from its strongest channel to its weakest, sand on the map 40 or more. */
  const isBarGray = (r, g, b) => { const lo = Math.min(r, g, b); return lo >= 140 && Math.max(r, g, b) - lo <= 26; };

  /**
   * The dark letter inside one square of the picture, or null when the square holds no letter.
   * Returns { v (unit vector), x, y, w, h (letter box in picture pixels), face (brightness of the square),
   * rgb (colour of the face) }.
   */
  function glyphInSquare(img, sx, sy, size) {
    const W = img.width, H = img.height, d = img.data;
    const inset = Math.max(1, Math.round(size * 0.09));
    const x0 = Math.max(0, Math.round(sx) + inset), y0 = Math.max(0, Math.round(sy) + inset);
    const x1 = Math.min(W, Math.round(sx + size) - inset), y1 = Math.min(H, Math.round(sy + size) - inset);
    const w = x1 - x0, h = y1 - y0;
    if (w < 8 || h < 8) return null;
    const lum = new Float32Array(w * h), hist = new Int32Array(256);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const l = lumaAt(d, ((y0 + y) * W + x0 + x) * 4);
      lum[y * w + x] = l; hist[l | 0]++;
    }
    // The face is most of the square, so its brightness is the median.
    let acc = 0, face = 0;
    for (let k = 0; k < 256; k++) { acc += hist[k]; if (acc * 2 >= w * h) { face = k; break; } }
    if (face < 110) return null;
    const thr = face * 0.6, mask = new Uint8Array(w * h);
    let dark = 255;
    for (let i = 0; i < w * h; i++) if (lum[i] < thr) { mask[i] = 1; if (lum[i] < dark) dark = lum[i]; }
    const comps = components(mask, w, h, Math.max(4, Math.round(size * size * 0.004)));
    if (!comps.length) return null;
    // The letter is the tallest dark shape; the point value in the corner is much smaller.
    let main = comps[0];
    for (const c of comps) if (c.h > main.h || (c.h === main.h && c.area > main.area)) main = c;
    if (main.h < size * 0.24 || main.h > size * 0.8 || main.w > size * 0.84) return null;
    const cx = (main.x0 + main.x1 + 1) / 2 + inset, cy = (main.y0 + main.y1 + 1) / 2 + inset;
    if (Math.abs(cx - size / 2) > size * 0.2 || Math.abs(cy - size / 2) > size * 0.2) return null;
    // A question mark is two shapes: take in a small one sitting directly under the main one.
    let bx0 = main.x0, bx1 = main.x1, by0 = main.y0, by1 = main.y1;
    for (const c of comps) {
      if (c === main || c.h > main.h * 0.4) continue;
      const mid = (c.x0 + c.x1) / 2;
      if (mid > main.x0 + main.w * 0.2 && mid < main.x1 - main.w * 0.2 && c.y0 > main.y1 && c.y0 - main.y1 < main.h * 0.35) { by1 = Math.max(by1, c.y1); bx0 = Math.min(bx0, c.x0); bx1 = Math.max(bx1, c.x1); }
    }
    const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1, ink = new Float32Array(bw * bh), span = Math.max(20, face - dark);
    for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
      const v = (face - lum[(by0 + y) * w + bx0 + x]) / span;
      ink[y * bw + x] = v < 0 ? 0 : v > 1 ? 1 : v;
    }
    // The colour of the face: the mean of the pixels near the median brightness.
    let fr = 0, fg = 0, fb = 0, fn = 0;
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
      if (Math.abs(lum[y * w + x] - face) > 10) continue;
      const p = ((y0 + y) * W + x0 + x) * 4;
      fr += d[p]; fg += d[p + 1]; fb += d[p + 2]; fn++;
    }
    const rgb = fn ? [Math.round(fr / fn), Math.round(fg / fn), Math.round(fb / fn)] : [face, face, face];
    const raw = fitVector(ink, bw, bh);
    return { v: unit(raw.slice()), raw, x: x0 + bx0, y: y0 + by0, w: bw, h: bh, face, rgb };
  }

  /** The exact box of a cream square that the coarse search placed to within a step. */
  function refineSquare(img, x0, y0, w, h, slack, isFace) {
    const W = img.width, H = img.height, d = img.data;
    const creamAt = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H) return false; const p = (y * W + x) * 4; return (isFace || isCream)(d[p], d[p + 1], d[p + 2]); };
    // An edge is where at least half of the line across the square turns cream.
    const rowShare = (y, xa, xb) => { let n = 0, c = 0; for (let x = xa; x < xb; x++) { n++; if (creamAt(x, y)) c++; } return n ? c / n : 0; };
    const colShare = (x, ya, yb) => { let n = 0, c = 0; for (let y = ya; y < yb; y++) { n++; if (creamAt(x, y)) c++; } return n ? c / n : 0; };
    const xa = Math.round(x0 + w * 0.2), xb = Math.round(x0 + w * 0.8), ya = Math.round(y0 + h * 0.2), yb = Math.round(y0 + h * 0.8);
    let top = y0 - slack - 1, bottom = y0 + h + slack, left = x0 - slack - 1, right = x0 + w + slack;
    while (top < y0 + slack + 2 && rowShare(top, xa, xb) < 0.5) top++;
    while (bottom > y0 + h - slack - 3 && rowShare(bottom, xa, xb) < 0.5) bottom--;
    while (left < x0 + slack + 2 && colShare(left, ya, yb) < 0.5) left++;
    while (right > x0 + w - slack - 3 && colShare(right, ya, yb) < 0.5) right--;
    const rw = right - left + 1, rh = bottom - top + 1;
    if (rw < 8 || rh < 8) return null;
    return { x: left, y: top, w: rw, h: rh };
  }

  /**
   * How much of the band just above and just right of a square is the bar's gray. A tile sits on the gray
   * bar; a square of sand or snow on the map sits in more of the same colour.
   */
  function grayAround(img, x, y, w, h) {
    const W = img.width, H = img.height, d = img.data;
    let n = 0, gray = 0;
    const test = (px, py) => {
      px = Math.round(px); py = Math.round(py);
      if (px < 0 || py < 0 || px >= W || py >= H) return;
      const p = (py * W + px) * 4;
      n++; if (isBarGray(d[p], d[p + 1], d[p + 2])) gray++;
    };
    for (const off of [0.06, 0.09]) {
      const o = Math.max(2, Math.min(w, h) * off);
      for (let t = 0.1; t < 0.95; t += 0.1) { test(x + w * t, y - o); test(x + w - 1 + o, y + h * t); }
    }
    return n ? gray / n : 0;
  }

  const TINTS = [["silver", [199, 207, 217]], ["gold", [242, 194, 77]], ["diamond", [140, 217, 255]], ["silver", [181, 178, 144]], ["gold", [220, 167, 51]], ["diamond", [128, 187, 169]]];
  /**
   * The upgrade tier a tile's face colour suggests, or "" for the plain cream face. The game tints an
   * upgraded letter's tile silver, gold or diamond; "other" is a face that is neither cream nor a known tint
   * (a tile that is selected or being dragged).
   */
  function tintOf(rgb) {
    const [r, g, b] = rgb;
    if (isCream(r, g, b)) return "";
    let best = "other", bd = 46;
    for (const [name, c] of TINTS) { const dd = Math.hypot(r - c[0], g - c[1], b - c[2]); if (dd < bd) { bd = dd; best = name; } }
    return best;
  }

  const PITCH_PER_FACE = 64 / 55;   // slot spacing over the width of a tile
  const RACK_COLS = 17;             // slots in one row of the game's rack (34 slots in two rows); the bottom bar keeps its width in a wide window
  /**
   * Find and read the rack. img = { data (RGBA bytes), width, height }.
   * geom (optional) = where the rack was in an earlier frame of the same window, { x0, y0, size, pitch }: used
   * when no cream tile is in view to anchor the search (every tile tinted by upgrades).
   * Returns null when no rack is visible, otherwise
   *   { letters, tiles: [{ x, y, size, ch, score, next, cream, rgb, tint, col, row }], size, pitch, x0, y0, unsure, dim }
   * dim: the game showed the rack dimmed, so no tile's tint was read.
   * letters are in reading order; unsure counts tiles whose best match was weak.
   */
  function readRack(img, geom) {
    const W = img.width, H = img.height, d = img.data;
    if (!W || !H) return null;
    // 1. Cream squares, searched on a coarser grid for speed. Tiles are about a twentieth of the game's height.
    const s = Math.max(1, Math.floor(Math.min(W, H * 2.4) / 1000)), w = Math.floor(W / s), h = Math.floor(H / s);
    const half = s >> 1;
    const faces = (isFace) => {
      const mask = new Uint8Array(w * h), list = [];
      for (let y = 0; y < h; y++) {
        let p = ((y * s + half) * W + half) * 4;
        for (let x = 0; x < w; x++, p += 4 * s) if (isFace(d[p], d[p + 1], d[p + 2])) mask[y * w + x] = 1;
      }
      for (const c of components(mask, w, h, 30)) {
        const a = c.w / c.h;
        if (c.w < 7 || c.h < 7 || a < 0.75 || a > 1.33 || c.area < c.w * c.h * 0.5 || c.h * s > H * 0.2) continue;
        // 2. A tile is a cream square on the gray bar with one dark letter in it. Sand and snow on the map make
        //    cream squares too (the map's grid cuts them out), but those sit in more cream and hold no letter.
        const sq = refineSquare(img, c.x0 * s, c.y0 * s, c.w * s, c.h * s, s + 1, isFace);
        if (!sq || Math.abs(sq.w - sq.h) > Math.max(3, sq.w * 0.14)) continue;
        if (grayAround(img, sq.x, sq.y, sq.w, sq.h) < 0.6) continue;
        const size = (sq.w + sq.h) / 2, gl = glyphInSquare(img, sq.x, sq.y, size);
        if (!gl) continue;
        list.push({ x: sq.x, y: sq.y, size, gl });
      }
      return list;
    };
    let found = faces(isCream), dimmed = false;
    // No cream tile anywhere: the rack may be dimmed. Two or more dimmed tiles in a row are taken as the rack.
    if (!found.length) {
      const dim = faces(isDim).filter((t) => scores(t.gl.v, SETS.tile, t.gl.w / t.gl.h)[0].score >= 0.6);
      if (dim.some((a) => dim.some((b) => b !== a && Math.abs(b.y - a.y) <= a.size * 0.35 && Math.abs(b.size - a.size) <= Math.max(2, a.size * 0.12)))) { found = dim; dimmed = true; }
    }
    const med = (a) => { const t = a.slice().sort((x, y) => x - y); return t[t.length >> 1]; };
    let size, pitch, x00, rowY;
    if (found.length) {
      // 3. The rack is the largest set of such tiles of one size in one row.
      let best = null;
      for (const ref of found) {
        const row = found.filter((c) => Math.abs(c.size - ref.size) <= Math.max(2, ref.size * 0.12) && Math.abs(c.y - ref.y) <= ref.size * 0.35);
        if (!best || row.length > best.length || (row.length === best.length && ref.y > best[0].y)) best = row;
      }
      best.sort((a, b) => a.x - b.x);
      size = med(best.map((c) => c.size));
      pitch = size * PITCH_PER_FACE;
      if (best.length > 1) {
        const gaps = [];
        for (let k = 1; k < best.length; k++) gaps.push(best[k].x - best[k - 1].x);
        const g0 = Math.min.apply(null, gaps);
        if (g0 > size * 1.02 && g0 < size * 1.6) pitch = g0;
        // average the gaps that are whole multiples of the smallest one
        let sum = 0, n = 0;
        for (const g of gaps) { const k = Math.round(g / pitch); if (k >= 1 && Math.abs(g / k - pitch) < pitch * 0.08) { sum += g; n += k; } }
        if (n) pitch = sum / n;
      }
      rowY = med(best.map((c) => c.y)); x00 = best[0].x;
    } else if (geom && geom.size > 8) {
      size = geom.size; pitch = geom.pitch; x00 = geom.x0; rowY = geom.y0;
    } else return null;
    // 4. Every tile on the same grid: other rows of the rack, and slots between or beside the cream tiles
    //    that hold a letter on another face (an upgraded letter's tile is tinted; a selected tile is gray-green).
    const tiles = [], seen = new Set();
    const key = (i, j) => i + "," + j;
    for (const c of found) {
      const i = Math.round((c.x - x00) / pitch), j = Math.round((c.y - rowY) / pitch);
      if (Math.abs(c.size - size) > size * 0.15 || Math.abs(j) > 2) continue;
      if (Math.abs(c.x - (x00 + i * pitch)) > pitch * 0.2 || Math.abs(c.y - (rowY + j * pitch)) > pitch * 0.22) continue;
      if (seen.has(key(i, j))) continue;
      seen.add(key(i, j));
      tiles.push({ i, j, x: c.x, y: c.y, cream: true, gl: c.gl });
    }
    const cols = tiles.map((t) => t.i), lo = cols.length ? Math.min.apply(null, cols) : 0, hi = cols.length ? Math.max.apply(null, cols) : RACK_COLS - 1;
    const rows = new Set(tiles.map((t) => t.j)); rows.add(0);
    for (const j of [...rows]) { rows.add(j - 1); rows.add(j + 1); }
    for (const j of rows) {
      if (Math.abs(j) > 2) continue;
      for (let i = hi - RACK_COLS + 1; i <= lo + RACK_COLS - 1; i++) {
        if (seen.has(key(i, j))) continue;
        const x = x00 + i * pitch, y = rowY + j * pitch;
        if (x < 0 || x + size > W || y < 0 || y + size > H) continue;
        tiles.push({ i, j, x, y, cream: false, gl: null });
      }
    }
    // 5. Read each square.
    const out = [], glyphH = [];
    for (const t of tiles) {
      const gl = t.gl || glyphInSquare(img, t.x, t.y, size);
      if (!gl) continue;
      if (!t.cream) {
        // An empty slot and the bar itself are flat light gray: not a tile, whatever marks sit on them.
        const [r, g, b] = gl.rgb;
        if (Math.abs(r - g) <= 7 && Math.abs(g - b) <= 7 && r >= 220) continue;
      }
      const sc = scores(gl.v, SETS.tile, gl.w / gl.h);
      t.ch = sc[0].ch; t.score = sc[0].score; t.next = sc[1].score; t.gh = gl.h; t.rgb = gl.rgb;
      if (t.cream) glyphH.push(gl.h);
      out.push(t);
    }
    const gh = glyphH.length ? med(glyphH) : size * 0.42;
    // A cream tile counts even on a weak match; any other square must look clearly like a letter of the same size.
    let kept = out.filter((t) => (t.cream ? t.score >= 0.4 : t.score >= 0.72 && t.gh > gh * 0.7 && t.gh < gh * 1.4));
    if (!kept.length || (!kept.some((t) => t.cream) && kept.length < 2)) return null;
    // A row of the rack is at most RACK_COLS tiles wide: keep the widest run that holds the cream tiles.
    const c0 = Math.min.apply(null, kept.filter((t) => t.cream).map((t) => t.i).concat(kept.some((t) => t.cream) ? [] : kept.map((t) => t.i)));
    const left = Math.min.apply(null, kept.map((t) => t.i).filter((i) => i > c0 - RACK_COLS));
    kept = kept.filter((t) => t.i >= left && t.i < left + RACK_COLS);
    kept.sort((a, b) => a.j - b.j || a.i - b.i);
    const top = Math.min.apply(null, kept.map((t) => t.j));
    // A dimmed rack shows every face in another colour, so its tints say nothing about upgrades.
    const dim = dimmed || (!kept.some((t) => isCream(t.rgb[0], t.rgb[1], t.rgb[2])) && kept.filter((t) => isDim(t.rgb[0], t.rgb[1], t.rgb[2])).length * 2 >= kept.length);
    return {
      letters: kept.map((t) => t.ch).join(""), size, pitch, x0: x00 + left * pitch, y0: rowY + top * pitch, dim,
      tiles: kept.map((t) => ({ x: t.x, y: t.y, size, ch: t.ch, score: t.score, next: t.next, cream: t.cream, rgb: t.rgb, tint: dim ? "" : tintOf(t.rgb), col: t.i - left, row: t.j - top })),
      unsure: kept.filter((t) => t.score < 0.6 || t.score - t.next < 0.04).length,
    };
  }

  /**
   * The orange level name at the top left. rack (from readRack) narrows the search when given.
   * Returns null, or { glyphs: [{ x, y, w, h, tile: scores, title: scores }], x, y, w, h } where each scores
   * list is every letter best first. The caller picks the level whose letters fit best (bestWord).
   */
  function readLevelName(img, rack) {
    const W = img.width, H = img.height;
    if (rack && rack.tiles.length) {
      // The name sits above the left end of the bottom bar: about 10 tile widths left of the rack's first
      // slot and 17.6 tile heights above its top row (a 16:9 layout; on a wider window the bar is centred).
      const t = rack.pitch * (55 / 64), x0 = rack.x0 !== undefined ? rack.x0 : Math.min.apply(null, rack.tiles.map((k) => k.x));
      const top = rack.y0 !== undefined ? rack.y0 : Math.min.apply(null, rack.tiles.map((k) => k.y));
      const gy = Math.max(0, Math.round(top - 17.6 * t)), gx = Math.round(x0 - 10.6 * t);
      const near = levelNameIn(img, Math.max(0, gx), gy, Math.min(W, Math.round(x0 - 4.2 * t)), Math.min(H, Math.round(gy + 2.2 * t)));
      if (near) return near;
      // Another screen shape may place the name elsewhere: the same band across the left half, then the corner.
      const band = levelNameIn(img, 0, gy, Math.min(W, Math.round(W * 0.5)), Math.min(H, Math.round(gy + 2.2 * t)));
      if (band) return band;
    }
    return levelNameIn(img, 0, 0, Math.round(W * 0.4), Math.round(H * 0.16));
  }
  function levelNameIn(img, rx0, ry0, rx1, ry1) {
    const W = img.width, d = img.data;
    const w = rx1 - rx0, h = ry1 - ry0;
    if (w < 20 || h < 8) return null;
    const mask = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = ((ry0 + y) * W + rx0 + x) * 4, r = d[p], g = d[p + 1], b = d[p + 2];
      if (r > 190 && b < 120 && r - g > 50 && g - b > 60 && g > 95) mask[y * w + x] = 1;
    }
    const comps = components(mask, w, h, 6).filter((c) => c.h >= 7);
    if (comps.length < 3) return null;
    // Capital letters share a top and a bottom: take the highest such line with three or more letters.
    let line = null;
    for (const ref of comps) {
      const tol = Math.max(2, ref.h * 0.16);
      const row = comps.filter((c) => Math.abs(c.y0 - ref.y0) <= tol && Math.abs(c.h - ref.h) <= tol * 1.6);
      if (row.length >= 3 && (!line || ref.y0 < line[0].y0 - tol || (Math.abs(ref.y0 - line[0].y0) <= tol && row.length > line.length))) line = row;
    }
    if (!line) return null;
    line.sort((a, b) => a.x0 - b.x0);
    // Letters of one word sit close together: stop at the first wide gap (the wave counter is to the right).
    const capH = line.map((c) => c.h).sort((a, b) => a - b)[line.length >> 1], word = [line[0]];
    for (let k = 1; k < line.length; k++) { if (line[k].x0 - line[k - 1].x1 > capH * 0.75) break; word.push(line[k]); }
    if (word.length < 3 || word.length > 15) return null;
    const glyphs = [];
    for (const c of word) {
      // Ink is how far a pixel has moved from the pale background toward the orange (blue falls most).
      const bw = c.w, bh = c.h, ink = new Float32Array(bw * bh);
      for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
        const p = ((ry0 + c.y0 + y) * W + rx0 + c.x0 + x) * 4, v = (d[p] - d[p + 2] - 20) / 170;
        ink[y * bw + x] = v < 0 ? 0 : v > 1 ? 1 : v;
      }
      const v = unit(fitVector(ink, bw, bh));
      glyphs.push({ x: rx0 + c.x0, y: ry0 + c.y0, w: bw, h: bh, tile: scores(v, SETS.tile, bw / bh), title: scores(v, SETS.title, bw / bh) });
    }
    const first = glyphs[0], last = glyphs[glyphs.length - 1];
    return { glyphs, x: first.x, y: first.y, w: last.x + last.w - first.x, h: capH };
  }

  /**
   * The word, among candidates of the right length, whose letters best fit what readLevelName saw.
   * words = iterable of lower-case words. Returns null or { word, score (mean per letter), margin (over the runner-up) }.
   */
  function bestWord(name, words) {
    if (!name) return null;
    const n = name.glyphs.length;
    let best = null;
    for (const setName of ["tile", "title"]) {
      const table = name.glyphs.map((g) => { const m = new Float32Array(26).fill(-1); for (const s of g[setName]) { const c = s.ch.charCodeAt(0) - 97; if (c >= 0 && c < 26) m[c] = s.score; } return m; });
      let top = null, second = -Infinity;
      for (const wd of words) {
        if (wd.length !== n) continue;
        let sum = 0;
        for (let k = 0; k < n; k++) sum += table[k][wd.charCodeAt(k) - 97];
        if (!top || sum > top.sum) { if (top) second = top.sum; top = { word: wd, sum }; } else if (sum > second) second = sum;
      }
      if (top && (!best || top.sum / n > best.score)) {
        let worst = 1;
        for (let k = 0; k < n; k++) worst = Math.min(worst, table[k][top.word.charCodeAt(k) - 97]);
        best = { word: top.word, score: top.sum / n, margin: second === -Infinity ? 1 : (top.sum - second) / n, worst, set: setName };
      }
    }
    // Sure enough to act on: the letters fit well, every single letter fits, and no other level name comes
    // close. The per-letter floor matters when the name on screen is not in the list at all (a game update
    // the word data has not caught up with): the nearest listed name then has a letter or two that do not fit.
    if (best) best.sure = best.score >= LEVEL_MIN_SCORE && best.margin >= LEVEL_MIN_MARGIN && best.worst >= LEVEL_MIN_LETTER;
    return best;
  }
  const LEVEL_MIN_SCORE = 0.75, LEVEL_MIN_MARGIN = 0.06, LEVEL_MIN_LETTER = 0.62;

  /**
   * True when every square where a tile was last seen (geom = { tiles: [{ x, y }], size }) is now flat gray:
   * the rack is on screen and holds nothing. A dimmed or covered rack is not flat gray, so it does not count.
   */
  function slotsEmpty(img, geom) {
    const W = img.width, H = img.height, d = img.data, size = geom.size;
    let flat = 0, n = 0;
    for (const t of geom.tiles) {
      const x0 = Math.round(t.x + size * 0.2), y0 = Math.round(t.y + size * 0.2), x1 = Math.round(t.x + size * 0.8), y1 = Math.round(t.y + size * 0.8);
      if (x0 < 0 || y0 < 0 || x1 > W || y1 > H) continue;
      let lo = 255, hi = 0, tint = 0, cnt = 0;
      for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
        const p = (y * W + x) * 4, r = d[p], g = d[p + 1], b = d[p + 2], l = (r + g + b) / 3;
        if (l < lo) lo = l; if (l > hi) hi = l;
        tint = Math.max(tint, Math.abs(r - g), Math.abs(g - b)); cnt++;
      }
      n++;
      if (cnt && hi - lo < 14 && tint < 10 && lo > 140 && hi < 232) flat++;
    }
    return n > 0 && flat === n;
  }

  /**
   * One call for a picture of the game: the rack, and the level name when the rack shows the picture is of a
   * level in play. levelWords = iterable of level names. Returns { rack (or null), level (or null) }.
   */
  function readGame(img, levelWords, geom) {
    const rack = readRack(img, geom);
    let level = null;
    if (rack && levelWords) level = bestWord(readLevelName(img, rack), levelWords);
    return { rack, level };
  }

  /** Swap in another set of letter shapes (tests). pictures = [{ ch, raw: G x G values 0..1 }]. */
  function setShapes(name, pictures) { SETS[name] = pictures.map((p) => ({ ch: p.ch, v: unit(Float32Array.from(p.raw)) })); }
  /** The shapes of a set as shipped, before they are made unit vectors. */
  function shippedShapes(name) {
    const set = DATA.sets[name], bin = typeof atob === "function" ? atob(set.pix) : Buffer.from(set.pix, "base64").toString("binary");
    return [...set.chars].map((ch, k) => ({ ch, raw: Float32Array.from({ length: GG }, (_, i) => bin.charCodeAt(k * GG + i) / 255) }));
  }

  const api = { readGame, readRack, readLevelName, bestWord, slotsEmpty, glyphInSquare, tintOf, scores, setShapes, shippedShapes, SETS, GRID: G, SOURCES: DATA.sources || {} };
  if (NODE) module.exports = api; else root.BabbleReader = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
