/* ------------------------------------------------------------------
 * audio.js -- every sound is synthesised with WebAudio, no assets.
 *
 * Signal chain:
 *   voices -> bus -> limiter -> tame (lowpass) -> master -> speakers
 *
 * The limiter keeps a stack of explosions from clipping, and the lowpass
 * shaves the fizzy top off all those square waves, which is what makes
 * a naive WebAudio chiptune sound harsh on real speakers.
 *
 * Voices are capped: the fleet can demand a new sound every 4 frames
 * late in a wave, and without a cap the graph grows without bound.
 * ------------------------------------------------------------------ */
(function (global) {
  "use strict";

  var ctx = null, bus = null, limiter = null, tame = null, master = null;
  var noiseBuf = null, muted = false;

  var MAX_VOICES = 28;
  var live = [];          /* scheduled end times of playing voices */

  /* ---------------- context + master chain ---------------- */
  function ensure() {
    if (ctx) {
      if (ctx.state === "suspended" && ctx.resume) ctx.resume();
      return true;
    }
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return false;
    try { ctx = new AC(); } catch (e) { return false; }

    master = ctx.createGain();
    master.gain.value = muted ? 0.0001 : 0.78;
    master.connect(ctx.destination);

    /* roll off the square-wave fizz above ~9k */
    tame = ctx.createBiquadFilter();
    tame.type = "lowpass";
    tame.frequency.value = 9000;
    tame.Q.value = 0.6;
    tame.connect(master);

    if (ctx.createDynamicsCompressor) {
      limiter = ctx.createDynamicsCompressor();
      setParam(limiter.threshold, -16);
      setParam(limiter.knee, 12);
      setParam(limiter.ratio, 12);
      setParam(limiter.attack, 0.002);
      setParam(limiter.release, 0.20);
      limiter.connect(tame);
    }

    bus = ctx.createGain();
    bus.gain.value = limiter ? 1.0 : 0.65;   /* no headroom without a limiter */
    bus.connect(limiter || tame);
    return true;
  }

  function setParam(p, v) { if (p) p.value = v; }

  /* ---------------- voice budget ---------------- */
  function claim(endTime) {
    var now = ctx.currentTime;
    var next = [];
    for (var i = 0; i < live.length; i++) if (live[i] > now) next.push(live[i]);
    live = next;
    if (next.length >= MAX_VOICES) return false;
    next.push(endTime);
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

  /* ---------------- primitive layers ---------------- */
  /* Percussive oscillator with an optional pitch sweep. */
  function tone(o) {
    if (muted || !ensure()) return;
    var dur = o.dur, t = ctx.currentTime + (o.delay || 0);
    if (!claim(t + dur)) return;

    var osc = ctx.createOscillator();
    var g = ctx.createGain();
    osc.type = o.type || "square";
    osc.frequency.setValueAtTime(o.freq, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(18, o.to), t + (o.sweep || dur));
    if (o.detune) setParam(osc.detune, o.detune);

    var peak = Math.max(0.0004, o.vol == null ? 0.2 : o.vol);
    var atk = o.attack == null ? 0.005 : o.attack;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + atk);
    if (o.hold) g.gain.setValueAtTime(peak, t + Math.max(atk, dur - o.hold));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    var tail = o.dest || bus;
    if (o.filter) {
      var f = ctx.createBiquadFilter();
      f.type = o.filter;
      setParam(f.frequency, o.cutoff || 1000);
      setParam(f.Q, o.q == null ? 1 : o.q);
      osc.connect(f); f.connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(tail);

    /* optional vibrato, used to give sustained tones a wobble */
    if (o.wobble) {
      var lfo = ctx.createOscillator(), lg = ctx.createGain();
      lfo.type = "sine";
      lfo.frequency.value = o.wobble;
      lg.gain.value = o.wobbleDepth || 12;
      lfo.connect(lg); lg.connect(osc.frequency);
      lfo.start(t); lfo.stop(t + dur + 0.02);
    }

    osc.start(t); osc.stop(t + dur + 0.02);
  }

  /* Filtered noise burst: explosions, crumbs, clicks. */
  function noiseBurst(o) {
    if (muted || !ensure()) return;
    var dur = o.dur, t = ctx.currentTime + (o.delay || 0);
    if (!claim(t + dur)) return;

    var src = ctx.createBufferSource();
    src.buffer = noise();
    src.playbackRate.value = o.rate || 1;

    var f = ctx.createBiquadFilter();
    f.type = o.filter || "lowpass";
    f.frequency.setValueAtTime(o.from == null ? 2400 : o.from, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(Math.max(40, o.to), t + (o.sweep || dur));
    setParam(f.Q, o.q == null ? 1 : o.q);

    var g = ctx.createGain();
    var peak = Math.max(0.0004, o.vol == null ? 0.25 : o.vol);
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    src.connect(f); f.connect(g); g.connect(o.dest || bus);
    src.start(t); src.stop(t + dur + 0.02);
  }

  /* Small pitched UI blip. */
  function blip(freq, dur, vol) {
    tone({ freq: freq, dur: dur || 0.07, vol: vol == null ? 0.12 : vol, type: "square" });
  }

  var FLEET_NOTES = [55, 52, 49, 46];
  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

  /* ---------------- the sound bank ---------------- */
  var Sfx = {
    unlock: ensure,

    isMuted: function () { return muted; },
    setMuted: function (m) {
      muted = !!m;
      if (muted) { Sfx.ufoStop(); live = []; }
      if (ctx && master) {
        var t = ctx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), t);
        master.gain.exponentialRampToValueAtTime(muted ? 0.0001 : 0.78, t + 0.04);
      }
    },

    /* The march. Four descending notes; as the fleet accelerates the
       thump gets shorter and the click on top gets sharper, so speed
       reads as pressure rather than just more noise. */
    fleet: function (step, interval) {
      var u = interval == null ? 0.4 : clamp((48 - interval) / 44, 0, 1);
      var f = FLEET_NOTES[step % 4];
      var dur = 0.17 - 0.08 * u;

      tone({ freq: f, to: f * 0.70, dur: dur, type: "square", vol: 0.17, attack: 0.004 });
      tone({ freq: f * 2.01, to: f * 1.45, dur: dur * 0.55, type: "square", vol: 0.028 + 0.017 * u });
      /* the click that gives the thump its attack */
      noiseBurst({ filter: "bandpass", from: 190 + 260 * u, q: 3.2, dur: 0.03 + 0.015 * u, vol: 0.05 + 0.028 * u });
    },

    /* Player shot: a fast "pew" with a tick on the front. */
    shoot: function () {
      tone({ freq: 1250, to: 320, dur: 0.10, type: "square", vol: 0.22, sweep: 0.07 });
      noiseBurst({ filter: "highpass", from: 3200, dur: 0.025, vol: 0.10, rate: 1.6 });
    },

    /* Invader pop: bright crunch decaying into a low burp. */
    invaderDie: function () {
      noiseBurst({ filter: "bandpass", from: 2600, to: 380, q: 1.4, dur: 0.26, vol: 0.33, rate: 1.3 });
      tone({ freq: 380, to: 95, dur: 0.20, type: "square", vol: 0.115 });
      tone({ freq: 150, to: 58, dur: 0.16, type: "triangle", vol: 0.13 });
    },

    /* Player death: a descending sputter over a dying saw, ending in a thud. */
    playerDie: function () {
      for (var i = 0; i < 7; i++) {
        noiseBurst({
          filter: "lowpass", from: 2500 - i * 280, to: 130,
          dur: 0.17, vol: 0.38, rate: 0.8 + i * 0.12, delay: i * 0.072
        });
      }
      tone({ freq: 240, to: 32, dur: 0.80, type: "sawtooth", vol: 0.30, wobble: 9, wobbleDepth: 14 });
      tone({ freq: 95, to: 34, dur: 0.55, type: "sine", vol: 0.40, delay: 0.18 });
    },

    /* Mystery UFO: two detuned squares, FM warble plus tremolo. */
    ufo: function () {
      if (muted || !ensure()) return;
      if (Sfx._ufo) return;                 /* one UFO at a time */
      var t = ctx.currentTime;

      /* Deliberately outside the voice budget: it is a sustained loop, not
         a one-shot, and there can only ever be one of it. Charging it a slot
         would leak that slot for as long as the UFO is on screen. */
      var g = ctx.createGain();
      g.gain.value = 0.035;

      var trem = ctx.createOscillator(), tg = ctx.createGain();
      trem.type = "sine"; trem.frequency.value = 11; tg.gain.value = 0.020;
      trem.connect(tg); tg.connect(g.gain);

      var warble = ctx.createOscillator(), wg = ctx.createGain();
      warble.type = "sine"; warble.frequency.value = 13.5; wg.gain.value = 200;

      var a = ctx.createOscillator(), b = ctx.createOscillator();
      a.type = "square"; b.type = "square";
      a.frequency.value = 618; b.frequency.value = 627;
      setParam(b.detune, 18);
      warble.connect(wg);
      wg.connect(a.frequency); wg.connect(b.frequency);

      a.connect(g); b.connect(g); g.connect(bus);
      a.start(t); b.start(t); trem.start(t); warble.start(t);
      Sfx._ufo = { nodes: [a, b, trem, warble], g: g };
    },

    ufoStop: function () {
      if (!Sfx._ufo || !ctx) return;
      var u = Sfx._ufo, t = ctx.currentTime;
      try {
        u.g.gain.cancelScheduledValues(t);
        u.g.gain.setValueAtTime(Math.max(0.0001, u.g.gain.value), t);
        u.g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
        for (var i = 0; i < u.nodes.length; i++) u.nodes[i].stop(t + 0.09);
      } catch (e) { /* already stopped */ }
      Sfx._ufo = null;
    },

    ufoHit: function () {
      Sfx.ufoStop();
      [880, 1175, 1480, 1975].forEach(function (f, i) {
        tone({ freq: f, dur: 0.09, type: "square", vol: 0.19, delay: i * 0.052 });
      });
      noiseBurst({ filter: "bandpass", from: 3400, to: 500, q: 1.1, dur: 0.30, vol: 0.23 });
    },

    /* Bunker crumb: tiny, dry, mid-range. Deliberately quiet - this fires
       constantly and a loud one would be unbearable. */
    bunkerHit: function () {
      noiseBurst({ filter: "bandpass", from: 1150, to: 700, q: 2.2, dur: 0.05, vol: 0.34, rate: 1.9 });
    },

    /* Bomb landing on the ground line: a low thud, not a crumb. */
    groundHit: function () {
      noiseBurst({ filter: "lowpass", from: 300, to: 90, dur: 0.13, vol: 0.17, rate: 0.6 });
      tone({ freq: 105, to: 48, dur: 0.14, type: "sine", vol: 0.16 });
    },

    /* Wave cleared: rising fanfare. */
    waveClear: function () {
      [523, 659, 784, 1046, 1318].forEach(function (f, i) {
        tone({ freq: f, dur: 0.13, type: "square", vol: 0.18, delay: i * 0.085, attack: 0.004 });
        tone({ freq: f / 2, dur: 0.13, type: "triangle", vol: 0.09, delay: i * 0.085 });
      });
    },

    /* Extra life: brighter, quicker fanfare than the wave clear. */
    extraLife: function () {
      [659, 880, 1175, 1568].forEach(function (f, i) {
        tone({ freq: f, dur: 0.10, type: "square", vol: 0.22, delay: i * 0.07 });
      });
      noiseBurst({ filter: "highpass", from: 4200, dur: 0.18, vol: 0.08, delay: 0.28, rate: 1.4 });
    },

    start: function () {
      [262, 330, 392, 523].forEach(function (f, i) {
        tone({ freq: f, dur: 0.13, type: "square", vol: 0.23, delay: i * 0.095, attack: 0.004 });
      });
    },

    gameOver: function () {
      [392, 330, 262, 196, 131].forEach(function (f, i) {
        tone({ freq: f, to: f * 0.88, dur: 0.30, type: "square", vol: 0.21, delay: i * 0.185 });
      });
      tone({ freq: 65, to: 30, dur: 1.1, type: "sine", vol: 0.22, delay: 0.4 });
    },

    pause: function () { blip(720, 0.06, 0.10); },
    resume: function () { blip(960, 0.06, 0.10); },
    muteOn: function () { blip(300, 0.09, 0.11); },
    muteOff: function () { blip(900, 0.09, 0.11); },

    /* test/diagnostic introspection */
    stats: function () {
      return { voices: live.length, cap: MAX_VOICES, muted: muted, ready: !!ctx };
    }
  };

  global.Sfx = Sfx;
})(typeof window !== "undefined" ? window : this);
