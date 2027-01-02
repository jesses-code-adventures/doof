import { applyGpu } from "./runtime/blood-gpu.js";

// v4's capability lane carries canvas batches and our app-owned platform commands.
export function registerPlatform(hook) {
  const bridges = new WeakMap();
  const decoder = new TextDecoder();
  window.__bw_caps ||= {};
  window.__bw_caps.gpu = (el, bytes) => {
    if (el.id !== "platform") {
      return applyGpu(el, bytes, lost => {
        bridges.get(el.closest("#platform"))?.notify(8, 0, lost ? "1" : "0");
      });
    }
    let bridge = bridges.get(el);
    if (!bridge) {
      bridge = mountPlatform(el, hook);
      bridges.set(el, bridge);
    }
    const data = decoder.decode(bytes);
    const msg = JSON.parse(data);
    if (msg.kind === "mount") return;
    if (msg.kind === "raf") return bridge.raf();
    if (msg.kind === "focus") {
      const game = el.querySelector("#stage-game:not([hidden])");
      return (game?.querySelector(".chess-square[tabindex='0']:not(:disabled)") || game?.querySelector("#chess-leave") || el.querySelector("#world")).focus({ preventScroll: true });
    }
    if (msg.kind === "volume") {
      try { localStorage.setItem("bush-volume", String(msg.value)); } catch {}
      return;
    }
    if (msg.kind === "capture") {
      const target = el.querySelector(msg.selector);
      try {
        if (msg.capture) target?.setPointerCapture(msg.id);
        else if (target?.hasPointerCapture(msg.id)) target.releasePointerCapture(msg.id);
      } catch {}
      return;
    }
    if (msg.kind === "frame" && msg.paused) bridge.resetClock();
    el.dispatchEvent(new CustomEvent("bw-port", { detail: data, bubbles: true }));
    hook.onPort(el, data);
  };
}

export function mountPlatform(el, hook) {
  const abort = new AbortController();
  const { signal } = abort;
  let alive = true, rafId = 0, lastFrame = 0;
  const notify = (kind, req, payload = "") => {
    // Capability callbacks can run while WASM is borrowed; deliver after the patch.
    queueMicrotask(() => {
      if (!alive) return;
      const input = el.querySelector("#host-events");
      input.value = JSON.stringify({ kind, req, payload });
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const bridge = {
    notify,
    resetClock() { lastFrame = 0; },
    raf() {
      if (rafId) return;
      rafId = requestAnimationFrame(now => {
        rafId = 0;
        const dt = lastFrame ? now - lastFrame : 0;
        lastFrame = now;
        notify(2, 8, `${now},${dt}`);
      });
    },
    destroy() {
      alive = false;
      abort.abort();
      cancelAnimationFrame(rafId);
      resize.disconnect();
      hook.destroyed(el);
    },
  };
  hook.mounted(el, { push: (event, data = "") => notify(9, 0, `platform\n${event}\n${data}`) });
  const canvas = el.querySelector("#world");
  canvas.addEventListener("environment-assets", e => notify(11, 0, e.detail), { signal });
  const resize = new ResizeObserver(() => {
    const rect = canvas.getBoundingClientRect();
    notify(1, 1, `${rect.width},${rect.height},${window.devicePixelRatio || 1}`);
  });
  resize.observe(canvas);
  for (const [name, req] of [["keydown", 2], ["keyup", 3]]) {
    window.addEventListener(name, ev => {
      if (ev.isComposing || ev.keyCode === 229) return;
      // The platform owns Escape synchronously, including native fullscreen exit.
      if (ev.key === "Escape" || ev.code === "Escape") return;
      if (name === "keydown" && ev.target.closest?.("input, button, summary, #stage-game")) return;
      notify(3, req, `${ev.key}\t${ev.code}\t0\t${ev.repeat ? 1 : 0}\t0`);
    }, { signal });
  }
  window.addEventListener("blur", () => notify(4, 4), { signal });
  const visibility = () => {
    lastFrame = 0;
    notify(5, 5, document.hidden ? "0" : "1");
  };
  document.addEventListener("visibilitychange", visibility, { signal });
  visibility();
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const media = () => notify(6, 6, motion.matches ? "1" : "0");
  motion.addEventListener("change", media, { signal });
  media();
  try { notify(7, 7, localStorage.getItem("bush-volume") ?? "0.45"); } catch {}
  for (const [name, offset] of [["pointerdown", 0], ["pointermove", 1], ["pointerup", 2], ["pointercancel", 2], ["lostpointercapture", 2]]) {
    el.addEventListener(name, ev => {
      const target = ev.target.closest?.("#world, #joystick");
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const payload = [ev.clientX - rect.x, ev.clientY - rect.y, ev.clientX, ev.clientY, rect.width, rect.height, ev.pointerId, ev.pointerType].join(",");
      notify(10, offset + (target.id === "joystick" ? 3 : 0), payload);
      // Switching from a captured mouse to touch is a look gesture, not a pause/bite.
      if (name === "pointerdown" && ev.pointerType === "touch" && document.pointerLockElement === canvas) document.exitPointerLock();
    }, { signal });
  }
  window.addEventListener("pagehide", ev => { if (!ev.persisted) bridge.destroy(); }, { signal });
  return bridge;
}
