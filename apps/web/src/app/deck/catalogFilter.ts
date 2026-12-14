import type { LiveCard } from "../../lib/catalog";

export const categories = ["All", "Interface", "Text", "Motion", "Graphics"] as const;
export type Category = typeof categories[number];

function categoryFor(slug: string): Exclude<Category, "All"> {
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

export function filterCatalog(cards: LiveCard[], category: Category, query: string): LiveCard[] {
  const terms = query.trim().toLowerCase().split(/\s+/);
  if (category === "All" && !terms[0]) return cards;
  return cards.filter(card => {
    const group = categoryFor(card.slug);
    if (category !== "All" && category !== group) return false;
    const text = [card.title, group, card.slug, ...card.members.map(member => member.title)].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  });
}
