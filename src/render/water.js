// The water, painted smooth at screen resolution over the pixel-art picture: the scene pass only marks where water is (alpha .25) and,
// under the surface, where nothing but water is (alpha .125). Colours are worked out in linear light and tone mapped.
// Also the tile of light the waves throw onto whatever lies under them.

// the fine waves that shape the surface's shading (the big swell the ship rides is the game's own, see wave() in gpu.js)
const WAVES = (() => {
  let seed = 7;
  const R = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return Array.from({ length: 12 }, (_, i) => { const len = 24 * 0.74 ** i + 0.25, dir = 0.7 + (R() - 0.5) * (0.7 + i * 0.16), k = (2 * Math.PI) / len, amp = len * 0.0042 * (0.75 + R() * 0.5) * (i < 2 ? 0.7 : 1); return [Math.cos(dir), Math.sin(dir), k, amp, Math.sqrt(9.81 * k), R() * 6.28]; });
})();
const f = (v) => v.toFixed(5);

export const wakeShader = (common, NP) => common + `struct PU{pal:array<vec4f,${NP + 1}>,prm:vec4f};\n` + WAKE.replaceAll('${NP}', String(NP));

export const waterPost = (common, NP) => common + /* wgsl */`
struct PU{pal:array<vec4f,${NP + 1}>,prm:vec4f}; // the spare last colour: outline reach, screen width, screen height
@group(1)@binding(0) var<uniform> pu:PU;
@group(1)@binding(1) var tC:texture_2d<f32>;
@group(1)@binding(2) var tD:texture_depth_2d;
@group(1)@binding(3) var tL:texture_3d<f32>;
@group(1)@binding(4) var tK:texture_2d<f32>;
@group(1)@binding(5) var sK:sampler;
@group(1)@binding(6) var tR:texture_2d<f32>;
const KVIEW=vec3f(.075,.03,.025);const KDOWN=vec3f(.1,.022,.015);const IOR=1.333;const TILE=7.;
fn lin(c:vec3f)->vec3f{return pow(max(c,vec3f(0.)),vec3f(2.2));}
fn tone(x:vec3f)->vec3f{return pow(clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),vec3f(0.),vec3f(1.)),vec3f(1./2.2));}
fn day()->f32{return (1.-.85*g.dn.x)*(1.-.35*g.deepC.w);}
// the sea's own colour: each world's blues, as they are at this hour and in this weather
fn body()->vec3f{return lin(g.deepC.rgb)*.5+lin(g.shalC.rgb)*.36;}
fn downLight(d:f32)->vec3f{return exp(-KDOWN*max(d,0.));}
fn refrSun()->vec3f{return refract(-normalize(g.sun.xyz),vec3f(0.,1.,0.),1./IOR);}
// an endless path of water seen along rd
fn waterCol(rd:vec3f)->vec3f{
  let d=max(max(-g.cam.y,0.)-rd.y*9.,0.);var c=body()*downLight(d)*(1.+.9*max(rd.y,0.)-.45*max(-rd.y,0.))*1.5;
  let s=max(dot(rd,-refrSun()),0.);return c+vec3f(.05,.2,.24)*pow(s,6.)*downLight(d)*.7*day();}
// the slope of the surface at p, fine waves fading out with distance
fn slope(p:vec2f,dist:f32)->vec2f{
  var s=vec2f(0.);let T=g.up.w;
  ${WAVES.slice(0, 9).map((w) => `if(dist<${f(1047 / w[2])}){s+=vec2f(${f(w[0] * w[3] * w[2])},${f(w[1] * w[3] * w[2])})*(cos(dot(vec2f(${f(w[0])},${f(w[1])}),p)*${f(w[2])}-${f(w[4])}*T+${f(w[5])})*min(1047./(dist*${f(w[2])})-.5,1.));}`).join('\n  ')}
  s*=1.+g.sun.w*.8;
  if(dist<60.){let q=p*1.7+vec2f(T*.5,T*.31);let o=vn(q);s+=vec2f(vn(q+vec2f(.2,0.))-o,vn(q+vec2f(0.,.2))-o)*.4*(1.-dist/60.);}
  let ru=(p-vec2f(g.calm[0].w,g.calm[1].w))/128.; // the ripples, where the window covers
  if(all(ru>vec2f(.01))&&all(ru<vec2f(.99))){let e=1./256.;s+=vec2f(textureSampleLevel(tR,sK,ru+vec2f(e,0.),0.).x-textureSampleLevel(tR,sK,ru-vec2f(e,0.),0.).x,textureSampleLevel(tR,sK,ru+vec2f(0.,e),0.).x-textureSampleLevel(tR,sK,ru-vec2f(0.,e),0.).x)*5.;}
  return s;}
// the surface from above: the deep showing through, the sky mirrored by Fresnel, the sun's glitter, foam on the crests
fn seaAbove(rd:vec3f,dist:f32,haze:vec3f)->vec3f{
  let p=g.cam.xyz+rd*dist;let cm=rise(p.xz);let T=g.up.w;
  let sw=cm*vec2f(swell(p.xz+vec2f(3.,0.),T)-swell(p.xz-vec2f(3.,0.),T),swell(p.xz+vec2f(0.,3.),T)-swell(p.xz-vec2f(0.,3.),T))/6.;
  let s=slope(p.xz,dist*(1.+.14/max(-rd.y,.007)))+sw*3.; // seen almost edge on, the small waves must go sooner or they sparkle
  var n=normalize(vec3f(-s.x,1.,-s.y));let v=-rd;
  if(dot(n,v)<.04){n=normalize(n+v*(.04-dot(n,v)));}
  let cosv=max(dot(n,v),0.);let fr=.02+.7*pow(1.-cosv,5.);var r=reflect(rd,n);r.y=abs(r.y);
  let refl=lin(skyCol(r,0.))*vec3f(.5,.62,.74);let sun=normalize(g.sun.xyz);
  let h=normalize(v+sun);let ndh=max(dot(n,h),0.);let al=.006;let dd=ndh*ndh*(al-1.)+1.;
  let spec=mix(vec3f(1.,.95,.86),vec3f(.25,.3,.45),g.dn.x)*2.6*min(al/(3.14159*dd*dd)*.006/max(cosv,.08),60.)*(1.-.9*g.deepC.w);
  let deep=body()*(.4+.6*clamp(dot(n,sun),0.,1.))+lin(g.shalC.rgb)*clamp(cm*swell(p.xz,T)*.09,0.,.18);
  var c=tone(mix(deep,refl,fr)+spec);
  let crest=clamp(.5+cm*swell(p.xz,T)*.15,0.,1.);
  let foam=smoothstep(.93,1.05,crest+(vn(p.xz*.9+T*.2)-.5)*.3)*(1.-smoothstep(90.,260.,dist));
  c=mix(c,vec3f(.94,.97,1.)*(1.-.6*g.dn.x),foam*.7);
  return mix(c,haze,clamp(1.-exp(-dist*g.fogC.w),0.,1.));}
// the surface from below: the sky through Snell's window, a mirror of the deep around it
fn seaBelow(rd:vec3f,dist:f32)->vec3f{
  let p=g.cam.xyz+rd*dist;let s=slope(p.xz,dist);var n=-normalize(vec3f(-s.x,1.,-s.y));let v=-rd;
  var ci=dot(n,v);if(ci<.03){n=normalize(n+v*(.03-ci));ci=.03;}
  let k=1.-IOR*IOR*(1.-ci*ci);var Rf=1.;var through=vec3f(0.);
  if(k>0.){Rf=.02+.98*pow(1.-sqrt(k),5.);through=lin(skyCol(refract(rd,n,IOR),0.))*1.3;}
  let c=mix(through,waterCol(reflect(rd,n)),Rf);let Tr=exp(-KVIEW*dist);
  return c*Tr+waterCol(rd)*(1.-Tr);}
fn tile(p:vec3f,scale:vec2f,off:vec2f,flip:bool)->f32{let s=refrSun();var q=p.xz+s.xz/s.y*(-p.y);if(flip){q=q.yx;}return textureSampleLevel(tK,sK,q/(TILE*scale.x)+off,0.).r;}
// how much brighter or dimmer the waves make the light at p
fn caustic(p:vec3f)->f32{
  let a=tile(p,vec2f(1.),vec2f(0.),false);let b=tile(p,vec2f(1.37),vec2f(.31,.67),true);
  let c=pow(max(min(a,b)*.4+a*.55+b*.12,0.),1.5);let depth=max(-p.y,0.);
  return mix(1.,c*1.1+.08,smoothstep(0.,1.5,depth)*exp(-max(depth-7.,0.)/26.)*day());}
// light shafts: march the view ray and gather the focused sunlight
fn shafts(rd:vec3f,far:f32,px:vec2f)->vec3f{
  var tm=min(far,32.);if(rd.y>0.){tm=min(tm,-g.cam.y/rd.y);}
  let dt=tm/10.;let j=fract(52.98*fract(dot(px,vec2f(.0671,.0058))));var sum=vec3f(0.);
  for(var i=0;i<10;i++){let t=(f32(i)+j)*dt;let p=g.cam.xyz+rd*t;let l=pow(min(tile(p,vec2f(3.1),vec2f(0.),false),tile(p,vec2f(1.9),vec2f(.4,.2),true)),1.6);sum+=l*downLight(-p.y)*exp(-t*.075)*dt;}
  let ct=dot(rd,-refrSun());let ph=.75/pow(1.25-ct,1.5);
  return clamp(vec3f(.3,.85,1.)*sum*ph*.016*day(),vec3f(0.),vec3f(1.));}

@vertex fn vsP(@builtin(vertex_index)i:u32)->@builtin(position) vec4f{let x=f32((i<<1u)&2u);let y=f32(i&2u);return vec4f(x*2.-1.,y*2.-1.,0.,1.);}
fn zl(d:f32)->f32{let n=pu.prm.z;let f=pu.prm.w;return f*n/(f-d*(f-n));}
// where this ray meets the swell, worked out here and not read from the coarse pixel-art depth, so the water has no stair steps
fn seaHit(rd:vec3f,seen:f32)->f32{
  if(abs(rd.y)<.004){return seen;}
  var d=-g.cam.y/rd.y;if(d<0.){return seen;}
  d=min(d,3000.);let flat=d;
  let lift=rise(g.cam.xz+rd.xz*d); // how calm it is there changes slowly: once is enough
  for(var i=0;i<3;i++){let next=(lift*swell(g.cam.xz+rd.xz*d,g.up.w)-g.cam.y)/rd.y;d=mix(d,clamp(next,.3,3000.),.65);}
  d=mix(flat,d,smoothstep(.02,.09,abs(rd.y))); // almost edge on the search cannot settle: a flat sea there, or it sparkles
  return d;}
// the depth of the scene between its coarse texels, where they belong to one surface: for the light that lies on things under water
fn zSmooth(uv:vec2f,sz:vec2i,z0:f32)->f32{
  let q=uv*vec2f(sz)-.5;let b=vec2i(floor(q));let k=fract(q);var z=array<f32,4>();
  for(var i=0;i<4;i++){z[i]=zl(textureLoad(tD,clamp(b+vec2i(i&1,i>>1),vec2i(0),sz-vec2i(1)),0));if(abs(z[i]-z0)>z0*.12){return z0;}}
  return mix(mix(z[0],z[1],k.x),mix(z[2],z[3],k.x),k.y);}
fn isWater(a:f32)->bool{return a>.2&&a<.3;}
@fragment fn fsP(@builtin(position)p:vec4f)->@location(0)vec4f{
  let uv=p.xy/vec2f(pu.pal[${NP}].y,pu.pal[${NP}].z);let sz=vec2i(textureDimensions(tC));
  let ip=min(vec2i(uv*vec2f(sz)),sz-vec2i(1));
  let t=textureLoad(tC,ip,0);var c=t.rgb;let water=isWater(t.a);let under=g.dn.z>.5;let open=under&&t.a<.18;
  let z0=zl(textureLoad(tD,ip,0));var edge=false;
  if(z0<pu.pal[${NP}].x){for(var k=0;k<4;k++){var o=vec2i(1,0);if(k==1){o=vec2i(-1,0);}if(k==2){o=vec2i(0,1);}if(k==3){o=vec2i(0,-1);}
    let q=clamp(ip+o,vec2i(0),sz-vec2i(1));let zq=zl(textureLoad(tD,q,0));let aq=textureLoad(tC,q,0).a;
    if(zq<z0-max(z0*pu.prm.y,.45)&&(pu.prm.x<1.5||aq>.9)&&!(water&&isWater(aq))){edge=true;}}}
  if(!edge&&z0<45.&&t.a>.9){ // creases: where two walls or roof planes meet, 1/depth stops being a straight line across the pixel
    let zr=zl(textureLoad(tD,clamp(ip+vec2i(1,0),vec2i(0),sz-vec2i(1)),0));let zlf=zl(textureLoad(tD,clamp(ip+vec2i(-1,0),vec2i(0),sz-vec2i(1)),0));
    let zd=zl(textureLoad(tD,clamp(ip+vec2i(0,1),vec2i(0),sz-vec2i(1)),0));let zu=zl(textureLoad(tD,clamp(ip+vec2i(0,-1),vec2i(0),sz-vec2i(1)),0));
    let c0=1./z0;
    if(abs(zr-z0)<z0*.25&&abs(zlf-z0)<z0*.25&&abs(zd-z0)<z0*.25&&abs(zu-z0)<z0*.25&&max(abs(1./zr+1./zlf-2.*c0),abs(1./zd+1./zu-2.*c0))>c0*.04){edge=true;}}
  // this pixel's ray, and how far along it the picture is
  let nd=vec2f(uv.x*2.-1.,1.-uv.y*2.);let rd=normalize(g.fwd.xyz+g.right.xyz*nd.x*g.cam.w*g.right.w+g.up.xyz*nd.y*g.cam.w);
  let dist=z0/max(dot(rd,g.fwd.xyz),.05);
  if(edge){c=pu.pal[0].rgb;}
  else if(!water&&!open&&(pu.prm.x<.5||pu.prm.x>1.5)){c=textureLoad(tL,vec3i(vec3u(clamp(c,vec3f(0.),vec3f(1.))*255.+.5)>>vec3u(2u)),0).rgb;}
  if(!under){if(water&&!edge){var haze=g.fogC.rgb;if(pu.prm.x<.5){haze=textureLoad(tL,vec3i(vec3u(clamp(haze,vec3f(0.),vec3f(1.))*255.+.5)>>vec3u(2u)),0).rgb;}c=seaAbove(rd,seaHit(rd,dist),haze);}return vec4f(c,1.);}
  var far=dist;
  if(open){c=tone(waterCol(rd));far=40.;}
  else if(water&&!edge){far=seaHit(rd,dist);c=tone(seaBelow(rd,far));}
  else{far=zSmooth(uv,sz,z0)/max(dot(rd,g.fwd.xyz),.05);let w=g.cam.xyz+rd*far;let Tr=exp(-KVIEW*far);
    var own=lin(c);if(w.y<0.){own*=mix(vec3f(1.),downLight(-w.y),.25)*caustic(w)*1.35;}
    c=tone(own*Tr+waterCol(rd)*(1.-Tr));}
  c=1.-(1.-c)*(1.-shafts(rd,far,p.xy));
  c*=1.-smoothstep(.45,.85,length((uv-.5)*vec2f(1.,1.15)))*.55; // the diver's mask
  return vec4f(c+(fract(52.98*fract(dot(p.xy,vec2f(.0671,.0058))))-.5)/255.,1.);}
`;

