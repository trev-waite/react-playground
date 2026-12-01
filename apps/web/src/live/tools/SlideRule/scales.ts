export const VIEW_WIDTH = 1000;

type TickLevel = 0 | 1 | 2 | 3;

type Tick = { x: number; level: TickLevel };

type ScaleLabel = { x: number; text: string; minor: boolean; crowded: boolean };

type Span = { from: number; to: number; mid: number; short: number; fine: number };

const ONE_DECADE: readonly Span[] = [
  { from: 1, to: 2, mid: 0.1, short: 0.05, fine: 0.01 },
  { from: 2, to: 4, mid: 0.5, short: 0.1, fine: 0.02 },
  { from: 4, to: 10, mid: 0.5, short: 0.1, fine: 0.05 },
];

const TWO_DECADES: readonly Span[] = [
  { from: 1, to: 2, mid: 0.5, short: 0.1, fine: 0.05 },
  { from: 2, to: 5, mid: 0.5, short: 0.1, fine: 0.1 },
  { from: 5, to: 10, mid: 1, short: 0.5, fine: 0.1 },
];

function isMultiple(value: number, step: number): boolean {
  const ratio = value / step;
  return Math.abs(ratio - Math.round(ratio)) < 1e-6;
}

function levelOf(value: number, span: Span): TickLevel {
  if (isMultiple(value, 1)) return 0;
  if (isMultiple(value, span.mid)) return 1;
  if (isMultiple(value, span.short)) return 2;
  return 3;
}

export function positionOf(value: number, decades: number, inverted = false): number {
  const x = Math.log10(value) / decades;
  return inverted ? 1 - x : x;
}

export function scaleTicks(decades: 1 | 2, inverted = false): Tick[] {
  const spans = decades === 1 ? ONE_DECADE : TWO_DECADES;
  const ticks: Tick[] = [];
  for (let decade = 0; decade < decades; decade++) {
    const magnitude = 10 ** decade;
    for (const span of spans) {
      const count = Math.round((span.to - span.from) / span.fine);
      for (let step = 0; step < count; step++) {
        const value = span.from + step * span.fine;
        ticks.push({ x: positionOf(value * magnitude, decades, inverted), level: levelOf(value, span) });
      }
    }
  }
  ticks.push({ x: inverted ? 0 : 1, level: 0 });
  return ticks;
}

export function tickPaths(ticks: readonly Tick[], lengths: readonly [number, number, number, number], from: "top" | "bottom", height: number): string[] {
  const paths = ["", "", "", ""];
  for (const { x, level } of ticks) {
    const column = (x * VIEW_WIDTH).toFixed(2);
    const length = lengths[level];
    paths[level] += from === "top" ? `M${column} 0v${length}` : `M${column} ${height}v${-length}`;
  }
  return paths;
}

export function scaleLabels(decades: 1 | 2, inverted = false): ScaleLabel[] {
  const labels: ScaleLabel[] = [];
  for (let decade = 0; decade < decades; decade++) {
    const magnitude = 10 ** decade;
    for (let digit = 1; digit < 10; digit++) {
      const minor = decades === 2 ? digit > 5 || digit === 4 : digit === 9;
      const crowded = decades === 2 && decade === 1 && digit === 9;
      labels.push({ x: positionOf(digit * magnitude, decades, inverted), text: String(digit * magnitude), minor, crowded });
    }
  }
  labels.push({ x: inverted ? 0 : 1, text: String(10 ** decades), minor: false, crowded: false });
  return labels;
}

export function piMark(inverted = false): number {
  return positionOf(Math.PI, 1, inverted);
}
