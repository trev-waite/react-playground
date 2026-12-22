import { bell, smooth, tau } from "./maths";

// FIA C10.7.2 rim dimensions and nominal slick treads, in metres.
// The inflated section beyond the lip is estimated from rear and plan views.
export const frontTyre = { tread: 0.28, radius: 0.3525, seat: 0.315, rim: 0.334, width: 0.335 };
export const rearTyre = { tread: 0.375, radius: 0.355, seat: 0.4013, rim: 0.4203, width: 0.421 };

export type Tyre = typeof rearTyre;

// Static tyre deflection in metres. The tread flattens while the rim
// and the outboard suspension pickups translate with the hub.
export const deflection = 0.007;
export const hubHeight = (tyre: Tyre) => tyre.radius - deflection;

export function loadedTread(y: number) {
  const h = y - deflection;
  return h <= 0 ? 0 : h < 0.006 ? h * smooth(h / 0.006) : h;
}

export const outboard = (tyre: Tyre) => (tyre === frontTyre ? 0.931 : 0.949);
export const wheelCenter = (tyre: Tyre) => outboard(tyre) - tyre.width / 2;
export const tyreArea = (tyre: Tyre) => 2 * tyre.width * tyre.radius;

export function slickProfile(front: boolean): [number, number][] {
  const { seat, width, radius, tread } = front ? frontTyre : rearTyre;
  const half = width / 2,
    edge = tread / 2;
  return [
    [seat / 2, 0.2314],
    [seat / 2, 0.247],
    [half - 0.004, 0.257],
    [half - 0.001, 0.269],
    [half, 0.283],
    [half - 0.001, 0.308],
    [half - 0.004, radius - 0.031],
    [half - 0.008, radius - 0.02],
    [edge + 0.011, radius - 0.011],
    [edge + 0.006, radius - 0.006],
    [edge, radius - 0.003],
    [edge - 0.012, radius - 0.001],
    [edge * 0.68, radius - 0.0004],
    [0, radius],
  ];
}

export const rollingRatio = hubHeight(rearTyre) / hubHeight(frontTyre);

// The GPU evaluates one tracer per cell of convective distance. Wrapping at
// a whole number of noise periods keeps motion continuous on long runs.
// Cross-plane velocities normalized by free-stream speed. The two finite-core
// vortices diffuse downstream, while the momentum deficit recovers more slowly.
export function tyreWake(distance: number, height: number, lateral: number, tyre: Tyre = rearTyre) {
  const d = Math.max(0, distance - tyre.radius);
  const spread = tyre.width * 0.52 + 0.093 * d;
  const decay = 1 / (1 + 0.78 * d);
  const deficit =
    0.56 * decay * bell(lateral / spread) * bell((height - 0.72 * tyre.radius) / (tyre.radius + 0.06 * d));
  const core = 0.051 + 0.039 * d;
  const center = 0.145 + 0.053 * d;
  const dy = height - center,
    imageY = height + center;
  let vertical = 0,
    transverse = 0,
    suction = 0;
  for (let sign = -1; sign <= 1; sign += 2) {
    const dz = lateral - sign * spread * 0.56;
    const kernel = (core * core) / (core * core + dy * dy + dz * dz);
    const strength = sign * 0.53 * core * decay;
    const spin = strength / (core * core + dy * dy + dz * dz);
    const image = strength / (core * core + imageY * imageY + dz * dz);
    vertical += (spin - image) * dz;
    transverse -= spin * dy - image * imageY;
    suction += kernel;
  }
  return {
    axial: 1 - deficit,
    vertical,
    transverse,
    cp: -0.32 * deficit - 0.49 * decay * suction,
  };
}

// Circulation of each tyre vortex over inlet speed, where it forms.
export const tyreCirculation = tau * 0.53 * 0.051;
