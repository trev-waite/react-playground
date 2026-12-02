import { FinishingLoader } from "@/live/kit/FinishingLoader/FinishingLoader";
import type { LoaderFrame } from "@/live/kit/FinishingLoader/loaderLoop";

const SEGMENTS = 64;
const TILT = 0.38;
const SPIN = 1.15;
const STEP = Math.PI / 4;
const DEPTH_LEVELS = [0.26, 0.42, 0.68, 0.96] as const;
const FADE_FROM = 0.35;
const LOOKAHEAD = 0.5;
const FINISHED_WIDTH = 1.25;
const FINISHED_WIDTH_LOW_DENSITY = 1.5;
const SETTLE_BY = 0.35;
const LATITUDES = [-58, -26, 0, 26, 58].map(degrees => (degrees * Math.PI) / 180);
const MERIDIANS = [0, 1, 2, 3].map(index => index * STEP);

type Ring = (angle: number, point: Float64Array) => void;

const RINGS: Ring[] = [
  ...LATITUDES.map((latitude): Ring => (angle, point) => {
    point[0] = Math.cos(latitude) * Math.cos(angle);
    point[1] = Math.sin(latitude);
    point[2] = Math.cos(latitude) * Math.sin(angle);
  }),
  ...MERIDIANS.map((longitude): Ring => (angle, point) => {
    point[0] = Math.cos(angle) * Math.cos(longitude);
    point[1] = Math.sin(angle);
    point[2] = Math.cos(angle) * Math.sin(longitude);
  }),
];

export function depthLevel(depth: number): number {
  return Math.min(DEPTH_LEVELS.length - 1, Math.max(0, Math.floor(((depth + 1) / 2) * DEPTH_LEVELS.length)));
}

export function ringFade(done: number): number {
  const t = Math.min(1, Math.max(0, (done - FADE_FROM) / (1 - FADE_FROM)));
  return t * t * (3 - 2 * t);
}

export function ringSettle(done: number): number {
  const t = Math.min(1, Math.max(0, done / SETTLE_BY));
  return t * t * (3 - 2 * t);
}

export function restingSpin(spin: number): number {
  return Math.ceil((spin + LOOKAHEAD) / STEP) * STEP;
}

export function createSpin() {
  let offset = 0;
  let rest: number | undefined;
  let rebased = false;
  let last = 0;
  return (time: number, done: number): { spin: number; rest: number | undefined } => {
    let turning = time * SPIN + offset;
    if (done <= 0) {
      rest = undefined;
      rebased = false;
    } else {
      rest ??= restingSpin(turning);
    }
    if (rest !== undefined && !rebased && (done >= 1 || done < last)) {
      offset += rest - turning;
      turning = rest;
      rebased = true;
    }
    last = done;
    return { spin: rest === undefined ? turning : turning + (rest - turning) * done, rest };
  };
}

export function createSphereDraw() {
  const xs = new Float32Array(SEGMENTS + 1);
  const ys = new Float32Array(SEGMENTS + 1);
  const zs = new Float32Array(SEGMENTS + 1);
  const point = new Float64Array(3);
  const turn = createSpin();

  return ({ ctx, cx, cy, radius, time, done }: LoaderFrame) => {
    const { spin, rest } = turn(time, done);
    const tilt = TILT * (1 - done);
    const facing = Math.round((rest ?? 0) / STEP) % MERIDIANS.length;
    const spinCos = Math.cos(spin);
    const spinSin = Math.sin(spin);
    const tiltCos = Math.cos(tilt);
    const tiltSin = Math.sin(tilt);
    const settled = ringSettle(done);
    const target = ctx.getTransform().a < 1.5 ? FINISHED_WIDTH_LOW_DENSITY : FINISHED_WIDTH;
    const keptWidth = 1 + (target - 1) * settled;
    const kept = DEPTH_LEVELS.map(() => new Path2D());
    const fading = DEPTH_LEVELS.map(() => new Path2D());
    RINGS.forEach((ring, ringIndex) => {
      const meridian = ringIndex - LATITUDES.length;
      const stays = rest !== undefined && (meridian === facing || meridian === (facing + 1) % MERIDIANS.length);
      const paths = stays ? kept : fading;
      const reach = stays ? radius - (keptWidth - 1) / 2 : radius;
      for (let index = 0; index <= SEGMENTS; index++) {
        ring((index / SEGMENTS) * Math.PI * 2, point);
        const x = point[0]!;
        const y = point[1]!;
        const z = point[2]!;
        const turnedX = x * spinCos + z * spinSin;
        const turnedZ = -x * spinSin + z * spinCos;
        xs[index] = cx + turnedX * reach;
        ys[index] = cy + (y * tiltCos - turnedZ * tiltSin) * reach;
        zs[index] = y * tiltSin + turnedZ * tiltCos;
      }
      let run = -1;
      for (let index = 0; index < SEGMENTS; index++) {
        const level = depthLevel((zs[index]! + zs[index + 1]!) / 2);
        const path = paths[level]!;
        if (level !== run) path.moveTo(xs[index]!, ys[index]!);
        path.lineTo(xs[index + 1]!, ys[index + 1]!);
        run = level;
      }
    });
    const finished = DEPTH_LEVELS[DEPTH_LEVELS.length - 1]!;
    const fade = 1 - ringFade(done);
    DEPTH_LEVELS.forEach((alpha, level) => {
      ctx.lineWidth = keptWidth;
      ctx.globalAlpha = alpha + (1 - alpha) * settled;
      ctx.stroke(kept[level]!);
      ctx.lineWidth = 1;
      ctx.globalAlpha = (alpha + (finished - alpha) * done) * fade;
      ctx.stroke(fading[level]!);
    });
    ctx.globalAlpha = 1;
  };
}

type WireSphereProps = { size?: number; color?: string; doneColor?: string; label?: string };

export function WireSphere({ size = 72, color = "#111111", doneColor = "#15803d", label = "Loading, sphere" }: WireSphereProps) {
  return <FinishingLoader createDraw={createSphereDraw} size={size} color={color} doneColor={doneColor} label={label} />;
}
