// Render the production coarse shader at progressively shallower ground angles.
export function groundRenderProbe() {
  const gl = world.getContext("webgl2"), p = window.__worldProgram;
  const names = ["u_eye", "u_look", "u_resolution", "u_stageCount", "u_truckCount"];
  const values = names.map(name => gl.getUniform(p, gl.getUniformLocation(p, name)));
  const saved = {
    program: gl.getParameter(gl.CURRENT_PROGRAM), fbo: gl.getParameter(gl.FRAMEBUFFER_BINDING),
    viewport: gl.getParameter(gl.VIEWPORT), vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    active: gl.getParameter(gl.ACTIVE_TEXTURE),
  };
  gl.activeTexture(gl.TEXTURE0+15);
  const binding = gl.getParameter(gl.TEXTURE_BINDING_2D);
  const texture = gl.createTexture(), fbo = gl.createFramebuffer(), vao = gl.createVertexArray();
  try {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.bindVertexArray(vao); gl.viewport(0, 0, 1, 1); gl.useProgram(p);
    gl.uniform3f(gl.getUniformLocation(p, "u_eye"), 0, 1.72, 0);
    gl.uniform2f(gl.getUniformLocation(p, "u_resolution"), 1, 1);
    gl.uniform1i(gl.getUniformLocation(p, "u_stageCount"), 0);
    gl.uniform1i(gl.getUniformLocation(p, "u_truckCount"), 0);
    const samples = [12, 16, 24, 40, 60, 100, 200, 1000].map(distance => {
      gl.uniform2f(gl.getUniformLocation(p, "u_look"), 0, Math.atan2(1.72, distance));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const rgba = new Uint8Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      return { distance, rgba: Array.from(rgba) };
    });
    return {
      groundContinuesToHorizon: samples.every(({rgba}) => rgba[3]<128 && Math.max(...rgba.slice(0,3))>12),
      noGlErrors: gl.getError()===0, samples,
    };
  } finally {
    gl.useProgram(p);
    gl.uniform3fv(gl.getUniformLocation(p, names[0]), values[0]);
    gl.uniform2fv(gl.getUniformLocation(p, names[1]), values[1]);
    gl.uniform2fv(gl.getUniformLocation(p, names[2]), values[2]);
    gl.uniform1i(gl.getUniformLocation(p, names[3]), values[3]);
    gl.uniform1i(gl.getUniformLocation(p, names[4]), values[4]);
    gl.bindTexture(gl.TEXTURE_2D, binding); gl.activeTexture(saved.active);
    gl.bindFramebuffer(gl.FRAMEBUFFER, saved.fbo); gl.bindVertexArray(saved.vao);
    gl.viewport(...saved.viewport); gl.useProgram(saved.program);
    gl.deleteFramebuffer(fbo); gl.deleteTexture(texture); gl.deleteVertexArray(vao);
    window.__replayFrame();
  }
}
