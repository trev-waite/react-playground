import { DROP_RADIUS, PARK_GAP, RIDE_HEIGHT, layoutWord, type Blob, type WordLayout } from "./timeline";

export const FONT_SIZE = 100;
export const fontAt = (size: number) => `720 ${size}px system-ui, -apple-system, "Segoe UI", sans-serif`;
export const FONT = fontAt(FONT_SIZE);
export const BASELINE = FONT_SIZE * 0.95;
export const DROP_Y = BASELINE - FONT_SIZE * RIDE_HEIGHT;
export const HEIGHT = FONT_SIZE * 1.3;
export const DROP_SIZE = FONT_SIZE * DROP_RADIUS;
export const GOO_BLUR = FONT_SIZE * 0.037;
export const GOO_GAIN = 40;
export const GOO_CUT = 18;
export const GOO_EDGE = (GOO_CUT + 0.5) / GOO_GAIN;
export const SPILL_X = FONT_SIZE * 0.1;
export const SPILL_Y = FONT_SIZE * 0.2;
const TRACKING = FONT_SIZE * 0.05;

export type Lines = { words: WordLayout[]; width: number };

export function measureLines(words: readonly string[]): Lines {
  const context = document.createElement("canvas").getContext("2d");
  const measure = (text: string) => {
    if (!context) return text.length * FONT_SIZE * 0.6;
    context.font = FONT;
    return context.measureText(text).width;
  };
  const tracked = (text: string) => measure(text) + [...text].length * TRACKING;
  const widest = Math.max(...words.map(tracked));
  const width = widest + FONT_SIZE * (DROP_RADIUS * 2 + PARK_GAP + 0.1) * 2;
  return { words: words.map(word => layoutWord(word, tracked, width)), width };
}

export const BLUE = [36, 72, 216] as const;
export const INK = [8, 9, 12] as const;

type BridgeFrame = {
  from: number;
  fromY: number;
  to: number;
  toY: number;
  start: number;
  end: number;
  waist: number;
  bead: number;
  beadX: number;
  beadY: number;
  beadAt: number;
  pinch: number;
  spread: number;
};

type LetterFrame = {
  center: number;
  width: number;
  sx: number;
  sy: number;
  lean: number;
  x: number;
  y: number;
  drain: number;
  toward: number;
  bridge: BridgeFrame;
};

/** How far, in the line's units, the letters' outlines ripple, and how far apart the ripples are. */
export const RIPPLE = FONT_SIZE * 0.011;
export const RIPPLE_WAVE = FONT_SIZE * 0.7;
/** From the drop's line down to the baseline, where a leaning letter stands. */
export const FOOT = BASELINE - DROP_Y;

export type GooFrame = { word: number; /** Seconds the ripple has run, or null to hold the outlines still. */ ripple: number | null; letters: LetterFrame[]; drop: { x: number; y: number; sx: number; sy: number; blob: Blob } };

export const LOBE_MEAN = 2 / (3 * Math.PI);

export function blobRadius(blob: Blob, angle: number): number {
  const along = Math.max(0, Math.sign(blob.lobe) * Math.cos(angle));
  return 1 + Math.abs(blob.lobe) * (along ** 3 - LOBE_MEAN) + blob.oval * Math.cos(2 * angle) + blob.ripple * Math.cos(3 * angle);
}

export function blobPath(blob: Blob, radius: number, steps = 48): string {
  const points = Array.from({ length: steps }, (_, i) => {
    const angle = (i / steps) * Math.PI * 2;
    const r = radius * blobRadius(blob, angle);
    return `${(r * Math.cos(angle)).toFixed(2)} ${(r * Math.sin(angle)).toFixed(2)}`;
  });
  return `M${points.join("L")}Z`;
}

export const DRAIN_SOFTNESS = 0.6;

function bridgeRadius(bridge: BridgeFrame, s: number): number {
  const base = bridge.waist + bridge.start * (1 - s) * (1 - s) + bridge.end * s * s;
  if (bridge.pinch <= 0 || bridge.spread <= 0) return base;
  const dip = (at: number) => Math.exp(-(((s - at) / (bridge.spread * PINCH_WIDTH)) ** 2));
  return base - bridge.pinch * (dip(bridge.beadAt - bridge.spread) + dip(bridge.beadAt + bridge.spread));
}

export const PINCH_WIDTH = 0.55;

export function bridgePath(bridge: BridgeFrame, steps = 28): string {
  if (bridge.start + bridge.end <= 0) return "";
  const top: string[] = [];
  const bottom: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const s = i / steps;
    const x = bridge.from + (bridge.to - bridge.from) * s;
    const y = bridge.fromY + (bridge.toY - bridge.fromY) * s;
    const r = Math.max(0, bridgeRadius(bridge, s));
    top.push(`${x.toFixed(2)} ${(y - r).toFixed(2)}`);
    bottom.unshift(`${x.toFixed(2)} ${(y + r).toFixed(2)}`);
  }
  return `M${top.join("L")}L${bottom.join("L")}Z`;
}
