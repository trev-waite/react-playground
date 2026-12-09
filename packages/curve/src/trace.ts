/** A named value to sample each frame: a box edge or size from `getBoundingClientRect`, or a computed style. */
export type Track = {
  name: string;
  selector: string;
  property: "x" | "y" | "width" | "height" | "opacity" | "scale";
};

/**
 * What a recording produces, from any runner. Times are milliseconds since the
 * first sample, which is taken before the action. A value is null in a frame
 * where its element was missing or hidden.
 */
export type Trace = {
  version: 1;
  names: string[];
  /** When the action finished and the tail began. */
  actionEnd: number;
  /** When sampling stopped, which can be well after the last frame if the page stalled. */
  end: number;
  frames: { t: number; values: (number | null)[] }[];
};
