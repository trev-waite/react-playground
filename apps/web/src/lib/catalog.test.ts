import { describe, expect, test } from "bun:test";
import { openingCards } from "./catalog";

const cards = ["controls", "text/A", "text/B", "text/C", "text/D", "text/E"].map(slug => ({ slug, members: [{ slug: `${slug}/Member` }] }));
const opening = (slug: string | null) => openingCards(cards, slug).map(card => card.slug);

describe("openingCards", () => {
  test("a card's page, and each way in to it, opens on that card alone", () => {
    expect(opening("text/E")).toEqual(["text/E"]);
    expect(opening("controls/Member")).toEqual(["controls"]);
  });

  test("the grid, and a path that names no card, open on the first cards", () => {
    expect(opening(null)).toEqual(["controls", "text/A", "text/B", "text/C", "text/D"]);
    expect(opening("text/Gone")).toEqual(opening(null));
  });
});
