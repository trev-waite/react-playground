import { MOTION, prefersReducedMotion } from "@/live/kit/Stage/choreography";
import { followPointer, type PointerPlace } from "@/live/kit/Stage/tone";

const FOLLOW_RATE = 6;
export const LAMP_RISE_MS = MOTION.enterMs * 2;
const RESTING_LAMP: PointerPlace = { x: 0.2, y: 0.3 };

export function idleLamp(seconds: number): PointerPlace {
  return { x: 0.5 + 0.42 * Math.sin(seconds * 0.35 - 1.2), y: 0.42 + 0.2 * Math.sin(seconds * 0.23 + 0.4) };
}

export function presenceAt(elapsedMs: number): number {
  const t = Math.min(1, Math.max(0, elapsedMs / LAMP_RISE_MS));
  return 1 - (1 - t) ** 3;
}

export function approach(current: PointerPlace, target: PointerPlace, seconds: number, rate = FOLLOW_RATE): PointerPlace {
  const keep = Math.exp(-rate * seconds);
  return { x: target.x + (current.x - target.x) * keep, y: target.y + (current.y - target.y) * keep };
}

export type Lamp = {
  wake?: () => void;
  open: () => void;
  sample: (now: number) => { place: PointerPlace; presence: number; settled: boolean };
  stop: () => void;
};

export function createLamp(stage: HTMLElement): Lamp {
  const reduced = prefersReducedMotion();
  let hand: PointerPlace | null = null;
  let place = reduced ? RESTING_LAMP : idleLamp(0);
  let openedAt: number | null = null;
  let last = 0;
  let idleSince = 0;
  const unfollow = followPointer(stage, next => {
    if (hand !== null) idleSince = performance.now();
    hand = next;
    lamp.wake?.();
  });

  const lamp: Lamp = {
    open: () => {
      lamp.wake?.();
      openedAt ??= performance.now();
    },
    sample: now => {
      const seconds = last ? Math.min(0.05, (now - last) / 1000) : 0;
      if (hand) idleSince = now;
      const target = hand ?? (reduced ? place : idleLamp((now - idleSince) / 1000 + 2.4));
      place = reduced ? target : approach(place, target, seconds, hand ? FOLLOW_RATE * 2 : FOLLOW_RATE);
      const presence = openedAt === null ? 0 : reduced ? 1 : presenceAt(now - openedAt);
      const held = hand !== null && Math.hypot(place.x - hand.x, place.y - hand.y) < 1e-6;
      if (held) place = target;
      const settled = reduced || (held && (openedAt === null || presence === 1));
      last = settled ? 0 : now;
      return { place, presence, settled };
    },
    stop: unfollow,
  };
  return lamp;
}
