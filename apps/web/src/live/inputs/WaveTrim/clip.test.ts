import { describe, expect, test } from "bun:test";
import { phrase } from "./track";
import { BAR_COUNT, bars, initialSelection, overviewPeaks, peaks, playbackWindow, timestamp, trim } from "./clip";

function heights(path: string) {
  return Array.from(path.matchAll(/v(\d+)/g), match => Number(match[1]));
}

describe("Wave Trim", () => {
  test("scrubbing previews the same sample playback starts on, relative to the trim", () => {
    const range = { start: 3, end: 7.5 };
    expect(playbackWindow(range, 0.25, 48_000, true)).toEqual({ from: 198_000, to: 202_320 });
    expect(playbackWindow(range, 0.25, 48_000, false)).toEqual({ from: 198_000, to: 360_000 });
  });

  test("a scrub at the end never plays beyond the trim, even on a short recording", () => {
    expect(playbackWindow({ start: 1, end: 1.1 }, 1, 48_000, true)).toEqual({ from: 52_032, to: 52_800 });
    expect(playbackWindow({ start: 0, end: 0.005 }, 1, 48_000, true)).toEqual({ from: 0, to: 240 });
  });

  test("a handle stops short of its neighbor and stays in the recording", () => {
    const range = { start: 2, end: 5 };
    expect(trim(range, "start", 7, 8)).toEqual({ start: 4.9, end: 5 });
    expect(trim(range, "end", 0, 8)).toEqual({ start: 2, end: 2.1 });
    expect(trim(range, "end", 9, 8)).toEqual({ start: 2, end: 8 });
    expect(trim(range, "start", -1, 8)).toEqual({ start: 0, end: 5 });
  });

  test("short recordings start with a playable range and valid handle bounds", () => {
    for (const duration of [0.05, 0.2, 12]) {
      const selection = initialSelection(duration);
      const range = { start: selection.start * duration, end: selection.end * duration };
      expect(trim(range, "start", range.start, duration)).toEqual(range);
      expect(trim(range, "end", range.end, duration)).toEqual(range);
    }
  });

  test("a negative transient or the very last sample still registers", () => {
    expect([...peaks(Float32Array.of(0.5, -1, 0, 0.25, 0.75), 2)]).toEqual([1, 0.75]);
  });

  test("zooming into a single overview bin resolves individual positive and negative peaks", () => {
    const samples = new Float32Array(480_000);
    samples[10] = -1;
    samples[120] = 0.25;
    const detail = bars(overviewPeaks(samples), 0, 144 / samples.length, samples);
    expect(detail).toContain("M10.5 2v96");
    expect(detail).toContain("M60.5 48v4");
    expect(detail).toContain("M120.5 25v50");
  });

  test("a brief hit stands above silence but below a sustained sound with the same peak", () => {
    const waveform = new Float32Array(BAR_COUNT * 16);
    waveform[6] = -0.8;
    waveform.fill(0.8, 16, 32);
    const [hit, sustained, silence] = heights(bars(waveform));
    expect(hit!).toBeGreaterThan(silence!);
    expect(sustained!).toBeGreaterThan(hit! * 2);
  });

  test("the example fills twelve seconds without clipping", () => {
    const { samples, sampleRate } = phrase();
    expect(samples.length).toBe(12 * sampleRate);
    for (const peak of peaks(samples, 12)) {
      expect(peak).toBeGreaterThan(0);
      expect(peak).toBeLessThan(1);
    }
  });

  test("the demo has distinct highs and lows in both the overview and the initial trim", () => {
    const { samples, sampleRate } = phrase();
    const waveform = overviewPeaks(samples);
    const { start, end } = initialSelection(samples.length / sampleRate);
    for (const path of [bars(waveform), bars(waveform, start, end, samples)]) {
      const levels = heights(path);
      expect(levels.filter(h => h < 40).length).toBeGreaterThan(BAR_COUNT / 10);
      expect(levels.filter(h => h > 75).length).toBeGreaterThan(BAR_COUNT / 10);
    }
  });

  test("rounding carries hundredths through a minute boundary", () => {
    expect(timestamp(59.999)).toBe("01:00.00");
    expect(timestamp(125.03)).toBe("02:05.03");
  });
});
