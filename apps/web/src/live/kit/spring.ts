export type Spring = { at: number; speed: number };

/** Moves `spring` towards `target` as fast as it can without passing it. A higher `pull` arrives sooner. */
export function follow(spring: Spring, target: number, pull: number, seconds: number): void {
  const away = spring.at - target;
  const push = (spring.speed + pull * away) * seconds;
  const fade = Math.exp(-pull * seconds);
  spring.at = target + (away + push) * fade;
  spring.speed = (spring.speed - pull * push) * fade;
}

/** Puts `spring` exactly on `target` once it is too close and too slow for the rest to be seen. True when it is there. */
export function settled(spring: Spring, target: number, within: number): boolean {
  if (Math.abs(spring.at - target) > within || Math.abs(spring.speed) > within * 20) return false;
  spring.at = target;
  spring.speed = 0;
  return true;
}
