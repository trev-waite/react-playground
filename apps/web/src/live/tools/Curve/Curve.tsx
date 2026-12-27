import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { Pager, stepIndex } from "@/live/kit/Pager/Pager";
import { Stage } from "@/live/kit/Stage/Stage";
import { useShowcaseSteps } from "@/live/kit/useShowcaseSteps";
import { blameFor, broken, draw, inShort, judge, smooth, type CheckName, type Motion, type Point } from "./motion";
import { Graph, graphView } from "./Graph";
import { player, reducedMotion } from "./player";
import { Ramp, rampView } from "./Ramp";
import styles from "./Curve.module.css";

const SOURCE = "https://github.com/trev-waite/react-playground/tree/main/packages/curve";
const NAMES: Record<CheckName, string> = { stall: "Stall", jump: "Jump", snap: "Snap", overshoot: "Overshoot", settle: "Settle" };
const TOUR: (CheckName | null)[] = [null, "stall", "jump", "overshoot", "snap", "settle"];

/** Two ways to see the same motion. */
const VIEWS = [
  { name: "Ramp", Picture: Ramp, over: rampView },
  { name: "Graph", Picture: Graph, over: graphView },
] as const;

const MARKS = { pass: "M3 8.5L6.5 12L13 4.5", fail: "M4 4L12 12M12 4L4 12", inconclusive: "M4 8H12" };

type Stroke = Point & { id: number; drawing: boolean; crossed: boolean; startX: number; startY: number; undo: () => void };

export function Curve() {
  const root = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const stroke = useRef<Stroke>(null);
  const [values, setValues] = useState<Motion>(smooth);
  const [flaw, setFlaw] = useState<CheckName | null>(null);
  const [view, setView] = useState(0);
  const playing = useRef<ReturnType<typeof player>>(null);
  const findings = useMemo(() => judge(values), [values]);
  const blame = useMemo(() => blameFor(values, findings), [values, findings]);

  useLayoutEffect(() => {
    const current = playing.current = player(root.current!, VIEWS[view]!.over(root.current!));
    return current.stop;
  }, [view]);
  useLayoutEffect(() => {
    playing.current!.show(values, blame, stroke.current !== null);
  }, [values, blame, view]);

  useEffect(() => {
    // A finger on the picture draws, whichever way it goes; one anywhere else on the card pages the deck. Safari gives it
    // up only if every move is cancelled, from the first.
    const element = picture.current!;
    const keep = (event: TouchEvent) => {
      if (event.touches.length === 1 && event.cancelable) event.preventDefault();
    };
    element.addEventListener("touchmove", keep, { passive: false });
    return () => element.removeEventListener("touchmove", keep);
  }, []);

  function pick(next: CheckName | null) {
    setFlaw(next);
    setValues(next ? broken[next] : smooth);
  }

  useShowcaseSteps(root, {
    take: step => {
      pick(TOUR[step % TOUR.length]!);
      return 4000;
    },
    end: () => pick(null),
  });

  function drawTo(event: PointerEvent<HTMLDivElement>) {
    const from = stroke.current;
    if (from?.id !== event.pointerId) return;
    const to = playing.current!.place(event);
    // A press plays, so a stroke starts once it moves.
    if (!from.drawing && Math.hypot(event.clientX - from.startX, event.clientY - from.startY) < 6) return;
    // Straight up or down between two frames moves the nearest, until the stroke crosses one.
    const crossed = from.crossed || Math.floor(from.frame) !== Math.floor(to.frame);
    const nearest = { ...to, frame: Math.round(to.frame) };
    stroke.current = { ...from, drawing: true, crossed, ...to };
    setFlaw(null);
    setValues(current => (crossed ? draw(current, from, to) : draw(current, nearest, nearest)));
  }

  function letGo(event: PointerEvent<HTMLDivElement>) {
    if (stroke.current?.id !== event.pointerId) return;
    const drew = stroke.current.drawing;
    stroke.current = null;
    if (drew && !reducedMotion()) playing.current?.replay();
  }

  const failures = findings.filter(({ status }) => status !== "pass").map(finding => `${NAMES[finding.check]}: ${inShort(finding)}`);

  const { name, Picture } = VIEWS[view]!;

  return (
    <Stage className={styles.stage} intrinsicHeight="20rem">
      <div ref={root} className={styles.layout}>
        <div className={styles.scene}>
          <div
            ref={picture}
            className={styles.picture}
            onPointerDown={event => {
              if (stroke.current || !event.isPrimary || event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              const undo = () => {
                setFlaw(flaw);
                setValues(values);
              };
              stroke.current = { id: event.pointerId, drawing: false, crossed: false, undo, startX: event.clientX, startY: event.clientY, ...playing.current!.place(event) };
            }}
            onPointerMove={drawTo}
            onPointerUp={event => {
              if (stroke.current?.id === event.pointerId && !stroke.current.drawing) playing.current?.replay();
            }}
            onPointerCancel={event => {
              // The browser took the finger, as it does for a pinch.
              const cancelled = stroke.current;
              if (cancelled?.id !== event.pointerId) return;
              stroke.current = null;
              if (cancelled.drawing) cancelled.undo();
            }}
            onLostPointerCapture={letGo}
          >
            <Picture />
          </div>
          <Pager label="Views" unit="view" className={styles.views} onStep={delta => setView(current => stepIndex(current, delta, VIEWS.length))}>
            <span className={styles.view}>{name}</span>
          </Pager>
        </div>
        <div className={styles.panel}>
          <div className={styles.checks} role="group" aria-label="Checks. Press one to break the motion it guards.">
            {findings.map(finding => (
              <button
                key={finding.check}
                type="button"
                className={styles.check}
                aria-pressed={flaw === finding.check}
                data-status={finding.status}
                onClick={() => pick(flaw === finding.check ? null : finding.check)}
              >
                <span>{NAMES[finding.check]}</span>
                <span className={styles.result}>{inShort(finding)}</span>
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                  <path d={MARKS[finding.status]} />
                </svg>
              </button>
            ))}
          </div>
          <span className={styles.status} role="status">{failures.length ? failures.join(". ") : "Every check passes"}</span>
          <div className={styles.actions}>
            <button type="button" className={styles.replay} aria-label="Play the motion" onClick={() => playing.current?.replay()}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
                <path d="M6 4.6Q6 2.4 8 3.5L21 11Q22.6 12 21 13L8 20.5Q6 21.6 6 19.4Z" />
              </svg>
            </button>
            <a className={styles.source} href={SOURCE} target="_blank" rel="noopener noreferrer">
              <span>Curve on GitHub</span>
              <svg viewBox="0 0 16 16" width="20" height="20" aria-hidden="true">
                <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
              </svg>
            </a>
          </div>
        </div>
      </div>
    </Stage>
  );
}
