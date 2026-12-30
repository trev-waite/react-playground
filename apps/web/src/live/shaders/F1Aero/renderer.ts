import { beginLink, uniformsOf } from "@/live/kit/glCanvas";
import type { Batch } from "./batch";
import { chassisSteps } from "./bodyMesh";
import { throatX } from "./car";
import { fieldRide, isAir } from "./carField";
import { graphics } from "./decals";
import { draft } from "./draft";
import { driveRatio, finalDrive } from "./drivetrain";
import { wingBuffer } from "./flapMesh";
import { BACK, flapBox, frameShot, rayThrough } from "./framing";
import { frozenScene, type ShadowAtlas } from "./frozenScene";
import type { interior } from "./interior";
import { mix, smooth, tau, type V } from "./maths";
import type { Selection } from "./parts";
import { partPicker } from "./partPicker";
import { meshBuffer, type MeshBuffer } from "./meshBuffer";
import { bodyLayout, mesher } from "./mesher";
import { pacing } from "./pacing";
import { pressurePaint } from "./pressurePaint";
import { contourFragment, dyeFragment, dyeVertex, finishFragment, fragment, projection, shadowFragment, shadowVertex, vertex } from "./shaders";
import { frontCutoff, rearCutoff, shadowRanges } from "./shadowRanges";
import { slices } from "./slices";
import { solve } from "./solve";
import { buildStreamlines, flowBuffer, phasePeriod, traceCount, wakeTraces } from "./streamlines";
import { type AxleRange, identityFrame, runningFrames, steeredFrame, steeredParts } from "./suspension";
import { channels, type Tone, toneColors, tones } from "./tones";
import { rearTyre, rollingRatio } from "./tyres";
import { axleName, perches, type Settings, showsShut, type View } from "./views";
import { volumeRide } from "./volumeFlow";
import { vortexFragment, vortexPass, vortexVertex } from "./vortexFilaments";
import { vortexLabels } from "./vortexLabels";
import { vortexSources } from "./vortexSources";
import { motionField, wakeAmplitude } from "./wake";

type Interior = ReturnType<typeof interior>;

// Particles drift at 2.4% of the car's speed, so the eye can follow them.
const SLOW_MOTION = 0.024;
/** How long the view must hold still before a machine that lags stops to draw it in full, in milliseconds. */
const LAG_REST = 300;
/** How many paints after a resize the car waits to be antialiased, since a flying card may resize it again. */
const STEADY = 4;

/** The box of the car the shadow map covers: its centre and its size, tight around the part on show. */
function lightFrameFor(drive: Settings["drive"]): [number, number, number, number] {
  switch (drive?.study) {
    case "Front axle":
      return [3.06, 0.2, 1.65, 0.78];
    case "Rear axle":
      return [-0.02, 0.2, 1.65, 0.78];
    case "V6":
      return drive.cutaway ? [0.74, 0.19, 2.3, 2] : [0.39, 0.19, 1.15, 2];
    case "Battery":
      return [1.34, 0.1, 1.55, 2.7];
    case "Gearbox":
      return [0.18, 0.17, 1.75, 2.8];
    case "Cockpit":
      return [2.42, 0, 0.62, 0.8];
    default:
      return [1.78, 0, 0.321, 0.53];
  }
}

