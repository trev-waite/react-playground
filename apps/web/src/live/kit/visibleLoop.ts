export type FrameRequest = boolean | number | void;

export type LoopFrame = (now: number, delta: number) => FrameRequest;

export type VisibleLoop = {
  readonly visible: boolean;
  wake(): void;
  sleep(): void;
  stop(): void;
};

export type VisibleLoopOptions = {
  initiallyVisible?: boolean;
  onVisibleChange?: (visible: boolean) => void;
};

export function visibleLoop(target: Element, frame: LoopFrame, options: VisibleLoopOptions = {}): VisibleLoop {
  let visible = options.initiallyVisible ?? true;
  let stopped = false;
  let slept = false;
  let started = false;
  let queued = 0;
  let wait: ReturnType<typeof setTimeout> | undefined;
  let last = 0;
  let running = false;

  const run = (now: number) => {
    queued = 0;
    const delta = Math.max(0, now - last);
    last = now;
    running = true;
    let next: FrameRequest;
    try {
      next = frame(now, delta);
    } finally {
      running = false;
    }
    if (stopped || slept || !visible || queued || wait !== undefined) return;
    if (next === true) queued = requestAnimationFrame(run);
    else if (typeof next === "number" && Number.isFinite(next)) wait = setTimeout(continueAfterWait, Math.max(0, next));
  };

  function continueAfterWait() {
    wait = undefined;
    if (stopped || slept || !visible || queued) return;
    queued = requestAnimationFrame(run);
  }

  function resume() {
    clearTimeout(wait);
    wait = undefined;
    if (stopped || slept || !visible || queued) return;
    if (!running) last = performance.now();
    started = true;
    queued = requestAnimationFrame(run);
  }

  function pause() {
    cancelAnimationFrame(queued);
    queued = 0;
    clearTimeout(wait);
    wait = undefined;
  }

  const observer = new IntersectionObserver(entries => {
    if (stopped) return;
    const next = entries[entries.length - 1]?.isIntersecting ?? true;
    if (next !== visible) {
      visible = next;
      if (!visible) pause();
      options.onVisibleChange?.(visible);
      if (visible) resume();
    } else if (visible && !started) {
      resume();
    }
  });
  observer.observe(target);

  return {
    get visible() {
      return visible;
    },
    wake() {
      slept = false;
      resume();
    },
    sleep() {
      slept = true;
      pause();
    },
    stop() {
      stopped = true;
      pause();
      observer.disconnect();
    },
  };
}
