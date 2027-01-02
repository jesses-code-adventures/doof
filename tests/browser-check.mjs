import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderProbe, renderPerformance, actorRenderProbe, skyRenderProbe } from "./render-probe.mjs";
import { investigateRendering } from "./performance-investigation.mjs";
import { environmentRenderProbe } from "./environment-probe.mjs";
import { postRenderProbe } from "./post-probe.mjs";
import { groundRenderProbe } from "./ground-probe.mjs";
import { festivalRenderProbe } from "./festival-probe.mjs";
import { checkChess } from "./chess-browser.mjs";
const baseURL = process.env.DOOF_URL || "http://localhost:4173";
const album = await (await fetch(`${baseURL}/album.json`)).json();
const mediaCount = album.songs.filter(song => song.file || song.video).length;
const profile = await mkdtemp(join(tmpdir(), "bush-browser-"));
const child = Bun.spawn([
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "--headless=new", "--no-first-run", "--no-default-browser-check",
  `--user-data-dir=${profile}`, "--remote-debugging-port=0",
  "--enable-unsafe-swiftshader", "about:blank",
], { stdout: "ignore", stderr: "pipe" });
let socket;
run: try {
  const endpoint = await new Promise(async (resolve, reject) => {
    let text = "";
    const timeout = setTimeout(() => reject(new Error("Chrome did not start")), 20000);
    for await (const chunk of child.stderr) {
      text += new TextDecoder().decode(chunk);
      const found = text.match(/DevTools listening on (ws:\/\/\S+)/);
      if (found) { clearTimeout(timeout); resolve(found[1]); break; }
    }
  });
  const port = new URL(endpoint).port;
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(t => t.type === "page");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener("open", r, { once: true }));
  let seq = 0;
  const pending = new Map(), logs = [], requests = new Map(), assetFailures = [];
  socket.addEventListener("message", ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.id) {
      const call = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) call.reject(new Error(JSON.stringify(msg.error)));
      else call.resolve(msg.result);
    } else if (msg.method === "Runtime.exceptionThrown" || msg.method === "Runtime.consoleAPICalled") logs.push(msg);
    else if (msg.method === "Network.requestWillBeSent" && msg.params.request.url.includes("/environment/"))
      requests.set(msg.params.requestId, msg.params.request.url);
    else if (msg.method === "Network.loadingFailed" && requests.get(msg.params.requestId)?.includes("/environment/"))
      assetFailures.push({url:requests.get(msg.params.requestId),...msg.params});
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const wait = (expression) => evaluate(`new Promise((resolve, reject) => {
    const end = performance.now() + 20000;
    const check = () => {
      if (${expression}) return resolve(true);
      if (performance.now() > end) return reject(new Error("Timed out: " + ${JSON.stringify(expression)} + "; recent host events: " + JSON.stringify(window.__hostEvents)));
      setTimeout(check, 100);
    }; check();
  })`);
  const click = async (selector) => {
    const p = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...p });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...p });
  };
  const escape = async () => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  };
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.__media = []; window.__contexts = []; window.__frames = []; window.__lightSamples=[]; window.__renderTimes=[]; window.__renderPasses=[]; window.__actors=[];
    window.__hostEvents = []; window.__gpuFrames = 0; window.__campProps = {}; window.__chessProps = {};
    document.addEventListener("input", e => {
      if(e.target.id !== "host-events") return;
      const m=JSON.parse(e.target.value);
      if(m.kind===9 && /platform\\n(lock|fullscreen|pause|game-[^\\n]+)\\n/.test(m.payload) || m.kind===3 && m.payload.startsWith("Escape")){
        __hostEvents.push(m); if(__hostEvents.length>30)__hostEvents.shift();
      }
    }, true);
    const caps=window.__bw_caps ||= {};
    let gpu;
    Object.defineProperty(caps,"gpu",{configurable:true,get(){return gpu},set(fn){
      gpu=(canvas,bytes,...rest)=>{
        if(canvas.tagName==="CANVAS"){
          __gpuFrames++;
          const frame=bytes.slice();
          window.__replayFrame=()=>fn(canvas,frame,...rest);
        }
        return fn(canvas,bytes,...rest);
      };
    }});
    // A stale preference from the removed setting must not freeze the crowd.
    try { localStorage.setItem("bush-crowd-motion", "0"); } catch {}
    const locations=new WeakMap(), getLocation=WebGL2RenderingContext.prototype.getUniformLocation, upload=WebGL2RenderingContext.prototype.uniform4fv;
    WebGL2RenderingContext.prototype.getUniformLocation=function(p,n){const l=getLocation.call(this,p,n);if(l)locations.set(l,n);return l};
    WebGL2RenderingContext.prototype.uniform4fv=function(l,v,...rest){if(locations.get(l)==="u_music[0]"){__lightSamples.push(Array.from(v));if(__lightSamples.length>100)__lightSamples.shift()}return upload.call(this,l,v,...rest)};
    const raf=window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame=callback=>raf(time=>{__renderTimes.push(time);if(__renderTimes.length>300)__renderTimes.shift();callback(time)});
    const draw=WebGL2RenderingContext.prototype.drawArrays;
    WebGL2RenderingContext.prototype.drawArrays=function(...args){
      if(this.getParameter(this.CURRENT_PROGRAM)===window.__worldProgram)
        window.__farViewport=Array.from(this.getParameter(this.VIEWPORT)).slice(2);
      if(__renderPasses.length<2){
        const p=this.getParameter(this.CURRENT_PROGRAM);
        const near=this.getAttachedShaders(p).some(s=>this.getShaderSource(s).includes("#define NEAR_PASS 1"));
        if(!near) window.__worldProgram=p;
        else window.__nearProgram=p;
        __renderPasses.push({near:near?1:0,offscreen:!!this.getParameter(this.FRAMEBUFFER_BINDING),depth:this.getParameter(this.DEPTH_BITS),viewport:Array.from(this.getParameter(this.VIEWPORT)),canvas:[this.canvas.width,this.canvas.height]});
      }
      if(!window.__postProgram && __renderPasses.length>=2){
        const p=this.getParameter(this.CURRENT_PROGRAM);
        if(this.getAttachedShaders(p).some(s=>this.getShaderSource(s).includes("uniform float u_glowStrength")))
          window.__postProgram=p;
      }
      return draw.apply(this,args);
    };
    window.__worldUniform=name=>{
      const gl=world.getContext("webgl2"),p=window.__worldProgram;
      const location=getLocation.call(gl,p,name);
      return location ? gl.getUniform(p,location) : gl.getUniform(__nearProgram,getLocation.call(gl,__nearProgram,name));
    };
    const instanced=WebGL2RenderingContext.prototype.drawArraysInstanced;
    WebGL2RenderingContext.prototype.drawArraysInstanced=function(...args){
      if(!window.__actorProgram) window.__actorProgram=this.getParameter(this.CURRENT_PROGRAM);
      else if(!window.__canopyProgram && this.getParameter(this.CURRENT_PROGRAM)!==window.__actorProgram)
        window.__canopyProgram=this.getParameter(this.CURRENT_PROGRAM);
      return instanced.apply(this,args);
    };
    const elements=WebGL2RenderingContext.prototype.drawElementsInstanced;
    WebGL2RenderingContext.prototype.drawElementsInstanced=function(...args){
      const p=this.getParameter(this.CURRENT_PROGRAM);
      const source=this.getAttachedShaders(p).map(s=>this.getShaderSource(s)).join("\\n");
      const geometry={vertex:this.getVertexAttrib(3,this.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING),index:this.getParameter(this.ELEMENT_ARRAY_BUFFER_BINDING)};
      if(source.includes("#define FESTIVAL_ACTOR")) {
        if(source.includes("#define FESTIVAL_ACTOR 1")) window.__festivalActorProgram=p;
        else window.__festivalProgram=p;
        window.__festivalGeometry=geometry;
        // getUniform forces a GPU sync: read it only while capturing prop diagnostics.
        const model=window.__recordChessProps || ![18,19,20].every(m=>__campProps[m]) ? this.getUniform(p,this.getUniformLocation(p,"u_model")) : -1;
        if(model>=21 && window.__recordChessProps) {
          const old=this.getParameter(this.ARRAY_BUFFER_BINDING);
          this.bindBuffer(this.ARRAY_BUFFER,this.getVertexAttrib(4,this.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING));
          const data=new Float32Array(args[4]*8);
          this.getBufferSubData(this.ARRAY_BUFFER,0,data); this.bindBuffer(this.ARRAY_BUFFER,old);
          __chessProps[model]=Array.from({length:args[4]},(_,i)=>Array.from(data.slice(i*8,i*8+8)));
        }
        if(model>=18 && !__campProps[model]) {
          const old=this.getParameter(this.ARRAY_BUFFER_BINDING);
          this.bindBuffer(this.ARRAY_BUFFER,this.getVertexAttrib(4,this.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING));
          const data=new Float32Array(args[4]*8);
          this.getBufferSubData(this.ARRAY_BUFFER,0,data);
          this.bindBuffer(this.ARRAY_BUFFER,old);
          __campProps[model]=Array.from({length:args[4]},(_,i)=>Array.from(data.slice(i*8,i*8+8)));
        }
      } else if(!window.__environmentProgram) {
        window.__environmentProgram=p; window.__environmentGeometry=geometry;
      }
      return elements.apply(this,args);
    };
    const buffers=["bufferData","bufferSubData"];
    for(const name of buffers){
      const original=WebGL2RenderingContext.prototype[name];
      WebGL2RenderingContext.prototype[name]=function(...args){
        const data=args[name==="bufferData"?1:2];
        if(data instanceof Uint8Array && data.byteLength && data.byteLength%32===0 &&
           (!window.__actorProgram || this.getParameter(this.CURRENT_PROGRAM)===window.__actorProgram)){
          const values=new Float32Array(data.slice().buffer);
          __actors=Array.from({length:values.length/8},(_,i)=>Array.from(values.slice(i*8,i*8+8)));
        }
        return original.apply(this,args);
      };
    }
    window.Audio = new Proxy(window.Audio, { construct(T,args) { const m = new T(...args); window.__media.push(m); return m; } });
    window.AudioContext = new Proxy(window.AudioContext, { construct(T,args) { const c = new T(...args); window.__contexts.push(c); return c; } });
    document.addEventListener("bw-port", e => { const m=JSON.parse(e.detail); if(m.kind==="configure") { for(const v of document.querySelectorAll("video")) if(!__media.includes(v)) __media.push(v); } if(m.kind==="frame") { window.__frames.push(m); if(window.__frames.length>100) window.__frames.shift(); } }, true);
  ` });
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Page.navigate", { url: baseURL });
  try {
    await wait(`window.__media?.length === ${mediaCount} && document.querySelector('[data-bw-hydrated="1"]')`);
  } catch (error) {
    console.log("boot diagnostics", await evaluate("({media:__media?.length,text:document.body.innerText.slice(-2000),islands:[...document.querySelectorAll('[data-bw-island]')].map(e=>e.outerHTML.slice(0,500))})"), logs);
    throw error;
  }
  let image;
  await wait("world.dataset.environment === 'ready' && __worldUniform('u_environmentReady') === 1");
  if (!process.env.DOOF_FOOD_ONLY && !process.env.DOOF_CHESS_ONLY) {
  console.log("initial", await evaluate("({title:document.title,canvas:[world.width,world.height],media:__media.length,alerts:[...document.querySelectorAll('[role=alert]')].map(e=>e.textContent)})"));
  const campsites = await evaluate(`(() => {
    const tents=__campProps[18]||[],cars=__campProps[19]||[],chairs=__campProps[20]||[];
    return {tents:tents.length,cars:cars.length,chairs:chairs.length,
      seatedInChair:__actors.some(a=>a[5]===4 && chairs.some(c=>Math.hypot(a[0]-c[0],a[1]-c[1])<.01))};
  })()`);
  console.log("campsites", campsites);
  assert.ok(campsites.tents>campsites.cars && campsites.cars>0 && campsites.chairs>0 && campsites.seatedInChair,
    "real camp props and an NPC seated at a matching chair must appear in the production frame");
  const canvasDepth = await evaluate("(() => {const gl=world.getContext('webgl2');return {requested:gl.getContextAttributes().depth,bits:gl.getParameter(gl.DEPTH_BITS),enabled:gl.isEnabled(gl.DEPTH_TEST)}})()");
  assert.ok(canvasDepth.requested && canvasDepth.bits > 0 && canvasDepth.enabled,
    `the real canvas must have a depth buffer, not just the offscreen test target: ${JSON.stringify(canvasDepth)}`);
  const passes = await evaluate("__renderPasses");
  assert.deepEqual(passes.map(p => [p.near, p.offscreen]), [[0, true], [1, true]]);
  assert.ok(passes[1].depth > 0, "the composited scene must have its own depth attachment");
  assert.deepEqual(passes[1].viewport, [0, 0, ...passes[1].canvas], "nearby geometry must keep its own high-resolution pass");
  assert.ok(passes[1].canvas[0] > 900, "the nearby pass must not start at the old adaptive minimum");
  assert.ok(passes[0].viewport[2] < passes[1].viewport[2], "only the distant pass should use adaptive resolution");
  if (process.env.DOOF_INVESTIGATE) {
    await click("#enter");
    await wait("__frames.at(-1)?.paused === false");
    await click(".quiet-button");
    await wait("document.querySelector('#pause-menu').open");
    await evaluate("new Promise(r=>setTimeout(r,200))");
    const investigation = await evaluate(`(${investigateRendering.toString()})()`);
    for (const [name, png] of Object.entries(investigation.images)) {
      await Bun.write(`target/investigation-${name}.png`, Buffer.from(png, "base64"));
    }
    delete investigation.images;
    console.log("performance investigation", JSON.stringify(investigation, null, 2));
    await Bun.write("target/performance-investigation.json", JSON.stringify(investigation, null, 2));
    assert.equal(investigation.glError, 0);
    break run;
  }
  const performanceChecks = await evaluate(`(${renderPerformance.toString()})()`);
  console.log("render timing", performanceChecks);
  assert.equal(performanceChecks.glError, 0);
  assert.ok(Object.values(performanceChecks.milliseconds).every(ms => Number.isFinite(ms) && ms > 0));
  await Bun.write("target/render-performance.json", JSON.stringify(performanceChecks, null, 2));
  if (process.env.DOOF_PROFILE_ONLY) {
    await evaluate("__renderTimes=[]");
    await click("#enter");
    await evaluate("new Promise(r=>setTimeout(r,10000))");
    const cadence = await evaluate(`(() => {
      const times=__renderTimes.slice(-31);
      return {canvas:[world.width,world.height],farViewport:__farViewport,fps:1000*(times.length-1)/(times.at(-1)-times[0])};
    })()`);
    console.log("near-detail cadence", cadence);
    image = await send("Page.captureScreenshot", { format: "png" });
    await Bun.write("target/near-detail.png", Buffer.from(image.data, "base64"));
    await click(".quiet-button");
    await wait("document.querySelector('#pause-menu').open");
    await evaluate("new Promise(r=>setTimeout(r,150))");
    const settled = await evaluate(`(${renderPerformance.toString()})()`);
    console.log("settled GPU frame", settled);
    await Bun.write("target/render-performance.json", JSON.stringify({ initial: performanceChecks, settled, cadence }, null, 2));
    break run;
  }
  const renderChecks = await evaluate(`(${renderProbe.toString()})()`);
  const groundChecks = await evaluate(`(${groundRenderProbe.toString()})()`);
  console.log("distant ground", groundChecks);
  assert.ok(groundChecks.groundContinuesToHorizon && groundChecks.noGlErrors, "ground must fade into haze, not become black sky when ray steps run out");
  const environmentMetadata = await Bun.file("public/environment/meshes.json").json();
  const environmentChecks = await evaluate(`(${environmentRenderProbe.toString()})(${JSON.stringify(environmentMetadata)})`);
  console.log("Bloodshot/Blender vegetation", environmentChecks);
  assert.ok(Object.values(environmentChecks).every(Boolean), "native tree meshes and distant canopies must render, animate and respect depth");
  const festivalMetadata = await Bun.file("public/environment/festival.json").json();
  const festivalChecks = await evaluate(`(${festivalRenderProbe.toString()})(${JSON.stringify(festivalMetadata)})`);
  console.log("Blender festival kit", festivalChecks);
  assert.ok(Object.values(festivalChecks).every(Boolean), "all Blender stage, light, lantern, truck and animated character meshes must render and respect depth");
  const actorChecks = await evaluate(`(${actorRenderProbe.toString()})()`);
  const skyChecks = await evaluate(`(${skyRenderProbe.toString()})()`);
  console.log("full-resolution sky", skyChecks);
  assert.ok(Object.values(skyChecks).every(Boolean), "moon, clouds and atmospheric glow must survive coarse scenery without blurring");
  const postChecks = await evaluate(`(${postRenderProbe.toString()})()`);
  console.log("sharp highlight bloom", postChecks);
  assert.ok(Object.values(postChecks).every(Boolean), "bloom may spread highlights but must not blur the scene");
  console.log("instanced people", actorChecks);
  assert.ok(Object.values(actorChecks).every(Boolean), "instanced people must animate, project correctly and respect scene depth");
  console.log("geometry/cloud probes", renderChecks);
  assert.ok(renderChecks.speakers.every(Boolean));
  assert.ok(renderChecks.styles.every(Boolean));
  assert.ok(renderChecks.theaterScreen.every(Boolean));
  assert.ok(renderChecks.palette.every(Boolean));
  assert.ok(renderChecks.trees.every(Boolean), "all five native tree variants must have bark, foliage, and bounded geometry");
  assert.ok(renderChecks.aerialRoots, "the fig's aerial roots must extend continuously from the ground to its limbs");
  assert.ok(renderChecks.bareTreeRatio, "roughly one in five seed values must produce a bare tree, across all species");
  assert.ok(renderChecks.bareTrees.every(Boolean), "bare trees must have forked branches, open crowns, and bounded geometry");
  assert.ok(renderChecks.crowdPoses.every(Boolean), "all crowd modes, including seated people, must visibly animate");
  assert.ok(renderChecks.doofstick && renderChecks.dragonStaff && renderChecks.poi, "doofsticks, rotating dragon staffs, and poi must render");
  assert.ok(renderChecks.actorBounds, "tight actor bounds must contain seated, dancing, walking and performer poses");
  assert.ok(renderChecks.campingChairPose, "chair sitters must keep their hips on the seat and their feet on the ground");
  assert.ok(renderChecks.noHandOrbs, "ordinary spectators and dragon-staff spinners must not hold poi balls");
  assert.ok(renderChecks.dancingFeet && renderChecks.walkingFeet, "dancing and walking feet must lift and step");
  assert.ok(renderChecks.outfits.every(Boolean), "all eight outfit archetypes must render valid, distinct clothing palettes");
  assert.ok(renderChecks.nearDetailRange, "near detail must stay sharp through 10 m and blend smoothly to 14 m");
  assert.ok(renderChecks.surfaceDepth, "coarse depth must distinguish ground, solid objects, and sky without wrapping");
  assert.ok(renderChecks.stageCellExit, "cached stage cells must switch exactly at their Voronoi boundaries");
  assert.ok(renderChecks.cachedAtmosphereAndSkyBounds, "cached beams must match fresh setup and sky skipping must stay above geometry");
  assert.ok(renderChecks.truck && renderChecks.truckDetail, "food trucks must render their body, awning, sign, and wheels");
  assert.ok(renderChecks.videoScreen);
  assert.ok(renderChecks.cloudsChanged);
  assert.equal(renderChecks.glError, 0);
  image = await send("Page.captureScreenshot", { format: "png" });
  await Bun.write("target/desktop.png", Buffer.from(image.data, "base64"));
  if (process.env.DOOF_RENDER_ONLY) break run;
  await evaluate("__renderTimes=[]");
  await click("#enter");
  await wait("document.querySelector('.quiet-button') && window.__media.every(m => !m.paused && m.readyState >= 2 && m.currentTime > 0.3)");
  console.log("playing", await evaluate("({audio:__contexts.map(c=>c.state),media:__media.map(m=>({time:m.currentTime,paused:m.paused,error:m.error?.message})),frame:__frames.at(-1)})"));
  const startupRender = await evaluate("({canvas:[world.width,world.height],frameMs:__renderTimes.slice(1).map((t,i)=>t-__renderTimes[i])})");
  assert.equal(await evaluate("__contexts[0].state"), "running");
  await wait("__lightSamples.at(-1)?.some((v,i)=>i%4>0 && v>0.01)");
  console.log("lighting by default", await evaluate("({strength:__worldUniform('u_reactive'),motion:__worldUniform('u_motion'),bands:__lightSamples.at(-1)})"));
  assert.ok(await evaluate("__worldUniform('u_reactive')===1 && __worldUniform('u_motion')===1"));
  assert.ok(await evaluate("__worldUniform('u_cloudTime')>0 && __worldUniform('u_time')===0"));
  assert.ok(await evaluate("__actors[0]?.[6]>0"),
    "crowds must animate by default even when the OS requests reduced motion");
  const clip = { x: 500, y: 520, width: 440, height: 180, scale: 1 };
  const lightA = await send("Page.captureScreenshot", { format: "png", clip });
  await evaluate("new Promise(r=>setTimeout(r,700))");
  const lightB = await send("Page.captureScreenshot", { format: "png", clip });
  assert.notEqual(lightA.data, lightB.data, "music must visibly change the reactive scene");
  await Bun.write("target/light-a.png", Buffer.from(lightA.data, "base64"));
  await Bun.write("target/light-b.png", Buffer.from(lightB.data, "base64"));
  await click(".quiet-button");
  await wait("document.querySelector('#pause-menu').open && __media.every(m=>m.paused)");
  await click("#pause-menu > button.setting:nth-of-type(2)");
  assert.ok(await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches && __worldUniform('u_motion')===0"));
  assert.ok(await evaluate("Array.from(__worldUniform('u_rhythm[0]')).slice(0,3).every(v=>v===0)"));
  await click("#pause-menu > button.setting:nth-of-type(2)");
  assert.equal(await evaluate("document.querySelector('#crowd-motion')"), null,
    "crowds must not have a motion setting");
  await click("#resume");
  await wait("!document.querySelector('#pause-menu').open && __media.every(m=>!m.paused)");
  const crowdPhase = () => evaluate("__actors[0][6]");
  const startPhase = await crowdPhase();
  await wait(`__actors[0]?.[6]>${startPhase + 0.4}`);
  assert.equal(await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches"), true,
    "default crowd animation must not change the system preference");
  await click(".quiet-button");
  await wait("document.querySelector('#pause-menu').open && __media.every(m=>m.paused)");
  const pausedPhase = await crowdPhase();
  await evaluate("new Promise(r=>setTimeout(r,300))");
  assert.equal(await crowdPhase(), pausedPhase, "pausing must freeze the crowd clock");
  await click("#resume");
  await wait("!document.querySelector('#pause-menu').open && __media.every(m=>!m.paused)");
  console.log("Crowd motion passed: always animated despite OS Reduce Motion or stale preferences, seated idle movement, pause and resume.");
  const seekAlways = async (beat, expectedColor, expectedCrowd) => {
    await click(".quiet-button");
    await wait("document.querySelector('#pause-menu').open && __media.every(m=>m.paused)");
    await evaluate(`__media.find(m=>m.src.endsWith('/always%20there.mp3')).currentTime=${beat * 60 / 134}`);
    await click("#resume");
    await wait("!document.querySelector('#pause-menu').open && __media.every(m=>!m.paused)");
    await wait(`${JSON.stringify(expectedColor)}.every((v,i)=>Math.abs(__worldUniform('u_colors[0]')[i]-v/255)<.005)`);
    await wait(`__actors[0]?.[5]===${expectedCrowd}`);
    const screenshot = await send("Page.captureScreenshot", { format: "png" });
    await Bun.write(`target/crowd-${["seated", "swaying", "dancing"][expectedCrowd]}.png`, Buffer.from(screenshot.data, "base64"));
  };
  await seekAlways(288.1, [196, 137, 232], 1);
  assert.ok(await evaluate("__worldUniform('u_colors[0]').slice(0,3).some((v,i)=>Math.abs(v-__worldUniform('u_secondary[0]')[i])>.02)"), "a base colour must generate a non-monochrome palette");
  await seekAlways(512.1, [242, 173, 109], 2);
  await seekAlways(0, [242, 173, 109], 0);
  console.log("Timeline checks passed: media seeking, section palette overrides, inheritance, and restart.");
  const roamerState = `__actors.filter(a=>a[5]===3).map(a=>[a[0],a[1],a[2],a[5]+a[4]])`;
  await wait(`${roamerState}.some(r=>Math.floor(r[3])===3)`);
  const departing = (await evaluate(roamerState)).find(r=>Math.floor(r[3])===3);
  const tag = departing[3] - Math.floor(departing[3]);
  await wait(`${roamerState}.some(r=>Math.abs((r[3]-Math.floor(r[3]))-${tag})<.0001 && Math.hypot(r[0]-${departing[0]},r[1]-${departing[1]})>.4)`);
  const settledRender = await evaluate("({canvas:[world.width,world.height],frameMs:__renderTimes.slice(-31).slice(1).map((t,i)=>t-__renderTimes.slice(-31)[i])})");
  assert.deepEqual(settledRender.canvas, startupRender.canvas, "load must not lower the nearby render resolution");
  const cadence = sample => ({ canvas: sample.canvas, fps: 1000 * sample.frameMs.length / sample.frameMs.reduce((a, b) => a + b, 0) });
  console.log("adaptive rendering", { startup: cadence(startupRender), settled: cadence(settledRender) });
  await Bun.write("target/adaptive-render-performance.json", JSON.stringify({ startup: startupRender, settled: settledRender }, null, 2));
  image = await send("Page.captureScreenshot", { format: "png" });
  await Bun.write("target/walking-between-stages.png", Buffer.from(image.data, "base64"));
  console.log("Roaming passed: an audience member leaves their place and changes world position while walking.");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  await wait("__worldUniform('u_reactive')===1 && __worldUniform('u_motion')===1");
  await escape();
  await wait("document.querySelector('#pause-menu').open && __media.every(m=>m.paused)");
  await escape();
  await wait("!document.querySelector('#pause-menu').open && __media.every(m=>!m.paused)");
  await escape();
  await wait("document.querySelector('#pause-menu').open && __media.every(m=>m.paused)");
  await click("#resume");
  await wait("!document.querySelector('#pause-menu').open && __media.every(m=>!m.paused)");
  await click(".quiet-button");
  await wait("document.querySelector('#pause-menu').open && __media.every(m=>m.paused)");
  await click("#resume");
  await wait("!document.querySelector('#pause-menu').open && __media.every(m=>!m.paused)");
  await click(".quiet-button");
  await wait("document.querySelector('#pause-menu').open");
  await click(".stage-directory summary");
  await click(".stage-directory button:nth-of-type(4)");
  await wait("document.querySelector('.location-name')?.textContent === 'Pollen' && !document.querySelector('#pause-menu').open");
  await wait("__worldUniform('u_secondary[0]')[3]===2");
  image = await send("Page.captureScreenshot", { format: "png" });
  await Bun.write("target/totems-stage.png", Buffer.from(image.data, "base64"));
  console.log("pollen", await evaluate("({location:document.querySelector('.location-name').textContent,frame:__frames.at(-1)})"));
  const beforeWalk = await evaluate("__frames.at(-1)");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "w", code: "KeyW", windowsVirtualKeyCode: 87 });
  await evaluate("new Promise(r=>setTimeout(r,600))");
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "w", code: "KeyW", windowsVirtualKeyCode: 87 });
  const afterWalk = await evaluate("__frames.at(-1)");
  assert.ok((afterWalk.x-beforeWalk.x)*Math.sin(beforeWalk.yaw) - (afterWalk.z-beforeWalk.z)*Math.cos(beforeWalk.yaw) > 0);
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await wait("__frames.at(-1).y > 1.9");
  assert.ok(await evaluate("__worldUniform('u_eye')[1]>1.8"), "Space must lift the camera");
  await wait("Math.abs(__frames.at(-1).y-1.72)<.001");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, autoRepeat: true });
  await evaluate("new Promise(r=>setTimeout(r,200))");
  assert.ok(await evaluate("Math.abs(__frames.at(-1).y-1.72)<.001"), "holding Space must not bounce after landing");
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  assert.equal(await evaluate("scrollY"), 0);
  await click(".top-controls .volume button");
  await wait("__frames.at(-1).muted");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await wait("!__frames.at(-1).muted");
  await evaluate("new Promise(r=>setTimeout(r,200))");
  assert.ok(await evaluate("Math.abs(__frames.at(-1).y-1.72)<.001"), "Space on a focused button must activate it, not jump");
  await evaluate("world.focus()");
  console.log("Space jump passed: camera rises, lands, and does not auto-repeat.");
  await click(".quiet-button");
  await wait("document.querySelector('#pause-menu').open");
  await click(".stage-directory summary");
  await click(".stage-directory button:nth-of-type(5)");
  await wait("document.querySelector('.location-name')?.textContent === 'Seeing' && !document.querySelector('#pause-menu').open");
  await wait("(() => {const v=document.querySelector('.video-screen[data-active]'); return v?.readyState>=2 && !v.paused && v.currentTime>0})()");
  await wait("__worldUniform('u_secondary[0]')[3]===1");
  assert.ok(await evaluate("(() => {const v=document.querySelector('.video-screen[data-active]');return Math.abs(__worldUniform('u_videoAspect')-v.videoWidth/v.videoHeight)<.001})()"));
  assert.ok(await evaluate("__media.includes(document.querySelector('.video-screen[data-active]')) && !__media.some(m=>m.src.endsWith('/seeing.mp3'))"));
  image = await send("Page.captureScreenshot", { format: "png" });
  await Bun.write("target/video-stage.png", Buffer.from(image.data, "base64"));
  const pressF = async () => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "f", code: "KeyF", windowsVirtualKeyCode: 70 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "f", code: "KeyF", windowsVirtualKeyCode: 70 });
  };
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Page.bringToFront");
  const pointerLock = await send("Runtime.evaluate", { expression: "world.requestPointerLock()", awaitPromise: true, userGesture: true });
  assert.ok(!pointerLock.exceptionDetails, "fullscreen regression must start with a captured mouse");
  await wait("document.pointerLockElement === world");
  await pressF();
  await wait("document.fullscreenElement === document.querySelector('.video-screen[data-active]')");
  assert.equal(await evaluate("__frames.at(-1).paused"), false);
  await pressF();
  await wait("!document.fullscreenElement && !document.querySelector('#pause-menu').open && !__frames.at(-1).paused");
  await evaluate("new Promise(r=>setTimeout(r,500))");
  assert.ok(await evaluate("!document.querySelector('#pause-menu').open && !__frames.at(-1).paused"), "fullscreen exit must remain unpaused after native focus/lock events settle");
  await pressF();
  await wait("document.fullscreenElement === document.querySelector('.video-screen[data-active]')");
  await escape();
  await wait("!document.fullscreenElement && !document.querySelector('#pause-menu').open && !__frames.at(-1).paused");
  await evaluate("new Promise(r=>setTimeout(r,500))");
  assert.ok(await evaluate("!document.querySelector('#pause-menu').open && !__frames.at(-1).paused"),
    "Escape fullscreen exit must settle before the tab-switch check");
  console.log("video screen fullscreen", await evaluate("({video:document.querySelector('.video-screen[data-active]').currentTime,full:!!document.fullscreenElement,paused:__frames.at(-1).paused})"));
  await send("Emulation.setFocusEmulationEnabled", { enabled: false });
  const backgroundTimes = await evaluate("__media.map(m=>m.currentTime)");
  const otherTab = await send("Target.createTarget", { url: "about:blank" });
  try {
    await wait("document.hidden");
    await evaluate("new Promise(r=>setTimeout(r,500))");
    assert.ok(await evaluate("!document.querySelector('#pause-menu').open && __media.every(m=>!m.paused) && __contexts[0].state==='running'"),
      "switching tabs must keep the existing mix and all stage media playing: " +
      JSON.stringify(await evaluate("({menu:document.querySelector('#pause-menu').open,media:__media.map(m=>m.paused),audio:__contexts[0].state,events:__hostEvents})")));
    assert.ok(await evaluate(`__media.every((m,i)=>m.currentTime>${JSON.stringify(backgroundTimes)}[i])`),
      "media clocks must advance while the tab is hidden");
  } finally {
    await send("Target.closeTarget", { targetId: otherTab.targetId });
    await send("Page.bringToFront");
  }
  await wait("!document.hidden && !document.querySelector('#pause-menu').open && !__frames.at(-1).paused");
  console.log("Background playback passed: audio/video continue across a real tab switch.");
  if (await evaluate("!!document.pointerLockElement")) await escape();
  else await click(".quiet-button");
  await wait("document.querySelector('#pause-menu').open");
  await click("#pause-volume");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Home", code: "Home", windowsVirtualKeyCode: 36 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Home", code: "Home", windowsVirtualKeyCode: 36 });
  await wait("document.querySelector('#pause-volume').value === '0'");
  assert.equal(Number(await evaluate("localStorage.getItem('bush-volume')")), 0);
  await click("#resume");
  await wait("!document.querySelector('#pause-menu').open");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true });
  await wait("window.innerWidth === 390 && document.querySelector('#joystick') && world.width > 390 && world.width <= 585");
  console.log("mobile", await evaluate("({viewport:[innerWidth,innerHeight],joystick:getComputedStyle(document.querySelector('#joystick')).display,canvas:[world.width,world.height],overflow:document.documentElement.scrollWidth>innerWidth})"));
  image = await send("Page.captureScreenshot", { format: "png" });
  await Bun.write("target/mobile.png", Buffer.from(image.data, "base64"));
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await send("Page.navigate", { url: baseURL });
  await wait(`window.__media?.length === ${mediaCount} && document.querySelector('[data-bw-hydrated="1"]')`);
  await click("#enter");
  await wait("__frames.at(-1)?.paused === false && document.querySelector('#joystick')");
  await wait("__actors[0]?.[6]>0");
  assert.equal(await evaluate("document.querySelector('#crowd-motion')"), null,
    "reloading must not reintroduce a crowd motion setting");
  const joy = await evaluate("(() => {const r=document.querySelector('#joystick').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,id:1};})()");
  const look = { x: 290, y: 400, id: 2 };
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [joy] });
  await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...joy, y: joy.y + 30 }] });
  await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...joy, y: joy.y + 30 }, look] });
  await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ ...joy, y: joy.y + 30 }, { ...look, x: 325, y: 380 }] });
  await evaluate("new Promise(r=>setTimeout(r,500))");
  await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  console.log("touch", await evaluate("__frames.at(-1)"));
  assert.ok(await evaluate("__frames.at(-1).z > 18 && __frames.at(-1).yaw > 0.05"));
  }
  // Walk to the real vans and exercise purchases, SVG bite masks, and beer levels.
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: baseURL });
  await wait(`window.__media?.length === ${mediaCount} && document.querySelector('[data-bw-hydrated="1"]')`);
  await click("#enter");
  await wait("__frames.at(-1)?.paused === false");
  const key = async (code, down) => send("Input.dispatchKeyEvent", {
    type: down ? "keyDown" : "keyUp", key: code.slice(3).toLowerCase(), code,
    windowsVirtualKeyCode: code.charCodeAt(3),
  });
  const walkTo = async (x, z, reach = 0.7) => {
    const deadline = Date.now() + 30000;
    try {
      while (true) {
        const p = await evaluate("__frames.at(-1)");
        const dx = x - p.x, dz = z - p.z;
        if (Math.hypot(dx, dz) < reach) break;
        assert.ok(Date.now() < deadline, `could not walk to ${x},${z}: ${JSON.stringify(p)}`);
        const forward = dx * Math.sin(p.yaw) - dz * Math.cos(p.yaw);
        const right = dx * Math.cos(p.yaw) + dz * Math.sin(p.yaw);
        const tolerance = Math.min(0.25, reach / 3);
        await key("KeyW", forward > tolerance); await key("KeyS", forward < -tolerance);
        await key("KeyD", right > tolerance); await key("KeyA", right < -tolerance);
        await evaluate("new Promise(r=>setTimeout(r,60))");
      }
    } finally {
      for (const code of ["KeyW", "KeyS", "KeyD", "KeyA"]) await key(code, false);
    }
  };
  for (let truck = 0; !process.env.DOOF_CHESS_ONLY && truck < 4; truck++) {
    if (truck) {
      await escape();
      await wait("document.querySelector('#pause-menu').open");
      await click(".stage-directory summary");
      await click(`.stage-directory button:nth-of-type(${truck + 1})`);
      await wait("!document.querySelector('#pause-menu').open");
      await evaluate("new Promise(r=>setTimeout(r,200))");
    }
    const [tx, tz, yaw] = await evaluate(`(() => {
      return Array.from(__worldUniform("u_trucks[${truck}]")).slice(0,3);
    })()`);
    const start = await evaluate("__frames.at(-1)");
    const side = (tx - start.x) * Math.cos(yaw) + (tz - start.z) * Math.sin(yaw);
    const scale = await evaluate(`__worldUniform("u_stages[0]")[3]`);
    const approach = (truck ? 7.9 : 13.9) * scale;
    const front = { x: start.x + Math.sin(yaw) * approach, z: start.z - Math.cos(yaw) * approach };
    await walkTo(front.x, front.z, 0.18);
    await walkTo(front.x + Math.cos(yaw) * side, front.z + Math.sin(yaw) * side);
    await walkTo(tx, tz, 2.8);
    await wait("document.querySelector('#buy-food')");
    for (const kind of truck === 0 ? [0, 1] : [truck + 1]) {
      if (kind === 0 || kind === 4) await click("#buy-food");
      else { await key("KeyE", true); await key("KeyE", false); }
      await wait(`document.querySelector("#held-food")?.dataset.kind === "${kind}"`);
      const servings = kind === 4 ? 5 : 4;
      const initial = await evaluate(`(() => {
        const el=document.querySelector("#held-food"),r=el.getBoundingClientRect();
        return {ns:el.querySelector("path").namespaceURI,bites:+el.dataset.bites,width:r.width,right:r.right};
      })()`);
      assert.equal(initial.ns, "http://www.w3.org/2000/svg");
      assert.equal(initial.bites, servings);
      assert.ok(initial.width > 100 && initial.right <= 1440);
      if (kind === 0) {
        const yawBefore = await evaluate("__frames.at(-1).yaw");
        await send("Emulation.setTouchEmulationEnabled", { enabled: true });
        await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 500, y: 400, id: 1 }] });
        await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 600, y: 400, id: 1 }] });
        await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        await wait(`__frames.at(-1).yaw !== ${yawBefore}`);
        assert.equal(await evaluate("document.querySelector('#held-food').dataset.bites"), "4", "dragging with food must look, not eat");
        await send("Emulation.setTouchEmulationEnabled", { enabled: false });
      }
      for (let eaten = 1; eaten <= servings; eaten++) {
        if (kind === 0 && eaten === 2) {
          await evaluate("document.querySelector('.food-hint').focus()");
          await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
          await send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
          assert.equal(await evaluate("__frames.at(-1).y"), 1.72, "Space on eat must not jump");
        } else {
          await click(".food-hint");
        }
        if (eaten === servings) {
          await wait("!document.querySelector('#held-food')");
        } else {
          await wait(`document.querySelector("#held-food")?.dataset.bites === "${servings - eaten}"`);
          if (kind === 4) assert.equal(await evaluate("+document.querySelector('#held-food rect').getAttribute('y')"), 40 + eaten * 28);
          else assert.equal(await evaluate("document.querySelectorAll('#held-bites circle').length"), eaten);
          if (eaten === 1) {
            image = await send("Page.captureScreenshot", { format: "png" });
            await Bun.write(`target/held-food-${kind}.png`, Buffer.from(image.data, "base64"));
          }
        }
      }
    }
  }
  if (!process.env.DOOF_CHESS_ONLY) console.log("Held food passed: all five purchases render in-hand, lose bites/sips, and disappear when finished.");
  if (!process.env.DOOF_FOOD_ONLY) await checkChess({ evaluate, wait, click, send, key, walkTo, escape, album });
  if (process.env.DOOF_CHESS_ONLY) {
    assert.deepEqual(logs.filter(m=>m.method==="Runtime.exceptionThrown" || m.params.type==="error"), []);
    break run;
  }
  await evaluate(`(() => {
    const gl=world.getContext("webgl2"), extension=gl.getExtension("WEBGL_lose_context");
    if(!extension) throw new Error("Context restoration test requires WEBGL_lose_context");
    window.__lostContext=false; window.__restoredContext=false;
    world.addEventListener("webglcontextlost", () => {
      __lostContext=true;
      __renderPasses=[]; __worldProgram=null; __nearProgram=null;
      __actorProgram=null; __environmentProgram=null; __canopyProgram=null; __postProgram=null;
      __festivalProgram=null; __festivalActorProgram=null;
    }, {once:true});
    world.addEventListener("webglcontextrestored", () => { __restoredContext=true; }, {once:true});
    window.__restoreContext=()=>extension.restoreContext();
    extension.loseContext();
  })()`);
  await wait("__lostContext && world.getContext('webgl2').isContextLost()");
  await evaluate("__restoreContext()");
  try {
    await wait("__restoredContext && world.dataset.environment==='ready' && __environmentProgram && __canopyProgram && __festivalProgram && __festivalActorProgram && __postProgram && __worldUniform('u_environmentReady')===1");
  } catch (error) {
    console.log("restore diagnostics", await evaluate("({restored:__restoredContext,environment:world.dataset.environment,trees:!!__environmentProgram,canopy:!!__canopyProgram,static:!!__festivalProgram,actors:!!__festivalActorProgram,post:!!__postProgram,lost:world.getContext('webgl2').isContextLost(),alerts:[...document.querySelectorAll('[role=alert]')].map(e=>e.textContent)})"), JSON.stringify({logs,assetFailures}));
    throw error;
  }
  await wait("document.querySelector('#pause-menu').open");
  await click("#resume");
  const restoredAt = await evaluate("__gpuFrames");
  await wait(`__gpuFrames > ${restoredAt + 2}`);
  assert.equal(await evaluate("world.getContext('webgl2').getError()"), 0, "restoring and drawing the real frame must not leave GL errors");
  const restoredMetadata = await Bun.file("public/environment/meshes.json").json();
  const restoredEnvironment = await evaluate(`(${environmentRenderProbe.toString()})(${JSON.stringify(restoredMetadata)})`);
  assert.ok(Object.values(restoredEnvironment).every(Boolean), "vegetation must reload and draw after context restoration");
  assert.equal(await evaluate("world.getContext('webgl2').getError()"), 0, "vegetation probe must restore GL state");
  const restoredPost = await evaluate(`(${postRenderProbe.toString()})()`);
  assert.ok(Object.values(restoredPost).every(Boolean), "post processing must recreate its targets after context restoration");
  assert.equal(await evaluate("world.getContext('webgl2').getError()"), 0, "bloom probe must restore GL state");
  const restoredFestivalMetadata = await Bun.file("public/environment/festival.json").json();
  const restoredFestival = await evaluate(`(${festivalRenderProbe.toString()})(${JSON.stringify(restoredFestivalMetadata)})`);
  console.log("restored Blender kit", restoredFestival);
  assert.ok(Object.values(restoredFestival).every(Boolean), "festival kit must draw and animate after context restoration");
  console.log("Context restoration passed: meshes, canopy atlases, depth targets and bloom.");
  const errors = logs.filter(m => m.method === "Runtime.exceptionThrown" || m.params.type === "error");
  console.log("console errors", JSON.stringify(errors));
  assert.equal(errors.length, 0);
  console.log("Browser checks passed.");
} finally {
  socket?.close();
  child.kill();
  await child.exited;
  await rm(profile, { recursive: true, force: true });
}
