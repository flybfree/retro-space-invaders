/* ------------------------------------------------------------------
 * audio.js -- everything is synthesised with WebAudio, no assets.
 * The fleet "heartbeat" is the 4-note descending bass loop that
 * tightens as the invaders get closer to you.
 * ------------------------------------------------------------------ */
(function (global) {
  "use strict";

  var ctx = null, master = null, noiseBuf = null;
  var muted = false;

  function ensure() {
    if (ctx) { if (ctx.state === "suspended") ctx.resume(); return true; }
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return false;
    try { ctx = new AC(); } catch (e) { return false; }
    master = ctx.createGain();
    master.gain.value = 0.32;
    master.connect(ctx.destination);
    return true;
  }

  function noise() {
    if (noiseBuf) return noiseBuf;
    var len = Math.floor(ctx.sampleRate * 0.5);
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = noiseBuf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return noiseBuf;
  }

  /* One-shot tone. */
  function tone(o) {
    if (muted || !ensure()) return;
    var t = ctx.currentTime + (o.delay || 0);
    var osc = ctx.createOscillator();
    var g = ctx.createGain();
    osc.type = o.type || "square";
    osc.frequency.setValueAtTime(o.freq, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.to), t + o.dur);
    var v = (o.vol == null ? 0.22 : o.vol);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(v, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    osc.connect(g); g.connect(master);
    osc.start(t); osc.stop(t + o.dur + 0.02);
  }

  /* One-shot filtered noise burst: explosions. */
  function burst(o) {
    if (muted || !ensure()) return;
    var t = ctx.currentTime + (o.delay || 0);
    var src = ctx.createBufferSource();
    src.buffer = noise();
    src.playbackRate.value = o.rate || 1;
    var f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.setValueAtTime(o.from || 2400, t);
    f.frequency.exponentialRampToValueAtTime(o.to || 200, t + o.dur);
    var g = ctx.createGain();
    var v = (o.vol == null ? 0.3 : o.vol);
    g.gain.setValueAtTime(v, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f); f.connect(g); g.connect(master);
    src.start(t); src.stop(t + o.dur + 0.02);
  }

  var FLEET_NOTES = [55, 52, 49, 46];

  var Sfx = {
    unlock: ensure,
    setMuted: function (m) { muted = m; },
    isMuted: function () { return muted; },

    /* marching fleet -- one note per fleet step */
    fleet: function (step) {
      var f = FLEET_NOTES[step % 4];
      tone({ freq: f, to: f * 0.85, dur: 0.11, type: "square", vol: 0.30 });
      tone({ freq: f * 2, to: f * 1.6, dur: 0.07, type: "square", vol: 0.06 });
    },

    shoot: function () {
      tone({ freq: 1100, to: 260, dur: 0.16, type: "square", vol: 0.13 });
    },

    invaderDie: function () {
      burst({ from: 3000, to: 260, dur: 0.24, vol: 0.26, rate: 1.4 });
      tone({ freq: 320, to: 70, dur: 0.20, type: "square", vol: 0.10 });
    },

    playerDie: function () {
      for (var i = 0; i < 7; i++) {
        burst({ from: 2600 - i * 260, to: 120, dur: 0.16, vol: 0.20, rate: 0.8 + i * 0.1, delay: i * 0.075 });
      }
      tone({ freq: 220, to: 35, dur: 0.75, type: "sawtooth", vol: 0.16 });
    },

    ufo: function () {
      if (muted || !ensure()) return;
      var t = ctx.currentTime;
      var osc = ctx.createOscillator(), lfo = ctx.createOscillator();
      var lfoGain = ctx.createGain(), g = ctx.createGain();
      osc.type = "square"; osc.frequency.value = 620;
      lfo.type = "sine"; lfo.frequency.value = 13;
      lfoGain.gain.value = 190;
      lfo.connect(lfoGain); lfoGain.connect(osc.frequency);
      g.gain.value = 0.055;
      osc.connect(g); g.connect(master);
      osc.start(t); lfo.start(t);
      Sfx._ufo = { osc: osc, lfo: lfo, g: g };
    },

    ufoStop: function () {
      if (!Sfx._ufo || !ctx) return;
      var u = Sfx._ufo, t = ctx.currentTime;
      try {
        u.g.gain.cancelScheduledValues(t);
        u.g.gain.setValueAtTime(u.g.gain.value, t);
        u.g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
        u.osc.stop(t + 0.1); u.lfo.stop(t + 0.1);
      } catch (e) { /* already stopped */ }
      Sfx._ufo = null;
    },

    ufoHit: function () {
      Sfx.ufoStop();
      [880, 1180, 1480, 1780].forEach(function (f, i) {
        tone({ freq: f, dur: 0.09, type: "square", vol: 0.16, delay: i * 0.055 });
      });
      burst({ from: 3200, to: 400, dur: 0.3, vol: 0.2 });
    },

    bunkerHit: function () {
      burst({ from: 900, to: 120, dur: 0.07, vol: 0.10, rate: 1.8 });
    },

    extraLife: function () {
      [523, 659, 784, 1046, 784, 1046].forEach(function (f, i) {
        tone({ freq: f, dur: 0.12, type: "square", vol: 0.16, delay: i * 0.09 });
      });
    },

    start: function () {
      [262, 330, 392, 523].forEach(function (f, i) {
        tone({ freq: f, dur: 0.14, type: "square", vol: 0.18, delay: i * 0.1 });
      });
    },

    gameOver: function () {
      [392, 330, 262, 196, 131].forEach(function (f, i) {
        tone({ freq: f, to: f * 0.9, dur: 0.3, type: "square", vol: 0.18, delay: i * 0.19 });
      });
    }
  };

  global.Sfx = Sfx;
})(typeof window !== "undefined" ? window : this);
