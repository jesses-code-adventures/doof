// Compare identical frames with expensive scene groups enabled/disabled.
export async function renderPerformance() {
  const gl = document.querySelector("#world").getContext("webgl2");
  const program = gl.getParameter(gl.CURRENT_PROGRAM);
  const viewport = gl.getParameter(gl.VIEWPORT);
  const names = ["u_roamerCount", "u_gatherCount", "u_truckCount"];
  const locations = names.map(name => gl.getUniformLocation(program, name));
  const counts = locations.map(location => gl.getUniform(program, location));
  const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  const samples = {};
  const source = gl.getAttachedShaders(program).map(shader => ({
    type: gl.getShaderParameter(shader, gl.SHADER_TYPE), text: gl.getShaderSource(shader),
  }));
  const uniforms = Array.from({ length: gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) }, (_, i) => {
    const u = gl.getActiveUniform(program, i), values = [];
    for (let j = 0; j < u.size; j++) {
      const name = u.size > 1 ? u.name.replace("[0]", `[${j}]`) : u.name;
      const value = gl.getUniform(program, gl.getUniformLocation(program, name));
      values.push(...(typeof value === "number" ? [value] : value));
    }
    return { name: u.name, type: u.type, values };
  });
  const variants = [];
  const variant = (transform) => {
    const shaders = source.map(({ type, text }) => {
      const changed = type === gl.FRAGMENT_SHADER ? transform(text) : text;
      if (type === gl.FRAGMENT_SHADER && changed === text) throw new Error("Profiling variant did not change the shader");
      const sh = gl.createShader(type);
      gl.shaderSource(sh, changed); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      return sh;
    });
    const p = gl.createProgram();
    shaders.forEach(sh => gl.attachShader(p, sh)); gl.linkProgram(p);
    shaders.forEach(sh => gl.deleteShader(sh));
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    gl.useProgram(p);
    for (const u of uniforms) {
      const loc = gl.getUniformLocation(p, u.name);
      if (loc === null) continue;
      if (u.type === gl.FLOAT) gl.uniform1fv(loc, u.values);
      else if (u.type === gl.FLOAT_VEC2) gl.uniform2fv(loc, u.values);
      else if (u.type === gl.FLOAT_VEC3) gl.uniform3fv(loc, u.values);
      else if (u.type === gl.FLOAT_VEC4) gl.uniform4fv(loc, u.values);
      else gl.uniform1iv(loc, u.values);
    }
    variants.push(p);
  };
  const measure = async (name, disabled) => {
    const current = gl.getParameter(gl.CURRENT_PROGRAM);
    names.forEach((name, i) => gl.uniform1i(gl.getUniformLocation(current, name), disabled.includes(i) ? 0 : counts[i]));
    for (let i = 0; i < 3; i++) gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.finish();
    const times = [];
    const pixel = new Uint8Array(4);
    for (let i = 0; i < 7; i++) {
      const start = performance.now();
      const query = timer ? gl.createQuery() : null;
      if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (query) {
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        gl.flush();
        const deadline = performance.now() + 10000;
        while (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
          if (performance.now() > deadline) throw new Error("GPU timing query timed out");
          await new Promise(resolve => setTimeout(resolve, 10));
        }
        const valid = !gl.getParameter(timer.GPU_DISJOINT_EXT);
        const elapsed = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
        gl.deleteQuery(query);
        if (!valid) throw new Error("GPU timing was interrupted");
        times.push(elapsed);
      } else {
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        times.push(performance.now() - start);
      }
    }
    times.sort((a, b) => a - b);
    samples[name] = times[3];
  };
  try {
    gl.viewport(0, 0, 400, 250);
    await measure("all", []);
    await measure("withoutPathPeople", [0, 1]);
    await measure("withoutTrucks", [2]);
    await measure("withoutBoth", [0, 1, 2]);
    variant(text => text.replace(/vec2 e=vec2\(1\.,-1\.\)\*\.015;[\s\S]*?n=normalize\(n\);/, `
      float e=.025;
      n=normalize(vec3(
        scene(p+vec3(e,0,0),stageCell((p+vec3(e,0,0)).xz)).x-scene(p-vec3(e,0,0),stageCell((p-vec3(e,0,0)).xz)).x,
        scene(p+vec3(0,e,0),stageCell((p+vec3(0,e,0)).xz)).x-scene(p-vec3(0,e,0),stageCell((p-vec3(0,e,0)).xz)).x,
        scene(p+vec3(0,0,e),stageCell((p+vec3(0,0,e)).xz)).x-scene(p-vec3(0,0,e),stageCell((p-vec3(0,0,e)).xz)).x));`));
    await measure("previousSixSampleNormals", []);
    variant(text => text.replace("hit=pick(hit,worldPerson(p));", ""));
    await measure("withoutPathPeopleCode", []);
    variant(text => text.replace("hit=pick(hit,worldPerson(p));", "").replace("hit=pick(hit,people);", ""));
    await measure("withoutAnyPeopleCode", []);
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      viewport: [400, 250], counts, milliseconds: samples,
      renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      gpuTimer: !!timer,
      glError: gl.getError(),
    };
  } finally {
    gl.useProgram(program);
    variants.forEach(p => gl.deleteProgram(p));
    locations.forEach((location, i) => gl.uniform1i(location, counts[i]));
    gl.viewport(...viewport);
  }
}

