const STAGGER_MS = 25;

/** The wait before each character of `to` turns, from the last character back. Those that change go one after another, left to right. */
export function staggerFrom(from: string, to: string): number[] {
  const places = Math.max(from.length, to.length);
  const [before, after] = [from.padStart(places), to.padStart(places)];
  const delays: number[] = [];
  let changed = 0;
  for (let index = 0; index < places; index++) {
    delays.unshift(before[index] === after[index] ? 0 : STAGGER_MS * changed++);
  }
  return delays;
}
