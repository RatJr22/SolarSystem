// GLSL for everything drawn in 3D. Positions reach the GPU relative to the camera, so single precision is enough.

const HEAD = `#version 300 es
precision highp float; precision highp int;
#define PI 3.14159265359
uniform vec2 uLog;                       // logarithmic depth: x = 1/km scale, y = 1/log2(far)
float logDepth(float w){ return log2(max(1e-6,1.+w*uLog.x))*uLog.y; }
`;
const TONE = `
vec3 tone(vec3 c){                       // linear light -> screen; a soft shoulder keeps bright clouds and ice from clipping
  c=max(c,0.); c=mix(c,1.-exp(-(c-.6)/.4)*.4,step(.6,c));
  return mix(c*12.92,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031308,c)); }
`;

/* ---------- screen box, used by everything that is ray-traced ---------- */
export const boxVS = HEAD + `
layout(location=0) in vec2 aPos; uniform vec4 uBox; uniform vec2 uTan; uniform vec3 uPc; out vec3 vRay; out vec3 vDel;
void main(){ // vDel is the ray measured from the direction of the body's centre: keeps tiny, distant discs exact
  vec2 p=uBox.xy+aPos*uBox.zw; gl_Position=vec4(p,0.,1.); vRay=vec3(p*uTan,-1.); vDel=uPc.z>.5?vec3((p-uPc.xy)*uTan,0.):vRay; }`;

/* ---------- cutaway: a quarter wedge removed to show the layers inside ---------- */
const CUTAWAY = `
uniform vec3 uCutA,uCutB; uniform int uNLay; uniform vec4 uLay[8];
int cutaway(vec3 P,vec3 dn,vec3 V,out float add,out vec3 col){ // 0 outside the wedge, 1 on a cut face, 2 see through
  add=0.; col=vec3(0.); if(!(dot(P,uCutA)>0.&&dot(P,uCutB)>0.)) return 0; vec3 X=P; float best=1e9;
  float da=dot(dn,uCutA), db=dot(dn,uCutB), ta=-dot(P,uCutA)/da, tb=-dot(P,uCutB)/db;
  if(ta>0.){ vec3 q=P+dn*ta; if(dot(q,uCutB)>=0.&&dot(q,q)<1.){ best=ta; X=q; } }
  if(tb>0.&&tb<best){ vec3 q=P+dn*tb; if(dot(q,uCutA)>=0.&&dot(q,q)<1.){ best=tb; X=q; } }
  if(best>1e8) return 2; add=best;
  float r=length(X), w=max(fwidth(r),1e-4); col=uLay[0].rgb; for(int i=1;i<uNLay;i++) col=mix(col,uLay[i].rgb,smoothstep(-w,w,r-uLay[i-1].w));
  float inner=0., edge=1.; for(int i=0;i<uNLay;i++){ if(i<uNLay-1) edge*=1.-.4*exp(-pow((r-uLay[i].w)/(w*1.1),2.)); float hi=uLay[i].w; if(r<hi&&r>=inner) col*=1.06-.16*(r-inner)/(hi-inner); inner=hi; }
  bool A=abs(dot(X,uCutA))<abs(dot(X,uCutB)); float seam=smoothstep(0.,.10,max(dot(X,uCutA),dot(X,uCutB))); col*=edge*(A?1.:.86)*(.80+.20*seam); return 1; }
`;

/* ---------- the share of the Sun's disc left uncovered at a point (units: body radii) ---------- */
const ECLIPSE = `
uniform vec3 uSunP; uniform float uSunR; uniform int uNOcc; uniform vec4 uOcc[6]; uniform vec4 uOccTint[6];
float overlap(float a,float b,float s){  // fraction of disc a hidden by disc b, centres s apart
  if(s>=a+b) return 0.; if(s<=b-a) return 1.; if(s<=a-b) return b*b/(a*a);
  float x=(s*s+a*a-b*b)/(2.*s), y=sqrt(max(0.,a*a-x*x));
  float A=a*a*acos(clamp(x/a,-1.,1.)), B=b*b*acos(clamp((s-x)/b,-1.,1.));
  return clamp((A+B-s*y)/(PI*a*a),0.,1.); }
vec3 sunlight(vec3 q){                   // rgb, because light bent through Earth's air reddens a lunar eclipse
  vec3 s=uSunP-q; float ds=length(s); s/=ds; float as=uSunR/ds; vec3 k=vec3(1.);
  for(int i=0;i<uNOcc;i++){ vec3 o=uOcc[i].xyz-q; float d=length(o); o/=d; if(dot(o,s)<=0.) continue;
    float ao=asin(min(1.,uOcc[i].w/d)), sep=atan(length(cross(o,s)),dot(o,s)); if(sep>as+ao) continue;
    float c=overlap(as,ao,sep); float deep=clamp((ao-sep)/ao,0.,1.);
    k*=vec3(1.-c)+c*uOccTint[i].rgb*(1.-.72*deep); }
  return k; }
`;

