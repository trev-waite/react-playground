import { describe, expect, test } from "bun:test";
import { ARRIVE_TRAVEL_PX, arriveBeside } from "./arriveBeside";

let linearEasing = true;
globalThis.CSS = { supports: () => linearEasing } as unknown as typeof CSS;

function fakeCard() {
  const calls: { keyframes: Keyframe[]; options: KeyframeAnimationOptions; cancelled: boolean }[] = [];
  const card = {
    animate(keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      const call = { keyframes, options, cancelled: false };
      calls.push(call);
      return { cancel: () => (call.cancelled = true) } as unknown as Animation;
    },
  };
  return { card, calls };
}

describe("arriveBeside", () => {
  test("the page above comes down into place and the page below comes up, both fading in", () => {
    const above = fakeCard();
    const below = fakeCard();
    arriveBeside(above.card, below.card, false);
    expect(above.calls[0]!.keyframes).toEqual([
      { opacity: 0, translate: `0 ${-ARRIVE_TRAVEL_PX}px` },
      { opacity: 1, translate: "0 0" },
    ]);
    expect(below.calls[0]!.keyframes).toEqual([
      { opacity: 0, translate: `0 ${ARRIVE_TRAVEL_PX}px` },
      { opacity: 1, translate: "0 0" },
    ]);
    expect(below.calls[0]!.options.duration).toBeGreaterThan(200);
    expect(String(below.calls[0]!.options.easing)).toStartWith("linear(");
  });

  test("a browser without linear() easing still gets the slide", () => {
    const below = fakeCard();
    linearEasing = false;
    arriveBeside(null, below.card, false);
    linearEasing = true;
    expect(below.calls[0]!.options.easing).toBe("ease-out");
  });

  test("reduced motion fades them in without travel", () => {
    const below = fakeCard();
    arriveBeside(null, below.card, true);
    expect(below.calls[0]!.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  test("the first and last pages have no neighbor on one side", () => {
    const below = fakeCard();
    expect(() => arriveBeside(null, below.card, false)).not.toThrow();
    expect(below.calls).toHaveLength(1);
  });

  test("stopping leaves both at their places", () => {
    const above = fakeCard();
    const below = fakeCard();
    arriveBeside(above.card, below.card, false)();
    expect(above.calls[0]!.cancelled).toBe(true);
    expect(below.calls[0]!.cancelled).toBe(true);
  });
});
