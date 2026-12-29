import assert from "node:assert/strict";
import { applyGpu } from "../public/runtime/blood-gpu.js";

const bindings = new Map();
let unit = 0, uploads = 0;
const gl = {
  TEXTURE0: 100, TEXTURE_2D: 200, TEXTURE_BINDING_2D: 201,
  isContextLost: () => false,
  createVertexArray: () => ({}),
  createTexture: () => ({}),
  activeTexture(value) { unit = value - this.TEXTURE0; },
  bindTexture(target, texture) { bindings.set(unit, texture); },
  getParameter(name) {
    assert.equal(name, this.TEXTURE_BINDING_2D);
    return bindings.get(unit);
  },
  texParameteri() {},
  texImage2D() { uploads++; },
};
const canvas = new EventTarget();
canvas.getContext = () => gl;
const video = { readyState: 0, videoWidth: 0, currentTime: 0 };
globalThis.document = { querySelector: () => video };

function run(ops) {
  const bytes = new Uint8Array(16 + ops.length);
  const header = new DataView(bytes.buffer);
  header.setUint32(0, 0x4c475742, true);
  header.setUint16(4, 1, true);
  header.setUint32(8, ops.length, true);
  bytes.set(ops, 16);
  applyGpu(canvas, bytes);
}
const create = (id, w, h) => [7, id, w, h, 0, 0, 1, 0];
const bind = (unit, id) => [20, unit, id, 0, 0];
run([...create(1, 64, 32), ...bind(0, 1)]);
const trees = bindings.get(0);
run([...create(2, 0, 0), ...bind(1, 2)]);
const screen = bindings.get(1);
assert.notEqual(trees, screen);
assert.equal(bindings.get(0), trees, "initial video allocation must preserve trees");

video.readyState = 4; video.videoWidth = 1920; video.videoHeight = 1080;
let previousTime = -1;
for (const time of [1, 2, 2, 3]) {
  video.currentTime = time;
  const before = uploads;
  run([...bind(0, 1), ...create(2, 0, 0), ...bind(1, 2)]);
  assert.equal(bindings.get(0), trees, "video frames must not replace vegetation");
  assert.equal(bindings.get(1), screen);
  assert.equal(uploads - before, time === previousTime ? 0 : 1, "only new frames are uploaded");
  previousTime = time;
}
assert.equal(uploads, 5, "tree, placeholder, and three distinct video frames");
const otherVideo = { ...video };
document.querySelector = () => otherVideo;
run([...bind(0, 1), ...create(2, 0, 0), ...bind(1, 2)]);
assert.equal(uploads, 6, "switching stages uploads the new video even at an identical timestamp");
assert.equal(bindings.get(0), trees);
gl.texImage2D = () => { throw new Error("upload failed"); };
otherVideo.currentTime = 4;
assert.throws(() => run([...bind(0, 1), ...create(2, 0, 0)]), /upload failed/);
assert.equal(bindings.get(0), trees, "failed uploads must also preserve trees");
console.log("GPU checks passed: video uploads preserve vegetation bindings.");
