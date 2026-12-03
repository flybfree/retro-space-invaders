/* ==================================================================
 * Renders the real game to a PNG through the stubbed canvas, so the
 * output can be eyeballed without a browser.
 *   node test/render.js [scene] [out.png] [scale]
 *   scene: title | play | ufo | over | sprites
 * ================================================================== */
"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { boot, W, H, BG } = require("./domstub");

const scene = process.argv[2] || "play";
const out = process.argv[3] || `/tmp/opencode/invaders-${scene}.png`;
const SCALE = parseInt(process.argv[4] || "3", 10);

/* ---------------- PNG encoding ---------------- */
const CRC_TABLE = (() => {
  const tb = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tb[n] = c;
  }
  return tb;
})();
function crc32(b) {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function writePNG(file, width, height, pixelAt, scale) {
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width * 3 * scale);
    for (let x = 0; x < width; x++) {
      const c = pixelAt(x, y);
      for (let s = 0; s < scale; s++) {
        const o = 1 + (x * scale + s) * 3;
        row[o] = c[0]; row[o + 1] = c[1]; row[o + 2] = c[2];
      }
    }
    rows.push(row);
  }
  const raw = Buffer.concat(rows.flatMap(r => Array(scale).fill(r)));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width * scale, 0);
  ihdr.writeUInt32BE(height * scale, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0))
  ]));
}

const cache = new Map();
function toRGB(color) {
  if (cache.has(color)) return cache.get(color);
  let v;
  const rgba = /^rgba?\(([^)]+)\)$/.exec(color);
  if (rgba) {
    const p = rgba[1].split(",").map(s => parseFloat(s.trim()));
    const a = p.length > 3 ? p[3] : 1;
    v = [0, 1, 2].map(i => Math.round(p[i] * a));      /* over black */
  } else {
    let h = String(color).replace("#", "");
    if (h.length === 3) h = h.split("").map(c => c + c).join("");
    v = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  cache.set(color, v);
  return v;
}
const BLACK = [0, 0, 0];

/* ---------------- sprite sheet inspector ---------------- */
if (scene === "sprites") {
  boot();
  const S = globalThis.SPRITES;
  const names = ["player", "squidA", "squidB", "crabA", "crabB", "octoA", "octoB",
                 "ufo", "bombPlunger", "bombSquiggly", "bombRolling", "shot", "bunker",
                 ...S.boomPlayer.map((_, i) => "boomPlayer" + i),
                 ...S.boomInvader.map((_, i) => "boomInvader" + i)];
  const CELL = 24, COLS = 5;
  const rowsN = Math.ceil(names.length / COLS);
  const sheetW = COLS * CELL, sheetH = rowsN * CELL;
  const pal = { player: "#8dff5a", ufo: "#ff5c5c", shot: "#e8f6ff", bunker: "#8dff5a" };

  writePNG(out, sheetW, sheetH, (x, y) => {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    const name = names[cy * COLS + cx];
    if (!name) return BLACK;
    let bmp;
    if (name.startsWith("boomPlayer")) bmp = S.boomPlayer[+name.slice(10)];
    else if (name.startsWith("boomInvader")) bmp = S.boomInvader[+name.slice(11)];
    else bmp = S[name];
    if (!bmp) return BLACK;
    const lx = x % CELL, ly = y % CELL;
    if (lx < 1 || ly < 1) return [40, 44, 50];
    const ox = Math.floor((CELL - bmp[0].length) / 2), oy = Math.floor((CELL - bmp.length) / 2);
    const px = lx - ox, py = ly - oy;
    if (px >= 0 && py >= 0 && py < bmp.length && px < bmp[0].length && bmp[py][px]) {
      return toRGB(pal[name] || "#e8f6ff");
    }
    return BLACK;
  }, 10);
  console.log(`sprites: ${names.length} -> ${out}`);
  process.exit(0);
}

/* ---------------- drive the game to a scene ---------------- */
const t = boot();
const { g, step, tap } = t;

if (scene === "title") {
  step(120);
} else {
  tap(" ");
  step(5);
  if (scene === "play") {
    g.Invaders.killSome(12, true);
    g.Invaders.setPlayerX(96);
    step(240);
  } else if (scene === "ufo") {
    g.Invaders.killSome(20, true);
    let guard = 0;
    while (!g.Invaders.ufoVisible() && guard++ < 6000) {
      if (g.Invaders.state() !== 1) { g.Invaders.start(); step(2); }
      step(1);
    }
    step(30);
  } else if (scene === "over") {
    let guard = 0;
    while (g.Invaders.state() !== 4 && guard++ < 40000) step(1);
    step(10);
  }
}

const buf = t.buf();
writePNG(out, W, H, (x, y) => {
  const p = buf[y * W + x];
  return p && p !== BG ? toRGB(p) : BLACK;
}, SCALE);

console.log(`${scene}: ${t.countLit(0, 0, W, H, BG)} lit px -> ${out} (${W * SCALE}x${H * SCALE})`);
console.log("state:", JSON.stringify(g.Invaders.debug()));
