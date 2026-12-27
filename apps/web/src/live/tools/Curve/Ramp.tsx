import { resting, ride, settled, type Ball } from "./ball";
import { FRAME_MS, FRAMES, valueAt, type Blame, type Motion } from "./motion";
import type { View } from "./player";
import styles from "./Curve.module.css";

// Isometric, in the SVG's own units: time runs up to the right, and each slab is as wide as `WIDE` down to the right.
const [ACROSS, DOWN] = [0.894, 0.447];
const PITCH = 8.8;
const THICK = 6.4;
const WIDE = 104;
const FLOOR = 28;
const RISE = 168;
const RADIUS = 20;
/** The ground its rim covers in one radian: seen at this slant, a unit of ground is drawn shorter than a unit of ball. */
const ROLL = RADIUS / 1.264;
const [LEFT, BASE] = [12, 432];

const tall = (value: number) => Math.max(2, FLOOR + value * RISE);
const at = (time: number, wide: number, up: number) => [LEFT + (time + wide) * ACROSS, BASE + (wide - time) * DOWN - up] as const;
const face = (...corners: (readonly [number, number])[]) => `M${corners.map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`).join("L")}Z`;

/** The seams a ball shows once it has rolled this far: two circles round it through the ends of its axle. */
function seams(angle: number): string {
  let path = "";
  for (const turn of [angle, angle + Math.PI / 2]) {
    let drawing = false;
    for (let step = 0; step <= 48; step++) {
      const around = (step / 48) * 2 * Math.PI;
      const wide = Math.cos(around);
      const time = Math.sin(around) * Math.sin(turn);
      const up = Math.sin(around) * Math.cos(turn);
      const seen = ((wide - time) / Math.SQRT2) * 0.866 + up / 2 > 0;
      if (seen) path += `${drawing ? "L" : "M"}${(((time + wide) / Math.SQRT2) * RADIUS).toFixed(1)} ${((((wide - time) / Math.SQRT2) * 0.5 - up * 0.866) * RADIUS).toFixed(1)}`;
      drawing = seen;
    }
  }
  return path;
}

/** The motion as a ramp, a slab for each frame. The furthest comes first, so nearer ones cover it. */
export function Ramp() {
  return (
    <svg viewBox="0 0 548 492" preserveAspectRatio="xMinYMid" role="img" aria-label="The motion as a ramp, one slab for each frame, with a ball riding up it">
      <path className={styles.target} d={`M${at(0, 0, tall(1)).join(" ")}L${at(FRAMES * PITCH, 0, tall(1)).join(" ")}`} />
      <g data-ramp="">
        {Array.from({ length: FRAMES }, (_, index) => (
          <g key={index} className={styles.slab} data-slab="">
            <path className={styles.near} />
            <path className={styles.side} />
            <path className={styles.top} />
          </g>
        ))}
        <g data-ball="">
          <ellipse className={styles.shadow} rx={RADIUS * 0.8} ry={RADIUS * 0.4} />
          <g>
            <circle className={styles.ball} r={RADIUS} />
            <path className={styles.seams} />
          </g>
        </g>
      </g>
    </svg>
  );
}

export function rampView(root: HTMLElement): View {
  const ramp = root.querySelector<SVGGElement>("[data-ramp]")!;
  const rider = ramp.querySelector<SVGGElement>("[data-ball]")!;
  const [shadow, body] = Array.from(rider.children) as [SVGElement, SVGElement];
  const seam = body.lastElementChild!;
  const slabs = Array.from(ramp.querySelectorAll<SVGGElement>("[data-slab]")).reverse();
  let ball: Ball = resting(0);
  let last = 0;

  return {
    shape(values: Motion) {
      for (const [frame, slab] of slabs.entries()) {
        const [near, far, up] = [frame * PITCH, frame * PITCH + THICK, tall(values[frame]!)];
        const [front, side, top] = Array.from(slab.children);
        front!.setAttribute("d", face(at(near, 0, 0), at(near, WIDE, 0), at(near, WIDE, up), at(near, 0, up)));
        side!.setAttribute("d", face(at(near, WIDE, 0), at(far, WIDE, 0), at(far, WIDE, up), at(near, WIDE, up)));
        top!.setAttribute("d", face(at(near, 0, up), at(near, WIDE, up), at(far, WIDE, up), at(far, 0, up)));
      }
    },
    playTo(values: Motion, frame: number, blame: Blame | undefined, seconds: number, playing: boolean) {
      for (const [index, slab] of slabs.entries()) {
        const state = index > frame ? "ahead" : blame?.frames.has(index) ? "wrong" : "done";
        if (slab.dataset.state !== state) slab.dataset.state = state;
      }
      const ground = tall(valueAt(values, frame * FRAME_MS));
      if (!seconds) ball = resting(ground);
      else if (playing) ball = ride(ball, last, ground, seconds);
      else {
        // Wound back mid-air or mid-landing, it drops onto the ramp and rounds out as it rolls.
        const left = Math.exp(-seconds * 16);
        ball = { up: ground + (ball.up - last) * left, speed: 0, squash: ball.squash * left };
      }
      last = ground;

      const time = frame * PITCH + THICK / 2;
      const [x, floor] = at(time, WIDE / 2, ground);
      const high = ball.up - ground;
      shadow.setAttribute("transform", `translate(${x.toFixed(2)} ${floor.toFixed(2)}) scale(${(1 / (1 + high / 90)).toFixed(3)})`);
      body.setAttribute("transform", `translate(${x.toFixed(2)} ${(floor - high - RADIUS * (1 - ball.squash)).toFixed(2)}) scale(${(1 + ball.squash * 0.6).toFixed(3)} ${(1 - ball.squash).toFixed(3)})`);
      seam.setAttribute("d", seams((frame * PITCH) / ROLL));
      // Slabs nearer than the ball cover it.
      const nearer = slabs[Math.floor(frame) - 1] ?? null;
      if (rider.nextElementSibling !== nearer) ramp.insertBefore(rider, nearer);
      return playing && !settled(ball, ground);
    },
    place({ clientX, clientY }) {
      const { x, y } = new DOMPoint(clientX, clientY).matrixTransform(ramp.getScreenCTM()!.inverse());
      const time = (x - LEFT) / ACROSS - WIDE / 2;
      const up = BASE + (WIDE / 2 - time) * DOWN - y;
      return {
        frame: Math.min(FRAMES - 1, Math.max(0, time / PITCH)),
        value: Math.min(1.24, Math.max(-0.12, (up - FLOOR) / RISE)),
      };
    },
  };
}
