/* ------------------------------------------------------------------
 * audiorender.js -- a tiny offline WebAudio engine.
 *
 * The smoke tests can only prove that sound code RUNS. They cannot tell
 * you whether a cue is audible, too loud, clipping, or silent by accident.
 * So this file actually evaluates the graph js/audio.js builds and gives
 * back real samples, which we can measure and write out as a WAV.
 *
 * It implements exactly the subset audio.js uses: oscillator (4 waveforms,
 * frequency sweeps, detune, LFO into AudioParam), buffer source, gain with
 * scheduled automation, biquad (LP/HP/BP) with swept cutoff, and a
 * compressor approximated as an envelope-following limiter.
 *
 *   node test/audiorender.js            print the level report
 *   node test/audiorender.js --wav f    also write the sound bank to f
 * ------------------------------------------------------------------ */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SR = 44100;

/* ---------------- AudioParam ---------------- */
class Param {
  constructor(v) { this._v = v === undefined ? 0 : v; this.ev = []; this.nodes = []; }
  get value() { return this._v; }
  set value(v) { this._v = v; }
  _push(e) { this.ev.push(e); this.ev.sort((a, b) => a.t - b.t); return this; }
  setValueAtTime(v, t) { return this._push({ k: "s", t, v }); }
  linearRampToValueAtTime(v, t) { return this._push({ k: "l", t, v }); }
  exponentialRampToValueAtTime(v, t) { return this._push({ k: "e", t, v: Math.max(1e-5, v) }); }
  cancelScheduledValues(t) { this.ev = this.ev.filter(e => e.t < t); return this; }
  valueAt(t) {
    if (!this.ev.length || t < this.ev[0].t) return this._v;
    let prev = { t: 0, v: this._v }, i = 0;
    for (; i < this.ev.length && this.ev[i].t <= t; i++) prev = this.ev[i];
    const nxt = this.ev[i];
    if (!nxt) return prev.v;
    if (nxt.t <= prev.t) return nxt.v;
    const a = (t - prev.t) / (nxt.t - prev.t);
    if (nxt.k === "e" && prev.v > 1e-6) return prev.v * Math.pow(nxt.v / prev.v, a);
    return prev.v + (nxt.v - prev.v) * a;
  }
  signalAt(t, memo, N) {                     /* value + anything connected to it */
    let v = this.valueAt(t);
    for (const n of this.nodes) v += render(n, N, memo)[Math.floor(t * SR)];
    return v;
  }
}

/* ---------------- nodes ---------------- */
class Node {
  constructor(ctx, kind) { this.ctx = ctx; this.kind = kind; this.ins = []; this.outs = []; this._buf = null; }
  connect(dst) {
    if (dst instanceof Param) { dst.nodes.push(this); }
    else { this.outs.push(dst); dst.ins.push(this); }
    return dst;
  }
  disconnect() { this.outs = []; return this; }
  start(t) { this.t0 = t || 0; return this; }
  stop(t) { this.t1 = t === undefined ? Infinity : t; return this; }
  active(i) {
    const t = i / SR;
    return (!this.t0 || t >= this.t0) && (this.t1 === undefined || t < this.t1);
  }
}

class Osc extends Node {
  constructor(ctx) { super(ctx, "osc"); this.type = "square"; this.frequency = new Param(440); this.detune = new Param(0); }
  render(out, N, memo) {
    let ph = 0;
    for (let i = 0; i < N; i++) {
      if (!this.active(i)) { out[i] = 0; continue; }
      const t = i / SR;
      const f = this.frequency.signalAt(t, memo, N) * Math.pow(2, this.detune.signalAt(t, memo, N) / 1200);
      const fc = Math.max(0, Math.min(SR / 2 - 1, f));
      let s;
      switch (this.type) {
        case "sine": s = Math.sin(2 * Math.PI * ph); break;
        case "sawtooth": s = 2 * ph - 1; break;
        case "triangle": s = ph < 0.5 ? 4 * ph - 1 : 3 - 4 * ph; break;
        default: s = ph < 0.5 ? 1 : -1;
      }
      out[i] = s;
      ph += fc / SR; if (ph >= 1) ph -= 1;
    }
  }
}

class BufSrc extends Node {
  constructor(ctx) { super(ctx, "buf"); this.buffer = null; this.playbackRate = new Param(1); }
  render(out, N, memo) {
    const d = this.buffer && this.buffer.getChannelData(0);
    if (!d) return;
    let pos = 0;
    for (let i = 0; i < N; i++) {
      if (!this.active(i)) { out[i] = 0; continue; }
      const t = i / SR;
      out[i] = d[Math.floor(pos) % d.length];
      pos += this.playbackRate.signalAt(t, memo, N);
    }
  }
}

