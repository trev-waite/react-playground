import { crownLine, mirrorStay, sectionAtX, tub } from "./bodywork";
import { boundaryLayer } from "./boundaryLayer";
import { frontAxle, type Setup } from "./car";
import { slotWall } from "./cornerMesh";
import { boardBrace, deck, floorHalf, floorLanes, floorPlan, floorTop, podBase, shoulderTop, slotRoot } from "./floor";
import { endplateCrown, endplateFlow, tipWidth } from "./frontEndplate";
import { operatingLoads } from "./loads";
import { bell, clamp, mix, pi, smooth, table, type V } from "./maths";
import { tracePlate } from "./platePaths";
import { podPaths, tracePod } from "./podPaths";
import { turningPlate } from "./suspension";
import { frontTyre, hubHeight, outboard, rearTyre, tyreWake, wheelCenter } from "./tyres";
import type { Settings } from "./views";
import { solvedWake } from "./wake";
import { chord, foil, frontHalf, frontPoint, frontRise, frontSections, rearBlade, rearLift, rearPoint, rearSections, rearStayHeight, rearTurn, span, sweep } from "./wings";

export function* wakeTraces(setup: Settings, count: number, flow: ReturnType<typeof flowBuffer>) {
  const sample = solvedWake(setup);
  flow.reset();
  // Integrate in time on both sides of each seed. Marching in x would
  // erase recirculation and produce singular steps at a stagnation point.
  const path = new Float64Array(199 * 5);
  const velocity = { axial: 0, vertical: 0, transverse: 0, cp: 0 };
  for (let i = 0; i < count * 4; i++) {
    if (i % 4 === 0) yield;
    const h = 0.035 + 1.22 * ((i * 0.618033989 + 0.26) % 1);
    const side = 0.018 + (1.15 * (i + 0.5)) / (count * 4);
    const seed = 0.85 + 0.75 * ((i * 0.41421356 + 0.3) % 1);
    const branch = (sign: number) => {
      let x = seed,
        y = h,
        z = side,
        t = 0;
      let size = 0;
      for (let j = 0; j < 100; j++) {
        if (x < 0.75 || x > 3.25 || y < 0 || y > 1.4375 || z > 1.4375 || z < 0) break;
        const a = sample(x, y, z, velocity);
        const p = (99 + j * sign) * 5;
        path[p] = x;
        path[p + 1] = y;
        path[p + 2] = z;
        path[p + 3] = setup.focus === "Wake" ? a.axial : a.cp;
        path[p + 4] = t;
        size++;
        const dt = (sign * 0.039) / Math.max(0.42, Math.hypot(a.axial, a.vertical, a.transverse));
        const b = sample(x + 0.5 * dt * a.axial, y + 0.5 * dt * a.vertical, z + 0.5 * dt * a.transverse, velocity);
        x += dt * b.axial;
        y += dt * b.vertical;
        z = Math.abs(z + dt * b.transverse);
        t += dt;
      }
      return size;
    };
    const first = 100 - branch(-1),
      last = 98 + branch(1);
    if (last - first < 3) continue;
    const start = flow.begin();
    for (let j = first; j <= last; j++) {
      const p = j * 5;
      flow.sample(
        path[p]!,
        path[p + 1]!,
        path[p + 2]!,
        path[p + 3]!,
        path[p + 4]! - path[first * 5 + 4]!,
        smooth((j - first) / 5) * smooth((last - j) / 9),
      );
    }
    flow.end(start, true);
  }
  return flow.finish();
}

const mirrorStayHeight = table(mirrorStay.map(([, y, z]) => [z!, y!]));
export const particleRate = 12.5;
const noseProfile = Array.from({ length: 149 }, (_, j) => sectionAtX(tub, -4.88 + j * 0.025)[1]);
const crowns = Array.from({ length: 93 }, (_, j) => crownLine(-1.36 + j * 0.015));
/** How many streams each view traces. */
export const traceCount = 36;
export const phasePeriod = 256 / particleRate;

export function flowBuffer(count: number) {
  // Two edges per station. Grow only if the route budget is exceeded.
  let data = new Float32Array(12 * 3060 * Math.max(1, count));
  let indices = new Uint32Array(6160 * Math.max(1, count));
  let size = 0,
    used = 0,
    seed = 0,
    offset = 0;
  function reset() {
    size = 0;
    used = 0;
    seed = 0;
    offset = 0;
  }
  function begin() {
    seed++;
    offset = phasePeriod * ((seed * 0.61803398875) % 1);
    return size;
  }
  function sample(x: number, y: number, z: number, cp: number, travel: number, fade: number) {
    if (size + 12 > data.length) {
      const next = new Float32Array(data.length * 2);
      next.set(data);
      data = next;
    }
    for (let sign = -1; sign <= 1; sign += 2) {
      data[size++] = x;
      data[size++] = y;
      data[size++] = z;
      data[size++] = cp;
      data[size++] = travel + offset;
      data[size++] = sign * fade;
    }
  }
  // Continue the same strip and travel clock across the wake inlet.
  function downstream(field: ReturnType<typeof solvedWake>) {
    const k = size - 12;
    let x = data[k]!,
      y = data[k + 1]!,
      z = data[k + 2]!,
      travel = data[k + 4]! - offset;
    const initialCp = data[k + 3]!;
    const dt0 = data[k + 4]! - data[k - 8]!;
    const u = (x - data[k - 12]!) / dt0,
      v = (y - data[k - 11]!) / dt0,
      w = (z - data[k - 10]!) / dt0;
    const q = { axial: 0, vertical: 0, transverse: 0, cp: 0 };
    // Finish the handoff even in recirculation. A position-only blend
    // can lock slow particles at a false stagnation point in the inlet.
    const startTime = travel;
    function velocity(a: number, b: number, c: number, time = travel) {
      field(a, b, c, q);
      const blend = smooth(Math.max(a - 0.75, (time - startTime) * u * 0.5) / 0.27);
      q.axial = mix(u, q.axial, blend);
      q.vertical = mix(v, q.vertical, blend);
      q.transverse = mix(w, q.transverse, blend);
      q.cp = mix(initialCp, q.cp, blend);
    }
    // A time step allows reversed flow. Limit distance per step in fast jets.
    velocity(x, y, z);
    const maxSteps = 192;
    for (let i = 0; i < maxSteps; i++) {
      const dt = 0.029 / Math.max(0.42, Math.hypot(q.axial, q.vertical, q.transverse));
      velocity(x + (dt * q.axial) / 2, y + (dt * q.vertical) / 2, z + (dt * q.transverse) / 2, travel + dt / 2);
      x += dt * q.axial;
      y += dt * q.vertical;
      z += dt * q.transverse;
      if (x < 0.75 || x > 3.25 || y <= 0 || z <= 0) break;
      travel += dt;
      velocity(x, y, z);
      sample(x, y, z, q.cp, travel, smooth((maxSteps - i) / 16) * smooth((3.25 - x) / 0.6));
    }
  }
  function end(start: number, mirror = false) {
    if (size === start) return;
    // Repeat both end vertices so consecutive strips join with zero area.
    while (used + (size - start) / 6 + 2 > indices.length) {
      const next = new Uint32Array(indices.length * 2);
      next.set(indices);
      indices = next;
    }
    indices[used++] = start / 6;
    for (let i = start / 6; i < size / 6; i++) indices[used++] = i;
    indices[used++] = size / 6 - 1;
    if (mirror) {
      const first = offset,
        stop = begin();
      for (let k = start; k < stop; k += 12)
        sample(data[k]!, data[k + 1]!, -data[k + 2]!, data[k + 3]!, data[k + 4]! - first, data[k + 11]!);
      end(stop);
    }
  }
  return {
    reset,
    begin,
    downstream,
    end,
    sample,
    get length() {
      return used;
    },
    finish: () => ({ vertices: data.subarray(0, size), indices: indices.subarray(0, used) }),
  };
}

