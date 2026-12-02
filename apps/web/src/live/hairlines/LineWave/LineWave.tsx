import { FinishingLoader } from "@/live/kit/FinishingLoader/FinishingLoader";
import type { LoaderFrame } from "@/live/kit/FinishingLoader/loaderLoop";

const LINES = 9;
const SPEED = 4.4;
const SHARPNESS = 5.5;
const REST = 0.16;
const TRAVEL = LINES + 5;

/** How far the line at `index` stands up (REST to 1) as the crest passes; the crest loops without a seam. */
export function lineLift(index: number, time: number): number {
  const crest = ((time * SPEED) % TRAVEL) - 2.5;
  const offset = ((((index - crest + TRAVEL / 2) % TRAVEL) + TRAVEL) % TRAVEL) - TRAVEL / 2;
  return REST + (1 - REST) * Math.exp(-(offset * offset) / SHARPNESS);
}

/**
 * One line of the wave as a segment through (`x`, middle), reaching `dx`
 * across and `dy` up and down from there. Every line moves on the same
 * clock: its height eases down from its place in the wave while it leans
 * across to an equal share of the row, so finishing lays the moving wave down
 * end to end into one rule exactly as wide as the wave, and restarting stands
 * it back up into the wave. No line ever reaches past the row's ends, so the
 * mark keeps its size.
 */
export function lineAt(index: number, time: number, done: number, radius: number, span: number): { x: number; dx: number; dy: number } {
  const rest = -span / 2 + (index * span) / (LINES - 1);
  const share = span / LINES;
  const flat = -span / 2 + (index + 0.5) * share;
  return {
    x: rest + (flat - rest) * done,
    dx: (share / 2) * done,
    dy: radius * 0.92 * lineLift(index, time) * (1 - done),
  };
}

/**
 * How strongly the finished rule shows beneath the lying lines (0 to 1). It
 * fades in over the last stretch of the finish, filling the narrowing gaps
 * between the lines gradually, so they close into one line with no flash.
 */
export function ruleStrength(done: number): number {
  const t = Math.min(1, Math.max(0, (done - 0.78) / 0.2));
  return t * t * (3 - 2 * t);
}

/**
 * Extra stroke width while the lines lean over on low-density screens, where a
 * thin diagonal spreads across two pixels and fades; none at rest or once flat.
 */
export function leanWeight(done: number, ratio: number): number {
  if (ratio >= 1.5) return 0;
  const t = Math.min(1, Math.max(0, (done - 0.35) / 0.6));
  return 0.4 * Math.sin(t * Math.PI);
}

export function drawLineWave({ ctx, cx, cy, radius, time, done }: LoaderFrame) {
  const extra = leanWeight(done, ctx.getTransform().a);
  const span = radius * 1.7 - extra;
  const rule = ruleStrength(done);
  if (rule > 0) {
    ctx.globalAlpha = rule;
    ctx.beginPath();
    ctx.moveTo(cx - span / 2, cy);
    ctx.lineTo(cx + span / 2, cy);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  if (done >= 1) return;
  ctx.lineWidth = 1 + extra;
  ctx.beginPath();
  for (let index = 0; index < LINES; index++) {
    const { x, dx, dy } = lineAt(index, time, done, radius, span);
    ctx.moveTo(cx + x - dx, cy - dy);
    ctx.lineTo(cx + x + dx, cy + dy);
  }
  ctx.stroke();
}

const createLineWave = () => drawLineWave;

type LineWaveProps = { size?: number; color?: string; doneColor?: string; label?: string };

export function LineWave({ size = 72, color = "#111111", doneColor = "#15803d", label = "Loading, wave" }: LineWaveProps) {
  return <FinishingLoader createDraw={createLineWave} size={size} color={color} doneColor={doneColor} label={label} />;
}