/** Builds what draws the car and the air around it, in slices. Null when the browser cannot run the shaders. */
export function* renderer(gl: WebGL2RenderingContext, canvas: HTMLCanvasElement, status: HTMLElement, tags: HTMLElement, spots: HTMLElement, view: View, { maxDpr, resolution }: { maxDpr: number; resolution: number }) {
  const cover = `#version 300 es
void main(){
  gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
}`;
  // The browser compiles the shaders while the car is built here.
  const links = {
    picking: beginLink(gl, vertex, `#version 300 es
precision highp float;
uniform float id;
out vec4 color;
void main(){color=vec4(id,0.,0.,1.);}`),
    solid: beginLink(gl, vertex, fragment),
    flow: beginLink(gl, dyeVertex, dyeFragment),
    vortex: beginLink(gl, vortexVertex(projection, -throatX), vortexFragment),
    shadow: beginLink(gl, shadowVertex, shadowFragment),
    backdrop: beginLink(
      gl,
      cover,
      `#version 300 es
precision highp float;
uniform highp sampler2D sceneDepth;
uniform sampler2D exterior;
out vec4 color;
void main(){
  ivec2 pixel=ivec2(gl_FragCoord.xy);
  gl_FragDepth=texelFetch(sceneDepth,pixel,0).r;
  color=texelFetch(exterior,pixel,0);
}`,
    ),
    contour: beginLink(gl, cover, contourFragment),
  };
  const pack = (part: Batch) => ({ vertices: new Float32Array(part.vertices), indices: new Uint32Array(part.indices) });
  yield;
  const wings = wingBuffer();
  yield;
  const car = mesher();
  yield* chassisSteps(car);
  yield;
  const { panels, axleParts, sections, grids } = car,
    shell = pack(car);
  car.vertices.length = car.indices.length = 0;
  yield;
  const shadow = shadowRanges(shell);
  yield;
  const shadowStart = shell.indices.length,
    shadowSplit = shadowStart + shadow.split;
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  if (parallel)
    for (const link of Object.values(links))
      while (link && !gl.getProgramParameter(link.program, parallel.COMPLETION_STATUS_KHR) && !gl.isContextLost()) yield true;
  const solid = links.solid?.finish() ?? null,
    picking = links.picking?.finish() ?? null,
    flow = links.flow?.finish() ?? null,
    vortexProgram = links.vortex?.finish() ?? null,
    shadowProgram = links.shadow?.finish() ?? null,
    backdrop = links.backdrop?.finish() ?? null,
    contour = links.contour?.finish() ?? null;
  if (!solid || !picking || !flow || !vortexProgram || !shadowProgram || !backdrop || !contour) {
    gl.deleteProgram(picking);
    gl.deleteProgram(contour);
    gl.deleteProgram(vortexProgram);
    gl.deleteProgram(solid);
    gl.deleteProgram(flow);
    gl.deleteProgram(shadowProgram);
    gl.deleteProgram(backdrop);
    return null;
  }
  const names = [
    "volume",
    "meanWake",
    "quiet",
    "cycle",
    "motion",
    "gain",
    "handoff",
    "eye",
    "up",
    "across",
    "forward",
    "scale",
    "ride",
    "pitch",
    "time",
    "hardwareDepth",
    "sceneDepth",
    "pixelHeight",
    "marks",
    "depthMap",
  ] as const;
  // The wake holds still until its recorded motion arrives.
  const history = gl.createTexture();
  const recording = [12, 12, 220] as const;
  function record(texels: Uint8Array) {
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_3D, history);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, ...recording, 0, gl.RGBA, gl.UNSIGNED_BYTE, texels);
    gl.activeTexture(gl.TEXTURE0);
  }
  record(new Uint8Array(4 * recording[0] * recording[1] * recording[2]).fill(128));
  gl.activeTexture(gl.TEXTURE3);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
    gl.texParameteri(gl.TEXTURE_3D, axis, gl.CLAMP_TO_EDGE);
  gl.activeTexture(gl.TEXTURE0);
  const cache = frozenScene(gl);
  gl.useProgram(backdrop);
  gl.uniform1i(gl.getUniformLocation(backdrop, "sceneDepth"), 2);
  gl.uniform1i(gl.getUniformLocation(backdrop, "exterior"), 4);
  gl.useProgram(contour);
  gl.uniform1i(gl.getUniformLocation(contour, "image"), 5);
  gl.uniform1i(gl.getUniformLocation(contour, "sceneDepth"), 6);
  const contourUniforms = uniformsOf(gl, contour, [...names, "reach", "stride"]);
  const placed = ["mount", "ride", "pitch", "lightFrame", "joints", "shift"] as const;
  const shadowUniforms = uniformsOf(gl, shadowProgram, placed);
  function carSkin(program: WebGLProgram) {
    gl.useProgram(program);
    const skin = {
      program,
      ...uniformsOf(gl, program, [...names, ...placed, "art", "dash", "tireSpin", "shadowLag", "sky", "flaps", "accent", "cockpit", "selectedGear"]),
    };
    gl.uniformMatrix4fv(skin.mount, false, identityFrame);
    return skin;
  }
  const picker = partPicker(gl, picking);
  const pickUniforms = carSkin(picking);
  let drawParts: (() => void) | undefined;
  const fullSkin = carSkin(solid);
  const air = uniformsOf(gl, flow, names);
  const vortexRenderer = vortexPass(gl, vortexProgram, meshBuffer(gl, [3, 3, 4], gl.TRIANGLE_STRIP));
  const swirl = uniformsOf(gl, vortexProgram, names);
  const wakeMesh = meshBuffer(gl, [3, 3], gl.TRIANGLE_STRIP);
  let wakeKey = "";
  const body = meshBuffer(gl, bodyLayout),
    wingMesh = meshBuffer(gl, bodyLayout),
    traces = meshBuffer(gl, [3, 3], gl.TRIANGLE_STRIP);
  const corners = [true, false].flatMap(front => [-1, 1].map(side => runningFrames(front, side)));
  const accent = { rear: 1, front: 0 };
  let tone: Tone | null = null;
  const toned = [solid, flow, contour];
  function tint(program: WebGLProgram, name: Tone) {
    const values = tones[name];
    gl.useProgram(program);
    for (const color of toneColors)
      gl.uniform3fv(gl.getUniformLocation(program, color + "Tone"), channels(values[color]));
    gl.uniform1i(gl.getUniformLocation(program, "painted"), name === "real" ? 1 : 0);
    gl.uniform3fv(gl.getUniformLocation(program, "glowTone"), values.glow);
    gl.uniform1f(gl.getUniformLocation(program, "followTone"), values.follow);
    gl.uniform1f(gl.getUniformLocation(program, "baseTone"), values.base);
    gl.uniform1f(gl.getUniformLocation(program, "depthTone"), values.depth);
  }
  function setTone(next: Tone) {
    if (next === tone) return;
    tone = next;
    for (const program of toned) tint(program, next);
  }
  // Chrome says when it draws without a GPU. Anywhere else a machine shows it by its frames.
  const named = gl.getExtension("WEBGL_debug_renderer_info");
  const pace = pacing(!!named && /swiftshader|llvmpipe|basic render/i.test(gl.getParameter(named.UNMASKED_RENDERER_WEBGL)));
  let still = 0,
    drewCar = false;
  /** Fewer triangles for the car, which a machine that lags draws while the view moves. */
  const drafting = slices(
    (function*() {
      body.uploadDraft(yield* draft(shell.vertices, grids));
    })(),
  );
  const finishes: Partial<Record<"real" | "line", { link: ReturnType<typeof beginLink>; skin?: typeof fullSkin }>> = {};
  /**
   * The current finish compiled on its own, once a machine has proved slow. Software WebGL works out every branch of a
   * shader for every pixel, so there the shared one costs two to three times as much. A GPU would gain nothing.
   */
  function finishSkin() {
    const kind = tone === "real" ? "real" : "line";
    if (!finishes[kind] && pace.slow) finishes[kind] = { link: beginLink(gl, vertex, finishFragment(kind === "real")) };
    const finish = finishes[kind];
    if (!finish?.link) return finish?.skin;
    if (parallel && !gl.getProgramParameter(finish.link.program, parallel.COMPLETION_STATUS_KHR)) return;
    const program = finish.link.finish();
    finish.link = null;
    if (!program) return;
    tint(program, tone!);
    toned.push(program);
    return (finish.skin = carSkin(program));
  }
  const contoured = gl.createFramebuffer(),
    contourImage = gl.createTexture();
  let stale = true,
    rough = false,
    sizing = 0,
    dirty: [number, number, number, number] | null = null;
  const contourReach = () => Math.max(2, Math.round(1.3 * Math.min(devicePixelRatio, maxDpr)));
  gl.useProgram(shadowProgram);
  gl.uniformMatrix4fv(shadowUniforms.mount, false, identityFrame);
  let crank = 0,
    shaft = 0,
    turboAngle = 0,
    turboRPM = 72000,
    spread = 0,
    lateralFocus = 0,
    centre = 0.44,
    room = 1,
    exhaustView = 0,
    seated = 0,
    turned = 0,
    lastCast: string | false = false,
    shownRide = -1,
    shownPitch = 0,
    lastPitch = 0;
  const flaps = { vertices: wings.vertices, indices: wings.indices };
  wingMesh.upload(flaps);
  body.upload({ vertices: shell.vertices, indices: shadow.indices });
  yield;
  const pressure = pressurePaint(
    gl,
    solid,
    { mesh: body, vertices: shell.vertices },
    { mesh: wingMesh, vertices: wings.rest },
    () => {
      body.draw(0, shadowStart);
      wingMesh.draw();
    },
  );
  let pressureShown = false;
  yield;
  const marks = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, marks);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, graphics());
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  // The second atlas keeps the shade of the parts that stand still.
  const [shadows, shellShadows] = [0, 1].map(() => {
    const depth = gl.createTexture(),
      target = gl.createFramebuffer();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, depth);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, resolution, resolution);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    return { depth, target };
  }) as [ShadowAtlas, ShadowAtlas];
  let shellShade = "";
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.enable(gl.DEPTH_TEST);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let disposed = false;
  let inside: Interior | undefined;
  // A wake whose motion cannot load still shows its mean flow.
  import("./wakeMotion").then(
    ({ wakeMotion }) => {
      if (!disposed) record(motionField(wakeMotion));
    },
    () => {},
  );
  let podStart = 0,
    podEnd = 0;
  let lastRide = -1,
    lastOpening = -1,
    lastFront = -1,
    flowKey = "";
  const camera = { ...view };
  let closer = 1;
  const perch: V = [...perches.Driver.eye];
  const staging = flowBuffer(traceCount);
  const wakeStage = flowBuffer(traceCount);
  let refining: ReturnType<typeof buildStreamlines> | undefined;
  let refineKey = "";
  let preparingKey = "";
  let phase = 0,
    cycle = 0,
    lastFrame = "";
  let volume: ReturnType<typeof solve> | undefined;
  let volumeKey = "",
    uploaded = false,
    volumeLabel = "";
  let pathCursor = 0;
  let preparing: ReturnType<typeof wakeTraces> | undefined;
  let warming = false;
  function prepareWake(state: Settings, until = Infinity) {
    const key = [state.focus, state.ride, state.opening, state.frontOpening ?? 0, state.speed].join("/");
    if (key === wakeKey) {
      preparing = undefined;
      return true;
    }
    if (!preparing) {
      preparingKey = key;
      preparing = wakeTraces({ ...state }, traceCount, wakeStage);
    }
    do {
      const result = preparing.next();
      if (result.done) {
        wakeMesh.upload(result.value);
        wakeKey = preparingKey;
        preparing = undefined;
        return wakeKey === key;
      }
    } while (performance.now() < until);
    return false;
  }
  function stopVolume() {
    preparing = undefined;
    pathCursor = 0;
    volume?.stop();
    volume = undefined;
    volumeKey = "";
    uploaded = false;
  }
  function volumeUpdate(key: string, state: Settings) {
    if (key !== volumeKey) {
      stopVolume();
      volumeKey = key;
      status.textContent = "Solving 3D flow…";
      volume = solve([shell, flaps], volumeRide(state.ride), traceCount);
    }
    const solved = volume?.read(3);
    if (!solved) return false;
    if (uploaded) status.textContent = volumeLabel;
    if (!uploaded) {
      // Build the wake and tunnel strips in separate slices before publishing.
      const deadline = performance.now() + 3;
      if (!prepareWake(state, deadline)) return false;
      if (!pathCursor) staging.reset();
      while (pathCursor < solved.paths.length) {
        if (performance.now() >= deadline) return false;
        const path = solved.paths[pathCursor++]!;
        const start = staging.begin();
        for (let k = 0; k < path.length; k += 5)
          staging.sample(
            path[k]!,
            path[k + 1]!,
            path[k + 2]!,
            path[k + 3]!,
            path[k + 4]!,
            smooth((path.length - k - 5) / 45),
          );
        staging.end(start, true);
      }
      traces.upload(staging.finish());
      volumeLabel = solved.residual > 0.0002 ? "3D flow · iteration limit" : "Volume";
      status.textContent = volumeLabel;
      uploaded = true;
      flowKey = "";
    }
    return true;
  }
  const labels = vortexLabels(canvas, tags);
  const shotOf = (view: View) =>
    frameShot(
      {
        view,
        centre,
        lateral: lateralFocus,
        exhaust: exhaustView,
        seated,
        perch: [perch[0], perch[1] + shownRide * 0.001, perch[2]],
        closer,
        room,
      },
      gl.drawingBufferWidth / gl.drawingBufferHeight,
    );
  /** The bodywork under a place on the canvas, given in clip units. Off the car, or before its field is here, the point level with what the camera turns about. */
  function pick(at: [number, number], open: boolean): V {
    const shot = shotOf(camera);
    const ray = rayThrough(shot, at);
    const field = open ? undefined : pressure.air();
    const ground = (shownRide - fieldRide) / 1000;
    const point = (d: number) => shot.eye.map((e, k) => e + ray[k]! * d) as V;
    if (field)
      for (let d = 0.6 * BACK; d < 1.6 * BACK; d += 0.01) {
        const [x, y, z] = point(d);
        if (y < 0) break;
        if (!isAir(field, x, y - ground, z)) return [x, y, z];
      }
    return point(BACK);
  }
  /** Draws a frame, and says whether another should follow. A page with other work to do gives the airflow less time. */
  function paint(state: Settings, elapsed: number, reduced: boolean, busy = false) {
    if (elapsed && drewCar) pace.frame(elapsed, busy);
    const { lags } = pace;
    const dt = Math.min(60, elapsed);
    // Where frames are long, what glides still arrives on time.
    const glideTime = Math.min(lags ? 250 : 60, elapsed);
    const { ride, view } = state;
    // The bodywork stays closed until what it covers has loaded.
    const opened = !!inside && (!state.drive || inside.build());
    const drive = opened ? state.drive : null;
    const study = drive?.study;
    const cockpit = study === "Cockpit";
    const { car } = state;
    const rolled = cockpit && !state.paused ? dt : 0;
    if (rolled) {
      car.step(rolled / 1000);
      shaft = (shaft + (Math.min(car.state.speed, 14) * dt * finalDrive) / (1000 * rearTyre.radius)) % (tau * 1000);
    }
    // In the cockpit the wings follow the driver's straight mode.
    const opening = cockpit ? car.state.flap : state.opening,
      frontOpening = cockpit ? car.state.flap : (state.frontOpening ?? 0);
    const factor = reduced ? 1 : 1 - Math.exp(-glideTime * 0.019);
    let moving = false,
      jumped = false;
    for (const key of ["yaw", "pitch", "zoom", "target", "panX", "panY", "panZ"] as const) {
      const delta = view[key] - camera[key];
      if (Math.abs(delta) < 0.00045 || reduced) {
        jumped ||= Math.abs(delta) >= 0.00045;
        camera[key] = view[key];
      }
      else {
        camera[key] += factor * delta;
        moving = true;
      }
    }
    const assembling = study === "Assembly" || cockpit;
    const axle = axleName(study);
    const explode = drive && !cockpit ? drive.spread * 0.01 : 0;
    const aim = study
      ? {
          Assembly: 0.34,
          V6: drive?.cutaway ? 0.266 : 0.316,
          Battery: 0.183,
          Gearbox: 0.245,
          "Front axle": 0.355,
          "Rear axle": 0.355,
          Cockpit: 0.526,
        }[study]
      : 0.44;
    const approach = (from: number, to: number, share = factor) => {
      if (reduced || Math.abs(from - to) < 0.0004) return to;
      moving = true;
      return mix(from, to, share);
    };
    spread = approach(spread, explode);
    accent.rear = state.accent === "rear" ? 1 : 0;
    accent.front = 1 - accent.rear;
    setTone(state.tone);
    centre = approach(centre, aim);
    // The car turns no faster than the controls slide.
    room = approach(room, busy ? 1 : state.room, 1 - Math.exp(-glideTime * 0.011));
    lateralFocus = approach(lateralFocus, drive?.brakes ? (study === "Front axle" ? 0.559 : 0.496) : 0);
    seated = approach(seated, cockpit ? 1 : 0);
    turned = approach(turned, cockpit && drive?.perch === "Paddles" ? 1 : 0);
    const place = perches[drive?.perch ?? "Driver"].eye;
    for (const k of [0, 1, 2] as const) perch[k] = approach(perch[k], place[k]);
    exhaustView = approach(exhaustView, study === "V6" && !drive?.cutaway ? 1 : 0);
    // The sprung mass eases to each new loaded ride height instead of jumping.
    const attitude = drive ? 0 : state.pitch;
    if (shownRide < 0 || reduced || (Math.abs(shownRide - ride) < 0.05 && Math.abs(shownPitch - attitude) < 1e-5)) {
      shownRide = ride;
      shownPitch = attitude;
    } else {
      shownRide = mix(shownRide, ride, factor);
      shownPitch = mix(shownPitch, attitude, factor);
      moving = true;
    }
    const running = !!drive && !state.paused && (!assembling || cockpit || spread > 0.01);
    if (drive && running && !cockpit) {
      const seconds = (drive.play * dt) / 100000;
      const step = (tau * drive.rpm * seconds) / 60;
      // Illustrative first-order spool response in simulation time.
      const targetRPM = 140000 * (drive.rpm / 15000) ** 1.4;
      turboRPM = mix(turboRPM, targetRPM, 1 - Math.exp(-seconds / 0.14));
      turboAngle = (turboAngle + (tau * turboRPM * seconds) / 60) % tau;
      crank += step;
      shaft += step * driveRatio(drive.gear);
    }
    const animate = !drive && (state.show || state.vortices) && !state.paused;
    if (animate) {
      const distance = ((dt * 0.001 * state.speed) / 3.6) * SLOW_MOTION;
      phase = (phase + distance) % phasePeriod;
      cycle = (cycle + distance) % 4;
    }
    closer = axle && !drive?.cutaway ? 0.77 : 1;
    const shot = shotOf(camera);
    const { eye, across, up, forward, scale, aspect: aspectRatio, yaw, pitch } = shot;
    function project(u: typeof air) {
      gl.uniform3fv(u.across, across);
      gl.uniform3fv(u.up, up);
      gl.uniform3fv(u.forward, forward);
      gl.uniform3fv(u.eye, eye);
      gl.uniform2f(u.scale, scale / aspectRatio, scale);
      gl.uniform1f(u.ride, shownRide * 0.001);
      gl.uniform1f(u.pitch, shownPitch);
      gl.uniform1f(u.time, phase);
    }
    // Contour the scene only when it changed, inside the redrawn box when
    // only a flap moved, and keep the result for frames that add only air.
    function show(multisampled = false) {
      const line = state.tone !== "real";
      cache.present(multisampled, line);
      if (!line) {
        rough = false;
        return;
      }
      // A running power unit changes every frame, so its contours skip the kept copy.
      const direct = running && !!drive;
      if (stale || direct) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, direct ? null : contoured);
        if (dirty) {
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(...dirty);
        }
        gl.useProgram(contour);
        project(contourUniforms);
        gl.uniform1i(contourUniforms.reach, contourReach());
        const coarse = redraw && (!!dirty || seated > 0);
        gl.uniform1i(contourUniforms.stride, coarse ? 3 : 1);
        rough = coarse;
        gl.bindVertexArray(null);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.SCISSOR_TEST);
        stale = direct;
      }
      if (direct) return;
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, contoured);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      const { drawingBufferWidth: w, drawingBufferHeight: h } = gl;
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    const resized = cache.resize();
    if (resized) {
      gl.activeTexture(gl.TEXTURE7);
      gl.bindTexture(gl.TEXTURE_2D, contourImage);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        gl.drawingBufferWidth,
        gl.drawingBufferHeight,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
      gl.bindFramebuffer(gl.FRAMEBUFFER, contoured);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, contourImage, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE1);
    }
    // During motion, draw the car and particles into one native-resolution
    // target with hardware depth testing. Restore MSAA when the camera and the canvas's size settle.
    if (resized) sizing = lastFrame ? STEADY : 0;
    else if (sizing) sizing--;
    still = moving || jumped ? 0 : still + elapsed;
    const orbit = moving || sizing > 0 || (lags && still < LAG_REST);
    const painted = !drive && state.pressure;
    if (painted) pressure.update(state, dt, reduced);
    pressureShown = painted;
    const swirling = !drive && state.vortices;
    const muted = swirling && state.tone === "real";
    const sweeping = !drive && state.show && state.focus !== "Volume";
    const field = painted || swirling || sweeping ? pressure.air() : undefined;
    const missing = (painted || swirling || (sweeping && state.focus === "Sidepod")) && !field;
    const loading = missing && !pressure.failed;
    // Browsers remember an import that failed until the page is loaded again.
    if (missing) status.textContent = loading ? "Loading bodywork flow…" : "Bodywork flow didn’t load: refresh the page to try again";
    else if (state.focus !== "Volume" || !state.show) status.textContent = "";
    const frame = [
      study,
      spread,
      centre,
      lateralFocus,
      exhaustView,
      accent.rear,
      accent.front,
      tone,
      muted,
      drive?.cutaway,
      drive?.gear,
      cockpit && car.presses(),
      orbit,
      shownRide,
      shownPitch,
      painted && pressure.state,
      camera.target,
      camera.panX,
      camera.panY,
      camera.panZ,
      yaw,
      pitch,
      scale,
    ].join("/");
    const rewing = lastOpening !== opening || lastFront !== frontOpening;
    const updateShell = moving || resized || lastFrame !== frame || rewing;
    const redraw = running || updateShell;
    const reuseShell = assembling && !orbit && (cockpit || spread > 0.01);
    const partial =
      !drive &&
      !orbit &&
      !resized &&
      lastFrame === frame &&
      (lastOpening !== opening) !== (lastFront !== frontOpening);
    const front = lastFront !== frontOpening;
    if (redraw || resized || rough) stale = true;
    // The paint of the wings' pressure needs every vertex.
    const light = orbit && !drive && !painted && lags && drafting.run(pace.slow ? Infinity : 4);
    drewCar = redraw;
    if (redraw) {
      const skin = (!painted && !muted && finishSkin()) || fullSkin;
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(skin.program);
      project(skin);
      const height = canvas.parentElement!.clientHeight || 1;
      gl.uniform3f(skin.sky, canvas.offsetTop / height, canvas.clientHeight / height, gl.drawingBufferHeight);
      gl.uniform2f(skin.accent, accent.rear, accent.front);
      gl.uniform1i(skin.marks, 0);
      if (skin === fullSkin) pressure.apply(painted ? "pressure" : muted ? "muted" : "finish");
      gl.uniform1i(skin.depthMap, 1);

      const lightFrame = lightFrameFor(drive);
      gl.uniform4fv(skin.lightFrame, lightFrame);
      // The shadow atlas follows the body in 1.5 mm steps, with pitch
      // measured over the 4.6 m from the throat to the nose. In between,
      // receivers offset their lookup by their own share of the travel.
      const settled =
        !drive && spread <= 0 && Math.abs(shownRide - lastRide) <= 1.5 && Math.abs(shownPitch - lastPitch) * 4600 <= 1.5;
      // From the seat, only the steering and the wings move a visible shadow.
      const cast = cockpit && [Math.round(car.state.wheel * 60), Math.round(turned * 60), frame].join("/");
      const change = (cast ? cast !== lastCast : !settled) || rewing;
      lastCast = cast;
      const scissored = settled && (lastOpening !== opening) !== (lastFront !== frontOpening);
      const assembly = drive && inside ? inside.unit : null;
      if (drive && inside) {
        gl.uniform1i(skin.selectedGear, drive.gear);
        gl.uniform1i(skin.art, inside.artUnit);
        gl.uniform1i(skin.dash, inside.dashUnit);
      }
      const wheelAngle = drive ? shaft / finalDrive : 0;
      if (axle || assembling) for (const corner of corners) corner.update(shownRide, wheelAngle);
      gl.uniform2f(skin.tireSpin, (wheelAngle * rollingRatio) % tau, wheelAngle % tau);
      const transforms = assembly?.pose(crank, shaft, drive?.gear ?? 1, turboAngle);
      const lift = 1.48 * smooth((pitch - 0.5) / 0.65);
      const wheel = assembling && inside ? inside.pose(cockpit ? car : null, smooth(turned)) : null;
      if (wheel && cockpit)
        inside!.placeSpots(shot, wheel.base, shownRide * 0.001, { width: canvas.clientWidth, height: canvas.clientHeight, top: canvas.offsetTop });
      if (wheel) inside!.drawDash(car);
      gl.uniform1i(skin.cockpit, cockpit ? 1 : 0);
      const steer = cockpit ? -0.24 * car.state.steer : 0;
      function drawAssembly(depth: boolean, pass: "all" | "shell" | "mechanism" | "pick" = "all") {
        if (!drive || !inside || !assembly || !transforms) return;
        const selecting = pass === "pick";
        const u = depth ? shadowUniforms : selecting ? pickUniforms : skin;
        gl.uniformMatrix4fv(u.joints, false, transforms);
        function drawRunning(part: AxleRange, mesh: MeshBuffer) {
          const { front, side, kind } = part;
          if (cockpit && !front && !depth) return;
          const steered = cockpit && front && steeredParts.has(kind);
          const wheel = kind === "rim" || kind === "tread" || kind === "carcass";
          if (axle && (front !== (study === "Front axle") || (drive!.cutaway && (wheel || kind === "drum")))) return;
          if (pass !== "all" && !selecting) {
            const moving = kind === "rim" || kind === "tread" || kind === "halfshaft" || kind === "hub" || kind === "brake" || steered;
            if ((pass === "shell" && moving) || (pass === "mechanism" && !moving)) return;
          }
          const rolling = corners[(front ? 0 : 2) + (side > 0 ? 1 : 0)]!.frames[kind];
          const transform = steered ? steeredFrame(rolling ?? identityFrame, side, steer) : rolling;
          if (transform) {
            gl.uniformMatrix4fv(u.mount, false, transform);
            gl.uniform1f(u.ride, 0);
            gl.uniform1f(u.pitch, 0);
          }
          // The wheel slides off its hub, then the drum off the brake.
          const reach = assembling ? (wheel ? 0.46 : kind === "drum" ? 0.2 : 0) : 0;
          gl.uniform3f(u.shift, 0, 0, side * reach * spread);
          if (selecting) picker.identify(part.label);
          mesh.draw(part.start, part.end);
          if (transform) {
            gl.uniformMatrix4fv(u.mount, false, identityFrame);
            gl.uniform1f(u.ride, shownRide * 0.001);
            gl.uniform1f(u.pitch, shownPitch);
          }
        }
        if (axle || assembling) {
          for (const part of axleParts) drawRunning(part, body);
        }
        if (axle || (assembling && spread > 0.01)) {
          for (const part of assembly.mounts) drawRunning(part, inside.unitMesh);
        }
        gl.uniform3f(u.shift, 0, 0, 0);
        if (assembling && pass !== "mechanism") {
          for (const part of panels) {
            if (cockpit && part === panels.at(-1)) continue;
            const { role } = part;
            if (role === "wheels" || role === "standIn" || (role === "housing" && spread > 0.015)) continue;
            const [x, y, z] = part.delta;
            gl.uniform3f(
              u.shift,
              x * spread,
              y * spread,
              (z - (y > 0.7 ? lift : 0)) * spread,
            );
            if (selecting) picker.draw(body, sections, part.start, part.end);
            else body.draw(part.start, part.end);
          }
          gl.uniform3f(u.shift, 0, 0, 0);
          if (selecting) picker.draw(wingMesh, wings.sections);
          else wingMesh.draw();
        }
        if (wheel && pass !== "shell") {
          gl.uniformMatrix4fv(u.joints, false, wheel.joints);
          if (selecting) picker.identify("steering");
          inside.wheel.draw();
          gl.uniformMatrix4fv(u.joints, false, transforms);
        }
        if (depth || pass !== "shell") {
          const shut = assembling && spread <= 0.01;
          for (const piece of assembly.parts) {
            if (shut && !showsShut(piece)) continue;
            if (drive.cutaway && (piece.caseSide === 2 || (piece.caseSide * across[0] >= 0 && piece.caseSide !== 0)))
              continue;
            const visible =
              assembling ||
              (study === "V6" && (piece.part === "engine" || (!drive.cutaway && piece.part === "exhaust"))) ||
              (study === "Battery" && piece.part === "battery") ||
              ((study === "Gearbox" || study === "Rear axle") && piece.part === "gearbox") ||
              (study === "Front axle" && !drive.brakes && piece.part === "cell");
            if (!visible) continue;
            // Only the parts that turn need their shade drawn again.
            const start = depth && pass === "mechanism" ? piece.turning : piece.start,
              end = pass === "shell" ? piece.turning : piece.end;
            if (selecting) picker.identify(piece.label);
            if (start < end) inside.unitMesh.draw(start, end);
          }
        }
      }
      drawParts = cockpit ? undefined : () => {
        project(pickUniforms);
        if (drive) drawAssembly(false, "pick");
        else {
          picker.draw(body, sections);
          picker.draw(wingMesh, wings.sections);
        }
      };
      if (rewing) {
        wings.update(frontOpening, opening);
        wingMesh.update(wings.vertices);
      }

      if (change) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, shadows.target);
        gl.viewport(0, 0, resolution, resolution);
        if (scissored) {
          gl.enable(gl.SCISSOR_TEST);
          const cut = Math.floor(resolution * (front ? frontCutoff : rearCutoff));
          gl.scissor(front ? 0 : cut, 0, front ? cut : resolution - cut, resolution);
        }
        gl.useProgram(shadowProgram);
        gl.uniform4fv(shadowUniforms.lightFrame, lightFrame);
        gl.uniform1f(shadowUniforms.ride, (settled ? lastRide : shownRide) * 0.001);
        gl.uniform1f(shadowUniforms.pitch, settled ? lastPitch : shownPitch);
        if (assembling) {
          const shade = [cockpit, spread, lift, drive?.cutaway, Math.sign(across[0]), shownRide, shownPitch, opening, frontOpening].join("/");
          if (shade !== shellShade) {
            shellShade = shade;
            gl.bindFramebuffer(gl.FRAMEBUFFER, shellShadows.target);
            gl.clear(gl.DEPTH_BUFFER_BIT);
            drawAssembly(true, "shell");
          }
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, shellShadows.target);
          gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, shadows.target);
          const size = [0, 0, resolution, resolution] as const;
          gl.blitFramebuffer(...size, ...size, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
          drawAssembly(true, "mechanism");
        } else {
          gl.clear(gl.DEPTH_BUFFER_BIT);
          if (drive) drawAssembly(true);
          else if (light && !scissored) body.drawDraft(); // Too close to the full one's shadow to tell apart.
          else if (!scissored) body.draw(0, shadowStart);
          else if (front) body.draw(shadowStart, shadowSplit);
          else body.draw(shadowSplit);
          if (!drive) wingMesh.draw();
        }
        gl.useProgram(skin.program);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, shadows.depth);
        if (!settled) {
          lastRide = shownRide;
          lastPitch = shownPitch;
        }
        if (scissored && !partial) gl.disable(gl.SCISSOR_TEST);
        lastOpening = opening;
        lastFront = frontOpening;
      }
      gl.uniform2f(skin.shadowLag, drive ? 0 : (shownRide - lastRide) * 0.001, drive ? 0 : shownPitch - lastPitch);
      if (partial) {
        gl.enable(gl.SCISSOR_TEST);
        const box = flapBox(shot, front, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.scissor(...box);
        // Contours read depth up to the glow's reach beyond each pixel.
        const margin = 8 * contourReach();
        dirty = [box[0] - margin, box[1] - margin, box[2] + 2 * margin, box[3] + 2 * margin];
      } else dirty = null;
      cache.begin(orbit);
      if (reuseShell) {
        // Reuse both colour and depth of the stationary panels. Rebuild
        // the animated mechanisms against them at the same MSAA quality.
        if (updateShell) {
          drawAssembly(false, "shell");
          cache.resolve();
        }
        gl.useProgram(backdrop);
        cache.restore();
        gl.useProgram(skin.program);
        drawAssembly(false, "mechanism");
      } else if (drive) drawAssembly(false);
      else {
        if (light) body.drawDraft();
        else body.draw(0, shadowStart);
        gl.uniform1i(skin.flaps, 1);
        wingMesh.draw();
        gl.uniform1i(skin.flaps, 0);
      }
      if (cockpit) inside?.drawCircuit(shot, car, state.tone === "real", rolled);
      // Under the bodywork nothing reads the finished picture back, so it goes straight to the canvas.
      if (!orbit && !drive) cache.resolve();
      if (partial) gl.disable(gl.SCISSOR_TEST);
      lastFrame = frame;
    }
    if (drive) {
      labels.place(state, shot, []);
      if (volumeKey) stopVolume();
      show(!orbit);
      // Restore the complete shadow atlas after leaving component inspection.
      lastRide = -1;
      return orbit || running;
    }
    const volumetric = state.focus === "Volume";
    if (!volumetric && volumeKey) stopVolume();
    const key = [ride, opening, frontOpening, state.speed, !!field].join("/");
    let pending = false;
    if (volumetric || !state.show || key === flowKey) refining = undefined;
    if (!volumetric && state.focus !== "Wake") preparing = undefined;
    const { vortices } = state;
    const direct = moving && (state.show || vortices);
    if (direct) {
      stale = true;
      dirty = null;
    }
    if (!direct) show();
    let airborne = state.show;
    if (airborne && volumetric) {
      const volumeKeyNow = [volumeRide(ride), opening, frontOpening].join("/");
      // Keep showing a finished solve while a slider is held. Solve again
      // on release only if the shape changed.
      if (state.scrubbing && !(uploaded && volumeKeyNow === volumeKey)) {
        status.textContent = "Release to solve";
        airborne = false;
      } else if (!volumeUpdate(volumeKeyNow, state)) {
        airborne = false;
        pending = true;
      }
    }
    if (airborne) {
      if (!volumetric && key !== flowKey) {
        // Keep a complete field on screen while a newer snapshot is
        // integrated, including during continuous speed changes.
        if (!refining) {
          refineKey = key;
          refining = buildStreamlines({ ...state }, traceCount, staging, field);
        }
        // The first field has nothing to stand in for it, so it may take most of a frame.
        const deadline = performance.now() + (flowKey || busy ? 3 : 12);
        do {
          const result = refining.next();
          if (result.done) {
            const paths = result.value;
            podStart = paths.podStart;
            podEnd = paths.podEnd;
            traces.upload(paths);
            flowKey = refineKey;
            refining = undefined;
            break;
          }
        } while (performance.now() < deadline);
        pending = key !== flowKey;
      }
      if (!volumetric && !flowKey) {
        labels.place(state, shot, []);
        if (direct) show();
        return true;
      }
      gl.useProgram(flow);
      gl.uniform1i(air.quiet, vortices ? 2 : painted ? 1 : 0);
      gl.uniform1f(air.cycle, cycle);
      gl.uniform1i(air.motion, 3);
      gl.uniform1f(air.gain, wakeAmplitude(state));
      const handoff = (volumetric || state.focus === "Wake");
      if (handoff && !prepareWake(state, performance.now() + 1.5)) pending = true;
      gl.uniform1i(air.handoff, handoff ? 1 : 0);
      gl.uniform1i(air.meanWake, 0);
      gl.uniform1i(air.volume, volumetric ? 1 : 0);
      project(air);
      gl.uniform1i(air.hardwareDepth, direct ? 1 : 0);
      gl.uniform1i(air.sceneDepth, direct ? 0 : 2);
      gl.uniform1f(air.pixelHeight, gl.drawingBufferHeight);
      gl.enable(gl.BLEND);
      gl.depthMask(false);
      if (state.focus === "Sidepod") traces.draw(podStart, podEnd);
      else traces.draw();
      if (handoff) {
        gl.uniform1i(air.meanWake, 1);
        wakeMesh.draw();
      }
      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }
    if (vortices && field) {
      const vortexKey = [ride, frontOpening, opening, state.speed].join("/");
      const current = () => {
        const { speed } = state;
        return vortexSources({ ride, frontRide: state.frontRide, frontOpening, opening, speed });
      };
      if (!vortexRenderer.prepare(vortexKey, current, field, ride / 1000)) pending = true;
      vortexRenderer.draw(() => project(swirl), direct, state.tone === "paper");
    }
    labels.place(state, shot, vortices ? vortexRenderer.filaments : [], field);
    if (direct) show();
    return orbit || animate || pending || loading || (!!inside && !opened) || (warming && !pressure.warm()) || (!pressure.failed && ((sweeping && !field) || (painted && !pressure.settled))) || rough;
  }
  return {
    paint,
    /** Turns the camera to a view at once, without gliding there. */
    face: (view: View) => Object.assign(camera, view),
    probe: (u: number, v: number) => (pressureShown ? pressure.probe(u, v) : null),
    /** What the camera would see from a view it is on its way to. */
    shotOf,
    pick,
    nearDot: labels.near,
    tap(x: number, y: number): Selection | undefined {
      if (labels.tap(x, y) || !drawParts) return;
      const box = canvas.getBoundingClientRect();
      const u = (x - box.left) / box.width;
      const part = picker.read(u, (y - box.top) / box.height, drawParts);
      if (!part) return;
      const stage = canvas.parentElement!.getBoundingClientRect();
      return { part, at: performance.now(), x: (x - stage.left) / stage.width, y: (y - stage.top) / stage.height };
    },
    /** Fetches the bodywork's flow early, when a view that needs it is likely next. */
    prepare() {
      warming = true;
      pressure.air();
    },
    /** Loads what the bodywork covers, so the car can open. */
    async openUp() {
      const module = await import("./interior");
      if (!disposed) inside ??= module.interior(gl, spots);
    },
    dispose() {
      disposed = true;
      inside?.dispose();
      picker.dispose();
      pressure.dispose();
      stopVolume();
      cache.dispose();
      vortexRenderer.dispose();
      wakeMesh.dispose();
      gl.deleteProgram(shadowProgram);
      gl.deleteProgram(backdrop);
      gl.deleteProgram(contour);
      gl.deleteFramebuffer(contoured);
      gl.deleteTexture(contourImage);
      body.dispose();
      wingMesh.dispose();
      traces.dispose();
      gl.deleteTexture(history);
      gl.deleteTexture(marks);
      for (const atlas of [shadows, shellShadows]) {
        gl.deleteTexture(atlas.depth);
        gl.deleteFramebuffer(atlas.target);
      }
      for (const finish of Object.values(finishes)) {
        finish.link?.dispose();
        if (finish.skin) gl.deleteProgram(finish.skin.program);
      }
      gl.deleteProgram(solid);
      gl.deleteProgram(flow);
    },
  };
}
