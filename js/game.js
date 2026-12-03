/* ==================================================================
 * SPACE INVADERS -- retro build
 * 224x256 internal resolution (Taito, 1978), integer-scaled, 60Hz
 * fixed timestep. Fleet marches as one unit and accelerates as it
 * thins out; bunkers erode pixel by pixel; UFO pays 50/100/150/300.
 * ================================================================== */
(function (global) {
  "use strict";

  /* ---------------- playfield geometry ---------------- */
  var W = 224, H = 256, MARGIN = 16;
  var COLS = 11, ROWS = 5;
  var CELL_W = 14, CELL_H = 8, DROP = 8, STEP_X = 2;
  var FLEET_TOP = 64;
  var PLAYER_Y = 216, PLAYER_SPEED = 1.25;
  var BUNKER_Y = 192, BUNKER_W = 22, BUNKER_H = 16;
  var GROUND_Y = 232;
  var SHOT_SPEED = 6, BOMB_SPEED = 2.2;
  var UFO_Y = 40, UFO_SPEED = 0.75;
  var STEP_BASE = 48, STEP_MIN = 4;
  var HS_KEY = "si.hiscore";

  var C = {
    bg: "#04070a",
    white: "#e8f6ff",
    green: "#8dff5a",
    cyan: "#6fd8ff",
    amber: "#ffcb6b",
    orange: "#ff9d4d",
    red: "#ff5c5c",
    dim: "#2c5421"
  };

  /* ---------------- canvas ---------------- */
  var canvas = document.getElementById("c");
  var g = canvas.getContext("2d", { alpha: false });
  g.imageSmoothingEnabled = false;

  function fit() {
    var availW = global.innerWidth - 40;
    var availH = global.innerHeight - 70;
    var s = Math.max(1, Math.floor(Math.min(availW / W, availH / H)));
    canvas.style.width = (W * s) + "px";
    canvas.style.height = (H * s) + "px";
  }
  global.addEventListener("resize", fit);
  fit();

  /* ---------------- state ---------------- */
  var ST = { TITLE: 0, PLAYING: 1, PLAYER_DEAD: 2, WAVE_CLEAR: 3, GAME_OVER: 4 };
  var state = ST.TITLE;
  var paused = false;
  var godMode = false;
  var frameCount = 0, freeze = 0;

  var score = 0, hiScore = 0, prevHi = 0, lives = 3, wave = 1, nextAdvance = 1000;
  var deaths = 0;
  var invaders = [], invadersAlive = 0;
  var fleetX = 0, fleetY = 0, fleetDir = 1, stepTimer = 0, stepIndex = 0, frameFlip = 0;
  var player = { x: 0, alive: true, invuln: 0 };
  var shot = null, bombs = [], bunkers = [];
  var ufo = { active: false, x: 0, dir: 1, alive: false, timer: 900 };
  var shotsFired = 0;
  var booms = [];
  var ufoScoreShown = null, ufoScoreTimer = 0, ufoScoreX = 0;

  try { hiScore = parseInt(global.localStorage.getItem(HS_KEY), 10) || 0; } catch (e) { hiScore = 0; }

  /* ---------------- drawing helpers ---------------- */
  function drawBmp(bmp, x, y, color) {
    var w = bmp[0].length, r, c, run;
    g.fillStyle = color;
    for (r = 0; r < bmp.length; r++) {
      var row = bmp[r];
      run = 0;
      for (c = 0; c <= w; c++) {
        if (c < w && row[c]) { run++; }
        else if (run) { g.fillRect(x + c - run, y + r, run, 1); run = 0; }
      }
    }
  }

  function glyph(ch) {
    return SPRITES.glyphs[ch] || SPRITES.glyphs["?"];
  }

  function textWidth(str, tracking) {
    return str.length * (5 + (tracking == null ? 1 : tracking));
  }

  function text(str, x, y, color, tracking) {
    str = String(str).toUpperCase();
    var cx = x;
    g.fillStyle = color;
    for (var i = 0; i < str.length; i++) {
      var gl = glyph(str[i]);
      for (var r = 0; r < 7; r++) {
        var row = gl[r], run = 0;
        for (var c = 0; c <= 5; c++) {
          if (c < 5 && row[c]) { run++; }
          else if (run) { g.fillRect(cx + c - run, y + r, run, 1); run = 0; }
        }
      }
      cx += 5 + (tracking == null ? 1 : tracking);
    }
  }

  function textCentered(str, y, color, tracking) {
    text(str, Math.round((W - textWidth(str, tracking)) / 2), y, color, tracking);
  }

  function pad(n, len) {
    var s = String(n);
    while (s.length < len) s = " " + s;
    return s;
  }

  /* ---------------- bunkers ---------------- */
  function makeBunkers() {
    bunkers = [];
    for (var i = 0; i < 4; i++) {
      var src = SPRITES.bunker;
      var data = new Uint8Array(BUNKER_W * BUNKER_H);
      for (var y = 0; y < BUNKER_H; y++) {
        for (var x = 0; x < BUNKER_W; x++) data[y * BUNKER_W + x] = src[y][x];
      }
      bunkers.push({ x: 38 + i * 42, y: BUNKER_Y, data: data });
    }
  }

  function bunkerPixel(b, x, y) {
    if (x < 0 || x >= BUNKER_W || y < 0 || y >= BUNKER_H) return 0;
    return b.data[y * BUNKER_W + x];
  }

  function bunkerHitAt(px, py) {
    var fx = Math.floor(px), fy = Math.floor(py);
    for (var i = 0; i < bunkers.length; i++) {
      var b = bunkers[i];
      var lx = fx - b.x, ly = fy - b.y;
      if (lx >= 0 && lx < BUNKER_W && ly >= 0 && ly < BUNKER_H && bunkerPixel(b, lx, ly)) {
        return { bunker: b, lx: lx, ly: ly };
      }
    }
    return null;
  }

  /* Carve a ragged crater, biased deeper along the bullet's travel. */
  function erode(b, lx, ly, radius, dirX, dirY) {
    for (var dy = -radius; dy <= radius; dy++) {
      for (var dx = -radius; dx <= radius; dx++) {
        var x = lx + dx, y = ly + dy;
        if (x < 0 || x >= BUNKER_W || y < 0 || y >= BUNKER_H) continue;
        var ox = dx - dirX * 1.1, oy = dy - dirY * 0.9;
        var d = Math.sqrt(ox * ox + oy * oy);
        if (d > radius) continue;
        var p = 0.45 + 0.5 * (1 - d / radius);
        if (Math.random() < p) b.data[y * BUNKER_W + x] = 0;
      }
    }
  }

  /* ---------------- fleet ---------------- */
  function invaderSprite(inv, flip) {
    if (inv.kind === 0) return flip ? SPRITES.squidB : SPRITES.squidA;
    if (inv.kind === 1) return flip ? SPRITES.crabB : SPRITES.crabA;
    return flip ? SPRITES.octoB : SPRITES.octoA;
  }
  function invaderColor(inv) {
    return inv.kind === 0 ? C.green : inv.kind === 1 ? C.cyan : C.orange;
  }
  function invaderPoints(inv) {
    return inv.kind === 0 ? 30 : inv.kind === 1 ? 20 : 10;
  }

  function newWave() {
    invaders = [];
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        invaders.push({
          row: r, col: c, alive: true,
          kind: r === 0 ? 0 : (r <= 3 ? 1 : 2)
        });
      }
    }
    invadersAlive = COLS * ROWS;
    /* centre the formation so it can march equally far either way */
    fleetX = Math.round((W - ((COLS - 1) * CELL_W + 12)) / 2);
    fleetY = FLEET_TOP + Math.min(wave - 1, 6) * 6;
    fleetDir = 1;
    stepTimer = 0;
    stepIndex = 0;
    frameFlip = 0;
    bombs = [];
    booms = [];
    shot = null;
    ufo.active = false; ufo.alive = false;
    Sfx.ufoStop();
    ufo.timer = 700 + Math.floor(Math.random() * 700);
    shotsFired = 0;
    bombTimer = 90;
    makeBunkers();
    player.x = Math.round((W - 13) / 2);
    player.alive = true;
    player.invuln = 60;
  }

  function invX(inv) { return fleetX + inv.col * CELL_W; }
  function invY(inv) { return fleetY + inv.row * CELL_H; }

  function fleetBounds() {
    var left = 1e9, right = -1e9, top = 1e9, bottom = -1e9;
    for (var i = 0; i < invaders.length; i++) {
      var inv = invaders[i];
      if (!inv.alive) continue;
      var bmp = invaderSprite(inv, false);
      var x = invX(inv), y = invY(inv);
      if (x < left) left = x;
      if (x + bmp[0].length > right) right = x + bmp[0].length;
      if (y < top) top = y;
      if (y + bmp.length > bottom) bottom = y + bmp.length;
    }
    return { left: left, right: right, top: top, bottom: bottom };
  }

  function stepInterval() {
    var base = STEP_BASE * (invadersAlive / (COLS * ROWS));
    base -= (wave - 1) * 2;
    return Math.max(STEP_MIN, Math.round(base));
  }

  function stepFleet() {
    var b = fleetBounds();
    if (b.right < 0) return;
    if (fleetDir > 0 && b.right + STEP_X > W - MARGIN) {
      fleetDir = -1; fleetY += DROP;
    } else if (fleetDir < 0 && b.left - STEP_X < MARGIN) {
      fleetDir = 1; fleetY += DROP;
    } else {
      fleetX += STEP_X * fleetDir;
    }
    frameFlip ^= 1;
    Sfx.fleet(stepIndex++, stepInterval());

    /* invaders chew through any bunker they march over */
    var bb = fleetBounds();
    if (bb.bottom >= BUNKER_Y && bb.top <= BUNKER_Y + BUNKER_H) {
      for (var i = 0; i < invaders.length; i++) {
        var inv = invaders[i];
        if (!inv.alive) continue;
        var bmp = invaderSprite(inv, false);
        var ix = invX(inv), iy = invY(inv), iw = bmp[0].length, ih = bmp.length;
        if (iy + ih < BUNKER_Y || iy > BUNKER_Y + BUNKER_H) continue;
        for (var b = 0; b < bunkers.length; b++) {
          var bk = bunkers[b];
          if (bk.x > ix + iw || bk.x + BUNKER_W < ix) continue;
          for (var py = 0; py < BUNKER_H; py++) {
            var wy = bk.y + py;
            if (wy < iy || wy >= iy + ih) continue;
            for (var px = 0; px < BUNKER_W; px++) {
              var idx = py * BUNKER_W + px;
              if (!bk.data[idx]) continue;
              var wx = bk.x + px;
              if (wx >= ix && wx < ix + iw) bk.data[idx] = 0;
            }
          }
        }
      }
    }

    if (b.bottom >= PLAYER_Y + 3) {
      lives = 0;
      gameOver();
    }
  }

  /* ---------------- invaders shooting ---------------- */
  var bombTimer = 60;

  function bottomInvaders() {
    var byCol = {};
    for (var i = 0; i < invaders.length; i++) {
      var inv = invaders[i];
      if (!inv.alive) continue;
      var cur = byCol[inv.col];
      if (!cur || inv.row > cur.row) byCol[inv.col] = inv;
    }
    var list = [];
    for (var k in byCol) list.push(byCol[k]);
    return list;
  }

  function fireBomb() {
    var shooters = bottomInvaders();
    if (!shooters.length) return;
    var inv = shooters[Math.floor(Math.random() * shooters.length)];
    var bmp = invaderSprite(inv, false);
    var kind = Math.floor(Math.random() * 3);
    bombs.push({
      x: invX(inv) + Math.floor(bmp[0].length / 2) - 1,
      y: invY(inv) + bmp.length,
      kind: kind,
      anim: 0
    });
  }

  var BOMB_SPRITES = ["bombPlunger", "bombSquiggly", "bombRolling"];

  /* ---------------- UFO ---------------- */
  function spawnUfo() {
    ufo.active = true;
    ufo.alive = true;
    ufo.dir = Math.random() < 0.5 ? 1 : -1;
    ufo.x = ufo.dir > 0 ? -16 : W;
    Sfx.ufo();
  }

  function ufoScore() {
    /* arcade: 50/100/150/300 by shot count parity */
    var n = shotsFired % 15;
    if (n === 3 || n === 10) return 300;
    if (n === 1 || n === 8) return 150;
    if (n % 2 === 0) return 100;
    return 50;
  }

  /* ---------------- lifecycle ---------------- */
  function addScore(n) {
    score += n;
    if (score > hiScore) {
      hiScore = score;
      try { global.localStorage.setItem(HS_KEY, String(hiScore)); } catch (e) {}
    }
    while (score >= nextAdvance) {
      nextAdvance += 1000;
      lives++;
      Sfx.extraLife();
    }
  }

  function startGame() {
    score = 0; lives = 3; wave = 1; nextAdvance = 1000;
    prevHi = hiScore;
    deaths = 0;
    groundScars.length = 0;
    newWave();
    state = ST.PLAYING;
    paused = false;
    freeze = 0;
    Sfx.start();
  }

  function killPlayer() {
    if (!player.alive) return;
    deaths++;
    player.alive = false;
    player.invuln = 0;
    bombs.length = 0;
    shot = null;
    booms.push({ x: player.x, y: PLAYER_Y, bmp: SPRITES.boomPlayer, tick: 0, player: true });
    Sfx.playerDie();
    state = ST.PLAYER_DEAD;
    freeze = 75;
  }

  function gameOver() {
    ufo.active = false;
    ufo.alive = false;
    bombs.length = 0;
    shot = null;
    Sfx.ufoStop();
    Sfx.gameOver();
    state = ST.GAME_OVER;
    freeze = 0;
  }

  /* ---------------- update ---------------- */
  function update() {
    frameCount++;

    if (state === ST.TITLE || state === ST.GAME_OVER) {
      if (frameCount % 16 === 0) frameFlip ^= 1;
      return;
    }

    if (freeze > 0) {
      freeze--;
      for (var i = 0; i < booms.length; i++) {
        booms[i].tick++;
        if (booms[i].player && booms[i].tick % 6 === 0) Sfx.bunkerHit();
      }
      if (freeze === 0) {
        if (state === ST.PLAYER_DEAD) {
          if (lives > 0) {
            player.alive = true;
            player.x = Math.round((W - 13) / 2);
            player.invuln = 90;
            bombs.length = 0;
            state = ST.PLAYING;
          } else {
            gameOver();
          }
        } else if (state === ST.WAVE_CLEAR) {
          wave++;
          newWave();
          state = ST.PLAYING;
        }
      }
      return;
    }

    if (state !== ST.PLAYING || paused) return;

    /* --- player --- */
    if (player.alive) {
      if (keys.left) player.x -= PLAYER_SPEED;
      if (keys.right) player.x += PLAYER_SPEED;
      if (player.x < MARGIN) player.x = MARGIN;
      if (player.x > W - MARGIN - 13) player.x = W - MARGIN - 13;
      if (player.invuln > 0) player.invuln--;
      if (keys.fire && !shot) {
        shot = { x: Math.round(player.x + 6), y: PLAYER_Y - 4 };
        shotsFired++;
        Sfx.shoot();
      }
    }

    /* --- player shot --- */
    if (shot) {
      shot.y -= SHOT_SPEED;
      var hit = false;

      if (shot.y < 16) { hit = true; }

      /* UFO */
      if (!hit && ufo.alive &&
          shot.x >= ufo.x && shot.x <= ufo.x + 15 &&
          shot.y <= UFO_Y + 6 && shot.y + 3 >= UFO_Y) {
        ufo.alive = false;
        ufo.active = false;
        ufoScoreX = Math.round(ufo.x);
        var pts = ufoScore();
        addScore(pts);
        ufoScoreShown = pts; ufoScoreTimer = 90;
        booms.push({ x: ufo.x - 1, y: UFO_Y, bmp: SPRITES.boomInvader, tick: 0 });
        Sfx.ufoHit();
        hit = true;
      }

      /* invaders */
      if (!hit) {
        for (var a = 0; a < invaders.length; a++) {
          var inv = invaders[a];
          if (!inv.alive) continue;
          var bmp = invaderSprite(inv, false);
          var iw = bmp[0].length, ih = bmp.length;
          var ix = invX(inv), iy = invY(inv);
          if (shot.x >= ix && shot.x < ix + iw &&
              shot.y < iy + ih && shot.y + 3 >= iy) {
            inv.alive = false;
            invadersAlive--;
            addScore(invaderPoints(inv));
            booms.push({ x: ix - 1, y: iy, bmp: SPRITES.boomInvader, tick: 0 });
            Sfx.invaderDie();
            hit = true;
            break;
          }
        }
      }

      /* bunkers */
      if (!hit) {
        for (var b = 0; b < 4 && !hit; b++) {
          var bk = bunkers[b];
          for (var py = 0; py < 4 && !hit; py++) {
            var h = bunkerHitAt(shot.x, shot.y + py);
            if (h) {
              erode(h.bunker, h.lx, h.ly, 3, 0, -1);
              Sfx.bunkerHit();
              hit = true;
            }
          }
        }
      }

      if (hit) shot = null;
    }

    /* --- fleet march --- */
    stepTimer++;
    if (stepTimer >= stepInterval()) { stepTimer = 0; stepFleet(); }

    /* --- invader bombs --- */
    bombTimer--;
    if (bombTimer <= 0 && bombs.length < Math.min(3, 1 + Math.floor(wave / 2))) {
      fireBomb();
      var gap = Math.max(22, 95 - wave * 8) * Math.max(0.35, invadersAlive / (COLS * ROWS));
      bombTimer = Math.round(gap * (0.5 + Math.random()));
    }

    for (var i2 = bombs.length - 1; i2 >= 0; i2--) {
      var bo = bombs[i2];
      bo.y += BOMB_SPEED;
      bo.anim++;
      var dead = false;

      if (bo.y > GROUND_Y) {
        erodeGroundAt(bo.x, bo.y);
        dead = true;
      }

      if (!dead) {
        for (var q = 0; q < 12 && !dead; q++) {
          for (var cx = 0; cx < 3 && !dead; cx++) {
            var hh = bunkerHitAt(bo.x + cx, bo.y + q);
            if (hh) {
              erode(hh.bunker, hh.lx, hh.ly, 3, 0, 1);
              Sfx.bunkerHit();
              dead = true;
            }
          }
        }
      }

      if (!dead && player.alive && player.invuln <= 0 && !godMode &&
          bo.x + 2 >= player.x && bo.x <= player.x + 12 &&
          bo.y + 11 >= PLAYER_Y + 3 && bo.y <= PLAYER_Y + 7) {
        lives--;
        killPlayer();
        dead = true;
      }

      if (dead) bombs.splice(i2, 1);
    }

    /* --- UFO --- */
    if (ufo.active) {
      ufo.x += UFO_SPEED * ufo.dir;
      if (ufo.x > W + 16 || ufo.x < -17) {
        ufo.active = false;
        ufo.timer = 900 + Math.floor(Math.random() * 1200);
        Sfx.ufoStop();
      }
    } else {
      ufo.timer--;
      if (ufo.timer <= 0 && invadersAlive > 3) spawnUfo();
    }
    if (ufoScoreTimer > 0) ufoScoreTimer--;

    /* --- explosions --- */
    for (var e = booms.length - 1; e >= 0; e--) {
      booms[e].tick++;
      var maxT = booms[e].player ? 48 : 18;
      if (booms[e].tick > maxT) booms.splice(e, 1);
    }

    /* --- wave cleared --- */
    if (invadersAlive === 0 && state === ST.PLAYING) {
      Sfx.ufoStop();
      Sfx.waveClear();
      state = ST.WAVE_CLEAR;
      freeze = 80;
    }
  }

  /* small scorch when a bomb lands on the ground line */
  var groundScars = [];
  function erodeGroundAt(x) {
    groundScars.push({ x: x, life: 40 });
    if (groundScars.length > 24) groundScars.shift();
    Sfx.groundHit();
  }

  /* ---------------- render ---------------- */
  function render() {
    g.fillStyle = C.bg;
    g.fillRect(0, 0, W, H);

    if (state === ST.TITLE) { renderTitle(); return; }

    renderHud();
    renderBunkers();
    renderInvaders();
    renderUfo();
    renderBombs();
    renderShot();
    renderBooms();
    renderGround();
    renderPlayer();

    if (state === ST.WAVE_CLEAR) {
      textCentered("WAVE " + wave + " CLEARED", 120, C.amber);
    }
    if (state === ST.GAME_OVER) renderGameOver();
    if (paused && state === ST.PLAYING) {
      g.fillStyle = "rgba(0,0,0,.65)";
      g.fillRect(0, 110, W, 26);
      textCentered("PAUSED", 119, C.amber);
    }
  }

  function renderHud() {
    text("SCORE ADVANCE", 16, 4, C.white);
    text(pad(hiScore, 5), 100, 4, C.red);
    text("SCORE", 140, 4, C.white);
    text(pad(score, 5), 178, 4, C.white);
    text("HI", 16, 14, C.dim);
    text(pad(hiScore, 5), 34, 14, C.dim);
    text("WAVE", 140, 14, C.dim);
    text(pad(wave, 2), 178, 14, C.dim);
    g.fillStyle = C.dim;
    g.fillRect(0, 24, W, 1);
  }

  function renderGround() {
    g.fillStyle = C.green;
    g.fillRect(0, GROUND_Y, W, 1);
    for (var i = 0; i < groundScars.length; i++) {
      var s = groundScars[i];
      g.fillStyle = s.life > 20 ? C.orange : C.dim;
      g.fillRect(s.x - 1, GROUND_Y, 3, 1);
      s.life--;
    }
    groundScars = groundScars.filter(function (s) { return s.life > 0; });

    /* remaining lives */
    text(String(lives), 16, 240, C.white);
    for (var i2 = 0; i2 < Math.min(lives - 1, 5); i2++) {
      drawBmp(SPRITES.player, 30 + i2 * 16, 240, C.white);
    }
    text("CREDIT 00", 152, 240, C.dim);
  }

  function renderPlayer() {
    if (!player.alive) return;
    if (player.invuln > 0 && Math.floor(frameCount / 4) % 2 === 0) return;
    drawBmp(SPRITES.player, Math.round(player.x), PLAYER_Y, C.green);
  }

  function renderInvaders() {
    for (var i = 0; i < invaders.length; i++) {
      var inv = invaders[i];
      if (!inv.alive) continue;
      drawBmp(invaderSprite(inv, frameFlip === 1), invX(inv), invY(inv), invaderColor(inv));
    }
  }

  function renderUfo() {
    if (ufo.active && ufo.alive) {
      drawBmp(SPRITES.ufo, Math.round(ufo.x), UFO_Y, C.red);
    }
    if (ufoScoreTimer > 0) {
      text(String(ufoScoreShown), ufoScoreX + 4, UFO_Y + 1, C.amber);
    }
  }

  function renderBombs() {
    for (var i = 0; i < bombs.length; i++) {
      var bo = bombs[i];
      var name = BOMB_SPRITES[bo.kind];
      var bmp = SPRITES[name];
      /* squiggly/rolling bombs animate by cycling their rows */
      var offset = bo.kind === 0 ? 0 : Math.floor(bo.anim / 4) % bmp.length;
      g.fillStyle = C.white;
      for (var r = 0; r < 12; r++) {
        var row = bmp[(r + offset) % bmp.length];
        for (var c = 0; c < 3; c++) if (row[c]) g.fillRect(bo.x + c, bo.y + r, 1, 1);
      }
    }
  }

  function renderShot() {
    if (!shot) return;
    drawBmp(SPRITES.shot, shot.x, shot.y, C.white);
  }

  function renderBunkers() {
    for (var b = 0; b < bunkers.length; b++) {
      var bk = bunkers[b];
      g.fillStyle = C.green;
      for (var y = 0; y < BUNKER_H; y++) {
        var run = 0;
        for (var x = 0; x <= BUNKER_W; x++) {
          if (x < BUNKER_W && bk.data[y * BUNKER_W + x]) { run++; }
          else if (run) { g.fillRect(bk.x + x - run, bk.y + y, run, 1); run = 0; }
        }
      }
    }
  }

  function renderBooms() {
    for (var i = 0; i < booms.length; i++) {
      var bo = booms[i];
      var frames = Array.isArray(bo.bmp) ? bo.bmp : [bo.bmp];
      var idx;
      if (bo.player) idx = Math.min(frames.length - 1, Math.floor(bo.tick / 6));
      else idx = Math.floor(bo.tick / 5) % frames.length;
      drawBmp(frames[idx], bo.x, bo.y, bo.player ? C.white : C.amber);
    }
  }

  function scoreTable(y) {
    /* sprites right-aligned on x=84, labels start at x=90,
       so the whole block is centred on the 224px screen */
    drawBmp(SPRITES.ufo, 68, y, C.red);
    text("? ? ? ?", 90, y + 1, C.amber);

    drawBmp(SPRITES.squidA, 76, y + 12, C.green);
    text("= 30 POINTS", 90, y + 13, C.white);

    drawBmp(SPRITES.crabA, 73, y + 24, C.cyan);
    text("= 20 POINTS", 90, y + 25, C.white);

    drawBmp(SPRITES.octoA, 72, y + 36, C.orange);
    text("= 10 POINTS", 90, y + 37, C.white);
  }

  function renderTitle() {
    textCentered("SPACE INVADERS", 22, C.green, 2);
    textCentered("SCORE ADVANCE TABLE", 40, C.white);
    scoreTable(54);

    g.fillStyle = C.dim;
    g.fillRect(24, 108, W - 48, 1);

    textCentered("A SQUAD OF INVADERS IS MARCHING", 116, C.white);
    textCentered("ON EARTH. YOU ARE THE LAST", 126, C.white);
    textCentered("DEFENCE.", 136, C.white);

    textCentered("PRESS SPACE TO START", 158, Math.floor(frameCount / 24) % 2 ? C.amber : C.white);

    textCentered("ARROWS OR A D MOVE   SPACE FIRES", 178, C.dim);
    textCentered("P PAUSE   M SOUND", 188, C.dim);

    /* decorative marching squad */
    var flip = frameFlip === 1;
    for (var i = 0; i < 5; i++) {
      var x = 24 + i * 38 + Math.round(Math.sin(frameCount / 30 + i) * 3);
      var kind = i % 3;
      var bmp = kind === 0 ? (flip ? SPRITES.squidB : SPRITES.squidA)
              : kind === 1 ? (flip ? SPRITES.crabB : SPRITES.crabA)
              : (flip ? SPRITES.octoB : SPRITES.octoA);
      drawBmp(bmp, x, 204, kind === 0 ? C.green : kind === 1 ? C.cyan : C.orange);
    }

    text("HI SCORE", 16, 240, C.dim);
    text(pad(hiScore, 5), 70, 240, C.red);
  }

  function renderGameOver() {
    g.fillStyle = "rgba(0,0,0,.72)";
    g.fillRect(0, 96, W, 66);
    textCentered("GAME OVER", 106, C.red, 2);
    textCentered("FINAL SCORE " + score, 122, C.white);
    if (score > prevHi) textCentered("NEW HIGH SCORE!", 134, C.amber);
    textCentered("PRESS SPACE TO PLAY AGAIN", 150, Math.floor(frameCount / 24) % 2 ? C.amber : C.white);
  }

  /* ---------------- input ---------------- */
  var keys = { left: false, right: false, fire: false };

  function press(action) {
    Sfx.unlock();
    if (action === "start") {
      if (state === ST.TITLE || state === ST.GAME_OVER) startGame();
    } else if (action === "pause") {
      if (state === ST.PLAYING) {
        paused = !paused;
        if (paused) Sfx.pause(); else Sfx.resume();
      }
    } else if (action === "mute") {
      var m = !Sfx.isMuted();
      if (m) { Sfx.muteOn(); Sfx.setMuted(true); }   /* blip first: it is the farewell */
      else { Sfx.setMuted(false); Sfx.muteOff(); }
    }
  }

  document.addEventListener("keydown", function (e) {
    var k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "].indexOf(e.key) >= 0) e.preventDefault();
    if (k === "ArrowLeft" || k === "a") keys.left = true;
    else if (k === "ArrowRight" || k === "d") keys.right = true;
    else if (k === " " || k === "ArrowUp" || k === "w") { keys.fire = true; press("start"); }
    else if (k === "p") press("pause");
    else if (k === "m") press("mute");
    else if (k === "Enter") press("start");
  });

  document.addEventListener("keyup", function (e) {
    var k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === "ArrowLeft" || k === "a") keys.left = false;
    else if (k === "ArrowRight" || k === "d") keys.right = false;
    else if (k === " " || k === "ArrowUp" || k === "w") keys.fire = false;
  });

  /* touch: left/right half moves, tap anywhere fires */
  function touchHandler(e) {
    e.preventDefault();
    Sfx.unlock();
    if (state === ST.TITLE || state === ST.GAME_OVER) { startGame(); return; }
    keys.left = keys.right = false;
    for (var i = 0; i < e.touches.length; i++) {
      var t = e.touches[i];
      var r = canvas.getBoundingClientRect();
      if (t.clientX - r.left < r.width / 2) keys.left = true; else keys.right = true;
    }
    keys.fire = e.touches.length > 0;
  }
  function touchEnd(e) {
    e.preventDefault();
    keys.left = keys.right = keys.fire = false;
    if (e.touches.length) touchHandler(e);
  }
  canvas.addEventListener("touchstart", touchHandler, { passive: false });
  canvas.addEventListener("touchmove", touchHandler, { passive: false });
  canvas.addEventListener("touchend", touchEnd, { passive: false });
  canvas.addEventListener("touchcancel", touchEnd, { passive: false });
  canvas.addEventListener("mousedown", function () { Sfx.unlock(); });

  /* ---------------- loop ---------------- */
  var STEP_MS = 1000 / 60, acc = 0, last = 0;
  function loop(now) {
    requestAnimationFrame(loop);
    if (!last) last = now;
    acc += Math.min(120, now - last);
    last = now;
    while (acc >= STEP_MS) { update(); acc -= STEP_MS; }
    render();
  }

  /* idle fleet on the title screen so render() has sane data */
  newWave();
  state = ST.TITLE;
  requestAnimationFrame(loop);

  global.Invaders = {
    start: startGame,
    state: function () { return state; },
    debug: function () {
      return { score: score, lives: lives, wave: wave, alive: invadersAlive, state: state, deaths: deaths };
    },

    /* --- test seams (used by test/smoke.js) --- */
    bounds: fleetBounds,
    bunkerPixels: function () {
      return bunkers.map(function (b) {
        var n = 0;
        for (var i = 0; i < b.data.length; i++) n += b.data[i];
        return n;
      });
    },
    bombCount: function () { return bombs.length; },
    ufoVisible: function () { return ufo.active && ufo.alive; },
    fleetX: function () { return fleetX; },
    stepInterval: function () { return stepInterval(); },
    killSome: function (n, scatter) {
      var killed = 0, total = invaders.length, i;
      if (scatter) {
        var stride = Math.max(1, Math.floor(total / Math.max(1, n)));
        for (i = 0; i < total && killed < n; i += stride) {
          if (invaders[i].alive) { invaders[i].alive = false; killed++; }
        }
        for (i = 0; i < total && killed < n; i++) {
          if (invaders[i].alive) { invaders[i].alive = false; killed++; }
        }
      } else {
        for (i = total - 1; i >= 0 && killed < n; i--) {
          if (invaders[i].alive) { invaders[i].alive = false; killed++; }
        }
      }
      invadersAlive -= killed;
    },
    killAll: function () {
      for (var i = 0; i < invaders.length; i++) invaders[i].alive = false;
      invadersAlive = 0;
    },
    setPlayerX: function (x) { player.x = x; },
    setInvulnerable: function (v) { godMode = !!v; }
  };
})(typeof window !== "undefined" ? window : this);
