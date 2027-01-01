import {
  Component,
  Fragment,
  Suspense,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { SiteTheme, SourceFile } from "../../lib/types";
import { agentPrompt, type PromptCard } from "./agentPrompt";
import { blockTokens, cardSource } from "./cardSource";
import { BLOCK_LINES, codeBlocks, codeColumns } from "./codeBlocks";
import { holdPageUnder } from "./sheetTouch";
import { useCaptionMorph } from "./useCaptionMorph";
import styles from "./CodeSheet.module.css";

type CodeSheetProps = {
  card: PromptCard;
  /** The press this sheet shows, so a new one after a failed fetch starts the sheet afresh. */
  attempt: number;
  open: boolean;
  /** The card's theme, which its caption bar wears too: the sheet is that bar, grown. */
  theme: SiteTheme;
  /** The reader is closing the sheet (close button, backdrop, or Escape), called at once, before the dialog's queued close event. */
  onDismiss: () => void;
  /** The dialog has closed, by the reader or because the code failed. `byTouch` when a tap or click closed it, not a key. */
  onClose: (byTouch: boolean) => void;
  /** The caption bar the sheet grows out of and back into, where it rises from the bottom (see `useCaptionMorph`). */
  from?: () => HTMLElement | null;
};

/** Copy feedback stays up this long. */
const COPIED_MS = 1600;

/**
 * A card's source in a modal sheet: one tab per file, a copy button, and the
 * code, plus a prompt that hands the component to the reader's coding agent.
 * Plain text shows at once and takes its colors as the highlighter reaches it,
 * so nothing moves.
 */
export function CodeSheet({ card, attempt, open, theme, onDismiss, onClose, from }: CodeSheetProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);
  const byTouch = useRef(false);
  const titleId = useId();
  const morph = useCaptionMorph(ref, barRef, contentRef, captionRef);
  const growsFrom = useEffectEvent(() => from?.() ?? null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      morph.show(growsFrom());
      // The sheet itself takes focus: a control focused on open shows a ring a touch never asked for.
      dialog.focus();
    }
    if (!open && dialog.open) morph.hide();
  }, [open, morph]);

  /** The reader is closing the sheet: the close button, the backdrop, or Escape. */
  const dismiss = (touch: boolean) => {
    byTouch.current = touch;
    onDismiss();
    morph.hide();
  };

  const dismissSheet = useEffectEvent(dismiss);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // A click on the backdrop lands on the dialog itself, outside its box. It closes the sheet only when the press began
    // there too: a selection dragged out of the code and let go outside it must not. Escape and the close button do the same by keyboard.
    const onBackdrop = (event: MouseEvent) => {
      if (event.target !== dialog) return false;
      const box = dialog.getBoundingClientRect();
      return !(event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom);
    };
    const pressed = { onBackdrop: false };
    const press = (event: PointerEvent) => {
      pressed.onBackdrop = onBackdrop(event);
    };
    const dismiss = (event: MouseEvent) => {
      if (pressed.onBackdrop && onBackdrop(event)) dismissSheet(true);
      pressed.onBackdrop = false;
    };
    const release = holdPageUnder(dialog);
    dialog.addEventListener("pointerdown", press);
    dialog.addEventListener("click", dismiss);
    return () => {
      release();
      dialog.removeEventListener("pointerdown", press);
      dialog.removeEventListener("click", dismiss);
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={styles.sheet}
      data-theme={theme}
      tabIndex={-1}
      aria-labelledby={titleId}
      onCancel={event => {
        if (!event.cancelable) {
          // The browser closes it now, as on a second Escape mid-shrink: the bar comes back first, for focus to return to.
          onDismiss();
          morph.closed();
          return;
        }
        // Escape shrinks the sheet back into its caption bar before it closes.
        event.preventDefault();
        dismiss(false);
      }}
      onClose={() => {
        morph.closed();
        onClose(byTouch.current);
        byTouch.current = false;
      }}
    >
      <div ref={barRef} className={styles.surface}>
        <div className={styles.clip}>
          <div ref={contentRef} className={styles.content}>
            <div className={styles.body}>
              <header className={styles.header}>
                <h2 id={titleId} className={styles.title}>
                  {card.title}
                </h2>
                <button
                  type="button"
                  className={styles.close}
                  aria-label="Close code"
                  // A key's press counts no clicks.
                  onClick={event => dismiss(event.detail > 0)}
                >
                  <CloseIcon />
                </button>
              </header>
              <SourceBoundary key={`${card.slug}:${attempt}`}>
                <Suspense fallback={<Loading />}>
                  <Files card={card} />
                </Suspense>
              </SourceBoundary>
            </div>
            <footer className={styles.footer}>
              <CopyButton
                text={() => agentPrompt(card, window.location.origin)}
                label="Prompt"
                name="Copy prompt"
                className={styles.prompt}
                title="Copy a prompt for your coding agent"
              />
            </footer>
          </div>
          <div ref={captionRef} className={styles.caption} aria-hidden="true" />
        </div>
      </div>
    </dialog>
  );
}