/* ---------- globes ---------- */
// Variants: ATMO (air), EARTH (sea, clouds, city lights), TILED (close-up pictures of the ground), RINGED (ring shadow), GAS, CUT (interior)
export const globeFS = defs => HEAD + defs + (defs.includes('HAZE') ? '#define NS 36\n' : defs.includes('PLAIN') ? '#define NS (hit?7:14)\n' : '#define NS 14\n') + TONE + ECLIPSE + (defs.includes('CUT') ? CUTAWAY : '') + `
in vec3 vRay; in vec3 vDel; out vec4 outC;
uniform mat3 uRay; uniform vec3 uO; uniform float uC0; uniform vec3 uRad; uniform float uGraphic;
uniform sampler2D uMap; uniform sampler2D uNrm; uniform float uBump, uGain, uFill, uLunar; uniform vec3 uTint;
uniform float uSoft; uniform vec4 uShine; uniform vec3 uShineC;
uniform float uFade;
#ifdef ATMO
uniform sampler2D uTrans; uniform vec4 uAtm; uniform vec3 uBR,uBM,uBE; uniform float uTop,uAtmGain; // uAtm: HR, HM, g, multiple-scatter share
#endif
#ifdef EARTH
uniform sampler2D uClouds,uLights,uWater; uniform float uCloudOn;
#endif
#ifdef TILED
uniform sampler2D uAlb; uniform float uMixA,uFlat; // the pictures as seen on screen, how far they have taken over, how far plain daylight has taken over
vec3 lin(vec3 c){ return mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c)); }
#else
const float uFlat=0.;
#endif
#ifdef RINGED
uniform sampler2D uRing; uniform vec2 uRingR; // transparency profile; inner, outer (body radii)
#endif
#ifdef ATMO
vec3 sunT(float h,float c){              // transmittance from height h towards the Sun at zenith cosine c
  float r=1.+h, ch=-sqrt(max(0.,1.-1./(r*r))); float vis=smoothstep(ch-.0055,ch+.0055,c);
  float x=sqrt(clamp((c-ch)/(1.-ch),0.,1.)); return texture(uTrans,vec2(x*(127./128.)+.5/128.,sqrt(clamp(h/uTop,0.,1.))*(31./32.)+.5/32.)).rgb*vis; }
#endif
vec2 gx,gy;
vec4 tex(sampler2D s,vec2 uv){ return textureGrad(s,uv,gx,gy); }
void main(){
  vec3 d=uRay*vRay; float L=length(d); vec3 dn=d/L; vec3 cr=cross(uO,uRay*vDel)/L; float p=length(cr), b=dot(uO,dn);
  bool up=b>0.&&uC0>0.;
#ifdef ATMO
  if(up&&uC0>uTop*(2.+uTop)) discard; // from inside the air, a look upwards still crosses some of it
#else
  if(up) discard;
#endif
  float px=max(fwidth(p),1e-7), cover=uC0<0.?1.:up?0.:clamp((1.-p)/px+.5,0.,1.);
  vec3 perp=cross(dn,cr); float h=sqrt(max(0.,1.-p*p)); vec3 P=perp-dn*h; if(p>1.) P=perp/p;
  float t=(-b-h)/L; vec3 V=-normalize(dn*uRad);
#ifdef CUT
  { float add; vec3 cc; int k=cover>0.?cutaway(P,dn,V,add,cc):0; if(k==2) discard; if(k==1){ outC=vec4(tone(cc),1.)*uFade; gl_FragDepth=logDepth(t+add/L); return; } }
#endif
#ifdef PLAIN
  // low over the ground: the picture itself, in plain daylight, with only the haze of the air to work out
  vec3 Q=P*uRad, S=normalize(uSunP-Q), light=vec3(1.), c; { vec4 a=texelFetch(uAlb,ivec2(gl_FragCoord.xy),0); c=lin(a.rgb/max(a.a,1e-3)); if(a.a<.995){ vec3 N=normalize(P/uRad); vec2 uv=vec2(atan(Q.y,Q.x)/(2.*PI)+.5,.5-asin(clamp(N.z,-1.,1.))/PI);
    vec3 m=textureLod(uMap,uv,0.).rgb; m=mix(m,m*.42+vec3(.0025,.011,.026),textureLod(uWater,uv,0.).r); c=mix(m,c,a.a); } }
#else
  vec3 Q=P*uRad, N=normalize(P/uRad), S=uSunP-Q; S=normalize(S);
  float lat=uGraphic>.5?asin(clamp(N.z,-1.,1.)):atan(Q.z,length(Q.xy)); vec2 uv=vec2(atan(Q.y,Q.x)/(2.*PI)+.5,.5-lat/PI);
  gx=dFdx(uv); gy=dFdy(uv); float u2=fract(uv.x+.5), ax=dFdx(u2), ay=dFdy(u2); if(abs(ax)<abs(gx.x)) gx.x=ax; if(abs(ay)<abs(gy.x)) gy.x=ay;
  vec3 col=tex(uMap,uv).rgb*uTint; float mu=dot(N,S), nv=max(dot(N,V),.001); vec3 light=sunlight(Q);
  vec3 E=normalize(vec3(-N.y,N.x,0.)+vec3(1e-6,0.,0.)), F=cross(N,E), M=N;
  if(uBump>0.){ vec2 s=vec2(textureGrad(uNrm,vec2(uv.x,uv.y*.5),gx*vec2(1,.5),gy*vec2(1,.5)).r,textureGrad(uNrm,vec2(uv.x,.5+uv.y*.5),gx*vec2(1,.5),gy*vec2(1,.5)).r)*2.-1.;
    s=sign(s)*s*s*.6*uBump; M=normalize(N-E*s.x-F*s.y); }
  float m0=dot(M,S), day=smoothstep(-.012,.05,mu);
#ifdef RINGED
  float rs=-Q.z/S.z; if(rs>0.){ vec3 x=Q+S*rs; float r=length(x.xy); if(r>uRingR.x&&r<uRingR.y){ float T=texture(uRing,vec2((r-uRingR.x)/(uRingR.y-uRingR.x),.5)).r; light*=pow(max(T,.004),clamp(.75/max(abs(S.z),.05),1.,8.)); } }
#endif
  float lam;
#ifdef GAS
  lam=max(0.,(mu+uSoft)/(1.+uSoft)); lam=pow(lam,1.+uSoft*2.)*mix(1.,pow(nv,.18),.75);
#else
  { float a=acos(clamp(dot(S,V),-1.,1.))*57.2958, l=clamp(1.-.019*a+2.42e-4*a*a-1.46e-6*a*a*a,0.,1.)*uLunar, c=max(m0,0.), v=max(dot(M,V),.02);
    lam=(2.*l*c/(c+v)+(1.-l)*c)*day; lam*=1.+.25*uLunar*exp(-a/5.); }
#endif
  vec3 sun=vec3(1.);
#ifdef ATMO
  sun=sunT(0.,mu);
#endif
  vec3 c;
#ifdef EARTH
  float wat=tex(uWater,uv).r, cl=tex(uClouds,uv).r*uCloudOn; cl=smoothstep(.10,.95,cl); vec2 sh=vec2(dot(S,E)/max(cos(lat),.05)/(2.*PI),-dot(S,F)/PI)*.0011/max(mu,.12);
  float cs=smoothstep(.10,.95,textureGrad(uClouds,uv+sh,gx,gy).r)*uCloudOn;
  col=mix(col,col*.42+vec3(.0025,.011,.026),wat);
#ifdef TILED
  { vec4 a=texelFetch(uAlb,ivec2(gl_FragCoord.xy),0); if(a.a>0.) col=mix(col,lin(a.rgb/a.a),a.a*uMixA); }
#endif
  vec3 g=mix(col*lam*sun*light*(1.-.55*cs*(1.-cl)),col,uFlat);
  vec3 H=normalize(S+V); float nh=max(dot(N,H),.01), t2=(1.-nh*nh)/(nh*nh), fr=.02+.98*pow(1.-max(dot(H,V),0.),5.);
  g+=wat*(1.-cs)*sun*light*fr*exp(-t2/.045)/(.045*4.*nv*nh*nh*nh*nh)*day*.75*(1.-uFlat);
  float cm=max(0.,mu+.04)/1.04; vec3 cc=vec3(.86,.87,.89)*(cm*.92+.08*day)*sunT(.0014,mu)*light;
  c=mix(g,cc,cl*.96);
  vec3 lt=pow(tex(uLights,uv).rrr,vec3(2.2))*vec3(1.,.66,.36)*1.7; c+=lt*smoothstep(.06,-.13,mu)*(1.-.85*cl)*uFade*(1.-uFlat);
  c+=(col*.6*(1.-cl)+cl*.5)*uFill*(1.-day)*(1.-uFlat);
#else
  c=col*lam*sun*light;
  c+=col*uFill*(.45+.55*nv)*(1.-day*.9);
#endif
  c+=col*uShineC*uShine.w*max(0.,dot(N,uShine.xyz));
  c*=uGain;
#endif
  float al=cover;
#ifdef PLAIN
  // low over the ground: the sky as it looks by day, and haze in front of what is far away; all the light that bounces about in the air would be too much to add up here
  float low=uFlat*smoothstep(.35,.85,exp(-(sqrt(1.+max(uC0,0.))-1.)/uAtm.x)); vec3 edge=vec3(.43,.58,.74), day=mix(mix(edge,vec3(.055,.165,.41),1.-exp(-3.2*max(0.,dot(dn,normalize(uO))))),mix(c,edge,1.-exp(-max(0.,-b-h)/uAtm.x*.1)),cover);
  if(low>=1.){ outC=vec4(tone(day),1.)*uFade; gl_FragDepth=cover>.5?logDepth(t):1.; return; }
#endif
#ifdef ATMO
  { float R=1.+uTop; if(p<R){ float H=sqrt(R*R-p*p), t0=max(-H,-(-b)+0.), tc=-b; // distances measured from closest approach
      float a0=max(-H,-tc), a1=cover>=1.?-h:H; vec3 od=vec3(0.),sc=vec3(0.);
      bool hit=cover>=1.;  float pa=a0; float mc=dot(normalize(dn*uRad),S), g=uAtm.z;
      float pr=.0596831*(1.+mc*mc), pm=.1193662*((1.-g*g)*(1.+mc*mc))/((2.+g*g)*pow(max(1.+g*g-2.*g*mc,1e-3),1.5));
      for(int i=1;i<=NS;i++){ float s=float(i)/float(NS), x; if(hit) x=mix(a0,a1,1.-(1.-s)*(1.-s)); else { float y=2.*s-1.; y=y*(.25+.75*y*y); x=a0<-.98*H?y*H:a0+(H-a0)*s*s*(1.6-.6*s); }
#ifdef HAZE
        if(!hit) x=a0+(H-a0)*s*s*(1.6-.6*s);
#endif
        float m=.5*(pa+x), ds=x-pa; pa=x; vec3 Y=perp+dn*m; float r=length(Y), hh=max(r-1.,0.), dr=exp(-hh/uAtm.x), dm=exp(-hh/uAtm.y);
        vec3 ex=(uBR*dr+uBE*dm)*ds; od+=ex*.5; vec3 st=sunT(hh,dot(Y,S)/r)*exp(-od); od+=ex*.5;
        sc+=st*ds*(uBR*dr*(pr+uAtm.w*.0796)+uBM*dm*(pm+uAtm.w*.0796)); }
      vec3 T=mix(exp(-od),vec3(1.),uFlat*.6*step(1.,cover)); sc*=3.14159*light*uAtmGain*(1.-.7*uFlat*step(1.,cover));
      // from low down by day the sky hides the stars behind it
      c=c*T+sc; if(cover<1.){ vec3 sky=sc; al=max(cover,clamp(max(max(1.-T.r,1.-T.g),max(1.-T.b,dot(sc,vec3(.33))*1.5)),0.,1.)); al=max(al,uFlat*smoothstep(.12,.5,exp(-(sqrt(1.+max(uC0,0.))-1.)/uAtm.x))); c=mix(sky/max(al,1e-3),c,cover); } } }
#endif
#ifdef PLAIN
  c=mix(c,day,low); al=mix(al,1.,low);
#endif
  if(al<=.001) discard;
  outC=vec4(tone(c),1.)*al*uFade; gl_FragDepth=cover>.5?logDepth(t):1.;
}`;

