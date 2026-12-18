import type { CardSize } from "../../lib/types.ts";

export type Size = { width: number; height: number };
/** Screen room kept clear for the notch, rounded corners, and the home indicator. */
export type Insets = { top: number; right: number; bottom: number; left: number };

export const NO_INSETS: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
export type Rect = { x: number; y: number; width: number; height: number };

/**
 * Where a card sits and how it is drawn. `rect` is real layout (the card's
 * content reflows to it); `x`, `y`, and `scale` are a transform on top.
 * `chrome` runs 0 → 1 from grid tile to full page (padding, footer).
 */
export type CardPose = {
  rect: Rect;
  x: number;
  y: number;
  scale: number;
  radius: number;
  chrome: number;
};

/** The footer shows only over the last stretch of `chrome`, so it is gone early in a flight back to the grid and arrives as a page lands. */
const FOOTER_FADE_FROM = 0.85;

export function footerOpacity(chrome: number): number {
  return Math.min(1, Math.max(0, (chrome - FOOTER_FADE_FROM) / (1 - FOOTER_FADE_FROM)));
}

/** Keep in sync with the `--page-*` and `--grid-*` tokens in app.css. */
export const PAGE_INSET = 16;
export const PAGE_RADIUS = 32;
const GRID_RADIUS = 24;
export const GRID_GAP = 16;
/** The catalog header's height at desktop size, until CardDeck measures the real one. */
export const GRID_TOP = 152;
const GRID_BOTTOM = 48;
export const GRID_MAX_WIDTH = 1200;
/**
 * Neighbors follow the full camera path but stop growing past this scale.
 * They are off screen either way, and a 4× layer costs a huge raster on the
 * first frame of the zoom.
 */
export const CAMERA_MAX_SCALE = 1.6;

const SPANS: Record<CardSize, { columns: number; rows: number }> = {
  small: { columns: 1, rows: 1 },
  wide: { columns: 2, rows: 1 },
  tall: { columns: 1, rows: 2 },
  large: { columns: 2, rows: 2 },
};

export function gridGutter(viewportWidth: number): number {
  if (viewportWidth >= 1040) return 48;
  if (viewportWidth >= 720) return 32;
  return 16;
}

export function gridColumns(availableWidth: number): number {
  if (availableWidth >= 960) return 4;
  if (availableWidth >= 600) return 3;
  return 2;
}

/**
 * Packs cards into square cells, row by row, each in the first slot it fits
 * (CSS `grid-auto-flow: dense`). Computed here because cards animate between
 * this layout and the full page, so their rects must be known up front.
 */
export function gridLayout(
  sizes: readonly CardSize[],
  viewport: Size,
  insets: Insets = NO_INSETS,
  headerHeight = GRID_TOP,
): { rects: Rect[]; height: number } {
  const top = headerHeight + insets.top;
  const gutter = gridGutter(viewport.width);
  const sideLeft = Math.max(gutter, insets.left);
  const room = Math.max(0, viewport.width - sideLeft - Math.max(gutter, insets.right));
  const width = Math.min(GRID_MAX_WIDTH, room);
  const columns = gridColumns(width);
  const cell = (width - GRID_GAP * (columns - 1)) / columns;
  const left = sideLeft + (room - width) / 2;
  const taken: boolean[][] = [];

  const isFree = (row: number, column: number, span: { columns: number; rows: number }) => {
    for (let r = row; r < row + span.rows; r++) {
      for (let c = column; c < column + span.columns; c++) {
        if (taken[r]?.[c]) return false;
      }
    }
    return true;
  };

  let rows = 0;
  const rects = sizes.map(size => {
    const span = {
      columns: Math.min(SPANS[size].columns, columns),
      rows: SPANS[size].rows,
    };
    for (let row = 0; ; row++) {
      for (let column = 0; column + span.columns <= columns; column++) {
        if (!isFree(row, column, span)) continue;
        for (let r = row; r < row + span.rows; r++) {
          taken[r] ??= [];
          for (let c = column; c < column + span.columns; c++) taken[r]![c] = true;
        }
        rows = Math.max(rows, row + span.rows);
        return {
          x: left + column * (cell + GRID_GAP),
          y: top + row * (cell + GRID_GAP),
          width: span.columns * cell + (span.columns - 1) * GRID_GAP,
          height: span.rows * cell + (span.rows - 1) * GRID_GAP,
        };
      }
    }
  });

  const height = rows === 0 ? 0 : top + rows * cell + (rows - 1) * GRID_GAP + GRID_BOTTOM + insets.bottom;
  return { rects, height };
}

