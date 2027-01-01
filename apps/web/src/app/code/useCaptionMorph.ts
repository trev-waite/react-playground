import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { borrowCaption, type CaptionLoan } from "../bar/captionLoan";
import type { MorphEnds } from "../bar/morph";
import { clearMorph, clipSurface, drawMorph, shapeOf, type MorphSurface } from "../bar/surface";
import { useMotionRender } from "../motion/hooks";
import { animate, MotionValue } from "../motion/motionValue";
import { SPRING } from "../motion/transitions";

/** Where the sheet rises from the bottom edge. Keep in step with CodeSheet.module.css. */
const FROM_BOTTOM = "(max-width: 719px), (pointer: coarse) and (max-height: 500px)";
/** The bar's paint as the sheet starts, which its stylesheet mixes toward its own by --morph-paint. */
const FROM_FILL = "--morph-from-fill";
const FROM_EDGE = "--morph-from-edge";

/** Opens and closes the code sheet: `show` and `hide` stand in for `showModal` and `close`, and `closed` follows any close. */
type SheetMorph = {
  /** Opens the sheet, growing it out of `bar` where it rises from the bottom edge and motion is welcome. */
  show(bar: HTMLElement | null): void;
  /** Closes the sheet, shrinking it back into its bar first if it grew out of one. */
  hide(): void;
  /** The sheet has closed, by `hide` or by the browser: the bar goes back to its card. */
  closed(): void;
};

/**
 * The code sheet's side of the bottom bar: the morph from a card's caption to
 * its code and back (see ../bar/morph.ts), on the sheet's own spring. The
 * sheet is the bar throughout. It starts in the bar's shape and paint, with the
 * bar's words in `caption`, rests on the bar's bottom edge, and its `content`
 * comes up as it opens, the way the search dock becomes the caption.
 */
export function useCaptionMorph(
  sheetRef: RefObject<HTMLDialogElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  captionRef: RefObject<HTMLElement | null>,
): SheetMorph {
  const [progress] = useState(() => new MotionValue(1));
  /** The lent bar, the morph's ends, the layout viewport's width they were measured at, which a pinch leaves alone, and the watch on that width. */
  const held = useRef<{ loan: CaptionLoan; ends: MorphEnds; width: number; turned: AbortController; grown: boolean } | null>(null);

  const { morph, draw } = useMemo(() => {
    /** The sheet clipped to the morph's shape, its paint turning, the arriving content on `content`, and the leaving on `caption`. */
    const surface = (): MorphSurface | null => {
      const sheet = sheetRef.current;
      const content = contentRef.current;
      const caption = captionRef.current;
      return sheet && content && caption ? clipSurface(sheet, { out: caption, in: content, paint: sheet, progress: sheet }) : null;
    };

    const draw = () => {
      const drawn = surface();
      // Grown, the sheet is itself until it shrinks: a redraw after a render must not clip it again.
      if (drawn && held.current && !held.current.grown) drawMorph(drawn, held.current.ends, progress.get());
    };

    const release = () => {
      const sheet = sheetRef.current;
      // Stopped, a shrink cut short cannot finish later and close the sheet when it next opens.
      progress.stop();
      held.current?.turned.abort();
      held.current?.loan.giveBack();
      held.current = null;
      captionRef.current?.replaceChildren();
      const drawn = surface();
      if (drawn) clearMorph(drawn);
      if (!sheet) return;
      for (const property of ["bottom", "max-height", FROM_FILL, FROM_EDGE]) sheet.style.removeProperty(property);
      sheet.removeAttribute("data-shutting");
      sheet.removeAttribute("data-grown");
    };

    /** The bar and the sheet were measured at this width: turned to another, the sheet stays open as itself, and a shrink under way closes it at once. */
    const leaveMorph = () => {
      if (held.current?.width === document.documentElement.clientWidth) return;
      const shutting = sheetRef.current?.hasAttribute("data-shutting");
      release();
      if (shutting) sheetRef.current?.close();
      else sheetRef.current?.setAttribute("data-grown", "");
    };

    const morph: SheetMorph = {
      show(bar) {
        const sheet = sheetRef.current;
        const caption = captionRef.current;
        if (!sheet || !caption || sheet.open) return;
        const grows =
          bar !== null &&
          bar.getClientRects().length > 0 &&
          matchMedia(FROM_BOTTOM).matches &&
          !matchMedia("(prefers-reduced-motion: reduce)").matches;
        sheet.toggleAttribute("data-grows", grows);
        if (!grows) {
          sheet.showModal();
          return;
        }
        const loan = borrowCaption(bar, "sheet");
        // On the bar's bottom edge, so the sheet grows straight up out of it.
        const { bottom } = bar.getBoundingClientRect();
        sheet.style.bottom = `${innerHeight - bottom}px`;
        sheet.style.maxHeight = `calc(${bottom}px - var(--space-1) - var(--safe-top))`;
        sheet.style.setProperty(FROM_FILL, loan.paint.fill);
        sheet.style.setProperty(FROM_EDGE, loan.paint.edge);
        sheet.showModal();
        const to = shapeOf(sheet);
        const from = shapeOf(bar);
        loan.drawInto(caption);
        caption.style.left = `${from.left - to.left - sheet.clientLeft}px`;
        caption.style.top = `${from.top - to.top - sheet.clientTop}px`;
        const turned = new AbortController();
        addEventListener("resize", leaveMorph, { signal: turned.signal });
        held.current = { loan, ends: { from, to, within: to }, width: document.documentElement.clientWidth, turned, grown: false };
        progress.jump(0);
        // Before the sheet's first paint, which would otherwise show it whole for a frame.
        draw();
        // Grown, the sheet is just itself, with no clip to keep while its code scrolls; a shrink clips it again.
        void animate(progress, 1, SPRING.morphToPage).finished.then(() => {
          // A close after a stalled frame lands this growth first, with the shrink already begun.
          if (!held.current || sheet.hasAttribute("data-shutting")) return;
          held.current.grown = true;
          surface()?.rest();
          sheet.setAttribute("data-grown", "");
        });
      },
      hide() {
        const sheet = sheetRef.current;
        if (!sheet?.open || sheet.hasAttribute("data-shutting")) return;
        if (!held.current) {
          sheet.close();
          return;
        }
        sheet.setAttribute("data-shutting", "");
        sheet.removeAttribute("data-grown");
        held.current.grown = false;
        void animate(progress, 0, SPRING.morphToPage).finished.then(() => {
          // The bar is back before the close event, which hands focus to its Code button.
          release();
          sheet.close();
        });
      },
      closed: release,
    };
    return { morph, draw };
  }, [sheetRef, contentRef, captionRef, progress]);

  useMotionRender(
    useMemo(() => [progress], [progress]),
    draw,
  );

  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Strict Mode runs this cleanup and mounts again at once, the sheet still open and growing: only a real unmount lets go.
      queueMicrotask(() => {
        if (mounted.current) return;
        progress.stop();
        held.current?.turned.abort();
        held.current?.loan.giveBack();
      });
    };
  }, [progress]);

  return morph;
}
