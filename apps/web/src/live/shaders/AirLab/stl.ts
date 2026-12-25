import { extents, type Mesh, type Rotor } from "./mesh";
import type { V3 } from "./vectors";

// More than this takes too long to grid and draw.
const MOST_TRIANGLES = 2_000_000;
const TOO_MANY = "The model has over 2 million triangles. Simplify it first.";
// Beyond this even a text file holds more triangles than that.
const MOST_BYTES = 500e6;
// Part ids are bytes, and the importer adds wheels of its own.
const MOST_PARTS = 200;
const named = (name: string | undefined, fallback: string) => name?.trim().slice(0, 40) || fallback;

/** Refuses what no grid can be built around, in words the visitor can act on. */
function checked(mesh: Mesh): Mesh {
  if (!mesh.xyz.length || !mesh.xyz.every(Number.isFinite)) throw Error("The STL has no readable triangles.");
  if (extents(mesh).some(e => !(e > 0))) throw Error("The model is flat. Air Lab needs a closed shape.");
  return mesh;
}

/** Binary or ASCII STL. Binary attribute bytes and ASCII solid names become parts. */
export function readSTL(buffer: ArrayBuffer): Mesh {
  const view = new DataView(buffer);
  const count = buffer.byteLength >= 84 ? view.getUint32(80, true) : 0;
  const said = 84 + count * 50;
  const worded = /^\s*solid/.test(new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(1000, buffer.byteLength))));
  // Some programs start a binary file with "solid" as well, and some add bytes at the end.
  if (count && (said === buffer.byteLength || (!worded && said < buffer.byteLength))) return readBinary(view, count);
  if (!worded) throw Error("That is not an STL file.");
  return readText(new TextDecoder().decode(buffer));
}

function readBinary(view: DataView<ArrayBuffer>, count: number): Mesh {
  if (count > MOST_TRIANGLES) throw Error(TOO_MANY);
  const xyz = new Float32Array(count * 9),
    part = new Uint8Array(count);
  // The attribute word carries a part id; "parts=A,B,…" in the header names them.
  const header = new TextDecoder().decode(new Uint8Array(view.buffer, 0, 80));
  const titles = /parts=([^\0]*)/.exec(header)?.[1]?.split(",");
  const ids = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    for (let j = 0; j < 9; j++) xyz[9 * i + j] = view.getFloat32(96 + i * 50 + j * 4, true);
    const attr = view.getUint16(132 + i * 50, true);
    if (!ids.has(attr) && ids.size < MOST_PARTS) ids.set(attr, ids.size);
    part[i] = ids.get(attr) ?? 0;
  }
  const names = [...ids.keys()].map(a => named(titles?.[a], ids.size > 1 ? `Part ${a}` : "Model"));
  return checked({ xyz, part, names, half: false, rotors: [] });
}

function readText(text: string): Mesh {
  const xyz: number[] = [],
    part: number[] = [],
    names: string[] = [];
  // Read in one pass, so a huge file is refused as soon as it is over the limit.
  for (const [, solid, x, y, z] of text.matchAll(/^[ \t]*solid\b[ \t]*(.*)|vertex\s+(\S+)\s+(\S+)\s+(\S+)/gm)) {
    if (x === undefined) {
      xyz.length = 9 * part.length;
      if (names.length < MOST_PARTS) names.push(named(solid, `Part ${names.length + 1}`));
      continue;
    }
    xyz.push(+x, +y!, +z!);
    if (xyz.length < 9 * (part.length + 1)) continue;
    part.push(Math.max(0, names.length - 1));
    if (part.length > MOST_TRIANGLES) throw Error(TOO_MANY);
  }
  xyz.length = 9 * part.length;
  // A first line such as "solid_ball" names nothing.
  if (!names.length) names.push("Model");
  return checked({ xyz: new Float32Array(xyz), part: new Uint8Array(part), names, half: false, rotors: [] });
}

/** Reads a file the visitor chose, and guesses how it sits. */
export async function openSTL(file: File) {
  if (file.size > MOST_BYTES) throw Error("The file is over 500 MB. Simplify the model first.");
  const raw = readSTL(await file.arrayBuffer());
  return { raw, ...guess(raw) };
}
export type Opened = Awaited<ReturnType<typeof openSTL>>;

