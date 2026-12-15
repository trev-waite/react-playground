import { visibleLoop } from "@/live/kit/visibleLoop";

export function clockDigits(root: HTMLElement, clocks: HTMLElement[]) {
  const slots = clocks.flatMap(clock => Array.from(clock.children, (slot, i) => ({
    current: slot.firstElementChild as HTMLElement,
    previous: slot.lastElementChild as HTMLElement,
    index: i < 2 ? i : i + 1,
    target: "",
    progress: 1,
    direction: 1,
    nextDirection: 1,
    speed: 0,
    duration: 0,
  })));

  type Slot = typeof slots[number];

  function rest(slot: Slot) {
    slot.current.removeAttribute("style");
    slot.previous.removeAttribute("style");
    slot.progress = 1;
  }

  function begin(slot: Slot) {
    slot.previous.dataset.digit = slot.current.textContent ?? "";
    slot.current.textContent = slot.target;
    slot.direction = slot.nextDirection;
    slot.progress = 0;
  }

  function draw(slot: Slot) {
    const t = slot.progress;
    const p = t + (1 - slot.speed) * (1 - t) * (1 - (1 - t) ** 3);
    const blur = slot.speed * (.035 + .055 * Math.sin(Math.PI * t));
    for (const node of [slot.current, slot.previous]) {
      const offset = node === slot.current ? p - 1 : p;
      node.style.transform = `translateY(${offset * 94 * slot.direction}%) rotateX(${-offset * 54 * slot.direction}deg)`;
      node.style.opacity = String(1 - Math.abs(offset) ** 1.6);
      node.style.filter = blur > .003 ? `blur(${blur * Math.min(1, Math.abs(offset) * 4)}em)` : "";
    }
  }

  const loop = visibleLoop(root, (_, delta) => {
    let running = false;
    for (const slot of slots) {
      if (slot.progress === 1) continue;
      slot.progress += Math.min(delta, 50) / slot.duration;
      if (slot.progress >= 1) {
        if (slot.current.textContent === slot.target) {
          rest(slot);
          continue;
        }
        const over = slot.progress - 1;
        begin(slot);
        slot.progress = over;
      }
      draw(slot);
      running = true;
    }
    return running;
  });

  return {
    update(row: number, time: string, direction: number, interval: number) {
      const speed = Math.max(0, 1 - interval / 165);
      for (let i = 4 * row; i < 4 * row + 4; i++) {
        const slot = slots[i]!;
        const digit = time[slot.index]!;
        if (!direction) {
          slot.target = digit;
          slot.current.textContent = digit;
          rest(slot);
          continue;
        }
        if (slot.target === digit) continue;
        slot.target = digit;
        slot.speed = speed;
        slot.duration = 64 + (1 - speed) ** 2 * 246;
        slot.nextDirection = Math.sign(direction);
        // Keep only the newest destination. Never swap the glyph mid-roll.
        if (slot.progress === 1) {
          begin(slot);
          draw(slot);
          loop.wake();
        }
      }
    },
    stop: loop.stop,
  };
}
