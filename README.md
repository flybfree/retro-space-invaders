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
index.html        shell, CRT bezel, scanline + phosphor overlay
js/sprites.js     pixel bitmaps as '0'/'1' row strings, plus a 5x7 font
js/audio.js       every sound synthesised on the fly with WebAudio
js/game.js        geometry, state machine, collisions, rendering
test/domstub.js   canvas / DOM / WebAudio stubs with a real framebuffer
test/smoke.js     54 assertions driving the actual game
test/render.js    dumps the framebuffer to PNG (also a sprite-sheet inspector)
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
npm test          # or: node test/smoke.js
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

MIT.
