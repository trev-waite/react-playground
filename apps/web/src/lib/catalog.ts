import { cardSwatch } from "./cardSwatches.ts";
import type {
  CardColors,
  CardMeta,
  CardSize,
  CardSurfaces,
  SiteTheme,
  FamilyMeta,
  LiveCatalog,
  CatalogEntry,
  PlaygroundEntry,
  PreviewMeta,
  PreviewModule,
} from "./types.ts";

export function slugFromPreviewPath(filePath: string): string | null {
  const match = filePath.replace(/\\/g, "/").match(/\/live\/(.+)\/preview\.tsx$/);
  return match?.[1] ?? null;
}

export function folderFromFamilyPath(filePath: string): string | null {
  const match = filePath.replace(/\\/g, "/").match(/\/live\/([^/]+)\/family\.ts$/);
  return match?.[1] ?? null;
}

export function titleFromSlug(slug: string): string {
  const leaf = slug.split("/").pop() ?? slug;
  return leaf.replace(/([a-z])([A-Z])/g, "$1 $2");
}

/** One entry per `preview.tsx` path, in slug order. `metas` holds each preview's literal `meta`, by the same path. */
export function catalogEntries(
  previewPaths: readonly string[],
  metas: Record<string, PreviewMeta | undefined> = {},
): (CatalogEntry & { filePath: string })[] {
  return previewPaths
    .flatMap(filePath => {
      const slug = slugFromPreviewPath(filePath);
      if (!slug) return [];
      const meta = metas[filePath];
      return [{ slug, title: meta?.title ?? titleFromSlug(slug), meta, filePath }];
    })
    .sort((a, b) => a.slug.localeCompare(b.slug));
}

export function catalogEntriesFromLoaders(
  loaders: Record<string, PlaygroundEntry["load"]>,
  metas: Record<string, PreviewMeta | undefined> = {},
): PlaygroundEntry[] {
  return catalogEntries(Object.keys(loaders), metas).map(({ filePath, ...entry }) => ({
    ...entry,
    load: loaders[filePath]!,
  }));
}

export function familiesFromModules(
  modules: Record<string, FamilyMeta>,
): Record<string, FamilyMeta> {
  const families: Record<string, FamilyMeta> = {};
  for (const [filePath, meta] of Object.entries(modules)) {
    const folder = folderFromFamilyPath(filePath);
    if (folder) families[folder] = meta;
  }
  return families;
}

/** Which entries share a card, before any preview module has loaded. */
type CardPlan<Entry extends CatalogEntry = PlaygroundEntry> = {
  slug: string;
  family?: FamilyMeta;
  entries: Entry[];
};

export function planCards<Entry extends CatalogEntry>({
  entries,
  families,
  order,
}: LiveCatalog<Entry>): CardPlan<Entry>[] {
  const plans: CardPlan<Entry>[] = [];
  const byFamily = new Map<string, CardPlan<Entry>>();

  for (const entry of entries) {
    const folder = entry.slug.split("/")[0] ?? "";
    const family = families[folder];
    if (!family) {
      plans.push({ slug: entry.slug, entries: [entry] });
      continue;
    }
    let plan = byFamily.get(folder);
    if (!plan) {
      plan = { slug: folder, family, entries: [] };
      byFamily.set(folder, plan);
      plans.push(plan);
    }
    plan.entries.push(entry);
  }

  const rank = (slug: string) => {
    const index = order.indexOf(slug);
    return index === -1 ? order.length : index;
  };
  return plans.sort((a, b) => rank(a.slug) - rank(b.slug) || a.slug.localeCompare(b.slug));
}

export type LiveCardMember = {
  slug: string;
  title: string;
  /** The component's module, imported once however often it is asked for. */
  load: () => Promise<PreviewModule>;
};

/** How a card presents itself, known from source alone: the deck lays out from it and the build writes its page from it. */
export type CardFace = {
  slug: string;
  title: string;
  description?: string;
  size: CardSize;
  surface: CardColors;
  reset?: CardMeta["reset"];
};

export type LiveCard = CardFace & {
  members: LiveCardMember[];
};

export function cardFace(plan: CardPlan<CatalogEntry>): CardFace {
  const meta = cardMeta(plan);
  return {
    slug: plan.slug,
    title: meta.title ?? plan.entries[0]?.title ?? titleFromSlug(plan.slug),
    description: meta.description,
    size: meta.size ?? "small",
    surface: cardColors(plan.slug, meta.surface),
    reset: meta.reset,
  };
}

export function cardFromPlan(
  plan: CardPlan,
  moduleFor: (entry: PlaygroundEntry) => Promise<PreviewModule>,
): LiveCard {
  return {
    ...cardFace(plan),
    members: plan.entries.map(
      (entry): LiveCardMember => ({ slug: entry.slug, title: entry.title, load: () => moduleFor(entry) }),
    ),
  };
}

/** The family's meta, or a lone component's, which must then present a whole card. */
function cardMeta(plan: CardPlan<CatalogEntry>): CardMeta {
  const meta = plan.family ?? plan.entries[0]?.meta;
  if (meta && isCardMeta(meta)) return meta;
  throw new Error(
    `${plan.slug}: a card's meta must declare \`surface\`, with a background for both the light and the dark site.`,
  );
}

function isCardMeta(meta: PreviewMeta): meta is CardMeta {
  return "surface" in meta && typeof meta.surface === "object" && meta.surface !== null;
}

/** Meta is read from source without type checks, so a mistyped swatch is caught here, by name. */
function cardColors(slug: string, surface: CardSurfaces): CardColors {
  const resolve = (theme: SiteTheme) => {
    const name = String(surface[theme]?.swatch);
    const swatch = cardSwatch(theme, name);
    if (!swatch) throw new Error(`${slug}: the ${theme} site has no card swatch "${name}".`);
    const ground = surface[theme]?.ground;
    if (ground === undefined) return swatch;
    if (!/^#[0-9a-f]{6}$/i.test(String(ground))) throw new Error(`${slug}: the ${theme} ground "${String(ground)}" is not a #rrggbb color.`);
    return { background: ground, theme: swatch.theme };
  };
  return { light: resolve("light"), dark: resolve("dark") };
}

type CardMembers = { slug: string; members: readonly { slug: string }[] };

/** The card that shows `slug`, whether it is the card itself or a family member. */
export function cardIndexForSlug(cards: readonly CardMembers[], slug: string | null): number {
  if (!slug) return -1;
  return cards.findIndex(
    card => card.slug === slug || card.members.some(member => member.slug === slug),
  );
}

/** The grid's first two rows on a desktop. */
const FIRST_CARDS = 5;

/**
 * The cards on screen when the app opens at `slug`: its page, or the top of the
 * grid. The build preloads their previews and the app imports them before its
 * first render; every other card waits until the deck comes near it.
 */
export function openingCards<Card extends CardMembers>(cards: readonly Card[], slug: string | null): Card[] {
  const open = cards[cardIndexForSlug(cards, slug)];
  return open ? [open] : cards.slice(0, FIRST_CARDS);
}
