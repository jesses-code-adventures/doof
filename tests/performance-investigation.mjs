// Controlled experiments on a paused, production frame. Diagnostic removals never ship.
export async function investigateRendering() {
  const gl = world.getContext("webgl2"), program = window.__worldProgram;
  const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  if (!timer || !window.__replayFrame) throw new Error("GPU timers and a captured frame are required");
  const source = gl.getAttachedShaders(program).map(shader => ({
    type: gl.getShaderParameter(shader, gl.SHADER_TYPE), text: gl.getShaderSource(shader),
  }));
  const uniforms = [];
  for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
    const u = gl.getActiveUniform(program, i), values = [];
    for (let j = 0; j < u.size; j++) {
      const name = u.size > 1 ? u.name.replace("[0]", `[${j}]`) : u.name;
      const value = gl.getUniform(program, gl.getUniformLocation(program, name));
      values.push(...(typeof value === "number" ? [value] : value));
    }
    uniforms.push({ name: u.name, type: u.type, values });
  }
  const replaceBody = (text, signature, body) => {
    const start = text.indexOf(signature);
    if (start < 0) throw new Error(`Missing shader function: ${signature}`);
    const open = text.indexOf("{", start);
    let end = open + 1, braces = 1;
    for (; braces && end < text.length; end++) {
      if (text[end] === "{") braces++;
      if (text[end] === "}") braces--;
    }
    return text.slice(0, open + 1) + body + text.slice(end - 1);
  };
  const programs = [];
  const compile = transform => {
    const shaders = source.map(({ type, text }) => {
      const shader = gl.createShader(type);
      const changed = type === gl.FRAGMENT_SHADER ? transform(text) : text;
      if (type === gl.FRAGMENT_SHADER && changed === text) throw new Error("Experiment did not change the shader");
      gl.shaderSource(shader, changed); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      return shader;
    });
    const variant = gl.createProgram();
    shaders.forEach(shader => gl.attachShader(variant, shader)); gl.linkProgram(variant);
    shaders.forEach(shader => gl.deleteShader(shader));
    if (!gl.getProgramParameter(variant, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(variant));
    gl.useProgram(variant);
    for (const u of uniforms) {
      const loc = gl.getUniformLocation(variant, u.name);
      if (loc === null) continue;
      if (u.type === gl.FLOAT) gl.uniform1fv(loc, u.values);
      else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(loc, u.values);
      else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(loc, u.values);
      else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(loc, u.values);
      else gl.uniform1iv(loc, u.values);
    }
    gl.useProgram(program);
    programs.push(variant);
    return variant;
  };
  const originalDraw = gl.drawArrays, originalInstanced = gl.drawArraysInstanced, originalElements = gl.drawElementsInstanced;
  let active = null, fraction = null, farSize = null, allocated = null, pass = 0, debugPixels = null, view = null, skipVegetation = false;
  const applyView = () => {
    if (!view) return;
    const p = gl.getParameter(gl.CURRENT_PROGRAM);
    gl.uniform3fv(gl.getUniformLocation(p, "u_eye"), view.eye);
    gl.uniform2fv(gl.getUniformLocation(p, "u_look"), view.look);
  };
  const originalActive = gl.getParameter(gl.ACTIVE_TEXTURE);
  gl.activeTexture(gl.TEXTURE0 + 7);
  const spareBinding = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.activeTexture(originalActive);
  gl.drawArrays = function(...args) {
    const isFar = pass++ === 0;
    if (!isFar) { applyView(); return originalDraw.apply(gl, args); }
    const viewport = gl.getParameter(gl.VIEWPORT);
    farSize ||= [viewport[2], viewport[3]];
    const width = fraction === null ? farSize[0] : Math.round(world.width * fraction);
    const height = fraction === null ? farSize[1] : Math.round(world.height * fraction);
    const texture = gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME);
    if (!allocated || allocated.texture !== texture || allocated.width !== width || allocated.height !== height) {
      const unit = gl.getParameter(gl.ACTIVE_TEXTURE);
      gl.activeTexture(gl.TEXTURE0 + 7); gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindTexture(gl.TEXTURE_2D, spareBinding); gl.activeTexture(unit);
      const depth = gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME);
      const previous = gl.getParameter(gl.RENDERBUFFER_BINDING);
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, width, height);
      gl.bindRenderbuffer(gl.RENDERBUFFER, previous);
      allocated = { texture, width, height };
    }
    gl.viewport(0, 0, width, height);
    if (active) gl.useProgram(active);
    applyView();
    const result = originalDraw.apply(gl, args);
    if (debugPixels) gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, debugPixels);
    if (active) gl.useProgram(program);
    return result;
  };
  gl.drawArraysInstanced = function(...args) {
    if (skipVegetation && gl.getParameter(gl.CURRENT_PROGRAM) === window.__canopyProgram) return;
    applyView();
    return originalInstanced.apply(gl, args);
  };
  gl.drawElementsInstanced = function(...args) {
    if (skipVegetation && gl.getParameter(gl.CURRENT_PROGRAM) === window.__environmentProgram) return;
    applyView();
    return originalElements.apply(gl, args);
  };
  const replay = () => { pass = 0; window.__replayFrame(); };
  const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const measure = async () => {
    for (let i = 0; i < 3; i++) replay();
    const gpu = [], cpu = [];
    for (let i = 0; i < 7; i++) {
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      const query = gl.createQuery(), start = performance.now();
      gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      replay();
      gl.endQuery(timer.TIME_ELAPSED_EXT);
      cpu.push(performance.now() - start);
      gl.flush();
      try {
        const deadline = performance.now() + 15000;
        while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
          if (performance.now() > deadline) throw new Error("GPU timing timed out");
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        if (gl.getParameter(timer.GPU_DISJOINT_EXT)) throw new Error("GPU timing interrupted");
        gpu.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      } finally { gl.deleteQuery(query); }
    }
    return { gpuMs: median(gpu), cpuReplayMs: median(cpu) };
  };
  const capture = () => {
    replay();
    const pixels = new Uint8Array(world.width * world.height * 4);
    gl.readPixels(0, 0, world.width, world.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  };
  const difference = (a, b) => {
    let changedChannels = 0, maxError = 0;
    for (let i = 0; i < a.length; i++) {
      const error = Math.abs(a[i] - b[i]);
      if (error) changedChannels++;
      maxError = Math.max(maxError, error);
    }
    return { changedChannels, maxError };
  };
  const image = pixels => {
    const canvas = document.createElement("canvas");
    canvas.width = world.width; canvas.height = world.height;
    const flipped = new Uint8ClampedArray(pixels.length), stride = world.width * 4;
    for (let y = 0; y < world.height; y++) {
      flipped.set(pixels.subarray(y * stride, (y + 1) * stride), (world.height - y - 1) * stride);
    }
    canvas.getContext("2d").putImageData(new ImageData(flipped, world.width, world.height), 0, 0);
    return canvas.toDataURL("image/png").split(",")[1];
  };
  const results = { quality: {}, experiments: {}, views: {}, images: {}, uniforms: uniforms.map(u => ({ name: u.name, components: u.values.length })) };
  try {
    for (const scale of [null, .3, .5, .75, 1]) {
      fraction = scale; active = null;
      results.quality[scale === null ? "current" : String(scale)] = await measure();
    }
    fraction = 1;
    const reference = capture();
    const experiments = [
      ["uncachedAtmosphere", text => text.replace("if(slot!=atmosphereSlot)", "if(true)"), true],
      ["searchAboveCanopy", text => text.replace("if(p.y>23.) return vec2(4.,1.);", ""), true],
      ["noAtmosphere", text => replaceBody(text, "vec3 atmosphere(", "return vec3(0);")],
      ["noPaths", text => replaceBody(text, "vec4 trailAt(", "return vec4(0,10000,1,-1);")],
      ["noNormalSamples", text => text.replace(/vec2 e=vec2\(1\.,-1\.\)\*\.015;[\s\S]*?n=normalize\(n\);/, "n=vec3(0,1,0);")],
      ["noSurfaceLighting", text => replaceBody(text, "vec3 lightAt(", "return vec3(.2);")],
      ["uncappedSteps", text => text.replace("t+=clamp(h.x*.8,u_nearPass==1?.001:.016,3.0);", "t+=max(h.x*.8,u_nearPass==1?.001:.016);")],
    ];
    for (const [name, transform, exact] of experiments) {
      active = compile(transform);
      const timing = await measure();
      if (exact) {
        const pixels = capture();
        timing.pixelDifference = difference(pixels, reference);
      }
      active = null;
      results.experiments[name] = { ...timing, pairedReference: await measure() };
    }
    active = compile(text => text
      .replace("float t=start, mat=0.;", "int traceSteps=0,emptySteps=0; float t=start, mat=0.;")
      .replace("for(int i=0;i<100;i++) {", "for(int i=0;i<100;i++) { traceSteps++;")
      .replace("vec2 h=scene(p,cell);", "if(p.y>23.) emptySteps++; vec2 h=scene(p,cell);")
      .replace("fragColor=vec4(1.-exp(-glow*4.),1.); return;",
        "fragColor=vec4(float(traceSteps)/100.,0.,float(emptySteps)/100.,1.); return;")
      .replace("fragColor=vec4(col,u_nearPass==1?1.:found?surfaceCode(t,mat)/255.:1.);",
        "fragColor=vec4(float(traceSteps)/100.,found?1.:0.,float(emptySteps)/100.,1.);"));
    debugPixels = new Uint8Array(world.width * world.height * 4);
    replay();
    let steps = 0, empty = 0, sky = 0, skySteps = 0, limit = 0;
    for (let i = 0; i < debugPixels.length; i += 4) {
      const count = Math.round(debugPixels[i] * 100 / 255);
      steps += count; empty += Math.round(debugPixels[i + 2] * 100 / 255);
      if (debugPixels[i + 1] === 0) { sky++; skySteps += count; }
      if (count === 100) limit++;
    }
    const pixels = debugPixels.length / 4;
    results.rays = { pixels, averageSteps: steps / pixels, emptyGeometrySteps: empty / pixels, skyFraction: sky / pixels, skyAverageSteps: skySteps / Math.max(sky, 1), hitIterationLimit: limit };
    active = null; debugPixels = null;
    const eye = uniforms.find(u => u.name === "u_eye").values;
    const paths = uniforms.find(u => u.name === "u_paths[0]").values;
    const uncached = compile(text => text
      .replace("if(p.y>23.) return vec2(4.,1.);", "")
      .replace("if(slot!=atmosphereSlot)", "if(true)"));
    const views = {
      entrance: { eye, look: [0, .05] },
      moon: { eye, look: [-.512, -.482] },
      forest: { eye, look: [1.8, -.12] },
      trail: {
        eye: [(paths[0] + paths[2]) / 2, eye[1], (paths[1] + paths[3]) / 2],
        look: [Math.atan2(paths[2] - paths[0], paths[1] - paths[3]), -.05],
      },
    };
    const camp=uniforms.find(u=>u.name==="u_campLight")?.values;
    if(camp?.[3]>0) views.campsite={eye:[camp[0]+14,6,camp[1]+19],look:[Math.atan2(-14,19),.2]};
    for (const [name, camera] of Object.entries(views)) {
      view = camera;
      const timings = {};
      for (const scale of [.3, .5, 1]) {
        fraction = scale; active = null;
        timings[scale] = await measure();
        results.images[`${name}-${scale}`] = image(capture());
      }
      fraction = .5;
      const cached = capture();
      active = uncached;
      timings.uncached = await measure();
      timings.pixelDifference = difference(capture(), cached);
      active = null;
      timings.pairedCached = await measure();
      skipVegetation = true;
      timings.withoutVegetation = await measure();
      skipVegetation = false;
      results.views[name] = timings;
    }
    results.glError = gl.getError();
    return results;
  } finally {
    active = null; fraction = null; debugPixels = null; view = null; skipVegetation = false;
    replay();
    gl.drawArrays = originalDraw;
    gl.drawArraysInstanced = originalInstanced;
    gl.drawElementsInstanced = originalElements;
    programs.forEach(p => gl.deleteProgram(p));
  }
}
