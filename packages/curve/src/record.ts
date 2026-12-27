import { pageScript, type InPageCurve } from "./page.ts";
import { parseTrace, type Trace, type Track } from "./trace.ts";

/** The part of a Playwright `Page` Curve uses. */
export type Page = {
  evaluate<R, Arg>(fn: string | ((arg: Arg) => R | Promise<R>), arg?: Arg): Promise<R>;
  addInitScript(script: { content: string }): Promise<unknown>;
};

/** The page's time during a recording, which moves only when the action moves it. */
export type Time = {
  /** Moves the page's time on by `ms`: due timers fire at their own times, and each frame it crosses runs and is sampled. */
  advance(ms: number): Promise<void>;
  /** Moves the page's time a frame at a time until the read-only `predicate` returns true in the page; throws after `withinMs` (10 s) of page time. */
  until<Arg>(predicate: (arg: Arg) => unknown, arg?: Arg, options?: { withinMs?: number }): Promise<void>;
};

type InPage = { __curve?: InPageCurve };

const SIXTY_HZ = 1000 / 60;
const UNTIL_MS = 10_000;
/** Real time an action may wait on the page with its time held, which only an action that waits for motion does. */
const STALL_MS = 5_000;

/**
 * Puts Curve's clock in every document the page loads from now on, before the page's own scripts, and in the one it has
 * now. Call it before `goto`: a timer or frame a page asked for before Curve arrived runs on real time.
 */
export async function installClock(page: Page): Promise<void> {
  // Each call would add the script again to every page the tab loads, so calls share the first, even while it runs.
  let adding = installed.get(page);
  if (!adding) {
    adding = page.addInitScript({ content: pageScript }).catch((error: unknown) => {
      installed.delete(page);
      throw error;
    });
    installed.set(page, adding);
  }
  await adding;
  await page.evaluate(pageScript);
}
const installed = new WeakMap<Page, Promise<unknown>>();

/**
 * Holds the page's time, samples `tracks`, and runs `action`, which moves time with `time.advance` and `time.until`;
 * then moves time on `tailMs` and hands it back. The page sees only Curve's time, so the same page and action give the
 * same trace every run, one frame every `frameMs` (60 Hz). Let the action wait for the motion's own sign that it is done;
 * the tail is where a late jump or drift shows. The page needs `installClock` first.
 */
export async function record(
  page: Page,
  action: (time: Time) => Promise<unknown>,
  { tracks, tailMs, frameMs = SIXTY_HZ }: { tracks: Track[]; tailMs: number; frameMs?: number },
): Promise<Trace> {
  const names = tracks.map(({ name }) => name);
  if (names.length === 0 || new Set(names).size !== names.length) throw new Error(`Curve: tracks need one or more values with unique names; got ${JSON.stringify(names)}.`);
  if (!(tailMs >= 0 && Number.isFinite(tailMs))) throw new Error(`Curve: tailMs should be 0 or more; got ${tailMs}.`);
  if (!(frameMs > 0 && Number.isFinite(frameMs))) throw new Error(`Curve: frameMs should be more than 0; got ${frameMs}.`);
  const recording = await page.evaluate(([tracked, frame]) => {
    const clock = (window as InPage).__curve;
    if (!clock) throw new Error("Curve: call installClock(page) before the page loads, so every timer and frame it asks for runs on Curve's clock.");
    return clock.start(tracked, frame);
  }, [tracks, frameMs] as const);
  // Moving time is the only way the action progresses, so an action left waiting with time held is waiting for motion.
  let moving = 0;
  let still = performance.now();
  let ended = false;
  const move = async (step: () => Promise<void>) => {
    if (ended) throw new Error("Curve: this recording has ended; its time can't move any more.");
    moving++;
    try {
      await step();
    } finally {
      moving--;
      still = performance.now();
    }
  };
  const time: Time = {
    advance: ms => move(() => page.evaluate(([id, by]) => (window as InPage).__curve!.advance(id, by), [recording, ms] as const)),
    async until(predicate, arg, { withinMs = UNTIL_MS } = {}) {
      let found = false;
      await move(async () => {
        found = await page.evaluate(
          ([id, source, given, within]) => {
            // Evaluated as Playwright evaluates a function it is handed, so the page's content security policy allows it.
            const asked = window.eval(`(${source})`) as (arg: unknown) => unknown;
            return (window as InPage).__curve!.until(id, () => asked(given), within);
          },
          [recording, String(predicate), arg, withinMs] as const,
        );
      });
      if (!found) throw new Error(`Curve: time.until's predicate was still false after ${withinMs} ms of page time.`);
    },
  };
  let watch: ReturnType<typeof setTimeout> | undefined;
  const stalled = new Promise<never>((_, reject) => {
    const check = () => {
      const remaining = moving ? STALL_MS : STALL_MS - (performance.now() - still);
      if (remaining > 0) watch = setTimeout(check, remaining);
      else reject(new Error(`Curve: the action waited ${STALL_MS / 1000} s without moving the page's time, which stays held until it does; wait with time.until instead.`));
    };
    watch = setTimeout(check, STALL_MS);
  });
  try {
    await Promise.race([Promise.resolve().then(() => action(time)), stalled]).finally(() => clearTimeout(watch));
    ended = true;
    return parseTrace(await page.evaluate(([id, tail]) => (window as InPage).__curve!.finish(id, tail), [recording, tailMs] as const));
  } catch (error) {
    ended = true;
    // A page the action navigated away has no recording left to cancel; the action's own error is the one to see.
    await page.evaluate(id => (window as InPage).__curve?.cancel(id), recording).catch(() => {});
    throw error;
  }
}