function Files({ card }: { card: PromptCard }) {
  const files = use(cardSource(card));
  const [selected, setSelected] = useState(0);
  const tabsId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const tabsRef = useRef<HTMLDivElement>(null);
  const file = files[selected];
  const tabbed = files.length > 1;

  // The row fades only toward files still out of view, so the last tab reads in full once it is reached.
  useLayoutEffect(() => {
    const tabs = tabsRef.current;
    if (!tabs) return;
    const update = () => {
      tabs.toggleAttribute("data-more-start", tabs.scrollLeft > 1);
      tabs.toggleAttribute("data-more-end", tabs.scrollLeft + tabs.clientWidth < tabs.scrollWidth - 1);
    };
    update();
    tabs.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(tabs);
    return () => {
      tabs.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [tabbed]);

  useEffect(() => {
    tabRefs.current[selected]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);

  if (!file) return <p className={styles.message}>This component has no source to show.</p>;

  function onTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const next =
      event.key === "Home" ? 0 : event.key === "End" ? files.length - 1 : step ? (index + step + files.length) % files.length : -1;
    if (next < 0) return;
    event.preventDefault();
    setSelected(next);
    tabRefs.current[next]?.focus();
  }

  return (
    <div className={styles.panel}>
      <div className={styles.bar}>
        {tabbed ? (
          <div ref={tabsRef} className={styles.tabs} role="tablist" aria-label="Files" data-scrolls>
            {files.map((each, index) => (
              <button
                key={each.name}
                ref={element => {
                  tabRefs.current[index] = element;
                }}
                type="button"
                role="tab"
                id={`${tabsId}-${index}`}
                className={styles.tab}
                aria-selected={index === selected}
                aria-controls={`${tabsId}-panel`}
                tabIndex={index === selected ? 0 : -1}
                onClick={() => setSelected(index)}
                onKeyDown={event => onTabKey(event, index)}
              >
                <FileName name={each.name} />
              </button>
            ))}
          </div>
        ) : (
          <p id={`${tabsId}-0`} className={styles.fileName}>
            <FileName name={file.name} />
          </p>
        )}
        <CopyButton key={file.name} text={() => file.code} name="Copy code" className={styles.copy} title="Copy code" />
      </div>
      <div
        key={file.name}
        id={`${tabsId}-panel`}
        className={styles.code}
        role={tabbed ? "tabpanel" : "region"}
        aria-labelledby={`${tabsId}-${selected}`}
        tabIndex={0}
        data-scrolls
      >
        <Listing file={file} />
      </div>
    </div>
  );
}

/**
 * The file in blocks, each holding its text from the start, so find and select
 * reach all of it, while the browser lays out only those in view (see `.block`)
 * and only those the reader nears are colored. The longest line, not the lines
 * laid out so far, sets how far it scrolls sideways.
 */
function Listing({ file }: { file: SourceFile }) {
  return (
    <pre className={styles.pre} style={{ "--columns": codeColumns(file.code) } as CSSProperties}>
      <code>
        {codeBlocks(file.code).map((text, index) => (
          <Block key={index} file={file} index={index} text={text} />
        ))}
      </code>
    </pre>
  );
}

/** The blocks a sheet opens on, colored without waiting to be seen. */
const OPENING_BLOCKS = 2;
/** A block takes its color this far before it scrolls into view. */
const COLOR_AHEAD = "800px 0px";

function Block({ file, index, text }: { file: SourceFile; index: number; text: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(index < OPENING_BLOCKS);
  const plain = `${text}\n`;
  const count = text.split("\n").length;
  const numbers = Array.from({ length: count }, (_, line) => index * BLOCK_LINES + line + 1).join("\n");

  useEffect(() => {
    const block = ref.current;
    if (near || !block) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setNear(true);
    }, { root: block.closest("[data-scrolls]"), rootMargin: COLOR_AHEAD });
    observer.observe(block);
    return () => observer.disconnect();
  }, [near]);

  return (
    <span ref={ref} className={styles.block} data-numbers={numbers} style={{ "--lines": count } as CSSProperties}>
      {near ? (
        <TokenBoundary fallback={plain}>
          <Suspense fallback={plain}>
            <Colored file={file} index={index} />
          </Suspense>
        </TokenBoundary>
      ) : (
        plain
      )}
    </span>
  );
}

function Colored({ file, index }: { file: SourceFile; index: number }) {
  return use(blockTokens(file, index)).map((runs, line) => (
    <Fragment key={line}>
      {runs.map((run, at) => (run.color ? <span key={at} style={{ color: run.color }}>{run.content}</span> : run.content))}
      {"\n"}
    </Fragment>
  ));
}

type CopyButtonProps = {
  text: () => string;
  /** What the button reads beside its icon, if anything: an icon-only button has none. */
  label?: string;
  /** What it is called to assistive tech. Copy feedback is announced on its own. */
  name: string;
  className?: string;
  title?: string;
};

const FEEDBACK = { idle: "", copied: "Copied", failed: "Copy failed" } as const;
const ICONS = { idle: <CopyIcon />, copied: <CheckIcon />, failed: <FailIcon /> } as const;

function CopyButton({ text, label, name, className, title }: CopyButtonProps) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(text());
      setState("copied");
    } catch {
      setState("failed");
    }
    timer.current = setTimeout(() => setState("idle"), COPIED_MS);
  }

  return (
    <button type="button" className={className} data-state={state} title={title} aria-label={name} onClick={copy}>
      {label ? (
        // Each state's icon and words cross-fade as one, in one shared cell: the button holds the widest at any
        // text size, so feedback never resizes it, and whichever shows sits centered.
        <span className={styles.labels} aria-hidden="true">
          {(["idle", "copied", "failed"] as const).map(each => (
            <span key={each} className={styles.labelRow} data-shown={each === state || undefined}>
              {ICONS[each]}
              {each === "idle" ? label : FEEDBACK[each]}
            </span>
          ))}
        </span>
      ) : (
        <span className={styles.iconSwap} data-state={state} aria-hidden="true">
          {(["idle", "copied", "failed"] as const).map(each => (
            <span key={each} className={styles.swapIcon} data-icon={each}>
              {ICONS[each]}
            </span>
          ))}
        </span>
      )}
      <span className={styles.srOnly} aria-live="polite">
        {FEEDBACK[state]}
      </span>
    </button>
  );
}