/** A phone, a tablet, and a desktop: widths that lay the grid out in 2, 3, and 4 columns. */
export const PACKING_WIDTHS: readonly number[] = [402, 800, 1280];

/** Every empty cell a later card could have filled at `viewportWidth`: any above the last row, and any in it with a card to its right. */
export function gridHoles(
  cards: readonly { slug: string; size: CardSize }[],
  viewportWidth: number,
): { columns: number; holes: string[] } {
  const gutter = gridGutter(viewportWidth);
  const room = viewportWidth - gutter * 2;
  const width = Math.min(GRID_MAX_WIDTH, room);
  const columns = gridColumns(width);
  const step = (width - GRID_GAP * (columns - 1)) / columns + GRID_GAP;
  const left = gutter + (room - width) / 2;

  const grid: (string | undefined)[][] = [];
  gridLayout(
    cards.map(card => card.size),
    { width: viewportWidth, height: 800 },
  ).rects.forEach((rect, index) => {
    const column = Math.round((rect.x - left) / step);
    const row = Math.round((rect.y - GRID_TOP) / step);
    for (let r = row; r < row + Math.round((rect.height + GRID_GAP) / step); r++) {
      grid[r] ??= [];
      for (let c = column; c < column + Math.round((rect.width + GRID_GAP) / step); c++) grid[r]![c] = cards[index]!.slug;
    }
  });

  const holes = grid.flatMap((row, index) =>
    Array.from({ length: columns }, (_, column) => column)
      .filter(column => !row[column] && (index < grid.length - 1 || row.slice(column + 1).some(Boolean)))
      .map(column => `row ${index + 1}, column ${column + 1} is empty (row holds ${[...new Set(row.filter(Boolean))].join(", ")})`),
  );
  return { columns, holes };
}

/** A grid card, how far through it (0 to 1) a scroll edge falls, and how far above it the edge sits. */
export type GridAnchor = { index: number; through: number; above: number };

/** The highest card still in view when the grid is scrolled to `top`. */
export function gridAnchor(rects: readonly Rect[], top: number): GridAnchor | null {
  let index = -1;
  rects.forEach((rect, i) => {
    if (rect.y + rect.height > top && (index < 0 || rect.y < rects[index]!.y)) index = i;
  });
  const rect = rects[index];
  if (!rect) return null;
  return {
    index,
    through: Math.min(1, Math.max(0, (top - rect.y) / Math.max(rect.height, 1))),
    // The scroll edge can sit above the card too, as it does above the first row at the top of the grid.
    above: Math.max(0, rect.y - top),
  };
}

/** The scroll that puts an anchored card back at the top, after the grid is laid out again. */
export function anchoredScrollTop(rects: readonly Rect[], anchor: GridAnchor): number | null {
  const rect = rects[anchor.index];
  return rect ? Math.max(0, rect.y + anchor.through * rect.height - anchor.above) : null;
}

/** The full-page card, in viewport coordinates. It may run under the status bar, never under a side notch. */
export function pageFrame(viewport: Size, insets: Insets = NO_INSETS): Rect {
  return {
    x: PAGE_INSET + insets.left,
    y: PAGE_INSET,
    width: Math.max(0, viewport.width - PAGE_INSET * 2 - insets.left - insets.right),
    height: Math.max(0, viewport.height - PAGE_INSET * 2),
  };
}

/** A phone page's margin from the screen's sides and top: half a desktop's, so the preview gets the room. */
export const PHONE_PAGE_INSET = 8;

