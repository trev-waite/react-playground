import { useLayoutEffect, useRef } from "react";
import { Stage } from "@/live/kit/Stage/Stage";
import { startDepth } from "./scene";
import styles from "./DepthScroll.module.css";

/** `stagger`: on the change to the next page, the lines leave and arrive one after another instead of as one. */
type Page = { lead: string; lines: readonly string[]; hero?: boolean; stagger?: boolean };

const PAGES: readonly Page[] = [
  { lead: "Lighting workshop", lines: ["Quiet light"], hero: true, stagger: true },
  { lead: "The table lamp", lines: ["Spun aluminium,", "a linen cord,", "a hand dimmer."] },
  { lead: "How it is made", lines: ["Turned, wired", "and tested", "in Leipzig."], stagger: true },
  { lead: "Finishes", lines: ["Raw aluminium,", "bone or black."] },
  { lead: "Visit the workshop", lines: ["Thursdays,", "10 to 4."] },
];

/** A made-up workshop, "nahe" (German for near): a ring with a disc come up against its edge, near like the pages, and a monoline wordmark. */
function Logo() {
  return (
    <div className={styles.logo} data-layer="" role="img" aria-label="nahe">
      <svg viewBox="0 0 88 24" fill="none" stroke="currentColor" aria-hidden="true">
        <circle cx="12" cy="12" r="10.75" strokeWidth="2" />
        <circle cx="16.25" cy="12" r="5.5" fill="currentColor" stroke="none" />
        <g transform="translate(33 1.5)" strokeWidth="2.2">
          <path d="M1.1 16V5M1.1 10.5a4.4 4.4 0 0 1 8.8 0V16" />
          <circle cx="19.6" cy="11" r="4.9" />
          <path d="M24.5 5v11" />
          <path d="M29.3 1v15M29.3 10.5a4.4 4.4 0 0 1 8.8 0V16" />
          <path d="M42.9 11h9.8a4.9 4.9 0 1 0 -1.44 3.46" />
        </g>
      </svg>
    </div>
  );
}

export function DepthScroll() {
  const ref = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof startDepth>>(undefined);
  const opened = useRef(false);

  useLayoutEffect(() => {
    const zone = ref.current;
    if (!zone) return;
    const running = startDepth({
      zone,
      pages: Array.from(zone.querySelectorAll<HTMLElement>("[data-page]")),
      segments: Array.from(zone.querySelectorAll<HTMLElement>("[data-segment]")),
      rail: zone.querySelector<HTMLElement>("[data-rail]"),
    });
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
      <div
        ref={ref}
        className={styles.zone}
        role="region"
        aria-label="nahe, a lighting workshop. Scroll or swipe inside this frame to turn the pages."
      >
        {PAGES.map((page, index) => (
          <div key={index} className={styles.page} data-page="" data-stagger={page.stagger ? "" : undefined} aria-hidden={index > 0 || undefined}>
            {page.hero ? <Logo /> : null}
            <p className={styles.lead} data-layer="">
              {page.lead}
            </p>
            {page.lines.map(line => (
              <p key={line} className={page.hero ? styles.hero : styles.line} data-layer="">
                {line}
                {page.hero ? <span className={styles.accent}>.</span> : null}
              </p>
            ))}
          </div>
        ))}
        <span className={styles.corner} data-corner="top-left" aria-hidden="true" />
        <span className={styles.corner} data-corner="top-right" aria-hidden="true" />
        <span className={styles.corner} data-corner="bottom-left" aria-hidden="true" />
        <span className={styles.corner} data-corner="bottom-right" aria-hidden="true" />
        <div
          className={styles.rail}
          data-rail=""
          tabIndex={0}
          role="slider"
          aria-label="Page"
          aria-orientation="vertical"
          aria-valuemin={1}
          aria-valuemax={PAGES.length}
          aria-valuenow={1}
          aria-valuetext={`Page 1 of ${PAGES.length}`}
        >
          {PAGES.map((_, index) => (
            <span key={index} className={styles.segment} data-segment="" aria-hidden="true">
              <span className={styles.fill} data-fill="" />
            </span>
          ))}
        </div>
      </div>
      <p className={styles.hint} aria-hidden="true">
        <svg className={styles.mouse} viewBox="0 0 12 18" fill="none">
          <rect x="0.75" y="0.75" width="10.5" height="16.5" rx="5.25" stroke="currentColor" strokeWidth="1.5" />
          <path d="M6 4.5v3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
        <span>
          <span className={styles.pointerWord}>Scroll</span>
          <span className={styles.touchWord}>Swipe</span> in the frame to turn pages
          <span className={styles.outside}> · outside it to move on</span>
        </span>
      </p>
    </Stage>
  );
}
