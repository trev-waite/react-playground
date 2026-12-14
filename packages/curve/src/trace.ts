/** What the sampler reads off an element: a box edge or size from `getBoundingClientRect`, or a computed style of its own. */
export type Property = "x" | "y" | "width" | "height" | "opacity" | "scale";

/** A named value to sample each frame, read from the first element matching `selector`. */
export type Track = { name: string; selector: string; property: Property };

/** One painted frame: when, and each track's value in `names` order, or null where its element was missing or hidden. */
export type Frame = { t: number; values: (number | null)[] };

/**
 * A recording as any runner sends it, in plain JSON. Times are milliseconds
 * since the first sample, which is taken before the action.
 */
export type TraceData = {
  version: 1;
  names: string[];
  /** When the action finished and the tail began. */
  actionEnd: number;
  /** When sampling stopped, which can be well after the last frame if the page stalled. */
  end: number;
  frames: Frame[];
};

declare const read: unique symbol;

type Frozen<T> = T extends object ? { readonly [K in keyof T]: Frozen<T[K]> } : T;

/** A recording whose shape and timing `parseTrace` has checked, read-only all the way down. Only `parseTrace` makes one, so `analyze` never sees a malformed trace. */
export type Trace = Frozen<TraceData> & { readonly [read]: true };

/** Thrown by `parseTrace`, naming where in the data it went wrong and what was expected there. */
export class TraceError extends Error {
  readonly path: string;
  readonly expected: string;

  constructor(path: string, expected: string) {
    super(`Curve: trace${path} should be ${expected}.`);
    this.path = path;
    this.expected = expected;
  }
}

/**
 * Checks data from any runner against the trace contract: version 1, unique
 * names, one value or null per name in every frame, and times that only go
 * forward and end no earlier than the last frame.
 */
export function parseTrace(data: unknown): Trace {
  const trace = data as Partial<TraceData> | null;
  if (typeof trace !== "object" || trace === null) throw new TraceError("", "an object");
  if (trace.version !== 1) throw new TraceError(".version", "1");
  const { names, frames, actionEnd, end } = trace;
  if (!Array.isArray(names) || names.length === 0 || names.some(name => typeof name !== "string")) throw new TraceError(".names", "a non-empty list of strings");
  if (new Set(names).size !== names.length) throw new TraceError(".names", "unique");
  if (!finite(actionEnd) || actionEnd < 0) throw new TraceError(".actionEnd", "a time of 0 ms or later");
  if (!Array.isArray(frames)) throw new TraceError(".frames", "a list");
  frames.forEach((frame: Partial<Frame>, index) => {
    const at = `.frames[${index}]`;
    if (!finite(frame?.t) || frame.t < 0) throw new TraceError(`${at}.t`, "a time of 0 ms or later");
    if (index > 0 && frame.t <= frames[index - 1]!.t) throw new TraceError(`${at}.t`, `later than the frame before (${frames[index - 1]!.t} ms)`);
    if (!Array.isArray(frame.values) || frame.values.length !== names.length) throw new TraceError(`${at}.values`, `${names.length} values, one per name`);
    if (frame.values.some(value => value !== null && !finite(value))) throw new TraceError(`${at}.values`, "finite numbers or null");
  });
  if (!finite(end) || end < (frames.at(-1)?.t ?? 0)) throw new TraceError(".end", "a time no earlier than the last frame");
  if (actionEnd > end) throw new TraceError(".actionEnd", `no later than .end (${end} ms)`);
  // A copy of just the contract, so later changes to the data, or fields it carried along, never reach a check.
  const copy: TraceData = { version: 1, names: [...names], actionEnd, end, frames: frames.map(({ t, values }: Frame) => ({ t, values: [...values] })) };
  return copy as unknown as Trace;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
