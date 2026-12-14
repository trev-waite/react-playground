import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop, type VisibleLoop } from "@/live/kit/visibleLoop";
import { playbackWindow, timestamp, type Clip, type Selection } from "./clip";

type Status = "idle" | "cued" | "playing" | "error";

function player(element: HTMLElement, slider: HTMLElement, clip: Clip, setStatus: (status: Status) => void, onProgress: (progress: number) => void) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let ctx: AudioContext | undefined;
  let release: (() => void) | undefined;
  let loop: VisibleLoop | undefined;
  let position = 0;
  let lastPreview = -Infinity;
  let status: Status = "idle";

  function change(next: Status) {
    if (status === next) return;
    status = next;
    setStatus(next);
  }

  function paint(value: number, duration: number) {
    position = value;
    onProgress(value);
    slider.setAttribute("aria-valuenow", (value * duration).toFixed(2));
    slider.setAttribute("aria-valuetext", timestamp(value * duration));
  }

  function stop() {
    if (status === "idle" && !release && !position) return;
    loop?.stop();
    loop = undefined;
    release?.();
    lastPreview = -Infinity;
    paint(0, 0);
    change("idle");
  }

  function failed() {
    stop();
    void ctx?.close();
    ctx = undefined;
    change("error");
  }

  function playAt(range: Selection, value: number, preview: boolean) {
    const duration = range.end - range.start;
    paint(value, duration);
    if (preview && !loop && performance.now() - lastPreview < 32) return;
    loop?.stop();
    loop = undefined;
    release?.();
    const { from, to } = playbackWindow(range, value, clip.sampleRate, preview);
    if (from >= to) return stop();
    try {
      const audio = ctx ??= new AudioContext();
      const source = audio.createBufferSource();
      const buffer = audio.createBuffer(1, to - from, clip.sampleRate);
      buffer.getChannelData(0).set(clip.samples.subarray(from, to));
      source.buffer = buffer;
      const gain = audio.createGain();
      source.connect(gain).connect(audio.destination);
      const began = audio.currentTime;
      const end = began + buffer.duration;
      const fade = Math.min(0.008, buffer.duration / 2);
      gain.gain.setValueAtTime(0, began).linearRampToValueAtTime(1, began + fade)
        .setValueAtTime(1, end - fade).linearRampToValueAtTime(0, end);

      let stopped = false;
      function fadeOut() {
        if (stopped) return;
        stopped = true;
        const now = audio.currentTime;
        if (now >= end - fade) return;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.min(1, (now - began) / fade), now).linearRampToValueAtTime(0, now + fade);
        source.stop(now + fade);
      }
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        if (release !== fadeOut || ctx !== audio) return;
        release = undefined;
        void audio.suspend();
        if (!preview && !stopped) stop();
      };
      source.start(began);
      release = fadeOut;
      if (preview) {
        lastPreview = performance.now();
        change("cued");
      } else {
        lastPreview = -Infinity;
        loop = visibleLoop(element, () => {
          paint(Math.min(1, value + (audio.currentTime - began) / duration), duration);
          return reduced.matches ? 250 : true;
        });
        loop.wake();
        change("playing");
      }
      // WebKit still reports "running" while the last clip's suspend is landing, so resume whatever the state says.
      void audio.resume().catch(() => {
        if (release === fadeOut && !stopped) failed();
      });
    } catch {
      failed();
    }
  }

  return {
    get position() { return position; },
    get playing() { return !!loop; },
    restore(value: number, duration: number) {
      stop();
      paint(value, duration);
      change("cued");
    },
    playAt,
    stop,
    close() {
      stop();
      void ctx?.close();
      ctx = undefined;
    },
  };
}

type Scrub = { id: number; left: number; width: number; origin: number; status: Status; pendingX?: number };

