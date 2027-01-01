/** Travel one way that folds the bar, or the other way that opens it: past a resting finger's wobble, well short of a flick. */
export const FOLD_TRAVEL = 24;

/**
 * Whether a bar over scrolled content is folded, as iOS minimizes its own:
 * scrolling down folds it out of the content's way, scrolling up brings it
 * back, and at the top it is always open.
 */
export class ScrollFold {
  folded = false;
  /** Where the reader last turned round, which travel is measured from. Null until the first scroll says where they are. */
  private turn: number | null = null;

  /** The bar is needed now, wherever the content is scrolled to. */
  open() {
    this.folded = false;
    this.turn = null;
  }

  /** The content may have moved while no one was watching: the next scroll says where it is, not how far the reader went. */
  lookAway() {
    this.turn = null;
  }

  /** The content is scrolled to `top`, of `end` at most. Safari scrolls past both ends as it bounces, which is not the reader turning round. */
  scrolled(top: number, end: number): boolean {
    const at = Math.max(0, Math.min(top, end));
    if (this.turn === null) this.turn = at;
    this.turn = this.folded ? Math.max(this.turn, at) : Math.min(this.turn, at);
    const turned = Math.abs(at - this.turn) >= FOLD_TRAVEL;
    if (turned) this.turn = at;
    this.folded = at > 0 && this.folded !== turned;
    return this.folded;
  }
}
