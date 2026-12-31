import type { ComponentType } from "react";
import type { CardSwatch, CardSwatchName } from "./cardSwatches";

/** How many grid cells a card covers: 1×1, 2×1, 1×2, or 2×2. */
export type CardSize = "small" | "wide" | "tall" | "large";

export type SiteTheme = "light" | "dark";

/** Which ink reads on the card background: dark ink on a light card, light ink on a dark one. */
export type CardTheme = "light" | "dark";

/** A plain color, so contrast against it can be checked. */
export type HexColor = `#${string}`;

/** How a card looks on one site theme: a swatch from `CARD_SWATCHES`, picked against the component it shows. */
type CardSurface = {
  swatch: CardSwatchName;
  /**
   * The component's own background, painted across the whole card in place of the swatch's,
   * so a component with its own paper or room has no frame of another color around it.
   * The swatch still decides the card's ink, and the deck's spacing stays the same.
   */
  ground?: HexColor;
  /** The component's main colors on this card, which its background must stand apart from. */
  content: readonly [HexColor, ...HexColor[]];
};

/**
 * A card's surface on the light site and on the dark site. Both are required:
 * only the card knows which swatch keeps its own component readable.
 * `src/lint/catalog/surfaces.test.ts` holds every surface to the same contrast bar.
 */
export type CardSurfaces = Record<SiteTheme, CardSurface>;

export type CardColors = Record<SiteTheme, CardSwatch>;

/** Presentation for a Live card. Apart from its surfaces, a card is a 1×1 tile until it says otherwise. */
export type CardMeta = {
  title?: string;
  /** Short line in the card footer. */
  description?: string;
  size?: CardSize;
  surface: CardSurfaces;
  /** Footer button that remounts the card: "reset" for state, "replay" for intros. */
  reset?: "reset" | "replay";
};

/** A component on its folder's family card, which owns the presentation. */
export type FamilyMemberMeta = {
  title?: string;
};

export type PreviewMeta = CardMeta | FamilyMemberMeta;

export type PreviewModule = {
  default: ComponentType;
  meta?: PreviewMeta;
};

/** One file of a Live component's source, as a card shows it. */
export type SourceFile = { name: string; code: string };

/** A Live component as its source describes it, before anything loads. The build writes each page's link preview from these. */
export type CatalogEntry = {
  slug: string;
  title: string;
  /** Read at build time, so cards show before their component loads. */
  meta?: PreviewMeta;
};

export type PlaygroundEntry = CatalogEntry & {
  load: () => Promise<PreviewModule>;
};

/** `live/<folder>/family.ts` groups every component in that folder into one card. */
export type FamilyMeta = CardMeta & { title: string };

export type LiveCatalog<Entry extends CatalogEntry = PlaygroundEntry> = {
  entries: Entry[];
  /** Keyed by Live folder name. */
  families: Record<string, FamilyMeta>;
  /** Card slugs in display order; unlisted cards follow alphabetically. */
  order: readonly string[];
};
