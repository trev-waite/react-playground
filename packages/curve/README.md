# <img src="docs/curve.png" width="40" height="40" align="absmiddle" alt=""> Curve

**Test how UI motion feels, frame by frame.** Curve records a Playwright interaction and tells you where an element stalled, jumped, snapped into place, overshot its target or drifted after landing.

**[Try it in Trev’s Studio](https://studio.trevorwaite.com/tools/Curve)**: break a motion, or draw your own, and see what each check says.

![Both panels grow from 0.8 to 1 and hold. The smooth panel eases into place. The other stalls for 117 ms starting at 133 ms, then snaps the last 0.067 into place at 300 ms.](docs/smooth-vs-janky.svg)

Both panels pass `settle`. Only the smooth one passes `stall` and `snap`. Each marker is one frame of a synthetic motion. Curve produced these findings for the janky panel.

```text
stall panel.scale: speed fell to 0% of its average at 133 ms for 117 ms after moving 0.0784, then it moved 0.12 more; limit 15% for 48 ms (stall)
snap panel.scale: snapped: stepped 0.06667 into 1 ± 0.001 at 300 ms; limit 0.05333 (the larger of 0.002 and 3× the 0.01778 its speed just before would cover) (snap)
```

## Quick start

Use a Playwright `page` in Chromium or WebKit. Start from a page at rest. Curve advances [its own clock](#time) during recording, so the same page and action record the same trace, value for value, on every run, however busy the machine is. [What falls outside that](#time) is listed too.

Import Curve from this workspace or a checkout using Bun, tsx or Node 22.18+. It has no runtime dependencies or build step. It isn’t published on npm, and Node won’t strip types inside `node_modules`.

```ts
import { analyze, installClock, record } from "@react-playground/curve";

await installClock(page); // Install before navigation so the page uses Curve's timers.
await page.goto(url);

const trace = await record(
  page,
  async time => {
    await page.click("#open");
    await time.until(() => document.querySelector("#panel")!.getAnimations().every(a => a.playState === "finished"));
  },
  {
    tracks: [{ name: "panel.scale", selector: "#panel", property: "scale" }],
    tailMs: 300, // Keep watching for drift after the animation ends.
  },
);

const findings = analyze(trace, [
  { check: "stall", track: "panel.scale" },
  { check: "jump", track: "panel.scale" },
  { check: "snap", track: "panel.scale", to: 1, within: 0.001 },
  { check: "settle", track: "panel.scale", to: 1, within: 0.001 },
  { check: "overshoot", track: "panel.scale", to: 1, max: 0.01 },
]);

const issues = findings.filter(finding => finding.status !== "pass");
if (issues.length) throw new Error(issues.map(finding => `${finding.reason} ${finding.message}`).join("\n"));
```

`analyze` reports results. You decide which ones fail the build. This example and [the site’s motion check](../../apps/web/scripts/motionCheck.ts) require every check to pass. An `inconclusive` result means the recording needs a closer look.

## With video models

Models that take video natively, such as [GPT-6.3 Astra](https://openai.com/index/introducing-gpt-6-3-astra/) and those that follow it, can watch a screen recording and say what looks wrong. Curve turns that into a check that gives the same answer every run. Take the janky panel above:

1. **The model spots it.** Give it a screen recording and ask what feels off. A useful answer would be “it hesitates partway open, then pops to full size.”
2. **Curve measures it.** Track the property and write a check for each complaint:

   ```ts
   { check: "stall", track: "panel.scale" }, // "hesitates partway open"
   { check: "snap", track: "panel.scale", to: 1, within: 0.001 }, // "pops to full size"
   ```

3. **CI keeps it fixed.** Both checks fail with the findings shown above, pass once the motion is smooth, and fail again if it regresses.

Use both, however good the models get. A model can notice what nobody thought to check and judge taste, but its answer can vary between runs, and it can miss motion that falls between the frames it samples. Curve reads exact values every frame, but only for the tracks you name. It runs on its own clock, so it doesn't measure how smoothly a real device renders.

## API

| export | what it does |
| --- | --- |
| `installClock(page)` | Puts a Playwright page on Curve's clock. Call it before `goto`; it covers every document the page loads after. |
| `record(page, action, { tracks, tailMs, frameMs? })` | Holds the page's time, runs `action(time)`, samples each of the [tracks](#tracks) every frame (`frameMs`, default 1000 / 60), records `tailMs` more, and returns a `Trace`. |
| `time.advance(ms)` | Moves the page's time on by `ms`, firing timers and frames on the way. |
| `time.until(predicate, arg?, { withinMs? })` | Checks the page now and after each frame until `predicate` returns true. It must answer at once, not with a promise. Throws after `withinMs` (10 s) of page time. |
| `analyze(trace, checks)` | Returns one [finding](#findings) per [check](#checks), in order. |
| `parseTrace(data)` | Checks a saved trace, or one from [another runner](#trace), against the contract; throws a `TraceError` naming the `path` that broke and what was `expected`. |
| `@react-playground/curve/analyze`, `/trace` | `analyze` and `parseTrace` alone, for judging traces in a page or a worker. |
| `pageScript` | Curve's in-page half, for [another runner](#trace) to inject. |

## Common mistakes

- **Waiting for motion inside the action.** Time is held, so `page.waitForFunction` or an animation's `finished` never comes. After 5 s of real time, `record` stops and says so. Wait with `time.until`.
- **A locator action on something still moving.** `page.click` waits on real time for the element to be visible, stable and enabled. If it needs page time to get there, it waits until that stall. Get there with `time.until` first, or use `page.mouse` and `page.keyboard`.
- **Not awaiting a move.** Input sent while `time.advance` runs lands wherever the browser is in it.
- **Recording a page that is still moving.** Motion under way, and timers set before `record`, depend on how long the page ran first. Start from a page at rest.
- **Calling `installClock` after `goto`.** What the page asked for before Curve arrived runs on real time. `record` throws if `installClock` never ran.

## Tracks

A track is `{ name, selector, property }`. `name` is what checks and findings call it. `property` is `x`, `y`, `width` or `height` from `getBoundingClientRect` (so it includes every transform on the way up), or the computed `opacity` or transform `scale` of the element itself. The first element matching `selector` is read each frame. A missing or hidden element reads `null`.

## Checks

Each check names one track and takes its own tolerances; there is no global config. Every check also takes `maxGapMs` (default 50), the longest wait between samples that still counts as watching: a trace `record` made at the default `frameMs` has none, but one at a coarser `frameMs`, or from another recorder, may. An option no motion could meet, such as a `windowMs` of 0, throws before anything is judged.

| check | passes when | options (defaults) |
| --- | --- | --- |
| `stall` | speed along the motion never stays below `slowerThan` of its average pace for `forMs` between two moves that each cover `minMoveShare` of the travel. The pace is the path from leaving the start to coming to rest, over that time. The wait before and the hold after don't count. A motion that goes and comes back is also judged each way on its own. Needs frames at most `maxGapMs / 2` apart at the median. | `slowerThan` 0.15, `forMs` 48, `minMoveShare` 0.1, `windowMs` 48 (at most `forMs`) |
| `jump` | no step is bigger than `allowedShare` of the travel, unless a frame beside it, going the same way, moved at least 1/`allowedSpeedup` as fast. This covers the start and middle of a motion too. Needs frames at most `maxGapMs / 2` apart at the median. | `allowedShare` 0.02, `allowedSpeedup` 3 |
| `snap` | the last step into `to ± within` is no bigger than `allowedStep`, or `allowedSpeedup` times what its speed over the `windowMs` before (along its path, so an overshoot coming back counts) would cover in that frame, and nothing after the landing could have left the band unseen. Needs frames at most `maxGapMs / 2` apart at the median: coarser ones blur a jump into an ease, and a stall into a crawl. | `allowedStep` 2 × `within`, `allowedSpeedup` 3, `windowMs` 48 |
| `settle` | the value is in `to ± within` at the first frame at or after `byMs` and stays there to the end of the recording. | `byMs`: when the action resolved |
| `overshoot` | the value goes no further than `max` past `to`. | |

At 60 Hz a very short, sharp curve can cover most of its travel in a frame or two, which looks the same as a small jump. Record at `frameMs: 1000 / 120` to tell them apart: `jump` then catches smaller ones and mistakes fewer fast starts.

## Findings

`analyze` returns one finding per check, in order: `status`, the `check` and `track`, `at` (ms since the first sample), `observed`, `limit`, and a one-line `message` that says all of them. A finding that did not pass has a `reason` to branch on; the type allows only the reasons that go with its status.

- **fail**: the defect was seen, or the value never moved although every moment was watched.
  `stall`, `jump`, `snap`, `overshoot`, `outside-band` (ended outside its band), `late` (landed after its deadline: `observed` is when it settled, `limit` the deadline), `never-moved` (the value is constant and no gap, nor the time before its first sample or after its last, went unwatched).
- **inconclusive**: the samples can't tell. For a trace `record` made, record more of the motion, or at a finer `frameMs`; recording again as it was gives the same trace.
  `gap` (a wait longer than `maxGapMs` covers where the defect would be), `dropped-frame` (a step passes only because a frame was dropped before it, or looks like a jump only because one was dropped in it or beside it), `few-samples` (fewer than 4), `coarse-frames` (frames usually more than `maxGapMs` apart, or more than half that for `stall`, `jump` and `snap`), `never-landed` (never stepped into its band), `started-on-target` (it had no direction to judge), `unseen-at-deadline` (no sample shows where it was when it had to be in place).
- **pass**: the samples cover the motion and it holds.

Speeds come from the time between frames, so a trace from a recorder on real time, with uneven frames and dropped ones, is measured, not assumed. A missed frame is never read as a jump, and never allowed to hide one, under one assumption: inside a gap, the value moves no faster than it was seen to move between frames. A gap that moved faster than that on average has no such bound, so it is inconclusive for every check. Moving backwards counts as slow for `stall`, so a gap can hide a pause out past either end, as far as it could go and come back. A gap can also hide more motion, or a later start or earlier stop, which would make the pace faster and more of the motion slow; or a move further the other way than the motion went, which would turn it round. A pass either could change is inconclusive. For `snap`, a frame dropped just before the landing hides how big the last step was, and an unwatched end could hide the value leaving the band and snapping back. An instant jump inside a gap breaks the assumption and can't be told from a glide; record at a finer cadence if that matters. An element hidden while frames kept coming was watched; it was out of sight. A stretch with no frames at all was not watched.

## Time

Curve controls `performance.now`, `Date`, `setTimeout` and `setInterval`, `requestAnimationFrame`, `requestIdleCallback` where the browser has it, each event's `timeStamp`, the document's timeline and every animation on it (CSS transitions and animations, and Web Animations). These follow real time until recording starts. Two limits still use real time during recording. A frame must paint within 2 seconds, and an action waiting on the page must move time within 5 seconds.

`record` holds the page's time, and from then on only the action moves it. A document's first recording starts it at 2^24 ms (about 4.7 hours) after the page's time origin, however long the page ran first (up to then), and each later one at the next multiple of 2^18 ms (about 4.4 minutes). To the page, that is a tab coming back from the background: a timer waiting then waits on for what it had left, and a frame loop already running sees one long frame. Below 2^25 ms, doubles are spaced alike and every start is a multiple of far more than that spacing, so the page's arithmetic on times since a recording's start rounds the same way in each of a document's first 64 recordings: adding 0.2 ms to the time 10 ms in gives the same time in each. Held times are whole multiples of 1/65536 ms, so the difference between two is exact. A float32, such as a shader's time, still resolves 2 ms. `Date` goes on from the real date without a jump, in whole milliseconds, so the differences between dates are the same every run.

While time is held, Curve runs everything the page has waiting (timers, frame and idle callbacks, messages between the ports of a `MessageChannel` it made, as React's scheduler posts) only inside browser frames Curve asks for, one callback at a time, so the browser renders where it does every run. What the browser hands the page as it renders a frame of its own (animation and transition events, an animation's `finish`, `cancel` and `remove`, `scroll` and `scrollend`, resize and intersection observer reports) comes as a task at the page time it came, in order with the rest, so what a callback changes renders in the next frame: a frame later than a browser would show a resize observer's change. Those events are copies, so `event.isTrusted` is false. A message goes this way only to a port that has started, as setting `onmessage` starts one, and that hasn't closed; one sent to a port not started yet, or that sends a port elsewhere, keeps the browser's timing. Tasks that run without letting time move on, as a loop of messages each posting the next does, would run forever: after 10,000 of them `record` stops and says so.

- `time.advance(ms)` moves it on by `ms`. Each timer fires at its own time, as a task of its own. Frames come every `frameMs` (default 1000 / 60) from the start: animations move by exactly that much, frame callbacks run with the frame's time, each as a task of its own with its microtasks after it, the browser paints, Curve samples every tracked value, then idle callbacks run. An idle callback given a `timeout` that comes before the next frame runs at its timeout, with `didTimeout`.
- `time.until(predicate, arg?, { withinMs })` checks the page after the browser delivers events for each frame. Keep the predicate read-only. Send input and change the DOM in the action. It runs in the page, so waiting takes no trip to the test and back for each frame.

Input the action sends (a click, a wheel) between moves of time lands at the page time it was sent, and so does what the browser does in the frame after it; uneven steps such as `advance(10)` between wheel events are exact. Input sent while a move is running lands wherever the browser is in it, so await each move first. An animation starts with the frame after it was made, as a browser starts one, and one that reaches its end finishes, firing its events. After the tail, `record` hands time back to the real clock from where it was held, so the page runs on without a jump.

Curve needs one real browser frame for each frame it records, so by default a second of motion takes about a second. For a light test page, launch Chromium with `args: ["--disable-frame-rate-limit"]`: the trace is the same and a second of motion records in about a tenth of one. Leave it off for a page that draws every frame, since it also draws flat out between recordings.

What Curve's clock doesn't cover, and so can make two recordings differ:

- The starting state: motion already under way when the recording starts, and timers the page set before it, which keep what real time had left of their wait. Start from a page at rest.
- Other sources of time and chance: `performance.timeOrigin` and the times in Performance API entries, `Math.random` and `crypto`. An animation's `ready` settles when the browser starts it, at the page time then, rather than at the frame it starts in.
- Work on other clocks: network responses, workers, other frames' windows, `window.postMessage`, `scheduler.postTask`, media, SMIL, and the browser's own smooth scrolling.
- Events that stay inside a shadow root, such as a `scroll` on an element in one, which reach the page when the browser renders them; and a port sent elsewhere with messages still on their way to it.

## Trace

```ts
{ version: 1, names: ["panel.scale"], actionEnd: 416.7, end: 716.7, frames: [{ t: 0, values: [0.2] }, { t: 16.7, values: [0.21] }, …] }
```

Times are ms of page time since the first sample, which is taken as `record` holds time, before the action; `actionEnd` is when the action resolved and `end` when recording stopped, the tail after it. `analyze` takes only a read-only `Trace` that `parseTrace` made, which `record` does for you: it checks the data against this contract and keeps a copy, or throws a `TraceError` with the `path` that broke it and what was `expected` there. A trace survives JSON, so it can be saved and checked later.

Any runner can make one: inject `pageScript` before the page's scripts, await `window.__curve.start(tracks, frameMs)` for the recording's id, move time with `advance(id, ms)` or `until(id, predicate, withinMs)`, which resolves to whether the predicate came true, then `finish(id, tailMs)`, and pass what it returns to `parseTrace`. `cancel(id)` hands time back early. Each call names its recording, so one left over from a recording that ended can't move the next. Each rejects if a sample cannot be read, the page paints no frame within 2 s, or the recording ends first, and a failure while it moves time ends the recording and hands time back; a call with an argument it can't take is refused, and leaves the recording as it was. Ids are random, so a call left over from another document can't match one either.

The in-page half shares the page's window, so Curve trusts the page: a page could replace `window.__curve`, report samples it made up, or never answer. Check pages you control, as a test suite does.

## Working on Curve

`bun test` runs, alongside the behaviour tests:

- `golden.test.ts`: how every kind of finding reads, pinned in `__snapshots__`, and the README's example findings. A new reason must get a case there. Accept a wording change with `bun test --update-snapshots`, then update the README's example to match.
- `properties.test.ts`: laws on made-up motions. Shifting or scaling time and mirroring or scaling values never change a verdict. Frame rate and jitter never flip a clear one. Missed frames never turn a fail into a pass. The scans agree with brute force.
- `trace.test.ts`: the trace contract.
- `page.test.ts`: the in-page clock in a browser whose real time the test drives, with frames that paint after uneven waits. Two runs of any page script, under different real timing and from different real start times, see the same times and record the same trace. Every timer, frame, idle callback and event comes at the time a model of the clock says, and animations move as a browser moves them.
- `e2e/`: all of it in real Chromium and in real WebKit, a file for each so they can run side by side, including a page that uses every clock at once recording the same trace five times, after the page ran for different lengths of real time, and an animation's end landing in the same place among timers and frames every run.
- `architecture.test.ts`: the rules for the code itself. The in-page half uses nothing outside itself. There are no runtime dependencies and no unused exports, and the public API is pinned.

`tsconfig.json` allows only TypeScript that Node can strip (`erasableSyntaxOnly`), so the source runs without a build.

`bun run mutate` runs Stryker over the checks to show what the tests would miss. It is slow, so it is not part of CI.
