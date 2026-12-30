import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { useGpu, type GpuSession } from "@/gpu";
import { SegmentedControl } from "@/live/controls/SegmentedControl/SegmentedControl";
import { blackHole } from "./BlackHole/scene";
import { boxes } from "./boxes";
import { EDGE_COUNT } from "./outline";
import { startBox } from "./startBox";
import styles from "./MeasuredBoxes.module.css";

function FlightLayer({ connect }: { connect: (gpu: GpuSession | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const { status } = useGpu(canvas, {
    label: "Measured Boxes · Starlings",
    start(session) {
      connect(session);
      const lifetime = new AbortController();
      void session.gpu.gpu.lost.then(() => { if (!lifetime.signal.aborted) connect(null); });
      return () => { lifetime.abort(); connect(null); };
    },
  });
  useEffect(() => {
    if (status === "unsupported" || status === "error") connect(null);
  }, [status, connect]);
  return <canvas className={styles.flight} ref={canvas} aria-hidden="true" />;
}

const named = (name: string) => boxes.find(box => box.name === name);

/** Real things in wire boxes with their true size written on them. Dragging or the arrow keys turn a box; a tap sets something off in it. */
export function MeasuredBoxes() {
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const marksRef = useRef<HTMLSpanElement>(null);
  const promptRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  const session = useRef<ReturnType<typeof startBox> | null>(null);
  const [shown, setShown] = useState(boxes[0]);
  const [picked, setPicked] = useState(shown.name);
  const [flight, setFlight] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const gpu = useRef<GpuSession | null | undefined>(undefined);
  const latest = useRef(picked);
  /** The box on screen, or fading in. */
  const arriving = useRef(picked);

  useEffect(() => {
    const root = rootRef.current;
    const surface = surfaceRef.current;
    const canvas = canvasRef.current;
    const marks = marksRef.current;
    const prompt = promptRef.current;
    const status = statusRef.current;
    if (!root || !surface || !canvas || !marks || !prompt || !status) return;
    const started = startBox({ gpu, root, surface, canvas, marks: Array.from(marks.children) as HTMLElement[], prompt, status }, blackHole);
    session.current = started;
    return () => {
      started.stop();
      session.current = null;
    };
  }, []);

  function connect(next: GpuSession | null) {
    const changed = gpu.current !== undefined && gpu.current !== next;
    gpu.current = next;
    setUnavailable(next === null);
    if (changed) session.current?.reconnect();
  }

  function choose(name: string) {
    const box = named(name);
    if (!box) return;
    if (box.look === "dusk") setFlight(true);
    latest.current = name;
    setPicked(name);
    // The last pick wins. If its box cannot download, the picker returns to the one on screen.
    box.load().then(
      scene => {
        if (latest.current !== name) return;
        arriving.current = name;
        session.current?.show(scene, () => setShown(box));
      },
      () => {
        if (latest.current !== name) return;
        latest.current = arriving.current;
        setPicked(arriving.current);
      },
    );
  }

  function prepare(event: SyntheticEvent) {
    const option = event.target instanceof Element ? event.target.closest("label")?.control : null;
    // A failure surfaces again when the box is picked.
    if (option instanceof HTMLInputElement) named(option.value)?.load().catch(() => {});
  }

  const flightMessage = unavailable
    ? "Starlings needs WebGPU. Open it in a current Chrome, Edge or Safari."
    : "Starlings couldn’t render. Try reloading the page.";

  return (
    <div ref={rootRef} className={`${styles.root} ${styles[shown.look]}`}>
      <button ref={surfaceRef} type="button" className={styles.surface} disabled aria-label={shown.label}>
        <span className={styles.loading} aria-hidden="true">Preparing {shown.name}…</span>
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
        {flight && <FlightLayer connect={connect} />}
        <span ref={marksRef} className={styles.marks} aria-hidden="true">
          {Array.from({ length: EDGE_COUNT }, (_, index) => (
            <span key={index} className={styles.mark}>
              {shown.side}
            </span>
          ))}
        </span>
        <span ref={promptRef} className={styles.hint} aria-hidden="true">
          <span className={styles.keys}>Arrow keys to turn · Space to act</span>
          <span className={styles.turn}>Drag to turn</span>
          <span>{shown.hint}</span>
        </span>
      </button>
      <span className={styles.still} role="status">
        {shown.look === "dusk" ? flightMessage : <span />}
      </span>
      <div className={styles.picker} onPointerOver={prepare} onFocus={prepare}>
        <SegmentedControl label="Box" options={boxes.map(box => box.name)} value={picked} onChange={choose} />
      </div>
      <span ref={statusRef} className={styles.status} aria-live="polite" />
    </div>
  );
}
