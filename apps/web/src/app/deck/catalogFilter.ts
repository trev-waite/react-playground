import type { LiveCard } from "../../lib/catalog";

export const categories = ["Interface", "Text", "Motion", "Graphics"] as const;
export type Category = typeof categories[number];

function categoryFor(slug: string): Category {
  switch (slug.split("/")[0]) {
    case "text":
      return "Text";
    case "particles":
    case "loaders":
    case "hairlines":
    case "svgs":
      return "Motion";
    case "shaders":
    case "canvas":
    case "dither":
    case "backgrounds":
      return "Graphics";
    default:
      return "Interface";
  }
}

/** The cards in any of the `chosen` categories, or in all of them when none is chosen, that match every word of `query`. */
export function filterCatalog(cards: LiveCard[], chosen: readonly Category[], query: string): LiveCard[] {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (chosen.length === 0 && !terms[0]) return cards;
  return cards.filter(card => {
    const group = categoryFor(card.slug);
    if (chosen.length > 0 && !chosen.includes(group)) return false;
    const text = [card.title, group, card.slug, ...card.members.map(member => member.title)].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
}

/** How many of the cards matching `query` each category holds, and all of them together. */
export function categoryCounts(cards: LiveCard[], query: string): Record<Category | "All", number> {
  const counts = { All: 0, Interface: 0, Text: 0, Motion: 0, Graphics: 0 };
  for (const card of filterCatalog(cards, [], query)) {
    counts.All++;
    counts[categoryFor(card.slug)]++;
  }
  return counts;
}

/** Chooses `category` if it is not chosen, and lets it go if it is, keeping the categories' own order. */
export function toggleCategory(chosen: readonly Category[], category: Category): Category[] {
  return categories.filter(name => (name === category) !== chosen.includes(name));
}
