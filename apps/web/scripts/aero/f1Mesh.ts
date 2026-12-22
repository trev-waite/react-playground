import { settle } from "../../src/live/shaders/F1Aero/aeroPlatform";
import { chassis } from "../../src/live/shaders/F1Aero/bodyMesh";
import { frontAxle } from "../../src/live/shaders/F1Aero/car";
import { flaps } from "../../src/live/shaders/F1Aero/flapMesh";
import { operatingLoads, platform } from "../../src/live/shaders/F1Aero/loads";
import { mesher } from "../../src/live/shaders/F1Aero/mesher";

// F1 Aero's car as a binary STL for Air Lab: metres, x downstream, y up, resting on the road,
// in the attitude F1 Aero settles to at 240 km/h. Each triangle's attribute word is its part.
const names = ["Body", "Front wing", "Floor", "Rear wing", "Beam wing", "Front tyres", "Rear tyres"];
const axles = [frontAxle, 0];
const radius = 0.355;

function partOf(x: number, y: number, z: number) {
  const wheel = axles.findIndex(ax => Math.abs(z) > 0.45 && Math.hypot(x - ax, y - radius) < radius + 0.02);
  if (wheel >= 0) return 5 + wheel;
  if (x < frontAxle - 0.35 && y < 0.42) return 1;
  if (x > 0.36 && y > 0.5) return 3;
  if (x > 0.2 && y > 0.2 && Math.abs(z) < 0.5) return 4;
  if ((y < 0.12 && x > frontAxle && x < 0.6) || (x > -0.6 && y < 0.35 && Math.abs(z) < 0.5)) return 2;
  return 0;
}

export function f1Mesh() {
  const initial = { speed: 240, ride: 55, opening: 0, frontOpening: 0 };
  const state = settle(
    { ...platform, rest: initial.ride },
    (ride, frontRide) => operatingLoads({ ...initial, ride, frontRide }),
    solution => solution.axles,
  );
  const car = mesher();
  chassis(car);
  flaps(car, initial.opening, initial.frontOpening);
  const { vertices, indices } = car;
  const buffer = new ArrayBuffer(84 + (50 * indices.length) / 3);
  new Uint8Array(buffer).set(new TextEncoder().encode(`AirLab parts=${names.join(",")}`));
  const view = new DataView(buffer);
  const point = (i: number) => {
    const p = 10 * i;
    // Body vertices carry the settled ride and rake; wheels stay on the road.
    const lift = (state.ride * 0.001 + state.rake * (vertices[p]! - platform.throat)) * vertices[p + 9]!;
    return [vertices[p]!, vertices[p + 1]! + lift, vertices[p + 2]!];
  };
  let faces = 0;
  for (let i = 0; i < indices.length; i += 3) {
    // Material 11 is the drawn road.
    if (vertices[10 * indices[i]! + 6]! % 20 === 11) continue;
    const tri = [point(indices[i]!), point(indices[i + 1]!), point(indices[i + 2]!)];
    const u = [0, 1, 2].map(k => tri[1]![k]! - tri[0]![k]!),
      v = [0, 1, 2].map(k => tri[2]![k]! - tri[0]![k]!);
    const n = [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!];
    const length = Math.hypot(...n);
    if (!length) continue;
    const at = 84 + 50 * faces;
    n.forEach((c, k) => view.setFloat32(at + 4 * k, c / length, true));
    tri.forEach((p, j) => p.forEach((c, k) => view.setFloat32(at + 12 + 12 * j + 4 * k, c, true)));
    const centre = (k: number) => (tri[0]![k]! + tri[1]![k]! + tri[2]![k]!) / 3;
    view.setUint16(at + 48, partOf(centre(0), centre(1), centre(2)), true);
    faces++;
  }
  view.setUint32(80, faces, true);
  return { data: buffer.slice(0, 84 + faces * 50), faces, ride: state.ride, rake: state.rake };
}

if (import.meta.main) {
  const out = Bun.argv[2] ?? "f1-aero.stl";
  const { data, faces, ride, rake } = f1Mesh();
  await Bun.write(out, data);
  console.log(`${out}: ${faces} triangles, ride ${ride.toFixed(1)} mm, rake ${(rake * 1000).toFixed(2)} mm/m`);
}