/* ---------- rings ---------- */
export const ringFS = HEAD + TONE + `
in vec3 vRay; in vec3 vDel; out vec4 outC;
uniform mat3 uRay; uniform vec3 uO; uniform vec3 uRad; uniform float uC0,uW; uniform vec3 uSunP; uniform float uSunR; uniform vec2 uRingR; uniform sampler2D uRing,uRingC; uniform float uGain,uFade,uFill; uniform vec4 uShade[4]; uniform int uNShade;
void main(){ // uRay and uO are in units of the planet's equatorial radius; uW: depth of the planet's centre (0: use the plain formula)
  vec3 d=uRay*vRay, D=uRay*vDel; vec2 x; float t; if(uW>0.){ float k=D.z/d.z; x=uW*(D.xy-d.xy*k); t=uW*(1.-k); } else { t=-uO.z/d.z; x=uO.xy+d.xy*t; }
  if(!(t>0.)) discard; float r=length(x), w=max(fwidth(r),1e-7); float span=uRingR.y-uRingR.x; w=min(w,span*.6); if(r<uRingR.x-w||r>uRingR.y+w) discard;
  // hidden by the planet?
  vec3 o=uO/uRad, e=d/uRad; float el=length(e); vec3 k=cross(o,D/uRad)/el; e/=el; float p=length(k), pw=max(fwidth(p),1e-7), b=dot(o,e), hid=0.;
  if(b<0.){ float mid=-b/el, hs=sqrt(max(0.,1.-p*p))/el; if(t>mid-hs*.5) hid=clamp((1.-p)/pw+.5,0.,1.); }
  float u=(r-uRingR.x)/(uRingR.y-uRingR.x), du=w/(uRingR.y-uRingR.x); vec2 g=vec2(du,0.);
  vec3 A=textureGrad(uRingC,vec2(u,.5),g,vec2(0)).rgb; vec4 B=textureGrad(uRing,vec2(u,.5),g,vec2(0)); // B: transparency, forward-lit, unlit, back-lit brightness
  vec3 q=vec3(x,0.), S=normalize(uSunP-q), V=-normalize(d); float lit=S.z*V.z, ca=dot(S,V);
  float br=lit>0.?mix(B.g,B.a,smoothstep(-.35,.75,ca)):B.b*mix(.75,1.,smoothstep(0.,-1.,ca)); br*=.35+.65*smoothstep(0.,.12,abs(S.z)); if(lit<=0.) br*=.75;
  // the planet's shadow, with the Sun's disc giving it a soft edge
  vec3 o2=q/uRad, s2=S/uRad; float sl=length(s2); s2/=sl; float bs=dot(o2,s2), sh=1.; if(bs<0.){ float ps=length(cross(o2,s2)), pn=max(-bs*uSunR/length(uSunP),fwidth(ps)*.6+1e-6); sh*=1.-clamp((1.-ps)/(2.*pn)+.5,0.,1.); }
  for(int i=0;i<uNShade;i++){ vec3 z=uShade[i].xyz-q; float al=dot(z,S); if(al>0.){ float ps=length(cross(z,S)), pn=max(al*uSunR/length(uSunP),1e-6); sh*=1.-clamp((uShade[i].w-ps)/(2.*pn)+.5,0.,1.); } }
  br*=max(sh,uFill*.5); float a=1.-pow(max(B.r,.0005),clamp(.62/max(abs(V.z),.02),.8,12.)); a*=(1.-hid)*uFade*smoothstep(uRingR.x-w,uRingR.x+w,r)*smoothstep(uRingR.y+w,uRingR.y-w,r); if(a<.0015) discard;
  outC=vec4(tone(A*br*uGain),1.)*a; gl_FragDepth=a>.35?logDepth(t):1.;
}`;

