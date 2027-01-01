# blood-web runtime

`blood-boot.min.js`, `blood-motion.min.js`, and `blood-net.min.js` are built from
blood-web `7455e0ebf55a8fe4691380ed100dc1eef2054687` with `bun scripts/build-js.mjs`.
Before building, change `CREATE_EL` in `js/blood-core.js` to use
`document.createElementNS("http://www.w3.org/2000/svg", tag)` for our SVG tags:
`svg`, `path`, `g`, `defs`, `mask`, `clipPath`, `circle`, `rect`, and `ellipse`.
This preserves dynamically inserted food artwork; v4 otherwise creates HTML
elements for these tags. All other tags use `document.createElement(tag)`.
With Bun 1.3.11, explicitly rename the two dynamic imports in `blood-core.js` to
`blood-{motion,net}.min.js` and bundle `blood-boot.js` with those paths external
(`external: ["*blood-motion.min.js", "*blood-net.min.js"]`); the upstream
`onResolve` plugin does not preserve its rewritten external paths on that version.

`blood-gpu.js` retains the application's video-texture, render-target depth,
and external indexed-mesh uploads (vegetation and Blender festival kit).
Keep it when updating upstream; `tests/gpu.test.mjs` and the
browser regression cover these customizations. `public/bridge.js` adapts our
platform hooks to v4's capability/event lane.
