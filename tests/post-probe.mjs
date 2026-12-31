export function postRenderProbe() {
  const gl = world.getContext("webgl2"), p = window.__postProgram;
  if (!p) throw new Error("Bloom resolve must actually draw");
  const saved = {
    program: gl.getParameter(gl.CURRENT_PROGRAM), fbo: gl.getParameter(gl.FRAMEBUFFER_BINDING),
    vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING), viewport: gl.getParameter(gl.VIEWPORT),
    active: gl.getParameter(gl.ACTIVE_TEXTURE),
  };
  const names = ["u_scene", "u_glow", "u_direction", "u_glowStrength"];
  const values = names.map(name => gl.getUniform(p, gl.getUniformLocation(p, name)));
  const textures = [], bindings = [];
  for (let unit = 13; unit <= 15; unit++) {
    gl.activeTexture(gl.TEXTURE0+unit); bindings.push(gl.getParameter(gl.TEXTURE_BINDING_2D));
    const texture = gl.createTexture(); textures.push(texture); gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  const fbo = gl.createFramebuffer(), vao = gl.createVertexArray();
  try {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 32, 32, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, textures[2], 0);
    gl.bindVertexArray(vao); gl.viewport(0, 0, 32, 32); gl.useProgram(p);
    const checker = new Uint8Array(32*32*4);
    for (let i = 0; i < checker.length; i+=4) {
      const white = ((i/4)%32 + Math.floor(i/128))%2;
      checker.set(white ? [230, 190, 130, 255] : [20, 50, 100, 255], i);
    }
    gl.activeTexture(gl.TEXTURE0+13); gl.bindTexture(gl.TEXTURE_2D, textures[0]);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 32, 32, 0, gl.RGBA, gl.UNSIGNED_BYTE, checker);
    gl.uniform1i(gl.getUniformLocation(p, "u_scene"), 13);
    gl.uniform1i(gl.getUniformLocation(p, "u_glow"), 14);
    gl.uniform2f(gl.getUniformLocation(p, "u_direction"), 0, 1);
    gl.uniform1f(gl.getUniformLocation(p, "u_glowStrength"), .18);
    const draw = color => {
      gl.activeTexture(gl.TEXTURE0+14); gl.bindTexture(gl.TEXTURE_2D, textures[1]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(color));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const pixels = new Uint8Array(checker.length);
      gl.readPixels(0, 0, 32, 32, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    const sharp = draw([0,0,0,255]), glow = draw([100,50,10,255]);
    return {
      sceneRemainsSharp: sharp.every((v, i) => Math.abs(v-checker[i])<=1),
      highlightsAddLight: glow.some((v, i) => i%4===0 && v>sharp[i]+2),
      noGlErrors: gl.getError()===0,
    };
  } finally {
    gl.useProgram(p);
    gl.uniform1i(gl.getUniformLocation(p, names[0]), values[0]);
    gl.uniform1i(gl.getUniformLocation(p, names[1]), values[1]);
    gl.uniform2fv(gl.getUniformLocation(p, names[2]), values[2]);
    gl.uniform1f(gl.getUniformLocation(p, names[3]), values[3]);
    for (let i = 0; i < 3; i++) {
      gl.activeTexture(gl.TEXTURE0+13+i); gl.bindTexture(gl.TEXTURE_2D, bindings[i]); gl.deleteTexture(textures[i]);
    }
    gl.activeTexture(saved.active); gl.bindVertexArray(saved.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, saved.fbo); gl.viewport(...saved.viewport); gl.useProgram(saved.program);
    gl.deleteFramebuffer(fbo); gl.deleteVertexArray(vao); window.__replayFrame();
  }
}
