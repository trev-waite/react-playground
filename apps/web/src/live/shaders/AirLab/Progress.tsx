import { useEffect, useLayoutEffect, useRef } from "react";
import { watchShowcase } from "@/live/kit/showcase";
import { type VisibleLoop, visibleLoop } from "@/live/kit/visibleLoop";
import styles from "./AirLab.module.css";

type Stage = "building" | "settling" | "still" | "steady";
type Shown = { stage: Stage; share: number };

const wait = (seconds: number) =>
  seconds > 90 ? `about ${Math.round(seconds / 60)} min left` : seconds > 15 ? `about ${10 * Math.ceil(seconds / 10)} s left` : "a few seconds left";

const lines = [-2, -1, 0, 1, 2];
const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Streamlines, tangled ahead of the front and straight behind it. `front` is the front's place and `t` the time, in seconds. */
function drawAir(c: CanvasRenderingContext2D, w: number, h: number, front: number, t: number, building: boolean) {
  c.clearRect(0, 0, w, h);
  c.lineWidth = 1.25;
  c.lineCap = "round";
  // The middle of the front leads, as it does along a wall.
  const reach = (line: number) => front * (w + 24) - 12 - 3 * line * line;
  const y = (line: number, x: number) => {
    const tangle = smooth(reach(line) - 4, reach(line) + 44, x) * (0.75 + 0.25 * Math.sin(0.021 * x - 1.3 * t));
    const swirl = Math.sin(0.052 * x - 3.1 * t + 1.9 * line) + 0.6 * Math.sin(0.093 * x - 4.7 * t - 2.7 * line) + 0.35 * Math.sin(0.171 * x - 6.3 * t + 4.1 * line);
    return h / 2 + (h / 6) * line * (1 - 0.35 * tangle) + (h / 7) * tangle * swirl;
  };
  const trace = (line: number, from: number, to: number) => {
    c.beginPath();
    for (let x = from; x < to; x += 3) c.lineTo(x, y(line, x));
    c.lineTo(to, y(line, to));
    c.stroke();
  };
  for (const line of lines) {
    const at = Math.min(w, Math.max(0, reach(line)));
    c.strokeStyle = "#ffffff4d";
    if (at < w) trace(line, at, w);
    c.strokeStyle = "#ff794a";
    if (at > 0) trace(line, 0, at);
    // Specks of light carried along each line show which way the air goes.
    c.strokeStyle = building ? "#ff9d78" : "#ffffffd9";
    for (let i = 0; i < 2; i++) {
      const x = ((((t * 0.42 + i / 2 + 0.37 * line) % 1) + 1) % 1) * (w + 32) - 16;
      trace(line, x, x + (building ? 20 : 10));
    }
    if (at > 0 && at < w) {
      const glow = h / 5;
      const lit = c.createRadialGradient(at, y(line, at), 0, at, y(line, at), glow);
      lit.addColorStop(0, "#fff");
      lit.addColorStop(0.22, "#ffb596");
      lit.addColorStop(1, "#ff794a00");
      c.fillStyle = lit;
      c.fillRect(at - glow, y(line, at) - glow, 2 * glow, 2 * glow);
    }
  }
}

/** What the tunnel is doing, how far it has got and how long that leaves. */
export function Progress({ stage, words, share, left }: Shown & { words: string; left: number | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const loop = useRef<VisibleLoop | null>(null);
  const goal = useRef<Shown>({ stage, share });
  const settling = stage === "settling" && share < 1;

  useEffect(() => {
    const on = canvas.current!;
    const c = on.getContext("2d");
    if (!c) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    const now = { front: 0, t: 0, steady: 0, w: 0, h: 0, dpr: 1 };
    const air = visibleLoop(on, (_, ms) => {
      const { stage, share } = goal.current;
      const dt = Math.min(0.05, ms / 1000);
      const to = stage === "building" ? 0 : stage === "steady" ? 1 : share;
      now.front += (to - now.front) * (calm.matches ? 1 : 1 - Math.exp(-3 * dt));
      now.t += calm.matches ? 0 : dt;
      now.steady = stage === "steady" ? now.steady + dt : 0;
      c.setTransform(now.dpr, 0, 0, now.dpr, 0, 0);
      drawAir(c, now.w, now.h, now.front, now.t, stage === "building");
      // Once steady it straightens and fades, then stops drawing.
      return !calm.matches && stage !== "still" && now.steady < 2;
    });
    loop.current = air;
    const sized = new ResizeObserver(() => {
      const dpr = Math.min(2, devicePixelRatio);
      Object.assign(now, { w: on.clientWidth, h: on.clientHeight, dpr });
      on.width = Math.round(now.w * dpr);
      on.height = Math.round(now.h * dpr);
      if (!on.closest("[data-showcase]")) air.wake();
    });
    sized.observe(on);
    const unwatch = watchShowcase(on, showing => (showing ? air.sleep() : air.wake()));
    return () => {
      unwatch();
      sized.disconnect();
      air.stop();
    };
  }, []);
  useLayoutEffect(() => {
    goal.current = { stage, share };
    if (!canvas.current!.closest("[data-showcase]")) loop.current?.wake();
  }, [stage, share]);

  return (
    <div className={styles.progress} data-stage={stage}>
      <p>
        <b role="status">{words}</b>
        {settling && (
          <span>
            {Math.round(100 * share)}%{left !== null && `, ${wait(left)}`}
          </span>
        )}
      </p>
      <div role="progressbar" aria-label="Air settling" aria-valuenow={Math.round(100 * share)}>
        <canvas ref={canvas} />
      </div>
    </div>
  );
}
