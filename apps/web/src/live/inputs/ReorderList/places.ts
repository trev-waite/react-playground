/** A row starts to give way once the carried one is this close, and has fully moved over this much of a row's height later. */
const GIVES_AT = 0.2;
const GIVES_OVER = 0.6;
/** How far a flick carries a row: the distance its speed would cover in this many seconds. */
const CARRY_SECONDS = 0.2;
/** Past either end of the list a row follows the hand by this share. */
const STRETCH = 0.28;

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/**
 * Where the row at `index` belongs, in rows from the top, while another is carried at `carried`. `index` counts the rows
 * without the carried one. Each row moves aside as the carried one comes past it and back as it returns, never at once.
 */
export function placeBeside(index: number, carried: number): number {
  const passed = clamp((carried - index - GIVES_AT) / GIVES_OVER, 0, 1);
  return index + 1 - passed * passed * (3 - 2 * passed);
}

/** The place a row let go at `at`, moving at `speed` rows a second, slides on to. */
export function landing(at: number, speed: number, count: number): number {
  return Math.round(clamp(at + speed * CARRY_SECONDS, 0, count - 1));
}

/** Holds a carried row back once it leaves the list. */
export function withinReach(at: number, count: number): number {
  const inside = clamp(at, 0, count - 1);
  return inside + (at - inside) * STRETCH;
}

export function move<Item>(items: readonly Item[], from: number, to: number): Item[] {
  const moved = items.filter((_, index) => index !== from);
  moved.splice(to, 0, items[from]!);
  return moved;
}
