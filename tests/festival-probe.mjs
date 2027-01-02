// Exercise the real Blender export and production static/skinned mesh programs.
export function festivalRenderProbe(metadata) {
  const gl = world.getContext("webgl2"), programs = [__festivalProgram, __festivalActorProgram];
  if (programs.some(p=>!p) || !__festivalGeometry) throw new Error("Both festival mesh programs must draw");
  const saved = {
    program: gl.getParameter(gl.CURRENT_PROGRAM), fbo: gl.getParameter(gl.FRAMEBUFFER_BINDING),
    vao: gl.getParameter(gl.VERTEX_ARRAY_BINDING), viewport: gl.getParameter(gl.VIEWPORT),
    active: gl.getParameter(gl.ACTIVE_TEXTURE), array: gl.getParameter(gl.ARRAY_BUFFER_BINDING),
    renderbuffer: gl.getParameter(gl.RENDERBUFFER_BINDING), depth: gl.getParameter(gl.DEPTH_CLEAR_VALUE),
    color: gl.getParameter(gl.COLOR_CLEAR_VALUE),
  };
  const names = ["u_eye","u_look","u_resolution","u_pixels","u_model","u_videoStage","u_stageCount","u_stages[0]","u_stageBasis[0]","u_colors[0]","u_secondary[0]","u_music[0]","u_rhythm[0]","u_reactive"];
  const uniforms = programs.map(p=>names.map(name=>{
    const loc=gl.getUniformLocation(p,name);
    return loc ? gl.getUniform(p,loc) : null;
  }));
  const vao=gl.createVertexArray(), instance=gl.createBuffer(), texture=gl.createTexture();
  const fbo=gl.createFramebuffer(), depth=gl.createRenderbuffer();
  gl.activeTexture(gl.TEXTURE0+15);
  const binding=gl.getParameter(gl.TEXTURE_BINDING_2D);
  try {
    gl.bindTexture(gl.TEXTURE_2D,texture);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,128,128,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
    gl.bindRenderbuffer(gl.RENDERBUFFER,depth);
    gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT16,128,128);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw new Error("Festival test target incomplete");
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER,__festivalGeometry.vertex);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,__festivalGeometry.index);
    for(const [loc,size,offset] of [[0,3,0],[1,3,12],[2,2,24],[3,4,32]]) {
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,size,gl.FLOAT,false,48,offset);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER,instance); gl.bufferData(gl.ARRAY_BUFFER,32,gl.DYNAMIC_DRAW);
    for(let loc=4;loc<=5;loc++) {
      gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc,4,gl.FLOAT,false,32,(loc-4)*16);
      gl.vertexAttribDivisor(loc,1);
    }
    gl.viewport(0,0,128,128);
    const draw=(model,mode=2,phase=0,clear=1,yaw=0)=>{
      const actor=model>=10 && model<18,p=programs[actor?1:0];
      gl.useProgram(p);
      gl.uniform3f(gl.getUniformLocation(p,"u_eye"),0,model>21?.08:model===21?1.3:actor?1.1:3,model>21?.5:model===21?2.8:actor?3:model===2?10:16);
      gl.uniform2f(gl.getUniformLocation(p,"u_look"),0,0);
      gl.uniform2f(gl.getUniformLocation(p,"u_resolution"),128,128);
      gl.uniform2f(gl.getUniformLocation(p,"u_pixels"),128,128);
      gl.uniform1i(gl.getUniformLocation(p,"u_model"),model);
      if(!actor) gl.uniform1f(gl.getUniformLocation(p,"u_videoStage"),-999);
      gl.bindBuffer(gl.ARRAY_BUFFER,instance);
      gl.bufferSubData(gl.ARRAY_BUFFER,0,new Float32Array([0,0,yaw,1,...(actor?[(model-10+.5)/8,mode,phase,0]:[0,-1,0,0])]));
      gl.clearColor(0,0,0,0); gl.clearDepth(clear); gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
      const [start,count]=metadata.ranges[model];
      gl.drawElementsInstanced(gl.TRIANGLES,count,gl.UNSIGNED_INT,start*4,1);
      const pixels=new Uint8Array(128*128*4);
      gl.readPixels(0,0,128,128,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return pixels;
    };
    const visible=p=>p.some((v,i)=>i%4===3&&v===255);
    const meshes=Array.from({length:metadata.ranges.length},(_,model)=>visible(draw(model)));
    const moves=mode=>{
      const a=draw(10,mode,.11),b=draw(10,mode,.42);
      return a.some((v,i)=>i%4===3&&v!==b[i]);
    };
    const a=draw(12),b=draw(12,2,0,1,1.1);
    // Put illumination out of reach: palette changes must colour the materials, not just wash them.
    const staticProgram=programs[0];
    gl.useProgram(staticProgram);
    gl.uniform1i(gl.getUniformLocation(staticProgram,"u_stageCount"),1);
    gl.uniform4f(gl.getUniformLocation(staticProgram,"u_stages[0]"),1e4,1e4,0,1);
    gl.uniform4f(gl.getUniformLocation(staticProgram,"u_stageBasis[0]"),1,0,0,0);
    gl.uniform4f(gl.getUniformLocation(staticProgram,"u_music[0]"),0,0,0,0);
    gl.uniform4f(gl.getUniformLocation(staticProgram,"u_rhythm[0]"),0,0,0,1);
    const palettes = [null,[.95,.1,.15],[.1,.9,.2],[.15,.3,.95],[.95,.55,.15],[.65,.25,.9],[0,0,0],[1,1,1],[.5,.5,.5]];
    const paletteStyles = [0,1,2].map(model=>{
      const images=palettes.map(color=>{
        gl.uniform4fv(gl.getUniformLocation(staticProgram,"u_colors[0]"),color?[...color,1]:[0,0,0,0]);
        gl.uniform4f(gl.getUniformLocation(staticProgram,"u_secondary[0]"),.2,.6,.8,model);
        return draw(model);
      });
      let changed=0;
      for(let i=0;i<images[1].length;i+=4)
        if(images[1][i+3]===255 && images[2][i+3]===255 &&
           images[1].slice(i,i+3).some((v,c)=>Math.abs(v-images[2][i+c])>3)) changed++;
      return {model,visible:images.every(visible),changed};
    });
    const haloColours=[];
    gl.uniform4f(gl.getUniformLocation(staticProgram,"u_stages[0]"),0,0,0,1);
    gl.uniform1f(gl.getUniformLocation(staticProgram,"u_reactive"),1);
    for(const level of [0,.25,1]) {
      const colours=[];
      for(const rgb of [[242,173,109],[119,184,214],[155,141,224],[250,44,0]]) {
        gl.uniform4fv(gl.getUniformLocation(staticProgram,"u_colors[0]"),[...rgb.map(v=>v/255),1]);
        gl.uniform4f(gl.getUniformLocation(staticProgram,"u_music[0]"),0,level,level,level);
        const pixels=draw(4),mean=[0,0,0];
        let count=0;
        for(let i=0;i<pixels.length;i+=4) if(pixels[i+3]===255) {
          count++;
          for(let c=0;c<3;c++) mean[c]+=pixels[i+c];
        }
        colours.push({input:rgb,mean:mean.map(v=>Math.round(v/Math.max(1,count))),count});
      }
      haloColours.push({level,colours});
    }
    return {
      allMeshesVisible:meshes.every(Boolean),
      seatedMoves:moves(0),dancerMoves:moves(2),walkerMoves:moves(3),
      chairSitterMoves:moves(4),
      actorTurns:a.some((v,i)=>v!==b[i]),
      actorDepth:!visible(draw(10,2,0,.001)),
      stageDepth:!visible(draw(0,2,0,.001)),
      truckDepth:!visible(draw(6,2,0,.001)),
      allStylePalettesVisible:paletteStyles.every(p=>p.visible),
      sailPaletteTint:paletteStyles[0].changed>40,
      portalPaletteRim:paletteStyles[1].changed>20,
      totemPaletteCrowns:paletteStyles[2].changed>4,
      paletteDiagnostics:paletteStyles,
      haloRecoloursAtPeak:haloColours.at(-1).colours[0].mean.some((v,c)=>Math.abs(v-haloColours.at(-1).colours[1].mean[c])>15),
      haloKeepsColour:haloColours.every(sample=>sample.colours.every(({mean,count})=>count>0 && Math.max(...mean)-Math.min(...mean)>=16)),
      haloMusicBrightness:haloColours[0].colours.every(({mean},i)=>
        haloColours.at(-1).colours[i].mean.reduce((sum,v,c)=>sum+v-mean[c],0)>60),
      haloDiagnostics:JSON.stringify(haloColours),
      noGlErrors:gl.getError()===0,
    };
  } finally {
    programs.forEach((p,j)=>{
      gl.useProgram(p);
      names.forEach((name,i)=>{
        const value=uniforms[j][i],loc=gl.getUniformLocation(p,name);
        if(value===null) return;
        if(name==="u_model" || name==="u_stageCount") gl.uniform1i(loc,value);
        else if(typeof value==="number") gl.uniform1f(loc,value);
        else if(value.length===3) gl.uniform3fv(loc,value);
        else if(value.length===4) gl.uniform4fv(loc,value);
        else gl.uniform2fv(loc,value);
      });
    });
    gl.clearColor(...saved.color); gl.clearDepth(saved.depth);
    gl.bindTexture(gl.TEXTURE_2D,binding); gl.activeTexture(saved.active);
    gl.bindFramebuffer(gl.FRAMEBUFFER,saved.fbo); gl.bindRenderbuffer(gl.RENDERBUFFER,saved.renderbuffer);
    gl.bindVertexArray(saved.vao); gl.bindBuffer(gl.ARRAY_BUFFER,saved.array);
    gl.viewport(...saved.viewport); gl.useProgram(saved.program);
    gl.deleteFramebuffer(fbo); gl.deleteRenderbuffer(depth); gl.deleteTexture(texture);
    gl.deleteVertexArray(vao); gl.deleteBuffer(instance);
    window.__replayFrame();
  }
}