export function streamlines(setup: Setup, count: number, air?: Uint32Array, flow = flowBuffer(count)) {
  const task = buildStreamlines(setup, count, flow, air);
  let result = task.next();
  while (!result.done) result = task.next();
  return result.value;
}

export function* buildStreamlines(setup: Setup, count: number, flow = flowBuffer(count), air?: Uint32Array) {
  flow.reset();
  const solution = operatingLoads(setup);
  yield;
  const { foreWing, field, floorCp, induced, throat, displacementChange, diffuserFlow } = solution;
  const { lead, kick, exit: tail } = floorPlan;
  const floor = setup.ride * 0.001;
  // The channel solver gives the section mean. Advect the separated
  // core through the available area with the same inlet volume flux.
  const coreHeight = (x: number, z: number) =>
    floor + diffuserFlow.ceiling(x, z) - displacementChange * smooth((x - lead) / (kick - lead));
  const coreAxial = (height: number) => (throat * floor) / height;
  const flapExit = foil(2, 1, setup.frontOpening ?? 0, 0, frontSections)[1];
  const wakeField = solvedWake(setup, solution);
  yield;
  const steps = 220;
  const dx = 8.02 / steps;
  const turn = setup.opening;
  const riseAt = (x: number, z: number) => rearLift(x, z, turn);
  // At this station the spanwise sag is zero. Keep the outer sheet clear of the actual blades throughout the turn.
  const mean = span / (2 * Math.sqrt(3));
  const points = [0, 1, 2].flatMap(i =>
    Array.from({ length: 25 }, (_, k) => [-1, 1].map(s => rearPoint(i, k / 24, mean, s, turn))).flat(),
  );
  const bounds = Array.from({ length: steps + 1 }, (_, j) => {
    const x = -5.53 + j * dx;
    let top = -Infinity,
      bottom = Infinity;
    for (const p of points) {
      top = Math.max(top, p[1] + floor + 0.014 - 3.8 * (p[0] - x) ** 2);
      bottom = Math.min(bottom, p[1] + floor - 0.025 + 3.8 * (p[0] - x) ** 2);
    }
    return { top, bottom };
  });
  yield;

  function path(y: number, z: number, layer: "wing" | "floor" | "outer") {
    const base = flow.begin();
    const fraction = y;
    const upper = y > 0.93;
    let travel = 0,
      prevY = y,
      prevZ = z;
    for (let j = 0; j <= steps; j++) {
      const x = -5.53 + j * dx;
      let loss = 0,
        axial = 0;
      let cp = 0,
        side = z,
        h = y;
      if (layer === "floor") {
        const gap = coreHeight(x, side);
        axial = coreAxial(gap);
        const entering = smooth((x - lead + 0.74) / 0.74);
        const exit = Math.max(0, x - tail);
        // Feed the moving-ground channel from beneath the front mainplane.
        h = fraction * mix(Math.min(floor * throat, floor + 0.019), gap, Math.max(entering, smooth((x + 3.35) / 0.4)));
        h += fraction * (0.25 + 0.24 * induced) * (1 - Math.exp(-exit * 2.35));
        // The top lanes pass under the rear wing's stay before they climb on.
        h -= Math.max(0, h - floor - 0.245) * smooth((x - 0.3) / 0.06) * (1 - smooth((x - 0.6) / 0.14));
        side += z * 0.45 * smooth(exit / 0.88);
        cp =
          (entering === 1
            ? 0
            : foreWing.field(x - sweep(z / frontHalf), h - floor - frontRise(z / frontHalf, x - sweep(z / frontHalf))).cp *
                (1 - entering)) +
          entering * floorCp(x) -
          0.16 * bell((x - tail - 0.14) / 0.32);
      } else if (layer === "outer") {
        const wheelX = x < -1.7 ? x - frontAxle : x;
        const near = bell(wheelX / 0.415);
        const tyre = x < -1.7 ? frontTyre : rearTyre;
        const { radius } = tyre;
        const clearance = Math.max(0, radius + 0.008 - Math.abs(y - radius));
        side += Math.sign(z) * (0.04 + clearance * 0.22) * near;
        const wake = smooth((wheelX - 0.25) / 0.38) * Math.exp(-Math.max(0, wheelX - 0.4) * 1.35);
        // Near-ground air is squeezed sideways at the leading contact patch.
        const jet = bell((wheelX + 0.11) / 0.17) * bell(y / 0.13);
        side += 0.105 * jet - 0.072 * wake;
        h += 0.028 * jet + 0.034 * wake;
        loss = 0.29 * wake * bell((Math.abs(z) - 0.98) / 0.145);
        // Cylinder potential around the exposed shoulder, attenuated away from the tyre.
        const offset = radius + Math.abs(side) - outboard(tyre);
        const incidence = Math.atan2(offset, wheelX);
        const shoulder = radius ** 2 / (wheelX * wheelX + offset ** 2);
        cp = (2 * shoulder * Math.cos(2 * incidence) - shoulder * shoulder) * 0.83 - 0.24 * wake - 0.39 * jet;
      } else {
        const rise = riseAt(x, z);
        const { u, w } = field(x, y - floor - rise);
        // The far wake retains the lifting line's upwash as the section field decays.
        const wake = smooth((x - 0.54) / 0.65);
        const tip = bell((Math.abs(z) - 0.545) / 0.14);
        y +=
          dx *
          (clamp(w / Math.max(0.52, u), -0.76, 1.2) * (1 - wake) +
            2 * induced * wake * Math.exp(-Math.max(0, x - 0.69) * 0.84));
        const limit = bounds[j]!;
        const envelope = upper ? limit.top + rise + (fraction - 0.93) * 0.51 : limit.bottom - (0.93 - fraction) * 0.53;
        const margin = 0.04;
        const d = y - envelope;
        y = 0.5 * (y + envelope + (upper ? 1 : -1) * Math.sqrt(d * d + margin * margin));
        // Back of the roll hoop and tapered engine cover deflect the incoming sheet.
        const cover = (0.37 + 0.26 * bell((x + 1.34) / 0.65)) * bell((Math.abs(z) - 0.12) / 0.26);
        const body = 0.566 + 0.35 * bell((x + 1.29) / 0.782) - 0.37 * Math.abs(z);
        const cockpit = smooth((0.416 - Math.abs(z)) / 0.093);
        const edge =
          floor +
          Math.max(
            (0.843 + 0.058 * smooth((x + 2.2) / 0.75)) *
              smooth((x + 3.14) / 0.9) *
              (1 - smooth((x + 1.42) / 0.83)) *
              cockpit,
            Math.min(body, 0.61 + cover),
          ) +
          0.07 * (fraction - 0.59);
        y = 0.5 * (y + edge + Math.hypot(y - edge, 0.022));
        const roll = Math.max(0, x - 0.6) * 6;
        const radius = tip * 0.093 * smooth((x - 0.49) / 0.62);
        side += Math.sign(z) * radius * Math.sin(roll);
        h = y + radius * (1 - Math.cos(roll));
        cp = clamp(field(x, h - floor - rise).cp, -2.1, 0.96) - 0.35 * radius * 9;
      }
      const length = Math.hypot(dx, h - prevY, side - prevZ);
      const speed =
        layer === "floor"
          ? mix(
              Math.sqrt(Math.max(0.12, 1 - cp)),
              (axial * length) / dx,
              smooth((x - lead + 0.74) / 0.74) * (1 - smooth((x - tail) / 1.2)),
            )
          : Math.sqrt(Math.max(0.12, 1 - cp)) * (1 - loss);
      if (j) travel += length / speed;
      prevY = h;
      prevZ = side;
      // Account for total pressure loss in the tyre wake.
      if (layer === "outer") cp = 1 - speed * speed - loss;
      flow.sample(x, h, side, cp, travel, 1);
      if (x >= 0.75) {
        flow.downstream(wakeField);
        break;
      }
    }
    flow.end(base, true);
  }
  const pairs = Math.ceil(count / 2);
  for (let i = 0; i < pairs; i++) {
    yield;
    const f = (i + 0.5) / pairs;
    const z = 0.168 + 0.329 * ((0.5 + i * 0.61803398875) % 1);
    path(0.608 + f * 0.666, z, "wing");
    path(0.085 + 0.55 * f, 0.961 + 0.134 * f, "outer");
  }
  // Seed each diffuser channel independently so particles stay between the fences.
  for (let i = 0; i < count; i++) {
    yield;
    const [inner, outer] = floorLanes[i % 2]!;
    const z = mix(inner + 0.016, outer - 0.023, ((i + 0.5) * 0.618034) % 1);
    path(0.09 + 0.83 * ((i * 0.414214 + 0.5) % 1), z, "floor");
  }
  // Upper branch of the cylinder streamfunction y(1-R²/r²) = upstream offset.
  // Relax into a slower separated wake behind each contact patch.
  const lanes = Math.ceil(count * 0.42);
  for (let i = 0; i < lanes; i++) {
    yield;
    const f = (i + 0.5) / lanes,
      band = (i * 0.618034 + 0.37) % 1;
    for (const tyre of [frontTyre, rearTyre]) {
      const axle = tyre === frontTyre ? frontAxle : 0;
      const z = tyre === rearTyre ? mix(0.638, 0.9, band) : wheelCenter(tyre) + tyre.tread * (band - 0.5) * 0.87;
      const base = flow.begin();
      const r = tyre.radius,
        psi = 0.035 + 0.32 * f;
      let prev = r + psi,
        prevSide = z,
        travel = 0;
      for (let j = 0; j <= 99; j++) {
        const dx = -1.06 + j * 0.028,
          x = axle + dx;
        let lo = psi,
          hi = psi + r;
        for (let k = 0; k < 11; k++) {
          const b = (lo + hi) / 2;
          if (b * (1 - (r * r) / (dx * dx + b * b)) < psi) lo = b;
          else hi = b;
        }
        const wake = smooth((dx - 0.07) / 0.57) * Math.exp(-Math.max(0, dx - 0.63) * 1.35);
        const h = r + hi - 0.068 * wake * (1 - f);
        const shoulder = z + 0.085 * wake * (band - 0.5);
        // The inner shoulder feeds the inwash passage. The outer shoulder
        // spills around the fence. Keep the split downstream of the tread.
        const separation = smooth((x + 3.02) / 0.55);
        const branch = mix(0.49 + 0.14 * band, 0.95 + 0.084 * band, smooth((band - 0.29) / 0.38));
        const side = tyre === rearTyre ? Math.max(0.642 + 0.039 * band, shoulder) : mix(shoulder, branch, separation);
        const ratio = (r * r) / (dx * dx + hi * hi);
        const cp = (2 * ratio * (dx * dx - hi * hi)) / (dx * dx + hi * hi) - ratio * ratio;
        const speed = Math.sqrt(1 - cp) * (1 - 0.34 * wake * (1 - f));
        if (j) travel += Math.hypot(0.028, h - prev, side - prevSide) / speed;
        prevSide = side;
        prev = h;
        flow.sample(
          x,
          h,
          side,
          cp - 0.18 * wake,
          travel,
          smooth(j / 20) * (tyre === rearTyre ? 1 : smooth((99 - j) / 27)),
        );
        if (x >= 0.75) {
          flow.downstream(wakeField);
          break;
        }
      }
      flow.end(base, true);
    }
  }
  // Seed the separated region downstream of the rubber. Integrate in x so
  // the particle phase slows through the deficit instead of following a sine wave.
  for (const tyre of [frontTyre, rearTyre]) {
    const rear = tyre === rearTyre;
    const n = Math.ceil(count * (rear ? 1.12 : 0.48));
    const steps = rear ? 108 : 30;
    const dx = 0.031;
    for (let i = 0; i < n; i++) {
      yield;
      const start = flow.begin();
      const band = (i + 0.5) / n;
      let lateral = tyre.width * (band - 0.5);
      // Shift the release point by the change in tread displacement
      // thickness. Free shear-layer spreading is independent of wall Cf.
      const treadShift = displacementChange * ((pi * tyre.radius) / 1.2) ** 0.8;
      let height = 0.056 + treadShift + 0.49 * ((0.39 + i * 0.618034) % 1) ** 1.4;
      let travel = 0;
      for (let j = 0; j <= steps; j++) {
        const distance = tyre.radius + 0.018 + dx * j;
        const x = distance - (rear ? 0 : -frontAxle);
        const v = tyreWake(distance, height, lateral, tyre);
        const dt = dx / v.axial;
        const fade = smooth(j / 6) * smooth((steps - j) / (rear ? 32 : 15));
        flow.sample(x, height, wheelCenter(tyre) + lateral, v.cp, travel, fade);
        if (x >= 0.75) {
          flow.downstream(wakeField);
          break;
        }
        lateral += dt * v.transverse;
        if (rear) lateral = Math.max(lateral, -0.181 - 0.13 * smooth((x - 0.57) / 0.56));
        height +=
          dt * (v.vertical + (rear ? induced * 0.44 * smooth((distance - 0.58) / 0.95) * bell(lateral / 0.35) : 0));
        if (!rear) {
          // Split around the floor leading edge and keep the outer branch outside the fence.
          const inner = band < 0.4;
          const aim = inner ? 0.49 + 0.123 * band : 0.906 + 0.098 * band;
          const deflection = smooth((x + 2.88) / 0.29);
          lateral = mix(lateral, aim - wheelCenter(tyre), deflection);
          // The inner branch rides up over the lip of the floor's inlet.
          if (inner)
            height = Math.max(
              height,
              floor + 0.076 * deflection,
              floor + (floorTop(x, lateral + wheelCenter(tyre)) + 0.014) * smooth((x + 2.44) / 0.22),
            );
        }
        travel += dt;
      }
      flow.end(start, true);
    }
  }
  // Follow the upper engine fairing into the low-pressure side of the rear mainplane.

  for (let i = 0; i < lanes; i++) {
    yield;
    const f = (i + 0.5) / lanes,
      band = (0.618034 * i + 0.33) % 1;
    const base = flow.begin();
    let travel = 0,
      prev = 0,
      prevSide = 0;
    for (let j = 0; j <= 186; j++) {
      const x = -1.36 + j * 0.015;
      const z = mix(0.192 + 0.065 * band, 0.152 + 0.093 * band, smooth((x + 0.67) / 0.62));
      const crown = crowns[Math.min(j, crowns.length - 1)]!(z);
      const h =
        floor +
        mix(
          crown + 0.031 + 0.103 * f + displacementChange * smooth((x + 1.36) / 1.2),
          0.565 + 0.072 * f,
          smooth((x + 0.72) / 0.63),
        ) +
        (0.085 + 0.48 * induced) * smooth((x - 0.24) / 1.05);
      const cp = field(x, h - floor).cp - 0.36 * bell((x + 1.18) / 0.39);
      if (j) travel += Math.hypot(0.015, h - prev, z - prevSide) / Math.sqrt(Math.max(0.15, 1 - cp));
      prevSide = z;
      prev = h;
      flow.sample(x, h, z, cp, travel, smooth(j / 16));
      if (x >= 0.75) {
        flow.downstream(wakeField);
        break;
      }
    }
    flow.end(base, true);
    path(0.945 + 0.165 * f, 0.16 + 0.34 * band, "wing");
  }
  yield* endplateFlow(flow, solution.dive, floor, frontAxle, frontTyre.radius, hubHeight(frontTyre), outboard(frontTyre));
  // Trace upwash above the swept nose wing in local section coordinates.
  for (let i = 0; i < Math.ceil(count * 0.55); i++) {
    yield;
    const f = (i + 0.5) / Math.ceil(count * 0.55),
      v = 0.256 + 0.385 * f,
      base = flow.begin();
    let prev: V | undefined,
      travel = 0,
      y = 0.098 + 0.078 * f;
    for (let j = 0; j <= 113; j++) {
      const x = -5.53 + j * 0.024,
        local = x - sweep(v),
        dy = frontRise(v, local);
      const slope = (a: number, b: number) => {
        const q = foreWing.field(a, b);
        return clamp(q.w / Math.max(q.u, 0.48), -0.42, 0.85);
      };
      y += 0.024 * slope(local - 0.012, y + 0.012 * slope(local - 0.024, y));
      const envelope = 0.071 + (flapExit - 0.052) * smooth((local + 4.445) / 0.558) + 0.055 * f;
      y = Math.max(y, envelope);
      // Inwash passes between the wishbones. The separate tyre
      // stream tubes carry the shoulder and outboard branches.
      const split = smooth((x + 3.87) / 0.36);
      const side = mix(v * frontHalf, 0.31 + 0.07 * f, split);
      const h = mix(y + floor + dy, 0.345 + 0.016 * f + 0.4 * floor, split);
      const radius = frontTyre.radius;
      const front = x - frontAxle;
      const clearance = wheelCenter(frontTyre) - frontTyre.width / 2 - side;
      const offset = radius + Math.max(0, clearance);
      const ratio = radius ** 2 / (front ** 2 + offset ** 2);
      const cp = clamp(
        foreWing.field(local, h - floor - dy).cp +
          split * 0.54 * ratio * ((2 * (front ** 2 - offset ** 2)) / (front ** 2 + offset ** 2) - ratio),
        -1.8,
        0.95,
      );
      if (prev) travel += Math.hypot(x - prev[0], h - prev[1], side - prev[2]) / Math.sqrt(Math.max(0.12, 1 - cp));
      prev = [x, h, side];
      const fade = 1 - smooth((x + 3.17) / 0.49);
      flow.sample(x, h, side, cp, travel, fade);
    }
    flow.end(base, true);
  }
  // The wing's outer end, inside the endplate. The upper lanes nearest the wall
  // spill over its crown, towards the low pressure outside, and pass the tyre on
  // that side. Below them the air by the wall stops against the tyre, and the
  // air further in turns inboard of the brake scoop.
  const tipLanes = Math.ceil(count * 0.9);
  for (let i = 0; i < tipLanes; i++) {
    yield;
    const f = (i + 0.5) / tipLanes,
      band = (i * 0.618034 + 0.21) % 1,
      spills = f > 0.55 && band > 0.45,
      inner = band < 0.45;
    const share = mix(0.74, 0.975, band),
      swept = sweep(share);
    const blades = [0, 1, 2].map(index =>
      Array.from({ length: 33 }, (_, k) => frontPoint(index, k / 32, share, 1, 1, setup.frontOpening ?? 0)),
    );
    const base = flow.begin();
    const end = spills ? 100 : inner ? 72 : 66;
    let prev: V | undefined,
      travel = 0,
      y = 0.105 + 0.17 * f;
    for (let j = 0; j <= end; j++) {
      const x = -5.1 + j * 0.022,
        dy = frontRise(share, x - swept),
        { u, w } = foreWing.field(x - swept, y - dy);
      y += 0.022 * clamp(w / Math.max(u, 0.48), -0.3, 0.7) * (1 - smooth((x + 3.75) / 0.2));
      // Rise over each blade from just ahead of its leading edge.
      for (const blade of blades)
        for (const ahead of [0, 0.022, 0.044]) y = Math.max(y, heightAt(blade, x + ahead, -Infinity) + 0.008 + 0.05 * f);
      if (spills) y = Math.max(y, endplateCrown(x) * smooth((x + 4.6) / 0.35) + 0.012 + 0.04 * (f - 0.55));
      const wall = tipWidth(x, y),
        out = spills ? smooth((x + 4.02) / 0.4) : 0,
        turned = inner ? smooth((x + 3.78) / 0.3) : 0;
      const inboard = 0.38 + 0.2 * band;
      const z = mix(mix(share * wall, outboard(frontTyre) + 0.02 + 0.05 * band, out), inboard, turned);
      const h = y + floor;
      const shoulder = bell((x - frontAxle) / 0.34);
      const cp = clamp(foreWing.field(x - swept, y - dy).cp * (1 - out) - 0.42 * out * shoulder - 0.16 * out * (1 - out) * 4, -1.8, 0.95);
      if (prev) travel += Math.hypot(x - prev[0], h - prev[1], z - prev[2]) / Math.sqrt(Math.max(0.12, 1 - cp));
      prev = [x, h, z];
      flow.sample(x, h, z, cp, travel, smooth(j / 14) * smooth((end - j) / 12));
    }
    flow.end(base, true);
  }
  // The stagnation line divides the nose flow. The rising branch clears
  // the halo rail and turns outboard around the roll hoop.
  const noseLanes = Math.ceil(count / 5);
  for (let i = 0; i < noseLanes; i++) {
    yield;
    const f = (i + 0.5) / noseLanes;
    const start = flow.begin();
    let travel = 0,
      prev: V | undefined;
    for (let j = 0; j <= 148; j++) {
      const x = -4.88 + j * 0.025;
      const crown = noseProfile[j]!;
      const pillar = smooth((x + 3.05) / 0.61);
      const shoulder = smooth((x + 2.12) / 0.7);
      const z = 0.013 + 0.061 * f + 0.08 * pillar + 0.126 * shoulder;
      const y =
        floor +
        mix(crown + 0.045 + 0.075 * f + displacementChange * smooth((x + 4.15) / 1.2), 0.918 + 0.071 * f, pillar) -
        0.116 * smooth((x + 1.42) / 0.48);
      const slope = prev ? (y - prev[1]) / 0.025 : 0;
      const cp = 0.4 * bell((x + 4.44) / 0.13) - 0.31 * bell((x + 2.5) / 0.26) - 0.34 * slope * slope;
      if (prev) travel += Math.hypot(0.025, y - prev[1], z - prev[2]) / Math.sqrt(1 - cp);
      prev = [x, y, z];
      flow.sample(x, y, z, cp, travel, smooth(j / 12) * smooth((148 - j) / 14));
    }
    flow.end(start, true);
  }
  // Inboard branch of the wheel wake. It slips between the bargeboard's foot
  // and its lower slat, then climbs inboard of the slats onto the floor.
  for (let i = 0; i < Math.ceil(count / 5); i++) {
    yield;
    const f = (i + 0.5) / Math.ceil(count / 5);
    const start = flow.begin();
    let travel = 0,
      prev: V | undefined;
    for (let j = 0; j <= 88; j++) {
      const x = -2.83 + j * 0.015;
      const u = clamp((x + 2.56) / 0.71);
      const arch = Math.sin(pi * u);
      const aboard = smooth((x + 2.36) / 0.18);
      const z = mix(0.745 + 0.04 * f + 0.035 * bell((x + 2.67) / 0.16), floorHalf(x) - 0.07 + 0.04 * f, smooth((x + 2.36) / 0.4));
      const y = floor + mix(0.073 + 0.004 * (i % 2), floorTop(x, z) + 0.012 + 0.016 * (i % 2), aboard);
      const deficit = 0.26 * Math.exp(-(x + 2.83) / 0.65);
      const speed = (1 - deficit) * (1 + 0.22 * arch);
      if (prev) travel += Math.hypot(0.015, y - prev[1], z - prev[2]) / speed;
      prev = [x, y, z];
      flow.sample(x, y, z, 1 - speed * speed - deficit, travel, smooth(j / 12) * smooth((88 - j) / 20));
    }
    flow.end(start, true);
  }
  // Leakage curls around the outer floor lip, then joins the low-pressure
  // channel. Keep the roll outside the laminate until it is below the deck.
  const edgeLanes = Math.ceil(count / 4);
  for (let i = 0; i < edgeLanes; i++) {
    yield;
    const start = flow.begin(),
      f = (i + 0.5) / edgeLanes;
    let prev: V | undefined,
      travel = 0;
    for (let j = 0; j <= 108; j++) {
      const x = -1.94 + j * 0.018;
      const turn = smooth((x + 1.91 - 0.28 * f) / 0.58);
      const angle = pi * turn;
      const z = mix(
        floorHalf(x) + 0.015 + 0.02 * f + 0.021 * Math.sin(angle),
        0.353 + 0.117 * f,
        smooth((x + 1.28 - 0.28 * f) / 0.75),
      );
      const h = mix(floor + floorTop(x, z) + 0.02 + 0.035 * f, (floor + deck(x, z)) * (0.36 + 0.45 * f), turn);
      const cp = mix(-0.08, floorCp(x), turn) - 0.45 * Math.sin(angle) ** 2;
      if (prev) travel += Math.hypot(0.018, h - prev[1], z - prev[2]) / Math.sqrt(Math.max(0.15, 1 - cp));
      prev = [x, h, z];
      flow.sample(x, h, z, cp, travel, smooth(j / 16) * smooth((108 - j) / 18));
    }
    flow.end(start, true);
  }
  // Approximate wake spreading and attenuation downstream of the front wing.
  function frontWake(x: number, z: number) {
    const spread = frontHalf + 0.095 * Math.max(0, x + 3.88);
    const share = (frontHalf / spread) * bell(z / spread);
    return { rise: 2 * foreWing.induced * share, deficit: foreWing.induced * foreWing.cl * share };
  }
  // Cooling stream separates at the projecting lip and terminates at the core.
  for (const s of [-1, 1])
    for (let i = 0; i < 4; i++) {
      yield;
      const base = flow.begin();
      let travel = 0;
      for (let j = 0; j <= 64; j++) {
        const x = -2.89 + j * 0.02,
          entry = smooth((x + 2.55) / 0.36),
          inside = smooth((x + 2.19) / 0.53);
        const z = s * (0.365 + 0.049 * i + 0.021 * entry + (0.036 - 0.003 * i) * inside);
        const { rise, deficit } = frontWake(x, z);
        const h = floor + 0.379 + 0.028 * i + 0.018 * entry - 0.026 * inside + rise * (x + 3.88) * 0.32 * (1 - entry);
        const speed = (1 - deficit) * (1 - 0.23 * entry - 0.36 * inside);
        travel += 0.02 / speed;
        flow.sample(x, h, z, 1 - speed * speed, travel, smooth(j / 20) * (1 - smooth(inside)));
      }
      flow.end(base);
    }
  // Trace streamlines in both directions through the open slot. Seeding
  // upstream alone misses the narrow passage between the mainplane and flaps.
  function heightAt(points: V[], x: number, fallback: number) {
    if (x < points[0]![0] || x > points[32]![0]) return fallback;
    let lo = 0,
      hi = 32;
    while (hi - lo > 1) {
      const k = (hi + lo) >> 1;
      if (points[k]![0] < x) lo = k;
      else hi = k;
    }
    const a = points[lo]!,
      b = points[hi]!;
    return mix(a[1], b[1], (x - a[0]) / (b[0] - a[0]));
  }
  // March along the rotating pair in its local frame. As it goes broadside the streamwise
  // component dies away, then the other blade leads and the opposite faces are underneath.
  const open = turn >= 50;
  const delta = turn - (open ? 100 : 0);
  const attachedShare = smooth(1 - Math.abs(delta) / 50);
  const rearProfiles = rearSections(open);
  const rearRoutes = Math.ceil(count * (0.22 + turn * 0.0025));
  const frontRoutes = Math.ceil(count * 0.46);
  const routes = rearRoutes + frontRoutes;
  for (let i = 0; i < routes; i++) {
    yield;
    const front = i >= rearRoutes;
    const f = front ? (i - rearRoutes + 0.5) / frontRoutes : (i + 0.5) / rearRoutes;
    const band = (i * 0.618034 + 0.33) % 1;
    const second = front ? i % 2 === 1 : i % 4 === 2;
    // Leave room for the front slot brackets and the rear slot stays.
    const z = front
      ? 0.196 + 0.33 * band + (band > (second ? 0.227 : 0.118) ? 0.03 : 0)
      : 0.163 + 0.28 * band + (band > 0.27 ? 0.036 : 0);
    const spanwise = z / frontHalf;
    const offset = front ? sweep(spanwise) : 0;
    const rise = (x: number) => (front ? frontRise(spanwise, x - offset) : riseAt(x, z));
    const localField = front ? foreWing.field : field;
    const slotSkin = (index: number, face: number) =>
      Array.from({ length: 33 }, (_, j) =>
        front
          ? frontPoint(index, j / 32, spanwise, face, 1, setup.frontOpening ?? 0)
          : rearBlade(index, j / 32, z, face, open),
      );
    const bottom = slotSkin(second ? 1 : 0, 1);
    const next = front && !second ? slotSkin(2, -1) : null;
    // The first slot opens behind the fixed mainplane. A nearly upright flap can double back
    // in x, so bound the path by the underside of both blades seen from below.
    const gap = !front && !second;
    const top = gap
      ? [1, 2].flatMap(i => [-1, 1].flatMap(face =>
          Array.from({ length: 25 }, (_, k) => rearPoint(i, (1 - Math.cos(k * pi / 24)) / 2, z, face, turn)),
        ))
      : slotSkin(second ? 2 : 1, -1);
    function roof(x: number) {
      if (!gap) return heightAt(top, x, Infinity);
      if (x < 0.31) return Infinity;
      let limit = Infinity;
      for (const p of top) limit = Math.min(limit, p[1] + 1.2 * Math.abs(x - p[0]) - 0.002);
      return limit;
    }
    const leading = gap ? bottom[32]! : top[0]!;
    const ceiling = roof(leading[0]);
    const startY = mix(heightAt(bottom, leading[0], ceiling - 0.024) + 0.004, ceiling - 0.004, f);
    const section = (direction: number) => {
      let x = leading[0],
        y = startY;
      const route: V[] = [];
      for (let j = 0; j < 144; j++) {
        const step = direction * (front ? 0.006 : 0.011);
        if (front && x > -3.67) break;
        const minY = heightAt(bottom, x, -Infinity) + 0.003;
        const maxY = roof(x) - 0.003;
        y = clamp(y, minY, maxY);
        // Turned over, the rear slot bends too sharply to follow back over the front blade's round tail.
        if (second && x < leading[0] - (open && !front ? 0 : 0.067)) break;
        if (next && x > leading[0] && y > heightAt(next, x, Infinity) - 0.004) break;
        const localY = y - rise(x);
        const { u, w, cp: cpLocal } = localField(x - offset, localY);
        if (!front && second) {
          if (x > bottom[32]![0] + 0.12) break;
          const [a, b] = rearTurn(x, y, delta);
          route.push([a, b + floor, cpLocal]);
        } else route.push([x, y + floor, cpLocal]);
        if (gap && x >= 0.75) break;
        const mid = localField(
          x - offset + step / 2,
          localY + (step * clamp(w / Math.max(0.42, u), -0.72, 0.88)) / 2,
        );
        x += step;
        y = localY + step * clamp(mid.w / Math.max(0.42, mid.u), -0.72, 0.88) + rise(x);
      }
      return route;
    };
    const route = [...section(-1).reverse().slice(0, -1), ...section(1)];
    const base = flow.begin();
    let travel = 0;
    for (let j = 0; j < route.length; j++) {
      const [x, y, cp] = route[j]!;
      if (j) {
        const prev = route[j - 1]!;
        travel += Math.hypot(x - prev[0], y - prev[1]) / Math.sqrt(Math.max(0.1, 1 - cp));
      }
      const thickness = smooth(j / 14) * (gap ? 1 : smooth((route.length - j - 1) / 18));
      flow.sample(x, y, z, cp, travel, thickness * (!front && second ? attachedShare : 1));
      if (x >= 0.75) {
        flow.downstream(wakeField);
        break;
      }
    }
    flow.end(base, true);
  }
  for (let part = 0; part <= 6; part++) {
    yield;
    const diffuser = part === 6,
      front = part < 3,
      index = part % 3;
    const opening = front ? (setup.frontOpening ?? 0) : 0;
    const stations = diffuser ? diffuserFlow.edge.length - 1 : 48;
    const chordAt = (j: number) => 0.04 + (0.96 * j) / stations;
    const edge = diffuser
      ? diffuserFlow.edge
      : Array.from({ length: stations + 1 }, (_, j) => {
          const [x, y] = foil(index, chordAt(j), opening, -1, front ? frontSections : rearProfiles);
          const { u, w } = (front ? foreWing.field : field)(x, y - 0.003);
          return { x, y, speed: Math.max(0.25, Math.hypot(u, w)) };
        });
    const layer = diffuser ? diffuserFlow.layer : boundaryLayer(edge, setup.speed / 3.6, 0.01);
    const lanes = Math.ceil(count / (diffuser ? 6 : 12));
    for (let lane = 0; lane < lanes; lane++) {
      const start = flow.begin();
      const f = (lane + 0.5) / lanes;
      const [inner, outer] = floorLanes[lane % 2]!;
      const z = diffuser
        ? mix(inner + 0.022, outer - 0.024, f)
        : 0.176 + 0.265 * f + (f > 0.5 ? 0.04 : 0);
      const wall =
        diffuser || index === 0
          ? null
          : Array.from({ length: 33 }, (_, k) =>
              front
                ? frontPoint(Math.max(0, index - 1), k / 32, z / frontHalf, 1, 1, opening)
                : rearBlade(Math.max(0, index - 1), k / 32, z, 1, open),
            );
      let travel = 0,
        lastX = 0,
        lastH = 0,
        lastWall = 0,
        lastZ = 0,
        tangent = 0,
        origin = 0,
        startX = 0;
      for (let j = 0; j <= stations; j++) {
        const point = edge[j]!;
        const [x, y, side] = diffuser
          ? [point.x, deck(point.x, z), z]
          : front
            ? frontPoint(index, chordAt(j), z / frontHalf, -1, 1, opening)
            : rearBlade(index, chordAt(j), z, -1, open);
        const thickness = layer.stations[j]!.displacement;
        const clearance = diffuser ? Math.min(0.24 * (floor + y), 0.0025 + thickness * 0.55) : 0.0025 + 1.6 * thickness;
        const attached = y - clearance;
        if (!diffuser && j === layer.separated) {
          tangent = (y - lastWall) / (x - lastX);
          origin = attached;
          startX = x;
        }
        const detached = layer.separated >= 0 && j > layer.separated;
        const distance = detached ? x - startX : 0;
        // Continue the free shear layer from its last attached tangent.
        // Bound its envelope by the road and the adjacent blade.
        const ceiling = diffuser ? coreHeight(x, side) - floor : y;
        const streamline = diffuser
          ? ceiling - clearance
          : detached
            ? Math.min(attached, origin + tangent * distance - 0.04 * distance)
            : attached;
        const limit = wall ? heightAt(wall, x, -floor) + 0.002 : -0.85 * floor;
        const h = Math.max(limit, streamline);
        const deficit = clamp((attached - h) / (0.003 + thickness));
        const speed = (diffuser ? coreAxial(floor + ceiling) : point.speed) * (0.89 - 0.34 * deficit);
        if (j) travel += Math.hypot(x - lastX, h - lastH, side - lastZ) / speed;
        const moving = !front && !diffuser && index !== 0;
        const [px, py] = moving ? rearTurn(x, h, delta) : [x, h];
        flow.sample(
          px,
          py + floor,
          side,
          diffuser ? floorCp(x) : 1 - point.speed ** 2,
          travel,
          0.76 * (moving ? attachedShare : 1) * smooth(j / 5) * smooth((stations - j) / 6),
        );
        lastX = x;
        lastH = h;
        lastWall = y;
        lastZ = side;
      }
      flow.end(start, true);
    }
  }
  // Last, so the other particles keep their places when the flow solve lands.
  const podStart = flow.length;
  if (air) {
    let traced = podPaths.get(air);
    if (traced?.count !== count) podPaths.set(air, (traced = { count, paths: yield* tracePod(air, count) }));
    for (const { points, part } of traced.paths) {
      yield;
      const under = part === "under";
      // The front wing's upwash bends the approach, and its wake arrives slower.
      const heights: number[] = [];
      let drop = 0,
        side = 0,
        staySide = 0;
      for (let k = points.length - 4; k >= 0; k -= 4) {
        const [x, y, z] = points.slice(k, k + 3) as V;
        const next = points[k + 4] ?? x;
        drop += frontWake(x, z).rise * (1 - smooth((x + 2.75) / 0.6)) * (next - x);
        const thicker = (under ? -1 : 1) * displacementChange * smooth((x + 2.1) / 1.2) * (1 - smooth((x + 0.4) / 0.4));
        // The grid is too coarse to hold the rear wishbone's two legs. Ribbons off the crown ride over them, and the others
        // pass between them and the diffuser's shoulder, over its lip, then between the plate on the drum and the vane above.
        const beside = Math.abs(z);
        const { inner, outer, top, climb, from, to } = turningPlate;
        const plate =
          beside > inner - 0.01
            ? (top - floor + climb * clamp((x - from) / (to - from))) * smooth((x + 0.06) / 0.1) * (1 - smooth((beside - outer - 0.035) / 0.05))
            : 0;
        const lip = 0.045 * smooth((x - 0.24) / 0.06) * (1 - smooth((beside - 0.355) / 0.04));
        // The slats' lips across the floor's rear corner stand as high as the wall they start from.
        const lips = beside > slotRoot(x) - 0.03 && x < -0.3 ? slotWall(x) : 0;
        const least = Math.max(shoulderTop(x, beside) + lip, shoulderTop(x, beside - clamp(beside - podBase, 0, 0.04)), plate, lips) + 0.008;
        // Ahead of the drum they also duck below the brake duct's mouth.
        const mouth = 0.085 * smooth((beside - 0.43) / 0.025) * smooth((x + 0.38) / 0.09) * (1 - smooth((x + 0.12) / 0.12));
        const ceiling = mix(0.19, Math.min(0.19, 0.25 - floor - mouth), smooth((beside - inner + 0.03) / 0.03));
        const over =
          (under ? clamp(y, least, Math.max(ceiling, least)) - y : Math.max(0, Math.max(0.455, 0.36 + 0.36 * beside - floor) - y)) *
          smooth((x + (under ? 0.6 : 0.42)) / 0.13) *
          (1 - smooth((x - (under ? 0.29 : 0.14)) / 0.26));
        // Nor does it hold the bargeboard's brace, which falls outboard from the tub.
        const height = y - drop + thicker + over;
        const above = height - boardBrace(z);
        const lift = Math.abs(above) < 0.03 ? (0.03 - above) * bell((x + 2.57) / 0.1) : 0;
        // Nor the mirror's inboard stay, so each path keeps to the side it passes it on.
        const overStay = height - mirrorStayHeight(beside);
        if (!staySide && x < -2.1) staySide = Math.sign(overStay) || 1;
        const hop = beside > 0.36 && beside < 0.51 ? staySide * Math.max(0, 0.02 - staySide * overStay) * bell((x + 2.17) / 0.08) : 0;
        // Nor the rear wing's thin stays, so each path keeps to the side it leaves them on.
        const gap = height - rearStayHeight(Math.abs(z));
        if (!side && x < 0.62) side = Math.sign(gap) || 1;
        const clear = side * Math.max(0, 0.022 - side * gap) * smooth((x - 0.28) / 0.1) * (1 - smooth((x - 0.6) / 0.1));
        heights[k / 4] = Math.max(0.02, height + lift + hop + clear + floor);
      }
      const base = flow.begin();
      let travel = 0;
      for (let k = 0; k < points.length; k += 4) {
        const [x, , z] = points.slice(k, k + 3) as V;
        const h = heights[k / 4]!;
        const { deficit } = frontWake(x, z);
        const speed = points[k + 3]! * (1 - deficit);
        if (k) travel += Math.hypot(x - points[k - 4]!, h - heights[k / 4 - 1]!, z - points[k - 2]!) / speed;
        flow.sample(x, h, z, 1 - speed * speed - deficit, travel, smooth(k / 64) * (part === "cockpit" ? smooth((points.length - 4 - k) / 80) : 1));
      }
      if (points[points.length - 4]! >= 0.75) flow.downstream(wakeField);
      flow.end(base, true);
    }
    for (const points of tracePlate(air, Math.ceil(count / 2.5), (solution.cl * chord) / 2)) {
      yield;
      const base = flow.begin();
      let travel = 0;
      for (let k = 0; k < points.length; k += 4) {
        const [x, y, z, speed] = points.slice(k, k + 4) as [number, number, number, number];
        if (k) travel += Math.hypot(x - points[k - 4]!, y - points[k - 3]!, z - points[k - 2]!) / speed;
        flow.sample(x, y + floor, z, 1 - speed * speed, travel, smooth(k / 80));
      }
      if (points[points.length - 4]! >= 0.75) flow.downstream(wakeField);
      flow.end(base, true);
    }
  }
  const podEnd = flow.length;
  return { ...flow.finish(), podStart, podEnd };
}
