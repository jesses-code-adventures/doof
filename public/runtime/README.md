# blood-web runtime

`blood-boot.min.js`, `blood-motion.min.js`, `blood-net.min.js`, and
`blood-host.min.js` are the checked-in pre-built bundles from blood-web
`5740507f6f6a908740f3d2f03ee45a0842894d33` (`js/*.min.js`), copied verbatim.
Upstream now creates SVG and MathML elements in their DOM namespaces via
`OP_CREATE_EL_NS`, so the earlier `CREATE_EL` `createElementNS` patch is no
longer needed to preserve the dynamically inserted food artwork. The three
lazy chunks are content-hashed and their relative imports rewritten by
`web.build.Site` at build time.

`blood-gpu.js` retains the application's video-texture, render-target depth,
and external indexed-mesh uploads (vegetation and Blender festival kit).
Keep it when updating upstream; `tests/gpu.test.mjs` and the
browser regression cover these customizations. `public/bridge.js` adapts our
platform hooks to v4's capability/event lane.