/** A first guess at how an imported model sits: flattest way up, longest side along the flow. */
export function guess(mesh: Mesh) {
  const e = extents(mesh);
  const up = e.indexOf(Math.min(...e));
  const x = e[(up + 2) % 3]!,
    z = e[(up + 1) % 3]!;
  const long = Math.max(x, z);
  // Millimetre files are common; anything over 20 units long is taken as millimetres.
  return { up, turns: z > x ? 1 : 0, length: long > 20 ? long / 1000 : long };
}
/** Turns an imported model so its `up` axis is y, then by quarter turns about it. */
export function orient(mesh: Mesh, up: number, turns: number): Mesh {
  const out = new Float32Array(mesh.xyz.length);
  for (let i = 0; i < out.length; i += 3) {
    let x = mesh.xyz[i + ((up + 2) % 3)]!,
      z = mesh.xyz[i + ((up + 1) % 3)]!;
    for (let k = 0; k < turns; k++) [x, z] = [z, -x];
    out.set([x, mesh.xyz[i + up]!, z], i);
  }
  return { ...mesh, xyz: out };
}

function endsOf(v: number[]): [number, number] {
  return v.reduce(([a, b], x) => [Math.min(a, x), Math.max(b, x)] as [number, number], [Infinity, -Infinity]);
}

function centreOf(xyz: Float32Array, t: number) {
  return [0, 1, 2].map(a => (xyz[t * 9 + a]! + xyz[t * 9 + 3 + a]! + xyz[t * 9 + 6 + a]!) / 3) as V3;
}

function normalOf(xyz: Float32Array, t: number) {
  const v = (k: number) => xyz[t * 9 + k]!;
  const a = [v(3) - v(0), v(4) - v(1), v(5) - v(2)] as const,
    b = [v(6) - v(0), v(7) - v(1), v(8) - v(2)] as const;
  const n: V3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const m = Math.hypot(...n) || 1;
  return n.map(c => c / m) as V3;
}

/**
 * Readies an imported model: scaled to `length` metres along x, resting on the road. A model
 * that is mirror-symmetric about its centreline is solved as a half. Round treads standing on
 * the road become wheels, spinning with the belt; their stations set the axles.
 */
