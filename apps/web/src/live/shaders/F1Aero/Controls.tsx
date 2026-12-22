import { memo, useLayoutEffect, useRef, useState } from "react";
import styles from "./F1Aero.module.css";

// Typographic minus, no negative zero, and an optional plus.
export function signed(value: number, digits: number, plus = "") {
  const text = Math.abs(value).toFixed(digits);
  return (Number(text) === 0 ? "" : value < 0 ? "−" : plus) + text;
}

export function icon(path: string) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onSelect,
  onAim,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onSelect: (option: T) => void;
  /** The pointer or focus is on an option, so a press is likely next. */
  onAim?: () => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const stripWidth = useRef(0);
  const [mark, setMark] = useState({ x: 0, width: 0 });
  const [fade, setFade] = useState("");
  useLayoutEffect(() => {
    const row = strip.current!;
    function edges() {
      const end = row.scrollWidth - row.clientWidth;
      setFade([row.scrollLeft > 1 && "start", row.scrollLeft < end - 1 && "end"].filter(Boolean).join(" "));
    }
    function place() {
      const active = row.querySelector<HTMLElement>("[aria-pressed=true]");
      const x = active?.offsetLeft ?? 0,
        width = active?.offsetWidth ?? 0;
      setMark(mark => (mark.x === x && mark.width === width ? mark : { x, width }));
      edges();
      return active;
    }
    function reveal(still: boolean) {
      const active = place();
      if (!active) return;
      const before = active.offsetLeft - 32,
        after = active.offsetLeft + active.offsetWidth + 32 - row.clientWidth;
      const left = before < row.scrollLeft ? before : after > row.scrollLeft ? after : row.scrollLeft;
      if (left !== row.scrollLeft) row.scrollTo({ left, behavior: still ? "auto" : "smooth" });
    }
    reveal(stripWidth.current !== row.clientWidth || matchMedia("(prefers-reduced-motion: reduce)").matches);
    stripWidth.current = row.clientWidth;
    const watch = new ResizeObserver(() => {
      if (stripWidth.current === row.clientWidth) place();
      else {
        stripWidth.current = row.clientWidth;
        reveal(true);
      }
    });
    watch.observe(row);
    row.addEventListener("scroll", edges, { passive: true });
    return () => {
      watch.disconnect();
      row.removeEventListener("scroll", edges);
    };
  }, [value, options]);
  return (
    <div className={`${styles.pill} ${styles.seg}`} role="group" aria-label={label} data-fade={fade || undefined}>
      <div ref={strip} className={styles.strip}>
        {mark.width > 0 && (
          <span className={styles.mark} style={{ width: mark.width, transform: `translateX(${mark.x}px)` }} />
        )}
        {options.map(option => (
          <button type="button" key={option} aria-pressed={option === value} onPointerEnter={onAim} onFocus={onAim} onClick={() => onSelect(option)}>
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}

// The site's own sliders: fine ticks that rise toward the value, inked up
// to it, each on a whole pixel so the hairlines stay even. The native range
// input above them keeps keys, touch and labels.
const tickCount = 39;
const ticks = Array.from({ length: tickCount }, (_, i) => i);

const Ticks = memo(function Ticks({ position }: { position: number }) {
  const at = position * (tickCount - 1);
  return (
    <span className={styles.ticks} aria-hidden="true">
      {ticks.map(i => (
        <i
          key={i}
          data-on={i <= at + 0.5 || undefined}
          style={
            {
              "--at": i / (tickCount - 1),
              transform: `scaleY(${0.14 + 0.86 * Math.exp(-((i - at) ** 2) / (2 * 3.2 * 3.2))})`,
            } as React.CSSProperties
          }
        />
      ))}
    </span>
  );
});

// Capturing the pointer would stop Safari's own thumb drag, so listen for
// the release on the window instead.
function scrub(onScrub: (scrubbing: boolean) => void) {
  onScrub(true);
  const held = new AbortController();
  for (const type of ["pointerup", "pointercancel"] as const)
    window.addEventListener(
      type,
      () => {
        held.abort();
        onScrub(false);
      },
      { signal: held.signal },
    );
}

export function Slider({
  label,
  min,
  max,
  step,
  value,
  unit,
  disabled,
  title,
  accent,
  onChange,
  onScrub,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit: string;
  disabled?: boolean;
  title?: string;
  accent?: boolean;
  onChange: (value: number) => void;
  onScrub?: (scrubbing: boolean) => void;
}) {
  const shown = unit === "rpm" ? value.toLocaleString("en-US") : String(value);
  const joined = unit === "%" || !unit;
  return (
    <label title={title} data-accent={accent || undefined}>
      <span className={styles.setting}>
        {label}
        <output>
          {joined ? shown + unit : shown}
          {!joined && <span>{unit}</span>}
        </output>
      </span>
      <span className={styles.rail}>
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          aria-valuetext={joined ? shown + unit : shown + " " + unit}
          onPointerDown={onScrub && (e => e.button === 0 && scrub(onScrub))}
          onChange={e => onChange(Number(e.currentTarget.value))}
        />
        <Ticks position={(value - min) / (max - min)} />
      </span>
    </label>
  );
}
