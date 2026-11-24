import { useLayoutEffect, useRef } from "react";
import { Stage } from "@/live/kit/Stage/Stage";
import { detentAngle, MAX_DETENT, scalePoint } from "./detents";
import { bindDial } from "./bindDial";
import styles from "./DetentDial.module.css";

const INITIAL_DETENT = 10;
const TICKS = Array.from({ length: MAX_DETENT + 1 }, (_, index) => detentAngle(index));
const SCALE_LABELS = [0, 5, 10].map(value => ({ value, ...scalePoint(detentAngle(value * 2), 50) }));

export function DetentDial() {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const knob = root.querySelector<HTMLElement>("[role=slider]");
    const rim = root.querySelector<HTMLElement>(`.${styles.knurl}`);
    const index = root.querySelector<HTMLElement>(`.${styles.index}`);
    const readout = root.querySelector<HTMLElement>(`.${styles.value}`);
    const ticks = Array.from(root.querySelectorAll<HTMLElement>(`.${styles.tick}`));
    if (!knob || !rim || !index || !readout) return;
    return bindDial({ knob, rim, index, readout, ticks }, INITIAL_DETENT);
  }, []);

  return (
    <Stage>
      <div ref={ref} className={styles.layout}>
        <div className={styles.instrument}>
          <div className={styles.scale} aria-hidden="true">
            {TICKS.map((angle, index) => (
              <span key={angle} className={styles.mark} style={{ transform: `rotate(${angle}deg)` }}>
                <span className={styles.tick} data-major={index % 2 === 0 || undefined} data-filled={index <= INITIAL_DETENT || undefined} />
              </span>
            ))}
            <div className={styles.numerals}>
              {SCALE_LABELS.map(({ value, x, y }) => (
                <span key={value} className={styles.numeral} style={{ left: `${x}%`, top: `${y}%` }}>{value}</span>
              ))}
            </div>
          </div>
          <div
            className={styles.knob}
            role="slider"
            tabIndex={0}
            aria-label="Volume"
            aria-valuemin={0}
            aria-valuemax={10}
            aria-valuenow={INITIAL_DETENT / 2}
            aria-valuetext={(INITIAL_DETENT / 2).toFixed(1)}
          >
            <div className={styles.knurl} />
            <div className={styles.sheen} />
            <div className={styles.face} />
            <div className={styles.index}><span className={styles.dot} /></div>
          </div>
        </div>
        <div className={styles.readout} aria-hidden="true">
          <span className={styles.value}>{(INITIAL_DETENT / 2).toFixed(1)}</span>
          <span className={styles.label}>Volume</span>
        </div>
      </div>
    </Stage>
  );
}
