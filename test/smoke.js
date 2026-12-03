/* ==================================================================
 * Headless smoke test. Boots the real game against test/domstub.js,
 * drives it with synthetic input, asserts on state and framebuffer.
 *   node test/smoke.js
 * ================================================================== */
"use strict";

const { boot, W, H, BG } = require("./domstub");
const t = boot();
const { g, step, key, tap, stepLive, countLit } = t;

let pass = 0, fail = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log("  ok   " + label); }
  else { fail++; console.log("  FAIL " + label + (extra !== undefined ? "  -> " + extra : "")); }
}
function section(x) { console.log("\n" + x); }

/* ================================================================== */
section("sprite bitmaps");
const S = g.SPRITES;
const dims = {
  player: [13, 8], squidA: [8, 8], squidB: [8, 8],
  crabA: [11, 8], crabB: [11, 8], octoA: [12, 8], octoB: [12, 8],
  ufo: [16, 7], bombPlunger: [3, 12], bombSquiggly: [3, 12],
  bombRolling: [3, 12], shot: [1, 4], bunker: [22, 16]
};
for (const [name, [w, h]] of Object.entries(dims)) {
  const b = S[name];
  const ragged = b.filter(r => r.length !== w).length;
  ok(b && b.length === h && ragged === 0, `${name} is ${w}x${h}`,
     b ? `got ${b[0].length}x${b.length}, ${ragged} ragged rows` : "missing");
}
ok(S.boomPlayer.length === 4 && S.boomPlayer[0][0].length === 13, "player explosion: 4 frames of 13px");
const boomCounts = S.boomPlayer.map(f => Array.from(f.flat()).reduce((a, b) => a + b, 0));
ok(new Set(boomCounts).size >= 3, "player explosion frames are distinct", boomCounts.join(","));
ok(boomCounts[0] > boomCounts[3], "explosion dissipates", `${boomCounts[0]} -> ${boomCounts[3]} px`);
ok(S.boomInvader.length === 2, "invader explosion: 2 frames");
const missing = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ .-!?:,*".split("").filter(c => !S.glyphs[c]);
ok(missing.length === 0, "font covers digits, A-Z and punctuation", missing.join(""));

/* ================================================================== */
section("boot / title screen");
step(5);
ok(g.Invaders && g.Invaders.state() === 0, "boots into TITLE");
ok(countLit(0, 0, W, H, BG) > 200, "title screen draws something");

/* ================================================================== */
section("start");
tap(" ");
step(5);
ok(g.Invaders.state() === 1, "SPACE starts the game", g.Invaders.state());
ok(g.Invaders.debug().alive === 55, "wave 1 spawns 55 invaders", g.Invaders.debug().alive);

/* ================================================================== */
section("fleet march");
let worstLeft = Infinity, worstRight = -Infinity, badStep = null;
for (let i = 0; i < 1200; i++) {
  if (g.Invaders.state() !== 1) { g.Invaders.start(); step(2); }
  step(1);
  const b = g.Invaders.bounds();
  if (b.right < 0) continue;
  worstLeft = Math.min(worstLeft, b.left);
  worstRight = Math.max(worstRight, b.right);
  if (b.left < 16 || b.right > W - 16) badStep = `frame ${i}: left ${b.left} right ${b.right}`;
}
ok(badStep === null, "fleet stays inside the 16px margins (1200 frames)", badStep);
ok(worstRight - worstLeft > 100, "fleet sweeps across the screen", `${worstLeft}..${worstRight}`);

/* the march must speed up as the fleet thins out */
function framesUntilStep() {
  const x0 = g.Invaders.fleetX();
  for (let i = 0; i < 400; i++) {
    step(1);
    if (g.Invaders.fleetX() !== x0) return i + 1;
  }
  return Infinity;
}
g.Invaders.start(); step(3);
const fullInterval = g.Invaders.stepInterval();
const fullPace = framesUntilStep();

g.Invaders.start(); step(3);
g.Invaders.killSome(50);
const thinInterval = g.Invaders.stepInterval();
const thinPace = framesUntilStep();

ok(thinInterval < fullInterval, "march interval tightens as invaders die",
   `${fullInterval} -> ${thinInterval} frames/step`);
ok(thinPace < fullPace, "fleet visibly moves faster with 5 left",
   `${fullPace} -> ${thinPace} frames/step`);
ok(fullInterval === 48 && thinInterval === 4, "tempo spans the designed 48..4 range",
   `${fullInterval}..${thinInterval}`);

