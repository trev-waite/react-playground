import { useLayoutEffect, useRef } from "react";
import { Stage } from "@/live/kit/Stage/Stage";
import { startRibbon } from "./scene";
import styles from "./SilkRibbon.module.css";

export function SilkRibbon() {
  const ref = useRef<HTMLDivElement>(null);
  const opened = useRef(false);
  const scene = useRef<ReturnType<typeof startRibbon>>(undefined);

  useLayoutEffect(() => {
    const stage = ref.current;
    const canvas = stage?.querySelector("canvas");
    const surface = stage?.querySelector("button");
    if (!stage || !canvas || !surface) return;
    const running = startRibbon({ stage, canvas, surface });
    scene.current = running;
    if (opened.current) running?.open();
    return () => {
      running?.stop();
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
      <div ref={ref} className={styles.air}>
        <canvas className={styles.canvas} aria-hidden="true" />
        <button
          className={styles.surface}
          type="button"
          aria-label="A silk ribbon. Lead it with your pointer or the arrow keys; press to send a twirl down it."
        />
      </div>
    </Stage>
  );
}
