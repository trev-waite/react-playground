import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { rollingPlace } from "@/live/kit/RollingNumber/rollingPlace";
import { staggerFrom } from "@/live/kit/RollingNumber/stagger";
import { Stage } from "@/live/kit/Stage/Stage";
import { visibleLoop, type VisibleLoop } from "@/live/kit/visibleLoop";
import { useShowcase } from "@/live/kit/useShowcase";
import { cityClock, DAY, QUARTER, ribbon, snap } from "./time";
import styles from "./TimeFold.module.css";

const CITIES = [
  { name: "New York", timeZone: "America/New_York" },
  { name: "London", timeZone: "Europe/London" },
  { name: "Tokyo", timeZone: "Asia/Tokyo" },
];

type TimeFoldProps = {
  /** Designed for up to three cities in a standard card. */
  cities?: readonly { name: string; timeZone: string }[];
  /** Rounded to the nearest quarter hour. Changes are committed on release. */
  initialTime?: Date;
  onChange?: (instant: Date) => void;
};

/** Rolls a clock's digits to each time it is given: down as time moves on, up as it turns back. */
function rollingClock(clock: HTMLElement) {
  const show = Array.from(clock.children, digit => rollingPlace(digit.firstElementChild as HTMLElement));
  let shown = "";
  return (time: string, later: boolean) => {
    const digits = time.replace(":", "");
    const delays = staggerFrom(shown, digits).toReversed();
    show.forEach((turn, i) => turn(digits[i]!, { falls: later, delay: delays[i]! }));
    shown = digits;
  };
}

