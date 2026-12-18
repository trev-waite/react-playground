import { describe, expect, test } from "bun:test";
import { springGenerator } from "../motion/generators";
import { SPRING } from "../motion/transitions";
import {
  anchoredScrollTop,
  BESIDE_FADE_PX,
  CAMERA_MAX_SCALE,
  cameraPose,
  centeredScrollTop,
  footerOpacity,
  GRID_GAP,
  GRID_TOP,
  gridAnchor,
  gridColumns,
  gridLayout,
  NO_INSETS,
  pageFrame,
  PAGE_INSET,
  PHONE_PAGE_INSET,
  phonePageFrame,
  SAFARI_TOOLBAR_FOOT,
  toolbarRoom,
  pageShown,
  type Rect,
} from "./deckLayout";

const desktop = { width: 1280, height: 800 };
const phone = { width: 390, height: 844 };

function cellOf(rect: Rect, cell: number) {
  return {
    column: Math.round((rect.x - 48) / (cell + GRID_GAP)),
    row: Math.round((rect.y - GRID_TOP) / (cell + GRID_GAP)),
  };
}

describe("gridLayout", () => {
  test("picks fewer columns as the viewport narrows", () => {
    expect(gridColumns(1184)).toBe(4);
    expect(gridColumns(704)).toBe(3);
    expect(gridColumns(358)).toBe(2);
  });

  test("packs mixed sizes densely, filling holes left by larger cards", () => {
    const { rects, height } = gridLayout(["tall", "wide", "tall", "wide"], desktop);
    const cell = (1184 - GRID_GAP * 3) / 4;
    expect(rects.map(rect => cellOf(rect, cell))).toEqual([
      { column: 0, row: 0 },
      { column: 1, row: 0 },
      { column: 3, row: 0 },
      { column: 1, row: 1 },
    ]);
    expect(rects[1]).toMatchObject({ width: cell * 2 + GRID_GAP, height: cell });
    expect(rects[0]).toMatchObject({ width: cell, height: cell * 2 + GRID_GAP });
    expect(height).toBeCloseTo(GRID_TOP + cell * 2 + GRID_GAP + 48);
  });

  test("clamps wide cards to the columns a phone has", () => {
    const { rects } = gridLayout(["large", "small"], phone);
    const width = phone.width - 32;
    expect(rects[0]?.width).toBeCloseTo(width);
    expect(rects[1]?.y).toBeGreaterThan(rects[0]!.y + rects[0]!.height);
  });

  test("keeps the grid clear of the notch and the home indicator", () => {
    const bare = gridLayout(["small", "small", "small"], phone);
    const inset = gridLayout(["small", "small", "small"], phone, { top: 59, right: 0, bottom: 34, left: 0 });
    expect(inset.rects.map(rect => rect.y)).toEqual(bare.rects.map(rect => rect.y + 59));
    expect(inset.height).toBe(bare.height + 59 + 34);
  });

  test("keeps a landscape grid clear of the side notch", () => {
    const landscape = { width: 844, height: 390 };
    const { rects } = gridLayout(["small", "small", "small"], landscape, { top: 0, right: 0, bottom: 21, left: 59 });
    expect(Math.min(...rects.map(rect => rect.x))).toBeGreaterThanOrEqual(59);
    expect(Math.max(...rects.map(rect => rect.x + rect.width))).toBeCloseTo(844 - 32);
  });

  test("is empty without cards", () => {
    expect(gridLayout([], desktop)).toEqual({ rects: [], height: 0 });
  });
});

