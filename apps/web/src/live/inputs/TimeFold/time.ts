export const QUARTER = 15 * 60_000;
export const DAY = 96;

export function snap(step: number) {
  return Math.max(-DAY, Math.min(DAY, Math.round(step)));
}

function timeFormatter(timeZone: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

export function cityClock(timeZone: string) {
  const date = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric" });
  const clock = timeFormatter(timeZone);
  return (instant: number) => ({ date: date.format(instant), time: clock.format(instant) });
}

// Walk absolute time so the scale also skips or repeats the right hour at a clock change.
export function ribbon(timeZone: string, origin: number) {
  const clock = timeFormatter(timeZone);
  const labels: { x: number; text: string }[] = [];
  const strokes = new Map<string, string>();
  for (let x = 0; x <= 3 * DAY; x++) {
    const time = clock.format(origin + (x - DAY * 1.5) * QUARTER);
    const hour = Number(time.slice(0, 2)) + Number(time.slice(3)) / 60;
    const light = -Math.cos(hour * Math.PI / 12);
    const color = light >= 0 ? "#ffac52" : "#858fa7";
    const strength = (Number.isInteger(hour) ? 1 : 0.68) * (0.55 + 0.45 * Math.abs(light));
    const key = color + (Math.round(8 * strength) * 30).toString(16).padStart(2, "0");
    const height = (3 + 43 * Math.abs(light)).toFixed(2);
    strokes.set(key, (strokes.get(key) ?? "") + `M${x} 50v${light >= 0 ? "-" : ""}${height}`);
    if (hour % 6 === 0) labels.push({ x, text: time.slice(0, 2) });
  }
  return { labels, strokes: [...strokes] };
}
