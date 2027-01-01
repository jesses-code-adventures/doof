// Bloodshot-baked data stays outside WASM and is uploaded once per WebGL context.
const textures = [
  { id: 100, width: 2048, height: 256, url: new URL("./environment/materials.rgba", import.meta.url), repeat: true },
  { id: 101, width: 512, height: 256, url: new URL("./environment/sky.rgba", import.meta.url), repeat: true },
  { id: 102, width: 1024, height: 32, url: new URL("./environment/grade.rgba", import.meta.url), repeat: false },
  { id: 103, width: 1024, height: 640, url: new URL("./environment/shadows.rgba", import.meta.url), repeat: false },
  { id: 104, width: 1024, height: 2560, url: new URL("./environment/canopy.png", import.meta.url), image: true },
  { id: 105, width: 1024, height: 2560, url: new URL("./environment/canopy-normal.png", import.meta.url), image: true },
];
const meshSources = [
  { id: 100, url: new URL("./environment/vegetation.bin", import.meta.url) },
  { id: 101, url: new URL("./environment/festival.bin", import.meta.url) },
];

export function decodeMesh(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 16 || view.getUint32(0, true) !== 0x48534d44 || view.getUint32(4, true) !== 1) throw new Error("Invalid environment mesh header");
  const vertices = view.getUint32(8, true), count = view.getUint32(12, true), start = 16 + vertices * 48;
  if (!vertices || vertices > 1000000 || count > 5000000 || bytes.byteLength !== start + count * 4 || count % 3) throw new Error("Invalid environment mesh size");
  const indices = new Uint32Array(bytes.buffer.slice(bytes.byteOffset + start, bytes.byteOffset + bytes.byteLength));
  if (indices.some(index => index >= vertices)) throw new Error("Environment mesh index is out of bounds");
  const data = new Float32Array(bytes.buffer.slice(bytes.byteOffset + 16, bytes.byteOffset + start));
  if (data.some(value => !Number.isFinite(value))) throw new Error("Environment mesh contains non-finite vertices");
  return { data, indices };
}

export async function fetchTexture(spec, fetcher = fetch) {
  const response = await fetcher(spec.url);
  if (!response.ok) throw new Error(`Environment asset: HTTP ${response.status}`);
  if (spec.image) {
    const bitmap = await createImageBitmap(await response.blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    if (bitmap.width !== spec.width || bitmap.height !== spec.height) { bitmap.close(); throw new Error("Environment image has an invalid size"); }
    return { ...spec, bitmap };
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength !== spec.width * spec.height * 4) throw new Error("Environment texture has an invalid size");
  return { ...spec, bytes };
}

export async function loadEnvironment(state) {
  const generation = state.assetGeneration;
  try {
    const meshes = await Promise.all(meshSources.map(async source => {
      const response = await fetch(source.url);
      if (!response.ok) throw new Error(`Environment mesh: HTTP ${response.status}`);
      return { id: source.id, ...decodeMesh(new Uint8Array(await response.arrayBuffer())) };
    }));
    const sources = await Promise.all(textures.map(spec => fetchTexture(spec)));
    const gl = state.gl;
    if (gl.isContextLost() || generation !== state.assetGeneration) {
      sources.forEach(source => source.bitmap?.close());
      return;
    }
    const active = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.activeTexture(gl.TEXTURE0 + 7);
    const binding = gl.getParameter(gl.TEXTURE_BINDING_2D);
    const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING), array = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    gl.bindVertexArray(null);
    const element = gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING);
    try {
      for (const mesh of meshes) {
        const buf = gl.createBuffer(), index = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, mesh.data, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
        state.buffers.set(mesh.id, { buf, index, size: mesh.data.byteLength, dynamic: false });
      }
      for (const source of sources) {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        if (source.bitmap) {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source.bitmap);
          source.bitmap.close();
        } else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, source.width, source.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source.bytes);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, source.repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.generateMipmap(gl.TEXTURE_2D);
        state.textures.set(source.id, { tex, w: source.width, h: source.height });
      }
    } finally {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, element);
      gl.bindBuffer(gl.ARRAY_BUFFER, array); gl.bindVertexArray(vao);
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
