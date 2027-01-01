// Replay the real command buffer, measuring every pass at its actual resolution.
export async function renderPerformance() {
  const gl = document.querySelector("#world").getContext("webgl2");
  const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  const samples = [];
  if (!window.__replayFrame) throw new Error("No captured GPU frame");
  for (let i = 0; i < 3; i++) window.__replayFrame();
  for (let i = 0; i < 7; i++) {
    const start = performance.now();
    const query = timer ? gl.createQuery() : null;
    if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
    window.__replayFrame();
    if (query) gl.endQuery(timer.TIME_ELAPSED_EXT);
    else gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    const cpuMs = performance.now() - start;
    gl.flush();
    if (query) {
      try {
        const deadline = performance.now() + 10000;
        while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
          if (performance.now() > deadline) throw new Error("GPU timing query timed out");
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        if (gl.getParameter(timer.GPU_DISJOINT_EXT)) throw new Error("GPU timing was interrupted");
        samples.push(gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      } finally { gl.deleteQuery(query); }
    } else samples.push(cpuMs);
  }
  const debug = gl.getExtension("WEBGL_debug_renderer_info");
  return {
    viewport: [world.width, world.height], milliseconds: { frame: samples.sort((a, b) => a - b)[3] },
    renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    gpuTimer: !!timer, glError: gl.getError(),
  };
}

// Exercise the production actor vertex/fragment programs, including real depth testing.
export function actorRenderProbe() {
  const gl = document.querySelector("#world").getContext("webgl2"), program = window.__actorProgram;
  const saved = {
    program: gl.getParameter(gl.CURRENT_PROGRAM), viewport: gl.getParameter(gl.VIEWPORT),
    fbo: gl.getParameter(gl.FRAMEBUFFER_BINDING), vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    activeTexture: gl.getParameter(gl.ACTIVE_TEXTURE), buffer: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    renderbuffer: gl.getParameter(gl.RENDERBUFFER_BINDING), clearDepth: gl.getParameter(gl.DEPTH_CLEAR_VALUE),
    clearColor: gl.getParameter(gl.COLOR_CLEAR_VALUE),
  };
  const names = ["u_resolution", "u_eye", "u_look", "u_environmentReady"];
  const values = names.map(name => gl.getUniform(program, gl.getUniformLocation(program, name)));
  const texture = gl.createTexture(), fbo = gl.createFramebuffer(), depth = gl.createRenderbuffer();
  const vao = gl.createVertexArray(), buffer = gl.createBuffer();
  // Keep the test target off the actor program's stage-video sampler.
  gl.activeTexture(gl.TEXTURE0 + 7);
  const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D);
  try {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 64, 64, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, 64, 64);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error("Actor test framebuffer incomplete");
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(16), gl.DYNAMIC_DRAW);
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, i * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.useProgram(program); gl.viewport(0, 0, 64, 64);
    gl.uniform2f(gl.getUniformLocation(program, "u_resolution"), 64, 64);
    gl.uniform1i(gl.getUniformLocation(program, "u_environmentReady"), 0);
    gl.clearColor(0, 0, 0, 0);
    const draw = (x, z, eyeZ, yaw, clearDepth = 1, phase = 0, mode = 1) => {
      gl.uniform3f(gl.getUniformLocation(program, "u_eye"), 0, 1, eyeZ);
      gl.uniform2f(gl.getUniformLocation(program, "u_look"), yaw, 0);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([x, z, 0, 1, .2, mode, phase, 0]));
      gl.clearDepth(clearDepth); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 1);
      const pixels = new Uint8Array(64 * 64 * 4);
      gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    const alpha = pixels => pixels[(32 * 64 + 32) * 4 + 3];
    const front = draw(0, 0, 6, 0);
    const visible = alpha(front) === 255;
    const occluded = alpha(draw(0, 0, 6, 0, .01)) === 0;
    const rotated = alpha(draw(6, 0, 0, Math.PI / 2)) === 255;
    const behind = alpha(draw(-6, 0, 0, Math.PI / 2)) === 0;
    const insideBounds = alpha(draw(0, 0, .5, 0)) === 255;
    const planted = draw(0, 0, 6, 0, 1, .25, 3), lifted = draw(0, 0, 6, 0, 1, .75, 3);
    const animated = planted.some((v, i) => i % 4 === 3 && v !== lifted[i]);
    draw(0, 0, 6, 0);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([0, 0, 0, 1, .2, 1, 0, 0, 0, -2, 0, 1, .8, 1, 0, 0]));
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, 2);
    const pixel = new Uint8Array(4);
    gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const overlapping = pixel.every((v, i) => v === front[(32 * 64 + 32) * 4 + i]);
    // An offscreen depth attachment can hide a depthless real canvas.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const sampleCanvas = (actors, clearDepth = 1) => {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(actors));
      gl.clearDepth(clearDepth); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, actors.length / 8);
      const rgba = new Uint8Array(4);
      gl.readPixels(32, 32, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      return rgba;
    };
    const dancer = [0, 0, 0, 1.15, .2, 2, 0, 0];
    const dancerPixel = sampleCanvas(dancer);
    let canvasCrowdOcclusion = dancerPixel[3] === 255, canvasSceneOcclusion = true;
    const rearActors = [
      [0, -2, 0, 1, .8, 3, .25, 0],       // Walker.
      [0, -2, .7, 1, .8, 1, .35, 1],     // Dragon staff.
      [0, -2, -.4, 1, .8, 1, .65, 2],    // Poi.
      [0, -2, 1.2, 1.3, .8, 3, .4, 0],  // Different actor scale.
    ];
    for (const actor of rearActors) {
      canvasCrowdOcclusion &&= sampleCanvas(actor)[3] === 255;
      for (const pair of [dancer.concat(actor), actor.concat(dancer)]) {
        const actual = sampleCanvas(pair);
        canvasCrowdOcclusion &&= actual.every((v, i) => v === dancerPixel[i]);
      }
      canvasSceneOcclusion &&= sampleCanvas(actor, .01).every(v => v === 0);
    }
    return {
      visible, occluded, rotated, behind, insideBounds, animated, overlapping,
      canvasCrowdOcclusion, canvasSceneOcclusion, noGlErrors: gl.getError() === 0,
    };
  } finally {
    gl.useProgram(program);
    gl.uniform2fv(gl.getUniformLocation(program, names[0]), values[0]);
    gl.uniform3fv(gl.getUniformLocation(program, names[1]), values[1]);
    gl.uniform2fv(gl.getUniformLocation(program, names[2]), values[2]);
    gl.uniform1i(gl.getUniformLocation(program, names[3]), values[3]);
    gl.clearDepth(saved.clearDepth); gl.clearColor(...saved.clearColor);
    gl.bindVertexArray(saved.vao); gl.bindBuffer(gl.ARRAY_BUFFER, saved.buffer);
    gl.activeTexture(gl.TEXTURE0 + 7); gl.bindTexture(gl.TEXTURE_2D, previousTexture);
    gl.activeTexture(saved.activeTexture); gl.bindRenderbuffer(gl.RENDERBUFFER, saved.renderbuffer);
    gl.bindFramebuffer(gl.FRAMEBUFFER, saved.fbo); gl.viewport(...saved.viewport); gl.useProgram(saved.program);
    gl.deleteFramebuffer(fbo); gl.deleteRenderbuffer(depth); gl.deleteTexture(texture);
    gl.deleteVertexArray(vao); gl.deleteBuffer(buffer);
    window.__replayFrame();
  }
}