export function usePlayback(
  root: RefObject<HTMLElement | null>,
  detail: RefObject<HTMLElement | null>,
  clip: Clip,
  range: Selection,
  /** Called on every frame of playback with 0–1. Keep it stable. */
  onProgress: (progress: number) => void,
) {
  const [status, setStatus] = useState<Status>("idle");
  const audio = useRef<ReturnType<typeof player> | null>(null);
  const scrub = useRef<Scrub | null>(null);
  const { samples, sampleRate } = clip;
  const duration = range.end - range.start;

  useLayoutEffect(() => {
    const element = root.current;
    const slider = detail.current;
    if (!element || !slider) return;
    const transport = player(element, slider, { samples, sampleRate }, setStatus, onProgress);
    audio.current = transport;
    const stop = () => {
      scrub.current = null;
      transport.stop();
    };
    const observer = new IntersectionObserver(entries => {
      if (!entries.at(-1)?.isIntersecting) stop();
    });
    const hide = () => { if (document.hidden) stop(); };
    const unwatch = watchShowcase(element, showing => { if (showing) stop(); });
    observer.observe(element);
    document.addEventListener("visibilitychange", hide);
    return () => {
      unwatch();
      observer.disconnect();
      document.removeEventListener("visibilitychange", hide);
      scrub.current = null;
      transport.close();
      audio.current = null;
    };
  }, [root, detail, samples, sampleRate, onProgress]);

  function toggle() {
    const transport = audio.current;
    if (!transport || scrub.current) return;
    if (transport.playing) transport.stop();
    else transport.playAt(range, transport.position === 1 ? 0 : transport.position, false);
  }

  function seek(event: PointerEvent<HTMLDivElement>) {
    const drag = scrub.current;
    if (!drag || drag.id !== event.pointerId) return;
    if (drag.pendingX !== undefined && event.type === "pointermove" && Math.abs(event.clientX - drag.pendingX) < 5) return;
    drag.pendingX = undefined;
    const value = Math.max(0, Math.min(1, (event.clientX - drag.left) / drag.width));
    audio.current?.playAt(range, value, true);
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const drag = scrub.current;
    const transport = audio.current;
    if (!drag || drag.id !== event.pointerId || !transport) return;
    if (event.type === "pointerup") {
      if (drag.pendingX !== undefined) seek(event);
      if (drag.status === "playing") transport.playAt(range, transport.position, false);
    } else if (drag.pendingX === undefined) {
      if (drag.status === "playing") transport.playAt(range, drag.origin, false);
      else if (drag.status === "cued") transport.restore(drag.origin, duration);
      else transport.stop();
    }
    scrub.current = null;
  }

  return {
    status, toggle,
    stop() {
      scrub.current = null;
      audio.current?.stop();
    },
    slider: {
      role: "slider",
      tabIndex: 0,
      "aria-label": "Playback position",
      "aria-valuemin": 0,
      "aria-valuemax": Number(duration.toFixed(2)),
      "aria-valuenow": 0,
      onPointerDown(event: PointerEvent<HTMLDivElement>) {
        const transport = audio.current;
        if (!transport || scrub.current || !event.isPrimary || event.button !== 0) return;
        const { left, width } = event.currentTarget.getBoundingClientRect();
        const touch = event.pointerType === "touch";
        scrub.current = { id: event.pointerId, left, width, origin: transport.position, status, pendingX: touch ? event.clientX : undefined };
        event.currentTarget.setPointerCapture(event.pointerId);
        if (!touch) seek(event);
      },
      onPointerMove: seek,
      onPointerUp: finish,
      onPointerCancel: finish,
      onLostPointerCapture: finish,
      onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        const transport = audio.current;
        if (!transport || scrub.current) return;
        if (event.key === " " || event.key === "Enter") {
          event.preventDefault();
          if (!event.repeat) toggle();
          return;
        }
        const by = (event.shiftKey ? 1 : 0.1) / duration;
        const keys: Record<string, number> = {
          ArrowLeft: -by, ArrowDown: -by, ArrowRight: by, ArrowUp: by, Home: -1, End: 1,
        };
        const delta = keys[event.key];
        if (delta === undefined) return;
        event.preventDefault();
        const next = Math.max(0, Math.min(1, transport.position + delta));
        transport.playAt(range, next, !transport.playing);
      },
    },
  };
}
