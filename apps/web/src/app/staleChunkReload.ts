const RELOADED_BUILD = "stale-chunk-reload:";

/**
 * A deploy replaces every hashed chunk, so a page from the build before it, or
 * one Cloudflare answers while the new build is still spreading, can ask for a
 * chunk that isn't there. One reload fetches a page and chunks that match. Each
 * build reloads at most once per tab, even when the old and new builds take
 * turns answering, so a chunk that is truly missing can't reload the page
 * forever. `build` is the URL of the entry chunk this module is bundled into,
 * whose hash changes with every build. The event is left uncancelled, so the
 * failed import still rejects and the card keeps its own retry.
 *
 * Safari fails the chunks still loading when a link leads off the site, before
 * the next page arrives. A reload then would bring the visitor back instead.
 */
export function installStaleChunkReload(target: Window = window, build: string = import.meta.url): void {
  let leaving = false;
  target.addEventListener("click", event => {
    const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("a[href]");
    const elsewhere = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || link?.target === "_blank";
    if (link && !elsewhere && link.origin !== target.location.origin) leaving = true;
  });
  // Back again, on the page as it was left. The first load ends in a pageshow too, perhaps after the click.
  target.addEventListener("pageshow", event => {
    if (event.persisted) leaving = false;
  });
  target.addEventListener("vite:preloadError", () => {
    if (leaving || !target.navigator.onLine) return;
    if (claimReload(() => target.sessionStorage, build)) target.location.reload();
  });
}

export function claimReload(storage: () => Storage, build: string): boolean {
  try {
    const store = storage();
    const key = RELOADED_BUILD + build;
    if (store.getItem(key) !== null) return false;
    store.setItem(key, "1");
    return true;
  } catch {
    return false;
  }
}
