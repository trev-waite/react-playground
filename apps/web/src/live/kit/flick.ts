export type FlickSample = { x: number; y: number; at: number };

const WINDOW_MS = 90;
const STALE_MS = 60;

/** Recent pointer positions, so a release can carry the speed of the last few moves. */
export function createFlick() {
  let samples: FlickSample[] = [];
  return {
    reset(sample: FlickSample) {
      samples = [sample];
    },
    add(sample: FlickSample) {
      samples.push(sample);
      const since = sample.at - WINDOW_MS;
      while (samples.length > 2 && samples[0]!.at < since) samples.shift();
      if (samples[0]!.at < since) samples[0] = { ...samples[0]!, at: since };
    },
    /** Pixels per second at `now`; zero when the pointer had stopped before letting go. */
    velocity(now: number, maxSpeed = Infinity): { x: number; y: number } {
      const last = samples.at(-1);
      const first = samples[0];
      if (!last || !first || last === first || now - last.at > STALE_MS) return { x: 0, y: 0 };
      const seconds = Math.max(0.008, (last.at - first.at) / 1000);
      let x = (last.x - first.x) / seconds;
      let y = (last.y - first.y) / seconds;
      const speed = Math.hypot(x, y);
      if (speed > maxSpeed) {
        x *= maxSpeed / speed;
        y *= maxSpeed / speed;
      }
      return { x, y };
    },
  };
}

export type Flick = ReturnType<typeof createFlick>;
