// Minimal WebGPU renderer: sky, flat-shaded solid meshes, animated water. No libraries, no textures.
// Everything uses one vertex format (pos, normal, colour) and one dynamic-offset uniform per object, so draw calls stay few.
import { mul, perspective, lookAt, model } from './math.js';
import { waterMesh } from '../gen/mesh.js';
import { PAL, SOFT, MID } from './palette.js';
import { waterPost, wakeShader, CAUSTICS, RIPPLES } from './water.js';
import { MAX_SPRAY, SPRAY_FLOATS, RIPPLE_SPAN } from '../spray.js';
import { MAX_WAKE, WAKE_FLOATS } from '../wake.js';

const MAXOBJ = 384, STRIDE = 256, MAX_PIXELS = 1.1e6;
const WGSL = /*wgsl*/`
struct G{vp:mat4x4f,cam:vec4f,right:vec4f,up:vec4f,fwd:vec4f,sun:vec4f,fogC:vec4f,deepC:vec4f,shalC:vec4f,calm:array<vec4f,8>,dn:vec4f}; // dn: night, dusk (day and night)
struct O{m:mat4x4f,tint:vec4f};
@group(0)@binding(0) var<uniform> g:G;
@group(1)@binding(0) var<uniform> o:O;
// keep in sync with wave() in rules/sea.js
fn calmAt(p:vec2f)->f32{var c=1.;for(var i=0;i<8;i++){let z=g.calm[i];if(z.z>0.){c=min(c,smoothstep(z.z,z.z*2.1,length(p-z.xy)));}}return c;}
fn swell(p:vec2f,t:f32)->f32{return 3.*(.6*sin(p.x*.057+p.y*.026+t*.55)+.35*sin(p.x*-.038+p.y*.07+t*.78)+.18*sin(p.x*.085+p.y*-.06+t*1.05));}
fn rise(p:vec2f)->f32{return (1.+g.sun.w)*calmAt(p);}
fn wave(p:vec2f,t:f32)->f32{return rise(p)*swell(p,t);}
fn wv(p:vec2f,t:f32,dist:f32)->vec3f{var r=vec3f(0.);for(var i=0;i<5;i++){let fi=f32(i);let a=.7+fi*1.9;let d=vec2f(cos(a),sin(a));let lam=90./pow(2.,fi*.95);let k=6.2832/lam;let amp=.8*pow(.58,fi)*(1.-smoothstep(lam*3.,lam*10.,dist));let ph=dot(p,d)*k+t*sqrt(k*9.8)*.7+fi*1.7;r+=vec3f(amp*sin(ph),amp*k*cos(ph)*d.x,amp*k*cos(ph)*d.y);}return r;}
fn h21(p:vec2f)->f32{return fract(sin(dot(p,vec2f(127.1,311.7)))*43758.5453);}
fn vn(p:vec2f)->f32{let i=floor(p);let f=fract(p);let u=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2f(1.,0.)),u.x),mix(h21(i+vec2f(0.,1.)),h21(i+vec2f(1.,1.)),u.x),u.y);}
fn fbm2(p:vec2f)->f32{return .5*vn(p)+.25*vn(p*2.03)+.125*vn(p*4.1)+.0625*vn(p*8.3);}
fn skyCol(rd:vec3f,st:f32)->vec3f{ // st: draw stars (not in the sea's reflection, where waves would make them sparkle)
  let h=clamp(rd.y,0.,1.);
  let nt=g.dn.x;var c=mix(g.fogC.rgb,mix(mix(vec3f(.25,.5,.9),vec3f(.3,.42,.62),g.fwd.w),vec3f(.04,.06,.16),nt),pow(h,.5));
  let sd=max(dot(rd,normalize(g.sun.xyz)),0.);
  c+=mix(vec3f(1.,.85,.6),vec3f(.75,.8,.9),nt)*(pow(sd,600.)*3.+pow(sd,12.)*.25*(1.-nt*.8));
  if(nt*st>0.&&rd.y>.04){let sq=rd.xz/(rd.y+.3)*70.;c=mix(c,vec3f(.95,.95,1.),step(.996,h21(floor(sq)))*nt*(1.-g.deepC.w));} // stars, fixed to the sky
  if(g.shalC.w>0.&&rd.y>.08){let q=rd.xz/(rd.y+.35);let w=q.y*.7+.5*sin(q.x*.55)+.22*sin(q.x*1.6+1.);let b=abs(fract(w*.45)-.5);let m=step(.45,vn(q*.35+vec2f(3.,1.)))*step(rd.y,.7);
    c=mix(c,mix(vec3f(.62,.4,.85),vec3f(.3,.95,.62),step(b,.06)),step(b,.1)*m*g.shalC.w);}
  if(rd.y>.01){let q=rd.xz/(rd.y+.2)*1.3+vec2f(0.,0.);let n=.6*vn(q*1.6)+.4*vn(q*3.3);let cl=step(.58,n)*step(.03,rd.y);
    c=mix(c,vec3f(1.,.98,.95)*(.78+.22*sd)*mix(1.,.72,g.fwd.w)*mix(vec3f(1.),vec3f(.2,.24,.4),nt),cl*.9);}
  let o=g.deepC.w;c=mix(c,g.fogC.rgb*(.88+.24*vn(rd.xz/(abs(rd.y)+.25)*2.)),clamp(o*.95,0.,.97));
  return c;}
fn fogMix(c:vec3f,w:vec3f)->vec3f{if(g.dn.z>.5){return c;}let d=length(w-g.cam.xyz);let f=clamp(1.-exp(-d*g.fogC.w),0.,1.);return mix(c,g.fogC.rgb,floor(f*8.+.5)/8.);} // under water the post pass does the haze, smoothly
struct VO{@builtin(position)p:vec4f,@location(0)w:vec3f,@location(1)n:vec3f,@location(2)c:vec3f,@location(3)d:f32,@location(4)gl:f32};
@vertex fn vs(@location(0)p:vec3f,@location(1)n:vec3f,@location(2)c:vec3f)->VO{
  var v:VO;let w=o.m*vec4f(p,1.);v.w=w.xyz;v.n=normalize((o.m*vec4f(n,0.)).xyz);v.gl=step(1.5,c.r);v.c=(c-2.*v.gl)*o.tint.rgb;v.d=o.tint.w; /* a colour above 1.5 marks glass and lamps: they glow at night */v.p=g.vp*w;return v;}
@fragment fn fs(v:VO)->@location(0)vec4f{
  var n=normalize(v.n);let vd=normalize(g.cam.xyz-v.w);if(dot(n,vd)<0.){n=-n;}
  let d=max(dot(n,normalize(g.sun.xyz)),0.);
  let dB=floor(d*3.+.5)/3.;let hB=floor((n.y*.5+.5)*3.+.5)/3.;
  let nt=g.dn.x;var col=v.c*(mix(.45,.7,hB)*mix(vec3f(.68,.72,.85),vec3f(.26,.3,.48),nt)+dB*mix(mix(vec3f(1.,.92,.78),vec3f(1.,.66,.42),g.dn.y),vec3f(.24,.3,.46),nt)*.9);
  col=mix(col,vec3f(1.,.82,.42),v.gl*nt);
  return vec4f(fogMix(col,v.w),select(1.,.5,v.d>1.5));}
struct SO{@builtin(position)p:vec4f,@location(0)uv:vec2f};
@vertex fn vsSky(@builtin(vertex_index)i:u32)->SO{
  let x=f32((i<<1u)&2u);let y=f32(i&2u);var s:SO;s.p=vec4f(x*2.-1.,y*2.-1.,1.,1.);s.uv=vec2f(x*2.-1.,y*2.-1.);return s;}
@fragment fn fsSky(s:SO)->@location(0)vec4f{
  let rd=normalize(g.fwd.xyz+g.right.xyz*s.uv.x*g.cam.w*g.right.w+g.up.xyz*s.uv.y*g.cam.w);
  if(g.dn.z>.5){return vec4f(0.,0.,0.,.125);} // under the surface there is only the water: marked for the post pass
  return vec4f(skyCol(rd,1.),1.);}
struct WO{@builtin(position)p:vec4f,@location(0)w:vec3f};
@vertex fn vsW(@location(0)p:vec3f)->WO{
  var w=o.m*vec4f(p,1.);w.y=wave(w.xz,g.up.w);var v:WO;v.w=w.xyz;v.p=g.vp*w;return v;}
@fragment fn fsW(v:WO)->@location(0)vec4f{return vec4f(0.,0.,0.,.25);} // water: only marked here, painted by the post pass
@group(2)@binding(0) var tA:texture_2d<f32>;
@group(2)@binding(1) var sA:sampler;
struct BI{@location(0)a:vec4f,@location(1)b:vec4f,@location(2)c:vec4f};
struct BO{@builtin(position)p:vec4f,@location(0)w:vec3f,@location(1)uv:vec2f};
@vertex fn vsB(@builtin(vertex_index)vi:u32,i:BI)->BO{
  let cx=f32(vi&1u);let cy=f32((vi>>1u)&1u);var r=vec3f(g.right.x,0.,g.right.z);var sc=abs(i.a.w);if(i.a.w<-500.){r=vec3f(0.,0.,1.);sc=1.;}else if(i.a.w<0.){r=vec3f(1.,0.,0.);}
  let w=i.a.xyz+r*(mix(i.b.x,i.b.y,cx)*sc)+vec3f(0.,mix(i.b.w,i.b.z,cy)*sc,0.);
  var o2:BO;o2.w=w;o2.p=g.vp*vec4f(w,1.);o2.uv=vec2f(mix(i.c.x,i.c.z,cx),mix(i.c.w,i.c.y,cy));return o2;}
@fragment fn fsB(v:BO)->@location(0)vec4f{let t=textureSampleLevel(tA,sA,v.uv,0.);if(t.a<.5){discard;}let lit=select(mix(mix(vec3f(1.),vec3f(1.,.86,.72),g.dn.y),vec3f(.4,.44,.66),g.dn.x),vec3f(1.),t.a<.9)*select(vec3f(1.),vec3f(.6,.88,1.),g.dn.z>.5);return vec4f(fogMix(t.rgb*lit,v.w),1.);} // partly clear pixels (lamp flames) glow at night
`;

