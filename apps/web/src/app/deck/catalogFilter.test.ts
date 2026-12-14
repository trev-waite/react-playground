import { describe, expect, test } from "bun:test";
import type { LiveCard } from "../../lib/catalog";
import { filterCatalog } from "./catalogFilter";

function card(slug: string, title: string, members: string[] = [title]): LiveCard {
  return { slug, title, members: members.map(member => ({ slug: `${slug}/${member}`, title: member })) } as LiveCard;
}

const cards = [
  card("controls", "Controls", ["Segmented Control", "Switch"]),
  card("loaders/RelayDots", "Relay Dots"),
  card("text/FlipDots", "Flip Dots"),
  card("shaders/Orbs", "Orbs"),
];
const found = (...search: [Parameters<typeof filterCatalog>[1], string]) => filterCatalog(cards, ...search).map(({ slug }) => slug);

describe("filterCatalog", () => {
  test("hands back the same list when nothing filters it, so the deck does not lay out again", () => {
    expect(filterCatalog(cards, "All", "")).toBe(cards);
    expect(filterCatalog(cards, "All", "  ")).toBe(cards);
  });

  test("finds a card by its title, a component on it, or its category, in any case", () => {
    expect(found("All", "orbs")).toEqual(["shaders/Orbs"]);
    expect(found("All", "SWITCH")).toEqual(["controls"]);
    expect(found("All", "motion")).toEqual(["loaders/RelayDots"]);
  });

  test("needs every word, in any order", () => {
    expect(found("All", " dots  flip ")).toEqual(["text/FlipDots"]);
    expect(found("All", "dots orbs")).toEqual([]);
  });

  test("searches within a category", () => {
    expect(found("Text", "")).toEqual(["text/FlipDots"]);
    expect(found("Motion", "dots")).toEqual(["loaders/RelayDots"]);
    expect(found("Interface", "dots")).toEqual([]);
  });
});