/* ---------- the Sun ---------- */
export const sunFS = defs => HEAD + defs + (defs.includes('CUT') ? CUTAWAY : '') + `
in vec3 vRay; in vec3 vDel; out vec4 outC; uniform mat3 uRay; uniform vec3 uO; uniform float uC0,uTime,uExp,uGlow; uniform vec4 uSpots[10];
float hash(vec3 p){ p=fract(p*.3183099+vec3(.71,.113,.419)); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise(vec3 x){ vec3 i=floor(x),f=fract(x); f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z); }
float cells(vec3 x){ vec3 i=floor(x),f=fract(x); float a=9.,b=9.; for(int k=-1;k<=1;k++)for(int j=-1;j<=1;j++)for(int l=-1;l<=1;l++){ vec3 g=vec3(l,j,k), o=vec3(hash(i+g),hash(i+g+7.3),hash(i+g+3.1))*.8+.1; vec3 r=g+o-f; float d=dot(r,r); if(d<a){b=a;a=d;} else if(d<b) b=d; } return sqrt(b)-sqrt(a); }
void main(){
  vec3 d=uRay*vRay; float L=length(d); vec3 dn=d/L; vec3 cr=cross(uO,uRay*vDel)/L; float p=length(cr), b=dot(uO,dn); if(b>0.&&uC0>0.) discard;
  float px=max(fwidth(p),1e-7), cover=clamp((1.-p)/px+.5,0.,1.); vec3 perp=cross(dn,cr); float mu=sqrt(max(0.,1.-p*p)); vec3 P=p<1.?perp-dn*mu:perp/p;
#ifdef CUT
  { float add; vec3 cc; int k=cover>0.?cutaway(P,dn,-dn,add,cc):0; if(k==2) discard; if(k==1){ outC=vec4(1.055*pow(max(cc*1.25,vec3(1e-5)),vec3(1./2.4))-.055,1.); gl_FragDepth=logDepth((-b-mu+add)/L); return; } }
#endif
  vec3 I=1.-vec3(.42,.52,.70)*(1.-mu)-vec3(.10,.14,.12)*(1.-mu)*(1.-mu);       // limb darkening is stronger in blue
  float det=clamp(1.-px*60.,0.,1.);
  float gr=noise(P*22.)*.6+noise(P*61.+uTime*.02)*.4; I*=1.+(gr-.5)*.05;
  if(det>0.){ float f=smoothstep(.003,.0004,px); float c=cells(P*170.+vec3(0,0,uTime*.05)); I*=1.+det*.05*(c-.35); if(f>0.){ float c2=cells(P*620.); I*=1.+f*.22*(smoothstep(0.,.28,c2)-.7); } }
  for(int i=0;i<10;i++){ vec4 s=uSpots[i]; if(s.w<=0.) continue; float a=length(P-s.xyz); a*=1.+.35*(noise(P*90.)-.5); float um=smoothstep(s.w*.45,s.w*.30,a), pe=smoothstep(s.w,s.w*.8,a); I*=1.-.30*pe-.52*um; I*=1.+.10*exp(-a*a/(s.w*s.w*9.))*(1.-pe)*(1.-mu); }
  vec3 disc=I*vec3(1.,.965,.90)*uExp;
  // corona and glare around the disc
  float x=max(p-1.,0.); vec3 g=vec3(1.,.92,.80)*(.55*exp(-x*7.)+.20/(1.+x*x*5.))*uGlow; float ray=.5+.5*noise(normalize(perp)*4.+vec3(uTime*.004)); g*=.72+.28*ray;
  vec3 c=mix(g,disc,cover); float al=max(cover,clamp(max(g.r,max(g.g,g.b)),0.,1.));
  c=mix(c*12.92,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031308,c)); outC=vec4(min(c,1.)*mix(1.,1.,cover),cover);
  gl_FragDepth=cover>.5?logDepth((-b-mu)/L):1.;
}`;
/* soft glare drawn over the sky around the Sun, sized on screen */
export const glareFS = HEAD + `
in vec3 vRay; out vec4 outC; uniform vec2 uC; uniform vec2 uTan; uniform float uR,uAmt,uAsp; uniform vec3 uCol;
void main(){ vec2 q=(vRay.xy/uTan-uC)*vec2(uAsp,1.); float r=length(q), x=max(r-uR,0.);
  float g=.55*exp(-x*22.)+.16*exp(-x*5.)+.022/(.02+x*x*3.)*.25; g*=uAmt*smoothstep(1.7,.2,r); vec3 c=uCol*g; outC=vec4(c,0.); gl_FragDepth=1.; }`;

