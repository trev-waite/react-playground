import { useCallback, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Stage } from "@/live/kit/Stage/Stage";
import { useShowcase } from "@/live/kit/useShowcase";
import { BAR_COUNT, bars, initialSelection, overviewPeaks, timestamp, trim, type Clip, type Selection } from "./clip";
import { usePlayback } from "./usePlayback";
import { useRecording } from "./example";
import { pour, STEPS, TONES } from "./connector";
import styles from "./WaveTrim.module.css";

type WaveTrimProps = {
  clip?: Clip;
  /** Reports the selected start and end in seconds as the handles move. */
  onChange?: (range: Selection) => void;
};

function Wave({ path, className }: { path?: string; className?: string }) {
  return (
    <svg className={className} viewBox={`0 0 ${BAR_COUNT} 100`} preserveAspectRatio="none" aria-hidden="true">
      <path d={path} fill="none" stroke="currentColor" strokeWidth="0.61" />
    </svg>
  );
}

const dots = Array.from({ length: STEPS }, (_, step) => (
  <g key={step}>
    {Array.from({ length: TONES }, (_, tone) => <path key={tone} style={{ "--tone": (tone + 1) / TONES } as CSSProperties} />)}
  </g>
));

export function WaveTrim({ clip, onChange }: WaveTrimProps) {
  const audio = useRecording(clip);
  const duration = audio ? audio.samples.length / audio.sampleRate : 0;
  return (
    <Stage className={styles.stage} intrinsicHeight="18rem">
      {!audio ? null : duration > 0 && Number.isFinite(duration)
        ? <Editor key={duration} audio={audio} duration={duration} onChange={onChange} />
        : <span role="status">No audio</span>}
    </Stage>
  );
}

