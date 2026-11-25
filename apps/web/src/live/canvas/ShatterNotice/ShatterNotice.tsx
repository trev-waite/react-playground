import { useEffectEvent, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { bindHold } from "./hold";
import { noticeAt } from "./notices";
import { attachScene } from "./scene";
import { FALLBACK_NEXT_NOTICE_MS, SHATTER_NEXT_NOTICE_MS } from "./shards";
import styles from "./ShatterNotice.module.css";
import type { Point } from "./voronoi";

type NoticeViewProps = {
  notice: ReturnType<typeof noticeAt>;
  canHold: boolean;
  entering: boolean;
  exiting: boolean;
  restored: boolean;
  onUndo: () => void;
  onDismiss: (event: ReactMouseEvent<HTMLButtonElement>) => void;
};

function NoticeView({ notice, canHold, entering, exiting, restored, onUndo, onDismiss }: NoticeViewProps) {
  const [before, after] = notice.emphasis ? notice.body.split(notice.emphasis) : [notice.body];
  const body = <>{before}{notice.emphasis && <em>{notice.emphasis}</em>}{after}</>;
  return (
    <div
      className={styles.notice}
      data-shatter-panel=""
      data-entering={entering ? "" : undefined}
      data-exiting={exiting ? "" : undefined}
      inert={exiting}
    >
      <div className={styles.message} data-shatter-hold={canHold ? "" : undefined}>
        <svg className={styles.glyph} aria-hidden="true" viewBox="0 0 24 24" fill="none">
          <path d="M7 8.5h10m-10 3.5h10m-10 3.5h6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
        </svg>
        <div className={styles.content}>
          <div className={styles.heading}>
            <h2 className={styles.title}>{notice.title}</h2>
            <span className={styles.time}>{notice.time}</span>
          </div>
          <p className={styles.body}>{restored ? "Restored" : body}</p>
        </div>
      </div>
      <div className={styles.actions}>
        {!notice.showSupport && (
          <button className={styles.action} type="button" onClick={onUndo}>
            <span>Undo</span>
          </button>
        )}
        <button
          className={notice.showSupport ? styles.action : `${styles.action} ${styles.primary}`}
          data-shatter-dismiss=""
          type="button"
          onClick={onDismiss}
        >
          <span>{notice.showSupport ? "Got it" : "Dismiss"}</span>
        </button>
      </div>
    </div>
  );
}

const drawable = { drawable: "" };
const drawableContent = { content: "drawable" };

export function ShatterNotice() {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [index, setIndex] = useState(0);
  const [exiting, setExiting] = useState(false);
  const [restored, setRestored] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof attachScene>>(undefined);
  const advanceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const undoTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const needsFocus = useRef(false);
  const notice = noticeAt(index, supported);

  function advance() {
    clearTimeout(advanceTimer.current);
    advanceTimer.current = undefined;
    setExiting(false);
    setRestored(false);
    setIndex(current => current + 1);
  }

  function dismiss(panel: HTMLElement, point: Point, keyboard: boolean) {
    if (advanceTimer.current !== undefined) return;
    clearTimeout(undoTimer.current);
    needsFocus.current = keyboard;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      advance();
      return;
    }
    const shattering = scene.current?.break(panel, point, index);
    setExiting(true);
    advanceTimer.current = setTimeout(advance, shattering ? SHATTER_NEXT_NOTICE_MS : FALLBACK_NEXT_NOTICE_MS);
  }

  function onDismiss(event: ReactMouseEvent<HTMLButtonElement>) {
    const panel = event.currentTarget.closest<HTMLElement>("[data-shatter-panel]");
    if (!panel) return;
    const rect = event.currentTarget.getBoundingClientRect();
    dismiss(panel, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, event.detail === 0);
  }

  function undo() {
    setRestored(true);
    clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setRestored(false), 1600);
  }

  const beginHold = useEffectEvent((panel: HTMLElement, point: Point) => scene.current?.hold(panel, point, index));
  const finishHold = useEffectEvent((panel: HTMLElement, point: Point) => dismiss(panel, point, false));
  const reduceMotion = useEffectEvent(() => {
    scene.current?.settle();
    if (advanceTimer.current !== undefined) advance();
  });

  useLayoutEffect(() => {
    const node = root.current;
    const liveCanvas = canvas.current;
    if (!node || !liveCanvas) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const hold = bindHold(node, media, beginHold, () => scene.current?.release(), finishHold);
    const drawing = attachScene(liveCanvas, setSupported, hold.cancel);
    scene.current = drawing;
    const onMotionChange = () => {
      if (!media.matches) return;
      hold.cancel();
      reduceMotion();
    };
    media.addEventListener("change", onMotionChange);
    return () => {
      media.removeEventListener("change", onMotionChange);
      hold.stop();
      drawing?.stop();
      scene.current = undefined;
      clearTimeout(advanceTimer.current);
      clearTimeout(undoTimer.current);
    };
  }, []);

  useLayoutEffect(() => {
    scene.current?.show();
    if (!needsFocus.current) return;
    needsFocus.current = false;
    const node = root.current;
    const active = document.activeElement;
    if (active !== document.body && !node?.contains(active)) return;
    node?.querySelector<HTMLButtonElement>("[data-shatter-dismiss]")?.focus({ preventScroll: true });
  }, [index]);

  const view = (
    <NoticeView key={index} notice={notice} canHold={supported === true} entering={index > 0} exiting={exiting} restored={restored} onUndo={undo} onDismiss={onDismiss} />
  );
  return (
    <div className={styles.root} ref={root} data-shatter-mode={supported === null ? "checking" : supported ? "canvas" : "dom"}>
      {supported !== true && <div className={styles.sheet} inert={supported === null}>{view}</div>}
      {supported !== false && (
        <canvas
          className={styles.canvas}
          ref={canvas}
          aria-hidden={supported === null || undefined}
          inert={supported === null}
          {...drawableContent}
        >
          <div className={styles.sheet} {...drawable}>{view}</div>
        </canvas>
      )}
      <div className={styles.announcement} aria-live="polite" aria-atomic="true">
        {supported === null ? "" : [notice.title, restored ? "Restored" : notice.body].join(". ")}
      </div>
    </div>
  );
}