// a ship's wake, laid on the water after it is painted: churned foam down the keel line, a crest along each spreading edge
export const WAKE = /* wgsl */`
struct KO{@builtin(position)p:vec4f,@location(0)w:vec3f,@location(1)a:vec4f}; // off the keel, across (-1..1), strength, age
@group(1)@binding(0) var<uniform> pu:PU;
@group(1)@binding(1) var tC:texture_2d<f32>;
@vertex fn vsK(@location(0)xz:vec2f,@location(1)a:vec4f)->KO{
  var v:KO;v.w=vec3f(xz.x,wave(xz,g.up.w)+.05,xz.y);v.p=g.vp*vec4f(v.w,1.);v.a=a;return v;}
@fragment fn fsK(v:KO)->@location(0)vec4f{
  // only where the picture is water: hulls, shores and everything else in front stay in front
  let sz=vec2f(textureDimensions(tC));let ip=vec2i(min(v.p.xy/vec2f(pu.pal[\${NP}].y,pu.pal[\${NP}].z)*sz,sz-1.));
  let m=textureLoad(tC,ip,0).a;if(m<.2||m>.3){discard;}
  let T=g.up.w;let lat=abs(v.a.x);let age=v.a.w;
  let n1=vn(v.w.xz*.9+vec2f(T*.05,0.));let n2=vn(v.w.xz*2.7-vec2f(0.,T*.12));let n=n1*.6+n2*.4;
  let wash=(1.-smoothstep(.35,.9+age*.22,lat))*exp(-age*.32);
  let edge=abs(v.a.y);let arms=smoothstep(.66,.86,edge)*(1.-smoothstep(.88,1.,edge))*exp(-age*.14)*1.25;
  let a=clamp((wash*.95+arms)*smoothstep(.38,.68,n+wash*.12),0.,1.)*v.a.z*.88;
  let d=length(v.w-g.cam.xyz);var col=vec3f(.93,.97,1.)*(.82+.28*n2)*(1.-.65*g.dn.x);
  col=mix(col,g.fogC.rgb,clamp(1.-exp(-d*g.fogC.w),0.,1.));
  return vec4f(col*a,a);}
// spray: soft round drops over the finished picture
@group(1)@binding(2) var tD:texture_depth_2d;
struct DO{@builtin(position)p:vec4f,@location(0)uv:vec2f,@location(1)z:f32,@location(2)a:f32};
@vertex fn vsD(@builtin(vertex_index)i:u32,@location(0)ps:vec4f,@location(1)a:f32)->DO{
  let c=vec2f(f32(i&1u),f32((i>>1u)&1u))*2.-1.;let w=ps.xyz+(g.right.xyz*c.x+g.up.xyz*c.y)*ps.w;
  var v:DO;v.p=g.vp*vec4f(w,1.);v.uv=c;v.z=dot(w-g.cam.xyz,g.fwd.xyz);v.a=a;return v;}
@fragment fn fsD(v:DO)->@location(0)vec4f{
  let r=dot(v.uv,v.uv);if(r>1.){discard;}
  let sz=vec2f(textureDimensions(tD));let ip=vec2i(min(v.p.xy/vec2f(pu.pal[\${NP}].y,pu.pal[\${NP}].z)*sz,sz-1.));
  let n=pu.prm.z;let f=pu.prm.w;if(f*n/(f-textureLoad(tD,ip,0)*(f-n))<v.z-.6){discard;} // behind a hull or a hill
  let a=(1.-r)*v.a;let col=mix(vec3f(.95,.98,1.)*(1.-.65*g.dn.x),g.fogC.rgb,clamp(1.-exp(-v.z*g.fogC.w),0.,1.));
  return vec4f(col*a,a);}
`;

