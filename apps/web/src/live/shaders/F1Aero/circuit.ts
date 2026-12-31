import { linkProgram, uniformsOf } from "@/live/kit/glCanvas";
import type { Shot } from "./framing";
import { mix, smooth } from "./maths";
import { meshBuffer } from "./meshBuffer";
import type { RaceCar } from "./raceCar";
import { lapLength, station } from "./silverstone";

export const circuitVertex = `#version 300 es
layout(location=0) in vec3 pos;
layout(location=1) in vec3 paint;
uniform vec4 pose;
uniform vec3 across, up, forward, eye;
uniform vec2 scale;
out vec2 uv;
out vec3 ray;
out float tag;
void main(){
  uv=paint.xy;
  tag=paint.z;
  if(tag<0.){
    ray=forward+across*pos.x/scale.x+up*pos.y/scale.y;
    gl_Position=vec4(pos.xy,.999998,1.);
    return;
  }
  vec2 d=pos.xy-pose.xy;
  ray=vec3(-1.7-dot(d,pose.zw),pos.z,d.x*pose.w-d.y*pose.z)-eye;
  float z=dot(ray,forward);
  // Reserve the last few thousand depth values for scenery behind the cached shell.
  gl_Position=vec4(scale*vec2(dot(ray,across),dot(ray,up)),z-.012,z);
}`;

export const circuitFragment = `#version 300 es
precision highp float;
uniform sampler2D atlas;
uniform float blur;
uniform bool real;
in vec2 uv;
in vec3 ray;
in float tag;
out vec4 color;
float line(float d,float width,float px){
  return (1.-smoothstep(width-.5*px,width+.5*px,abs(d)))*min(1.,2.*width/px);
}
float noise(vec2 p){
  vec3 s=fract(vec3(p.xyx)*.1031);
  s+=dot(s,s.yzx+33.33);
  return fract((s.x+s.y)*s.z);
}
void main(){
  int kind=int(floor(tag+.5));
  vec3 mist=vec3(.84,.88,.9);
  vec3 c;
  if(kind<0){
    float rise=normalize(ray).y;
    c=rise<0.?vec3(.38,.49,.27):mix(mist,vec3(.27,.54,.8),smoothstep(0.,.42,rise));
  }else if(kind==0){
    float s=uv.x, x=uv.y, w=abs(x);
    float px=max(.01,fwidth(x)),travel=max(fwidth(s),blur);
    float grit=noise(floor(vec2(s*1.8,x*13.)))-.5;
    float streak=noise(floor(vec2(s*.1,x*9.)))-.5;
    float join=line(abs(mod(s,25.)-12.5),.075,travel);
    float light=.92+.07*sin(s*.042)+.01*sin(s*.74);
    float rubber=exp(-pow(abs(w-.87)*2.,2.));
    vec3 asphalt=vec3(.32,.33,.35)*light-.049*rubber-.12*join+.042*streak+.075*grit*(1.-smoothstep(1.,5.,travel));
    vec3 grass=vec3(.38,.51,.24)+.04*sin(s*.24)+.06*grit;
    c=mix(asphalt,grass,smoothstep(7.,7.+px,w));
    float stripe=mix(smoothstep(-.06,.06,sin(s*2.094)),.5,smoothstep(.3,2.,travel));
    float kerb=smoothstep(7.,7.+px,w)*(1.-smoothstep(8.3,8.3+px,w));
    c=mix(c,mix(vec3(.095),vec3(.89),stripe),kerb);
    c=mix(c,vec3(.87,.11,.12),line(w-8.52,.21,px));
    float mark=line(w-6.88,.12,px);
    if(s<230.||s>5795.){
      float grid=s>5795.?s-5891.:s;
      float slot=mod(grid+sign(x)*4.,16.);
      mark=max(mark,line(grid-3.,.28,travel));
      if(grid<125.&&slot<4.5)mark=max(mark,max(line(abs(w-3.)-1.1,.065,px),line(slot-4.3,.1,travel)*step(abs(w-3.),1.1)));
    }
    c=mix(c,vec3(.96),mark);
  }else{
    vec4 sampleInk=texture(atlas,vec2(uv.x,(float(kind-1)+.025+.95*uv.y)/8.));
    if(sampleInk.a<.45)discard;
    c=sampleInk.rgb;
  }
  if(kind>=0)c=mix(c,mist,.72*smoothstep(30.,490.,length(ray)));
  if(!real)c=vec3(dot(c,vec3(.26,.66,.08)))*.73;
  color=vec4(c,1.);
}`;