/* ---------- sky ---------- */
export const skyFS = HEAD + `
in vec3 vRay; out vec4 outC; uniform mat3 uSkyM; uniform sampler2D uMap; uniform float uGain;
void main(){ vec3 d=normalize(uSkyM*vRay); vec2 uv=vec2(.5-atan(d.y,d.x)/(2.*PI),.5-asin(clamp(d.z,-1.,1.))/PI); vec2 gx=dFdx(uv),gy=dFdy(uv); float u2=fract(uv.x+.5),ax=dFdx(u2),ay=dFdy(u2); if(abs(ax)<abs(gx.x))gx.x=ax; if(abs(ay)<abs(gy.x))gy.x=ay;
  vec3 c=textureGrad(uMap,uv,gx,gy).rgb*uGain; outC=vec4(mix(c*12.92,1.055*pow(max(c,vec3(1e-5)),vec3(1./2.4))-.055,step(.0031308,c)),1.); gl_FragDepth=1.; }`;

export const starVS = HEAD + `
layout(location=0) in vec3 aDir; layout(location=1) in vec3 aVel; layout(location=2) in vec2 aMag; // unit vector, proper motion (rad/yr), magnitude and colour index
uniform mat3 uView; uniform vec2 uTan; uniform float uYears,uDpr,uGain,uZoom; out vec3 vC; out float vS;
vec3 bv(float b){ float t=4600.*(1./(.92*b+1.7)+1./(.92*b+.62))/1000.; // temperature in thousands of kelvin
  vec3 c; if(t<6.6){ c.r=1.; c.g=clamp(.39*log(t*10.)-.632,0.,1.); c.b=t<1.9?0.:clamp(.543*log(t*10.-10.)-1.196,0.,1.); } else { c.r=clamp(1.293*pow(t*10.-60.,-.1332),0.,1.); c.g=clamp(1.13*pow(t*10.-60.,-.0755),0.,1.); c.b=1.; } return c; }
void main(){ vec3 d=uView*normalize(aDir+aVel*uYears); float m=aMag.x-uZoom; float f=pow(10.,-.4*(m-1.)); float s=clamp(1.2+1.25*pow(f,.30),1.45,8.); float a=clamp(pow(f,.86)*20./(s*s),.0,1.); if(a<.02&&m>7.5) a=0.;
  vC=mix(vec3(1.),bv(clamp(aMag.y,-.3,2.)),.75)*max(a,.07)*uGain; vS=s; gl_PointSize=s*uDpr*1.5; gl_Position=vec4(d.xy/uTan,0.,-d.z); if(d.z>=0.) gl_Position=vec4(2.,2.,2.,1.); }`;
