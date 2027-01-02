import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { borrowCaption, type CaptionLoan, type Unfinished } from "../bar/captionLoan";
import { morphFrame, type MorphEnds } from "../bar/morph";
import { clearMorph, drawMorph, insetSurface, shapeOf, type MorphSurface } from "../bar/surface";
import { useMotionRender } from "../motion/hooks";
import { animate, MotionValue } from "../motion/motionValue";
import { SPRING } from "../motion/transitions";

/** Where the sheet rises from the bottom edge. Keep in step with CodeSheet.module.css. */
const FROM_BOTTOM = "(max-width: 719px), (pointer: coarse) and (max-height: 500px)";
/** The bar's paint as the sheet starts, which its stylesheet mixes toward its own by --morph-paint. */
const FROM_FILL = "--morph-from-fill";
const FROM_EDGE = "--morph-from-edge";

/** From a caption bar to the sheet over it, measured now. */
function endsOf(bar: HTMLElement, sheet: HTMLElement): MorphEnds {
  const to = shapeOf(sheet);
  return { from: shapeOf(bar), to, within: to };
}

/**
 * The sheet out of a caption bar: the lent bar, the morph's ends, the layout viewport's width they were measured at,
 * which a pinch leaves alone, and the watch on that width.
 */
type Held = {
  loan: CaptionLoan;
  ends: MorphEnds;
  width: number;
  turned: AbortController;
  /** The sheet has closed with the rest of its shrink still to run, over a page that takes presses again. */
  live: boolean;
  /** A card's flight took the bar while the sheet was still open, as Back does, so the sheet shrinks to where the bar was. */
  taken: boolean;
};

/** Opens and closes the code sheet: `show` and `hide` stand in for `showModal` and `close`, and `closed` follows any close. */
type SheetMorph = {
  /** Opens the sheet, growing it out of `bar` where it rises from the bottom edge and motion is welcome. */
  show(bar: HTMLElement | null): void;
  /** Closes the sheet, shrinking it back into its bar if it grew out of one. The bar's own controls work as soon as they come into view, not once it settles. */
  hide(): void;
  /** The sheet has closed, by `hide` or by the browser: the bar goes back to its card, once any shrink has run. */
  closed(): void;
};

/**
 * The code sheet's side of the bottom bar: the morph from a card's caption to
 * its code and back (see ../bar/morph.ts), on the sheet's own spring. It is
 * drawn the way the search dock becomes the caption: the sheet is only the box
 * the morph is measured in, and `bar`, inside it, is the bar throughout. It
 * starts in the caption bar's shape and paint, with its words in `caption`,
 * rests on its bottom edge, and its `content` comes up as it opens.
 */
