import { FinishingLoader } from "@/live/kit/FinishingLoader/FinishingLoader";
import type { LoaderFrame } from "@/live/kit/FinishingLoader/loaderLoop";

const TICKS = 40;
const TURNS_PER_SECOND = 0.8;
const TAIL = 2.6;
const DEPTH = 0.34;
const FAINT = 0.92;
const LEAD = 0.05;
const SETTLED = 0.62;

/** How lit a tick is (0 to 1): rising just ahead of the head, brightest at it, fading through the tail behind it. */
export function tickHeat(place: number, head: number): number {
  const behind = (((head - place) % 1) + 1) % 1;
  if (behind > 1 - LEAD) {
    const rise = (behind - (1 - LEAD)) / LEAD;
    return rise * rise * (3 - 2 * rise);
  }
  return (1 - behind / (1 - LEAD)) ** TAIL;
}

export function drawTickRing({ ctx, cx, cy, radius, time, done }: LoaderFrame) {
  const head = time * TURNS_PER_SECOND;
  for (let index = 0; index < TICKS; index++) {
    const place = index / TICKS;
    const heat = tickHeat(place, head);
    const angle = place * Math.PI * 2 - Math.PI / 2;
    const chasing = 0.28 + 0.72 * heat;
    const reach = DEPTH * (chasing + (SETTLED - chasing) * done);
    const inner = radius * (1 - reach);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    ctx.globalAlpha = FAINT + (1 - FAINT) * (heat + (1 - heat) * done);
    ctx.beginPath();
    ctx.moveTo(cx + cos * inner, cy + sin * inner);
    ctx.lineTo(cx + cos * radius, cy + sin * radius);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

const createTickRing = () => drawTickRing;

type TickRingProps = { size?: number; color?: string; doneColor?: string; label?: string };

export function TickRing({ size = 72, color = "#111111", doneColor = "#15803d", label = "Loading, ring" }: TickRingProps) {
  return <FinishingLoader createDraw={createTickRing} size={size} color={color} doneColor={doneColor} label={label} />;
}