describe("grid anchor", () => {
  const sizes = ["wide", "small", "small", "tall", "wide", "small", "large", "small"] as const;

  test("keeps the top card in place when the grid relayouts", () => {
    const narrow = gridLayout(sizes, phone);
    const wide = gridLayout(sizes, desktop);
    const top = 700;
    const anchor = gridAnchor(narrow.rects, top)!;
    const wideTop = anchoredScrollTop(wide.rects, anchor)!;
    expect(gridAnchor(wide.rects, wideTop)?.index).toBe(anchor.index);
    expect(anchoredScrollTop(narrow.rects, gridAnchor(wide.rects, wideTop)!)).toBeCloseTo(top);
  });

  test("a grid resized at the very top stays at the top, its first row clear of the chrome", () => {
    const narrow = gridLayout(sizes, phone);
    const wide = gridLayout(sizes, desktop);
    expect(anchoredScrollTop(wide.rects, gridAnchor(narrow.rects, 0)!)).toBe(0);
    expect(anchoredScrollTop(narrow.rects, gridAnchor(wide.rects, 0)!)).toBe(0);
  });

  test("anchors to the highest card still in view", () => {
    const { rects } = gridLayout(sizes, phone);
    const anchor = gridAnchor(rects, rects[1]!.y + 1)!;
    expect(rects[anchor.index]!.y + rects[anchor.index]!.height).toBeGreaterThan(rects[1]!.y + 1);
    expect(anchor.through).toBeGreaterThan(0);
    expect(gridAnchor(rects, 0)).toEqual({ index: 0, through: 0, above: GRID_TOP });
  });
});

describe("pageFrame", () => {
  test("insets the page on every side", () => {
    expect(pageFrame(desktop)).toEqual({
      x: PAGE_INSET,
      y: PAGE_INSET,
      width: desktop.width - PAGE_INSET * 2,
      height: desktop.height - PAGE_INSET * 2,
    });
  });

  test("moves in from a side notch but may run under the status bar", () => {
    const landscape = { width: 844, height: 390 };
    expect(pageFrame(landscape, { top: 47, right: 0, bottom: 21, left: 59 })).toEqual({
      x: PAGE_INSET + 59,
      y: PAGE_INSET,
      width: 844 - PAGE_INSET * 2 - 59,
      height: 390 - PAGE_INSET * 2,
    });
  });
});

describe("phone pages", () => {
  // An iPhone 17 Pro Max in Safari 26: a 956pt screen, a small viewport of 796 under the full URL bar and a large one of 836 under the pill.
  const safari = { small: 796, large: 836 };

  test("Safari on an iPhone shows the page on under its toolbar, to the foot of the screen", () => {
    expect(toolbarRoom(safari, 956, true)).toBe(836 + SAFARI_TOOLBAR_FOOT - 796);
  });

  test("elsewhere, and in a home screen app that fills the screen, the page ends with the viewport", () => {
    expect(toolbarRoom(safari, 956, false)).toBe(0);
    expect(toolbarRoom({ small: 874, large: 874 }, 874, true)).toBe(0);
  });

  test("a phone page sits close to the screen's sides and top, and reaches down under the toolbar, a margin short of the screen's foot", () => {
    const toolbar = toolbarRoom(safari, 956, true);
    const frame = phonePageFrame({ width: 440, height: safari.small }, NO_INSETS, toolbar);
    expect(frame).toEqual({ x: PHONE_PAGE_INSET, y: PHONE_PAGE_INSET, width: 440 - PHONE_PAGE_INSET * 2, height: safari.small + toolbar - PHONE_PAGE_INSET * 2 });
    // The layout viewport starts 62pt down Safari's screen, under the status bar.
    expect(62 + frame.y + frame.height).toBe(956 - PHONE_PAGE_INSET);
  });
});

describe("centeredScrollTop", () => {
  const rect = { x: 0, y: 1000, width: 200, height: 200 };

  test("centers the card when the content allows it", () => {
    expect(centeredScrollTop(rect, desktop, 3000)).toBe(700);
  });

  test("clamps to the scrollable range", () => {
    expect(centeredScrollTop({ ...rect, y: 100 }, desktop, 3000)).toBe(0);
    expect(centeredScrollTop(rect, desktop, 1200)).toBe(400);
  });
});

