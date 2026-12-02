const RELOADED_AT = "stale-chunk-reload";
const RELOAD_GAP_MS = 10_000;

/**
 * A deploy replaces every hashed chunk, so a page from the build before it, or
 * one Cloudflare answers while the new build is still spreading, can ask for a
 * chunk that isn't there. One reload fetches a page and chunks that match. A
 * second failure within the gap is left to fail, so a chunk that is truly
 * missing can't reload the page forever.
 */
export function installStaleChunkReload(target: Window = window): void {
  target.addEventListener("vite:preloadError", event => {
    if (!claimReload(() => target.sessionStorage, Date.now())) return;
    event.preventDefault();
    target.location.reload();
  });
}

export function claimReload(storage: () => Storage, now: number): boolean {
  try {
    const store = storage();
    const last = store.getItem(RELOADED_AT);
    if (last !== null && now - Number(last) < RELOAD_GAP_MS) return false;
    store.setItem(RELOADED_AT, String(now));
    return true;
  } catch {
    return false;
  }
}
