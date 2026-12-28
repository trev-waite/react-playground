import { useEffect, useRef, type ReactNode } from "react";
import { EDGE_COUNT } from "./outline";
import { startBox, type Scene } from "./startBox";
import styles from "./MeasuredBox.module.css";

type MeasuredBoxProps = {
  /** Makes what is in the box; the same function every render. */
  scene: () => Scene;
  /** The box's side, written at the middle of an edge as a drawing gives a length. */
  side: string;
  label: string;
  hint: string;
  /** Sets the box's ground, `color` for its focus ring, and `--mark` for its labels. */
  className: string;
  /** Shown where the browser cannot draw the scene. */
  still: ReactNode;
};

/** Something real in a wire box with its true size written on it. Dragging or the arrow keys turn it; a tap sets something off. */
export function MeasuredBox({ scene, side, label, hint, className, still }: MeasuredBoxProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const marksRef = useRef<HTMLSpanElement>(null);
  const promptRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const root = rootRef.current;
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    const marks = marksRef.current;
    const prompt = promptRef.current;
    const status = statusRef.current;
    if (!root || !surface || !canvas || !marks || !prompt || !status) return;
    return startBox({ root, surface, canvas, marks: Array.from(marks.children) as HTMLElement[], prompt, status }, scene());
  }, [scene]);

  return (
    <div ref={rootRef} className={`${styles.root} ${className}`}>
      <button ref={surfaceRef} type="button" className={styles.surface} disabled aria-label={label}>
        <span className={styles.still} aria-hidden="true">
          {still}
        </span>
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
        <span ref={marksRef} className={styles.marks} aria-hidden="true">
          {Array.from({ length: EDGE_COUNT }, (_, index) => (
            <span key={index} className={styles.mark}>
              {side}
            </span>
          ))}
        </span>
        <span ref={promptRef} className={styles.hint} aria-hidden="true">
          {hint}
        </span>
      </button>
      <span ref={statusRef} className={styles.status} aria-live="polite" />
    </div>
  );
}
