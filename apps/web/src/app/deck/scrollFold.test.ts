import { describe, expect, test } from "bun:test";
import { FOLD_TRAVEL, ScrollFold } from "./scrollFold";

const END = 1000;

function after(...tops: number[]): ScrollFold {
  const fold = new ScrollFold();
  for (const top of tops) fold.scrolled(top, END);
  return fold;
}

describe("ScrollFold", () => {
  test("folds on the way down and opens on the way up, anywhere in the content", () => {
    const fold = after(0, 10, FOLD_TRAVEL);
    expect(fold.folded).toBe(true);
    expect(fold.scrolled(600, END)).toBe(true);
    expect(fold.scrolled(600 - FOLD_TRAVEL, END)).toBe(false);
    expect(fold.scrolled(600, END)).toBe(true);
  });

  test("measures from where the reader turned round, so slow scrolling counts and a wobble does not", () => {
    expect(after(0, 8, 16, 24).folded).toBe(true);
    expect(after(100, 110, 100, 110, 100, 112).folded).toBe(false);
    expect(after(0, 500, 495, 505, 495, 505).folded).toBe(true);
  });

  test("is always open at the top", () => {
    expect(after(0, 30, 0).folded).toBe(false);
    expect(after(0, 30, 10, -40, 0).folded).toBe(false);
  });

  test("Safari's bounce at either end is not the reader turning round", () => {
    expect(after(0, 990, END, END + 80, END).folded).toBe(true);
    expect(after(0, -80, -20, 0).folded).toBe(false);
  });

  test("the first scroll after looking away only says where the content is", () => {
    const fold = after(0);
    fold.lookAway();
    expect(fold.scrolled(700, END)).toBe(false);
    expect(fold.scrolled(700 + FOLD_TRAVEL, END)).toBe(true);
    fold.lookAway();
    expect(fold.scrolled(100, END)).toBe(true);
  });

  test("opened by hand, it folds again only once the reader scrolls on", () => {
    const fold = after(0, 500);
    fold.open();
    expect(fold.scrolled(500, END)).toBe(false);
    expect(fold.scrolled(500 + FOLD_TRAVEL, END)).toBe(true);
  });
});
