import { baseline } from "./car";
import { mix, pi, smooth, solveLinear, tau } from "./maths";
import { foil, rearSections, sections } from "./wings";

/** Share of the ideal span loading a plain wing reaches. The wings of NASA TN D-926 bear it out. */
const efficiency = 0.83;
/** Share of its ideal turning a slotted flap keeps up to 30°, from the measurements in figure 3 of NTRS 20150006019. */
const flapTurning = 0.8;
export const kinematicViscosity = 1.5e-5;

export const referenceDisplacement = (length: number) =>
  0.046 * length * ((length * (baseline.speed / 3.6)) / kinematicViscosity) ** -0.2;

export type FlowRegime = { layerScale: number; beta: number; speed?: number };

// Discrete vortex method. Bound circulation at quarter-panel, no normal velocity
// at three quarters. Strengths are divided by freestream speed, so have units of m.
// Everything about a wing that its height above the road leaves unchanged.
function wingShape(
  opening: number,
  profiles: typeof sections,
  width: number,
  { layerScale, beta }: FlowRegime,
) {
  // Estimate the change in slot mass flow from boundary-layer displacement
  // on the upstream lip. Scale only the turning of the slot-fed elements.
  const turning = profiles.map((_, k) => {
    if (!k) return 1;
    if (layerScale <= 1) return flapTurning;
    const [x, y] = foil(k - 1, 1, opening, 1, profiles);
    let gap = Infinity;
    for (let j = 0; j <= 20; j++) {
      const [a, b] = foil(k, 0.015 * j, opening, -1, profiles);
      gap = Math.min(gap, Math.hypot(a - x, b - y));
    }
    const displacement = referenceDisplacement(profiles[k - 1]!.c);
    return flapTurning * (1 - ((layerScale - 1) * displacement) / Math.max(gap - displacement, displacement * 2));
  });
  // Scale the transverse coordinate by Prandtl–Glauert beta in both
  // the collocation and sampling kernels for linear subsonic flow.
  const beta2 = beta * beta;
  const length = profiles.reduce((a, b) => a + b.c, 0);
  const aspect = width / length;
  const panels = profiles.flatMap((_, k) =>
    Array.from({ length: 10 }, (_, i) => {
      const a = foil(k, i / 10, opening, 0, profiles),
        b = foil(k, (i + 1) / 10, opening, 0, profiles);
      return {
        x: mix(a[0], b[0], 0.25),
        y: mix(a[1], b[1], 0.25),
        cx: mix(a[0], b[0], 0.75),
        cy: mix(a[1], b[1], 0.75),
        slope: (turning[k]! * (b[1] - a[1])) / (b[0] - a[0]),
      };
    }),
  );
  // Apply the same finite-span upwash at collocation and in the sampled
  // field. Localise it to the wing before handing off to the trailing pair.
  const leading = profiles[0]!.x,
    height = profiles[0]!.y,
    reach = Math.max(length, ...panels.map(p => p.cx - leading));
  const spanFactor = (x: number, y: number) => {
    const range = smooth(1 + (x - leading) / length) * (1 - smooth((x - leading - reach) / width));
    const vertical = 1 - smooth((Math.abs(y - height) - length / 2) / (width / 2));
    return range * vertical;
  };
  // Normal velocity at each control point from a unit vortex on every panel.
  const direct = Float64Array.from(
    panels.flatMap(p =>
      panels.map(q => {
        const dx = p.cx - q.x,
          dy = p.cy - q.y;
        return (beta / (tau * (dx * dx + beta2 * dy * dy))) * (dx + dy * p.slope);
      }),
    ),
  );
  const upwash = panels.map(p => spanFactor(p.cx, p.cy));
  return { panels, length, aspect, beta2, spanFactor, direct, upwash };
}

// Keep the few most recent results of a pure function.
function recent<A extends unknown[], T>(size: number, solve: (...args: A) => T) {
  const kept: { args: A; value: T }[] = [];
  return (...args: A) => {
    let at = kept.findIndex(entry => args.every((arg, i) => arg === entry.args[i]));
    if (at < 0) {
      at = kept.length;
      kept.push({ args, value: solve(...args) });
    }
    const [entry] = kept.splice(at, 1);
    kept.unshift(entry!);
    if (kept.length > size) kept.pop();
    return entry!.value;
  };
}

const shapeOf = recent(12, (opening: number, profiles: typeof sections, width: number, layerScale: number, beta: number) =>
  wingShape(opening, profiles, width, { layerScale, beta }),
);

