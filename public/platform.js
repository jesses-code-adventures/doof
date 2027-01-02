// Browser-only bridge for blood-web hooks. World, movement, mix curves, and UI live in Blood.
import { registerPlatform } from "./bridge.js";
const rigs = new WeakMap();

export function bandLevels(bytes, sampleRate, fftSize) {
  const band = (lo, hi) => {
    const start = Math.max(1, Math.floor(lo * fftSize / sampleRate));
    const end = Math.min(bytes.length, Math.ceil(hi * fftSize / sampleRate));
    let energy = 0;
    for (let i = start; i < end; i++) energy += (bytes[i] / 255) ** 2;
    return end > start ? Math.sqrt(energy / (end - start)) : 0;
  };
  return [band(35, 160), band(160, 2400), band(2400, 12000)];
}

function smooth(param, value, time) {
  param.setTargetAtTime(value, time, 0.07);
}

function setPosition(node, x, y, z, now) {
  if (node.positionX) {
    smooth(node.positionX, x, now);
    smooth(node.positionY, y, now);
    smooth(node.positionZ, z, now);
  } else node.setPosition(x, y, z);
}

function error(rig, text) {
  if (rig.lastError === text) return;
  rig.lastError = text;
  rig.ctx.push("error", text);
}

function mediaUrl(source) {
  const url = new URL(source, document.baseURI);
  if (url.protocol !== "https:" && !(url.origin === location.origin && url.protocol === "http:"))
    throw new Error("unsupported protocol");
  return url.href;
}

function ensureAudio(rig) {
  if (rig.audio) return true;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) { error(rig, "Web Audio is unavailable in this browser. You can still explore."); return false; }
  try {
    rig.audio = new Ctor();
    rig.master = rig.audio.createGain();
    rig.master.gain.value = 0;
    const limiter = rig.audio.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 3;
    limiter.ratio.value = 12;
    rig.master.connect(limiter).connect(rig.audio.destination);
    for (const track of rig.tracks) {
      if (!track.media) continue;
      const source = rig.audio.createMediaElementSource(track.media);
      track.analyser = rig.audio.createAnalyser();
      track.analyser.fftSize = 2048;
      track.analyser.smoothingTimeConstant = 0.35;
      track.bins = new Uint8Array(track.analyser.frequencyBinCount);
      track.filters = [rig.audio.createBiquadFilter(), rig.audio.createBiquadFilter()];
      for (const filter of track.filters) {
        filter.type = "highpass";
        filter.frequency.value = 25;
        filter.Q.value = Math.SQRT1_2;
      }
      track.gain = rig.audio.createGain();
      track.gain.gain.value = 0;
      track.panner = rig.audio.createPanner();
      // Equalpower keeps left/right placement but applies no spectral filter, so
      // turning to face a stage changes only the stereo balance, never the tone.
      track.panner.panningModel = "equalpower";
      // Blood owns attenuation; applying Web Audio's distance law too would double it.
      track.panner.rolloffFactor = 0;
      setPosition(track.panner, track.x, track.y ?? 1.7, track.z, rig.audio.currentTime);
      source.connect(track.analyser).connect(track.filters[0]).connect(track.filters[1])
        .connect(track.gain).connect(track.panner).connect(rig.master);
    }
    return true;
  } catch (e) {
    error(rig, `Could not initialize spatial audio: ${e.message}`);
    return false;
  }
}

function play(rig) {
  if (!ensureAudio(rig)) return;
  rig.audio.resume().catch(() => error(rig, "Tap Sound or resume to enable audio."));
  for (const track of rig.tracks) {
    if (!track.media) continue;
    if (track.media.error) track.media.load();
    const source = track.media.src;
    const blocked = `Playback of “${track.title}” was blocked. Pause and tap Resume to allow playback.`;
    const result = track.media.play();
    result?.then(() => {
      if (rig.lastError === blocked) error(rig, "");
    }, e => {
      if (rig.paused || track.media.src !== source || e?.name === "AbortError") return;
      if (e?.name === "NotSupportedError") { track.fail(4); return; }
      error(rig, e?.name === "NotAllowedError" ? blocked : `Could not play “${track.title}”. Pause and resume to retry.`);
    });
  }
}

function lock(rig) {
  if (rig.gameActive) return;
  if (!window.matchMedia("(pointer: fine)").matches) return;
  const canvas = rig.el.querySelector("#world");
  try { canvas?.requestPointerLock?.()?.catch?.(() => {}); } catch {}
}

