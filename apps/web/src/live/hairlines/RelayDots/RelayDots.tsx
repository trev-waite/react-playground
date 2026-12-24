import { cubicBezier } from "@/live/kit/cubicBezier";
import { FinishingLoader } from "@/live/kit/FinishingLoader/FinishingLoader";
import { createComingToRest } from "@/live/kit/FinishingLoader/comingToRest";
import type { LoaderFrame } from "@/live/kit/FinishingLoader/loaderLoop";

export const DOTS = 4;
const HOPS_PER_SECOND = 1 / 0.42;
const HOP_HEIGHT = 1.1;
const DOT = 0.149;
const PITCH = DOT * 3.6;
const LOOKAHEAD = 1;

type Ease = (t: number) => number;
/** A value at a share of a dot's lap, and how it eases to the next one. */
type Stop = readonly [at: number, value: number, ease?: Ease];

const easeOut = cubicBezier(0, 0, 0.58, 1);
const easeInOut = cubicBezier(0.42, 0, 0.58, 1);
const slide = cubicBezier(0.65, 0, 0.35, 1);
const rise = cubicBezier(0.2, 0.7, 0.4, 1);
const fall = cubicBezier(0.6, 0, 0.8, 0.4);

const SLOT: readonly Stop[] = [[0, 0, slide], [0.2, 3], [0.25, 3, slide], [0.45, 2], [0.5, 2, slide], [0.7, 1], [0.75, 1, slide], [0.95, 0], [1, 0]];
const LIFT: readonly Stop[] = [[0, 0], [0.03, 0, rise], [0.11, HOP_HEIGHT, fall], [0.19, 0], [1, 0]];
const WIDTH: readonly Stop[] = [[0, 1, easeOut], [0.03, 1.22, rise], [0.11, 0.86, fall], [0.19, 1.28, easeOut], [0.23, 0.94, easeInOut], [0.27, 1], [1, 1]];
const HEIGHT: readonly Stop[] = [[0, 1, easeOut], [0.03, 0.78, rise], [0.11, 1.14, fall], [0.19, 0.74, easeOut], [0.23, 1.06, easeInOut], [0.27, 1], [1, 1]];
const INK: readonly Stop[] = [[0, 1], [0.27, 1, easeInOut], [0.4, 0.3], [0.86, 0.3, easeInOut], [1, 1]];

function along(stops: readonly Stop[], lap: number): number {
  const next = stops.findIndex(([at]) => at > lap);
  const [from, value, ease] = stops[next - 1]!;
  const [to, target] = stops[next]!;
  const share = (lap - from) / (to - from);
  return value + (target - value) * (ease ? ease(share) : share);
}

/** Where a dot is, in slots along the line and in pitches above it, and how it is drawn, `hops` into the relay. */
export function dotAt(index: number, hops: number, done: number) {
  const lap = ((hops + index) / DOTS) % 1;
  const settled = (value: number) => value + (1 - value) * done;
  return {
    slot: along(SLOT, lap),
    lift: along(LIFT, lap),
    width: settled(along(WIDTH, lap)),
    height: settled(along(HEIGHT, lap)),
    ink: settled(along(INK, lap)),
  };
}

export function restingHop(hops: number): number {
  return Math.ceil(hops + LOOKAHEAD);
}

export const createRelay = () => createComingToRest(HOPS_PER_SECOND, restingHop);

export function createRelayDraw() {
  const relay = createRelay();

  return ({ ctx, cx, cy, radius, time, done }: LoaderFrame) => {
    const { at: hops } = relay(time, done);
    const dot = radius * DOT;
    const pitch = radius * PITCH;
    for (let index = 0; index < DOTS; index++) {
      const { slot, lift, width, height, ink } = dotAt(index, hops, done);
      ctx.globalAlpha = ink;
      ctx.beginPath();
      ctx.ellipse(cx + (slot - (DOTS - 1) / 2) * pitch, cy + dot - dot * height - lift * pitch, dot * width, dot * height, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };
}

type RelayDotsProps = { size?: number; color?: string; doneColor?: string; label?: string };

export function RelayDots({ size = 72, color = "#111111", doneColor = "#15803d", label = "Loading, dots" }: RelayDotsProps) {
  return <FinishingLoader createDraw={createRelayDraw} size={size} color={color} doneColor={doneColor} label={label} />;
}
