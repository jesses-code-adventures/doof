// Use the uploaded production buffers, shaders, atlas and real depth test.
export function environmentRenderProbe(metadata) {
  const gl = world.getContext("webgl2"), mesh = window.__environmentProgram, canopy = window.__canopyProgram;
  if (!mesh || !canopy) throw new Error("Both environment LODs must actually draw");
  const saved = {
    program: gl.getParameter(gl.CURRENT_PROGRAM), vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    fbo: gl.getParameter(gl.FRAMEBUFFER_BINDING), viewport: gl.getParameter(gl.VIEWPORT),
    active: gl.getParameter(gl.ACTIVE_TEXTURE), array: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    depth: gl.getParameter(gl.DEPTH_CLEAR_VALUE), color: gl.getParameter(gl.COLOR_CLEAR_VALUE),
  };
  gl.bindVertexArray(null);
  const vertex = gl.getVertexAttrib(3, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING);
  const index = gl.getParameter(gl.ELEMENT_ARRAY_BUFFER_BINDING);
  const names = ["u_eye", "u_look", "u_resolution", "u_pixels", "u_time", "u_lod", "u_bounds", "u_model"];
  const uniforms = [mesh, canopy].map(p => names.map(name => {
    const loc = gl.getUniformLocation(p, name);
    return loc ? gl.getUniform(p, loc) : null;
  }));
  const texture = gl.createTexture(), fbo = gl.createFramebuffer(), depth = gl.createRenderbuffer();
  const instance = gl.createBuffer(), meshVAO = gl.createVertexArray(), canopyVAO = gl.createVertexArray();
  gl.activeTexture(gl.TEXTURE0 + 15);
  const oldTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
  try {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, 64, 64);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("Environment test target incomplete");
    gl.viewport(0, 0, 64, 64);
    gl.bindBuffer(gl.ARRAY_BUFFER, instance); gl.bufferData(gl.ARRAY_BUFFER, 32, gl.DYNAMIC_DRAW);
    for (const [vao, far] of [[meshVAO, false], [canopyVAO, true]]) {
      gl.bindVertexArray(vao);
      if (!far) {
        gl.bindBuffer(gl.ARRAY_BUFFER, vertex); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
        for (const [loc, size, offset] of [[0, 3, 0], [1, 3, 12], [2, 2, 24], [3, 4, 32]]) {
          gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 48, offset);
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, instance);
      for (let j = 0; j < 2; j++) {
        const loc = (far ? 0 : 4) + j;
        gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, 32, j*16); gl.vertexAttribDivisor(loc, 1);
      }
    }
    const draw = (model, far, clear = 1, time = 0) => {
      const p = far ? canopy : mesh;
      gl.useProgram(p); gl.bindVertexArray(far ? canopyVAO : meshVAO);
      gl.bindBuffer(gl.ARRAY_BUFFER, instance);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([0, 0, 0, 1, 1, .15, -1, far ? 1 : 0]));
      gl.uniform3f(gl.getUniformLocation(p, "u_eye"), 0, 6, far ? 18 : 12);
      gl.uniform2f(gl.getUniformLocation(p, "u_look"), 0, 0);
      gl.uniform2f(gl.getUniformLocation(p, "u_resolution"), 64, 64);
      gl.uniform2f(gl.getUniformLocation(p, "u_pixels"), 64, 64);
      gl.uniform1f(gl.getUniformLocation(p, "u_time"), time);
      gl.clearDepth(clear); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (far) {
        gl.uniform2f(gl.getUniformLocation(p, "u_bounds"), metadata.bounds[model][0]+.5, metadata.bounds[model][1]+.6);
        gl.uniform1f(gl.getUniformLocation(p, "u_model"), model);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1);
      } else {
        gl.uniform1i(gl.getUniformLocation(p, "u_lod"), 0);
        const [start, count] = metadata.ranges[model*2];
        gl.drawElementsInstanced(gl.TRIANGLES, count, gl.UNSIGNED_INT, start*4, 1);
      }
      const pixels = new Uint8Array(64*64*4);
      gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    const visible = pixels => pixels.some((v, i) => i%4===3 && v===255);
    const near = Array.from({length:10}, (_, i) => visible(draw(i, false)));
    const far = Array.from({length:10}, (_, i) => visible(draw(i, true)));
    const a = draw(0, false), b = draw(0, false, 1, 5);
    return {
      nearVisible: near.every(Boolean), distantVisible: far.every(Boolean),
      visibility: { near, far },
      meshOccluded: !visible(draw(0, false, .001)),
      canopyOccluded: !visible(draw(0, true, .001)),
      windMovesLeaves: a.some((v, i) => i%4===3 && v!==b[i]),
      noGlErrors: gl.getError() === 0,
    };
  } finally {
    for (const [j, p] of [mesh, canopy].entries()) {
      gl.useProgram(p);
      names.forEach((name, i) => {
        const value = uniforms[j][i], loc = gl.getUniformLocation(p, name);
        if (value === null) return;
        if (name === "u_lod") gl.uniform1i(loc, value);
        else if (typeof value === "number") gl.uniform1f(loc, value);
        else if (value.length === 3) gl.uniform3fv(loc, value);
        else gl.uniform2fv(loc, value);
      });
    }
    gl.clearDepth(saved.depth); gl.clearColor(...saved.color);
    gl.bindTexture(gl.TEXTURE_2D, oldTexture); gl.activeTexture(saved.active);
    gl.bindFramebuffer(gl.FRAMEBUFFER, saved.fbo); gl.bindVertexArray(saved.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, saved.array); gl.viewport(...saved.viewport); gl.useProgram(saved.program);
    gl.deleteTexture(texture); gl.deleteFramebuffer(fbo); gl.deleteRenderbuffer(depth);
    gl.deleteBuffer(instance); gl.deleteVertexArray(meshVAO); gl.deleteVertexArray(canopyVAO);
    window.__replayFrame();
  }
}