class Gain extends Node {
  constructor(ctx) { super(ctx, "gain"); this.gain = new Param(1); }
  process(out, N, memo) {
    for (let i = 0; i < N; i++) out[i] *= this.gain.signalAt(i / SR, memo, N);
  }
}

const BQ = {
  lowpass: (w, a) => [[(1 - Math.cos(w)) / 2, 1 - Math.cos(w), (1 - Math.cos(w)) / 2], [1 + a, -2 * Math.cos(w), 1 - a]],
  highpass: (w, a) => [[(1 + Math.cos(w)) / 2, -(1 + Math.cos(w)), (1 + Math.cos(w)) / 2], [1 + a, -2 * Math.cos(w), 1 - a]],
  bandpass: (w, a) => [[a, 0, -a], [1 + a, -2 * Math.cos(w), 1 - a]]
};

class Biquad extends Node {
  constructor(ctx) { super(ctx, "bq"); this.type = "lowpass"; this.frequency = new Param(350); this.Q = new Param(1); }
  process(out, N, memo) {
    const kind = BQ[this.type] ? this.type : "lowpass";
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < N; i++) {
      const t = i / SR;
      const f = Math.max(10, Math.min(SR / 2 - 100, this.frequency.signalAt(t, memo, N)));
      const q = Math.max(0.0001, this.Q.signalAt(t, memo, N));
      const w = 2 * Math.PI * f / SR, al = Math.sin(w) / (2 * q);
      const [b, a] = BQ[kind](w, al);
      const x = out[i];
      let y = (b[0] / a[0]) * x + (b[1] / a[0]) * x1 + (b[2] / a[0]) * x2
            - (a[1] / a[0]) * y1 - (a[2] / a[0]) * y2;
      if (!isFinite(y)) y = 0;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      out[i] = y;
    }
  }
}

/* Approximation: envelope follower + soft-knee gain reduction. Enough to
   show whether a mix has real headroom or is riding into clipping. */
class Comp extends Node {
  constructor(ctx) {
    super(ctx, "comp");
    this.threshold = new Param(-24); this.knee = new Param(30);
    this.ratio = new Param(12); this.attack = new Param(0.003); this.release = new Param(0.25);
  }
  process(out, N, memo) {
    const sr = SR;
    let env = 0, gr = 1;
    for (let i = 0; i < N; i++) {
      const t = i / SR;
      const x = out[i], ax = Math.abs(x);
      const aCoef = Math.exp(-1 / (Math.max(1e-4, this.attack.signalAt(t, memo, N)) * sr));
      const rCoef = Math.exp(-1 / (Math.max(1e-4, this.release.signalAt(t, memo, N)) * sr));
      env = ax > env ? aCoef * env + (1 - aCoef) * ax : rCoef * env + (1 - rCoef) * ax;
      const thr = Math.pow(10, this.threshold.signalAt(t, memo, N) / 20);
      const rat = Math.max(1, this.ratio.signalAt(t, memo, N));
      let target = 1;
      if (env > 1e-5 && env > thr) {
        const dB = 20 * Math.log10(env);
        const over = dB - this.threshold.signalAt(t, memo, N);
        target = Math.pow(10, -(over * (1 - 1 / rat)) / 20);
      }
      gr += (target - gr) * 0.002;
      out[i] = x * gr;
    }
  }
}

class OfflineCtx {
  constructor() {
    this.state = "running";
    this.sampleRate = SR;
    this.destination = new Node(this, "dest");
    this.created = [];
    this.now = 0;                 /* tests advance this to space cues out in time */
  }
  get currentTime() { return this.now; }
  resume() { this.state = "running"; }
  _n(node) { this.created.push(node); return node; }
  createGain() { return this._n(new Gain(this)); }
  createOscillator() { return this._n(new Osc(this)); }
  createBufferSource() { return this._n(new BufSrc(this)); }
  createBiquadFilter() { return this._n(new Biquad(this)); }
  createDynamicsCompressor() { return this._n(new Comp(this)); }
  createBuffer(ch, len) {
    const d = new Float32Array(len);
    return { getChannelData() { return d; }, length: len };
  }
  render(seconds) {
    const N = Math.floor(seconds * SR);
    const memo = new Map();
    const dest = this.destination;
    const out = new Float32Array(N);
    for (const src of dest.ins) {
      const s = render(src, N, memo);
      for (let i = 0; i < N; i++) out[i] += s[i];
    }
    return out;
  }
}

