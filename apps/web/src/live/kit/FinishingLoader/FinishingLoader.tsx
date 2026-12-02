import { useLayoutEffect, useRef, type CSSProperties } from "react";
import { startLoader, type CreateLoaderDraw } from "./loaderLoop";
import styles from "./FinishingLoader.module.css";

type FinishingLoaderProps = {
  createDraw: CreateLoaderDraw;
  size: number;
  color: string;
  doneColor: string;
  label: string;
};

/** A canvas loader the size of `size` that turns while it loads in `color`; pressing it finishes the load, turning to `doneColor`. */
export function FinishingLoader({ createDraw, size, color, doneColor, label }: FinishingLoaderProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const status = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    if (!canvas.current || !button.current || !status.current) return;
    const running = startLoader({ canvas: canvas.current, button: button.current, status: status.current, color, doneColor, createDraw });
    return () => running?.stop();
  }, [color, doneColor, createDraw]);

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