// the ripples: a height field over a square of sea that follows you, stepped on the GPU. x: height, y: its rate of rise
export const RIPPLES = /* wgsl */`
struct SP{dt:f32,n:u32,shift:vec2i,drops:array<vec4f,48>}; // drops: x, z (texels), radius, height kick
@group(0)@binding(0) var src:texture_2d<f32>;
@group(0)@binding(1) var dst:texture_storage_2d<rgba16float,write>;
@group(0)@binding(2) var<uniform> P:SP;
fn ld(p:vec2i)->vec2f{if(any(p<vec2i(0))||any(p>=vec2i(256))){return vec2f(0.);}return textureLoad(src,p,0).xy;}
@compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id)id:vec3u){
  let ip=vec2i(id.xy);let sp=ip+P.shift;let c=ld(sp);
  var v=c.y+(ld(sp+vec2i(-1,0)).x+ld(sp+vec2i(1,0)).x+ld(sp+vec2i(0,-1)).x+ld(sp+vec2i(0,1)).x-4.*c.x)/.25*12.*P.dt;
  let edge=f32(min(min(ip.x,255-ip.x),min(ip.y,255-ip.y)));
  v*=exp(-(.45+(1.-smoothstep(0.,20.,edge))*8.)*P.dt); // they die at the window's edge instead of bouncing
  var h=(c.x+v*P.dt)*(1.-.15*P.dt);
  for(var i=0u;i<P.n;i++){let d=P.drops[i];let q=distance(vec2f(ip),d.xy)/max(d.z,1.);if(q<1.){h+=d.w*(.5+.5*cos(q*3.14159));}}
  textureStore(dst,ip,vec4f(clamp(h,-.45,.45),v,0.,0.));}
`;

