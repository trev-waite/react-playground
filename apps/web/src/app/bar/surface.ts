import { insetWithin, mixShape, morphFrame, type Edges, type MorphEnds, type MorphFrame } from "./morph";
import "./morph.css";

/**
 * The custom properties a morphing surface's stylesheet reads, each from 0 to
 * 1 (see `MorphFrame`): leaving content takes `1 - --morph-out`, arriving
 * content takes `--morph-in`, and paint mixes by `--morph-paint`.
 * `--morph-progress` is the progress itself, which can run past either end.
 * None inherits (see morph.css): each is set on the element whose rule reads it.
 */
const PROPERTIES: { readonly [Part in keyof MorphFrame | "progress"]: `--morph-${Part}` } = {
  out: "--morph-out",
  in: "--morph-in",
  paint: "--morph-paint",
  progress: "--morph-progress",
};

const PARTS = ["out", "in", "paint", "progress"] as const;

/** The element each part of the frame is set on: the one whose rule reads it. */
type MorphParts = { readonly [Part in keyof typeof PROPERTIES]: HTMLElement };

/** Every part of the frame on `root`, for a small surface whose stylesheet hands them on to its own parts. */
export function framedOn(root: HTMLElement): MorphParts {
  return { out: root, in: root, paint: root, progress: root };
}

/** An element the bar morphs on: `parts` carry the frame for its stylesheet, and `place` puts it in a shape. */
export type MorphSurface = {
  readonly parts: MorphParts;
  /** Puts the surface `inset` in from the edges of the box its morph is measured in. */
  place(inset: Edges): void;
  /** Takes the surface back to its own shape. */
  rest(): void;
};

/** Sets the frame at `progress` on `parts`, for a stylesheet to read. */
export function drawFrame(parts: MorphParts, progress: number): void {
  const frame = { ...morphFrame(progress), progress };
  for (const part of PARTS) parts[part].style.setProperty(PROPERTIES[part], String(frame[part]));
}

/** Takes the frame off `parts`, so their stylesheet's defaults hold. */
export function clearFrame(parts: MorphParts): void {
  for (const part of PARTS) parts[part].style.removeProperty(PROPERTIES[part]);
}

/** Draws `surface` at `progress` between `ends`: the frame for its stylesheet, and its shape. */
export function drawMorph(surface: MorphSurface, ends: MorphEnds, progress: number): void {
  drawFrame(surface.parts, progress);
  surface.place(insetWithin(mixShape(ends.from, ends.to, progress), ends.within));
}

/** Takes `surface` out of any morph: its own shape, and none of the frame's properties. */
export function clearMorph(surface: MorphSurface): void {
  clearFrame(surface.parts);
  surface.rest();
}

/** An element's outline as laid out now. */
export function shapeOf(element: Element): Edges {
  const { top, right, bottom, left } = element.getBoundingClientRect();
  return { top, right, bottom, left };
}

/**
 * A surface that takes its shape by laying out at it: its inset within the
 * box. Its fill and its blur cost no more than the area it shows, its edge is
 * always whole, and what it holds rides its edges. Content too big to lay out
 * at every size it passes through keeps a size of its own inside.
 */
export function insetSurface(element: HTMLElement, parts: MorphParts): MorphSurface {
  return {
    parts,
    place: inset => {
      element.style.inset = `${inset.top}px ${inset.right}px ${inset.bottom}px ${inset.left}px`;
    },
    rest: () => element.style.removeProperty("inset"),
  };
}
