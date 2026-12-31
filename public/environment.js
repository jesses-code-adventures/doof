// Bloodshot-baked data stays outside WASM and is uploaded once per WebGL context.
const textures = [
  { id: 100, width: 2048, height: 256, url: new URL("./environment/materials.rgba", import.meta.url), repeat: true },
  { id: 101, width: 512, height: 256, url: new URL("./environment/sky.rgba", import.meta.url), repeat: true },
  { id: 102, width: 1024, height: 32, url: new URL("./environment/grade.rgba", import.meta.url), repeat: false },
];

export async function fetchTexture(spec, fetcher = fetch) {
  const response = await fetcher(spec.url);
  if (!response.ok) throw new Error(`Environment asset: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== spec.width * spec.height * 4) throw new Error("Environment texture has an invalid size");
  return { ...spec, bytes };
}

export async function loadEnvironment(state) {
  const generation = state.assetGeneration;
  try {
    const sources = await Promise.all(textures.map(spec => fetchTexture(spec)));
    const gl = state.gl;
    if (gl.isContextLost() || generation !== state.assetGeneration) return;
    const active = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.activeTexture(gl.TEXTURE0 + 7);
    const binding = gl.getParameter(gl.TEXTURE_BINDING_2D);
    try {
      for (const source of sources) {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, source.width, source.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source.bytes);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, source.repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.generateMipmap(gl.TEXTURE_2D);
        state.textures.set(source.id, { tex, w: source.width, h: source.height });
      }
    } finally {
      gl.bindTexture(gl.TEXTURE_2D, binding); gl.activeTexture(active);
    }
    state.canvas.dataset.environment = "ready";
    state.canvas.dispatchEvent(new CustomEvent("environment-assets", { detail: "" }));
  } catch (error) {
    if (generation !== state.assetGeneration) return;
    console.error("Environment assets:", error);
    state.canvas.dataset.environment = "failed";
    state.canvas.dispatchEvent(new CustomEvent("environment-assets", { detail: "Could not load the detailed environment. Reload to retry." }));
  }
}
