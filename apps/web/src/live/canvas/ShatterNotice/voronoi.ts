export type Point = { x: number; y: number };
export type Size = { width: number; height: number };

export const SHARDS_PER_BREAK = 20;

export function seededRandom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function clipCell(vertices: Point[], site: Point, neighbor: Point): Point[] {
  const dx = neighbor.x - site.x;
  const dy = neighbor.y - site.y;
  const mx = (site.x + neighbor.x) / 2;
  const my = (site.y + neighbor.y) / 2;
  const distance = (p: Point) => (p.x - mx) * dx + (p.y - my) * dy;
  const clipped: Point[] = [];

  for (const [index, current] of vertices.entries()) {
    const previous = vertices[(index + vertices.length - 1) % vertices.length]!;
    const a = distance(previous);
    const b = distance(current);
    if ((a < 0 && b > 0) || (a > 0 && b < 0)) {
      const t = a / (a - b);
      clipped.push({ x: previous.x + (current.x - previous.x) * t, y: previous.y + (current.y - previous.y) * t });
    }
    if (b <= 0) clipped.push(current);
  }

  return clipped;
}

export function fractureCells({ width, height }: Size, impact: Point, seed: number) {
  const random = seededRandom(seed);
  const spread = Math.min(width, height);
  const sites: Point[] = [];
  for (let i = 0; i < SHARDS_PER_BREAK; i++) {
    const angle = i * 2.399963 + random() * 0.5;
    const radius = spread * (0.04 + 0.36 * random());
    const point =
      i < 8
        ? { x: impact.x + Math.cos(angle) * radius, y: impact.y + Math.sin(angle) * radius }
        : { x: width * random(), y: height * random() };
    sites.push({
      x: point.x > 0 && point.x < width ? point.x : impact.x + (width * random() - impact.x) * 0.18,
      y: point.y > 0 && point.y < height ? point.y : impact.y + (height * random() - impact.y) * 0.18,
    });
  }

  const corners = [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
  return sites.map(site => ({
    site,
    vertices: sites.reduce((cell, neighbor) => (neighbor === site ? cell : clipCell(cell, site, neighbor)), corners),
  }));
}

export function fractureEdges(size: Size, impact: Point, seed: number) {
  const edges: { from: Point; to: Point; distance: number }[] = [];
  for (const { vertices } of fractureCells(size, impact, seed)) {
    for (const [i, a] of vertices.entries()) {
      const b = vertices[(i + 1) % vertices.length]!;
      if (a.y - b.y > 0.001 || (Math.abs(a.y - b.y) <= 0.001 && a.x > b.x)) continue;
      if ((a.x === b.x && (a.x === 0 || a.x === size.width)) || (a.y === b.y && (a.y === 0 || a.y === size.height))) continue;
      const da = Math.hypot(a.x - impact.x, a.y - impact.y);
      const db = Math.hypot(b.x - impact.x, b.y - impact.y);
      edges.push({ from: da < db ? a : b, to: da < db ? b : a, distance: Math.min(da, db) });
    }
  }
  return edges;
}