// Run inside the browser to check the actual compiled scene geometry.
export function renderProbe() {
  const gl = document.querySelector("#world").getContext("webgl2");
  const original = gl.getParameter(gl.CURRENT_PROGRAM);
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
    if(i==4) {
        vec3 p=vec3(.191,1.619,-.026);
        vec2 expected=pick(personAt(p,u_roamers[0]),personAt(p,u_roamers[1]));
        vec2 actual=worldPerson(p);
        pass=expected.x<-.05 && abs(actual.x-expected.x)<.0001 && actual.y==expected.y;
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
        pass=distance(crowdPosition(1.,0),vec2(-7.47,6.233333))<.001 &&
             crowdPresent(vec4(0,0,1,4096),0) && crowdPresent(vec4(0,0,1,4096),25) &&
             !crowdPresent(vec4(0,0,1,4096),1) &&
             crowdShape(vec3(0,1.2,12.),0.,vec4(1,0,8191,8191)).x>.5 &&
             crowdShape(vec3(-7.35,1.,6.),0.,vec4(1,0,0,0)).x>100.;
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
        vec3 foot=footPosition(1.,3.,0.,0.);
        vec2 shoe=worldPerson(foot-vec3(0,0,.15));
        pass=shoe.x<0. && shoe.y==14. && worldPerson(vec3(15.,1.,0)).x>1.;
    } else if(i==61) {
        vec3 foot=footPosition(1.,0.,0.,0.);
        vec2 shoe=worldPerson(vec3(30,0,0)+foot-vec3(0,0,.15));
        pass=shoe.x<0. && shoe.y==14. && worldPerson(vec3(30,3.,3.)).x>1.;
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
  gl.uniform4fv(gl.getUniformLocation(program, "u_colors[0]"), [1, 0, 0, 1]);
  gl.uniform4fv(gl.getUniformLocation(program, "u_secondary[0]"), [.91, .33, 0, 0]);
  gl.uniform1i(gl.getUniformLocation(program, "u_roamerCount"), 2);
  gl.uniform4fv(gl.getUniformLocation(program, "u_roamers[0]"), [0, 0, 0, 3]);
  gl.uniform4fv(gl.getUniformLocation(program, "u_roamers[1]"), [.6, .15, 0, 2.5]);
  gl.uniform1i(gl.getUniformLocation(program, "u_gatherCount"), 1);
  gl.uniform4fv(gl.getUniformLocation(program, "u_gathers[0]"), [30, 0, 0, 0]);
  gl.uniform1i(gl.getUniformLocation(program, "u_truckCount"), 1);
  gl.uniform4fv(gl.getUniformLocation(program, "u_trucks[0]"), [0, 0, 0, 0]);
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
    crowdLayout: start[48 * 4] === 255,
    noHandOrbs: start[49 * 4] === 255,
    dancingFeet: start[50 * 4] === 255,
    walkingFeet: start[51 * 4] === 255,
    outfits: Array.from({length:8},(_,i)=>start[(52+i)*4]===255),
    roamer: start[60 * 4] === 255,
    overlappingPeople: start[4 * 4] === 255,
    gather: start[61 * 4] === 255,
    truck: start[62 * 4] === 255,
    truckDetail: start[63 * 4] === 255,
    cloudsChanged: later.slice(16, 64).some((v, i) => v !== start[i + 16]),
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
