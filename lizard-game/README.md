# 🦎 Chroma Chameleon

A playable, browser-based tribute to the *paint-yourself-invisible* hide-and-seek
genre (think **MECCHA CHAMELEON**): you're a little white chameleon in a pastel
town, and a squad of one-eyed Seekers is sweeping the streets. **Steal the colour
of the world, spray it on your body, lie still, and survive the round.**

No build step, no dependencies to install — three.js is vendored locally, all
textures/audio are generated procedurally at runtime.

```
lizard-game/
├── index.html          # screens: title, HUD, Paint Studio, pause, results
├── styles.css
├── src/
│   ├── main.js         # game loop, input, camera, HUD, state machine
│   ├── world.js        # procedural town, props, textures, nav grid, A*, blend meter
│   ├── player.js       # chameleon rig + per-body-part paint textures
│   ├── ai.js           # Seekers: vision cone, camouflage scoring, pathing
│   ├── bodymap.js      # 2D "paint your chameleon" panel for the Paint Studio
│   └── audio.js        # tiny procedural sound kit (WebAudio)
└── vendor/             # three.js r160 (MIT)
```

## Run it

Any static server works:

```bash
cd lizard-game
python3 -m http.server 8000
# → http://localhost:8000
```

`file://` will not work because the game uses ES modules.

## How to play

| Input | Action |
| --- | --- |
| `W A S D` / arrows | Move |
| Mouse | Look (click to capture the pointer) |
| Left click (hold) | Spray the selected colour onto yourself |
| **Right click** | **Steal** the exact colour under the cursor into your palette |
| `1`–`8`, mouse wheel, swatch bar | Pick a palette colour |
| `C` | Lie flat against the ground (biggest stealth bonus) |
| `X` | Cycle pose: standing / flat star / tucked ball |
| `Tab` | Open the Paint Studio (paints your real body textures) |
| `Shift` | Run — fast, but loud |
| `Space` | Jump |
| `Q` | Throw a paint bomb (blinds the nearest Seeker) |
| `E` | Taunt — fun, and a terrible idea |
| `Esc` | Pause |

**The loop:** sample a wall or prop → walk into its shadow → paint the matching
colours → lie flat → wait for the Seekers to walk past. The HUD's blend meter
tells you how well your current paint fits the surfaces around you.

### How the Seekers actually see you

`ai.js` gives every Seeker a cone of vision (range + field of view scale with
difficulty) and three checks per body sample point:

1. **Line of sight** — walls, crates, lampposts, laundry and sofas really do
   block them (everything solid is registered as an occluder).
2. **Contrast** — the colour of the surface *behind you* (sampled from the real
   canvas texture) is compared with the average painted colour of that body part.
   A white, unpainted body scores ~0.7 exposure. A matched body scores ~0.
3. **Context** — closer and more central in the cone is worse, lying flat cuts
   exposure ~35%, and moving spikes it.

Exposure fills an alert meter; fill it and the Seeker switches to *chase*, paths
to your last known position with A*, and tries to tag you. Break line of sight
for long enough and they give up.

## Implementation notes

- **Paint is real.** Every body part owns a `256×192` canvas used as its
  `map`. Spraying writes soft dabs at the raycast's UV (with horizontal wrap so
  seams disappear). The Paint Studio converts 2D panel coords into the same UVs.
- **Colour fidelity.** Surface colours are read pixel-perfect from the texture's
  canvas (`sampleSurfaceColor`), converted sRGB → linear for rendering and back
  to sRGB for the palette, so a stolen `#e9b3a0` painted on your back really
  matches that wall.
- **Town.** 16 facade-textured buildings, a mosaic plaza with fountain, and ~100
  props (awnings, laundry, stalls, sofas, tiles, cones, benches), all colliders.
  A 1 m navigation grid is baked from the colliders and used for A* with no
  corner cutting.
- **Audio.** Everything is synthesised: filtered-noise spray, splat, footsteps,
  spotted/stun cues, win/lose jingles, and a slow ambient drone.

### Verified behaviour

During development this was exercised with two harnesses: a headless logic suite
(world generation, 200 random A* routes, collision walks, paint coverage, colour
sampling, Seeker exposure maths) and a DOM + mocked-WebGL harness that boots the
real `index.html` and plays a full round (start → move → Paint Studio → flood
fill → eyedropper → bomb/taunt → win → replay → menu) with no console errors.
Measured behaviour:

| scenario | result |
| --- | --- |
| unpainted white body, 6 m in front of a Seeker | exposure ≈ 0.70, chased after ≈ 0.7 s |
| body painted with the wall colour behind it | exposure ≈ 0.00, never chased |
| same body lying flat (`C`) | exposure −35 % |
| body hidden behind a wall / crate / lamppost | exposure 0.00 (blocked) |
| body inside a building | exposure 0.00 |
| route checks | 200/200 random routes solved, 0 blocked cells, 0 wall clips |

### Accessibility & devices

Keyboard + mouse is the intended setup. On touch devices: drag to look, tap to
spray; the swatch bar and bomb button are tappable. A `?manual` query string
disables the auto-pause that normally fires when pointer lock is released (handy
for automated tests and for players who prefer no pointer lock).

If WebGL is unavailable the game shows a friendly fallback instead of a blank
screen.
