import { describe, expect, test } from "bun:test";
import { outline } from "./outline";

const DAY = 40;
const draw = (from: number, to: number) => outline(from, to, DAY, 0, 0);
const pieces = (path: string) => path.split("Z").filter(Boolean);

/** The area inside a path, from its own points; the two halves of each corner stand in for its curve. */
function area(path: string): number {
  return pieces(path).reduce((total, piece) => {
    const flat: [number, number][] = [];
    for (const [, letter, numbers] of piece.matchAll(/([MLQ])([^MLQ]+)/g)) {
      const values = numbers!.split(" ").map(Number);
      if (letter !== "Q") {
        flat.push([values[0]!, values[1]!]);
        continue;
      }
      const [fromX, fromY] = flat.at(-1)!;
      for (let step = 1; step <= 8; step++) {
        const t = step / 8;
        const mix = (a: number, b: number, c: number) => (1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c;
        flat.push([mix(fromX, values[0]!, values[2]!), mix(fromY, values[1]!, values[3]!)]);
      }
    }
    const twice = flat.reduce((sum, [x, y], index) => {
      const [nextX, nextY] = flat[(index + 1) % flat.length]!;
      return sum + x * nextY - nextX * y;
    }, 0);
    return total + Math.abs(twice / 2);
  }, 0);
}

describe("the shape of a range", () => {
  test("is one piece while its weeks touch, and two once they only meet at a corner", () => {
    expect(pieces(draw(2, 5))).toHaveLength(1);
    expect(pieces(draw(4, 11))).toHaveLength(2);
    expect(pieces(draw(4, 12))).toHaveLength(1);
    expect(pieces(draw(6, 15))).toHaveLength(1);
  });

  test("covers its days, but for its corners", () => {
    for (const [from, to] of [[0, 1], [2, 5], [4, 12], [3, 24]] as const) {
      const days = (to - from) * DAY * DAY;
      expect(area(draw(from, to))).toBeLessThanOrEqual(days + 1);
      expect(area(draw(from, to))).toBeGreaterThan(days - 4 * DAY * DAY * 0.05);
    }
  });

  test("grows without a jump, round the end of a week and into the next", () => {
    let last = area(draw(4, 5));
    for (let to = 5; to <= 20; to += 0.02) {
      const next = area(draw(4, to));
      expect(Math.abs(next - last)).toBeLessThan(DAY * DAY * 0.05);
      last = next;
    }
  });
});