// One pass over the car solves up to six wings.
const wingAt = recent(
  8,
  (
    opening: number,
    profiles: typeof sections,
    width: number,
    layerScale: number,
    beta: number,
    groundGap: number | undefined,
    onset: number,
    relief: number,
  ) => {
    const shape = shapeOf(opening, profiles, width, layerScale, beta);
    const { length, aspect, beta2, direct } = shape;
    const near = (y: number) => (groundGap === undefined ? 1 : smooth((y + groundGap) / 0.074));
    const spanFactor = (x: number, y: number) => shape.spanFactor(x, y) * near(y);
    const panels = shape.panels.map(p => ({ ...p, strength: 0 }));
    const n = panels.length;
    const rows = panels.map((p, i) => {
      const row = new Float64Array(n + 1);
      const factor = shape.upwash[i]! * near(p.cy),
        upwash = (2 * factor) / (pi * efficiency * relief * width);
      for (let j = 0; j < n; j++) {
        let normal = direct[i * n + j]! + upwash;
        if (groundGap !== undefined) {
          // Opposite image circulation enforces zero through-flow at the road.
          const q = panels[j]!;
          const dx = p.cx - q.x,
            imageY = p.cy + q.y + 2 * groundGap;
          normal -= (beta / (tau * (dx * dx + beta2 * imageY * imageY))) * (dx + imageY * p.slope);
        }
        row[j] = normal;
      }
      row[n] = p.slope - onset * factor;
      return row;
    });
    solveLinear(rows).forEach((strength, i) => (panels[i]!.strength = strength));
    let circulation = 0;
    for (const p of panels) circulation += p.strength;
    const cl = (2 * circulation) / length;
    const induced = cl / (pi * efficiency * relief * aspect);
    // Use a finite core only for display. The collocation equations above
    // use the singular kernel at distinct control points.
    function field(x: number, y: number, sent = onset) {
      let u = 1,
        w = 0;
      // Accumulate directly in the hot loop, including the road image.
      const core2 = 0.019 ** 2;
      for (let i = 0; i < n; i++) {
        const panel = panels[i]!,
          dx = x - panel.x,
          dy = y - panel.y;
        const r = dx * dx + core2,
          k = (beta * panel.strength) / tau;
        const direct = k / (r + beta2 * dy * dy);
        u -= dy * direct;
        w += dx * direct;
        if (groundGap !== undefined) {
          const imageY = y + panel.y + 2 * groundGap;
          const image = k / (r + beta2 * imageY * imageY);
          u += imageY * image;
          w -= dx * image;
        }
      }
      w += (induced + sent) * spanFactor(x, y);
      return { u, w, cp: 1 - u * u - w * w };
    }
    return { cl, induced, panels, field };
  },
);

type Surroundings = {
  /** Height of the reference plane above the road, where the road is near enough to matter. */
  groundGap?: number;
  /** Upward speed of the air the rest of the car sends at the wing, over the car's speed. */
  onset?: number;
  /** How far its endplates and the road cut the wing's induced drag. */
  relief?: number;
};

export const wing = (
  opening: number,
  profiles: typeof sections,
  width: number,
  { layerScale, beta }: FlowRegime,
  { groundGap, onset = 0, relief = 1 }: Surroundings = {},
) => wingAt(opening, profiles, width, layerScale, beta, groundGap, onset, relief);

/**
 * The rear wing at any point of its travel. It has only two settings and takes under 0.4 s to change, far too quick for the
 * air to settle round a half-turned flap, so in between each setting counts by its share.
 */
export function rearWing(opening: number, width: number, regime: FlowRegime, around: Surroundings) {
  const share = opening / 100;
  const parts = [false, true]
    .map(open => ({ open, share: open ? share : 1 - share }))
    .filter(part => part.share > 0)
    .map(part => ({ ...part, ...wing(0, rearSections(part.open), width, regime, around) }));
  const total = (value: (part: (typeof parts)[number]) => number) => parts.reduce((sum, part) => sum + part.share * value(part), 0);
  return {
    parts,
    cl: total(part => part.cl),
    induced: total(part => part.induced),
    panels: parts.flatMap(part => part.panels.map(p => ({ ...p, strength: part.share * p.strength }))),
    field(x: number, y: number, sent?: number) {
      let u = 0,
        w = 0;
      for (const part of parts) {
        const at = part.field(x, y, sent);
        u += part.share * at.u;
        w += part.share * at.w;
      }
      return { u, w, cp: 1 - u * u - w * w };
    },
  };
}