function render(node, N, memo) {
  if (memo.has(node)) return memo.get(node);
  const out = new Float32Array(N);
  if (node.kind === "osc" || node.kind === "buf") {
    node.render(out, N, memo);
  } else {
    for (const src of node.ins) {
      const s = render(src, N, memo);
      for (let i = 0; i < N; i++) out[i] += s[i];
    }
    if (node.process) node.process(out, N, memo);
  }
  memo.set(node, out);
  return out;
}

/* ---------------- analysis ---------------- */
function analyze(x) {
  let peak = 0, sum = 0, dc = 0, clip = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a > 0.999) clip++;
    sum += v * v; dc += v;
  }
  const rms = Math.sqrt(sum / x.length);
  const db = v => (v <= 0 ? -Infinity : 20 * Math.log10(v));
  /* audible span: first to last sample above -60 dBFS */
  const gate = 1e-3;
  let a = 0, b = x.length - 1;
  while (a < x.length && Math.abs(x[a]) < gate) a++;
  while (b > a && Math.abs(x[b]) < gate) b--;
  return {
    peak, peakDb: db(peak), rmsDb: db(rms), clip,
    dc: x.length ? dc / x.length : 0,
    ms: a < x.length ? ((b - a) / SR) * 1000 : 0
  };
}

function writeWav(file, chunks, gapSec) {
  const gap = Math.floor(gapSec * SR);
  let total = 0;
  for (const c of chunks) total += c.data.length + gap;
  const buf = Buffer.alloc(44 + total * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + total * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 2, 28);
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(total * 2, 40);
  let o = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.data.length; i++) {
      let v = Math.max(-1, Math.min(1, c.data[i]));
      buf.writeInt16LE((v * 32767) | 0, o); o += 2;
    }
    o += gap * 2;
  }
  fs.writeFileSync(file, buf);
  return total / SR;
}

/* ---------------- drive the real game's sound bank ---------------- */
const ROOT = path.join(__dirname, "..");

function freshSfx() {
  /* Re-running audio.js resets its closure, which is the only way to get a
     clean AudioContext per cue (it caches ctx after the first sound). */
  delete globalThis.Sfx;
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, "js", "audio.js"), "utf8"), { filename: "audio.js" });
  const holder = {};
  globalThis.AudioContext = function () { const c = new OfflineCtx(); holder.c = c; return c; };
  globalThis.webkitAudioContext = undefined;
  return { sfx: globalThis.Sfx, ctx: holder };
}

/* Cues are fired the way the game fires them. The march is the important
   one: the game calls fleet() once per fleet step, so notes land interval/60
   seconds apart. Late in a wave that is 4 frames = 67ms, which is shorter
   than the note itself, so they genuinely overlap and stack. */
const CUES = [
  ["fleet x4 (slow, 48f)", (s, c) => { for (let i = 0; i < 4; i++) { s.fleet(i, 48); c.now += 48 / 60; } }, 2.4],
  ["fleet x4 (mid, 16f)", (s, c) => { for (let i = 0; i < 4; i++) { s.fleet(i, 16); c.now += 16 / 60; } }, 1.6],
  ["fleet x8 (panic, 4f)", (s, c) => { for (let i = 0; i < 8; i++) { s.fleet(i, 4); c.now += 4 / 60; } }, 1.6],
  ["shoot", s => s.shoot(), 0.5],
  ["invaderDie", s => s.invaderDie(), 0.6],
  ["playerDie", s => s.playerDie(), 1.6],
  ["ufo loop", s => s.ufo(), 1.2],
  ["ufoHit", s => { s.ufo(); s.ufoHit(); }, 0.9],
  ["bunkerHit", s => s.bunkerHit(), 0.3],
  ["groundHit", s => s.groundHit(), 0.4],
  ["waveClear", s => s.waveClear(), 1.2],
  ["extraLife", s => s.extraLife(), 1.0],
  ["start", s => s.start(), 1.0],
  ["gameOver", s => s.gameOver(), 2.2],
  ["pause", s => s.pause(), 0.3],
  ["muteOff", s => s.muteOff(), 0.3],
  ["worst case (panic march + 4 booms)", (s, c) => {
    for (let i = 0; i < 6; i++) { s.fleet(i, 4); c.now += 4 / 60; }
    s.shoot(); s.invaderDie(); s.invaderDie(); s.invaderDie(); s.bunkerHit(); s.groundHit();
  }, 1.6]
];

