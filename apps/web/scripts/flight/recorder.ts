export type Frame = {
  at: number;
  flying: boolean;
  /** How far the card's box moved since the frame before, in pixels. */
  moved: number;
  layout: [width: number, height: number];
  /** The preview's content, as shares of the card's width and height. */
  sizes: number[];
  detail?: number[];
};

type PreviewDetail = { stage: string; targets: string[] };

export type FlightRecorder = { record: (slug: string, detail?: PreviewDetail) => void; stop: () => Frame[] };

/**
 * Runs in the page, handed over as source, so it uses nothing from outside
 * itself. Each recording owns its frame loop: one left waiting on a frame
 * would add to the next.
 */
export function installFlightRecorder() {
  let current: { frames: Frame[]; end: () => void } | null = null;

  /** Calls `sample` once per painted frame until the returned stop is called. */
  const everyFrame = (sample: () => void) => {
    let active = true;
    let request = 0;
    // A message posted from a frame is handled once that frame has painted, so each sample is what the reader saw.
    const painted = new MessageChannel();
    const next = () => {
      request = requestAnimationFrame(() => painted.port2.postMessage(null));
    };
    painted.port1.onmessage = () => {
      if (!active) return;
      sample();
      // The sample may have stopped the loop.
      if (active) next();
    };
    next();
    return () => {
      active = false;
      cancelAnimationFrame(request);
      painted.port1.close();
      painted.port2.close();
    };
  };

  const record = (slug: string, detail?: PreviewDetail) => {
    current?.end();
    const card = Array.from(document.querySelectorAll("article[data-deck-card]")).find(each => each.getAttribute("data-deck-card") === slug);
    const fit = card?.querySelector<HTMLElement>("[data-deck-fit]");
    const scroller = document.querySelector("[data-layout]");
    if (!card || !fit || !scroller) throw new Error(`No deck card with the slug ${slug} to record.`);
    const watched = Array.from(fit.querySelectorAll("button, input, canvas, svg, a, [role]")).slice(0, 8);
    const stage = detail && fit.querySelector(detail.stage);
    const targets = detail?.targets.map(selector => stage && stage.querySelector(selector));
    if (detail && (!stage || targets?.some(target => !target))) throw new Error(`Preview details for ${slug} are missing.`);
    const frames: Frame[] = [];
    let last = card.getBoundingClientRect();
    const end = everyFrame(() => {
      const box = card.getBoundingClientRect();
      const preview = stage && stage.getBoundingClientRect();
      frames.push({
        at: performance.now(),
        flying: scroller.hasAttribute("data-flying"),
        moved: Math.max(Math.abs(box.x - last.x), Math.abs(box.y - last.y), Math.abs(box.width - last.width), Math.abs(box.height - last.height)),
        layout: [parseFloat(fit.style.width), parseFloat(fit.style.height)],
        sizes: watched.flatMap(element => {
          const { width, height } = element.getBoundingClientRect();
          return [width / box.width, height / box.height];
        }),
        detail: preview ? targets?.flatMap(target => {
          const { x, y, width, height } = target!.getBoundingClientRect();
          return [x - preview.x, y - preview.y, width, height];
        }) : undefined,
      });
      last = box;
    });
    current = { frames, end };
  };

  const stop = () => {
    const recording = current;
    if (!recording) throw new Error("No flight is being recorded.");
    current = null;
    recording.end();
    return recording.frames;
  };

  Object.assign(window, { flightRecorder: { record, stop } satisfies FlightRecorder });
}
