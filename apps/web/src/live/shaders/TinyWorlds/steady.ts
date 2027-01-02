/** Frames the still set is drawn for, each shifted by its own part of a pixel, before the average of them is kept. */
export const SAMPLES = 8;

/** Where in its pixel frame `i` samples the scene, from -0.5 to 0.5: the Halton sequence spreads any run of them evenly. */
export function jitter(i: number): readonly [x: number, y: number] {
  const halton = (base: number) => {
    let at = 0, share = 1;
    for (let n = (i % 16) + 1; n > 0; n = Math.floor(n / base)) at += (share /= base) * (n % base);
    return at - 0.5;
  };
  return [halton(2), halton(3)];
}

/** A 4 × 4 matrix by rows. */
export type Matrix = readonly number[];

function inverse(matrix: Matrix): Matrix {
  const rows = [0, 1, 2, 3].map(r => [...matrix.slice(r * 4, r * 4 + 4), ...[0, 1, 2, 3].map(c => Number(r === c))]);
  for (let c = 0; c < 4; c++) {
    const best = rows.slice(c).reduce((a, b) => (Math.abs(b[c]!) > Math.abs(a[c]!) ? b : a));
    rows.splice(rows.indexOf(best), 1);
    rows.splice(c, 0, best.map(v => v / best[c]!));
    for (const [r, row] of rows.entries()) if (r !== c) rows[r] = row.map((v, i) => v - row[c]! * rows[c]![i]!);
  }
  return rows.flatMap(row => row.slice(4));
}

/** Takes a point on the screen now to where it was in `past`. By columns, as WebGL wants it. */
export function reprojection(now: Matrix, past: Matrix, out: Float32Array) {
  const back = inverse(now);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++) out[c * 4 + r] = [0, 1, 2, 3].reduce((sum, i) => sum + past[r * 4 + i]! * back[i * 4 + c]!, 0);
  return out;
}

export const POUR = `#version 300 es
precision highp float;
uniform sampler2D picture;
out vec4 result;
void main(){result=texelFetch(picture,ivec2(gl_FragCoord.xy),0);}`;

