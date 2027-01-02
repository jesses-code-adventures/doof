# Environment quality and rendering costs

## Blood stage games and chess

`StageGameKind` and its registry place at most one of each game across the
whole doof. Chess sits within the selected stage’s full-gain listening area,
clear of trails, trucks, stationary crowds and reserved walking routes.
The camp chair and seated actor pose are reused. The Blender export adds
a table plus six live-instanced piece models: **28 models, 99,143 vertices,
6,242,296 bytes**. No game-specific asset request, JS dependency or worker.

The rules, history, selection, promotion, rematch UI and opponent all run in
Blood. The opponent uses iterative deepening through three plies, ordered
alpha-beta pruning and up to two capture/check-evasion extension plies.
Its explicit stack runs 32 transitions per frame, capped at 4,000 nodes per
reply; the last completed iteration supplies the move if the cap is reached.
King safety supplements the existing material/development evaluation.
The overlay now uses a large centered board, X close control and a scrolling
right-hand move column; narrow phones stack history below the board.
Mouse/touch dragging only sends square indices through the browser bridge;
Blood validates every drop through the same legal list as click-to-move.
Pointer capture, drag image, cancellation and history scrolling are browser
UI hooks, not a second game implementation.

Walking is frozen while seated, not the song/crowd clocks. Pausing or leaving
the table freezes the opponent. A match survives standing up, settings and
context restoration in the same page visit, but not a reload. Draws by
threefold repetition and fifty moves are automatic in this casual game.

74 native tests pass, including published perft fixtures (8,902 starting-position leaves,
97,862 Kiwipete leaves, plus promotion, pinned-piece and en-passant fixtures),
both castlings/rook rights, all promotions, end states, normalized repetition
keys, bounded incremental search, input validation and seating/reset lifecycle.
A back-rank-mate regression checks that the deeper opponent rejects a poisoned
queen capture. Drag tests cover illegality, out-of-turn input, promotion and
stale/paused drops. Browser checks exercise actual Blood controls, three
opponent replies, desktop/portrait/landscape layout, mouse and touch drags,
off-board/illegal/cancelled drops, scrolling move rows, world piece matching,
uninterrupted stage media, pause/resume, leave/return and rematches.

M1 Pro / ANGLE Metal, 1200×750 selected-detail canvas: seated live cadence
**60 FPS** while thinking and idle, thinking p95 **16.8 ms** frame interval.
Stable refinement runs measured **8.1–9.6 ms** whole-frame GPU time with
adaptive distant targets from 631×394 to 697×435. These are separate runs,
not an isolated feature-cost comparison.
The first instrumented reading was 47 FPS; a CPU profile identified repeated
test-only `getUniform` GPU synchronizations. Prop capture now does that read
only while requested, rather than misreporting it as application load.
Artifacts: `target/chess-{desktop,mobile,landscape}.png`, `target/chess-performance.json`.
Physical-phone GPU, thermal behaviour and screen-reader testing remain
unverified. The opponent is deliberately basic, not tournament strength.
Forced-restoration runs still sometimes hit the existing local asset-fetch
connection resets. The full refinement suite passed on a preview server with
a 128-connection listen backlog after the stock preview reset recovery
requests. No application fetch retry or general recovery fix is claimed here.

## Campsite addition

Seeded campsites fill suitable gaps beside inter-stage trails. They contain
4–7 tents, 1–3 cars and 2–4 chairs, in oval formations with one or two tent
heading outliers. Placement protects stage clearings, main trails, food vans,
other camps and world bounds. Vegetation clears the camp ellipse and approach.
Cars/tents have oriented collision footprints; chairs and visitors remain
nonblocking. The three Blender models add roughly 0.49 MB to the existing
indexed mesh export, with no new dependency or separate asset request.

Camp visitors reuse the existing continuous route/wait cycle. Stagefront
places and individual camp chairs are reserved, route corridors are checked,
and some campers begin seated. Pose mode 4 keeps feet on the ground with hips
on the 0.44 m chair seat. Nothing changes song clocks, stage palettes, free
purchases or pause behaviour.

62 Blood tests pass, including varied camp sizes/headings, clearance,
determinism, world/prop collisions, chair reservation and continuous round
trips. GPU/browser checks render all 21 festival models, check chair-height
joints and seated motion, and match a real seated actor to a real chair
instance. The full browser flow, context recovery and release checks pass.
Camp colliders/visitors wait for successful asset loading; fresh GPU frames
also invalidate the actor-buffer capacity even if no actors are nearby.
Two forced-recovery runs hit a local asset `Failed to fetch` error before
focused and complete reruns passed. Asset-failure diagnostics now include the
failed request; no general fix for transient fetch failures is claimed.