export function prepareSTL(mesh: Mesh, length: number): Mesh {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity];
  const units = length / extents(mesh)[0];
  let xyz = mesh.xyz.map(v => v * units);
  for (let i = 0; i < xyz.length; i++) {
    lo[i % 3] = Math.min(lo[i % 3]!, xyz[i]!);
    hi[i % 3] = Math.max(hi[i % 3]!, xyz[i]!);
  }
  for (let i = 0; i < xyz.length; i++) xyz[i] = xyz[i]! - [lo[0]!, lo[1]!, (lo[2]! + hi[2]!) / 2][i % 3]!;
  const L = hi[0]! - lo[0]!;
  const T = xyz.length / 9;
  const centroid = (t: number, a: number) => (xyz[t * 9 + a]! + xyz[t * 9 + 3 + a]! + xyz[t * 9 + 6 + a]!) / 3;

  // Symmetry: occupied bins of triangle centroids must match their mirror images.
  const bin = L / 200;
  const key = (x: number, y: number, z: number) => `${Math.floor(x / bin)},${Math.floor(y / bin)},${Math.floor(z / bin)}`;
  const occupied = new Set<string>();
  for (let t = 0; t < T; t++) occupied.add(key(centroid(t, 0), centroid(t, 1), centroid(t, 2)));
  let hits = 0,
    tries = 0;
  for (let t = 0; t < T; t += Math.max(1, Math.floor(T / 4000))) {
    const x = centroid(t, 0),
      y = centroid(t, 1),
      z = -centroid(t, 2);
    tries++;
    let found = false;
    for (let d = -1; d <= 1 && !found; d++) found = occupied.has(key(x, y, z + d * bin * 0.5)) || occupied.has(key(x + d * bin * 0.5, y, z));
    if (found) hits++;
  }
  const half = tries > 0 && hits / tries > 0.97;
  let part = mesh.part;
  if (half) {
    const keep: number[] = [];
    for (let t = 0; t < T; t++) if (Math.max(xyz[t * 9 + 2]!, xyz[t * 9 + 5]!, xyz[t * 9 + 8]!) > 0) keep.push(t);
    const next = new Float32Array(keep.length * 9);
    keep.forEach((t, i) => next.set(xyz.subarray(t * 9, t * 9 + 9), i * 9));
    xyz = next;
    part = Uint8Array.from(keep, t => mesh.part[t]!);
  }

  // Wheels: where the model touches the road, look for a round tread standing on that spot.
  const names = [...mesh.names];
  const parts = Uint8Array.from(part);
  const rotors: Rotor[] = [];
  const count = xyz.length / 9;
  const spots: { x: number[]; z: number[] }[] = [];
  for (let i = 0; i < xyz.length; i += 3) {
    if (xyz[i + 1]! > 0.002 * L) continue;
    const x = xyz[i]!,
      z = xyz[i + 2]!;
    const spot = spots.find(s => Math.abs(s.x[0]! - x) < 0.05 * L && Math.abs(s.z[0]! - z) < 0.12 * L);
    if (spot) {
      spot.x.push(x);
      spot.z.push(z);
    } else spots.push({ x: [x], z: [z] });
  }
  const treads = spots.flatMap(s => {
    const cx = (endsOf(s.x)[0] + endsOf(s.x)[1]) / 2,
      cz = (endsOf(s.z)[0] + endsOf(s.z)[1]) / 2;
    const near: number[] = [];
    for (let t = 0; t < count; t++) {
      const [x, y, z] = centreOf(xyz, t);
      if (Math.abs(x - cx) < 0.13 * L && y < 0.26 * L && Math.abs(z - cz) < 0.08 * L) near.push(t);
    }
    // A sample is plenty to fit a circle to, once the spokes and brakes that face along the axle are out of it.
    const round = near.map(t => ({ at: centreOf(xyz, t), n: normalOf(xyz, t) })).filter(f => Math.abs(f.n[2]) < 0.44);
    const every = Math.ceil(round.length / 6000);
    const faces = round.filter((_, i) => i % every === 0);
    let best = { seen: 0, r: 0, z: [] as number[] };
    for (let r = 0.03 * L; r < 0.125 * L; r *= 1.01) {
      const bins = new Set<number>(),
        z: number[] = [];
      for (const { at, n } of faces) {
        const dx = at[0] - cx,
          dy = at[1] - r,
          d = Math.hypot(dx, dy);
        if (Math.abs(d - r) > 0.03 * r || Math.abs(dx * n[0] + dy * n[1]) < 0.9 * d) continue;
        bins.add(Math.floor((Math.atan2(dy, dx) / Math.PI + 1) * 12));
        z.push(at[2]);
      }
      if (bins.size > best.seen || (bins.size === best.seen && z.length > best.z.length)) best = { seen: bins.size, r, z };
    }
    return best.seen >= 18 ? [{ x: cx, r: best.r, z: endsOf(best.z), near }] : [];
  });
  treads.sort((a, b) => a.x - b.x);
  for (const w of treads) {
    let rotor = rotors.find(o => Math.abs(o.center[0] - w.x) < 0.05 * L);
    if (!rotor) {
      const name = w === treads[0] ? "Front tyres" : Math.abs(w.x - treads[treads.length - 1]!.x) < 0.05 * L ? "Rear tyres" : `Tyres ${rotors.length + 1}`;
      let id = names.indexOf(name);
      if (id < 0) id = names.push(name) - 1;
      rotor = { part: id, center: [w.x, w.r, 0], radius: w.r };
      rotors.push(rotor);
    }
    for (const t of w.near) {
      const [x, y, z] = centreOf(xyz, t);
      if (Math.hypot(x - w.x, y - w.r) < 1.03 * w.r && z > w.z[0] - 0.002 * L && z < w.z[1] + 0.002 * L) parts[t] = rotor.part;
    }
  }
  const stations = rotors.map(r => r.center[0]).sort((a, b) => a - b);
  const axles = stations.length >= 2 && stations[stations.length - 1]! - stations[0]! > 0.2 * L ? { front: stations[0]!, rear: stations[stations.length - 1]! } : undefined;
  return { xyz, part: parts, names, half, rotors, axles };
}