// a seamless 7 m tile: a flat sheet of light falls through eleven waves, bunching where they focus it
export const CAUSTICS = /* wgsl */`
@group(0)@binding(0) var<uniform> u:vec4f;
struct CO{@builtin(position)p:vec4f,@location(0)o:vec2f,@location(1)n:vec2f};
@vertex fn vsC(@builtin(vertex_index)vi:u32,@builtin(instance_index)ii:u32)->CO{
  let xz=vec2f(vec2u(vi%129u,vi/129u))/128.*7.;
  var W=array<vec2f,11>(vec2f(5.,2.),vec2f(-3.,6.),vec2f(8.,-3.),vec2f(2.,9.),vec2f(-9.,-5.),vec2f(12.,4.),vec2f(-5.,13.),vec2f(7.,-14.),vec2f(-17.,3.),vec2f(11.,16.),vec2f(-3.,-4.));
  var h=0.;var gr=vec2f(0.);
  for(var i=0;i<11;i++){let k=W[i]*(6.28318/7.);let kl=length(k);let amp=.21/(kl*kl)*(1.+.25*sin(f32(i)*7.));let ph=dot(k,xz)-sqrt(9.81*kl)*u.x*.8+f32(i)*2.399;h+=amp*sin(ph);gr+=k*amp*cos(ph);}
  let r=refract(vec3f(0.,-1.,0.),normalize(vec3f(-gr.x,1.,-gr.y)),1./1.333);let q=xz+r.xz*((4.5+h)/-r.y);
  let at=q/7.+vec2f(f32(ii%3u),f32(ii/3u))-1.;
  var v:CO;v.p=vec4f(at.x*2.-1.,1.-at.y*2.,0.,1.);v.o=xz;v.n=q;return v;}
@fragment fn fsC(v:CO)->@location(0)vec4f{
  let a=dpdx(v.o);let b=dpdy(v.o);let c=dpdx(v.n);let d=dpdy(v.n); // light gathers by how much the sheet is squeezed
  return vec4f(min(abs(a.x*b.y-a.y*b.x)/max(abs(c.x*d.y-c.y*d.x),1e-9),8.),0.,0.,0.);}
`;
