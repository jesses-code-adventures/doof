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
  constructor() { super(); this.currentTime = 42; this.duration = 300; this.readyState = 4; this.paused = true; medias.push(this); }
  play() { this.playing = true; this.paused = false; return Promise.resolve(); }
  pause() { this.playing = false; this.paused = true; }
  load() { this.loads = (this.loads || 0) + 1; this.error = null; this.currentTime = 0; this.paused = true; this.playing = false; }
  setAttribute(name, value) { this[name] = value; }
  removeAttribute(name) { delete this[name]; }
};
globalThis.window = new EventTarget();
window.AudioContext = Context;
window.matchMedia = () => ({ matches: false });
globalThis.document = new EventTarget();
let focused = true;
document.hasFocus = () => focused;
document.baseURI = "http://localhost:4173/";
globalThis.location = new URL(document.baseURI);
const canvas = new EventTarget();
let contextRequest;
canvas.getContext = (kind, options) => { contextRequest = { kind, options }; return {}; };
let worldFocused = false;
canvas.focus = () => { worldFocused = true; };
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
el.querySelector = (q) => q === "#world" ? canvas : q === "#stage-video-0" ? video : q === "#pause-menu" ? menu : null;
const messages = [];
hook.mounted(el, { push: (...args) => messages.push(args) });
assert.deepEqual(contextRequest, {
  kind: "webgl2",
  options: { antialias: false, depth: true, premultipliedAlpha: true },
}, "the startup capability check must not create a depthless context before the renderer");
const send = (value) => hook.onPort(el, JSON.stringify(value));
send({ kind: "configure", stages: [
  { title: "Local", file: "audio/always there.mp3", video: "audio/video.mp4", x: 0, z: 0 },
  { title: "Remote", file: "https://bucket.s3.amazonaws.com/song.mp3?token=x", x: 72, y: -1.1, z: 0 },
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
assert.equal(audioContext.panners[0].positionY.value, 1.7, "legacy configs retain the original speaker height");
assert.equal(audioContext.panners[1].positionY.value, -1.1, "speakers follow their clearing elevation");
const frame = {
  kind: "frame", x: 24, y: 1.72, z: 0, yaw: Math.PI / 2, volume: 0.3, muted: false, paused: false,
  voices: [{ gain: 0.25, cutoff: 375 }, { gain: 0, cutoff: 500 }, { gain: 0, cutoff: 500 }],
};
send(frame);
const masterVolume = params.find((p) => p.value === frame.volume);
assert.ok(masterVolume);
document.pointerLockElement = canvas;
document.dispatchEvent(new Event("pointerlockchange"));
assert.deepEqual(messages.at(-1), ["lock", "1"]);
document.pointerLockElement = null;
document.dispatchEvent(new Event("pointerlockchange"));
focused = false; // Native blur can follow the capture-release event.
await new Promise(resolve => setTimeout(resolve, 110));
assert.deepEqual(messages.at(-1), ["lock", "background"], "window switching must not signal an intentional mouse release");
document.hidden = true;
document.dispatchEvent(new Event("visibilitychange"));
assert.ok(medias.every((m) => m.playing), "hiding the tab must keep audio and video playing without another frame");
assert.equal(masterVolume.value, frame.volume, "background audio must not fade out");
document.hidden = false;
focused = true;
document.dispatchEvent(new Event("visibilitychange"));
assert.ok(medias.every((m) => m.playing));
document.dispatchEvent(new Event("pointerlockchange"));
await new Promise(resolve => setTimeout(resolve, 110));
assert.deepEqual(messages.at(-1), ["lock", "0"], "foreground mouse release must still signal Escape");
assert.deepEqual(audioContext.filters.map((f) => f.frequency.value), [375, 375, 500, 500]);
assert.equal(audioContext.listener.positionX.value, 24);
assert.equal(audioContext.listener.positionY.value, 1.72);
send({ ...frame, y: 2.7 });
assert.equal(audioContext.listener.positionY.value, 2.7, "spatial listening height follows a jump");
assert.ok(Math.abs(audioContext.listener.forwardX.value - 1) < 0.00001);
const meters = JSON.parse(messages.findLast((m) => m[0] === "meters")[1]);
assert.equal(meters.length, 9);
assert.ok(meters[0] > 0);
assert.ok(meters[3] > 0, "distant stages still react to their own music");
assert.ok(meters[0] > meters[3], "stages must not share another track's lighting signal");
assert.deepEqual(meters.slice(6), [0, 0, 0]);
const clocks = () => JSON.parse(messages.findLast((m) => m[0] === "clocks")[1]);
assert.deepEqual(clocks(), [
  { seconds: 42, duration: 300, playing: true },
  { seconds: 42, duration: 300, playing: true },
  { seconds: 0, duration: 0, playing: false },
]);
video.currentTime = 0.2; video.seeking = true; audioContext.currentTime = 0.1;
send(frame);
assert.equal(clocks()[0].seconds, 0.2, "clock follows the media after a seek or loop, not AudioContext time");
assert.equal(clocks()[0].playing, false, "do not extrapolate through an in-progress seek");
video.currentTime = 42; video.seeking = false; audioContext.currentTime = 0.2;
send({ ...frame, paused: true });
assert.ok(clocks().every(c => !c.playing), "paused media clocks must freeze");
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
const beforeExit = messages.length;
pressF();
assert.equal(document.fullscreenElement, null);
assert.ok(!messages.slice(beforeExit).some(([event, data]) => event === "fullscreen" && data === "0"),
  "fullscreen state must not be cleared before the native exit event");
document.dispatchEvent(new Event("fullscreenchange"));
assert.deepEqual(messages.slice(-2), [["lock", "0"], ["fullscreen", "0"]],
  "clear stale mouse capture before leaving fullscreen so its release cannot open the pause menu");
assert.ok(worldFocused && !menu.open && video.playing, "F exit returns focus to the playing world");
pressF();
const beforeEscape = messages.length;
const fullscreenEscape = new Event("keydown", { cancelable: true });
Object.assign(fullscreenEscape, { code: "Escape", key: "Escape" });
window.dispatchEvent(fullscreenEscape);
assert.ok(fullscreenEscape.defaultPrevented);
assert.equal(document.fullscreenElement, null, "Escape must exit video fullscreen in the native handler");
assert.ok(!messages.slice(beforeEscape).some(([event]) => event === "pause"),
  "Escape fullscreen exit must not also pause the world");
document.dispatchEvent(new Event("fullscreenchange"));
send({ kind: "video", visible: false });
assert.ok(video.playing, "hiding the screen must keep the music playing");
pressF();
assert.equal(fullscreenRequests, 2, "F does nothing away from a video stage");
send({ kind: "video", visible: true, stage: 0 });
video.requestFullscreen = () => Promise.reject(new Error("denied"));
pressF();
await Promise.resolve();
assert.deepEqual(messages.at(-1), ["fullscreen", "0"], "denied fullscreen must not leave the world frozen");
const tapFullscreen = () => {
  const event = new Event("click", { cancelable: true });
  Object.defineProperty(event, "target", { value: { closest: selector => selector === "#video-fullscreen" } });
  el.dispatchEvent(event);
};
video.requestFullscreen = () => { fullscreenRequests++; document.fullscreenElement = video; return Promise.resolve(); };
const beforeTap = fullscreenRequests;
tapFullscreen();
assert.equal(fullscreenRequests, beforeTap + 1, "the touch button must request fullscreen synchronously inside the native tap");
tapFullscreen();
document.dispatchEvent(new Event("fullscreenchange"));
assert.equal(document.fullscreenElement, null);
delete video.requestFullscreen;
video.webkitEnterFullscreen = () => {
  video.webkitDisplayingFullscreen = true;
  video.dispatchEvent(new Event("webkitbeginfullscreen"));
};
video.webkitExitFullscreen = () => {
  video.webkitDisplayingFullscreen = false;
  video.dispatchEvent(new Event("webkitendfullscreen"));
};
tapFullscreen();
assert.equal(video.webkitDisplayingFullscreen, true, "iPhone video fullscreen must work without the standard Fullscreen API");
assert.deepEqual(messages.at(-1), ["fullscreen", "1"]);
video.webkitExitFullscreen();
assert.deepEqual(messages.slice(-2), [["lock", "0"], ["fullscreen", "0"]], "Safari Done returns to exploration without pausing");
video.webkitEnterFullscreen = () => { throw new Error("not ready"); };
tapFullscreen();
assert.deepEqual(messages.at(-1), ["fullscreen", "0"], "a synchronous mobile fullscreen failure must not freeze walking");
send({ kind: "video", visible: false });
const afterHidden = messages.length;
tapFullscreen();
assert.equal(messages.length, afterHidden, "the fullscreen button does nothing without a nearby video");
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
video.error = { code: 2 };
video.dispatchEvent(new Event("error"));
assert.match(messages.at(-1)[1], /network error/i, "download failures must not be mislabeled as unsupported formats");
assert.ok(video.src.endsWith("audio/video.mp4"), "network errors remain retryable without permanently disabling video");
video.error = null;
video.currentTime = 37.5;
const originalPlay = video.play;
video.play = function () {
  return this.src.endsWith("audio/video.mp4")
    ? Promise.reject(Object.assign(new Error("unsupported video"), { name: "NotSupportedError" }))
    : originalPlay.call(this);
};
send({ kind: "start" });
const sourcesBeforeFallback = audioContext.sources.length;
video.error = { code: 3 };
video.dispatchEvent(new Event("error"));
assert.ok(video.src.endsWith("audio/always%20there.mp3"), "decode failure must use the configured audio fallback");
assert.ok(video.playing && video.loop, "the song must keep playing when its video fails");
assert.equal(audioContext.sources.length, sourcesBeforeFallback, "fallback must reuse the existing spatial audio graph");
assert.equal(medias.length, 2, "fallback must not allocate another media player");
assert.deepEqual(messages.filter(([name]) => name === "video-unavailable"), [["video-unavailable", "0"]]);
video.dispatchEvent(new Event("loadedmetadata"));
assert.equal(video.currentTime, 37.5, "fallback resumes at the failed video's playback position");
await Promise.resolve();
assert.match(messages.at(-1)[1], /Continuing with audio only/, "the old video's rejected play promise must not overwrite the fallback notice");
const requestsBeforeFallback = fullscreenRequests;
send({ kind: "video", visible: true, stage: 0 });
pressF();
assert.equal(video["data-active"], undefined);
assert.equal(fullscreenRequests, requestsBeforeFallback, "failed video must not remain available for fullscreen");
const loadsBeforeAudioError = video.loads;
video.error = { code: 4 };
video.dispatchEvent(new Event("error"));
assert.equal(video.loads, loadsBeforeAudioError, "an unsupported fallback must not enter a retry loop");
assert.match(messages.at(-1)[1], /Could not load/);
assert.equal(messages.filter(([name]) => name === "video-unavailable").length, 1);
send({ ...frame, paused: true });
send({ kind: "start" });
assert.ok(video.src.endsWith("audio/always%20there.mp3"), "resuming retries audio, not the failed video");
hook.destroyed(el);
assert.ok(medias.every((m) => !m.playing && !m.src));
assert.ok(!audioContext.running);
for (const [file, code, fallback] of [
  ["audio/fallback.mp3", 4, true],
  ["audio/fallback.mp3", 1, false],
  ["audio/fallback.mp3", 2, false],
  ["javascript:alert(1)", 4, false],
  ["", 4, false],
]) {
  const root = new EventTarget(), media = new Audio(), events = [];
  root.querySelector = q => q === "#world" ? canvas : q === "#stage-video-0" ? media : q === "#pause-menu" ? menu : null;
  hook.mounted(root, { push: (...args) => events.push(args) });
  hook.onPort(root, JSON.stringify({ kind: "configure", stages: [{ title: "Fallback", file, video: "audio/video.mp4" }] }));
  media.error = { code };
  media.dispatchEvent(new Event("error"));
  assert.equal(events.some(([name]) => name === "video-unavailable"), fallback, `${file}, code ${code}`);
  assert.ok(media.paused, "a failed video must not start music while paused");
  if (fallback) {
    assert.ok(media.src.endsWith("audio/fallback.mp3"));
    media.duration = 10;
    media.dispatchEvent(new Event("loadedmetadata"));
    assert.equal(media.currentTime, 9.95, "a shorter fallback clamps the restored playback position");
  } else {
    assert.ok(media.src.endsWith("audio/video.mp4"), "invalid or absent fallbacks and interrupted downloads must not switch sources");
  }
  hook.destroyed(root);
}
for (const name of ["NotAllowedError", "AbortError", "NotSupportedError"]) {
  const root = new EventTarget(), media = new Audio(), events = [];
  let rejected = true;
  media.play = function () {
    return rejected && this.src.endsWith("video.mp4")
      ? Promise.reject(Object.assign(new Error(name), { name }))
      : originalPlay.call(this);
  };
  root.querySelector = q => q === "#world" ? canvas : q === "#stage-video-0" ? media : q === "#pause-menu" ? menu : null;
  hook.mounted(root, { push: (...args) => events.push(args) });
  hook.onPort(root, JSON.stringify({ kind: "configure", stages: [{ title: "Safari", file: "audio/fallback.mp3", video: "audio/video.mp4" }] }));
  hook.onPort(root, JSON.stringify({ kind: "start" }));
  await Promise.resolve();
  if (name === "NotAllowedError") {
    assert.match(events.at(-1)[1], /was blocked.*Resume/, "Safari permission failures must not be reported as format errors");
    assert.ok(!events.some(([event]) => event === "video-unavailable"));
    rejected = false;
    const resume = new Event("click");
    Object.defineProperty(resume, "target", { value: { closest: selector => selector.includes("#resume") } });
    root.dispatchEvent(resume);
    assert.ok(media.playing && media.src.endsWith("video.mp4"), "Resume retries video inside the original user gesture");
    await Promise.resolve();
    assert.deepEqual(events.at(-1), ["error", ""], "a successful retry clears the permission notice");
  } else if (name === "AbortError") {
    assert.ok(!events.some(([event]) => event === "error" || event === "video-unavailable"), "interrupted loads must not show spurious format failures");
  } else {
    assert.ok(media.playing && media.src.endsWith("audio/fallback.mp3"), "an unsupported play promise falls back even without a media error event");
    assert.ok(events.some(([event]) => event === "video-unavailable"));
  }
  hook.destroyed(root);
}
console.log("Platform checks passed: frequency bands, URL sources, spatial graph, distance filters, pause/resume, cleanup.");