export async function createRenderer(canvas) {
  if (!navigator.gpu) throw new Error('This game needs WebGPU. Use a current Chrome or Edge on a desktop computer.');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter) throw new Error('No WebGPU graphics adapter was found.');
  const device = await adapter.requestDevice(), Q = device.queue, ctx = canvas.getContext('webgpu'), FMT = navigator.gpu.getPreferredCanvasFormat();
  ctx.configure({ device, format: FMT, alphaMode: 'opaque' });
  let lost = null; device.lost.then((i) => { lost = i.message || 'GPU device lost'; });
  const BU = GPUBufferUsage, mod = device.createShaderModule({ code: WGSL }), SF = 'rgba8unorm'; // SF: the low-res scene target
  const gBuf = device.createBuffer({ size: 512, usage: BU.UNIFORM | BU.COPY_DST }), oBuf = device.createBuffer({ size: MAXOBJ * STRIDE, usage: BU.UNIFORM | BU.COPY_DST });
  const bgl0 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }] });
  const bgl1 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: 80 } }] });
  const bg0 = device.createBindGroup({ layout: bgl0, entries: [{ binding: 0, resource: { buffer: gBuf } }] });
  const bg1 = device.createBindGroup({ layout: bgl1, entries: [{ binding: 0, resource: { buffer: oBuf, size: 80 } }] });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [bgl0, bgl1] });
  const vbl = { arrayStride: 36, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }, { shaderLocation: 1, offset: 12, format: 'float32x3' }, { shaderLocation: 2, offset: 24, format: 'float32x3' }] };
  const depth = (write, cmp) => ({ format: 'depth24plus', depthWriteEnabled: write, depthCompare: cmp });
  const pSky = device.createRenderPipeline({ layout, vertex: { module: mod, entryPoint: 'vsSky' }, fragment: { module: mod, entryPoint: 'fsSky', targets: [{ format: SF }] }, depthStencil: depth(false, 'less-equal') });
  const pSolid = device.createRenderPipeline({ layout, vertex: { module: mod, entryPoint: 'vs', buffers: [vbl] }, fragment: { module: mod, entryPoint: 'fs', targets: [{ format: SF }] }, primitive: { cullMode: 'none' }, depthStencil: depth(true, 'less') });
  const pWater = device.createRenderPipeline({ layout, vertex: { module: mod, entryPoint: 'vsW', buffers: [vbl] }, fragment: { module: mod, entryPoint: 'fsW', targets: [{ format: SF }] }, primitive: { cullMode: 'none' }, depthStencil: depth(true, 'less') });

  const hexv = (h) => { const n = parseInt(h.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1]; };
  const palData = new Float32Array((PAL.length + 1) * 4 + 4); PAL.forEach((h, i) => palData.set(hexv(h), i * 4));
  const pBuf = device.createBuffer({ size: palData.byteLength, usage: BU.UNIFORM | BU.COPY_DST });
  const mPost = device.createShaderModule({ code: waterPost(WGSL.slice(0, WGSL.indexOf('struct VO{')).replace('@group(1)@binding(0) var<uniform> o:O;', ''), PAL.length) });
  const pPost = device.createRenderPipeline({ layout: 'auto', vertex: { module: mPost, entryPoint: 'vsP' }, fragment: { module: mPost, entryPoint: 'fsP', targets: [{ format: FMT }] } });
  // ship wakes: a see-through ribbon drawn over the finished picture
  const mWake = device.createShaderModule({ code: wakeShader(WGSL.slice(0, WGSL.indexOf('struct VO{')).replace('@group(1)@binding(0) var<uniform> o:O;', ''), PAL.length) });
  const over = { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' };
  const pWake = device.createRenderPipeline({ layout: 'auto', vertex: { module: mWake, entryPoint: 'vsK', buffers: [{ arrayStride: WAKE_FLOATS * 4, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }, { shaderLocation: 1, offset: 8, format: 'float32x4' }] }] }, fragment: { module: mWake, entryPoint: 'fsK', targets: [{ format: FMT, blend: { color: over, alpha: over } }] } });
  const wakeBuf = device.createBuffer({ size: MAX_WAKE * WAKE_FLOATS * 4, usage: BU.VERTEX | BU.COPY_DST });
  const wakeBG0 = device.createBindGroup({ layout: pWake.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: gBuf } }] });
  let wakeBG1 = null, sprayBG1 = null;
  const pSpray = device.createRenderPipeline({ layout: 'auto', primitive: { topology: 'triangle-strip' }, vertex: { module: mWake, entryPoint: 'vsD', buffers: [{ arrayStride: SPRAY_FLOATS * 4, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32' }] }] }, fragment: { module: mWake, entryPoint: 'fsD', targets: [{ format: FMT, blend: { color: over, alpha: over } }] } });
  const sprayBuf = device.createBuffer({ size: MAX_SPRAY * SPRAY_FLOATS * 4, usage: BU.VERTEX | BU.COPY_DST });
  const sprayBG0 = device.createBindGroup({ layout: pSpray.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: gBuf } }] });
  // ripples: two textures taking turns, and a third the picture reads
  const RN = 256, TEXEL = RIPPLE_SPAN / RN, TU = GPUTextureUsage;
  const rTex = [0, 1].map(() => device.createTexture({ size: [RN, RN], format: 'rgba16float', usage: TU.STORAGE_BINDING | TU.TEXTURE_BINDING | TU.COPY_SRC }));
  const rShown = device.createTexture({ size: [RN, RN], format: 'rgba16float', usage: TU.TEXTURE_BINDING | TU.COPY_DST });
  const pRipple = device.createComputePipeline({ layout: 'auto', compute: { module: device.createShaderModule({ code: RIPPLES }), entryPoint: 'main' } });
  const rData = new ArrayBuffer(16 + 48 * 16), rF = new Float32Array(rData), rI = new Int32Array(rData), rBuf = device.createBuffer({ size: rData.byteLength, usage: BU.UNIFORM | BU.COPY_DST });
  const rBG = [0, 1].map((i) => device.createBindGroup({ layout: pRipple.getBindGroupLayout(0), entries: [{ binding: 0, resource: rTex[i].createView() }, { binding: 1, resource: rTex[1 - i].createView() }, { binding: 2, resource: { buffer: rBuf } }] }));
  let rCur = 0, rCell = null;
  // step the sea's ripples toward now, the window moving with its centre in whole texels
  const ripple = (enc, d) => {
    const cell = [Math.round(d.x / TEXEL) - RN / 2, Math.round(d.z / TEXEL) - RN / 2];
    if (!d.dt) return; // paused: the ripples hold still
    rF[0] = Math.min(d.dt, 1 / 40); // one step every frame, so no drop is ever missed
    rI[1] = d.n; rI[2] = rCell ? cell[0] - rCell[0] : RN * 2; rI[3] = rCell ? cell[1] - rCell[1] : RN * 2; rCell = cell;
    for (let i = 0; i < d.n; i++) rF.set([d.data[i * 4] / TEXEL - cell[0], d.data[i * 4 + 1] / TEXEL - cell[1], d.data[i * 4 + 2] / TEXEL, d.data[i * 4 + 3]], 4 + i * 4);
    Q.writeBuffer(rBuf, 0, rData);
    const cp = enc.beginComputePass(); cp.setPipeline(pRipple); cp.setBindGroup(0, rBG[rCur]); cp.dispatchWorkgroups(RN / 8, RN / 8); cp.end(); rCur ^= 1;
    enc.copyTextureToTexture({ texture: rTex[rCur] }, { texture: rShown }, [RN, RN]);
  };
  // the light the waves throw on the sea floor: a seamless tile, worked out only while a diver is down
  const mCaust = device.createShaderModule({ code: CAUSTICS }), CN = 256, CG = 128;
  const caustTex = device.createTexture({ size: [CN, CN], format: 'r16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
  const add = { srcFactor: 'one', dstFactor: 'one' };
  const pCaust = device.createRenderPipeline({ layout: 'auto', vertex: { module: mCaust, entryPoint: 'vsC' }, fragment: { module: mCaust, entryPoint: 'fsC', targets: [{ format: 'r16float', blend: { color: add, alpha: add } }] } });
  const cBuf = device.createBuffer({ size: 16, usage: BU.UNIFORM | BU.COPY_DST });
  const caustBG = device.createBindGroup({ layout: pCaust.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: cBuf } }] });
  const idx = new Uint32Array(CG * CG * 6);
  for (let j = 0, k = 0; j < CG; j++) for (let i = 0; i < CG; i++, k += 6) { const v = j * (CG + 1) + i; idx.set([v, v + 1, v + CG + 2, v, v + CG + 2, v + CG + 1], k); }
  const caustIdx = device.createBuffer({ size: idx.byteLength, usage: BU.INDEX | BU.COPY_DST }); Q.writeBuffer(caustIdx, 0, idx);
  const caustSamp = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'repeat', addressModeV: 'repeat' });
  const waterBG = device.createBindGroup({ layout: pPost.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer: gBuf } }] });
  // nearest palette colour for every 4-level step of red, green and blue (64 x 64 x 64), worked out once
  const LN = 64, NP = PAL.length, lut = new Uint8Array(LN * LN * LN * 4), rgb = PAL.map((h) => hexv(h).map((v) => v * 255));
  const red = new Float32Array(LN * NP), rest = new Float32Array(NP); // red's share of every distance is worked out up front
  for (let r = 0; r < LN; r++) for (let j = 0; j < NP; j++) red[r * NP + j] = 3 * (r * 4 + 1.5 - rgb[j][0]) ** 2;
  for (let b = 0, o = 0; b < LN; b++) for (let g = 0; g < LN; g++) {
    for (let j = 1; j < NP; j++) rest[j] = 4 * (g * 4 + 1.5 - rgb[j][1]) ** 2 + 2 * (b * 4 + 1.5 - rgb[j][2]) ** 2;
    for (let r = 0; r < LN; r++, o += 4) {
      let best = 1, bd = 1e9; for (let j = 1, k = r * NP + 1; j < NP; j++, k++) { const e = rest[j] + red[k]; if (e < bd) { bd = e; best = j; } }
      lut[o] = rgb[best][0]; lut[o + 1] = rgb[best][1]; lut[o + 2] = rgb[best][2]; lut[o + 3] = 255;
    }
  }
  const lutTex = device.createTexture({ size: [LN, LN, LN], dimension: '3d', format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
  Q.writeTexture({ texture: lutTex }, lut, { bytesPerRow: LN * 4, rowsPerImage: LN }, [LN, LN, LN]);
  let sceneTex = null, postBG = null;
  // ---- billboard sprites: one atlas texture (shelf-packed), one instanced quad pipeline
  const AT = 2048, atlas = device.createTexture({ size: [AT, AT], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
  const bglA = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} }] });
  const atlasBG = device.createBindGroup({ layout: bglA, entries: [{ binding: 0, resource: atlas.createView() }, { binding: 1, resource: device.createSampler({ magFilter: 'nearest', minFilter: 'nearest' }) }] });
  const MAXBB = 8000, bbBuf = device.createBuffer({ size: MAXBB * 48, usage: BU.VERTEX | BU.COPY_DST });
  const pBB = device.createRenderPipeline({ layout: device.createPipelineLayout({ bindGroupLayouts: [bgl0, bgl1, bglA] }),
    vertex: { module: mod, entryPoint: 'vsB', buffers: [{ arrayStride: 48, stepMode: 'instance', attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x4' }, { shaderLocation: 1, offset: 16, format: 'float32x4' }, { shaderLocation: 2, offset: 32, format: 'float32x4' }] }] },
    fragment: { module: mod, entryPoint: 'fsB', targets: [{ format: SF }] }, primitive: { topology: 'triangle-strip', cullMode: 'none' }, depthStencil: depth(true, 'less') });
  let ax = 0, ay = 0, rowH = 0, atlasEpoch = 0;
  function addSprite(canvas) { // returns uv rect {u0,v0,u1,v1}; when the atlas is full it starts over (atlasEpoch changes, so callers re-bake)
    const w = canvas.width, h = canvas.height;
    if (ax + w > AT) { ax = 0; ay += rowH + 1; rowH = 0; }
    if (ay + h > AT) { ax = ay = rowH = 0; atlasEpoch++; }
    Q.copyExternalImageToTexture({ source: canvas }, { texture: atlas, origin: [ax, ay] }, [w, h]);
    const uv = { u0: ax / AT, v0: ay / AT, u1: (ax + w) / AT, v1: (ay + h) / AT }; ax += w + 1; rowH = Math.max(rowH, h); return uv;
  }
  const upload = (mesh) => {
    const d = mesh.data(), b = device.createBuffer({ size: Math.max(16, d.byteLength), usage: BU.VERTEX | BU.COPY_DST }); Q.writeBuffer(b, 0, d);
    return { buf: b, count: mesh.count };
  };
  const water = upload(waterMesh(200));
  let W = 0, H = 0, depthTex = null;
  const G = new Float32Array(84), objs = new Float32Array(MAXOBJ * 64);
  const resize = (w, h) => {
    w = Math.max(1, w | 0); h = Math.max(1, h | 0);
    // the screen picture: the display's size, capped so wide and high-DPI screens are not paid for pixel by pixel
    const cw = canvas.clientWidth || innerWidth, ch = canvas.clientHeight || innerHeight, k = Math.max(h / ch, Math.min(devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (cw * ch))));
    const sw = Math.round(cw * k), sh = Math.round(ch * k); if (canvas.width !== sw || canvas.height !== sh) { canvas.width = sw; canvas.height = sh; }
    if (w === W && h === H) return;
    wakeBG1 = null; sprayBG1 = null;
    W = w; H = h; depthTex?.destroy(); sceneTex?.destroy();
    depthTex = device.createTexture({ size: [W, H], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    sceneTex = device.createTexture({ size: [W, H], format: SF, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
    postBG = device.createBindGroup({ layout: pPost.getBindGroupLayout(1), entries: [{ binding: 6, resource: rShown.createView() }, { binding: 4, resource: caustTex.createView() }, { binding: 5, resource: caustSamp }, { binding: 0, resource: { buffer: pBuf } }, { binding: 1, resource: sceneTex.createView() }, { binding: 2, resource: depthTex.createView({ aspect: 'depth-only' }) }, { binding: 3, resource: lutTex.createView() }] });
  };
  // frame: { cam:{x,y,z,yaw,pitch,fov}, t, far, extent, pal:{fog,density,deep,shal,cold}, objects:[{m, mat, tint}] }
  function draw(f) {
    if (lost || !depthTex) return;
    const c = f.cam, cp = Math.cos(c.pitch), fx = cp * Math.cos(c.yaw), fy = Math.sin(c.pitch), fz = cp * Math.sin(c.yaw);
    let sx = -fz, sz = fx; const sl = Math.hypot(sx, sz) || 1; sx /= sl; sz /= sl;
    const ux = -fy * 0 + (0 * fz - sz * fy), uy = sz * fx - sx * fz, uz = sx * fy - 0 * fx; // up = right x forward
    const vp = mul(perspective(c.fov, W / H, 0.1, f.far), lookAt(c.x, c.y, c.z, c.x + fx, c.y + fy, c.z + fz));
    G.set(vp, 0);
    G.set([c.x, c.y, c.z, Math.tan(c.fov / 2), sx, 0, sz, W / H, ux, uy, uz, f.t, fx, fy, fz, f.pal.cold, ...(f.sun || [0.45, 0.8, 0.3]), (f.pal.rough || 1) - 1, ...f.pal.fog, f.pal.density, ...f.pal.deep, f.pal.over || 0, ...f.pal.shal, f.pal.aurora || 0], 16);
    for (let i = 0; i < 8; i++) { const z = f.calm?.[i]; G.set(z ? [z[0], z[1], z[2], 0] : [0, 0, 0, 0], 48 + i * 4); }
    G[80] = f.night || 0; G[81] = f.dusk || 0; G[82] = f.under ? 1 : 0;
    if (f.ripples) { G[51] = Math.round(f.ripples.x / TEXEL - RN / 2) * TEXEL; G[55] = Math.round(f.ripples.z / TEXEL - RN / 2) * TEXEL; }
    Q.writeBuffer(gBuf, 0, G, 0, 84);
    const ext = f.extent, cell = 1.5, // the water grid follows the camera in small steps (its cells under the ship are a couple of units)
      wm = model(Math.round(c.x / cell) * cell, 0, Math.round(c.z / cell) * cell, 0, 0, 0, ext);
    const list = f.objects, n = Math.min(list.length, MAXOBJ - 1);
    for (let i = 0; i < n; i++) { objs.set(list[i].mat, i * 64); objs.set([...list[i].tint, list[i].detail || 0], i * 64 + 16); }
    objs.set(wm, n * 64); objs.set([1, 1, 1, 1], n * 64 + 16);
    Q.writeBuffer(oBuf, 0, objs, 0, (n + 1) * 64);
    const enc = device.createCommandEncoder(), fogC = f.pal.fog;
    if (f.ripples) ripple(enc, f.ripples);
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: sceneTex.createView(), clearValue: { r: fogC[0], g: fogC[1], b: fogC[2], a: 1 }, loadOp: 'clear', storeOp: 'store' }],
      depthStencilAttachment: { view: depthTex.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' } });
    pass.setBindGroup(0, bg0);
    pass.setPipeline(pSolid);
    for (let i = 0; i < n; i++) { pass.setBindGroup(1, bg1, [i * STRIDE]); pass.setVertexBuffer(0, list[i].m.buf); pass.draw(list[i].m.count); }
    if (f.bb && f.bb.n) { Q.writeBuffer(bbBuf, 0, f.bb.data, 0, Math.min(f.bb.n, MAXBB) * 12); pass.setPipeline(pBB); pass.setBindGroup(1, bg1, [0]); pass.setBindGroup(2, atlasBG); pass.setVertexBuffer(0, bbBuf); pass.draw(4, Math.min(f.bb.n, MAXBB)); }
    pass.setPipeline(pWater); pass.setBindGroup(1, bg1, [n * STRIDE]); pass.setVertexBuffer(0, water.buf); pass.draw(water.count);
    pass.setPipeline(pSky); pass.setBindGroup(1, bg1, [0]); pass.draw(3); // last: it only fills what is still empty
    pass.end();
    const pb = (PAL.length + 1) * 4; palData[pb - 4 + 1] = canvas.width; palData[pb - 4 + 2] = canvas.height; palData[PAL.length * 4] = f.under ? 24 : 110; palData[pb] = SOFT ? 1 : MID ? 2 : 0; palData[pb + 1] = 0.22; palData[pb + 2] = 0.4; palData[pb + 3] = f.far; Q.writeBuffer(pBuf, 0, palData); // dither strength, outline sensitivity, near, far
    if (f.under) { Q.writeBuffer(cBuf, 0, new Float32Array([f.t, 0, 0, 0])); const pc = enc.beginRenderPass({ colorAttachments: [{ view: caustTex.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 0 } }] }); pc.setPipeline(pCaust); pc.setBindGroup(0, caustBG); pc.setIndexBuffer(caustIdx, 'uint32'); pc.drawIndexed(idx.length, 9); pc.end(); }
    const p2 = enc.beginRenderPass({ colorAttachments: [{ view: ctx.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }] });
    p2.setPipeline(pPost); p2.setBindGroup(0, waterBG); p2.setBindGroup(1, postBG); p2.draw(3);
    if (!f.under && f.wake?.n) { wakeBG1 ||= device.createBindGroup({ layout: pWake.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: pBuf } }, { binding: 1, resource: sceneTex.createView() }] }); Q.writeBuffer(wakeBuf, 0, f.wake.data, 0, f.wake.n * WAKE_FLOATS); p2.setPipeline(pWake); p2.setBindGroup(0, wakeBG0); p2.setBindGroup(1, wakeBG1); p2.setVertexBuffer(0, wakeBuf); p2.draw(f.wake.n); }
    if (!f.under && f.spray?.n) { sprayBG1 ||= device.createBindGroup({ layout: pSpray.getBindGroupLayout(1), entries: [{ binding: 0, resource: { buffer: pBuf } }, { binding: 2, resource: depthTex.createView({ aspect: 'depth-only' }) }] }); Q.writeBuffer(sprayBuf, 0, f.spray.data, 0, f.spray.n * SPRAY_FLOATS); p2.setPipeline(pSpray); p2.setBindGroup(0, sprayBG0); p2.setBindGroup(1, sprayBG1); p2.setVertexBuffer(0, sprayBuf); p2.draw(4, f.spray.n); }
    p2.end();
    Q.submit([enc.finish()]);
  }
  return { addSprite, get atlasEpoch() { return atlasEpoch; }, resize, upload, update: (m, data) => Q.writeBuffer(m.buf, 0, data), free: (m) => m.buf.destroy(), draw, get lost() { return lost; }, device };
}
