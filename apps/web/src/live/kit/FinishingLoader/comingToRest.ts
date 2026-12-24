/**
 * Follows a loader's clock at `speed` until it starts to finish, then eases to
 * the place `restFrom` picks ahead of it, and goes on from there on a restart.
 */
export function createComingToRest(speed: number, restFrom: (at: number) => number) {
  let offset = 0;
  let rest: number | undefined;
  let rebased = false;
  let last = 0;
  return (time: number, done: number): { at: number; rest: number | undefined } => {
    let running = time * speed + offset;
    if (done <= 0) {
      rest = undefined;
      rebased = false;
    } else {
      rest ??= restFrom(running);
    }
    if (rest !== undefined && !rebased && (done >= 1 || done < last)) {
      offset += rest - running;
      running = rest;
      rebased = true;
    }
    last = done;
    return { at: rest === undefined ? running : running + (rest - running) * done, rest };
  };
}
