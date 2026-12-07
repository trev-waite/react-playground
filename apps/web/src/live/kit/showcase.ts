export type Point = { x: number; y: number };

/**
 * Inside an `inert` ancestor, as a card is in the grid of previews, nobody can touch the element,
 * so it may show itself off. Calls `change` now and whenever that flips.
 */
export function watchShowcase(element: Element, change: (showing: boolean) => void): () => void {
  let showing = element.closest("[inert]") !== null;
  change(showing);
  const observer = new MutationObserver(() => {
    const next = element.closest("[inert]") !== null;
    if (next === showing) return;
    showing = next;
    change(showing);
  });
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["inert"], subtree: true });
  return () => observer.disconnect();
}

/** Where a showing hand is `t` of the way along its path: slow at both ends, so what it carries starts and stops gently. */
export function glide(from: Point, to: Point, t: number): Point {
  const along = (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, t)))) / 2;
  return { x: from.x + (to.x - from.x) * along, y: from.y + (to.y - from.y) * along };
}
