import assert from "node:assert/strict";
import { registerPlatform } from "../public/bridge.js";

globalThis.window = new EventTarget();
globalThis.document = new EventTarget();
globalThis.matchMedia = () => Object.assign(new EventTarget(), { matches: true });
globalThis.localStorage = new Map();
localStorage.getItem = key => localStorage.get(key);
localStorage.setItem = (key, value) => localStorage.set(key, value);
globalThis.CustomEvent = class extends Event {
  constructor(name, options) { super(name, options); this.detail = options.detail; }
};
let observer;
globalThis.ResizeObserver = class {
  constructor(callback) { this.callback = callback; observer = this; }
  observe() {}
  disconnect() { this.disconnected = true; }
};
let nextFrame = 0;
const frames = new Map();
globalThis.requestAnimationFrame = callback => { frames.set(++nextFrame, callback); return nextFrame; };
globalThis.cancelAnimationFrame = id => frames.delete(id);
const frame = now => {
  const [id, callback] = frames.entries().next().value;
  frames.delete(id);
  callback(now);
};
const input = new EventTarget(), messages = [];
input.addEventListener("input", () => messages.push(JSON.parse(input.value)));
const canvas = Object.assign(new EventTarget(), {
  getBoundingClientRect: () => ({ width: 390, height: 844 }),
  focus() { this.focused = true; },
  setPointerCapture(id) { this.pointer = id; },
  hasPointerCapture(id) { return this.pointer === id; },
  releasePointerCapture() { this.pointer = null; },
});
const el = new EventTarget();
el.id = "platform";
el.querySelector = selector => selector === "#host-events" ? input : selector === "#world" ? canvas : null;
const ports = [];
let context, destroyed = false;
registerPlatform({
  mounted(_el, ctx) { context = ctx; ctx.push("ready"); },
  onPort(_el, data) { ports.push(JSON.parse(data)); },
  destroyed() { destroyed = true; },
});
const send = data => window.__bw_caps.gpu(el, new TextEncoder().encode(JSON.stringify(data)));
send({ kind: "mount" });
assert.equal(messages.length, 0, "host input must not reenter WASM while a capability patch is running");
await Promise.resolve();
assert.ok(messages.some(m => m.kind === 9 && m.payload === "platform\nready\n"));
assert.ok(messages.some(m => m.kind === 6 && m.payload === "1"));
observer.callback();
await Promise.resolve();
assert.deepEqual(messages.at(-1), { kind: 1, req: 1, payload: "390,844,1" });
send({ kind: "raf" }); send({ kind: "raf" });
assert.equal(frames.size, 1, "only one animation frame may be outstanding");
frame(100);
await Promise.resolve();
assert.equal(messages.at(-1).payload, "100,0");
send({ kind: "raf" }); frame(150);
await Promise.resolve();
assert.equal(messages.at(-1).payload, "150,50");
send({ kind: "frame", paused: true });
send({ kind: "raf" }); frame(5000);
await Promise.resolve();
assert.equal(messages.at(-1).payload, "5000,0", "resuming must not advance world time by the pause duration");
canvas.dispatchEvent(new CustomEvent("environment-assets", { detail: "" }));
await Promise.resolve();
assert.deepEqual(messages.at(-1), { kind: 11, req: 0, payload: "" });
send({ kind: "volume", value: 0.25 });
assert.equal(localStorage.getItem("bush-volume"), "0.25");
send({ kind: "focus" });
assert.ok(canvas.focused);
send({ kind: "capture", selector: "#world", id: 7, capture: true });
assert.equal(canvas.pointer, 7);
send({ kind: "capture", selector: "#world", id: 7, capture: false });
assert.equal(canvas.pointer, null);
assert.equal(ports.length, 1, "bridge-only commands must not reach the media hook");
const beforeEscape = messages.length;
window.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape", code: "Escape" }));
await Promise.resolve();
assert.equal(messages.length, beforeEscape, "Escape belongs to the native/fullscreen media hook, not a second WASM key event");
const buttonTarget = { closest: () => true };
for (const name of ["keydown", "keyup"]) {
  const event = Object.assign(new Event(name), { key: "w", code: "KeyW" });
  Object.defineProperty(event, "target", { value: buttonTarget });
  window.dispatchEvent(event);
}
await Promise.resolve();
assert.equal(messages.length, beforeEscape + 1, "buttons must suppress gameplay keydown but still release previously held movement");
assert.deepEqual(messages.at(-1), { kind: 3, req: 3, payload: "w\tKeyW\t0\t0\t0" });
send({ kind: "raf" });
window.dispatchEvent(new Event("pagehide"));
assert.ok(destroyed && observer.disconnected && frames.size === 0);
const beforeDestroy = messages.length;
context.push("late");
await Promise.resolve();
assert.equal(messages.length, beforeDestroy, "destroyed worlds must ignore queued notifications");
console.log("Bridge checks passed: v4 delivery, resize, rAF, storage, capture, Escape ownership, cleanup.");