function leaveGame(rig) {
  cancelChessDrag(rig);
  rig.gameActive = false;
  rig.ctx.push("game-leave");
}

function cancelChessDrag(rig, notify = true) {
  const drag = rig.chessDrag;
  if (!drag) return;
  rig.chessDrag = null;
  drag.ghost?.remove();
  drag.source.removeAttribute("data-drag-source");
  drag.over?.removeAttribute("data-drag-over");
  try { if (drag.capture?.hasPointerCapture(drag.id)) drag.capture.releasePointerCapture(drag.id); } catch {}
  if (notify && drag.ghost) rig.ctx.push("game-drag-cancel");
}

// Pointer geometry and a drag image only; Blood validates selection, drops and promotions.
function chessPointers(rig, signal) {
  const el = rig.el;
  el.addEventListener("pointerdown", e => {
    if (!rig.gameActive || rig.paused || e.button !== 0 || e.isPrimary === false) return;
    rig.chessClickUntil = 0;
    const source = e.target.closest?.(".chess-square.white-piece:not(:disabled)");
    if (!source) return;
    cancelChessDrag(rig);
    rig.chessDrag = { id: e.pointerId, source, from: source.dataset.index,
      ply: el.querySelector("#chess-moves").dataset.ply, x: e.clientX, y: e.clientY };
  }, { signal });
  document.addEventListener("pointermove", e => {
    const drag = rig.chessDrag;
    if (!drag || e.pointerId !== drag.id) return;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      const rect = drag.source.getBoundingClientRect();
      drag.size = rect.width;
      drag.ghost = document.createElement("span");
      drag.ghost.id = "chess-drag-piece";
      drag.ghost.setAttribute("aria-hidden", "true");
      drag.ghost.textContent = drag.source.textContent;
      Object.assign(drag.ghost.style, { width: `${drag.size}px`, height: `${drag.size}px`, fontSize: getComputedStyle(drag.source).fontSize, left: "0", top: "0" });
      document.body.append(drag.ghost);
      drag.source.setAttribute("data-drag-source", "");
      // Keep capture off the buttons Blood patches during selection.
      drag.capture = document.body;
      try { drag.capture.setPointerCapture(e.pointerId); } catch {}
      rig.ctx.push("game-drag-start", drag.from);
    }
    e.preventDefault();
    drag.ghost.style.transform = `translate(${e.clientX - drag.size / 2}px,${e.clientY - drag.size / 2}px)`;
    drag.over?.removeAttribute("data-drag-over");
    drag.over = document.elementFromPoint(e.clientX, e.clientY)?.closest(".chess-square");
    drag.over?.setAttribute("data-drag-over", "");
  }, { signal });
  document.addEventListener("pointerup", e => {
    const drag = rig.chessDrag;
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.ghost) {
      e.preventDefault();
      rig.chessClickUntil = e.timeStamp + 300;
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest(".chess-square");
      if (target) rig.ctx.push("game-drag-end", `${drag.from},${target.dataset.index}`);
      else rig.ctx.push("game-drag-cancel");
    }
    cancelChessDrag(rig, false);
  }, { signal });
  for (const name of ["pointercancel", "lostpointercapture"]) document.addEventListener(name, e => {
    if (rig.chessDrag?.id === e.pointerId && (name === "pointercancel" || e.target === rig.chessDrag.capture)) cancelChessDrag(rig);
  }, { signal });
  el.addEventListener("click", e => {
    if (e.detail && e.timeStamp <= (rig.chessClickUntil || 0)) {
      e.preventDefault(); e.stopImmediatePropagation(); rig.chessClickUntil = 0;
    }
  }, { capture: true, signal });
  window.addEventListener("blur", () => cancelChessDrag(rig), { signal });
  document.addEventListener("visibilitychange", () => { if (document.hidden) cancelChessDrag(rig); }, { signal });
}

function focusGame(rig) {
  queueMicrotask(() => {
    if (!rig.gameActive || rig.paused) return;
    const game = rig.el.querySelector("#stage-game");
    (game?.querySelector("#chess-promotion button, #table-confirm button") || game?.querySelector(".chess-square[tabindex='0']:not(:disabled)") || game?.querySelector(".table-game button:not(:disabled):not(.table-close)") || game?.querySelector("#chess-leave, .table-close"))?.focus();
  });
}

function videoFullscreen(rig) {
  return !!rig.videoEl && (document.fullscreenElement === rig.videoEl || rig.videoEl.webkitDisplayingFullscreen === true);
}