describe("cameraPose", () => {
  const { rects } = gridLayout(["small", "small", "small", "small", "small", "small"], desktop);
  const frame = pageFrame(desktop);
  const focus = rects[1]!;

  function onScreen(rect: Rect, pose: ReturnType<typeof cameraPose>) {
    const width = rect.width * pose.scale;
    const height = rect.height * pose.scale;
    const left = rect.x + rect.width / 2 + pose.x - width / 2;
    const top = rect.y + rect.height / 2 + pose.y - height / 2;
    return { left, top, right: left + width, bottom: top + height };
  }

  test("centers the camera on the focused tile", () => {
    const pose = cameraPose(focus, focus, frame);
    const box = onScreen(focus, pose);
    expect((box.left + box.right) / 2).toBeCloseTo(frame.x + frame.width / 2);
    expect((box.top + box.bottom) / 2).toBeCloseTo(frame.y + frame.height / 2);
  });

  test("caps how large neighbors grow, to keep the first frame cheap to raster", () => {
    for (const rect of rects) {
      expect(cameraPose(rect, focus, frame).scale).toBeLessThanOrEqual(CAMERA_MAX_SCALE);
    }
  });

  test("pushes every other tile fully outside the viewport", () => {
    rects.forEach((rect, index) => {
      if (index === 1) return;
      const box = onScreen(rect, cameraPose(rect, focus, frame));
      const outside =
        box.right <= 0 ||
        box.left >= desktop.width ||
        box.bottom <= 0 ||
        box.top >= desktop.height;
      expect(outside).toBe(true);
    });
  });
});

describe("footerOpacity", () => {
  const close = springGenerator(1, 0, SPRING.morph, 0);
  const open = springGenerator(0, 1, SPRING.morphToPage, 0);
  const firstHidden = (curve: typeof close) => {
    for (let at = 0; at <= curve.duration; at += 5) if (footerOpacity(curve.value(at)) === 0) return at;
    return Infinity;
  };

  test("is gone within the first fifth of a flight back to the grid", () => {
    expect(firstHidden(close)).toBeLessThanOrEqual(close.duration / 5);
  });

  test("only falls as the card closes, so it never flickers back", () => {
    let last = 1;
    for (let at = 0; at <= close.duration; at += 5) {
      const shown = footerOpacity(close.value(at));
      expect(shown).toBeLessThanOrEqual(last);
      last = shown;
    }
  });

  test("stays hidden for most of an opening and is fully shown once the page lands", () => {
    // When the card is all but there; the spring's settling tail after that moves it less than a pixel.
    let landed = 0;
    while (landed < open.duration && open.value(landed) < 0.99) landed += 5;
    expect(footerOpacity(open.value(landed * 0.45))).toBe(0);
    expect(footerOpacity(open.value(open.duration))).toBe(1);
    expect(footerOpacity(1.04)).toBe(1);
  });
});

describe("the spring to a page", () => {
  test("grows a card straight into its page and never past it, so nothing shrinks back as it lands", () => {
    const curve = springGenerator(0, 1, SPRING.morphToPage, 0);
    for (let at = 0; at <= curve.duration; at += 2) expect(curve.value(at)).toBeLessThanOrEqual(1 + 1e-9);
  });
});

describe("pageShown", () => {
  const page = 796;

  test("a resting page shows, and the pages beside it, under Safari's toolbars, do not", () => {
    expect(pageShown(4, 4 * page, page)).toBe(1);
    expect(pageShown(3, 4 * page, page)).toBe(0);
    expect(pageShown(5, 4 * page, page)).toBe(0);
  });

  test("a page fades in with the scroll toward it, by position rather than time, and is whole within the fade", () => {
    const toward = (travel: number) => pageShown(5, 4 * page + travel, page);
    expect(toward(BESIDE_FADE_PX / 4)).toBeCloseTo(0.25);
    expect(toward(BESIDE_FADE_PX / 2)).toBeCloseTo(0.5);
    expect(toward(BESIDE_FADE_PX)).toBe(1);
    expect(toward(page / 2)).toBe(1);
    for (let travel = 0; travel < BESIDE_FADE_PX * 2; travel++) expect(toward(travel + 1)).toBeGreaterThanOrEqual(toward(travel));
  });

  test("the page left behind fades out the same way, and nothing further off ever shows", () => {
    expect(pageShown(4, 5 * page - BESIDE_FADE_PX / 2, page)).toBeCloseTo(0.5);
    expect(pageShown(4, 5 * page, page)).toBe(0);
    expect(pageShown(6, 4 * page + 1, page)).toBe(0);
    expect(pageShown(2, 4 * page - 1, page)).toBe(0);
  });
});
