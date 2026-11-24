import { useLayoutEffect, useRef } from "react";
import { useGpu } from "@/gpu";
import { Stage } from "@/live/kit/Stage/Stage";
import { QUOTE, CREDIT } from "./layout";
import { runHeat } from "./gpuHeat";
import { startCinder } from "./scene";
import styles from "./CinderText.module.css";

export function CinderText() {
  const interaction = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const heat = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof startCinder>>(undefined);
  const opened = useRef(false);

  useLayoutEffect(() => {
    const target = interaction.current;
    const surface = canvas.current;
    if (!target || !surface) return;
    const running = startCinder(target, surface);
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
      <button
        type="button"
        ref={interaction}
        className={styles.interaction}
        aria-label={`${QUOTE} ${CREDIT}`}
      >
        <canvas ref={canvas} className={styles.canvas} aria-hidden="true" />
        <canvas ref={heat} className={`${styles.canvas} ${styles.heat}`} aria-hidden="true" />
        <span className={styles.frontispiece} role="img" aria-label={`${QUOTE} ${CREDIT}`}>
          <span className={styles.quote}>{QUOTE}</span>
          <span className={styles.credit}>Mikhail Bulgakov, <cite>The Master and Margarita</cite></span>
        </span>
      </button>
    </Stage>
  );
}