export const starFS = HEAD + `in vec3 vC; in float vS; out vec4 outC; void main(){ vec2 q=gl_PointCoord*2.-1.; float r=dot(q,q); float g=exp(-r*4.5); outC=vec4(vC*g,0.); gl_FragDepth=1.; }`;

/* ---------- small lit dots for bodies only a few pixels wide ---------- */
export const dotVS = HEAD + `
layout(location=0) in vec3 aRel; layout(location=1) in vec4 aCol; layout(location=2) in vec4 aSun; // aSun: direction to the Sun in view axes, radius in px
uniform mat3 uView; uniform vec2 uTan; uniform float uDpr; out vec4 vC; out vec4 vS;
void main(){ vec3 e=uView*aRel; float w=-e.z; vC=aCol; vS=aSun; float z=logDepth(w)*2.-1.; gl_Position=vec4(e.xy/uTan,z*w,w); gl_PointSize=(aSun.w*2.+2.)*uDpr; }`;
export const dotFS = HEAD + `
in vec4 vC; in vec4 vS; uniform float uDpr; out vec4 outC;
void main(){ vec2 q=(gl_PointCoord*2.-1.)*vec2(1.,-1.)*(vS.w+1.)/vS.w; float r=length(q); float aa=1.3/(vS.w*uDpr); float a=clamp((1.-r)/aa+.5,0.,1.); if(a<=0.) discard;
  float z=sqrt(max(0.,1.-r*r)); float l=dot(vec3(q,z),vS.xyz); float k=mix(.95,max(0.,l)*1.1+.10,clamp(vS.w/2.2,0.,1.)); outC=vec4(vC.rgb*k,1.)*a*vC.a; gl_FragDepth=gl_FragCoord.z; }`;

/* ---------- orbits: ellipses drawn as thin ribbons, exact at the body itself ---------- */
export const orbitVS = HEAD + `
layout(location=0) in vec2 aU;                       // position along the curve (-1..1, 0 at the body), side
layout(location=1) in vec3 iRel; layout(location=2) in vec3 iA; layout(location=3) in vec3 iB; layout(location=4) in vec2 iE; layout(location=5) in vec4 iCol; layout(location=6) in float iFade; // body relative to camera, semi-axes, eccentric anomaly + width, colour, distance over which the line fades near the body
uniform mat3 uView; uniform vec2 uTan; uniform vec2 uHalf; out vec4 vC; out float vSide,vW,vZ;
void main(){ float u=aU.x, D=PI*sign(u)*(.12*abs(u)+.88*abs(u)*u*u), E0=iE.x, hs=sin(D*.5), m=E0+D*.5;
  vec3 r=iRel+iA*(-2.*sin(m)*hs)+iB*(2.*cos(m)*hs), T=normalize(-iA*sin(E0+D)+iB*cos(E0+D)); vec3 e=uView*r, f=uView*T; float w=-e.z;
  vec2 c=e.xy/uTan, dc=f.xy/uTan; vec2 g=(dc*w-c*(-f.z))*uHalf; float gl=length(g); g=gl>0.?g/gl:vec2(1,0); vec2 n=vec2(-g.y,g.x); float W=iE.y+1.;
  float z=logDepth(w)*2.-1.; gl_Position=vec4(c+n*aU.y*W/uHalf*w,z*w,w);
  float back=u<0.?1.+u:1.-u; float tr=u<=0.?pow(1.+u,1.4):0.; if(iFade>0.) back=smoothstep(iFade,iFade*3.5,length(r-iRel)); else back=1.; vC=vec4(iCol.rgb,iCol.a*(.26+.74*tr)*back); vSide=aU.y*W; vW=iE.y; vZ=w; }`;
export const lineFS = HEAD + `in vec4 vC; in float vSide,vW,vZ; out vec4 outC; void main(){ float a=clamp(vW*.5+.5-abs(vSide)+.5,0.,1.)*vC.a; if(a<.003) discard; outC=vec4(vC.rgb*a,a); gl_FragDepth=logDepth(vZ); }`;

