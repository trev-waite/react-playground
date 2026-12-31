import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";

describe("the pages a landing hides", () => {
  const read = (file: string) => readFile(path.resolve(import.meta.dirname, "../../app/deck", file), "utf8");

  test("are every card but the open one, which is marked as current", async () => {
    expect(await read("CardDeck.module.css")).toMatch(
      /\.scroller\[data-placing\] \.content > :not\(\[data-current\]\) \{\s*visibility: hidden;\s*\}/,
    );
    expect(await read("DeckCard.tsx")).toContain("data-current={current || undefined}");
  });

  test("are hidden only when a flight lands, as the pages are placed", async () => {
    const deck = await read("CardDeck.tsx");
    expect(deck.match(/placeUnseen\(/g)).toHaveLength(1);
    expect(deck).toMatch(/const landPages = \(\) => \{\s*placeUnseen\(scroller\);/);
  });
});
