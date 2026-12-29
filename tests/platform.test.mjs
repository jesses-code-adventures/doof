import assert from "node:assert/strict";
import hook, { bandLevels } from "../public/platform.js";

assert.deepEqual(bandLevels(new Uint8Array(1024), 48000, 2048), [0, 0, 0]);
assert.deepEqual(bandLevels(new Uint8Array(1024).fill(255), 48000, 2048), [1, 1, 1]);
const lowOnly = new Uint8Array(1024);
lowOnly.fill(255, 1, 7);
assert.equal(bandLevels(lowOnly, 48000, 2048)[2], 0);
assert.ok(bandLevels(lowOnly, 48000, 2048)[0] > 0.9);

const params = [];
function param() {
  const p = { value: 0, setTargetAtTime(value) { this.value = value; } };
  params.push(p);
  return p;
}
function node(extra = {}) { return { connect(to) { return to; }, ...extra }; }
const position = () => ({ positionX: param(), positionY: param(), positionZ: param() });
let audioContext;
class Context {
  constructor() {
    audioContext = this;
    this.currentTime = 0;
    this.sampleRate = 48000;
    this.destination = node();
    this.listener = { ...position(), forwardX: param(), forwardY: param(), forwardZ: param(), upX: param(), upY: param(), upZ: param() };
    this.filters = [];
    this.panners = [];
    this.analysers = [];
  }
  createGain() { return node({ gain: param() }); }
  createDynamicsCompressor() { return node({ threshold: param(), knee: param(), ratio: param() }); }
  createMediaElementSource(media) { (this.sources ??= []).push(media); return node(); }
  createBiquadFilter() { const n = node({ frequency: param(), Q: param() }); this.filters.push(n); return n; }
  createPanner() { const n = node(position()); this.panners.push(n); return n; }
  createAnalyser() {
    const value = this.analysers.length ? 80 : 180;
    const a = node({ frequencyBinCount: 1024, getByteFrequencyData(b) { b.fill(value); } });
    this.analysers.push(a);
    return a;
  }
  resume() { this.running = true; return Promise.resolve(); }
  close() { this.running = false; return Promise.resolve(); }
}
const medias = [];
globalThis.Audio = class extends EventTarget {
  constructor() { super(); this.currentTime = 42; medias.push(this); }
  play() { this.playing = true; return Promise.resolve(); }
  pause() { this.playing = false; }
  load() {}
  setAttribute(name, value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
};
globalThis.window = new EventTarget();
window.AudioContext = Context;
window.matchMedia = () => ({ matches: false });
globalThis.document = new EventTarget();
document.baseURI = "http://localhost:4173/";
globalThis.location = new URL(document.baseURI);
const canvas = new EventTarget();
canvas.getContext = () => ({});
const menu = new EventTarget();
menu.open = false;
menu.showModal = () => { menu.open = true; };
menu.close = () => { menu.open = false; };
const el = new EventTarget();
const video = new Audio();
video.dataset = {};
let fullscreenRequests = 0;
video.requestFullscreen = () => { fullscreenRequests++; document.fullscreenElement = video; return Promise.resolve(); };
document.exitFullscreen = () => { document.fullscreenElement = null; return Promise.resolve(); };
el.querySelector = (q) => q === "#world" ? canvas : q === "#stage-video-0" ? video : menu;
const messages = [];
hook.mounted(el, { push: (...args) => messages.push(args) });
const send = (value) => hook.onPort(el, JSON.stringify(value));
send({ kind: "configure", stages: [
  { title: "Local", file: "audio/always there.mp3", video: "audio/video.mp4", x: 0, z: 0 },
  { title: "Remote", file: "https://bucket.s3.amazonaws.com/song.mp3?token=x", x: 72, z: 0 },
  { title: "Silent", file: "", x: 0, z: -72 },
] });
assert.equal(medias.length, 2, "a video stage must not create a second audio player");
assert.equal(video.crossOrigin, "anonymous");
assert.ok(video.src.endsWith("audio/video.mp4"), "video replaces the MP3 source");
send({ kind: "start" });
assert.ok(medias.every((m) => m.playing && m.loop));
assert.deepEqual(audioContext.sources, [video, medias[1]], "the video soundtrack uses the spatial audio graph");
assert.ok(!video.muted, "video must supply audible sound through the mixer");
assert.equal(audioContext.panners[0].panningModel, "equalpower");
assert.equal(audioContext.panners[0].rolloffFactor, 0);
const frame = {
  kind: "frame", x: 24, z: 0, yaw: Math.PI / 2, volume: 0.3, muted: false, paused: false,
  voices: [{ gain: 0.25, cutoff: 375 }, { gain: 0, cutoff: 500 }, { gain: 0, cutoff: 500 }],
};
send(frame);
assert.deepEqual(audioContext.filters.map((f) => f.frequency.value), [375, 375, 500, 500]);
assert.equal(audioContext.listener.positionX.value, 24);
assert.ok(Math.abs(audioContext.listener.forwardX.value - 1) < 0.00001);
const meters = JSON.parse(messages.findLast((m) => m[0] === "meters")[1]);
assert.equal(meters.length, 9);
assert.ok(meters[0] > 0);
assert.ok(meters[3] > 0, "distant stages still react to their own music");
assert.ok(meters[0] > meters[3], "stages must not share another track's lighting signal");
assert.deepEqual(meters.slice(6), [0, 0, 0]);
send({ ...frame, paused: true });
assert.ok(menu.open);
assert.ok(medias.every((m) => !m.playing && m.currentTime === 42));
send({ kind: "start" });
send(frame);
assert.ok(!menu.open && medias.every((m) => m.playing && m.currentTime === 42));
send({ kind: "video", visible: true, stage: 0 });
assert.ok(video.playing && video.src.endsWith("audio/video.mp4"));
assert.equal(video["data-active"], "");
assert.equal(video.currentTime, 42, "approaching displays the already-playing source");
send({ kind: "video", visible: false });
assert.ok(video.playing, "walking away must not pause the stage soundtrack");
assert.equal(video["data-active"], undefined);
video.currentTime = 90;
send({ kind: "video", visible: true, stage: 0 });
assert.equal(video.currentTime, 90, "returning never restarts or seeks the shared player");
const pressF = (repeat = false) => {
  const event = new Event("keydown", { cancelable: true });
  Object.assign(event, { code: "KeyF", key: "f", repeat });
  window.dispatchEvent(event);
  return event;
};
assert.ok(pressF().defaultPrevented);
assert.equal(fullscreenRequests, 1, "fullscreen must be requested inside the native key handler");
assert.equal(messages.at(-1)[1], "1");
pressF(true);
assert.equal(fullscreenRequests, 1, "holding F must not toggle repeatedly");
pressF();
assert.equal(document.fullscreenElement, null);
send({ kind: "video", visible: false });
assert.ok(video.playing, "hiding the screen must keep the music playing");
pressF();
assert.equal(fullscreenRequests, 1, "F does nothing away from a video stage");
send({ kind: "video", visible: true, stage: 0 });
video.requestFullscreen = () => Promise.reject(new Error("denied"));
pressF();
await Promise.resolve();
assert.deepEqual(messages.at(-1), ["fullscreen", "0"], "denied fullscreen must not leave the world frozen");
send({ kind: "video", visible: false });
const escape = new Event("keydown", { cancelable: true });
Object.defineProperty(escape, "code", { value: "" });
Object.defineProperty(escape, "key", { value: "Escape" });
window.dispatchEvent(escape);
assert.ok(escape.defaultPrevented);
assert.equal(messages.at(-1)[0], "pause");
const cancel = new Event("cancel", { cancelable: true });
Object.defineProperty(cancel, "target", { value: { id: "pause-menu" } });
el.dispatchEvent(cancel);
assert.ok(cancel.defaultPrevented);
assert.equal(messages.at(-1)[0], "resume");
hook.destroyed(el);
assert.ok(medias.every((m) => !m.playing && !m.src));
assert.ok(!audioContext.running);
console.log("Platform checks passed: frequency bands, URL sources, spatial graph, distance filters, pause/resume, cleanup.");
