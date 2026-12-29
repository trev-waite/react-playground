import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useGpu, type GpuSession } from "@/gpu";
import { Stage } from "@/live/kit/Stage/Stage";
import { startGlobe, type Globe, type LookName } from "./globe";
import { startLiquid } from "./liquidLook";
import type { LookHost } from "./look";
import styles from "./DuskGlobe.module.css";

/** As long as the cloud takes to fade, and a little more. */
const FADE_MS = 600;

type LookProps = { globe: RefObject<Globe | null>; onFail: (why: string) => void };

function LiquidCanvas({ globe, onFail }: LookProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fail = useEffectEvent(onFail);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    return startLiquid(canvas, {
      ready: look => globe.current?.fill("liquid", look),
      redraw: () => globe.current?.redraw(),
      failed: () => fail("This needs WebGL"),
    });
  }, [globe]);

  return <canvas ref={canvasRef} aria-hidden="true" />;
}

/** The cloud's code is fetched the first time it is asked for. Returns its stop. */
function loadCloud(session: GpuSession, host: LookHost): () => void {
  let stopped = false;
  let stop = () => {};
  import("./cloudLook").then(
    ({ startCloud }) => {
      if (!stopped) stop = startCloud(session, host);
    },
    () => {
      if (!stopped) host.failed();
    },
  );
  return () => {
    stopped = true;
    stop();
  };
}

function CloudCanvas({ globe, onFail }: LookProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fail = useEffectEvent(onFail);
  const { status } = useGpu(canvasRef, {
    label: "Dusk Globe",
    start: session =>
      loadCloud(session, {
        ready: look => globe.current?.fill("cloud", look),
        redraw: () => globe.current?.redraw(),
        failed: () => onFail("The cloud stopped"),
      }),
  });

  useEffect(() => {
    if (status === "unsupported") fail("Cloud needs WebGPU");
    if (status === "error") fail("The cloud can’t start");
  }, [status]);

  return <canvas ref={canvasRef} className={styles.cloud} aria-hidden="true" />;
}

export function DuskGlobe() {
  const rootRef = useRef<HTMLDivElement>(null);
  const surfaceRef = useRef<HTMLButtonElement>(null);
  const frameRef = useRef<HTMLSpanElement>(null);
  const helpId = useId();
  const opened = useRef(false);
  const globe = useRef<Globe>(null);
  const [wanted, setWanted] = useState<LookName>("liquid");
  const [shown, setShown] = useState<LookName>("liquid");
  /** Whether both looks are here, for one to take over from the other. Otherwise only the wanted one is loaded. */
  const [swapping, setSwapping] = useState(false);
  const [trouble, setTrouble] = useState("");

  useLayoutEffect(() => {
    const root = rootRef.current;
    const surface = surfaceRef.current;
    const frame = frameRef.current;
    if (!root || !surface || !frame) return;
    const running = startGlobe({ root, surface, frame, shows: setShown });
    globe.current = running;
    if (opened.current) running.open();
    return () => {
      running.stop();
      globe.current = null;
    };
  }, []);

  useEffect(() => {
    if (!swapping || shown !== wanted) return;
    const faded = setTimeout(() => setSwapping(false), FADE_MS);
    return () => clearTimeout(faded);
  }, [swapping, shown, wanted]);

  function choose(name: LookName) {
    globe.current?.want(name);
    setWanted(name);
    setSwapping(true);
    setTrouble("");
  }

  return (
    <Stage
      className={styles.stage}
      onOpen={() => {
        opened.current = true;
        globe.current?.open();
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
          <span ref={frameRef} className={styles.frame}>
            {(wanted === "liquid" || swapping) && (
              <LiquidCanvas
                globe={globe}
                onFail={why => {
                  if (wanted !== "liquid") return;
                  if (rootRef.current) rootRef.current.dataset.still = "";
                  setSwapping(false);
                  setTrouble(why);
                }}
              />
            )}
            {(wanted === "cloud" || swapping) && (
              <CloudCanvas
                globe={globe}
                onFail={why => {
                  choose("liquid");
                  setSwapping(false);
                  setTrouble(why);
                }}
              />
            )}
          </span>
        </button>
        <span id={helpId} hidden>
          Drag or use the arrow keys to turn it and stir the colors. A finger on it only stirs them. Drag beside it to turn it alone. Press to send warm light up through them.
        </span>
        <div className={styles.look}>
          <span className={styles.name} role="status" data-waiting={trouble || shown === wanted ? undefined : ""}>
            {trouble || (wanted === "cloud" ? "Cloud" : "Liquid")}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={wanted === "cloud"}
            aria-label="Fill the globe with cloud"
            className={styles.switch}
            onClick={() => choose(wanted === "cloud" ? "liquid" : "cloud")}
          >
            <span className={styles.thumb} aria-hidden="true" />
          </button>
        </div>
      </div>
    </Stage>
  );
}