/**
 * The full-page card on a phone, whose document scrolls. `toolbar` is how far
 * the screen runs on below the small viewport, under the browser's toolbar; the
 * card reaches down there too, so Safari's glass lies over the card's own
 * surface rather than an empty strip of canvas.
 */
export function phonePageFrame(viewport: Size, insets: Insets, toolbar: number): Rect {
  return {
    x: PHONE_PAGE_INSET + insets.left,
    y: PHONE_PAGE_INSET,
    width: Math.max(0, viewport.width - PHONE_PAGE_INSET * 2 - insets.left - insets.right),
    height: Math.max(0, viewport.height + toolbar - PHONE_PAGE_INSET * 2),
  };
}

/** Below the large viewport, Safari on an iPhone draws the page on under its toolbar to the foot of the screen: 58pt, measured on iOS 26. */
export const SAFARI_TOOLBAR_FOOT = 58;

/**
 * How far below the small viewport's bottom the screen still shows the page,
 * under the browser's toolbar: Safari on an iPhone, upright, draws it on to the
 * screen's foot, whatever its toolbar is doing. Elsewhere the viewport ends
 * at the screen's foot or at an opaque bar, and this is 0.
 */
export function toolbarRoom(viewport: { small: number; large: number }, screenHeight: number, iPhoneSafari: boolean): number {
  if (!iPhoneSafari || screenHeight - viewport.large < SAFARI_TOOLBAR_FOOT) return 0;
  // Whole points, so pages step on whole pixels and snap there.
  return Math.round(viewport.large + SAFARI_TOOLBAR_FOOT - viewport.small);
}

/** How far a page beside the reader's travels toward its place before it has fully faded in. */
export const BESIDE_FADE_PX = 16;

/**
 * How much of a page in the column shows, from 0 to 1, with the column scrolled
 * to `scrollTop`. The pages beside a resting page sit under Safari's toolbars,
 * which must show the canvas through their glass, so they show only once the
 * column moves toward them, fading in over the first `BESIDE_FADE_PX`.
 */
export function pageShown(index: number, scrollTop: number, pageStep: number): number {
  const fromRest = Math.abs(index * pageStep - scrollTop);
  return Math.min(1, Math.max(0, (pageStep - fromRest) / BESIDE_FADE_PX));
}

export function offsetRect(rect: Rect, dy: number): Rect {
  return { ...rect, y: rect.y + dy };
}

/** Scroll that brings `rect` to the middle of the viewport, within the content. */
export function centeredScrollTop(rect: Rect, viewport: Size, contentHeight: number): number {
  const max = Math.max(0, contentHeight - viewport.height);
  const target = rect.y + rect.height / 2 - viewport.height / 2;
  return Math.min(max, Math.max(0, target));
}

export function gridPose(rect: Rect): CardPose {
  return { rect, x: 0, y: 0, scale: 1, radius: GRID_RADIUS, chrome: 0 };
}

export function pagePose(rect: Rect): CardPose {
  return { rect, x: 0, y: 0, scale: 1, radius: PAGE_RADIUS, chrome: 1 };
}

/**
 * A grid tile as seen by a camera zoomed in on `focus` until it covers
 * `frame`. Neighbors scale up with it and land past the viewport edge, so
 * zooming back out reads as the grid flying in from outside the page.
 */
export function cameraPose(rect: Rect, focus: Rect, frame: Rect): CardPose {
  const zoom = Math.max(frame.width / focus.width, frame.height / focus.height);
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const focusX = focus.x + focus.width / 2;
  const focusY = focus.y + focus.height / 2;
  const frameX = frame.x + frame.width / 2;
  const frameY = frame.y + frame.height / 2;
  return {
    rect,
    x: frameX + (centerX - focusX) * zoom - centerX,
    y: frameY + (centerY - focusY) * zoom - centerY,
    scale: Math.min(zoom, CAMERA_MAX_SCALE),
    radius: GRID_RADIUS,
    chrome: 0,
  };
}