// Exercise the production compositing shader, not a copy of its sky functions.
export function skyRenderProbe() {
  const gl = world.getContext("webgl2"), program = window.__nearProgram;
  const saved = {
    program: gl.getParameter(gl.CURRENT_PROGRAM), fbo: gl.getParameter(gl.FRAMEBUFFER_BINDING),
    viewport: gl.getParameter(gl.VIEWPORT), vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING),
    active: gl.getParameter(gl.ACTIVE_TEXTURE), blend: gl.isEnabled(gl.BLEND),
  };
  const names = ["u_resolution", "u_look", "u_cloudTime", "u_far"];
  const uniforms = names.map(name => gl.getUniform(program, gl.getUniformLocation(program, name)));
  const fbo = gl.createFramebuffer(), target = gl.createTexture(), far = gl.createTexture(), vao = gl.createVertexArray();
  gl.activeTexture(gl.TEXTURE0 + 6);
  const binding = gl.getParameter(gl.TEXTURE_BINDING_2D);
  try {
    gl.bindTexture(gl.TEXTURE_2D, target);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 128, 128, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
    gl.bindTexture(gl.TEXTURE_2D, far);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.useProgram(program); gl.bindVertexArray(vao); gl.viewport(0, 0, 128, 128); gl.disable(gl.BLEND);
    gl.uniform2f(gl.getUniformLocation(program, "u_resolution"), 128, 128);
    gl.uniform2f(gl.getUniformLocation(program, "u_look"), -.512, -.482);
    gl.uniform1i(gl.getUniformLocation(program, "u_far"), 6);
    const draw = (size, color = [0, 0, 0, 255], time = 0) => {
      const pixels = new Uint8Array(size * size * 4);
      for (let i = 0; i < pixels.length; i += 4) pixels.set(color, i);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      gl.uniform1f(gl.getUniformLocation(program, "u_cloudTime"), time);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const result = new Uint8Array(128 * 128 * 4);
      gl.readPixels(0, 0, 128, 128, gl.RGBA, gl.UNSIGNED_BYTE, result);
      return result;
    };
    const coarse = draw(4), fine = draw(128), clouds = draw(4, undefined, 180);
    const solid = draw(4, [30, 60, 90, 254]);
    const glow = draw(4, [30, 0, 0, 255]);
    let maxError = 0, changedChannels = 0;
    const differences = [];
    for (let i = 0; i < coarse.length; i++) {
      const error = Math.abs(coarse[i] - fine[i]);
      maxError = Math.max(maxError, error);
      if (error > 1) changedChannels++;
      if (error > 1 && differences.length < 12) differences.push([Math.floor(i/4)%128, Math.floor(i/512), i%4, coarse[i], fine[i]]);
    }
    return {
      resolutionIndependent: coarse.every((v, i) => Math.abs(v - fine[i]) <= 1),
      resolutionDiagnostics: { maxError, changedChannels, differences },
      moonVisible: coarse.some((v, i) => i % 4 === 0 && v > 80),
      cloudsMove: coarse.some((v, i) => v !== clouds[i]),
      distantSolidsAreNotSky: solid.every((v, i) => v === [30, 60, 90, 255][i % 4]),
      atmosphericGlowPreserved: coarse.some((v, i) => i % 4 === 0 && glow[i] > v + 2),
      noGlErrors: gl.getError() === 0,
    };
  } finally {
    gl.useProgram(program);
    gl.uniform2fv(gl.getUniformLocation(program, names[0]), uniforms[0]);
    gl.uniform2fv(gl.getUniformLocation(program, names[1]), uniforms[1]);
    gl.uniform1f(gl.getUniformLocation(program, names[2]), uniforms[2]);
    gl.uniform1i(gl.getUniformLocation(program, names[3]), uniforms[3]);
    gl.bindTexture(gl.TEXTURE_2D, binding); gl.activeTexture(saved.active);
    gl.bindFramebuffer(gl.FRAMEBUFFER, saved.fbo); gl.bindVertexArray(saved.vao); gl.viewport(...saved.viewport);
    if (saved.blend) gl.enable(gl.BLEND);
    gl.useProgram(saved.program);
    gl.deleteFramebuffer(fbo); gl.deleteTexture(target); gl.deleteTexture(far); gl.deleteVertexArray(vao);
    window.__replayFrame();
  }
}