function fullscreen(rig, on) {
  const video = rig.videoEl;
  if (!video) return;
  try {
    if (on) {
      const request = video.requestFullscreen || video.webkitEnterFullscreen;
      if (!request) return error(rig, "Fullscreen video is unavailable in this browser.");
      rig.ctx.push("fullscreen", "1");
      request.call(video)?.catch?.(() => rig.ctx.push("fullscreen", "0"));
    } else if (document.fullscreenElement === video) {
      document.exitFullscreen().catch(() => rig.ctx.push("fullscreen", "1"));
    } else if (video.webkitDisplayingFullscreen) {
      video.webkitExitFullscreen();
    }
  } catch {
    rig.ctx.push("fullscreen", videoFullscreen(rig) ? "1" : "0");
  }
}

function reportFullscreen(rig) {
  const active = videoFullscreen(rig);
  // Clear old mouse capture before ending fullscreen; its release is not a pause gesture.
  if (!active) rig.ctx.push("lock", "0");
  rig.ctx.push("fullscreen", active ? "1" : "0");
  if (!active && !rig.paused) {
    rig.el.querySelector("#world").focus({ preventScroll: true });
    lock(rig);
  }
}

const hook = {
  mounted(el, ctx) {
    const rig = { el, ctx, tracks: [], videoEl: null, paused: true, started: false, audio: null, lastError: "", abort: new AbortController(), gameActive: false };
    rigs.set(el, rig);
    if (location.hostname === "localhost" || location.hostname === "127.0.0.1" || location.hostname === "::1") {
      ctx.push("localdev", "1");
    }
    const signal = rig.abort.signal;
    chessPointers(rig, signal);
    const canvas = el.querySelector("#world");
    document.addEventListener("pointerlockchange", () => {
      const report = () => {
        if (signal.aborted) return;
        const locked = document.pointerLockElement === canvas;
        const focused = !document.hidden && document.hasFocus();
        ctx.push("lock", locked ? "1" : focused ? "0" : "background");
      };
      // Give native tab/fullscreen focus transitions time to settle before pausing.
      if (document.pointerLockElement === canvas) report();
      else setTimeout(report, 100);
    }, { signal });
    document.addEventListener("fullscreenchange", () => reportFullscreen(rig), { signal });
    document.addEventListener("mousemove", (ev) => {
      if (document.pointerLockElement === canvas && !rig.paused && !rig.gameActive)
        ctx.push("look", JSON.stringify({ dx: ev.movementX, dy: ev.movementY }));
    }, { signal });
    canvas.addEventListener("pointerdown", (ev) => {
      if (!rig.paused && ev.pointerType === "mouse") lock(rig);
    }, { signal });
    // Preserve the native gesture for Safari's autoplay rules, even if WASM's event lane is busy.
    el.addEventListener("click", (ev) => {
      if (ev.target.closest("#video-fullscreen") && !rig.paused && !rig.gameActive && rig.videoVisible) {
        // Mobile fullscreen also needs the original tap, not a queued WASM command.
        fullscreen(rig, !videoFullscreen(rig));
      }
      if (ev.target.closest("#enter, #resume, .volume") && rig.tracks.length) {
        if (!rig.paused || ev.target.closest("#enter, #resume")) play(rig);
      }
    }, { capture: true, signal });
    el.addEventListener("cancel", (ev) => {
      if (ev.target.id === "pause-menu") { ev.preventDefault(); ctx.push("resume"); }
    }, { capture: true, signal });
    window.addEventListener("keydown", (ev) => {
      if (rig.gameActive && !rig.paused) {
        if (ev.key === "Escape" || ev.code === "Escape") {
          ev.preventDefault(); ev.stopImmediatePropagation(); leaveGame(rig);
        }
        const square = ev.target.closest?.(".chess-square");
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 }[ev.key];
        if (square && step) {
          ev.preventDefault(); ev.stopImmediatePropagation();
          const i = Number(square.dataset.index), next = i + step;
          if (next >= 0 && next < 64 && (Math.abs(step) === 8 || Math.floor(i / 8) === Math.floor(next / 8))) {
            const target = el.querySelector(`.chess-square[data-index="${next}"]`);
            target?.focus();
            ctx.push("game-focus", String(next));
          }
        }
        return;
      }
      if ((ev.code === "KeyF" || ev.key?.toLowerCase() === "f") && !rig.paused && rig.videoVisible) {
        // Fullscreen requires the native key gesture, not the queued WASM port.
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (!ev.repeat) fullscreen(rig, !videoFullscreen(rig));
        return;
      }
      if ((ev.key === "Escape" || ev.code === "Escape") && rig.started && !rig.paused) {
        // The same Escape must not both open the dialog and trigger its native cancel action.
        ev.preventDefault();
        ev.stopImmediatePropagation();
        if (videoFullscreen(rig)) fullscreen(rig, false);
        else if (!document.fullscreenElement) ctx.push("pause");
      }
    }, { capture: true, signal });
    window.addEventListener("keydown", (ev) => {
      if (!rig.paused && !ev.target.closest?.("input, button, summary, #stage-game") &&
          ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(ev.key))
        ev.preventDefault();
    }, { signal });
    try {
      // This check creates the context; its immutable depth setting must match the renderer.
      if (!canvas.getContext("webgl2", { antialias: false, depth: true, premultipliedAlpha: true }))
        ctx.push("gpu-error", "This world needs WebGL2. Enable hardware acceleration or try a recent browser.");
    } catch {
      ctx.push("gpu-error", "WebGL2 could not start. Try a browser with hardware acceleration enabled.");
    }
    ctx.push("ready");
  },

  onPort(el, data) {
    const rig = rigs.get(el);
    if (!rig) return;
    const msg = JSON.parse(data);
    if (msg.kind === "stage-game") {
      rig.gameActive = msg.open === true;
      if (!rig.gameActive) { cancelChessDrag(rig); return; }
      // Mark active before releasing the mouse: this is sitting down, not pausing.
      if (document.pointerLockElement === el.querySelector("#world")) document.exitPointerLock();
      focusGame(rig);
    } else if (msg.kind === "game-focus") {
      focusGame(rig);
    } else if (msg.kind === "configure") {
      rig.tracks = msg.stages.map((stage, i) => {
        const source = stage.video || stage.file;
        if (!source) return { ...stage, media: null };
        let url;
        try {
          url = mediaUrl(source);
        } catch {
          error(rig, `Invalid media URL for “${stage.title}”. Use a local file or HTTPS URL.`);
          return { ...stage, media: null };
        }
        // One media element supplies both the screen and spatial audio: one clock, no drift.
        const media = stage.video ? el.querySelector(`#stage-video-${i}`) : new Audio();
        if (!media) { error(rig, `Missing video element for “${stage.title}”.`); return { ...stage, media: null }; }
        media.crossOrigin = "anonymous";
        media.preload = "none";
        media.loop = true;
        media.src = url;
        const track = { ...stage, media, audioOnly: false };
        track.fail = code => {
          const reason = ({
            1: "Loading was interrupted",
            2: "A network error interrupted the download",
            3: "The browser could not decode the media",
            4: "The media source is unavailable or its format is unsupported",
          })[code] || "An unknown media error occurred";
          // shortcut: add a WebM rendition if browsers without H.264 need video as well as audio.
          if (stage.video && stage.file && !track.audioOnly && (code === 3 || code === 4)) {
            let fallback;
            try { fallback = mediaUrl(stage.file); }
            catch { error(rig, `Invalid audio fallback URL for “${stage.title}”. Use a local file or HTTPS URL.`); return; }
            const position = Number.isFinite(media.currentTime) ? media.currentTime : 0;
            track.audioOnly = true;
            if (rig.videoEl === media) {
              if (videoFullscreen(rig)) fullscreen(rig, false);
              media.removeAttribute("data-active");
              rig.videoEl = null;
              rig.videoVisible = false;
            }
            rig.ctx.push("video-unavailable", String(i));
            // Reuse the video element and its existing spatial graph; never play two soundtracks.
            media.addEventListener("loadedmetadata", () => {
              if (position > 0 && Number.isFinite(media.duration) && media.duration > 0)
                media.currentTime = Math.min(position, Math.max(0, media.duration - 0.05));
            }, { once: true, signal: rig.abort.signal });
            media.src = fallback;
            media.load();
            error(rig, `Video unavailable for “${stage.title}”: ${reason}. Continuing with audio only.`);
            if (!rig.paused) play(rig);
            return;
          }
          error(rig, `Could not load “${stage.title}”: ${reason}. Pause and resume to retry.`);
        };
        media.addEventListener("error", () => {
          const code = media.error?.code;
          if (code) track.fail(code);
        }, { signal: rig.abort.signal });
        if (stage.video) {
          for (const name of ["webkitbeginfullscreen", "webkitendfullscreen"])
            media.addEventListener(name, () => reportFullscreen(rig), { signal: rig.abort.signal });
        }
        return track;
      });
    } else if (msg.kind === "start") {
      rig.started = true;
      rig.paused = false;
      el.querySelector("#pause-menu")?.close();
      play(rig);
      if (rig.gameActive) focusGame(rig);
      lock(rig);
    } else if (msg.kind === "video") {
      if (rig.videoEl) {
        if (videoFullscreen(rig)) fullscreen(rig, false);
        rig.videoEl.removeAttribute("data-active");
      }
      const track = msg.visible ? rig.tracks[msg.stage] : null;
      rig.videoEl = track?.video && !track.audioOnly ? track.media : null;
      rig.videoVisible = !!rig.videoEl;
      if (rig.videoEl) rig.videoEl.setAttribute("data-active", "");
    } else if (msg.kind === "video-fullscreen") {
      fullscreen(rig, msg.on);
    } else if (msg.kind === "frame") {
      const changed = rig.paused !== msg.paused;
      rig.paused = msg.paused;
      if (rig.paused) cancelChessDrag(rig);
      queueMicrotask(() => {
        if (rig.abort.signal.aborted) return;
        const moves = el.querySelector("#chess-moves");
        if (moves && moves.dataset.ply !== rig.chessPly) {
          rig.chessPly = moves.dataset.ply;
          moves.scrollTop = moves.scrollHeight;
          if (rig.chessDrag && rig.chessDrag.ply !== rig.chessPly) cancelChessDrag(rig);
        }
      });
      const menu = el.querySelector("#pause-menu");
      if (rig.paused && rig.started) {
        if (!menu.open) menu.showModal();
        if (document.pointerLockElement) document.exitPointerLock();
      } else if (menu.open) menu.close();
      if (!rig.audio) return;
      if (changed && rig.paused) for (const t of rig.tracks) t.media?.pause();
      else if (changed && rig.started) play(rig);
      const now = rig.audio.currentTime;
      smooth(rig.master.gain, msg.muted || msg.paused ? 0 : msg.volume, now);
      setPosition(rig.audio.listener, msg.x, msg.y, msg.z, now);
      const listener = rig.audio.listener;
      const fx = Math.sin(msg.yaw), fz = -Math.cos(msg.yaw);
      if (listener.forwardX) {
        smooth(listener.forwardX, fx, now); smooth(listener.forwardY, 0, now); smooth(listener.forwardZ, fz, now);
        smooth(listener.upX, 0, now); smooth(listener.upY, 1, now); smooth(listener.upZ, 0, now);
      } else listener.setOrientation(fx, 0, fz, 0, 1, 0);
      // Audio analysis is inherently ~12 Hz; don't re-encode/re-decode spectrum every rAF.
      if (now - (rig.lastMetersAt ?? -1) < 0.08) return;
      rig.lastMetersAt = now;
      rig.ctx.push("clocks", JSON.stringify(rig.tracks.map(({ media }) => ({
        seconds: media && Number.isFinite(media.currentTime) ? media.currentTime : 0,
        duration: media && Number.isFinite(media.duration) ? media.duration : 0,
        playing: !!media && !rig.paused && !media.paused && !media.seeking && media.readyState >= 3,
      }))));
      const levels = [];
      for (let i = 0; i < rig.tracks.length; i++) {
        const track = rig.tracks[i], voice = msg.voices[i];
        if (!track.media || !track.gain || !voice) { levels.push(0, 0, 0); continue; }
        smooth(track.gain.gain, voice.gain, now);
        for (const f of track.filters) smooth(f.frequency, voice.cutoff, now);
        if (!rig.paused) {
          track.analyser.getByteFrequencyData(track.bins);
          levels.push(...bandLevels(track.bins, rig.audio.sampleRate, track.analyser.fftSize));
        } else levels.push(0, 0, 0);
      }
      rig.ctx.push("meters", JSON.stringify(levels));
    }
  },

  destroyed(el) {
    const rig = rigs.get(el);
    if (!rig) return;
    rig.abort.abort();
    cancelChessDrag(rig, false);
    rig.gameActive = false;
    if (document.fullscreenElement === rig.videoEl) document.exitFullscreen().catch(() => {});
    for (const t of rig.tracks) {
      if (t.media) { t.media.pause(); t.media.removeAttribute("src"); t.media.load(); }
    }
    rig.audio?.close().catch(() => {});
    if (document.pointerLockElement === el.querySelector("#world")) document.exitPointerLock();
    rigs.delete(el);
  },
};

if (typeof window !== "undefined") {
  registerPlatform(hook);
}

export default hook;
