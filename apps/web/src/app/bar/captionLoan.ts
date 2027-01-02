import type { MotionValue } from "../motion/motionValue";
import type { Edges } from "./morph";
import styles from "./StandIn.module.css";

/**
 * Marks a card's caption bar, the form the bottom bar passes through on its
 * way from search to code. Whatever morphs to or from it finds it by this.
 */
const CAPTION_BAR = "data-caption-bar";
/** Spread onto the element that is a card's caption bar. */
export const CAPTION_BAR_MARK = { [CAPTION_BAR]: "" } as const;
/** Marks the view button at the end of a caption bar, which the search dock brings there itself as a card flies. */
const CAPTION_VIEW = "data-caption-view";
/** Spread onto a caption bar's view button. */
export const CAPTION_VIEW_MARK = { [CAPTION_VIEW]: "" } as const;
/** Set on a caption bar while it is lent, naming its holder; the card's stylesheet hides the bar meanwhile. */
const LENT_TO = "data-lent-to";
/** Set on a lent caption bar whose controls answer: it is still hidden, but takes presses and focus. */
const ANSWERS = "data-answers";

/** What a caption bar takes from its card: its colors, and the page size it lays itself out by. */
const CARD_VARIABLES = ["--card-ink", "--card-on-ink", "--card-ink-muted", "--card-bar", "--card-bar-border", "--page-width", "--page-height"];

/** The surfaces that draw a card's caption bar in its place: the search dock as a card flies, and the code sheet as it grows. */
type CaptionHolder = "dock" | "sheet";

/**
 * A morph back into the caption that had not finished when another holder took
 * the bar: the bar's outline is still `progress` of the way to the form it
 * left, whose edges lie `reach` from the caption's. The new holder draws that
 * on top of its own morph as `progress` runs on to 0, so the bar never jumps.
 */
export type Unfinished = { readonly progress: MotionValue; readonly reach: Edges };

/**
 * A card's caption bar, lent to a surface that is drawing it. While it is
 * out, the card's own bar is hidden, so there is only ever one.
 */
export type CaptionLoan = {
  readonly bar: HTMLElement;
  /** The bar's laid-out size, unrounded and before any flight's scale, so what lands on it lands to the subpixel. */
  readonly size: { width: number; height: number };
  /** The bar's fill made opaque, and its edge, for a surface that starts or ends as the bar. Opaque because a bar may let its card show through, but a surface growing out of it covers what it grows over. */
  readonly paint: { fill: string; edge: string };
  /** What the last holder left for this one to finish, if it was still on its way back to the caption. */
  readonly unfinished: Unfinished | null;
  /** Draws the bar's words into `into` at the bar's size, in its card's colors, to stand in for it. */
  drawInto(into: HTMLElement): void;
  /** Whether the bar's own controls work while the holder draws it. They do not until told. */
  answer(answers: boolean): void;
  /** Hands the bar back to its card, unless it has since been lent to someone else. */
  giveBack(): void;
};

/** The caption bar of `card`. */
export function captionBarOf(card: Element): HTMLElement | null {
  return card.querySelector<HTMLElement>(`:scope > [${CAPTION_BAR}]`);
}

/** The view button on a caption bar, or on what stands in for one. */
export function captionViewOf(bar: Element): HTMLElement | null {
  return bar.querySelector<HTMLElement>(`[${CAPTION_VIEW}]`);
}

/** The caption bar `element` is in, as a control on it is. */
export function captionBarAround(element: Element): HTMLElement | null {
  return element.closest<HTMLElement>(`[${CAPTION_BAR}]`);
}

/** Each lent bar's loan, and how its holder lets go if another takes the bar. */
const loans = new WeakMap<HTMLElement, { loan: CaptionLoan; leave?: () => Unfinished | null }>();

function opaque(color: string): string {
  const channels = /^rgba?\(([^)]*)\)$/.exec(color)?.[1]?.split(/[\s,/]+/);
  return channels && channels.length >= 3 ? `rgb(${channels.slice(0, 3).join(", ")})` : color;
}

/**
 * Lends `bar` to `holder`, taking it over from any earlier holder. `leave` is
 * called if another takes it in turn: a holder that can stop drawing the bar
 * at once does, and returns what it had left to do.
 */
export function borrowCaption(bar: HTMLElement, holder: CaptionHolder, leave?: () => Unfinished | null): CaptionLoan {
  const unfinished = loans.get(bar)?.leave?.() ?? null;
  const card = bar.parentElement!;
  const style = getComputedStyle(bar);
  const loan: CaptionLoan = {
    bar,
    size: { width: Number.parseFloat(style.width), height: Number.parseFloat(style.height) },
    unfinished,
    paint: { fill: opaque(style.backgroundColor), edge: style.borderTopColor },
    drawInto(into) {
      const copy = bar.cloneNode(true) as HTMLElement;
      for (const attribute of ["style", CAPTION_BAR, LENT_TO, ANSWERS]) copy.removeAttribute(attribute);
      // A stand-in is only ever looked at: its controls are the bar's, which is hidden.
      copy.inert = true;
      for (const element of Array.from(copy.querySelectorAll("[id]"))) element.removeAttribute("id");
      const colors = getComputedStyle(card);
      for (const name of CARD_VARIABLES) into.style.setProperty(name, colors.getPropertyValue(name));
      into.style.width = `${loan.size.width}px`;
      into.style.height = `${loan.size.height}px`;
      into.classList.add(styles.standIn!);
      into.replaceChildren(copy);
    },
    answer(answers) {
      if (loans.get(bar)?.loan === loan) bar.toggleAttribute(ANSWERS, answers);
    },
    giveBack() {
      if (loans.get(bar)?.loan !== loan) return;
      loans.delete(bar);
      bar.removeAttribute(LENT_TO);
      bar.removeAttribute(ANSWERS);
    },
  };
  loans.set(bar, { loan, leave });
  bar.setAttribute(LENT_TO, holder);
  bar.removeAttribute(ANSWERS);
  return loan;
}
