import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { startLoader, type LoaderDraw } from "./loaderLoop";
import styles from "./FinishingLoader.module.css";

type FinishingLoaderProps = {
  draw: LoaderDraw;
  size: number;
  color: string;
  doneColor: string;
  label: string;
};

/** A canvas loader the size of `size` that turns while it loads in `color`; pressing it finishes the load, turning to `doneColor`. */
export function FinishingLoader({ draw, size, color, doneColor, label }: FinishingLoaderProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    if (!canvas.current || !button.current || !status.current) return;
    const running = startLoader({ canvas: canvas.current, button: button.current, status: status.current, color, doneColor, draw });
    return () => running?.stop();
  }, [color, doneColor, draw]);

  return (
    <button
      ref={button}
      type="button"
      className={styles.loader}
      style={{ "--loader-size": `${size}px`, "--loader-ink": color } as CSSProperties}
      aria-label={`${label}. Press to finish.`}
    >
      <canvas ref={canvas} className={styles.canvas} aria-hidden="true" />
      <span ref={status} className={styles.status} role="status" />
    </button>
  );
}
