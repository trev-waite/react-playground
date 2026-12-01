import { describe, expect, test } from "bun:test";
import { GRID_MAX_WIDTH, PACKING_WIDTHS, gridColumns, gridGutter, gridHoles } from "../app/deck/deckLayout";
import { readLiveCards } from "../../vite/liveCards";

describe("Live card order", () => {
  test.each([...PACKING_WIDTHS])("packs the grid without a hole at a %ipx viewport", async viewportWidth => {
    const { columns, holes } = gridHoles(await readLiveCards(import.meta.dir), viewportWidth);
    expect(holes.map(hole => `${columns} columns: ${hole}`)).toEqual([]);
  });

  test("covers every column count the grid uses", () => {
    const counts = PACKING_WIDTHS.map(width => gridColumns(Math.min(GRID_MAX_WIDTH, width - gridGutter(width) * 2)));
    expect(counts.toSorted()).toEqual([2, 3, 4]);
  });
});