function Editor({ audio, duration, onChange }: { audio: Clip; duration: number; onChange?: WaveTrimProps["onChange"] }) {
  const root = useRef<HTMLDivElement>(null);
  const source = useRef<HTMLDivElement>(null);
  const bridge = useRef<SVGSVGElement>(null);
  const [selection, setSelection] = useState(() => initialSelection(duration));
  const detail = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLSpanElement>(null);
  const length = useRef<HTMLSpanElement>(null);
  const held = useRef<{ id: number; edge: keyof Selection; x: number; width: number; origin: number } | null>(null);
  const range = { start: selection.start * duration, end: selection.end * duration };
  const flow = useRef<ReturnType<typeof pour>>(null);
  // Set on the waves alone: every dot would restyle each frame if the editor held it.
  const showProgress = useCallback((progress: number) => {
    for (const wave of [detail.current, source.current]) wave?.style.setProperty("--progress", `${progress * 100}%`);
    flow.current?.setProgress(progress);
  }, []);
  const audioPlayer = usePlayback(root, detail, audio, range, showProgress);
  const active = audioPlayer.status === "playing" || audioPlayer.status === "cued";
  const waveform = useMemo(() => overviewPeaks(audio.samples), [audio.samples]);
  const overview = useMemo(() => bars(waveform), [waveform]);

  useLayoutEffect(() => {
    const current = flow.current = pour(bridge.current!);
    return current.stop;
  }, []);

  const draw = useRef<(range: Selection) => void>(() => {});
  useLayoutEffect(() => {
    const line = detail.current?.querySelector("path");
    draw.current = ({ start, end }) => {
      const x = start * 100;
      const y = end * 100;
      line?.setAttribute("d", bars(waveform, start, end, audio.samples));
      source.current?.style.setProperty("--start", `${x}%`);
      source.current?.style.setProperty("--end", `${y}%`);
      flow.current?.to({ start, end });
      if (readout.current) readout.current.textContent = `${timestamp(start * duration)}  –  ${timestamp(end * duration)}`;
      if (length.current) length.current.textContent = `${((end - start) * duration).toFixed(2)} s`;
    };
  }, [audio.samples, duration, waveform]);

  useLayoutEffect(() => {
    draw.current(selection);
  }, [duration, waveform, selection]);

  useShowcase(root, (elapsed, mix) => {
    const phase = elapsed * Math.PI / 4800;
    draw.current({
      start: selection.start + (0.25 - 0.14 * Math.sin(phase) - selection.start) * mix,
      end: selection.end + (0.625 + 0.2 * Math.sin(phase * 2) - selection.end) * mix,
    });
  });

  function adjust(edge: keyof Selection, value: number) {
    audioPlayer.stop();
    const next = trim(range, edge, value, duration);
    if (next[edge] === range[edge]) return;
    setSelection({ start: next.start / duration, end: next.end / duration });
    onChange?.(next);
  }

  function begin(event: PointerEvent<HTMLDivElement>, edge: keyof Selection) {
    if (!source.current || held.current || !event.isPrimary || event.button !== 0) return;
    audioPlayer.stop();
    const width = source.current.getBoundingClientRect().width;
    held.current = { id: event.pointerId, edge, x: event.clientX, width, origin: range[edge] };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.dataset.held = "";
  }

  function handle(edge: keyof Selection) {
    const isStart = edge === "start";
    const min = trim(range, edge, 0, duration)[edge];
    const max = trim(range, edge, duration, duration)[edge];
    return (
      <div
        className={styles.handle}
        data-edge={edge}
        role="slider"
        aria-label={isStart ? "Clip start" : "Clip end"}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={range[edge]}
        aria-valuetext={`${range[edge].toFixed(2)} seconds`}
        tabIndex={0}
        onPointerDown={event => begin(event, edge)}
        onPointerMove={event => {
          const drag = held.current;
          if (drag?.id !== event.pointerId) return;
          adjust(drag.edge, drag.origin + (event.clientX - drag.x) / drag.width * duration);
        }}
        onLostPointerCapture={event => {
          if (event.pointerId !== held.current?.id) return;
          held.current = null;
          delete event.currentTarget.dataset.held;
        }}
        onKeyDown={event => {
          const by = event.shiftKey ? 1 : 0.1;
          const keys: Record<string, number> = {
            ArrowLeft: -by, ArrowDown: -by, ArrowRight: by, ArrowUp: by,
            Home: -duration, End: duration,
          };
          const delta = keys[event.key];
          if (delta === undefined || held.current) return;
          event.preventDefault();
          adjust(edge, range[edge] + delta);
        }}
      >
        <span className={styles.grip} />
      </div>
    );
  }

  return (
    <div ref={root} className={styles.editor} data-active={active || undefined}>
      <div ref={detail} className={styles.detail} {...audioPlayer.slider}>
        <Wave />
        {active && <Wave path={bars(waveform, selection.start, selection.end, audio.samples)} className={styles.played} />}
      </div>
      <svg ref={bridge} className={styles.bridge} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {dots}
      </svg>
      <div ref={source} className={styles.source}>
        <Wave path={overview} className={styles.outside} />
        <div className={styles.segment}>
          {handle("start")}
          {handle("end")}
        </div>
        <Wave path={overview} className={styles.crop} />
      </div>
      <div className={styles.controls}>
        <button type="button" aria-label={audioPlayer.status === "playing" ? "Stop clip" : "Play clip"} onClick={audioPlayer.toggle}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
            {audioPlayer.status === "playing" ? <rect x="5" y="5" width="14" height="14" rx="2" /> : <path d="M6 4.6Q6 2.4 8 3.5L21 11Q22.6 12 21 13L8 20.5Q6 21.6 6 19.4Z" />}
          </svg>
        </button>
        {audioPlayer.status === "error" && <span role="alert">Playback unavailable</span>}
        <span ref={readout} hidden={audioPlayer.status === "error"} />
        <span ref={length} className={styles.length} />
      </div>
    </div>
  );
}