/* Noise is generated with Math.random(), so without this every run measures a
   different waveform and a level check would flake. Seeded: same noise buffer,
   same numbers, every time. */
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function main() {
  const realRandom = Math.random;
  Math.random = mulberry32(0x5eed);
  const wantWav = process.argv.indexOf("--wav");
  const wavPath = wantWav >= 0 ? process.argv[wantWav + 1] : null;
  const chunks = [];

  console.log("cue                            peak   dBFS   rms    clip  ms");
  console.log("-----                            ----   ----   ---    ----  --");
  let worst = { name: "", peak: 0 };
  const rows = [];
  for (const [name, fire, dur] of CUES) {
    Math.random = mulberry32(0x5eed);          /* identical noise for every cue */
    const { sfx, ctx } = freshSfx();
    sfx.unlock();                              /* create the context up front */
    if (!ctx.c) { console.log(name.padEnd(30) + " (no context created)"); continue; }
    fire(sfx, ctx.c);
    const x = ctx.c.render(dur);
    const a = analyze(x);
    chunks.push({ name, data: x });
    rows.push({ name, a });
    const pad = s => String(s).padStart(6);
    console.log(
      name.padEnd(30) + a.peak.toFixed(3).padStart(6) + pad(a.peakDb === -Infinity ? "-inf" : a.peakDb.toFixed(1)) +
      pad(a.rmsDb === -Infinity ? "-inf" : a.rmsDb.toFixed(1)) + pad(a.clip) + pad(a.ms.toFixed(0))
    );
    if (a.peak > worst.peak) worst = { name, peak: a.peak };
  }

  console.log("\nloudest cue: " + worst.name + "  peak " + worst.peak.toFixed(3) +
              (worst.peak > 0.99 ? "  <-- CLIPPING" : worst.peak > 0.9 ? "  <-- hot" : "  (headroom ok)"));

  /* The report is only useful if it can fail. These are the properties the
     mix has to keep: nothing clips, nothing is inaudible, and the cues the
     player cares about sit above the ones that just happen in the background.
     Every one of these caught a real problem during the level pass. */
  const peakOf = n => {
    const r = rows.find(r => r.name.startsWith(n));
    if (!r) throw new Error("no cue named " + n);
    return r.a.peak;
  };
  const checks = [];
  const ck = (cond, msg, detail) => checks.push({ ok: !!cond, msg, detail });

  ck(rows.every(r => r.a.clip === 0 && r.a.peak <= 0.999), "no cue clips",
     rows.filter(r => r.a.clip > 0).map(r => r.name).join(", "));
  ck(worst.peak <= 0.9, "worst case leaves headroom", worst.name + " " + worst.peak.toFixed(3));

  const dead = rows.filter(r => r.a.peak < 0.02).map(r => `${r.name} (${r.a.peakDb.toFixed(1)} dBFS)`);
  ck(dead.length === 0, "every cue is audible", dead.join(", "));

  const short = rows.filter(r => r.a.ms < 15).map(r => r.name);
  ck(short.length === 0, "no cue is a silent stub", short.join(", "));

  ck(peakOf("playerDie") > peakOf("invaderDie"),
     "player death outranks an invader kill", `${peakOf("playerDie").toFixed(3)} vs ${peakOf("invaderDie").toFixed(3)}`);
  ck(peakOf("invaderDie") > peakOf("shoot"),
     "a kill is louder than the shot that got it", `${peakOf("invaderDie").toFixed(3)} vs ${peakOf("shoot").toFixed(3)}`);
  ck(peakOf("shoot") > peakOf("fleet x8"),
     "the player is louder than the background march", `${peakOf("shoot").toFixed(3)} vs ${peakOf("fleet x8").toFixed(3)}`);
  ck(peakOf("fleet x8") < peakOf("playerDie") * 0.6,
     "the march stays a bed, not a lead", `${peakOf("fleet x8").toFixed(3)} vs ${peakOf("playerDie").toFixed(3)}`);
  ck(peakOf("ufo loop") < peakOf("shoot"),
     "the UFO drone stays under the action", `${peakOf("ufo loop").toFixed(3)} vs ${peakOf("shoot").toFixed(3)}`);

  const b = peakOf("bunkerHit");
  ck(b >= 0.02 && b <= 0.15, "bunker crumbs are audible but subtle", b.toFixed(3));

  console.log("\nsound checks");
  let failed = 0;
  for (const c of checks) {
    console.log("  " + (c.ok ? "ok  " : "FAIL") + "  " + c.msg + (c.ok || !c.detail ? "" : "  -> " + c.detail));
    if (!c.ok) failed++;
  }
  console.log(`\n${checks.length - failed} passed, ${failed} failed`);

  if (wavPath) {
    const secs = writeWav(wavPath, chunks, 0.25);
    console.log("wrote " + wavPath + "  (" + secs.toFixed(1) + "s, " +
                (fs.statSync(wavPath).size / 1024).toFixed(0) + " KB)");
  }
  Math.random = realRandom;
  process.exitCode = failed ? 1 : 0;
}

module.exports = { OfflineCtx, analyze, writeWav, freshSfx, CUES, SR };
if (require.main === module) main();
