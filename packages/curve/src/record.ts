import { samplerScript, type InPageCurve } from "./sampler.ts";
import { readTrace, type Trace, type Track } from "./trace.ts";

/** The part of a Playwright `Page` Curve uses. */
export type Page = { evaluate<R, Arg>(fn: string | ((arg: Arg) => R | Promise<R>), arg?: Arg): Promise<R> };

type InPage = { __curve: InPageCurve };

/**
 * Samples `track` from the first frame the page paints, then starts `action`,
 * and samples every frame while it runs and for `tailMs` after it resolves. Let the action wait for its own sign that the
 * motion is done; the tail is where a late jump or drift shows.
 */
export async function record(page: Page, action: () => Promise<unknown>, { track, tailMs }: { track: Track[]; tailMs: number }): Promise<Trace> {
  const names = track.map(({ name }) => name);
  if (names.length === 0 || new Set(names).size !== names.length) throw new Error(`Curve: track needs one or more values with unique names; got ${JSON.stringify(names)}.`);
  if (!(tailMs >= 0)) throw new Error(`Curve: tailMs should be 0 or more; got ${tailMs}.`);
  await page.evaluate(samplerScript);
  await page.evaluate(tracked => (window as unknown as InPage).__curve.start(tracked), track);
  try {
    await action();
  } catch (error) {
    // A page the action navigated away has no recording left to cancel; the action's own error is the one to see.
    await page.evaluate(() => (window as unknown as InPage).__curve?.cancel(), undefined).catch(() => {});
    throw error;
  }
  return readTrace(await page.evaluate(tail => (window as unknown as InPage).__curve.finish(tail), tailMs));
}