export function useCaptionMorph(
  sheetRef: RefObject<HTMLDialogElement | null>,
  barRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  captionRef: RefObject<HTMLElement | null>,
): SheetMorph {
  const [progress] = useState(() => new MotionValue(1));
  const held = useRef<Held | null>(null);

  const { morph, draw } = useMemo(() => {
    /** The bar in the morph's shape, its paint turning, the arriving content on `content`, and the leaving on `caption`. */
    const surface = (): MorphSurface | null => {
      const bar = barRef.current;
      const content = contentRef.current;
      const caption = captionRef.current;
      return bar && content && caption ? insetSurface(bar, { out: caption, in: content, paint: bar, progress: bar }) : null;
    };

    const draw = () => {
      const sheet = sheetRef.current;
      const drawn = surface();
      const now = held.current;
      if (!sheet || !drawn || !now) return;
      if (sheet.open && sheet.hasAttribute("data-shutting") && morphFrame(progress.get()).in === 0) {
        // The code is gone and the caption is coming up, so the page takes presses again. The bar answers before the
        // sheet closes, for focus to return to its Code button.
        now.live = true;
        now.loan.answer(true);
        sheet.close();
        // Still drawn, its own buttons would take the Tab key.
        sheet.inert = true;
      }
      // The page may scroll again, and takes the bar with it.
      if (now.live && !now.taken) now.ends = endsOf(now.loan.bar, sheet);
      drawMorph(drawn, now.ends, progress.get());
    };

    /** Takes the sheet off the screen, the bar back to its card. */
    const letGo = () => {
      const sheet = sheetRef.current;
      held.current?.turned.abort();
      held.current?.loan.giveBack();
      held.current = null;
      captionRef.current?.replaceChildren();
      const drawn = surface();
      if (drawn) clearMorph(drawn);
      if (!sheet) return;
      for (const property of ["bottom", "max-height", FROM_FILL, FROM_EDGE]) sheet.style.removeProperty(property);
      sheet.removeAttribute("data-shutting");
      sheet.inert = false;
    };

    const release = () => {
      // Stopped, a shrink cut short cannot finish later and close the sheet when it next opens.
      progress.stop();
      letGo();
    };

    /** A card's flight takes the bar. Once the page is live the flight draws the rest of the shrink too, as `progress` runs on. */
    const leave = (): Unfinished | null => {
      const now = held.current;
      const sheet = sheetRef.current;
      if (!now || !sheet) return null;
      if (!now.live) {
        now.taken = true;
        return null;
      }
      const { from, to } = endsOf(now.loan.bar, sheet);
      letGo();
      return { progress, reach: { top: to.top - from.top, right: to.right - from.right, bottom: to.bottom - from.bottom, left: to.left - from.left } };
    };

    /** The bar and the sheet were measured at this width: turned to another, the sheet stays open as itself, and a shrink under way closes it at once. */
    const leaveMorph = () => {
      if (held.current?.width === document.documentElement.clientWidth) return;
      const shutting = sheetRef.current?.hasAttribute("data-shutting");
      release();
      if (shutting) sheetRef.current?.close();
    };

    const morph: SheetMorph = {
      show(bar) {
        const sheet = sheetRef.current;
        const caption = captionRef.current;
        if (!sheet || !caption || sheet.open) return;
        if (held.current?.loan.bar === bar && !held.current.taken) {
          // Still on its way back: it grows again from where it is.
          held.current.live = false;
          held.current.loan.answer(false);
          sheet.removeAttribute("data-shutting");
          sheet.inert = false;
          sheet.showModal();
          void animate(progress, 1, SPRING.morphToPage);
          return;
        }
        if (held.current) release();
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
        const loan = borrowCaption(bar, "sheet", leave);
        // On the bar's bottom edge, so the sheet grows straight up out of it.
        const { bottom } = bar.getBoundingClientRect();
        sheet.style.bottom = `${innerHeight - bottom}px`;
        sheet.style.maxHeight = `calc(${bottom}px - var(--space-1) - var(--safe-top))`;
        sheet.style.setProperty(FROM_FILL, loan.paint.fill);
        sheet.style.setProperty(FROM_EDGE, loan.paint.edge);
        sheet.showModal();
        loan.drawInto(caption);
        const turned = new AbortController();
        addEventListener("resize", leaveMorph, { signal: turned.signal });
        held.current = { loan, ends: endsOf(bar, sheet), width: document.documentElement.clientWidth, turned, live: false, taken: false };
        progress.jump(0);
        // Before the sheet's first paint, which would otherwise show it whole for a frame.
        draw();
        void animate(progress, 1, SPRING.morphToPage);
      },
      hide() {
        const sheet = sheetRef.current;
        if (!sheet?.open || sheet.hasAttribute("data-shutting")) return;
        if (!held.current) {
          sheet.close();
          return;
        }
        sheet.setAttribute("data-shutting", "");
        // Safari's toolbars may have come or gone since the sheet opened, and moved the bar under it.
        held.current.ends = endsOf(held.current.loan.bar, sheet);
        const shrinking = held.current;
        // A card leaving midway can stall a frame as its flight starts, which must not skip the rest of the shrink.
        void animate(progress, 0, { ...SPRING.morphToPage, maxStepMs: 40 }).finished.then(() => {
          // Opened again in its last moments, or handed over: starting the next move lands this one.
          if (held.current !== shrinking || !sheet.hasAttribute("data-shutting")) return;
          // The bar is back before the close event, which hands focus to its Code button.
          release();
          sheet.close();
        });
      },
      closed() {
        if (!held.current?.live) release();
      },
    };
    return { morph, draw };
  }, [sheetRef, barRef, contentRef, captionRef, progress]);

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
        if (mounted.current || !held.current) return;
        progress.stop();
        held.current.turned.abort();
        held.current.loan.giveBack();
      });
    };
  }, [progress]);

  return morph;
}