/** Blends the new picture into the last one, moved to where the camera now sees it. Its alpha is the shade where surfaces meet, kept apart for the last pass to apply. */
export const STEADY = `#version 300 es
precision highp float;
uniform sampler2D picture;
uniform sampler2D past;
uniform highp sampler2D sceneDepth;
uniform mat4 again;
// A cabin round the eye keeps to the nearer half of the depth range and moves with the eye, not with the scene.
uniform mat4 inside;
uniform bool seated;
uniform float keep;
uniform float turn;
// Pixels across one unit of the world, at a distance of one unit when riding.
uniform float pixels;
uniform float depthRange;
uniform bool riding;
out vec4 result;
float away(float z){if(seated&&z<.5)return .025/(1.-2.*z);return riding?.04/max(.00001,1.-z):depthRange*z;}
vec3 toTone(vec3 c){return vec3(dot(c,vec3(.25,.5,.25)),dot(c,vec3(.5,0.,-.5)),dot(c,vec3(-.25,.5,-.25)));}
vec3 toColor(vec3 c){float t=c.x-c.z;return vec3(t+c.y,c.x+c.z,t-c.y);}
// Catmull-Rom in five bilinear taps. Plain bilinear history would blur a little more with every frame.
vec3 before(vec2 uv,vec2 size){
  vec2 at=uv*size,mid=floor(at-.5)+.5,f=at-mid;
  vec2 w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f),w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f);
  vec2 w=w1+w2,a=(mid-1.)/size,b=(mid+w2/w)/size,c=(mid+2.)/size;
  vec4 sum=vec4(textureLod(past,vec2(b.x,a.y),0.).rgb,1.)*w.x*w0.y
          +vec4(textureLod(past,vec2(a.x,b.y),0.).rgb,1.)*w0.x*w.y
          +vec4(textureLod(past,b,0.).rgb,1.)*w.x*w.y
          +vec4(textureLod(past,vec2(c.x,b.y),0.).rgb,1.)*w3.x*w.y
          +vec4(textureLod(past,vec2(b.x,c.y),0.).rgb,1.)*w.x*w3.y;
  return sum.rgb/sum.a;
}
// How far a surface bends toward the eye between opposite points. A plane, however steep, gives none.
float corner(vec2 uv,vec2 d,float z,float radius){
  vec2 dz=(z-vec2(away(textureLod(sceneDepth,uv+d,0.).x),away(textureLod(sceneDepth,uv-d,0.).x)))/radius;
  vec2 slope=dz*inversesqrt(1.+dz*dz);
  return (1.-smoothstep(1.6,4.,max(dz.x,dz.y)))*max(0.,slope.x+slope.y-.06);
}
void main(){
  ivec2 at=ivec2(gl_FragCoord.xy);
  vec2 size=vec2(textureSize(picture,0)),texel=1./size,uv=gl_FragCoord.xy*texel;
  vec4 drawn=texelFetch(picture,at,0);
  vec3 fresh=drawn.rgb;
  float raw=texelFetch(sceneDepth,at,0).x,z=away(raw);
  float shaded=1.;
  bool cabin=seated&&raw<.5;
  float wide_=cabin?.030:.30,reach=wide_*pixels/(riding?z:1.);
  if(raw<.99999&&reach>1.5){
    float spin=6.2831853*fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+turn);
    float wide=min(reach,.12*size.y),sum=0.;
    vec2 d=vec2(cos(spin),sin(spin));
    // Two directions each frame: over a few of them the turning covers the rest.
    for(int i=0;i<2;i++){
      float r=max(1.5,wide*(.18+.42*float(i)+.40*fract(spin)));
      sum+=2.*corner(uv,d*r*texel,z,wide_*r/reach);
      d=vec2(-d.y,d.x);
    }
    // What glows is not dimmed by what stands around it.
    shaded=1.-min(.62,.44*sum)*(1.-smoothstep(.30,.75,max(fresh.r,max(fresh.g,fresh.b))));
  }
  vec3 here=toTone(fresh),mean=here,square=here*here;
  float still=drawn.a,nearest=raw;vec2 from=vec2(0.);
  ivec2 last=ivec2(size)-1;
  for(int i=0;i<4;i++){
    ivec2 to=i==0?ivec2(1,1):i==1?ivec2(-1,1):i==2?ivec2(1,-1):ivec2(-1),beside=clamp(at+to,ivec2(0),last);
    vec4 other=texelFetch(picture,beside,0);
    still=min(still,other.a);
    vec3 c=toTone(other.rgb),e=toTone(texelFetch(picture,clamp(at+ivec2(to.x+to.y,to.y-to.x)/2,ivec2(0),last),0).rgb);
    mean+=c+e;square+=c*c+e*e;
    // An edge moves with whatever is in front.
    float d=texelFetch(sceneDepth,beside,0).x;
    if(d<nearest){nearest=d;from=vec2(to);}
  }
  mean/=9.;
  vec3 spread=1.25*sqrt(max(vec3(0.),square/9.-mean*mean));
  vec2 edge=2.*(uv+from*texel)-1.;
  vec4 old=seated&&nearest<.5?inside*vec4(edge,4.*nearest-1.,1.):again*vec4(edge,2.*nearest-1.,1.);
  if(keep==0.||old.w<=0.){result=vec4(fresh,shaded);return;}
  vec2 was=.5*old.xy/old.w+.5-from*texel;
  if(was!=clamp(was,vec2(0.),vec2(1.))){result=vec4(fresh,shaded);return;}
  // Nothing may come out of the past that the picture around this point no longer shows.
  vec3 held=clamp(toTone(before(was,size)),mean-spread,mean+spread);
  float dark=clamp(textureLod(past,was,0.).a,shaded-.34,shaded+.34);
  // Eight bits would swallow the last small steps toward the new color, so each pixel rounds up or down by chance.
  float chance=(fract(52.982*fract(dot(gl_FragCoord.xy+47.*turn,vec2(.06711056,.00583715))))-.5)/255.;
  // What moves by itself has left its past behind.
  float lean=keep*mix(.55,1.,still);
  result=vec4(mix(fresh,toColor(held),lean),mix(shaded,dark,keep))+chance;
}`;
