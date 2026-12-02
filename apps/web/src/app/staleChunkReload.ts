const RELOADED_BUILD = "stale-chunk-reload";

/**
 * A deploy replaces every hashed chunk, so a page from the build before it, or
 * one Cloudflare answers while the new build is still spreading, can ask for a
 * chunk that isn't there. One reload fetches a page and chunks that match. Each
 * build reloads at most once per tab, so a chunk that is truly missing can't
 * reload the page forever, however slowly it loads. `build` is the URL of the
 * entry chunk this module is bundled into, whose hash changes with every build.
 */
export function installStaleChunkReload(target: Window = window, build: string = import.meta.url): void {
  target.addEventListener("vite:preloadError", event => {
    if (!target.navigator.onLine) return;
    if (!claimReload(() => target.sessionStorage, build)) return;
    event.preventDefault();
    target.location.reload();
  });
}

export function claimReload(storage: () => Storage, build: string): boolean {
  try {
    const store = storage();
    if (store.getItem(RELOADED_BUILD) === build) return false;
    store.setItem(RELOADED_BUILD, build);
    return true;
  } catch {
    return false;
  }
}