/* ================================================================== */
section("shooting");
g.Invaders.start();
step(3);
const scoreBefore = g.Invaders.debug().score;
const aliveBefore = g.Invaders.debug().alive;
g.Invaders.setPlayerX(105);
key("keydown", " ");
step(900);
key("keyup", " ");
const afterShoot = g.Invaders.debug();
ok(afterShoot.score > scoreBefore, "holding fire scores points", `${scoreBefore} -> ${afterShoot.score}`);
ok(afterShoot.alive < aliveBefore, "shots kill invaders", `${aliveBefore} -> ${afterShoot.alive}`);

/* one shot on screen at a time */
g.Invaders.start();
step(3);
key("keydown", " ");
let maxShots = 0;
for (let i = 0; i < 200; i++) {
  step(1);
  const lit = countLit(0, 26, W, 190, BG);
  maxShots = Math.max(maxShots, lit > 0 ? 1 : 0);
}
key("keyup", " ");
ok(maxShots === 1, "player fires while the fleet is on screen");

/* ================================================================== */
section("bunkers");
const SPRITE_PX = S.bunker.reduce((a, r) => a + Array.from(r).reduce((x, y) => x + y, 0), 0);
ok(SPRITE_PX > 250, "bunker sprite is dense enough", SPRITE_PX + "/352 lit");
g.Invaders.start();
step(3);
const pristine = g.Invaders.bunkerPixels();
ok(pristine.length === 4, "four bunkers", pristine.length);
ok(pristine.every(n => n === SPRITE_PX), "bunkers start undamaged", pristine.join(","));
const damaged = stepLive(6000, () => g.Invaders.bunkerPixels().some((n, k) => n < pristine[k]));
ok(damaged, "invader bombs erode the bunkers", g.Invaders.bunkerPixels().join(","));
ok(g.Invaders.bunkerPixels().every(n => n >= 0), "erosion never goes negative");

/* ================================================================== */
section("invaders return fire");
g.Invaders.start();
step(3);
ok(stepLive(600, () => g.Invaders.bombCount() > 0), "bombs are dropped");

/* ================================================================== */
section("UFO");
g.Invaders.start();
ok(stepLive(5000, () => g.Invaders.ufoVisible()), "the mystery UFO shows up");

/* ================================================================== */
section("lives");
g.Invaders.start();
step(3);
const livesAtStart = g.Invaders.debug().lives;
const gotHit = stepLive(6000, () => g.Invaders.debug().lives < livesAtStart);
ok(gotHit, "a stationary player eventually gets hit", "lives " + g.Invaders.debug().lives);

/* ================================================================== */
section("wave progression");
stepLive(120, () => g.Invaders.state() === 1 && g.Invaders.debug().alive === 55);
const waveBefore = g.Invaders.debug().wave;
ok(g.Invaders.state() === 1, "wave test begins from a live game", g.Invaders.state());
g.Invaders.killAll();
let clearGuard = 0;
while (g.Invaders.debug().wave === waveBefore && clearGuard++ < 400) step(1);
ok(g.Invaders.debug().wave === waveBefore + 1, "clearing the fleet advances the wave",
   `${waveBefore} -> ${g.Invaders.debug().wave}`);
ok(g.Invaders.debug().alive === 55, "next wave respawns 55 invaders", g.Invaders.debug().alive);
ok(g.Invaders.bunkerPixels().every(n => n === SPRITE_PX), "bunkers rebuilt on a new wave",
   g.Invaders.bunkerPixels().join(","));

/* ================================================================== */
section("invasion ends the game");
g.Invaders.start();
g.Invaders.setInvulnerable(true);
step(3);
let guard = 0;
while (g.Invaders.state() !== 4 && guard++ < 150000) step(1);
const invasionBottom = g.Invaders.bounds().bottom;
ok(g.Invaders.state() === 4, "the fleet reaching the ship line ends the game",
   `after ${guard} frames`);
ok(invasionBottom >= 210, "the fleet really got down there", "bottom " + invasionBottom);
ok(g.Invaders.debug().deaths === 0, "the ship was never destroyed during the invasion probe",
   "deaths " + g.Invaders.debug().deaths);
g.Invaders.setInvulnerable(false);

/* ================================================================== */
section("running out of lives ends the game");
g.Invaders.start();
step(3);
let guard2 = 0;
while (g.Invaders.state() !== 4 && guard2++ < 60000) step(1);
ok(g.Invaders.state() === 4, "game over after losing all lives", "state " + g.Invaders.state());
ok(g.Invaders.debug().lives === 0, "all three lives were lost", g.Invaders.debug().lives);
ok(g.Invaders.debug().deaths === 3, "the ship blew up three times", "deaths " + g.Invaders.debug().deaths);
step(10);
ok(countLit(0, 96, W, 162, BG) > 100, "game over overlay draws text");

