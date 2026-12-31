# Distant quality and rendering costs

## Outcome

- Nearby geometry still retains selected detail through 10 m and blends over 10–14 m.
- Distant geometry has a half-width/half-height floor: **25% of nearby pixels instead of 9%**, a 2.78× increase. It can rise with spare frame time.
- The moon, stars and moving clouds render at selected-detail resolution, independent of the distant target size. Only atmospheric glow is reused from the coarse pass.
- The previous four-tap blur is gone. The compositor reuses its four depth reads for ordinary bilinear colour reconstruction.
- No trees, shrubs, atmospheric beams, actors, outfits or animation were removed.

“Selected detail” is the existing 650,000-pixel budget, or 260,000 on Low—not unrestricted display resolution.

## Method

Chrome headless, ANGLE Metal on an Apple M1 Pro; 1440×900 CSS viewport, 1020×637 rendering canvas. Whole captured command buffers are replayed, including both scenery passes and actual instanced people. Each timing uses three warmups and seven samples, reporting the median with `EXT_disjoint_timer_query_webgl2`. Interrupted timer queries fail the run.

Resolution experiments resize the real distant framebuffer, not an unrelated synthetic shader. Shader variants replace only the coarse scenery program; production near compositing and actor rendering remain in the frame. Camera overrides are applied consistently to both scenery passes and people.

The scene, clocks and music levels are frozen within each run. Timings fluctuate with GPU load, clock rates and shader compilation. Replay CPU timings exclude Blood/WASM frame assembly and are **not** total application CPU cost. Separate live tests exercise normal animation and media playback.

## Measurements

The initial unchanged renderer measured about **56.3 live FPS**, with 11.7 ms initial / 12.7 ms settled whole-frame GPU time. After the changes and controller adjustment, a live run measured **58.1 FPS**, with 14.1 ms initial / 16.1 ms settled GPU time. Its settled distant target was **536×335**, versus the old starting 306×191. More GPU work is being used within the available frame budget; this is not a claim that every frame is now cheaper.

Final controlled resolution comparisons, milliseconds for the **whole frame**:

| View | 0.3 distant scale | 0.5 distant scale | 1.0 distant scale |
| --- | ---: | ---: | ---: |
| Entrance | 11.17 | 14.28 | 30.76 |
| Moon / upper canopy | 9.90 | 11.03 | 27.90 |
| Dense forest | 12.94 | 18.44 | 38.37 |
| Trail midpoint | 9.08 | 13.64 | 31.09 |

All columns use the new sharp-sky compositor. The dense forest remains the expensive case: these results do **not** establish 60 FPS in every direction.

Diagnostic removals at full distant resolution reduced whole-frame time by approximately:

| Removed only for diagnosis | Time reduction |
| --- | ---: |
| Trees | 12 ms |
| Paths / trail lights | 7 ms |
| Atmospheric lighting | 7 ms |
| Shrubs | 6 ms |
| Surface lighting | 3 ms |
| Extra scene samples for normals | 2 ms |

These are **not isolated function timings or additive savings**. Removing geometry changes ray termination, subsequent shading and lighting. They identify which systems warrant investigation; they do not justify deleting those systems.

The entrance averaged about 36 coarse ray steps. Roughly 33% of rays missed geometry, averaging 56 steps; about 4.4 steps per pixel sampled above the canopy. Approximately 3% reached the 100-iteration limit. Increasing iterations globally would cost more, so that remains unchanged.

## What stayed, and what was rejected

- **Keep:** atmospheric palette, lamp and beam setup reused within each stage cell; no reduction in glow sample count. The upper-canopy view measured about 11.2 ms versus 12.1 ms with setup reuse and the above-canopy skip disabled. Entrance/trail savings were near measurement noise; no universal speedup is claimed.
- **Keep:** skip forest geometry searches above the existing 23 m geometry bound. The 3 m step cap and atmospheric sample weights stay unchanged.
- **Keep:** reserve alpha code 255 for sky; distant solids now saturate at 63 m instead of 63.5 m, preventing far-away trees from being classified as sky. Existing conservative saturated-depth behaviour remains.
- **Keep:** reduce distant scale below 55 FPS; restore only above 59 FPS, in 1% increments. The previous controller restored resolution until cadence fell to roughly 50 FPS, then tolerated it because its reduction threshold was only 40 FPS.
- **Reject:** conservative nearest-tree/shrub/path caches. GPU tests checked the nearest-selection logic, but extra bookkeeping helped some views and slowed others. They were removed rather than shipping speculative complexity.
- **Reject:** uncapped ray steps, geometry removal, reduced atmospheric lighting and constant normals. These do not meet the visual constraints.

The retained fast paths matched the uncached entrance, moon and trail captures exactly in the final comparison. Dense-forest captures differed in 147 of 2.6 million channels, with a maximum 19/255 difference at a few sensitive trace/normal boundaries. Do not describe shader recompilation comparisons as universally pixel-identical.

## Reproduce and validate

With `bash scripts/build.sh` completed and the local preview running:

```sh
DOOF_INVESTIGATE=1 bun tests/browser-check.mjs
DOOF_PROFILE_ONLY=1 bun tests/browser-check.mjs
DOOF_RENDER_ONLY=1 bun tests/browser-check.mjs
bun tests/browser-check.mjs
```

The investigation writes `target/performance-investigation.json` and `target/investigation-{entrance,moon,forest,trail}-{0.3,0.5,1}.png`. Profiling writes `target/render-performance.json`. Run GPU measurements sequentially, not alongside another browser benchmark.

Production-shader tests verify that a 4×4 versus 128×128 coarse sky changes no output channel by more than 1/255, the moon is visible, clouds move, glow survives, and saturated distant solids remain opaque scenery rather than sky. Geometry bounds, cached beam setup, all tree species, actor animation and real-canvas occlusion are checked too.

Build, 52 Blood tests, lint, platform/GPU tests, Python tests (26 passed, one skipped) and the complete browser flow passed. The previously intermittent fullscreen/tab-switch assertion did not fail in the final run; this work does not claim to fix that unrelated race.

**Not established:** physical-phone GPU performance, sustained thermal performance, or 60 FPS across arbitrary views and album sizes. The raised distant floor can cost weaker GPUs; Low remains available. Subpixel static geometry and coarse saturated depth retain their documented limitations.
