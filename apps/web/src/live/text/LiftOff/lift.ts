import { PEELED_AT } from "./peel";

export const LIFT_MS = 2100;
export const GONE_MS = 600;
export const RETURN_MS = 1000;
export const PRESS_MS = 420;

export type LetterState = {
  away: number;
  back: number;
  phase: "rest" | "lifting" | "pressing" | "gone" | "returning";
  since: number;
  /** When the last return began, so a letter lifted again mid-return keeps settling as it peels. */
  returned: number;
  delay: number;
  pressed: number;
  direction: [number, number];
};

export function restingLetter(): LetterState {
  return { away: 0, back: 1, phase: "rest", since: 0, returned: 0, delay: 0, pressed: 0, direction: [1, 0] };
}

export function liftLetter(letter: LetterState, now: number, delay: number, direction: [number, number]) {
  if (letter.phase === "lifting" || letter.phase === "gone") return;
  if (letter.phase === "pressing") {
    letter.phase = "lifting";
    letter.since = now - letter.away * LIFT_MS;
    letter.delay = 0;
    return;
  }
  if (letter.phase === "returning") letter.returned = letter.since;
  letter.delay = letter.phase === "returning" ? 0 : delay;
  letter.phase = "lifting";
  letter.since = now;
  letter.away = 0;
  letter.direction = direction;
}

export function pressLetter(letter: LetterState, now: number): boolean {
  if (letter.phase !== "lifting" || letter.away >= PEELED_AT) return false;
  if (now - letter.since < letter.delay) {
    letter.phase = "rest";
    letter.away = 0;
    return true;
  }
  letter.phase = "pressing";
  letter.since = now;
  letter.pressed = letter.away;
  return true;
}

export function advanceLetter(letter: LetterState, now: number): boolean {
  switch (letter.phase) {
    case "rest":
      return false;
    case "lifting": {
      const elapsed = now - letter.since - letter.delay;
      letter.away = Math.min(1, Math.max(0, elapsed / LIFT_MS));
      if (letter.back < 1) letter.back = Math.min(1, (now - letter.returned) / RETURN_MS);
      if (letter.away >= 1) {
        letter.phase = "gone";
        letter.since = now;
      }
      return true;
    }
    case "pressing": {
      const t = Math.min(1, (now - letter.since) / PRESS_MS);
      letter.away = letter.pressed * (1 - t) * (1 - t);
      if (letter.back < 1) letter.back = Math.min(1, (now - letter.returned) / RETURN_MS);
      if (t >= 1) {
        letter.away = 0;
        letter.phase = letter.back < 1 ? "returning" : "rest";
        letter.since = now - letter.back * RETURN_MS;
        return letter.back < 1;
      }
      return true;
    }
    case "gone":
      if (now - letter.since >= GONE_MS) {
        letter.phase = "returning";
        letter.since = now;
        letter.back = 0;
        letter.away = 0;
      }
      return true;
    case "returning":
      letter.back = Math.min(1, (now - letter.since) / RETURN_MS);
      if (letter.back >= 1) {
        letter.phase = "rest";
        letter.back = 1;
        return false;
      }
      return true;
  }
}

export function waveDelays(keys: readonly number[], stepMs: number): number[] {
  const order = keys.map((key, index) => ({ index, key })).toSorted((a, b) => a.key - b.key);
  const delays = Array.from({ length: keys.length }, () => 0);
  order.forEach(({ index }, rank) => {
    delays[index] = rank * stepMs;
  });
  return delays;
}