Final M1 Pro / ANGLE Metal live profile at 1200×750: **60 FPS**, 7.98 ms
initial / 8.45 ms settled GPU time, distant target 676×423. A controlled camp
overview measured about 6.08 ms at 0.5 distant scale and 13.02 ms at 1.0.
These are separate runs, not isolated feature costs. Captures include
`target/investigation-campsite-0.5.png`; authoring preview is
`target/camping-blender.png`. The nearest camp lantern supplies live shading,
not an unrestricted shadow-casting light set.

Physical-phone and sustained thermal performance remain untested. Camps are
scenery, not enterable tent/car interiors or player seating. NPCs follow
precomputed routes rather than general pathfinding, and the existing nearest
eight-roamer render limit still applies.

## January 2027: distant ground and Blender festival kit

The reported black ground was a ray-march miss, not a texture turning black.
At shallow angles the 100-step budget expired before reaching the flat plane.
The coarse shader now falls back to the analytic plane intersection on a
downward miss; distant ground keeps its material and fog, including beyond
the geometry range. A production-shader test reproduces the former black
pixels at 40 m and checks non-black ground classification from 12–1000 m.

The next Blender export adds all three stage styles, speaker stacks and light
fixtures, ribbed lanterns, four correctly labelled food vans, and eight
character outfits. Static geometry and characters now use indexed meshes;
live joints drive the bodies, and existing procedural props preserve spinners
and doofsticks. Reactive lights, atmospheric beams and video are not baked.
Formats and authoring commands are in `public/environment/README.md`.

Final M1 Pro / ANGLE Metal profile at the unchanged 1200×750 canvas:
**60 FPS**, 8.20 ms initial / 9.00 ms settled whole-frame GPU time, distant
target 676×423. Full interaction testing recorded a startup sample of
57.2 FPS and a settled 60 FPS (an earlier run started at 51.9 FPS);
shader compilation/startup is not hitch-free.
Controlled whole-frame medians:

| View | Diagnostic 0.3 | Production floor 0.5 | Distant 1.0 |
| --- | ---: | ---: | ---: |
| Entrance | 5.92 | 7.83 | 16.38 |
| Moon | 5.99 | 6.44 | 15.53 |
| Forest | 6.85 | 6.60 | 15.83 |
| Trail | 5.91 | 7.23 | 15.88 |

Small differences around the timing noise floor are not scaling guarantees.
All measurements include scenery, tree canopies, Blender meshes, procedural
props and bloom. Physical-phone and sustained thermal performance are still
unverified.

58 Blood tests and asset checks cover generated ranges, all twelve character
bone IDs per outfit, unit normals, style/video/halo grouping and context
capacity invalidation. Browser probes render all 18 exported models and test
seated/dancing/walking motion, rotation and real depth. The complete browser
flow covers reactive lights, touch at simulated 3× DPR, video/fullscreen,
all five free purchases and context recovery. Recovery caught and fixed an
instance-capacity cache surviving loss while its actual GPU buffer was gone.
One restoration-readiness wait and one food-click wait timed out during
iteration; focused and complete final reruns passed. This does not claim to
eliminate all browser-test timing races.

The palette follow-up restores the sail's direct palette tint (using the same
canvas-colour function as the procedural fallback) and the portal's omitted
inner light frame. A configuration matrix covers 270 style/palette/look/crowd
combinations, each with video and halo selection plus section overrides and
inheritance. Production-mesh GPU checks render all three styles under nine
palettes, including automatic colour, black, white and grey. With stage
illumination deliberately placed out of reach, changing red to green must
still recolour the sail, portal frame and totem crowns; a coloured wash over
an incorrectly fixed material cannot satisfy that check.

The centre-back halo needed an additional check: its palette inputs changed,
but unbounded emissive power drove the filmic grade almost to white. At peak
test levels, warm and cool song palettes rendered as approximately
`(249,250,250)` and `(250,249,249)`. Material 9 now keeps the complementary
palette accent fixed while music controls a softly bounded emission level,
also avoiding a base/complement blend towards grey. The same samples render
as `(163,183,196)` and `(191,175,165)`. Ring-mesh GPU tests cover four real
album colours at silent, moderate and peak band levels, requiring distinct
colour, retained saturation and a visible brightness response. The shared
material fix covers both Blender lights and procedural loading fallbacks.

The earlier measurements below are retained for comparison.

## December 2026 environment checkpoint

- Bloodshot generates five native-bush tree species, living/bare variants,
  material fields, physical twilight sky and a 32³ AgX display LUT.
- Blender refines the leaves, authors ferns/undergrowth/lanterns, bakes vertex
  ambient occlusion, eight-view canopy albedo/normal/depth atlases and four
  ground-shadow directions per tree. Editable source: `art/environment.blend`.
- Nearby vegetation uses indexed instances with wind and live stage lighting.
  From 36–50 m it dithers to relit, mipmapped canopy impostors. Undergrowth
  uses two mesh LODs. Both share real depth with scenery and people.
- Tree/shrub SDF evaluation remains only as an asset-loading/error fallback.
  The normal frame no longer searches every tree at every scenery ray step.
