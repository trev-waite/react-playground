import { useEffect, useRef, useState } from "react";
import styles from "./AirLab.module.css";
import { icon } from "./Controls";

type Choice<T extends string> = { value: T; text?: string; hint?: string };
type Props<T extends string> = {
  label: string;
  value: T;
  options: readonly Choice<T>[];
  /** Drawn before the choice, where the choice alone would not say what it is. */
  glyph?: string;
  /** Opens above the button, for one near the bottom edge. */
  up?: boolean;
  /** One more line under the choices, that does something else. */
  extra?: { text: string; hint: string; onSelect: () => void };
  onSelect: (value: T) => void;
};

const chevron = "M8 10l4 4 4-4";

/** One choice of several, folded into a button that shows the current one. */
export function Menu<T extends string>({ label, value, options, glyph, up, extra, onSelect }: Props<T>) {
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const text = options.find(o => o.value === value)?.text ?? value;

  useEffect(() => {
    if (!open) return;
    box.current!.querySelector<HTMLElement>("[aria-checked=true]")?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => !box.current!.contains(e.target as Node) && setOpen(false);
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  }, [open]);

  function close() {
    setOpen(false);
    box.current!.querySelector("button")!.focus({ preventScroll: true });
  }
  function onKeyDown(e: { key: string; preventDefault: () => void; stopPropagation: () => void }) {
    const items = Array.from(box.current!.querySelectorAll<HTMLElement>("[role^=menuitem]"));
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[e.key];
    // The browser then moves on from the button.
    if (e.key === "Tab") return close();
    if (e.key === "Escape") close();
    else if (to !== undefined) items.at(to % items.length)?.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  return (
    <div ref={box} className={styles.menu}>
      <button type="button" className={styles.opener} aria-label={`${label}: ${text}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {glyph && icon(glyph)}
        <span>{text}</span>
        {icon(chevron)}
      </button>
      {open && (
        <div
          role="menu"
          tabIndex={-1}
          aria-label={label}
          className={styles.list}
          data-up={up || undefined}
          onKeyDown={onKeyDown}
          // Safari reports no target when a press lands on a button, so only a real move elsewhere closes it.
          onBlur={e => e.relatedTarget && !box.current!.contains(e.relatedTarget) && setOpen(false)}
        >
          {options.map(o => (
            <button
              type="button"
              key={o.value}
              role="menuitemradio"
              aria-checked={o.value === value}
              onClick={() => {
                close();
                onSelect(o.value);
              }}
            >
              {o.text ?? o.value}
              {o.hint && <small>{o.hint}</small>}
            </button>
          ))}
          {extra && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                extra.onSelect();
              }}
            >
              {extra.text}
              <small>{extra.hint}</small>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