function Ribbon({ timeZone, origin }: { timeZone: string; origin: number }) {
  const { labels, strokes } = useMemo(() => ribbon(timeZone, origin), [timeZone, origin]);
  return (
    <div className={styles.track}>
      <div className={styles.tape}>
        <svg viewBox={`0 0 ${DAY * 3} 100`} preserveAspectRatio="none">
          {strokes.map(([stroke, d]) => (
            <path key={stroke} d={d} stroke={stroke} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
        {labels.map(({ x, text }) => <span key={x} style={{ left: `${x / (3 * DAY) * 100}%` }}>{text}</span>)}
      </div>
      <div className={styles.needle} />
    </div>
  );
}

export function TimeFold({ cities = CITIES, initialTime, onChange }: TimeFoldProps) {
  const [origin] = useState(() => Math.round((initialTime?.getTime() ?? Date.now()) / QUARTER) * QUARTER);
  const root = useRef<HTMLDivElement>(null);
  const selected = useRef(0);
  const position = useRef(0);
  const drag = useRef<{ id: number; x: number; start: number; width: number; seek: boolean; moved: boolean } | null>(null);
  const settle = useRef<VisibleLoop | null>(null);
  const rows = useMemo(() => cities.map(city => {
    const read = cityClock(city.timeZone);
    return { ...city, read, ...read(origin) };
  }), [cities, origin]);
  const paint = useRef<(value: number) => void>(() => {});

  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const tapes = Array.from(element.querySelectorAll<HTMLElement>(`.${styles.tape}`));
    const clocks = Array.from(element.querySelectorAll<HTMLElement>(`.${styles.time}`), clock => rollingClock(clock));
    const dates = element.querySelectorAll<HTMLElement>(`.${styles.date}`);
    let last: number | undefined;
    paint.current = value => {
      const transform = `translate3d(${-value / (DAY * 3) * 100}%, 0, 0)`;
      for (const tape of tapes) tape.style.transform = transform;
      const step = snap(value);
      if (last === step) return;
      const later = step > (last ?? step);
      last = step;
      const text = rows.map(({ name, read }, i) => {
        const { date, time } = read(origin + step * QUARTER);
        if (dates[i]!.textContent !== date) dates[i]!.textContent = date;
        clocks[i]!(time, later);
        return `${name} ${date} ${time}`;
      });
      element.setAttribute("aria-valuenow", String(step));
      element.setAttribute("aria-valuetext", text.join(", "));
    };
    paint.current(position.current);
  }, [origin, rows]);

  useLayoutEffect(() => () => settle.current?.stop(), []);

  function move(value: number) {
    position.current = value;
    paint.current(value);
  }

  useShowcase(root, (elapsed, mix) => {
    settle.current?.stop();
    settle.current = null;
    const demo = 30 * Math.sin(elapsed * Math.PI / 6500);
    move(selected.current + (demo - selected.current) * mix);
  });

  function commit(value: number) {
    const next = snap(value);
    settle.current?.stop();
    if (next !== selected.current) {
      selected.current = next;
      onChange?.(new Date(origin + next * QUARTER));
    }
    const start = position.current;
    const element = root.current;
    if (!element || start === next || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      move(next);
      return;
    }
    const duration = Math.min(360, 130 + Math.abs(next - start) * 8);
    const began = performance.now();
    const loop = visibleLoop(element, now => {
      const t = Math.min(1, (now - began) / duration);
      move(next + (start - next) * (1 - t) ** 3);
      if (t < 1) return true;
      loop.stop();
      settle.current = null;
    });
    settle.current = loop;
    loop.wake();
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const held = drag.current;
    if (!held || held.id !== event.pointerId) return;
    drag.current = null;
    if (event.type !== "pointerup") commit(selected.current);
    else if (held.moved) commit(position.current);
    else if (held.seek) {
      const left = event.currentTarget.getBoundingClientRect().left;
      commit(held.start + ((held.x - left) / held.width - 0.5) * DAY);
    } else commit(selected.current);
  }

  return (
    <Stage className={styles.stage} intrinsicHeight="25rem">
      <div
        className={styles.instrument}
        ref={root}
        role="slider"
        tabIndex={0}
        aria-label="Meeting time"
        aria-valuemin={-DAY}
        aria-valuemax={DAY}
        aria-valuenow={0}
        aria-valuetext={rows.map(row => `${row.name} ${row.date} ${row.time}`).join(", ")}
        onPointerDown={event => {
          if (event.button !== 0 || drag.current) return;
          settle.current?.stop();
          const width = event.currentTarget.getBoundingClientRect().width;
          const seek = event.target instanceof Element && !!event.target.closest(`.${styles.track}`);
          drag.current = { id: event.pointerId, x: event.clientX, start: position.current, width, seek, moved: false };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          const held = drag.current;
          if (!held || held.id !== event.pointerId) return;
          const dx = event.clientX - held.x;
          if (!held.moved && Math.abs(dx) < (event.pointerType === "touch" ? 6 : 3)) return;
          held.moved = true;
          move(Math.max(-DAY, Math.min(DAY, held.start - dx / held.width * DAY)));
        }}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
        onKeyDown={event => {
          const by = event.shiftKey ? 4 : 1;
          const keys: Record<string, number> = {
            ArrowLeft: -by, ArrowDown: -by, ArrowRight: by, ArrowUp: by, PageDown: -4, PageUp: 4,
            Home: -DAY - selected.current, End: DAY - selected.current,
          };
          const delta = keys[event.key];
          if (delta === undefined || drag.current) return;
          event.preventDefault();
          commit(selected.current + delta);
        }}
      >
        {rows.map(row => (
          <div key={`${row.name}:${row.timeZone}`} aria-hidden="true">
            <div className={styles.heading}>
              {row.name}<span className={styles.date}>{row.date}</span>
              <span className={styles.time}>
                {row.time.split("").map((digit, i) => digit === ":" ? digit : (
                  <span key={i} className={styles.digit}><span /></span>
                ))}
              </span>
            </div>
            <Ribbon timeZone={row.timeZone} origin={origin} />
          </div>
        ))}
      </div>
    </Stage>
  );
}