- Selected detail is **900,000 pixels normally / 260,000 on Low**. Device pixel
  ratio is capped at 1.5 before that budget: a 390×844 CSS phone renders
  585×1266, not the full 3× display.
- Adaptive distant scenery keeps its half-width/half-height floor. It reduces
  resolution below 55 FPS and recovers slowly above 59 FPS. Nearby SDF detail
  remains sharp through 10 m, blending to distant detail over 10–14 m.
- Moon, stars, moving clouds, people and vegetation use selected-detail
  resolution independently of distant scenery. Only coarse atmospheric glow
  is reused. There is no extra distant blur.
- Bloom extracts highlights into quarter-size targets, blurs only those
  highlights and adds them in linearized display space. The scene texture
  itself is never blurred. Projected video bypasses the environment grade.

Free purchases, held food, walkers, conversations, seated movement, dancing
feet, spinners, outfits, trucks and music-reactive lights remain interactive.

## Measurement method

Headless Chrome, ANGLE Metal, Apple M1 Pro; 1440×900 CSS viewport.
The final canvas is 1200×750 (previous renderer: 1020×637).
Captured complete production command buffers include scenery, people,
vegetation and bloom. GPU measurements use
`EXT_disjoint_timer_query_webgl2`: three warmups, seven samples, median.
Interrupted queries fail the run.

Resolution experiments resize both colour and depth attachments of the real
distant framebuffer. Camera overrides apply to scenery, people and trees.
Clocks and music levels remain frozen within a run. CPU replay time excludes
Blood/WASM command assembly and is not total application CPU cost.
Run measurements sequentially; clock rates and system load affect results.

## Final measurements

Whole-frame GPU time in milliseconds, including the higher detail budget and bloom:

| View | Diagnostic 0.3 scale | Production floor 0.5 | Full distant scale 1.0 |
| --- | ---: | ---: | ---: |
| Entrance | 8.64 | 11.08 | 23.08 |
| Moon / upper canopy | 6.56 | 8.61 | 19.87 |
| Forest | 6.65 | 7.80 | 19.14 |
| Trail midpoint | 5.93 | 7.13 | 19.42 |

The pre-overhaul SDF-tree renderer, at the smaller canvas and 0.5 distant scale,
measured 14.28 / 11.03 / 18.44 / 13.64 ms respectively. These are separate
runs, not an isolated algorithm benchmark or a universal speedup claim.

A separate final live entrance run recorded **60 FPS**, with 11.25 ms initial /
13.51 ms settled GPU time, and a settled distant target of 676×423.
The full interaction suite independently recorded 60 FPS at 1200×750.
This does not establish 60 FPS in arbitrary views or on phones.

Removing vegetation draws diagnostically saved about 0.05–0.43 ms in the
paired final captures. Such removals are not additive function timings.
Disabling atmosphere caching and above-canopy skipping changed a small number
of pixels (maximum differences 5–18/255 by view); recompilation comparisons
are not universally pixel-identical.

## Reproduce and validate

After `bash scripts/build.sh`, with the local preview running:

```sh
DOOF_INVESTIGATE=1 bun tests/browser-check.mjs
DOOF_PROFILE_ONLY=1 bun tests/browser-check.mjs
DOOF_RENDER_ONLY=1 bun tests/browser-check.mjs
bun tests/browser-check.mjs
make test release
```

Investigation output: `target/performance-investigation.json` and
`target/investigation-{entrance,moon,forest,trail}-{0.3,0.5,1}.png`.
Live profile: `target/render-performance.json`.
Optional asset rebuild: `bash scripts/build-environment.sh`, using isolated
Bloodshot Blood 0.0.23 and Blender. Normal builds use checked-in assets with
Blood 0.0.28. See `public/environment/README.md` for formats and provenance.

Final checks passed: 55 Blood tests, lint, platform/bridge/GPU/asset tests,
26 Python tests (one additional test skipped), production packaging and the
complete browser flow. GPU probes check all ten living/bare tree variants in
both rendering paths, occlusion and leaf wind; actor poses and real-canvas
occlusion; moon visibility, cloud motion and exact sky resolution independence;
and a checkerboard proving bloom does not blur the scene.

The browser flow covers simulated 3×-DPR touch controls, all free food purchases,
audio/video/fullscreen, and forced WebGL context loss/restoration, followed by
fresh vegetation and bloom probes. Asset tests check mesh bounds, finite data,
unit normals, LOD ranges and atlas sizes.

## Remaining limits

Physical-phone GPU behaviour, sustained thermal performance and arbitrary
album/crowd sizes remain untested. Low stays available; the higher normal
budget can cost weaker GPUs. This is a stylized forest, not photorealism.
Canopy views are eight azimuths rather than full volumetric trees; tiny twigs
and leaves can still alias, especially across LOD transitions.
Ground shadows approximate the nearest tree and blend baked directions,
not a general dynamic shadow map. Coarse saturated depth and subpixel SDF
props retain their existing limitations.