/* ---------- arbitrary paths, stored in two floats per coordinate ---------- */
export const pathVS = HEAD + `
layout(location=0) in vec4 aHi; layout(location=1) in vec3 aLo; layout(location=2) in vec4 bHi; layout(location=3) in vec3 bLo; layout(location=4) in vec2 aQ; // this point (w: its time), next point, corner
uniform vec3 uCHi,uCLo; uniform mat3 uView; uniform vec2 uTan,uHalf; uniform vec4 uCol; uniform float uWid; uniform vec4 uCut; out vec4 vC; out float vSide,vW,vZ; // uCut: now, brightness after now, days over which the past fades, days over which the future fades (0: neither ends)
void main(){ vec3 a=uView*((aHi.xyz-uCHi)+(aLo-uCLo)), b=uView*((bHi.xyz-uCHi)+(bLo-uCLo)); vec3 e=aQ.x<.5?a:b; float w=-e.z, wa=-a.z, wb=-b.z; vec2 ca=a.xy/uTan, cb=b.xy/uTan;
  float sc=1./max(max(abs(wa),abs(wb)),1e-9); vec2 g=(cb*(wa*sc)-ca*(wb*sc))*sc*uHalf; float gl=length(g); g=gl>0.?g/gl:vec2(1,0); vec2 n=vec2(-g.y,g.x); float W=uWid+1.; vec2 c=e.xy/uTan; float z=logDepth(w)*2.-1.;
  gl_Position=vec4(c+n*aQ.y*W/uHalf*w,z*w,w); float t=aQ.x<.5?aHi.w:bHi.w; float f=t>uCut.x?uCut.y*(uCut.w>0.?exp((uCut.x-t)/uCut.w):1.):(uCut.z>0.?(uCut.w>0.?exp((t-uCut.x)/uCut.z):max(uCut.y,exp((t-uCut.x)/uCut.z))):1.); if(f<.006) gl_Position=vec4(2.,2.,2.,1.); vC=vec4(uCol.rgb,uCol.a*f); vSide=aQ.y*W; vW=uWid; vZ=w; }`;

/* ---------- constellation figures ---------- */
export const figVS = HEAD + `layout(location=0) in vec3 aDir; uniform mat3 uView; uniform vec2 uTan; void main(){ vec3 d=uView*aDir; gl_Position=vec4(d.xy/uTan,0.,-d.z); }`;
export const figFS = HEAD + `uniform vec4 uCol; out vec4 outC; void main(){ outC=vec4(uCol.rgb*uCol.a,0.); gl_FragDepth=1.; }`;

/* ---------- the catalogued small bodies: Kepler's equation solved on the GPU ---------- */
export const beltVS = HEAD + `
layout(location=0) in vec4 aEl; layout(location=1) in vec4 aAng; layout(location=2) in vec4 aInf; // a (AU), e, i, node; peri, M0, n (rad/day), size px factor; colour + class
uniform float uT; uniform vec3 uCam; uniform mat3 uView; uniform vec2 uTan; uniform float uDpr,uAlpha,uSize; uniform float uMask[10]; uniform int uSkip; out vec4 vC;
void main(){ float M=aAng.y+aAng.z*uT; M=mod(M+PI,2.*PI)-PI; float e=aEl.y, E=M+e*sin(M)/(1.-sin(M+e)+sin(M)); for(int k=0;k<6;k++) E-=(E-e*sin(E)-M)/(1.-e*cos(E));
  float x=aEl.x*(cos(E)-e), y=aEl.x*sqrt(1.-e*e)*sin(E), co=cos(aEl.w),so=sin(aEl.w),cw=cos(aAng.x),sw=sin(aAng.x),ci=cos(aEl.z),si=sin(aEl.z);
  vec3 r=vec3(x*(co*cw-so*sw*ci)-y*(co*sw+so*cw*ci),x*(so*cw+co*sw*ci)-y*(so*sw-co*cw*ci),x*sw*si+y*cw*si); vec3 v=uView*(r-uCam); float w=-v.z, dist=length(v);
  float on=gl_VertexID==uSkip?0.:uMask[int(aInf.w+.5)]; float s=clamp(uSize*aAng.w*sqrt(2.2/(dist+.02)),1.1,3.4); float al=min(.95,aAng.w*pow(min(1.,4.2/dist),1.3))*uAlpha; vC=vec4(aInf.rgb,al); float z=logDepth(w*1.495978707e8)*2.-1.;
  gl_Position=on>.5?vec4(v.xy/uTan,z*w,w):vec4(2.,2.,2.,1.); gl_PointSize=s*uDpr+1.; }`;
export const beltFS = HEAD + `in vec4 vC; out vec4 outC; void main(){ vec2 q=gl_PointCoord*2.-1.; float a=smoothstep(1.,.35,dot(q,q))*vC.a; outC=vec4(vC.rgb*a,a*.6); gl_FragDepth=gl_FragCoord.z; }`;

