import { useEffect, useEffectEvent, useState, type RefObject } from "react";
import { watchShowcase } from "./showcase";
import { visibleLoop } from "./visibleLoop";

type Steps = {
  /** Takes the next step, counted from 0, and returns how long to rest after it, in milliseconds. */
  take: (step: number) => number;
  /** Runs when the grid lets go of the element, to leave it as its visitor should find it. */
  end?: () => void;
};

/** Walks a component through its own states while it shows itself off in a grid, and only while it can be seen. */
export function useShowcaseSteps(ref: RefObject<HTMLElement | null>, { take, end }: Steps) {
  const [showing, setShowing] = useState(false);
  const [visible, setVisible] = useState(false);
  const [next, setNext] = useState({ step: 0, wait: 0 });
  const takeStep = useEffectEvent(take);
  const finish = useEffectEvent(() => end?.());

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const sight = visibleLoop(element, () => {}, { initiallyVisible: false, onVisibleChange: setVisible });
    const unwatch = watchShowcase(element, change => {
      setShowing(change && !reduced.matches);
      setNext({ step: 0, wait: 0 });
    });
    return () => {
      unwatch();
      sight.stop();
    };
  }, [ref]);

  useEffect(() => {
    if (showing) return () => finish();
  }, [showing]);

  useEffect(() => {
    if (!showing || !visible) return;
    const timer = setTimeout(() => {
      const wait = takeStep(next.step);
      setNext({ step: next.step + 1, wait });
    }, next.wait);
    return () => clearTimeout(timer);
  }, [showing, visible, next]);
}
