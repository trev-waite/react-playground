import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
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
  const [entrance, setEntrance] = useState<"arrival" | "fade" | "settled" | null>(() => {
    if (!entering) return null;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "fade" : "arrival";
  });
  const arriving = entrance === "arrival" || entrance === "fade";
  useEffect(() => {
    if (!arriving) return;
    const timer = setTimeout(() => setEntrance(null), 300);
    return () => clearTimeout(timer);
  }, [arriving]);
  useEffect(() => {
    if (entrance !== "arrival") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const settle = () => {
      if (media.matches) setEntrance("settled");
    };
    media.addEventListener("change", settle);
    settle();
    return () => media.removeEventListener("change", settle);
  }, [entrance]);

  const [before, after] = notice.emphasis ? notice.body.split(notice.emphasis) : [notice.body];
  const body = <>{before}{notice.emphasis && <em>{notice.emphasis}</em>}{after}</>;
  return (
    <div
      className={styles.notice}
      data-shatter-panel=""
      data-support-notice={notice.showSupport ? "" : undefined}
      data-entering={arriving ? entrance : undefined}
      data-settled-entrance={entrance === "settled" ? "" : undefined}
      onAnimationEnd={event => {
        if (event.target === event.currentTarget) setEntrance(null);
      }}
      onTransitionEnd={event => {
        if (event.target === event.currentTarget && event.propertyName === "opacity") setEntrance(null);
      }}
      data-exiting={exiting ? "" : undefined}
      inert={exiting}
    >
      <div className={styles.message} data-shatter-hold={canHold ? "" : undefined}>
        <div className={styles.heading}>
          <h2 className={styles.title}>{notice.title}</h2>
          <span className={styles.time}>{notice.time}</span>
        </div>
        <p className={styles.body} data-restored={restored ? "" : undefined}>
          <span aria-hidden={restored || undefined}>{body}</span>
          {restored && <span className={styles.confirmation}>Restored</span>}
        </p>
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
  const [skipEntrance, setSkipEntrance] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [restored, setRestored] = useState(false);
  const [retained, setRetained] = useState<{ index: number; restored: boolean }[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof attachScene>>(undefined);
  const advanceTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const undoTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const focusHolder = useRef<HTMLDivElement>(null);
  const focusFirstAction = useRef(false);
  const notice = noticeAt(index, supported);

  function advance(earlyTab = false) {
    clearTimeout(advanceTimer.current);
    advanceTimer.current = undefined;
    setExiting(false);
    setSkipEntrance(earlyTab);
    setRestored(false);
    setIndex(current => current + 1);
  }

  function dismiss(panel: HTMLElement, impact: Point | HTMLButtonElement) {
    if (advanceTimer.current !== undefined) return;
    clearTimeout(undoTimer.current);
    if (impact instanceof HTMLButtonElement) {
      focusFirstAction.current = false;
      focusHolder.current?.focus({ preventScroll: true });
    }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      advance();
      return;
    }
    const shatterDelay = scene.current?.break(panel, impact, index);
    if (shatterDelay !== undefined) setRetained(notices => [...notices, { index, restored }]);
    setExiting(true);
    const delay = shatterDelay === undefined ? FALLBACK_NEXT_NOTICE_MS : SHATTER_NEXT_NOTICE_MS + shatterDelay;
    advanceTimer.current = setTimeout(advance, delay);
  }

  function onDismiss(event: ReactMouseEvent<HTMLButtonElement>) {
    const panel = event.currentTarget.closest<HTMLElement>("[data-shatter-panel]");
    if (!panel) return;
    if (event.detail > 0) {
      dismiss(panel, { x: event.clientX, y: event.clientY });
    } else {
      dismiss(panel, event.currentTarget);
    }
  }

  function undo() {
    setRestored(true);
    clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setRestored(false), 1600);
  }

  const beginHold = useEffectEvent((panel: HTMLElement, point: Point | HTMLButtonElement) => scene.current?.hold(panel, point, index));
  const finishHold = useEffectEvent((panel: HTMLElement, point: Point) => dismiss(panel, point));
  const advanceForTab = useEffectEvent(() => advance(true));
  const reduceMotion = useEffectEvent(() => {
    scene.current?.settle();
    if (advanceTimer.current !== undefined) advance();
  });

  useLayoutEffect(() => {
    const node = root.current;
    const liveCanvas = canvas.current;
    const holder = focusHolder.current;
    if (!node || !liveCanvas || !holder) return;
    const queueTab = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || event.shiftKey || advanceTimer.current === undefined) return;
      event.preventDefault();
      focusFirstAction.current = true;
      advanceForTab();
    };
    holder.addEventListener("keydown", queueTab);
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const hold = bindHold(node, media, beginHold, () => scene.current?.release(), finishHold);
    const drawing = attachScene(liveCanvas, setSupported, hold.cancel, captured => {
      setRetained(notices => notices.filter(notice => notice.index !== captured));
    });
    scene.current = drawing;
    const onMotionChange = () => {
      if (!media.matches) return;
      hold.cancel();
      reduceMotion();
    };
    media.addEventListener("change", onMotionChange);
    return () => {
      media.removeEventListener("change", onMotionChange);
      holder.removeEventListener("keydown", queueTab);
      hold.stop();
      drawing?.stop();
      scene.current = undefined;
      clearTimeout(advanceTimer.current);
      clearTimeout(undoTimer.current);
    };
  }, []);

  useLayoutEffect(() => {
    const sheet = canvas.current?.lastElementChild;
    if (sheet instanceof HTMLElement) scene.current?.show(sheet);
    const holder = focusHolder.current;
    if (!holder || document.activeElement !== holder) return;
    const action = focusFirstAction.current ? "button" : "[data-shatter-dismiss]";
    (sheet ?? root.current)?.querySelector<HTMLButtonElement>(action)?.focus({ preventScroll: true });
  }, [index]);

  const drawableNotices = [...retained.filter(entry => entry.index !== index), { index, restored }];
  return (
    <div className={styles.root} ref={root} data-shatter-mode={supported === null ? "checking" : supported ? "canvas" : "dom"}>
      <div ref={focusHolder} className={styles.announcement} role="group" aria-label="Notifications" tabIndex={-1} />
      {supported !== true && (
        <div className={styles.sheet} inert={supported === null}>
          <NoticeView key={index} notice={notice} canHold={false} entering={index > 0 && !skipEntrance} exiting={exiting} restored={restored} onUndo={undo} onDismiss={onDismiss} />
        </div>
      )}
      {supported !== false && (
        <canvas
          className={styles.canvas}
          ref={canvas}
          aria-hidden={supported === null || undefined}
          inert={supported === null}
          {...drawableContent}
        >
          {drawableNotices.map(entry => (
            <div key={entry.index} className={styles.sheet} {...drawable}>
              <NoticeView
                notice={noticeAt(entry.index, supported)}
                canHold={supported === true && entry.index === index}
                entering={entry.index === index && index > 0 && !skipEntrance}
                exiting={entry.index !== index || exiting}
                restored={entry.restored}
                onUndo={undo}
                onDismiss={onDismiss}
              />
            </div>
          ))}
        </canvas>
      )}
      <div className={styles.announcement} aria-live="polite" aria-atomic="true">
        {supported === null ? "" : [notice.title, restored ? "Restored" : notice.body].join(". ")}
      </div>
    </div>
  );
}
