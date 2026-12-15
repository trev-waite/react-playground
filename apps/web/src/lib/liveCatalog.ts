import { useMemo, useSyncExternalStore } from "react";
import { cardFromPlan, openingCards, planCards, type LiveCard } from "./catalog";
import { liveCatalog } from "./discover";
import { requestCatalogRefresh } from "./devRefresh";
import { moduleStore } from "./moduleStore";
import { previewModule } from "./previewModule";
import type { LiveCatalog } from "./types";

const catalog = moduleStore(liveCatalog);

/** Keep loaders for unchanged slugs so their modules are not fetched again. */
function mergeCatalog(next: LiveCatalog, freshSlug?: string): LiveCatalog {
  const current = new Map(catalog.getSnapshot().entries.map(entry => [entry.slug, entry]));
  return {
    families: next.families,
    order: next.order,
    entries: next.entries.map(entry => {
      const kept = entry.slug === freshSlug ? undefined : current.get(entry.slug);
      return kept ? { ...entry, load: kept.load } : entry;
    }),
  };
}

if (import.meta.hot) {
  import.meta.hot.accept("./discover", next => {
    if (!next) return;
    const nextCatalog: LiveCatalog = next.liveCatalog;
    catalog.update(mergeCatalog(nextCatalog));
  });
}

function useLiveCatalog(): LiveCatalog {
  return useSyncExternalStore(catalog.subscribe, catalog.getSnapshot);
}

export function useLiveEntries() {
  return useLiveCatalog().entries;
}

function liveCards(snapshot: LiveCatalog): LiveCard[] {
  return planCards(snapshot).map(plan => cardFromPlan(plan, previewModule));
}

/** Every card, straight away. Each preview loads on its own inside its card. */
export function useLiveCards(): LiveCard[] {
  const snapshot = useLiveCatalog();
  return useMemo(() => liveCards(snapshot), [snapshot]);
}

/** Imports the previews the app opens on at `slug`; settles when every one has arrived or failed. */
export function loadOpeningCards(slug: string | null): Promise<unknown> {
  const members = openingCards(liveCards(catalog.getSnapshot()), slug).flatMap(card => card.members);
  return Promise.allSettled(members.map(member => member.load()));
}

export async function refreshLiveCatalog(slug?: string): Promise<void> {
  const timestamp = await requestCatalogRefresh(import.meta.hot, slug);
  const next: typeof import("./discover") = await import(
    /* @vite-ignore */ `/src/lib/discover.ts?t=${timestamp}`,
  );
  if (slug) {
    const entry = next.liveCatalog.entries.find(entry => entry.slug === slug);
    if (!entry) throw new Error("Published files are not yet in the Live catalog. Try again.");
    await entry.load();
  }
  catalog.update(mergeCatalog(next.liveCatalog, slug));
}
