export type OffscreenWork = {
  card: string;
  /** WebGL draws into canvases that had drawn before: a redraw nobody can see. */
  redraws: number;
  /** The longest one of its resize callbacks held the page, in milliseconds. */
  longest: number;
};

export type OffscreenWatch = { start: () => void; stop: () => OffscreenWork[] };

/**
 * Runs in the page before its own scripts, handed over as source, so it uses nothing from outside itself. The deck
 * resizes every card as one flies, and this notes what each card out of sight does about it. A card is judged by where
 * its box is as its callback starts, when the layout is still clean and reading it costs nothing.
 * It sees WebGL draws made in the callback itself, not 2D canvases or a redraw put off to a later frame.
 */
export function installOffscreenWatch() {
  /** Cards this near the screen may catch up before they show. */
  const NEAR = 128;
  const DRAWS = ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced", "drawRangeElements"] as const;
  let work: Map<string, OffscreenWork> | null = null;
  let resizing: OffscreenWork | null = null;
  const drawn = new WeakSet<WebGL2RenderingContext>();
  /** Contexts first drawn in the callback under way: a card's first picture is not a redraw. */
  let first = new Set<WebGL2RenderingContext>();

  const slugOf = (node: Node | undefined) => {
    const card = node instanceof Element ? node.closest("article[data-deck-card]") : null;
    return card && { card, slug: card.getAttribute("data-deck-card") ?? "" };
  };

  const Observer = window.ResizeObserver;
  window.ResizeObserver = class extends Observer {
    constructor(callback: ResizeObserverCallback) {
      super((entries, observer) => {
        const found = work && slugOf(entries[0]?.target);
        const box = found && found.card.getBoundingClientRect();
        if (!work || !found || !box || (box.bottom > -NEAR && box.right > -NEAR && box.top < innerHeight + NEAR && box.left < innerWidth + NEAR)) {
          callback(entries, observer);
          return;
        }
        const own = work.get(found.slug) ?? { card: found.slug, redraws: 0, longest: 0 };
        work.set(found.slug, own);
        resizing = own;
        first = new Set();
        const began = performance.now();
        try {
          callback(entries, observer);
        } finally {
          resizing = null;
          own.longest = Math.max(own.longest, performance.now() - began);
        }
      });
    }
  };

  for (const name of DRAWS) {
    const draw = WebGL2RenderingContext.prototype[name] as (...values: unknown[]) => void;
    Object.assign(WebGL2RenderingContext.prototype, {
      [name](this: WebGL2RenderingContext, ...values: unknown[]) {
        draw.apply(this, values);
        if (!drawn.has(this)) {
          drawn.add(this);
          first.add(this);
        } else if (resizing && !first.has(this) && this.canvas instanceof HTMLCanvasElement && slugOf(this.canvas)?.slug === resizing.card) resizing.redraws++;
      },
    });
  }

  const start = () => {
    work = new Map();
  };

  const stop = () => {
    if (!work) throw new Error("Off-screen work is not being watched.");
    const found = [...work.values()];
    work = null;
    return found;
  };

  Object.assign(window, { offscreenWatch: { start, stop } satisfies OffscreenWatch });
}
