import { describe, expect, test } from "bun:test";
import type { LiveCard } from "../../lib/catalog";
import { categoryCounts, filterCatalog, toggleCategory, type Category } from "./catalogFilter";

function card(slug: string, title: string, members: string[] = [title]): LiveCard {
  return { slug, title, members: members.map(member => ({ slug: `${slug}/${member}`, title: member })) } as LiveCard;
}

const cards = [
  card("controls", "Controls", ["Segmented Control", "Switch"]),
  card("loaders/RelayDots", "Relay Dots"),
  card("text/FlipDots", "Flip Dots"),
  card("shaders/Orbs", "Orbs"),
];
const found = (chosen: Category[], query: string) => filterCatalog(cards, chosen, query).map(({ slug }) => slug);

describe("filterCatalog", () => {
  test("hands back the same list when nothing filters it, so the deck does not lay out again", () => {
    expect(filterCatalog(cards, [], "")).toBe(cards);
    expect(filterCatalog(cards, [], "  ")).toBe(cards);
  });

  test("finds a card by its title, a component on it, or its category, in any case", () => {
    expect(found([], "orbs")).toEqual(["shaders/Orbs"]);
    expect(found([], "SWITCH")).toEqual(["controls"]);
    expect(found([], "motion")).toEqual(["loaders/RelayDots"]);
  });

  test("needs every word, in any order", () => {
    expect(found([], " dots  flip ")).toEqual(["text/FlipDots"]);
    expect(found([], "dots orbs")).toEqual([]);
  });

  test("searches within a category", () => {
    expect(found(["Text"], "")).toEqual(["text/FlipDots"]);
    expect(found(["Motion"], "dots")).toEqual(["loaders/RelayDots"]);
    expect(found(["Interface"], "dots")).toEqual([]);
  });

  test("shows any of several categories, in the grid's own order", () => {
    expect(found(["Text", "Motion"], "")).toEqual(["loaders/RelayDots", "text/FlipDots"]);
    expect(found(["Text", "Motion"], "dots")).toEqual(["loaders/RelayDots", "text/FlipDots"]);
    expect(found(["Graphics", "Interface"], "dots")).toEqual([]);
  });
});

describe("categoryCounts", () => {
  test("counts what the search finds in each category, and in all of them", () => {
    expect(categoryCounts(cards, "")).toEqual({ All: 4, Interface: 1, Text: 1, Motion: 1, Graphics: 1 });
    expect(categoryCounts(cards, "dots")).toEqual({ All: 2, Interface: 0, Text: 1, Motion: 1, Graphics: 0 });
  });
});

describe("toggleCategory", () => {
  test("chooses and lets go of one category at a time, in the categories' own order", () => {
    expect(toggleCategory([], "Motion")).toEqual(["Motion"]);
    expect(toggleCategory(["Motion"], "Interface")).toEqual(["Interface", "Motion"]);
    expect(toggleCategory(["Interface", "Motion"], "Interface")).toEqual(["Motion"]);
    expect(toggleCategory(["Motion"], "Motion")).toEqual([]);
  });
});