// One repeating, mipmapped strip per surface, including the silhouettes.
function paintAtlas() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d")!;
  function rect(x: number, y: number, w: number, h: number, color: string) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
  let seed = 17;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  rect(0, 0, 512, 128, "#172731");
  rect(0, 8, 512, 5, "#c6ced1");
  rect(0, 105, 512, 23, "#313739");
  for (let x = 0; x < 512; x += 128) rect(x, 0, 2, 128, "#070f16");
  rect(0, 128, 512, 128, "#8a9da631");
  for (let x = 0; x < 512; x += 128) rect(x, 128, 6, 128, "#3f494d");
  for (let y = 132; y < 256; y += 37) rect(0, y, 512, 2, "#6b7579");
  rect(0, 256, 512, 128, "#313945");
  const shirts = ["#e9ebf0", "#d85a2d", "#ce2226", "#161930", "#f69737", "#aec0c6"];
  for (let y = 258; y < 382; y += 8) {
    for (let x = 0; x < 512; x += 6) rect(x + random() * 3, y, 4, 6, shirts[Math.floor(random() * shirts.length)]!);
    rect(32, y, 10, 3, "#889498");
  }
  rect(0, 384, 512, 128, "#cad1d0");
  rect(0, 389, 512, 55, "#435c6a");
  rect(0, 427, 512, 16, "#233846");
  rect(0, 456, 512, 56, "#192028");
  for (let x = 0; x < 512; x += 64) {
    rect(x, 389, 2, 55, "#a2afb3");
    rect(x, 453, 6, 60, "#7f8e98");
    rect(x + 7, 457, 56, 4, x % 128 ? "#e7742e" : "#428994");
  }
  rect(0, 512, 512, 128, "#e4ebed");
  rect(0, 530, 512, 110, "#788594");
  rect(0, 548, 512, 92, "#374551");
  for (let x = 0; x < 512; x += 64) rect(x, 549, 4, 91, "#657585");
  for (let i = 0; i < 300; i++) {
    const x = random() * 512, y = 690 + random() * 69;
    ctx.beginPath();
    ctx.arc(x, y, 8 + random() * 24, 0, Math.PI * 2);
    ctx.fillStyle = ["#3b5834", "#354934", "#5c703b", "#52683b"][i % 4]!;
    ctx.fill();
  }
  rect(0, 768, 512, 128, "#142a40");
  rect(0, 880, 512, 8, "#f2383b");
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.font = "italic bold 62px Helvetica, sans-serif";
  ctx.fillText("SILVERSTONE", 256, 853);
  rect(0, 896, 512, 128, "#f4f5ee");
  ctx.fillStyle = "#14181c";
  ctx.font = "bold 100px Helvetica, sans-serif";
  for (let i = 0; i < 3; i++) ctx.fillText(String(150 - i * 50), 85 + i * 171, 995, 155);
  return canvas;
}

