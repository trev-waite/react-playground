# Curve

Checks for how UI motion feels. Record named values frame by frame, then check the shape of the motion, so an agent can prove "one continuous motion, no snap at the end, lands and holds" without watching a video.

No runtime dependencies. TypeScript source, for Bun, Vite, tsx, or Node with type stripping.

```ts
import { analyze, record } from "@react-playground/curve";

const trace = await record(
  page, // a Playwright Page, or anything with the same evaluate(fn, arg)
  async () => {
    await page.click("#open");
    await page.waitForSelector("#panel[data-open]"); // wait for the motion's own end, if it has one
  },
  {
    track: [{ name: "panel.scale", selector: "#panel", property: "scale" }],
    tailMs: 300, // keep sampling this long after the action, where a late jump or drift shows
  },
);

for (const { status, message } of analyze(trace, [
  { check: "two-stage", value: "panel.scale" },
  { check: "snap", value: "panel.scale", to: 1, within: 0.001 },
  { check: "settle", value: "panel.scale", to: 1, within: 0.001 },
  { check: "overshoot", value: "panel.scale", to: 1, max: 0.01 },
])) console.log(status, message);
// fail panel.scale: speed fell to 9% of peak at 182 ms for 64 ms after moving 0.31, then it moved 0.49 more; limit 15% for 48 ms (two-stage)
```

## Tracks

`property` is `x`, `y`, `width` or `height` from `getBoundingClientRect` (so it includes every transform on the way up), or the computed `opacity` or transform `scale` of the element itself. The first element matching `selector` is read each frame. A missing or hidden element reads `null`.

## Checks

Each check names one value and takes its own tolerances; there is no global config. Every check also takes `maxGapMs` (default 50), the longest wait between samples that still counts as watching.

| check | passes when | options (defaults) |
| --- | --- | --- |
| `two-stage` | speed along the motion never stays below `dipBelow` of its peak for `dipMs` between two moves that each cover `share` of the travel. The wait before and the hold after don't count. | `dipBelow` 0.15, `dipMs` 48, `share` 0.1, `windowMs` 48 |
| `snap` | the last step into `to ± within` is no bigger than `minStep`, or `times` what its speed over the `windowMs` before would cover in a normal frame. | `minStep` 2 × `within`, `times` 3, `windowMs` 48 |
| `settle` | the value is in `to ± within` by `by` and stays there to the end of the recording. | `by`: when the action resolved |
| `overshoot` | the value goes no further than `max` past `to`. | |

Every finding has a `status`, the `check` and `value`, `at` (ms since the first sample), `observed`, `limit`, and a one-line `message` that says all of them.

- **fail**: the defect was seen, or the value never moved although the capture was good enough to see it.
- **inconclusive**: the samples can't tell: a gap longer than `maxGapMs` covers where the defect would be, a step passes only because a frame was dropped before it, or there were too few frames. A missed frame is never read as a jump, nor allowed to hide one. Record again.
- **pass**: the samples cover the motion and it holds.

Speeds come from the real time between frames, so uneven frames and dropped ones are measured, not assumed.

## Trace

```ts
{ version: 1, names: ["panel.scale"], actionEnd: 412.5, end: 712.9, frames: [{ t: 0, values: [0.2] }, { t: 16.7, values: [0.21] }, …] }
```

Times are ms since the first sample, which is taken before the action; `end` is when sampling stopped. Any runner can produce one: inject `samplerScript`, a self-contained script, and call `window.__curve.start(track)`, then `window.__curve.finish(tailMs)`. It samples once per painted frame (`requestAnimationFrame`, then a `MessageChannel` message). `window.__curve.everyFrame(sample)` is that same loop on its own, for a recorder of your own.
