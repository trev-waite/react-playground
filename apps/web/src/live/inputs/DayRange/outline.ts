import { WEEK } from "./dates";

/** Days are square; their corners turn on this share of a side. */
const ROUNDING = 0.38;

type Corner = { x: number; y: number; radius: number };
type Row = { top: number; left: number; right: number };

const round = (value: number) => Math.round(value * 100) / 100;

/** A closed path through `corners`, each rounded by its radius, or by less where its sides are too short for that. */
function rounded(corners: Corner[]): string {
  let path = "";
  corners.forEach(({ x, y, radius }, index) => {
    const from = corners.at(index - 1)!;
    const to = corners[(index + 1) % corners.length]!;
    const before = Math.hypot(from.x - x, from.y - y);
    const after = Math.hypot(to.x - x, to.y - y);
    const r = Math.min(radius, before / 2, after / 2);
    const towards = (point: Corner, length: number) =>
      `${round(x + ((point.x - x) / (length || 1)) * r)} ${round(y + ((point.y - y) / (length || 1)) * r)}`;
    path += `${index ? "L" : "M"}${towards(from, before)}Q${round(x)} ${round(y)} ${towards(to, after)}`;
  });
  return `${path}Z`;
}

/**
 * How two weeks meet, from how many days they share a border for: -1 is two separate shapes, 1 is one shape, and at 0
 * they touch with square corners, so the join forms and parts without a jump.
 */
function join(above: Row, below: Row): number {
  return Math.max(-1, Math.min(1, (below.right - above.left) * 2 - 1));
}

/**
 * The outline of the days from `from` to `to`, counted from the start of a week and free to stop part way through a day,
 * so the shape can grow along a week, off its end, and on into the start of the next. `day` is the size of a day, `y`
 * how far down the first week sits, and `inset` the gap above the first week and below the last.
 */
export function outline(from: number, to: number, day: number, y: number, inset: number): string {
  const rows: Row[] = [];
  for (let week = Math.floor(from / WEEK); week * WEEK < to; week++) {
    const left = Math.max(0, from - week * WEEK);
    const right = Math.min(WEEK, to - week * WEEK);
    if (right > left) rows.push({ top: week * day + y, left, right });
  }

  const radius = day * ROUNDING;
  let path = "";
  let first = 0;
  rows.forEach((row, index) => {
    const next = rows[index + 1];
    if (next && join(row, next) > 0) return;
    path += piece(rows, first, index);
    first = index + 1;
  });
  return path;

  function piece(all: Row[], start: number, end: number): string {
    const head = all[start]!;
    const tail = all[end]!;
    const before = all[start - 1];
    const after = all[end + 1];
    const top = head.top + inset;
    const bottom = tail.top + day - inset;
    const nearAbove = before ? radius * -join(before, head) : radius;
    const nearBelow = after ? radius * -join(tail, after) : radius;
    const corners: Corner[] = [
      { x: head.left * day, y: top, radius },
      { x: head.right * day, y: top, radius: nearAbove },
    ];
    const step = (from: number, to: number, y: number, inner: number) => {
      if (from === to) return;
      corners.push({ x: from * day, y, radius }, { x: to * day, y, radius: inner });
    };
    for (let index = start + 1; index <= end; index++) {
      const above = all[index - 1]!;
      const below = all[index]!;
      step(above.right, below.right, below.top, radius * join(above, below));
    }
    corners.push({ x: tail.right * day, y: bottom, radius }, { x: tail.left * day, y: bottom, radius: nearBelow });
    for (let index = end; index > start; index--) {
      const above = all[index - 1]!;
      const below = all[index]!;
      step(below.left, above.left, below.top, radius * join(above, below));
    }
    return rounded(corners);
  }
}
