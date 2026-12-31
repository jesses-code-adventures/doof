# Environment quality and rendering costs

## Current renderer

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
