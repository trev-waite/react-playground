import { insetWithin, mixShape, morphFrame, type Edges, type MorphEnds, type MorphFrame, type Shape } from "./morph";

/**
 * The custom properties a morphing surface's stylesheet reads, each from 0 to
 * 1 (see `MorphFrame`): leaving content takes `1 - --morph-out`, arriving
 * content takes `--morph-in`, and paint mixes by `--morph-paint`.
 * `--morph-progress` is the progress itself, which can run past either end.
 */
const PROPERTIES: { readonly [Part in keyof MorphFrame | "progress"]: `--morph-${Part}` } = {
  out: "--morph-out",
  in: "--morph-in",
  paint: "--morph-paint",
  progress: "--morph-progress",
};

/** An element the bar morphs on: `root` carries the frame for its stylesheet, and `place` puts it in a shape. */
export type MorphSurface = {
  readonly root: HTMLElement;
  /** Puts the surface `inset` in from the edges of the box its morph is measured in, with corners of `radius`. */
  place(inset: Edges, radius: number): void;
  /** Takes the surface back to its own shape. */
  rest(): void;
};

/** Draws `surface` at `progress` between `ends`: the frame for its stylesheet, and its shape. */
export function drawMorph(surface: MorphSurface, ends: MorphEnds, progress: number): void {
  const frame = morphFrame(progress);
  for (const part of ["out", "in", "paint"] as const) surface.root.style.setProperty(PROPERTIES[part], String(frame[part]));
  surface.root.style.setProperty(PROPERTIES.progress, String(progress));
  const shape = mixShape(ends.from, ends.to, progress);
  surface.place(insetWithin(shape, ends.within), shape.radius);
}

/** Takes `surface` out of any morph: its own shape, and none of the frame's properties, so its stylesheet's defaults hold. */
export function clearMorph(surface: MorphSurface): void {
  for (const name of Object.values(PROPERTIES)) surface.root.style.removeProperty(name);
  surface.rest();
}

/** An element's outline as laid out now. */
export function shapeOf(element: Element): Shape {
  const { top, right, bottom, left } = element.getBoundingClientRect();
  return { top, right, bottom, left, radius: Number.parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0 };
}

/**
 * A surface that takes its shape by laying out at it: its inset within the
 * box. For glass, whose backdrop blur should cost no more than the area it shows.
 */
export function insetSurface(root: HTMLElement, element: HTMLElement): MorphSurface {
  return {
    root,
    place: inset => {
      element.style.inset = `${inset.top}px ${inset.right}px ${inset.bottom}px ${inset.left}px`;
    },
    rest: () => element.style.removeProperty("inset"),
  };
}

/**
 * A surface that takes its shape by clipping to it and never lays out again.
 * For a sheet full of content, which must not reflow at every size it passes through.
 */
export function clipSurface(element: HTMLElement): MorphSurface {
  return {
    root: element,
    place: (inset, radius) => {
      element.style.clipPath = `inset(${inset.top}px ${inset.right}px ${inset.bottom}px ${inset.left}px round ${radius}px)`;
    },
    rest: () => element.style.removeProperty("clip-path"),
  };
}
