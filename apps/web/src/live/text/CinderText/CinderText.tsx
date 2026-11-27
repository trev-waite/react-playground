import { useId, useLayoutEffect, useRef } from "react";
import { useGpu } from "@/gpu";
import { Stage } from "@/live/kit/Stage/Stage";
import { QUOTE, CREDIT } from "./layout";
import { runHeat } from "./gpuHeat";
import { startCinder } from "./scene";
import styles from "./CinderText.module.css";

export function CinderText() {
  const action = useId();
  const interaction = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const heat = useRef<HTMLCanvasElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const credit = useRef<HTMLSpanElement>(null);
  const scene = useRef<ReturnType<typeof startCinder>>(undefined);
  const opened = useRef(false);

  useLayoutEffect(() => {
    const target = interaction.current;
    const surface = canvas.current;
    const caption = credit.current;
    const announcement = status.current;
    if (!target || !surface || !caption || !announcement) return;
    const running = startCinder(target, surface, caption, announcement);
    scene.current = running;
    if (opened.current) running?.open();
    return () => {
      running?.stop();
      scene.current = undefined;
    };
  }, []);

  useGpu(heat, {
    label: "Cinder Text",
    start: session => runHeat(session, renderer => scene.current?.setHeat(renderer)),
  });

  return (
    <Stage className={styles.stage} onOpen={() => {
      opened.current = true;
      scene.current?.open();
    }}>
      <span ref={status} className={styles.status} role="status" />
      <span id={action} hidden>Ignites the next letter or restores the quote.</span>
      <button
        type="button"
        ref={interaction}
        className={styles.interaction}
        aria-label={`${QUOTE} ${CREDIT}`}
        aria-describedby={action}
      >
        <span className={styles.art}>
          <canvas ref={canvas} className={styles.canvas} aria-hidden="true" />
          <canvas ref={heat} className={`${styles.canvas} ${styles.heat}`} aria-hidden="true" />
          <span className={styles.frontispiece}>
            <span className={styles.quote}>{QUOTE}</span>
            <span ref={credit} className={styles.credit}>Mikhail Bulgakov, <cite>The Master and Margarita</cite></span>
          </span>
        </span>
      </button>
    </Stage>
  );
}
