export const CELLS = 96;
/** How fast long waves run, in units of the box's hurried seconds: a real 160 m wave runs 16 m/s. */
const RUN = 1.4;
const CALM = 0.22;
const STEP = 1 / 60;

export type Sea = ReturnType<typeof createSea>;

/** The sea's surface inside the box, as heights on a grid. */
export function createSea(half: number) {
  const width = (2 * half) / (CELLS - 1);
  const height = new Float32Array(CELLS * CELLS);
  const rising = new Float32Array(CELLS * CELLS);
  const foam = new Float32Array(CELLS * CELLS);
  /** Height and foam side by side, for drawing. */
  const drawn = new Float32Array(CELLS * CELLS * 2);
  let owed = 0;

  const cellAt = (value: number) => (value + half) / width;

  function step() {
    const pull = (RUN / width) ** 2 * STEP;
    const calm = Math.exp(-CALM * STEP);
    for (let k = 1; k < CELLS - 1; k++) {
      for (let i = 1; i < CELLS - 1; i++) {
        const at = k * CELLS + i;
        rising[at] = (rising[at]! + pull * (height[at - 1]! + height[at + 1]! + height[at - CELLS]! + height[at + CELLS]! - 4 * height[at]!)) * calm;
      }
    }
    // Waves leave through the sides as if the sea went on beyond them.
    const leave = (RUN * STEP) / width;
    for (let i = 0; i < CELLS; i++) {
      for (const [edge, inner] of [[i, i + CELLS], [(CELLS - 1) * CELLS + i, (CELLS - 2) * CELLS + i], [i * CELLS, i * CELLS + 1], [i * CELLS + CELLS - 1, i * CELLS + CELLS - 2]] as const) {
        height[edge] = height[edge]! + leave * (height[inner]! - height[edge]!);
      }
    }
    let mean = 0;
    for (let k = 1; k < CELLS - 1; k++) {
      for (let i = 1; i < CELLS - 1; i++) {
        const at = k * CELLS + i;
        height[at] = height[at]! + rising[at]! * STEP;
        mean += height[at]!;
      }
    }
    // What a berg's fall pushes down has to come up elsewhere, and slowly does.
    mean /= CELLS * CELLS;
    const back = mean * 0.02;
    const thin = Math.exp(-0.16 * STEP);
    for (let at = 0; at < height.length; at++) {
      height[at] = Math.max(-0.6, Math.min(0.6, height[at]! - back));
      foam[at] = foam[at]! * thin;
    }
  }

  return {
    drawn,
    advance(seconds: number) {
      owed += seconds;
      while (owed >= STEP) {
        step();
        owed -= STEP;
      }
      for (let at = 0; at < height.length; at++) {
        drawn[at * 2] = height[at]!;
        drawn[at * 2 + 1] = foam[at]!;
      }
    },
    /** Ice crossing the surface at a place carries the water there up or down with it, and churns it white. */
    stir(x: number, z: number, vx: number, vy: number, vz: number, seconds: number) {
      const i = Math.round(cellAt(x));
      const k = Math.round(cellAt(z));
      if (i < 2 || k < 2 || i > CELLS - 3 || k > CELLS - 3) return;
      const speed = Math.sqrt(vx * vx + vy * vy + vz * vz);
      const lift = Math.max(-2.2, Math.min(2.2, vy)) * seconds * 1.5;
      const churn = Math.max(0, speed - 0.12) * seconds * 1.3;
      for (let dk = -1; dk <= 1; dk++) {
        for (let di = -1; di <= 1; di++) {
          const at = (k + dk) * CELLS + i + di;
          const share = (2 - Math.abs(di)) * (2 - Math.abs(dk)) * 0.25;
          rising[at] = rising[at]! + lift * share;
          foam[at] = Math.min(1, foam[at]! + churn * share);
        }
      }
    },
    heightAt(x: number, z: number) {
      const i = Math.max(0, Math.min(CELLS - 1, Math.round(cellAt(x))));
      const k = Math.max(0, Math.min(CELLS - 1, Math.round(cellAt(z))));
      return height[k * CELLS + i]!;
    },
  };
}