// Run inside the browser to check the actual compiled scene geometry.
export function renderProbe() {
  const gl = document.querySelector("#world").getContext("webgl2");
  const original = window.__worldProgram || gl.getParameter(gl.CURRENT_PROGRAM);
  const source = gl.getAttachedShaders(original).map(s => gl.getShaderSource(s));
  const fragment = source.find(s => s.includes("vec2 stageShape"));
  const vertex = source.find(s => s.includes("gl_VertexID"));
  const geometry = gl.getUniform(original, gl.getUniformLocation(original, "u_speaker"));
  const compile = (type, text) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, text); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const vs = compile(gl.VERTEX_SHADER, vertex);
  const fs = compile(gl.FRAGMENT_SHADER, fragment.slice(0, fragment.lastIndexOf("void main()")) + `
void main() {
    int i=int(gl_FragCoord.x);
    float center=u_speaker.x+u_speaker.y;
    bool pass=false;
    if(i==8) {
        pass=true;
        for(int n=0;n<128;n++) {
            float slot=float((n/16)%2);
            vec3 p=vec3(-10.+float(n)*.17,2.+float(n%7),sin(float(n)*.07)*8.);
            vec3 cached=atmosphere(p,slot);
            atmosphereSlot=-2.;
            pass=pass && distance(cached,atmosphere(p,slot))<.000001;
            vec3 high=vec3(float(n%5)*5.-10.,23./1.3,float(n%7)*4.-12.);
            pass=pass && stageShape(high,stageId(slot),float(n%3)).x*1.3>3.75;
        }
    } else if(i==7) {
        pass=abs(stageExit(vec2(0),vec2(1,0),0.)-10.)<.001 &&
             abs(stageExit(vec2(12,0),vec2(-1,0),1.)-2.)<.001 &&
             stageExit(vec2(0),vec2(-1,0),0.)>10000. && stageCell(vec2(12,0)).z==1.;
    } else if(i==6) {
        vec2 ground=surfaceInfo(surfaceCode(10.,1.)/255.);
        vec2 person=surfaceInfo(surfaceCode(10.,12.)/255.);
        vec2 far=surfaceInfo(surfaceCode(125.,1.)/255.);
        vec2 skyInfo=surfaceInfo(1.);
        vec2 farSolid=surfaceInfo(surfaceCode(125.,4.)/255.);
        pass=ground==vec2(10,1) && person==vec2(10,0) && far==vec2(63,1) &&
             farSolid==vec2(63,0) && skyInfo==vec2(64,0);
    } else if(i==5) {
        pass=distantBlend(0.)==0. && distantBlend(10.)==0. &&
             abs(distantBlend(12.)-.5)<.001 && distantBlend(14.)==1. && distantBlend(50.)==1.;
    } else if(i==0) {
        vec2 p=stageShape(vec3(4.8,center+u_speaker.y-.04,2.75),0.,0.);
        pass=p.y==6. && abs(p.x)<.01;
    } else if(i==1) {
        vec3 p=speakerLocal(vec3(4.8,center-u_speaker.z,2.75));
        pass=abs(p.y+u_speaker.z)<.001 && abs(p.y)+u_speaker.w<u_speaker.y;
    } else if(i==2) {
        vec2 p=stageShape(vec3(4.8,u_speaker.x-.04,2.75),0.,0.);
        pass=p.y==4.;
    } else if(i==3) {
        vec2 p=stageShape(vec3(4.8,center+u_speaker.y+.1,2.75),0.,0.);
        pass=p.x>.05;
    } else if(i==16) {
        vec2 p=stageShape(vec3(0.,3.8,-3.2),4.,0.);
        pass=p.y==10. && p.x<0.;
    } else if(i==17) {
        vec2 p=stageShape(vec3(0.,3.8,-3.2),4.,0.);
        pass=p.y!=10.;
    } else if(i==18) {
        vec2 p=stageShape(vec3(0.,9.,0.),0.,0.);
        pass=p.y==5. && p.x<0.;
    } else if(i==19) {
        pass=stageShape(vec3(0.,9.,0.),0.,1.).x>.1 &&
             stageShape(vec3(0.,9.,0.),0.,2.).x>.1;
    } else if(i==20) {
        vec2 p=stageShape(vec3(5.9,3.8,-3.2),0.,1.);
        pass=p.y==4. && p.x<0.;
    } else if(i==21) {
        vec2 p=stageShape(vec3(3.3,3.8,-3.65),0.,2.);
        pass=p.y==2. && p.x<0.;
    } else if(i==22) {
        pass=stageShape(vec3(3.3,3.8,-3.65),0.,0.).x>.1 &&
             stageShape(vec3(3.3,3.8,-3.65),0.,1.).x>.1;
    } else if(i==23) {
        pass=true;
        for(int style=0;style<3;style++) {
            vec4 bounds=screenBounds();
            vec2 screen=stageShape(vec3(0.,bounds.z,bounds.w),4.,float(style));
            vec2 speaker=stageShape(vec3(4.8,center+u_speaker.y-.04,2.75),4.,float(style));
            pass=pass && screen.y==10. && screen.x<0. && speaker.y==6.;
        }
    } else if(i==24) {
        pass=true;
        for(int style=0;style<3;style++) for(int x=-1;x<=1;x+=2) for(int y=-1;y<=1;y+=2) {
            vec2 p=stageShape(vec3(float(x)*5.55,3.8+float(y)*3.05,-3.2),4.,float(style));
            pass=pass && p.y==10. && p.x<0.;
        }
    } else if(i==25) {
        vec2 rim=stageShape(vec3(5.65,3.8,-2.97),4.,1.);
        pass=rim.y==9. && rim.x<0. &&
             stageShape(vec3(5.72,3.8,-3.2),4.,1.).y!=10.;
    } else if(i==26) {
        vec2 middle=screenUV(vec3(0.,3.8,-3.2),16./9.);
        vec2 side=screenUV(vec3(5.615,3.8,-3.2),4./3.);
        vec2 top=screenUV(vec3(0.,3.8+3.115,-3.2),2.4);
        pass=length(middle-vec2(.5))<.001 && side.x>1. && top.y<0.;
    } else if(i==27) {
        pass=length(lightColor(0.,0.)-vec3(1.,0.,0.))<.001;
    } else if(i==28) {
        pass=length(lightColor(0.,-1.)-vec3(0.,1.,1.))<.001;
    } else if(i==29) {
        pass=length(lightColor(0.,1.)-vec3(.91,.33,0.))<.001;
    } else if(i>=30 && i<=34) {
        float species=float(i-30), seed=(species+.5)/5.;
        if(bareTree(seed)) seed+=1./255.;
        vec3 scale=vec3(.75+fract(seed*13.7)*.35,.65+fract(seed*19.23)*.65,.75+fract(seed*13.7)*.35);
        vec3 crown=vec3(0);
        if(i==30) crown=vec3((seed-.5)*2.,11.9+seed*3.,0);
        else if(i==31) crown=vec3(0,6.8,0);
        else if(i==32) crown=vec3(seed-.5,9.5,0);
        else if(i==33) crown=vec3(0,11.2,0);
        else crown=vec3(0,9.,0);
        vec2 leaf=treeShape(crown*scale,seed), bark=treeShape(vec3(0,.2,0),seed);
        pass=leaf.x<0. && abs(leaf.y-(3.+species*.1))<.01 &&
             bark.x<0. && abs(bark.y-(2.+species*.1))<.01 &&
             treeShape(vec3(6.,4.,0),seed).x>0. && treeShape(vec3(0,23.,0),seed).x>0.;
    } else if(i==35) {
        float seed=.9;
        vec3 scale=vec3(.75+fract(seed*13.7)*.35,.65+fract(seed*19.23)*.65,.75+fract(seed*13.7)*.35);
        pass=true;
        for(int side=-1;side<=1;side+=2) for(int y=0;y<=6;y+=2) {
            float s=float(side), h=float(y);
            vec2 root=treeShape(vec3(s*(1.7+h*.5/8.),h,s*.8)*scale,seed);
            pass=pass && root.x<0. && abs(root.y-2.4)<.01;
        }
    } else if(i==36) {
        int bare=0;
        int counts[5]=int[5](0,0,0,0,0);
        for(int n=0;n<256;n++) {
            float seed=float(n)/255.;
            if(bareTree(seed)) {
                bare++;
                counts[int(min(floor(seed*5.),4.))]++;
            }
        }
        pass=bare==52;
        for(int species=0;species<5;species++) pass=pass && counts[species]>=10 && counts[species]<=11;
    } else if(i>=37 && i<=41) {
        float species=float(i-37), seed=(25.+species*50.)/255.;
        vec3 scale=vec3(.75+fract(seed*13.7)*.35,.65+fract(seed*19.23)*.65,.75+fract(seed*13.7)*.35);
        float crown=species<.5?11.+seed*3.:species<1.5?6.:species<2.5?11.:species<3.5?10.:8.;
        vec2 fork=treeShape(vec3(2.5,crown*.85,.8)*scale,seed);
        vec2 gap=treeShape(vec3(0,crown+.8,1.8)*scale,seed);
        pass=bareTree(seed) && fork.x<0. && abs(fork.y-(2.+species*.1))<.01 &&
             gap.x>.1 && gap.y<2.5 &&
             treeShape(vec3(6.,4.,0),seed).x>0. && treeShape(vec3(0,23.,0),seed).x>0.;
    } else if(i==42) {
        vec2 head=personShape(vec3(0,1.1,-.04),.2,0.,0.,0);
        pass=head.x<0. && head.y>=12. && head.y<13. &&
             personShape(vec3(0,1.75,-.04),.2,0.,0.,0).x>.1 &&
             abs(personShape(vec3(.13,1.1,-.04),.2,0.,0.,0).x-
                 personShape(vec3(.13,1.1,-.04),.2,0.,1.,0).x)>.02;
    } else if(i==43) {
        vec2 head=personShape(vec3(0,1.63,-.04),.2,1.,0.,0);
        pass=head.x<0. && head.y>=12. && head.y<13. &&
             abs(personShape(vec3(.1,1.63,-.04),.2,1.,0.,0).x-
                 personShape(vec3(.1,1.63,-.04),.2,1.,.5,0).x)>.02;
    } else if(i==44) {
        vec2 head=personShape(vec3(-.14,1.79,-.04),.2,2.,0.,0);
        pass=head.x<0. && head.y>=12. && head.y<13. &&
             abs(personShape(vec3(-.14,1.79,-.04),.2,2.,.25,0).x-head.x)>.01;
    } else if(i==45) {
        vec2 stick=personShape(vec3(.55,3.2,.1),0.,0.,0.,0);
        pass=stick.x<0. && stick.y>=13. && stick.y<14.;
    } else if(i==46) {
        vec3 point=vec3(1.45,1.5,-.18);
        vec2 staff=personShape(point,0.,1.,0.,1);
        pass=staff.x<0. && staff.y>=13. && staff.y<14. &&
             personShape(point,0.,1.,1.,1).x>.1;
    } else if(i==47) {
        vec3 point=vec3(.65,1.22+cos(1.5)*.68,-.18+sin(1.5)*.68);
        vec2 poi=personShape(point,0.,1.,0.,2);
        pass=poi.x<0. && poi.y>=13. && poi.y<14. &&
             personShape(point,0.,1.,1.,2).x>.1;
    } else if(i==48) {
        pass=true;
        for(int role=0;role<3;role++) for(int mode=0;mode<5;mode++)
        for(int k=0;k<4;k++) for(int frame=0;frame<4;frame++) {
            float seed=float(k)*.25,phase=float(frame)*.25;
            vec3 joints[11],rhythm;
            personPose(seed,float(mode),phase,role,joints,rhythm);
            vec3 extent=actorExtent(vec4(seed,float(mode),phase,float(role)));
            float height=2.*extent.y-.1;
            for(int j=0;j<11;j++)
                pass=pass && length(joints[j].xz)+.1<extent.x && joints[j].y-.1>=-.1 && joints[j].y+.1<height;
            pass=pass && joints[2].y+.5<height;
            if(role==0 && fract(seed*17.)<.22) pass=pass && height>3.3;
        }
    } else if(i==49) {
        float seed=.2, sway=.07*sin(seed*19.), idle=sin(seed*13.);
        vec3 chest=vec3(sway*1.5,.88+.43+.012*sin(seed*7.),-.03+.018*idle);
        vec2 hand=personShape(chest+vec3(.42,-.03,-.25),seed,1.,0.,0);
        vec2 staffHand=personShape(vec3(.55,1.29,-.18),0.,1.,0.,1);
        pass=hand.y>=12. && hand.y<13. && staffHand.y>=12. && staffHand.y<13.;
    } else if(i==50) {
        vec3 a=footPosition(1.,2.,0.,0.), b=footPosition(1.,2.,.25,0.);
        vec2 shoe=personShape(b-vec3(0,0,.15),0.,2.,.25,0);
        pass=b.y>a.y+.2 && distance(a.xz,b.xz)>.2 && shoe.x<0. && shoe.y==14.;
    } else if(i==51) {
        vec3 planted=footPosition(1.,3.,.25,0.), lifted=footPosition(1.,3.,.75,0.);
        vec2 shoe=personShape(lifted-vec3(0,0,.15),0.,3.,.75,0);
        pass=abs(planted.y-.1)<.001 && lifted.y>.3 && shoe.x<0. && shoe.y==14. &&
             footPosition(-1.,3.,.25,0.).y>.3;
    } else if(i>=52 && i<=59) {
        int kind=i-52;
        float seed=(float(kind)+.5)/8.;
        vec3 top=outfitColor(seed,0,vec3(.2,1.,.3));
        vec3 bottom=outfitColor(seed,1,vec3(.2,1.,.3));
        vec3 accent=outfitColor(seed,2,vec3(.2,1.,.3));
        pass=outfitKind(seed)==kind && all(greaterThanEqual(min(top,min(bottom,accent)),vec3(0))) &&
             all(lessThanEqual(max(top,max(bottom,accent)),vec3(1)));
        if(kind==1 || kind==4 || kind==5) pass=pass && max(max(top.r,top.g),top.b)<.6;
        if(kind==2 || kind==3 || kind==7) pass=pass && distance(top,bottom)>.1;
    } else if(i==60) {
        vec3 joints[11],rhythm;
        personPose(.2,4.,0.,0,joints,rhythm);
        pass=abs(joints[0].y-.64)<.001 && joints[2].y>1.3 && joints[2].y<1.5;
        for(int side=0;side<2;side++)
            pass=pass && abs(joints[3+side].y-.10)<.001 && joints[5+side].y>.5 &&
                 joints[3+side].z<-.4 && joints[9+side].y>.6;
    } else if(i==62) {
        vec2 body=truckShape(vec3(0,1.05,-.15));
        vec2 sign=truckShape(vec3(0,2.55,0));
        vec2 away=truckShape(vec3(12,0,0));
        pass=body.x<0. && body.y>=17. && body.y<18. &&
             sign.x<0. && sign.y>=19. && sign.y<20. && away.x>1.;
    } else if(i==63) {
        vec2 awning=truckShape(vec3(0,2.41,1.3));
        vec2 wheel=truckShape(vec3(2.1,.2,-.4));
        pass=awning.x<0. && awning.y>=18. && awning.y<19. &&
             wheel.x<0. && wheel.y>=20. && wheel.y<21.;
    } else {
        fragColor=vec4(sky(normalize(vec3((float(i)-9.)*.22,.45+float(i%3)*.12,-1.))),1.);
        return;
    }
    fragColor=vec4(vec3(pass?1.:0.),1.);
}`);
  const program = gl.createProgram();
  gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  const viewport = gl.getParameter(gl.VIEWPORT), fbo = gl.getParameter(gl.FRAMEBUFFER_BINDING);
  const texture = gl.getParameter(gl.TEXTURE_BINDING_2D), vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING);
  const blending = gl.isEnabled(gl.BLEND);
  const target = gl.createTexture(), fb = gl.createFramebuffer(), quad = gl.createVertexArray();
  gl.bindTexture(gl.TEXTURE_2D, target);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 64, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target, 0);
  gl.bindVertexArray(quad); gl.viewport(0, 0, 64, 1); gl.disable(gl.BLEND); gl.useProgram(program);
  gl.uniform4fv(gl.getUniformLocation(program, "u_speaker"), geometry);
  gl.uniform1i(gl.getUniformLocation(program, "u_stageCount"), 2);
  gl.uniform4fv(gl.getUniformLocation(program, "u_stages[0]"), [0, 0, 0, 1]);
  gl.uniform4fv(gl.getUniformLocation(program, "u_stages[1]"), [20, 0, 0, 1]);
  gl.uniform4fv(gl.getUniformLocation(program, "u_stageBasis[0]"), [1, 0, 0, 0]);
  gl.uniform4fv(gl.getUniformLocation(program, "u_stageBasis[1]"), [1, 0, 0, 0]);
  gl.uniform4fv(gl.getUniformLocation(program, "u_colors[0]"), [1, 0, 0, 1]);
  gl.uniform4fv(gl.getUniformLocation(program, "u_secondary[0]"), [.91, .33, 0, 0]);
  gl.uniform1i(gl.getUniformLocation(program, "u_truckCount"), 1);
  gl.uniform4fv(gl.getUniformLocation(program, "u_trucks[0]"), [0, 0, 0, 0]);
  gl.uniform4fv(gl.getUniformLocation(program, "u_truckBasis[0]"), [1, 0, 0, 0]);
  gl.uniform4fv(gl.getUniformLocation(program, "u_music[0]"), [0, .2, .4, .1, 1, .5, .3, .2]);
  gl.uniform4fv(gl.getUniformLocation(program, "u_rhythm[0]"), [.2, .4, .1, 1, .5, .3, .2, 1]);
  gl.uniform1f(gl.getUniformLocation(program, "u_reactive"), 1);
  gl.uniform1f(gl.getUniformLocation(program, "u_motion"), 1);
  const draw = (time, videoStage) => {
    gl.uniform1f(gl.getUniformLocation(program, "u_cloudTime"), time);
    gl.uniform1f(gl.getUniformLocation(program, "u_videoStage"), videoStage);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const data = new Uint8Array(256);
    gl.readPixels(0, 0, 64, 1, gl.RGBA, gl.UNSIGNED_BYTE, data);
    return data;
  };
  const start = draw(0, 4), later = draw(180, 4), noVideo = draw(0, 0);
  const result = {
    speakers: [0, 1, 2, 3].map(i => start[i * 4] === 255),
    styles: [18, 19, 20, 21, 22, 23].map(i => start[i * 4] === 255),
    theaterScreen: [24, 25, 26].map(i => start[i * 4] === 255),
    palette: [27, 28, 29].map(i => start[i * 4] === 255),
    trees: [30, 31, 32, 33, 34].map(i => start[i * 4] === 255),
    aerialRoots: start[35 * 4] === 255,
    bareTreeRatio: start[36 * 4] === 255,
    bareTrees: [37, 38, 39, 40, 41].map(i => start[i * 4] === 255),
    crowdPoses: [42, 43, 44].map(i => start[i * 4] === 255),
    doofstick: start[45 * 4] === 255,
    dragonStaff: start[46 * 4] === 255,
    poi: start[47 * 4] === 255,
    actorBounds: start[48 * 4] === 255,
    noHandOrbs: start[49 * 4] === 255,
    dancingFeet: start[50 * 4] === 255,
    walkingFeet: start[51 * 4] === 255,
    outfits: Array.from({length:8},(_,i)=>start[(52+i)*4]===255),
    campingChairPose: start[60*4]===255,
    nearDetailRange: start[5 * 4] === 255,
    surfaceDepth: start[6 * 4] === 255,
    stageCellExit: start[7 * 4] === 255,
    cachedAtmosphereAndSkyBounds: start[8 * 4] === 255,
    truck: start[62 * 4] === 255,
    truckDetail: start[63 * 4] === 255,
    cloudsChanged: later.slice(9 * 4, 16 * 4).some((v, i) => v !== start[i + 9 * 4]),
    videoScreen: start[16 * 4] === 255 && noVideo[16 * 4] === 0 && noVideo[17 * 4] === 255,
    screenBits: [start[16 * 4], start[17 * 4], noVideo[16 * 4], noVideo[17 * 4]],
    geometry: Array.from(geometry),
    glError: gl.getError(),
  };
  gl.useProgram(original); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.bindVertexArray(vao);
  gl.bindTexture(gl.TEXTURE_2D, texture); gl.viewport(...viewport);
  if (blending) gl.enable(gl.BLEND);
  gl.deleteFramebuffer(fb); gl.deleteTexture(target); gl.deleteVertexArray(quad);
  gl.deleteProgram(program); gl.deleteShader(vs); gl.deleteShader(fs);
  return result;
}
