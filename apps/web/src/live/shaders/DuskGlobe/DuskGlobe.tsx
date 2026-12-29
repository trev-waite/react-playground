import { useId, useLayoutEffect, useRef } from "react";
import { Stage } from "@/live/kit/Stage/Stage";
import { startGlobe } from "./globe";
import styles from "./DuskGlobe.module.css";

export function DuskGlobe() {
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const helpId = useId();
  const opened = useRef(false);
  const scene = useRef<ReturnType<typeof startGlobe>>(undefined);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    if (!root || !surface || !canvas) return;
    const running = startGlobe({ root, surface, canvas });
    scene.current = running;
    if (opened.current) running.open();
    return () => {
      running.stop();
      scene.current = undefined;
    };
  }, []);

  return (
    <Stage
      className={styles.stage}
      onOpen={() => {
        opened.current = true;
        scene.current?.open();
      }}
    >
      <div ref={rootRef} className={styles.root}>
        <button
          ref={surfaceRef}
          type="button"
          className={styles.surface}
          disabled
          aria-label="Glass globe with a dusk sky inside"
          aria-describedby={helpId}
        >
          <span className={styles.still} aria-hidden="true" />
          <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
        </button>
        <span id={helpId} hidden>
          Drag or use the arrow keys to turn it and stir the colors. Press to send warm light up through them.
        </span>
      </div>
    </Stage>
  );
}
