import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import styles from "./AirLab.module.css";

export function icon(path: string) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}
export function Segmented<T extends string>({ label, options, icons, value, onSelect }: { label: string; options: readonly T[]; icons: Record<T, string>; value: T; onSelect: (option: T) => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const [mark, setMark] = useState({ x: 0, width: 0 });
  useLayoutEffect(() => {
    const row = strip.current!;
    function place() {
      const active = row.querySelector<HTMLElement>("[aria-pressed=true]");
      const x = active?.offsetLeft ?? 0,
        width = active?.offsetWidth ?? 0;
      setMark(m => (m.x === x && m.width === width ? m : { x, width }));
    }
    place();
    const watch = new ResizeObserver(place);
    watch.observe(row);
    return () => watch.disconnect();
  }, [value, options]);
  return (
    <div className={`${styles.pill} ${styles.seg}`} role="group" aria-label={label}>
      <div ref={strip} className={styles.strip}>
        {mark.width > 0 && <span className={styles.mark} style={{ width: mark.width, transform: `translateX(${mark.x}px)` }} />}
        {options.map(option => (
          <button type="button" key={option} aria-pressed={option === value} onClick={() => onSelect(option)}>
            {icon(icons[option])}
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}
/**
 * Calls `done` once a slider is left at a value. The browser's own change event also covers screen readers,
 * which press no key. A held key fires it over and over, so this waits for the last.
 */
function whenLeft(slider: HTMLInputElement, done: () => void) {
  let wait: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    clearTimeout(wait);
    wait = setTimeout(done, 200);
  };
  slider.addEventListener("change", settle);
  slider.addEventListener("pointercancel", settle);
  return () => {
    clearTimeout(wait);
    slider.removeEventListener("change", settle);
    slider.removeEventListener("pointercancel", settle);
  };
}
export function Slider({ label, min, max, step, value, shown, unit, onChange, onCommit }: { label: string; min: number; max: number; step: number; value: number; shown?: string; unit: string; onChange: (v: number) => void; onCommit?: () => void }) {
  const text = shown ?? String(value);
  const input = useRef<HTMLInputElement>(null);
  const commit = useEffectEvent(() => onCommit?.());
  useEffect(() => whenLeft(input.current!, () => commit()), []);
  return (
    <label>
      <span className={styles.setting}>
        {label}
        <output>
          {text}
          {unit && <span>{unit}</span>}
        </output>
      </span>
      <input
        ref={input}
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={text + " " + unit}
        style={{ "--amount": (100 * (value - min)) / (max - min) + "%" } as CSSProperties}
        onChange={e => onChange(Number(e.currentTarget.value))}
      />
    </label>
  );
}