/* ---------- irregular bodies as meshes ---------- */
export const meshVS = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN; uniform mat3 uToView; uniform vec3 uRel; uniform float uScale; uniform vec2 uTan; out vec3 vN; out vec3 vP; out vec3 vE; out float vD;
void main(){ vec3 e=uToView*(aP*uScale)+uRel; float w=-e.z; vN=aN; vP=aP; vE=e; vD=w; gl_Position=vec4(e.xy/uTan,(logDepth(w)*2.-1.)*w,w); }`;
export const meshFS = HEAD + TONE + ECLIPSE + `
in vec3 vN; in vec3 vP; in vec3 vE; in float vD; out vec4 outC; uniform mat3 uToView; uniform sampler2D uMap; uniform float uHasMap,uGain,uFill,uSeed,uRough,uFade; uniform vec3 uTint;
float h3(vec3 p){ p=fract(p*.3183099+vec3(.71,.113,.419)); p*=17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float crater(vec3 x){ vec3 i=floor(x),f=fract(x); float h=0.; for(int k=-1;k<=1;k++)for(int j=-1;j<=1;j++)for(int l=-1;l<=1;l++){ vec3 g=vec3(l,j,k), c=vec3(h3(i+g),h3(i+g+5.7),h3(i+g+9.2)); float R=.18+.34*h3(i+g+2.4); float d=length(g+c-f)/R; if(d<1.35) h+=R*(d<1.?(d*d-1.)*.55+.14:.14*smoothstep(1.35,1.,d)); } return h; }
float relief(vec3 p){ return crater(p*3.)*.5+crater(p*7.3+4.)*.23+crater(p*17.+9.)*.10+crater(p*41.+2.)*.042; }
void main(){ vec3 N=normalize(vN), P=normalize(vP); vec3 V=normalize(-(transpose(uToView)*vE)); vec3 q=vP;
  if(uRough>0.){ vec3 sp=vP+uSeed; float e=max(fwidth(vP.x)+fwidth(vP.y)+fwidth(vP.z),.0025); float h0=relief(sp); vec3 g=vec3(relief(sp+vec3(e,0,0)),relief(sp+vec3(0,e,0)),relief(sp+vec3(0,0,e)))-h0; g/=e; g-=N*dot(g,N); N=normalize(N-g*.55*uRough); }
  vec3 S=normalize(uSunP-q); float mu=dot(N,S), gm=dot(normalize(vN),S), nv=max(dot(N,V),.03); vec3 col=uTint;
  if(uHasMap>.5){ vec2 uv=vec2(atan(P.y,P.x)/(2.*PI)+.5,.5-asin(clamp(P.z,-1.,1.))/PI); vec2 gx=dFdx(uv),gy=dFdy(uv); float u2=fract(uv.x+.5),ax=dFdx(u2),ay=dFdy(u2); if(abs(ax)<abs(gx.x))gx.x=ax; if(abs(ay)<abs(gy.x))gy.x=ay; col*=textureGrad(uMap,uv,gx,gy).rgb; }
  float a=acos(clamp(dot(S,V),-1.,1.))*57.2958, l=clamp(1.-.019*a+2.42e-4*a*a-1.46e-6*a*a*a,0.,1.), c=max(mu,0.); float lam=(2.*l*c/(c+nv)+(1.-l)*c)*smoothstep(-.05,.08,gm);
  vec3 o=col*(lam*sunlight(q)+uFill*(.4+.6*nv)); outC=vec4(tone(o*uGain),1.)*uFade; gl_FragDepth=logDepth(vD); }`;

/* ---------- comet tails and comas ---------- */
export const tailVS = HEAD + `
layout(location=0) in vec4 aP; uniform vec3 uRel; uniform mat3 uView; uniform vec2 uTan; out float vA; void main(){ vec3 e=uView*(aP.xyz+uRel); float w=-e.z; vA=aP.w; gl_Position=vec4(e.xy/uTan,(logDepth(w)*2.-1.)*w,w); }`;
export const tailFS = HEAD + `in float vA; uniform vec3 uCol; out vec4 outC; void main(){ float a=vA; outC=vec4(uCol*a,0.); gl_FragDepth=gl_FragCoord.z; }`;
export const comaFS = HEAD + `in vec3 vRay; out vec4 outC; uniform vec2 uC,uTan; uniform float uR,uAsp; uniform vec3 uCol; void main(){ vec2 q=(vRay.xy/uTan-uC)*vec2(uAsp,1.)/uR; float r=length(q); if(r>1.) discard; float g=pow(1.-r,2.2)*.55+.05/(.02+r*r*6.)*(1.-r); outC=vec4(uCol*min(g,1.4),0.); gl_FragDepth=1.; }`;

/* ---------- flat translucent annulus in the ecliptic (habitable zone) and grid ---------- */
export const planeFS = HEAD + `
in vec3 vRay; out vec4 outC; uniform mat3 uRay; uniform vec3 uO; uniform vec2 uZone; uniform float uGrid,uHab; // ecliptic plane, units of AU
void main(){ vec3 d=uRay*vRay; float t=-uO.z/d.z; if(!(t>0.)) discard; vec2 x=uO.xy+d.xy*t; float r=length(x); vec4 c=vec4(0.);
  if(uGrid>.5){ float w=fwidth(r); float s=pow(10.,floor(log(max(r,.001))/log(10.)+.15)); float a=0.; float f=abs(fract(r/s+.5)-.5)*s/w; a=max(a,1.-min(f,1.)); float an=atan(x.y,x.x)*6./PI; float g=abs(fract(an+.5)-.5)/max(fwidth(an),1e-6); a=max(a,(1.-min(g,1.))*.5); a*=.20*smoothstep(0.,.02,abs(d.z)/length(d)); c=vec4(vec3(.62,.66,.70)*a,a); }
  if(uHab>.5&&r>uZone.x&&r<uZone.y){ float m=smoothstep(uZone.x,uZone.x+.06,r)*smoothstep(uZone.y,uZone.y-.10,r); float a=.20*m; c=c+vec4(vec3(.36,.66,.42)*a,a)*(1.-c.a); }
  if(c.a<.002) discard; outC=c; gl_FragDepth=logDepth(t*1.495978707e8); }`;
