type Place = { x: number; y: number };

export type Pad = {
  /** Where the lamp is, from the button's middle and in its units. */
  lamp: Place;
  /** Where the lamp is heading; null sends it back to its resting place. */
  aim: Place | null;
  /** 0 up, 1 all the way down. It springs a little past 0 on the way up. */
  press: number;
  speed: number;
  held: boolean;
  /** A tap shorter than the way down still goes down before it comes up. */
  landed: boolean;
};

const HOME: Place = { x: -26, y: -46 };
const LAMP_PULL = 11;
const DOWN = { pace: 60, damping: 1 } as const;
const UP = { pace: 26, damping: 0.5 } as const;
const LANDED_AT = 0.85;
const STEP = 1 / 240;
/** A frame this late is played as if it were on time, so a stall never throws the spring. */
const LONGEST = 1 / 30;

export function restingPad(): Pad {
  return { lamp: { ...HOME }, aim: null, press: 0, speed: 0, held: false, landed: true };
}

export function pressAt(pad: Pad): void {
  pad.held = true;
  pad.landed = false;
}

function targetOf(pad: Pad): number {
  return pad.held || !pad.landed ? 1 : 0;
}

export function atRest(pad: Pad): boolean {
  const aim = pad.aim ?? HOME;
  return pad.lamp.x === aim.x && pad.lamp.y === aim.y && pad.press === targetOf(pad) && pad.speed === 0;
}

/** Moves the lamp and the press on by `seconds`; Infinity puts both where they are going. */
export function moveTowards(pad: Pad, seconds: number): void {
  const aim = pad.aim ?? HOME;
  if (seconds === Infinity) {
    pad.lamp = { ...aim };
    pad.landed = true;
    pad.press = targetOf(pad);
    pad.speed = 0;
    return;
  }
  const left = Math.min(seconds, LONGEST);
  const share = 1 - Math.exp(-left * LAMP_PULL);
  pad.lamp.x += (aim.x - pad.lamp.x) * share;
  pad.lamp.y += (aim.y - pad.lamp.y) * share;
  if (Math.hypot(aim.x - pad.lamp.x, aim.y - pad.lamp.y) < 0.1) pad.lamp = { ...aim };

  const steps = Math.max(1, Math.round(left / STEP));
  for (let i = 0; i < steps; i++) {
    const target = targetOf(pad);
    const { pace, damping } = target ? DOWN : UP;
    pad.speed += (pace * pace * (target - pad.press) - 2 * damping * pace * pad.speed) * (left / steps);
    pad.press += pad.speed * (left / steps);
    if (pad.press > LANDED_AT) pad.landed = true;
  }
  const target = targetOf(pad);
  if (Math.abs(target - pad.press) < 0.002 && Math.abs(pad.speed) < 0.02) {
    pad.press = target;
    pad.speed = 0;
  }
}
