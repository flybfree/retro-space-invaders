/* Shared DOM / canvas / WebAudio stubs for the headless tests. */
"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const W = 224, H = 256;
const BG = "#04070a";

let buf = new Array(W * H).fill(null);

function paint(x, y, w, h, color) {
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
  for (let j = y; j < y + h; j++)
    for (let i = x; i < x + w; i++) {
      if (i < 0 || j < 0 || i >= W || j >= H) continue;
      buf[j * W + i] = color;
    }
}

function makeCtx(canvas) {
  return {
    canvas,
    fillStyle: "#000", strokeStyle: "#000",
    imageSmoothingEnabled: true, globalAlpha: 1, font: "", textAlign: "left",
    save() {}, restore() {}, beginPath() {}, closePath() {},
    moveTo() {}, lineTo() {}, stroke() {}, fillText() {},
    measureText() { return { width: 0 }; },
    clearRect(x, y, w, h) { paint(x, y, w, h, null); },
    fillRect(x, y, w, h) { paint(x, y, w, h, this.fillStyle); }
  };
}

const listeners = { document: {}, window: {}, canvas: {} };

const canvasEl = {
  width: W, height: H, style: {},
  getContext() { return makeCtx(this); },
  addEventListener(type, fn) { (listeners.canvas[type] = listeners.canvas[type] || []).push(fn); },
  getBoundingClientRect() { return { left: 0, top: 0, width: W, height: H }; }
};

const documentStub = {
  getElementById(id) { return id === "c" ? canvasEl : null; },
  addEventListener(type, fn) { (listeners.document[type] = listeners.document[type] || []).push(fn); }
};

/* WebAudio stub. currentTime advances with the simulated frame clock, so
   anything that reasons about time (like the voice budget) behaves here as
   it does in a browser. Node creation is counted so tests can assert on it. */
let audioClock = 0;
const audioStats = { gain: 0, osc: 0, bufsrc: 0, filter: 0, comp: 0, buffer: 0 };
/* Never cleared by resetAudioStats: lets a test assert something was built
   exactly once for the whole session, not just inside the last window. */
const audioTotal = { gain: 0, osc: 0, bufsrc: 0, filter: 0, comp: 0, buffer: 0 };
function count(k) { audioStats[k]++; audioTotal[k]++; }
function resetAudioStats() { for (const k of Object.keys(audioStats)) audioStats[k] = 0; }

function param() {
  return {
    value: 0,
    setValueAtTime() { return this; },
    exponentialRampToValueAtTime() { return this; },
    linearRampToValueAtTime() { return this; },
    cancelScheduledValues() { return this; }
  };
}
function node(extra) {
  return Object.assign({
    connect() { return this; }, disconnect() { return this; },
    start() { return this; }, stop() { return this; }
  }, extra || {});
}
class AudioContextStub {
  constructor() {
    this.state = "running";
    this.sampleRate = 44100;
    this.destination = node();
  }
  get currentTime() { return audioClock; }
  resume() { this.state = "running"; }
  createGain() { count("gain"); return node({ gain: param() }); }
  createOscillator() { count("osc"); return node({ frequency: param(), detune: param(), type: "square" }); }
  createBufferSource() { count("bufsrc"); return node({ buffer: null, playbackRate: param() }); }
  createBiquadFilter() { count("filter"); return node({ type: "lowpass", frequency: param(), Q: param() }); }
  createDynamicsCompressor() {
    count("comp");
    return node({
      threshold: param(), knee: param(), ratio: param(),
      attack: param(), release: param(), reduction: 0
    });
  }
  createBuffer(ch, len) {
    count("buffer");
    const d = new Float32Array(len);
    return { getChannelData() { return d; }, length: len };
  }
}

function boot() {
  const store = {};
  let rafQueue = [];
  const g = globalThis;

  g.window = g;
  g.innerWidth = 1280; g.innerHeight = 800;
  g.document = documentStub;
  g.AudioContext = AudioContextStub;
  g.performance = { now: () => Date.now() };
  g.localStorage = {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  };
  g.requestAnimationFrame = cb => { rafQueue.push(cb); return rafQueue.length; };
  g.addEventListener = (type, fn) => { (listeners.window[type] = listeners.window[type] || []).push(fn); };

  for (const f of ["js/sprites.js", "js/audio.js", "js/game.js"]) {
    vm.runInThisContext(fs.readFileSync(path.join(ROOT, f), "utf8"), { filename: f });
  }

  let clock = 0;
  function step(n) {
    for (let i = 0; i < n; i++) {
      const q = rafQueue; rafQueue = [];
      clock += 1000 / 60;
      audioClock = clock / 1000;      /* keep the audio clock in lockstep */
      for (const cb of q) cb(clock);
    }
  }
  function key(type, k) {
    for (const fn of listeners.document[type] || []) fn({ key: k, preventDefault() {} });
  }
  function tap(k) { key("keydown", k); key("keyup", k); }
  function stepLive(n, pred) {
    for (let i = 0; i < n; i++) {
      if (g.Invaders.state() !== 1) { g.Invaders.start(); step(2); }
      step(1);
      if (pred && pred()) return true;
    }
    return pred ? false : true;
  }

  return {
    g, store, step, key, tap, stepLive,
    audioStats, audioTotal, resetAudioStats,
    buf: () => buf,
    clear: () => { buf = new Array(W * H).fill(null); },
    pixel: (x, y) => buf[y * W + x],
    countLit(x0, y0, x1, y1, not) {
      let n = 0;
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) { const p = buf[y * W + x]; if (p && p !== not) n++; }
      return n;
    }
  };
}

module.exports = { boot, W, H, BG };