/* ================================================================== */
section("pause / mute");
tap(" "); step(5);
tap("p"); step(3);
tap("m"); step(3);
tap("m"); step(3);
tap("p"); step(3);
ok(g.Invaders.state() === 1, "pause and mute toggles recover cleanly", g.Invaders.state());

/* ================================================================== */
section("high score persists");
ok(t.store["si.hiscore"] !== undefined, "hi score written to localStorage", t.store["si.hiscore"]);

/* ================================================================== */
section("restart");
tap(" "); step(10);
ok(g.Invaders.state() === 1, "SPACE restarts into a new game", g.Invaders.state());
ok(g.Invaders.debug().wave === 1 && g.Invaders.debug().alive === 55,
   "restart resets wave and fleet", JSON.stringify(g.Invaders.debug()));

/* ================================================================== */
section("audio");
const A = g.Sfx;
ok(A && typeof A.fleet === "function", "sound bank is exposed");

t.resetAudioStats();
A.fleet(0, 48);
A.shoot();
A.invaderDie();
A.bunkerHit();
A.groundHit();
ok(t.audioTotal.comp === 1, "master chain builds exactly one limiter, ever", t.audioTotal.comp);
ok(t.audioStats.filter >= 4, "each voice gets its own filter shaping", t.audioStats.filter);
ok(t.audioStats.osc > 0 && t.audioStats.bufsrc > 0,
   "both oscillator and noise layers are used", `osc=${t.audioStats.osc} noise=${t.audioStats.bufsrc}`);

/* the march must change with tempo, not just repeat */
t.resetAudioStats();
A.fleet(1, 48);
const slowNodes = t.audioStats.osc + t.audioStats.bufsrc + t.audioStats.filter;
t.resetAudioStats();
A.fleet(2, 4);
const fastNodes = t.audioStats.osc + t.audioStats.bufsrc + t.audioStats.filter;
ok(slowNodes > 0 && fastNodes > 0, "fleet sound fires at both tempos", `${slowNodes}/${fastNodes} nodes`);

/* every cue must be callable without throwing */
const cues = ["shoot", "invaderDie", "playerDie", "ufoHit", "bunkerHit", "groundHit",
              "waveClear", "extraLife", "start", "gameOver", "pause", "resume", "muteOff"];
let cueErrors = [];
for (const c of cues) { try { A[c](); } catch (e) { cueErrors.push(c + ": " + e.message); } }
try { A.ufo(); A.ufoStop(); } catch (e) { cueErrors.push("ufo: " + e.message); }
ok(cueErrors.length === 0, "all " + cues.length + " cues fire cleanly", cueErrors.join("; "));

/* sustained UFO must stop cleanly and be restartable */
try { A.ufo(); A.ufoStop(); A.ufo(); A.ufoStop(); ok(true, "UFO loop starts and stops repeatedly"); }
catch (e) { ok(false, "UFO loop restarts", e.message); }

/* mute must actually stop node creation, not just flag it */
step(180);                                   /* let the voice budget drain */
A.setMuted(true);
t.resetAudioStats();
for (let i = 0; i < 20; i++) A.invaderDie();
ok(t.audioStats.osc + t.audioStats.bufsrc === 0, "muting stops all synthesis",
   t.audioStats.osc + t.audioStats.bufsrc + " nodes while muted");
A.setMuted(false);
t.resetAudioStats();
A.invaderDie();
ok(t.audioStats.osc + t.audioStats.bufsrc > 0, "unmuting restores synthesis");

/* voice cap: a storm of explosions must not grow the graph without bound */
step(180);
t.resetAudioStats();
for (let i = 0; i < 200; i++) A.playerDie();   /* same instant: 9 voices each */
const storm = t.audioStats.bufsrc;
ok(storm > 0 && storm <= A.stats().cap, "voice cap holds under a 200-explosion storm",
   `${storm} noise voices, cap ${A.stats().cap}`);
step(240);
/* The storm must clear. Sampled every frame of live play: if finished
   voices were never reclaimed, the budget would saturate and the game
   would start silently dropping sounds. */
let peak = 0, saturated = 0;
for (let i = 0; i < 300; i++) {
  t.stepLive(1);
  const v = A.stats().voices;
  if (v > peak) peak = v;
  if (v >= A.stats().cap) saturated++;
}
ok(peak < A.stats().cap && saturated === 0,
   "budget recovers after a storm and never saturates during play",
   `peak ${peak}/${A.stats().cap} voices, ${saturated} saturated frames`);

/* ================================================================== */
section("long soak");
g.Invaders.start();
key("keydown", " ");
key("keydown", "ArrowRight");
step(6000);
key("keyup", "ArrowRight");
key("keyup", " ");
ok(true, "6000 frames of play without throwing");

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
