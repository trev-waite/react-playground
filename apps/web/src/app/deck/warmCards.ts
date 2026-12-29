import type { LiveCard } from "../../lib/catalog";

/** Cards in line to warm at once: one to mount, the rest fetching. Alone, each would wait a round trip after the last. */
export const WARM_QUEUE = 4;
/** Fallback for browsers without requestIdleCallback. */
const IDLE_FALLBACK_MS = 200;

/**
 * Runs `callback` in an idle moment when nothing is moving. Mounting a
 * preview can take several frames, so it waits out flights, glides, and
 * scrolls rather than stalling them.
 */
function whenQuiet(isMoving: () => boolean, callback: () => void): () => void {
  let cancel = () => {};
  const wait = () => {
    const run = () => (isMoving() ? wait() : callback());
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(run);
      cancel = () => window.cancelIdleCallback(id);
    } else {
      const id = setTimeout(run, IDLE_FALLBACK_MS);
      cancel = () => clearTimeout(id);
    }
  };
  wait();
  return () => cancel();
}

/** Fetches `card`'s previews once; settles when every one has arrived or failed. */
export function loadCard(card: LiveCard): Promise<unknown> {
  return Promise.allSettled(card.members.map(member => member.load()));
}

/**
 * Mounts the first card in `queue` once its code has arrived and nothing is
 * moving, so the mount never waits on the network mid-motion. The rest only
 * fetch, and not until nothing is moving: their code runs as it arrives.
 */
export function warmCards(queue: readonly LiveCard[], isMoving: () => boolean, mount: (card: LiveCard) => void): () => void {
  const [next, ...ahead] = queue;
  if (!next) return () => {};
  let stopped = false;
  let stopMount = () => {};
  void loadCard(next).then(() => {
    if (!stopped) stopMount = whenQuiet(isMoving, () => mount(next));
  });
  const stopFetch = ahead.length > 0 ? whenQuiet(isMoving, () => ahead.forEach(loadCard)) : () => {};
  return () => {
    stopped = true;
    stopMount();
    stopFetch();
  };
}
