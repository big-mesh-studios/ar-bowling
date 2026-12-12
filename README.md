# Neon Lanes

A dark neon ten-pin bowling alley in 3D. **RMSL** rendering + **Rapier**
(physics, deterministic) + **Solid 2** HUD + **Google MediaPipe** webcam
pose — the same stack as `../ar-golf`. Any number of named players; optional
bumper rails per player; proper ten-pin scoring; procedurally rendered sound.

## Run

```sh
pnpm install
pnpm dev            # apps/bowling
```

- `pnpm check-types`
- `pnpm test`
- `pnpm build`
- `pnpm --filter @ar-bowling/game sound:render` — re-render OGGs
  (requires `ffmpeg` with `libvorbis`); output `apps/bowling/public/sounds/`

Node ≥ 24, pnpm 11.

## Pre-game setup

Add any number of players, give them names, toggle **Bumpers** per player
(bumper rails inside both gutters — no gutter balls). Bumpers apply on that
player's turns. Reorder or remove players; names default to `Player N`.

## Controls

| Input                        | Action                                        |
| ---------------------------- | --------------------------------------------- |
| `A` / `D`                    | shuffle across the foul line                  |
| `←` / `→`                    | adjust aim (±15°)                             |
| `Q` / `E`                    | adjust hook (lateral spin)                    |
| hold `Space` / `Enter`       | charge, release to throw                      |
| `C`                          | cycle camera (address / chase / pin-deck)     |
| `M`                          | toggle sound                                  |
| mouse / touch press-and-hold | charge, release to throw                      |
| horizontal drag              | adjust aim                                    |
| right-drag / two-finger      | orbit camera                                  |
| wheel / pinch                | zoom                                          |
| on-screen buttons            | shuffle · aim · hook · throw · camera · sound |

Power maps from hold time (`manual-power`, like ar-golf); holding past full
power starts "overcharge" aim error. Release faster or hold longer for
different strength; hook biases the ball's lateral curve.

### Webcam (Google MediaPipe Pose Landmarker)

Open **Camera**, **Connect webcam**. Everything runs locally in your browser;
no video leaves your device. Keyboard / mouse / touch keep working.

- **Raise either hand above your shoulder** to start charging.
- **Lower it, or flick it downward** to release.
- Longer charge + harder flick = more power; a lateral flick adds hook.
- Hand offset relative to shoulder **aims**; body shift sideways **shuffles**.
- The avatar mirrors your pose until a bowling motion is detected, then plays
  a windup → release → follow-through animation.

Model asset: `apps/bowling/public/mediapipe/pose_landmarker_lite.task`
(Google MediaPipe Pose Landmarker, lite).

## Rules

Classic ten-pin, ten frames per player. Strike `X`, spare `/`, open frame,
gutter `-`. Frames 1–9 close after a strike or two rolls. A strike scores 10
plus the next two rolls; a spare scores 10 plus the next roll; an open frame
scores its pinfall. Frame 10: strike earns two extra rolls, spare earns one,
an open frame ends after two; pin racks reset per bowling rules. Players take
turns frame by frame in order; match ends when every player has finished ten.
Between rolls, knocked pins are swept; standing pins stay; full re-rack at
frame boundaries (and 10th-frame marks). Pinfall per roll counts pins that
were standing at roll start and are no longer standing; pin standing checks
tilt + position. Ball settles are detected when ball + pins stop; pins start
each rack upright at the standard triangle (12″ spacing, 60′ headpin).

## Pin geometry

Each pin's 2D silhouette is a **soft union** (quadratic smooth-min, blend `k`)
of discs centered on the vertical axis. At sampled heights we find the
silhouette boundary radius by binary search on the 2D signed-distance field
and **revolve** it 360°, capping top and bottom (`packages/geometry`).
Physics uses a convex hull; rendering uses the revolved mesh.

## Ball

Sphere with three drilled blind holes (two fingers + thumb) cut in RMSL
CSG (`@random-mesh/rmsl-bvh-csg`, subtraction); physics remains a perfect
sphere. Albedo is a procedurally rendered **Perlin-noise swirl** texture,
tinted per player. Ball is CCD; launch speed scales ~4.5–8.5 m/s; rolling
spin ωx = v / r.

## Sound

Most sounds are **procedurally synthesized** (oscillators, seeded noise,
envelopes, chimes) offline and rendered to **`.ogg`** (Vorbis) files,
played with **Howler.js**. The pin hit + clatter + pin storm sounds
(`pin-hit`, `pin-clatter-1/2/3`, `pin-strike`) are **royalty-free bowling
pin effects** (CC0, freesound.org) converted to `.ogg` and shipped as-is.
Sounds: throw, rolling (loop, speed-modulated), pin hit + clatter, pin
storm, strike, spare, bumper, gutter, frame, game-over.
Tournament-style **speech commentary** (browser
speech synthesis, ar-golf tone-annotation `[[pitch rate]]a | b` segments)
for match start, turns, frames, pinfall, strikes, spares, splits, gutters,
missed spares, frame + match completion.

## Layout

```
apps/bowling/          Solid 2 + RMSL + Rapier app, vision, HUD, audio
  src/game/            world, physics, pin/ball rendering, alley, camera,
                       input, audio, commentary, bowler (ar-golf rig),
                       manual-power (ar-golf), viewport
  src/vision/          MediaPipe worker + tracker
  src/ui/              SetupScreen, Hud, Scoreboard, PinRack, CameraDialog…
  scripts/             render-sounds.mjs
  public/              sounds/*.ogg, mediapipe/pose_landmarker_lite.task
packages/engine/       scoring, match, pin layout
packages/geometry/     soft-union pin silhouette + lathe, perlin swirl
packages/vision/       pose types, pose→throw / aim / shuffle
```
