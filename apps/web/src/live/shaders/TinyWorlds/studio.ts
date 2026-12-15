// Orthographic ray on the tabletop. The shadow follows the model as the camera orbits.
export const tabletop = `
float tableShadow(vec2 p, float floorY) {
  float depth=((floorY-center.x)*view.z-p.y)/view.w+center.y;
  vec2 q=abs(p.x*vec2(view.x,-view.y)+depth*view.yx)-vec2(10.,9.);
  float d=length(max(q,0.))+min(max(q.x,q.y),0.);
  return .27*exp(-max(d,0.)*1.24)+.1*exp(-max(d,0.)*.34);
}
float timber(vec3 p,vec3 n) {
  vec2 v=vec2(p.x+p.z,p.y+.21*p.z);
  if(abs(n.y)>.72) v=vec2(p.x,p.z);
  vec2 warp=texture(grain,v*vec2(.021,.048)).rg;
  float knot=sin(v.x*1.38+sin(v.y*2.9))*.035;
  float y=v.y+warp.x*.081+knot+.018*sin(v.x*3.+v.y*8.);
  float w=texture(grain,vec2(v.x*.016,y*.13)).r;
  return (w-.5)*.29+sin(y*56.)*.066*max(0.,1.-fwidth(y)*12.);
}
float cover(vec3 p,vec3 n) {
  vec3 q=p+n*.21;
  vec3 at=vec3(.5+q.xz/32., (26.85-q.y)/32.);
  vec2 v=vec2(.004,.0);
  float o=0.;
  for(int i=0;i<6;i++){
    o+=texture(overhead,at+vec3(v,0.));
    v=mat2(-.94,.81,-.81,-.94)*v;
  }
  return o/6.;
}
`;

export const paperGrain = `
float tooth() {
  return fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
}
vec3 printWood(vec2 uv, vec3 c) {
  float l=log2(float(textureSize(picture,0).y));
  vec3 glow=max(vec3(0.),textureLod(picture,uv,l-6.).rgb-vec3(.83,.54,.33));
  return c+glow*vec3(.22,.12,.06)+.036*tooth();
}
`;

export const paper = `${paperGrain}
vec3 finish(vec2 uv,vec3 c){return printWood(uv,c);}
`;
