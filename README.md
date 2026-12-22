# Space Invaders (retro build)

A faithful little Space Invaders clone. No dependencies, no build step, no assets —
just a canvas, some bitmaps and the WebAudio API.

![play](docs/play.png)

## Run it

Open `index.html` in a browser. That's it.

Or serve it if you prefer:

```bash
python3 -m http.server 8000     # or: npm start
```

then visit <http://localhost:8000>.

## Controls

| Action | Keys |
| --- | --- |
| Move | `←` `→` or `A` `D` |
| Fire | `Space` (or `↑` / `W`) |
| Start / restart | `Space` or `Enter` |
| Pause | `P` |
| Mute | `M` |

On touch screens: the left/right half of the screen steers, and holding down fires.

## The rules it follows

The game renders at the original **224×256** resolution and integer-scales to fit the
window with nearest-neighbour pixels, so it stays crisp on any display.

- **55 invaders** in 5 rows × 11 columns, three classes — squid (30 pts), crab (20 pts),
  octopus (10 pts).
- The fleet **marches as a single unit**: 2px per step, dropping 8px and reversing at the
  margins. The step interval runs from **48 frames down to 4** as the fleet thins out, so
  the last few invaders are the terrifying ones. The 4-note bass loop speeds up with them.
- **Four bunkers** are destroyed *pixel by pixel* — bombs and incoming fire both carve
  ragged craters biased in the direction of travel, and invaders chew through whatever
  they march over.
- **Mystery UFO** crosses the top for 50 / 100 / 150 / 300 points, decided by shot count
  the way the arcade did it.
- One player shot on screen at a time. Three lives, an extra life every 1000 points,
  and the high score survives in `localStorage`.
- Two ways to lose: run out of lives, or let the fleet reach your ship.
- Each wave starts the fleet a little lower and the invaders a little quicker.

## Layout

```
index.html          shell, CRT bezel, scanline + phosphor overlay
js/sprites.js       pixel bitmaps as '0'/'1' row strings, plus a 5x7 font
js/audio.js         every sound synthesised on the fly with WebAudio
js/game.js          geometry, state machine, collisions, rendering
test/domstub.js     canvas / DOM / WebAudio stubs with a real framebuffer
test/smoke.js       65 assertions driving the actual game
test/audiorender.js offline WebAudio engine: renders the cues and measures them
test/render.js      dumps the framebuffer to PNG (also a sprite-sheet inspector)
```

The game loop is a fixed 60 Hz timestep with an accumulator, so physics never depends on
the display refresh rate.

## Tests

The headless suite boots the *real* `game.js` against a stubbed canvas that records a
framebuffer, drives it with synthetic key events, and asserts on both state and pixels:
sprite dimensions, fleet staying inside the margins, march tempo tightening as invaders
die, bombs eroding bunkers, wave progression, both game-over paths, pause/mute, restart,
and a 6000-frame soak.

```bash
npm test          # or: node test/smoke.js && node test/audiorender.js
```

Sound cannot be asserted on with a stub that swallows every node, so
`test/audiorender.js` goes further: it is a small offline WebAudio engine that
actually evaluates the graph `js/audio.js` builds -- oscillators with sweeps,
noise through swept biquads, gain automation, a compressor -- and reports the
real samples. That turns the mix into something a machine can check:

```
cue                        peak   dBFS   rms    clip  ms
playerDie                  0.309  -10.2  -30.3     0  589
ufoHit                     0.263  -11.6  -32.2     0  219
invaderDie                 0.223  -13.0  -35.4     0  153
shoot                      0.180  -14.9  -34.5     0   69
fleet x8 (panic, 4f)       0.158  -16.0  -33.6     0  528
bunkerHit                  0.049  -26.3  -53.3     0   25
```

Ten checks then hold the mix in place: nothing clips, nothing is inaudible,
and the cues the player acts on sit above the ones that merely happen in the
background. Each one caught a real fault during the level pass -- the march was
louder than your own explosions, and bunker crumbs were measured at -40 dBFS,
which is to say silent.

```bash
npm run soundcheck                              # the level report
node test/audiorender.js --wav bank.wav         # listen to it yourself
```

To eyeball the rendering without a browser:

```bash
node test/render.js play    /tmp/play.png
node test/render.js title   /tmp/title.png
node test/render.js sprites /tmp/sprites.png
```

## Tuning

Everything worth tweaking is a named constant at the top of `js/game.js`:

```js
var PLAYER_SPEED = 1.25;
var SHOT_SPEED = 6, BOMB_SPEED = 2.2;
var STEP_BASE = 48, STEP_MIN = 4;   // march interval, in frames
var DROP = 8, STEP_X = 2;           // fleet step size
```

## Licence

The [MITNC-1.0 (MIT + NO CLAUDE)](LICENSE) license (`LicenseRef-MITNC-1.0`) applies only to original copyrightable material that flybfree owns or has authority to license. Third-party material, public-domain material, existing third-party license terms, attribution notices, and previously granted rights remain unaffected.

No rights are claimed over the original arcade game, its trademarks, or third-party assets.
