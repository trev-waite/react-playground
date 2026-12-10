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

for (const finding of analyze(trace, [
  { check: "two-stage", value: "panel.scale" },
  { check: "snap", value: "panel.scale", to: 1, within: 0.001 },
  { check: "settle", value: "panel.scale", to: 1, within: 0.001 },
  { check: "overshoot", value: "panel.scale", to: 1, max: 0.01 },
])) {
  if (finding.status === "fail") console.log(finding.reason, finding.message);
}
// dip panel.scale: speed fell to 0% of its average at 182 ms for 64 ms after moving 0.31, then it moved 0.49 more; limit 15% for 48 ms (two-stage)
```

## Tracks

`property` is `x`, `y`, `width` or `height` from `getBoundingClientRect` (so it includes every transform on the way up), or the computed `opacity` or transform `scale` of the element itself. The first element matching `selector` is read each frame. A missing or hidden element reads `null`.

## Checks

Each check names one value and takes its own tolerances; there is no global config. Every check also takes `maxGapMs` (default 50), the longest wait between samples that still counts as watching. An option no motion could meet, such as a `windowMs` of 0, throws before anything is judged.

| check | passes when | options (defaults) |
| --- | --- | --- |
| `two-stage` | speed along the motion never stays below `dipBelow` of its average pace for `dipMs` between two moves that each cover `share` of the travel. The pace is the path from leaving the start to coming to rest, over that time. The wait before and the hold after don't count. Needs frames at most `maxGapMs / 2` apart at the median. | `dipBelow` 0.15, `dipMs` 48, `share` 0.1, `windowMs` 48 (at most `dipMs`) |
| `snap` | the last step into `to ± within` is no bigger than `minStep`, or `times` what its speed over the `windowMs` before (along its path, so an overshoot coming back counts) would cover in that frame, and nothing after the landing could have left the band unseen. Needs frames at most `maxGapMs / 2` apart at the median: coarser ones blur a jump into an ease, and a dip into a crawl. | `minStep` 2 × `within`, `times` 3, `windowMs` 48 |
| `settle` | the value is in `to ± within` by `by` and stays there to the end of the recording. | `by`: when the action resolved |
| `overshoot` | the value goes no further than `max` past `to`. | |

## Findings

`analyze` returns one finding per check, in order: `status`, the `check` and `value`, `at` (ms since the first sample), `observed`, `limit`, and a one-line `message` that says all of them. A finding that did not pass has a `reason` to branch on; the type allows only the reasons that go with its status.

- **fail**: the defect was seen, or the value never moved although every moment was watched.
  `dip`, `snap`, `overshoot`, `outside-band` (ended outside its band), `late` (landed after its deadline: `observed` is when it settled, `limit` the deadline), `never-moved` (the value is constant and no gap, nor the time before its first sample or after its last, went unwatched).
- **inconclusive**: the samples can't tell. Record again.
  `gap` (a wait longer than `maxGapMs` covers where the defect would be), `dropped-frame` (a step passes only because a frame was dropped before it), `few-samples` (fewer than 4), `coarse-frames` (frames usually more than `maxGapMs` apart, or more than half that for `two-stage` and `snap`), `no-landing` (never stepped into its band), `no-direction` (started on its target), `unseen-at-deadline` (no sample shows where it was when it had to be in place).
- **pass**: the samples cover the motion and it holds.

Speeds come from the real time between frames, so uneven frames and dropped ones are measured, not assumed. A missed frame is never read as a jump, and never allowed to hide one, under one assumption: inside a gap, the value moves no faster than it was seen to move between frames. A gap that moved faster than that on average has no such bound, so it is inconclusive for every check. Moving backwards counts as slow for `two-stage`, so a gap can hide a pause out past either end, as far as it could go and come back. A gap can also hide more motion, or a later start or earlier stop, which would make the pace faster and more of the motion slow; or a move further the other way than the motion went, which would turn it round. A pass either could change is inconclusive. For `snap`, a frame dropped just before the landing hides how big the last step was, and an unwatched end could hide the value leaving the band and snapping back. An instant jump inside a gap breaks the assumption and can't be told from a glide; record at a finer cadence if that matters. An element hidden while frames kept coming was watched; it was out of sight. A stretch with no frames at all was not watched.

## Trace

```ts
{ version: 1, names: ["panel.scale"], actionEnd: 412.5, end: 712.9, frames: [{ t: 0, values: [0.2] }, { t: 16.7, values: [0.21] }, …] }
```

Times are ms since the first sample, which is taken at the first frame the page paints, before the action; `end` is when sampling stopped, and `actionEnd` is no later than it. `analyze` takes only a read-only `Trace` that `readTrace` made, which `record` does for you: it checks the data against this contract and keeps a copy, or throws a `TraceError` with the `path` that broke it and what was `expected` there. A trace survives JSON, so it can be saved and checked later.

Any runner can produce one: inject `samplerScript`, a self-contained script, and await `window.__curve.start(track)`, which resolves at that first sample (and rejects if a sample cannot be read, the recording is cancelled, or no frame paints within 2 s), then run the action, then `window.__curve.finish(tailMs)`, and pass what it returns to `readTrace`. It samples once per painted frame (`requestAnimationFrame`, then a `MessageChannel` message). `window.__curve.everyFrame(sample)` is that same loop on its own, for a recorder of your own.

## Working on Curve

`bun test` runs, alongside the behaviour tests:

- `golden.test.ts`: how every kind of finding reads, pinned in `__snapshots__`. A new reason must get a case there. Accept a wording change with `bun test --update-snapshots`.
- `properties.test.ts`: laws on made-up motions. Shifting or scaling time and mirroring or scaling values never change a verdict. Frame rate and jitter never flip a clear one. Missed frames never turn a fail into a pass. The scans agree with brute force.
- `trace.test.ts`: the trace contract.
- `sampler.test.ts`: the injected script against a model of what it should record.
- `record.e2e.test.ts`: all of it in real Chromium.
- `architecture.test.ts`: the rules for the code itself. The sampler uses nothing outside itself. There are no runtime dependencies and no unused exports, and the public API is pinned.

`bun run mutate` runs Stryker over the checks to show what the tests would miss. It is slow, so it is not part of CI.
