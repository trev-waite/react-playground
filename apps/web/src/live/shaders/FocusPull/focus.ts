export const CAMERA = { tan: 0.5, distance: 2.4 } as const;
export function tiltFor(aspect: number): number {
  return Math.min(0.95, Math.max(0.3, 0.2 + 0.33 * aspect));
}

export const MAX_BLUR_LEVEL = 3;
export const ROWS_PER_LEVEL = 0.09;
export const SCREEN_MARGIN = 0.8;

export type Page = { width: number; height: number; tilt: number; zoom: number; shift: number };

const PAGE_WIDTH = 1.6;

type Vec3 = [number, number, number];

const up = (tilt: number): Vec3 => [0, Math.cos(tilt), Math.sin(tilt)];

export function projectPage(page: Page, aspect: number, u: number, v: number): { x: number; y: number } {
  const [, upY, upZ] = up(page.tilt);
  const along = (0.5 - v) * page.height;
  const point: Vec3 = [(u - 0.5) * page.width, along * upY, CAMERA.distance + along * upZ];
  return {
    x: (page.zoom * point[0]) / (point[2] * CAMERA.tan * aspect),
    y: (page.zoom * point[1]) / (point[2] * CAMERA.tan) + page.shift,
  };
}

export function pageRowAt(page: Page, aspect: number, screenX: number, screenY: number): number | null {
  const [, upY, upZ] = up(page.tilt);
  const x = screenX / page.zoom;
  const y = (screenY - page.shift) / page.zoom;
  const direction: Vec3 = [x * aspect * CAMERA.tan, y * CAMERA.tan, 1];
  const normal: Vec3 = [0, -upZ, upY];
  const denominator = direction[1] * normal[1] + direction[2] * normal[2];
  if (Math.abs(denominator) < 1e-6) return null;
  const t = (CAMERA.distance * normal[2]) / denominator;
  if (t <= 0) return null;
  const along = direction[1] * t * upY + (direction[2] * t - CAMERA.distance) * upZ;
  const u = (direction[0] * t) / page.width + 0.5;
  const v = 0.5 - along / page.height;
  if (u < -0.1 || u > 1.1 || v < -0.1 || v > 1.1) return null;
  return Math.min(1, Math.max(0, v));
}

export type Content = { left: number; right: number; top: number; bottom: number };

const WHOLE_PAGE: Content = { left: 0, right: 1, top: 0, bottom: 1 };

export function fitPage(aspect: number, pageAspect: number, content: Content = WHOLE_PAGE): Page {
  const plain: Page = { width: PAGE_WIDTH, height: PAGE_WIDTH * pageAspect, tilt: tiltFor(aspect), zoom: 1, shift: 0 };
  const { left, right, top: first, bottom: last } = content;
  const corners = [[left, first], [right, first], [left, last], [right, last]].map(([u, v]) => projectPage(plain, aspect, u!, v!));
  const reach = Math.max(...corners.map(corner => Math.abs(corner.x)));
  const top = Math.max(...corners.map(corner => corner.y));
  const bottom = Math.min(...corners.map(corner => corner.y));
  const zoom = Math.min(SCREEN_MARGIN / reach, (2 * SCREEN_MARGIN) / (top - bottom));
  return { ...plain, zoom, shift: (-zoom * (top + bottom)) / 2 };
}

export function blurLevel(rows: number, presence = 1): number {
  const level = Math.abs(rows) / ROWS_PER_LEVEL;
  return Math.min(MAX_BLUR_LEVEL, Math.max(level, (1 - presence) * MAX_BLUR_LEVEL));
}

export function idleFocus(seconds: number): number {
  return 0.5 - 0.36 * Math.cos(seconds * 0.32);
}
