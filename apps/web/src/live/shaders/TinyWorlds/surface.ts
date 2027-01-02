// A flat triangle stores zero. Smooth vertices carry three signed components in one attribute.
export const NORMAL_VERTEX = `
layout(location=3) in float normalCode;
out vec3 sculpt;
vec3 unpackNormal(){
  if(normalCode==0.)return vec3(0.);
  uint code=uint(normalCode);
  vec2 at=(vec2(code&4095u,code>>12u)-2048.)/2047.;
  vec3 n=vec3(at,1.-abs(at.x)-abs(at.y));
  n.xy-=sign(n.xy)*max(0.,-n.z);
  return normalize(n);
}`;

export const NORMAL_FRAGMENT = `
in vec3 sculpt;
vec3 surfaceNormal(vec3 p){
  vec3 face=normalize(cross(dFdx(p),dFdy(p)));
  if(dot(sculpt,sculpt)<.01)return face;
  return faceforward(normalize(sculpt),-face,sculpt);
}`;

// Incoming irradiance is linear. Pigment swatches enter and leave the renderer in display space.
export const FINISHES = `
// Reconstruct local surface relief from a filtered value in model units.
// The screen-space tangent frame also works on rotated, unwrapped carvings.
vec3 reliefNormal(vec3 p,vec3 n,float height){
  vec3 u=dFdx(p),v=dFdy(p);
  vec3 a=cross(v,n),b=cross(n,u);
  float determinant=dot(u,a);
  vec3 slope=(dFdx(height)*a+dFdy(height)*b)*sign(determinant);
  float area=max(abs(determinant),1.e-10);
  return normalize(n-slope/max(area,3.*length(slope)));
}
float fifth(float a){float b=a*a;return b*b*a;}
vec3 studioLight(vec3 tint,vec3 n,vec3 v,vec3 l,vec3 sunColor,vec3 ambient,float roughness,float metal) {
  vec3 h=normalize(v+l);
  float nl=max(dot(n,l),0.);
  float nv=max(dot(n,v),.001);
  float nh=max(dot(n,h),0.);
  float alpha=roughness*roughness;
  // A highlight smaller than the pixel footprint should broaden as it recedes.
  vec3 dx=dFdx(n),dy=dFdy(n);
  float a2=alpha*alpha+min(.036,.083*(dot(dx,dx)+dot(dy,dy)));
  float b=nh*nh*(a2-1.)+1.;
  float distribution=a2/max(.00001,3.14159*b*b);
  float vis=.5/max(.001,nl*mix(nv,1.,alpha)+nv*mix(nl,1.,alpha));
  vec3 base=tint*tint;
  vec3 f0=mix(vec3(.04),base,metal);
  vec3 f=mix(f0,vec3(1.),fifth(1.-max(dot(h,v),0.)));
  vec3 spec=distribution*vis*f;
  vec3 diffuse=(1.-metal)*base;
  vec3 reflected=reflect(-v,n);
  float softbox=smoothstep(.06-roughness*.49,.12+roughness*.68,reflected.y);
  vec3 env=mix(ambient*.24,ambient*1.85+.04,softbox);
  vec3 rim=mix(f0,max(f0,vec3(1.-roughness)),fifth(1.-nv));
  vec3 light=diffuse*ambient+env*rim+sunColor*nl*(diffuse*(1.-f)+spec);
  return sqrt(max(light,vec3(0.)));
}
vec3 printHighlights(vec3 c){
  vec3 over=max(c-.754,0.);
  return min(c,vec3(.754))+.246*over/(.246+over);
}
`;