export function scenery() {
  const vertices: number[] = [], indices: number[] = [];
  const ranges: number[] = [];
  function quad() {
    const i = vertices.length / 6 - 4;
    indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
  }
  function point(at: number, offset: number, height: number, u: number, v: number, kind: number) {
    const p = station(at);
    vertices.push(p.x - p.dy * offset, p.y + p.dx * offset, height, u, v, kind);
  }
  function board(at: number, x: number, end: number, top: number, bottom: number, kind: number, from = 0, to = 1) {
    point(at, x, top, from, 0, kind);
    point(at, end, top, to, 0, kind);
    point(at, x, bottom, from, 1, kind);
    point(at, end, bottom, to, 1, kind);
    quad();
  }
  for (let s = 0; s < lapLength; s += 6) {
    ranges.push(indices.length);
    const end = Math.min(s + 6, lapLength);
    for (const at of [s, end]) {
      for (const side of [-1, 1]) point(at, side * 19, 0, at, side * 19, 0);
    }
    quad();
    for (const side of [-1, 1]) {
      function strip(base: number, top: number, bottom: number, kind: number, repeat: number, lean = 0) {
        for (const at of [s, end]) {
          const width = kind === 1 || kind === 2 ? 15 - 4 * Math.max(smooth((300 - at) / 70), smooth((at - 5780) / 70)) : base;
          point(at, side * (width + lean), top, at / repeat, 0, kind);
          point(at, side * width, bottom, at / repeat, 1, kind);
        }
        quad();
      }
      const pit = s < 246 || s > 5840;
      const outside = station(s).bend * side < 0;
      strip(0, 1.15, 0, 1, 9);
      strip(0, 4.2, 1.15, 2, 16, -.3);
      if (pit && side === 1) {
        strip(23, 12, 0, 4, 42);
        strip(18, 14 + 4 * Math.sin(s / 38), 11.8, 5, 32, 6);
      } else if ((side === -1 && (pit || s >= 2700 && s < 3180 || s > 4910 && s < 5190 || s > 5570)) ||
        (side === 1 && (s > 1890 && s < 2050 || s > 3720 && s < 3960 || s > 820 && s < 970))) {
        strip(24, 13, 1, 3, 45, 16);
        strip(23, 16, 14, 5, 26, 17);
        strip(23, 14, 13, 5, 26);
      } else if (outside || Math.cos(s / 130) > 0) strip(42, 12 + 3 * Math.sin(s / 26), 0, 6, 78);
    }
    if ([174, 1482, 2790, 4452, 5310].includes(s)) {
      board(s, -13, 13, 9, 6, 7);
      for (const side of [-1, 1]) board(s, side * 12, side * 13, 6, 0, 5);
    }
    for (const turn of [900, 1950, 3090, 5040, 5520]) {
      const j = (s - turn + 150) / 48;
      if (j === 0 || j === 1 || j === 2) {
        const side = turn === 1950 || turn === 5520 ? 1 : -1;
        board(s, side * 11 - 1, side * 11 + 1, 2, .5, 8, j / 3, (j + 1) / 3);
      }
    }
  }
  ranges.push(indices.length);
  const sky = vertices.length / 6;
  for (const [x, y] of [[-1, -1], [3, -1], [-1, 3]]) vertices.push(x!, y!, 0, 0, 0, -1);
  indices.push(sky, sky + 1, sky + 2);
  return { vertices, indices, ranges };
}

export function circuit(gl: WebGL2RenderingContext) {
  const program = linkProgram(gl, circuitVertex, circuitFragment);
  if (!program) return null;
  const u = uniformsOf(gl, program, ["across", "up", "forward", "eye", "scale", "pose", "atlas", "real", "blur"]);
  const mesh = meshBuffer(gl, [3, 3]);
  const data = scenery();
  const { ranges } = data;
  mesh.upload(data);
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE13);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paintAtlas());
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.activeTexture(gl.TEXTURE1);
  gl.useProgram(program);
  gl.uniform1i(u.atlas, 13);
  return {
    draw(shot: Shot, car: RaceCar, real: boolean, elapsed: number) {
      const { distance, offset, heading, speed } = car.state;
      const i = Math.floor(distance), t = distance - i;
      const a = station(i), b = station(i + 1);
      const dx = mix(a.dx, b.dx, t), dy = mix(a.dy, b.dy, t);
      const x = mix(a.x, b.x, t) - dy * offset, y = mix(a.y, b.y, t) + dx * offset;
      const c = Math.cos(heading), s = Math.sin(heading);
      gl.useProgram(program);
      gl.uniform4f(u.pose, x, y, dx * c - dy * s, dy * c + dx * s);
      gl.uniform3fv(u.across, shot.across);
      gl.uniform3fv(u.forward, shot.forward);
      gl.uniform3fv(u.up, shot.up);
      gl.uniform3fv(u.eye, shot.eye);
      gl.uniform2f(u.scale, shot.scale / shot.aspect, shot.scale);
      gl.uniform1i(u.real, real ? 1 : 0);
      gl.uniform1f(u.blur, speed * elapsed * .001);
      const start = Math.floor(distance / 6) - 12, end = start + 112, count = ranges.length - 1;
      if (start < 0) mesh.draw(ranges[count + start], ranges[count]);
      mesh.draw(ranges[Math.max(0, start)], ranges[Math.min(end, count)]);
      if (end > count) mesh.draw(0, ranges[end - count]);
      mesh.draw(ranges[count]);
    },
    dispose() {
      gl.deleteTexture(tex);
      mesh.dispose();
      gl.deleteProgram(program);
    },
  };
}