/** A file name that, if it must wrap, breaks before its extension first. */
function FileName({ name }: { name: string }) {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return name;
  return (
    <>
      {name.slice(0, dot)}
      <wbr />
      {name.slice(dot)}
    </>
  );
}

function Loading() {
  return (
    <div className={styles.panel} role="status" aria-label="Loading code">
      <div className={styles.bar}>
        <p className={styles.barNote}>Loading code…</p>
      </div>
      <div className={styles.loading}>
        {[72, 48, 88, 64, 40, 80, 56].map((width, index) => (
          <span key={index} className={styles.skeleton} style={{ width: `${width}%` }} />
        ))}
      </div>
    </div>
  );
}

type BoundaryState = { failed: boolean };
/** The code could not be fetched. The sheet closes and a toast says so (`useCodeSheet`), so it shows nothing meanwhile. */
class SourceBoundary extends Component<{ children: ReactNode }, BoundaryState> {
  override state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** Highlighting failed: the plain code is still the code. */
class TokenBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, BoundaryState> {
  override state: BoundaryState = { failed: false };

  static getDerivedStateFromError(): BoundaryState {
    return { failed: true };
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="5.25" y="5.25" width="7.5" height="7.5" rx="1.75" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10.75 3.25h-5.5a2 2 0 0 0-2 2v5.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function FailIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="5.75" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 5v3.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="10.75" r="0.85" fill="currentColor" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
