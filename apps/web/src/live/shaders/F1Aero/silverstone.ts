import { clamp, mix, smooth } from "./maths";

export const lapLength = 5891;
export const raceLaps = 52;

// Cubic control points estimated from the FIA 2023 Silverstone event circuit map,
// clockwise from the timing line. The picture is north up, so y increases south.
const curves = [
  [330, 586, 371, 533, 388, 517],
  [398, 503, 420, 513, 451, 514],
  [465, 514, 473, 510, 484, 501],
  [499, 489, 511, 478, 526, 466],
  [533, 460, 537, 464, 539, 470],
  [542, 478, 545, 488, 548, 497],
  [551, 506, 558, 507, 562, 499],
  [569, 484, 572, 469, 572, 454],
  [572, 446, 570, 442, 562, 435],
  [523, 401, 443, 332, 416, 310],
  [403, 299, 382, 303, 381, 315],
  [380, 323, 380, 331, 379, 339],
  [377, 361, 338, 356, 347, 329],
  [354, 314, 357, 304, 363, 291],
  [368, 279, 390, 256, 403, 254],
  [430, 248, 517, 238, 545, 236],
  [562, 235, 569, 241, 575, 257],
  [592, 300, 594, 344, 597, 389],
  [598, 403, 602, 410, 610, 421],
  [615, 428, 615, 434, 612, 441],
  [608, 452, 605, 462, 603, 470],
  [600, 483, 602, 490, 614, 501],
  [624, 510, 624, 526, 612, 535],
  [599, 545, 589, 546, 581, 559],
  [570, 577, 516, 686, 494, 729],
  [485, 745, 475, 761, 465, 774],
  [452, 791, 427, 789, 418, 770],
  [403, 735, 379, 722, 349, 684],
  [344, 678, 341, 680, 336, 687],
  [325, 703, 300, 683, 296, 649],
  [295, 641, 297, 636, 309, 618],
] as const;

// Apex, target speed (km/h), side of track and name. Speeds and the
// racing line are estimates, not a recording of a particular lap.
const corners = [
  [438, 293, 1, "Abbey"],
  [651, 305, -1, "Farm"],
  [916, 115, 1, "Village"],
  [1066, 88, -1, "The Loop"],
  [1280, 210, -1, "Aintree"],
  [1984, 151, -1, "Brooklands"],
  [2205, 117, 1, "Luffield"],
  [2510, 237, 1, "Woodcote"],
  [3115, 271, 1, "Copse"],
  [3650, 300, -1, "Maggotts"],
  [3744, 286, 1, "Maggotts"],
  [3910, 242, -1, "Becketts"],
  [4045, 191, 1, "Becketts"],
  [4200, 225, -1, "Chapel"],
  [5070, 215, 1, "Stowe"],
  [5538, 100, -1, "Vale"],
  [5614, 123, 1, "Club"],
  [5812, 186, 1, "Club"],
] as const;
export const circuitPath = "M309 618" + curves.map(c => "C" + c.join(" ")).join("") + "Z";

function centreline() {
  const points = [{ x: 309, y: 618, distance: 0 }];
  for (const [a, b, c, d, e, f] of curves) {
    const { x, y } = points.at(-1)!;
    for (let j = 1; j <= 48; j++) {
      const t = j / 48, u = 1 - t;
      const east = u ** 3 * x + 3 * u * u * t * a + 3 * u * t * t * c + t ** 3 * e;
      const south = u ** 3 * y + 3 * u * u * t * b + 3 * u * t * t * d + t ** 3 * f;
      const prev = points.at(-1)!;
      points.push({ x: east, y: south, distance: prev.distance + Math.hypot(east - prev.x, south - prev.y) });
    }
  }
  const scale = lapLength / points.at(-1)!.distance;
  let index = 1;
  const samples = Array.from({ length: lapLength }, (_, metre) => {
    const at = metre / scale;
    while (points[index]!.distance < at) index++;
    const a = points[index - 1]!, b = points[index]!;
    const t = (at - a.distance) / (b.distance - a.distance);
    return { x: mix(a.x, b.x, t) * scale, y: mix(a.y, b.y, t) * scale, dx: 0, dy: 0, line: 0, bend: 0, limit: 100, straight: false };
  });
  const sample = (i: number) => samples[(i + lapLength) % lapLength]!;
  for (let i = 0; i < lapLength; i++) {
    const a = sample(i - 5), b = sample(i + 5);
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const p = sample(i);
    p.dx = (b.x - a.x) / length;
    p.dy = (b.y - a.y) / length;
    for (const [at, speed, side] of corners) {
      const ahead = (at - i + lapLength) % lapLength;
      const distance = Math.min(ahead, lapLength - ahead);
      if (distance < 105) p.line += side * 5.6 * smooth(1 - distance / 105);
      if (distance < 32) p.limit = Math.min(p.limit, speed / 3.6);
      else if (ahead < 250) p.limit = Math.min(p.limit, Math.sqrt((speed / 3.6) ** 2 + 2 * 27 * (ahead - 32)));
    }
    p.straight = i < 330 || (i > 1330 && i < 1840) || (i > 2580 && i < 3000) || (i > 4260 && i < 4920);
  }
  for (let i = 0; i < lapLength; i++) {
    const a = sample(i - 14), b = sample(i + 14);
    sample(i).bend = (a.dx * b.dy - a.dy * b.dx) / 28;
  }
  return { sample, scale };
}

let track: ReturnType<typeof centreline> | undefined;
export function station(metres: number) {
  track ??= centreline();
  return track.sample(Math.round(metres));
}

export function mapPosition(metres: number) {
  const { x, y } = station(metres);
  const sector = corners.find(([at]) => at + 50 >= metres) ?? corners[0];
  return { x: x / track!.scale, y: y / track!.scale, name: sector[3] };
}

export function steering(metres: number) {
  return clamp(station(metres).bend * 29, -1.25, 1.25);
}
