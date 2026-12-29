/** The most of each frame the other work may take, so the page is never held. */
const BUDGET_MS = 9;

/** Builds a painter while other work it does not wait on, such as growing what it will draw, goes on beside it. Done when both are; null as soon as it cannot be built. */
export function* meanwhile<Built>(building: Generator<undefined, Built | null, undefined>, other: Generator<undefined, void, undefined>): Generator<undefined, Built | null, undefined> {
  try {
    let built = building.next();
    let ready = false;
    while (!built.done || (built.value !== null && !ready)) {
      for (const until = performance.now() + BUDGET_MS; !ready && performance.now() < until; ) ready = other.next().done === true;
      yield;
      if (!built.done) built = building.next();
    }
    return built.value;
  } finally {
    building.return(null);
    other.return();
  }
}
