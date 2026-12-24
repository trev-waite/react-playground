import { channelRise, channelRoof, floorPlan } from "./floor";
import { clamp, mix, smooth } from "./maths";
import { kinematicViscosity } from "./wingPanels";

// Head's entrainment method, advanced along arc length on a tripped surface.
// Integrate momentum thickness and volume flux Ue * theta * H1 together.
// The attached-layer closure ends at separation (shape factor H = 2.4).
const releaseH1 = 3.3 + 1.5501 * (2.4 - 0.6778) ** -3.064;

export function boundaryLayer(edge: { x: number; y: number; speed: number }[], velocity: number, runup: number) {
  const nu = kinematicViscosity;
  const shape = (h1: number) =>
    h1 >= 5.3
      ? 1.1 + (0.8234 / (h1 - 3.3)) ** (1 / 1.287)
      : 0.6778 + (1.5501 / Math.max(0.01, h1 - 3.3)) ** (1 / 3.064);
  const initial = edge[0]!.speed * velocity;
  let theta = 0.036 * runup * ((initial * runup) / nu) ** -0.2;
  let flux = initial * theta * (3.3 + 0.8234 * (1.4 - 1.1) ** -1.287);
  let separated = -1,
    separationX: number | undefined;
  function slope(u: number, t: number, f: number, gradient: number) {
    const h1 = f / (u * t);
    const h = shape(h1);
    const cf = 0.246 * 10 ** (-0.678 * h) * ((u * t) / nu) ** -0.268;
    return [cf / 2 - ((h + 2) * t * gradient) / u, u * 0.0306 * Math.max(0.3, h1 - 3) ** -0.6169] as const;
  }
  const stations = edge.map(({ x, y, speed }, i) => {
    const end = speed * velocity;
    if (i && separated < 0) {
      const prev = edge[i - 1]!;
      const start = prev.speed * velocity,
        ds = Math.hypot(x - prev.x, y - prev.y);
      const gradient = (end - start) / ds;
      const n = Math.ceil(ds / 0.002);
      for (let j = 0; j < n; j++) {
        const u = mix(start, end, j / n),
          step = ds / n;
        const [a, b] = slope(u, theta, flux, gradient);
        const [c, d] = slope(u + (gradient * step) / 2, theta + (a * step) / 2, flux + (b * step) / 2, gradient);
        const h1 = flux / (u * theta);
        theta += c * step;
        flux += d * step;
        // Interpolate the H = 2.4 crossing inside the integration step.
        const next = flux / ((u + gradient * step) * theta);
        if (next <= releaseH1) {
          const fraction = clamp((h1 - releaseH1) / (h1 - next));
          separationX = mix(prev.x, x, (j + fraction) / n);
          theta -= c * step * (1 - fraction);
          separated = i;
          break;
        }
      }
    }
    const h = separated < 0 ? shape(flux / (end * theta)) : 2.4;
    return { theta, displacement: h * theta, shape: h };
  });
  return { stations, separated, separationX };
}

// Test attachment against the expanding channel before applying the
// empirical pressure-recovery loss. Once the layer lifts off, continue
// the core on the tangent to the roof and mix it out past the exit.
const diffuserRoof = Array.from({ length: 97 }, (_, i) => {
  const x = mix(floorPlan.kick, floorPlan.exit, i / 96);
  return { x, y: channelRise(x) };
});

export function diffuserLayer(speed: number, floorSpeed: (x: number, rise: number) => number) {
  const { lead, kick, exit } = floorPlan;
  const edge = diffuserRoof.map(({ x, y }) => ({ x, y, speed: floorSpeed(x, y) }));
  const layer = boundaryLayer(edge, speed / 3.6, kick - lead);
  const release = layer.separationX ?? exit;
  function shed(x: number, roof: (x: number) => number) {
    if (x <= release) return roof(x);
    const h = roof(release);
    const slope = (h - roof(release - 0.001)) / 0.001;
    const tangent = h + slope * (Math.min(x, exit) - release);
    return mix(Math.min(roof(x), tangent), roof(x), smooth((x - exit) / 0.45));
  }
  return {
    edge,
    layer,
    release,
    mean: (x: number, rise?: number) => (rise !== undefined && x <= release ? rise : shed(x, channelRise)),
    ceiling: (x: number, z: number) => shed(x, at => channelRoof(at, z)),
  };
}
