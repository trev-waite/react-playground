export type Point = { x: number; y: number };

const SHOWCASE = "data-showcase";

/** Inside a `data-showcase` host, as a grid tile is, and not hidden away under an `inert` page above it. */
function onShow(element: Element): boolean {
  const host = element.closest(`[${SHOWCASE}]`);
  return host !== null && host.parentElement?.closest("[inert]") == null;
}

/**
 * A host marks itself `data-showcase` where nobody can use the element, such as a tile in a grid of previews,
 * so the element may show itself off. Calls `change` now and whenever that flips.
 */
export function watchShowcase(element: Element, change: (showing: boolean) => void): () => void {
  let showing = onShow(element);
  change(showing);
  const observer = new MutationObserver(() => {
    const next = onShow(element);
    if (next === showing) return;
    showing = next;
    change(showing);
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: [SHOWCASE, "inert"], subtree: true });
  return () => observer.disconnect();
}

/** Where a showing hand is `t` of the way along its path: slow at both ends, so what it carries starts and stops gently. */
export function glide(from: Point, to: Point, t: number): Point {
  const along = (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, t)))) / 2;
  return { x: from.x + (to.x - from.x) * along, y: from.y + (to.y - from.y) * along };
}
