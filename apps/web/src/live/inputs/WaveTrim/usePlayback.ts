import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { watchShowcase } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import type { Clip, Selection } from "./clip";

export function usePlayback(root: RefObject<HTMLElement | null>, clip: Clip) {
  const [status, setStatus] = useState<"idle" | "playing" | "error">("idle");
  const audio = useRef<AudioContext | null>(null);
  const stop = useRef<() => void>(() => {});

  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.at(-1)?.isIntersecting) stop.current();
    });
    const hide = () => { if (document.hidden) stop.current(); };
    const unwatch = watchShowcase(element, showing => { if (showing) stop.current(); });
    observer.observe(element);
    document.addEventListener("visibilitychange", hide);
    return () => {
      unwatch();
      observer.disconnect();
      document.removeEventListener("visibilitychange", hide);
      stop.current();
      void audio.current?.close();
      audio.current = null;
    };
  }, [root, clip.samples, clip.sampleRate]);

  async function toggle({ start, end }: Selection) {
    const element = root.current;
    if (!element) return;
    if (status === "playing") {
      stop.current();
      return;
    }
    try {
      if (!audio.current) audio.current = new AudioContext();
      const ctx = audio.current;
      const source = ctx.createBufferSource();
      const first = Math.round(start * clip.sampleRate);
      const last = Math.round(end * clip.sampleRate);
      const buffer = ctx.createBuffer(1, last - first, clip.sampleRate);
      buffer.getChannelData(0).set(clip.samples.subarray(first, last));
      source.buffer = buffer;
      const gain = ctx.createGain();
      source.connect(gain).connect(ctx.destination);
      const began = ctx.currentTime;
      const fade = Math.min(0.008, buffer.duration / 2);
      gain.gain.setValueAtTime(0, began).linearRampToValueAtTime(1, began + fade)
        .setValueAtTime(1, began + buffer.duration - fade).linearRampToValueAtTime(0, began + buffer.duration);
      const reduced = matchMedia("(prefers-reduced-motion: reduce)");
      const loop = visibleLoop(element, () => {
        const progress = Math.min(1, (ctx.currentTime - began) / buffer.duration);
        element.style.setProperty("--progress", `${progress * 100}%`);
        return reduced.matches ? 250 : true;
      });
      const finish = () => {
        loop.stop();
        source.onended = null;
        if (ctx.currentTime < began + buffer.duration) source.stop();
        source.disconnect();
        void ctx.suspend();
        gain.disconnect();
        element.style.removeProperty("--progress");
        setStatus("idle");
        stop.current = () => {};
      };
      source.start(began);
      stop.current = finish;
      source.onended = finish;
      loop.wake();
      setStatus("playing");
      await ctx.resume().catch(() => {
        if (stop.current !== finish) return;
        finish();
        setStatus("error");
      });
    } catch {
      stop.current();
      if (audio.current) void audio.current.close();
      audio.current = null;
      setStatus("error");
    }
  }
  return { status, toggle, stop: () => stop.current() };
}
