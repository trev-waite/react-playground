/** Days are whole numbers counted from 1 January 1970, so ranges and weeks are plain arithmetic, free of time zones. */
const DAY_MS = 86_400_000;
/** 1 January 1970 was a Thursday. */
const EPOCH_WEEKDAY = 4;

export const WEEK = 7;
/** Weeks on show: enough for any month, so the calendar never changes height. */
export const WEEKS_SHOWN = 6;

export type Range = { start: number; end: number };

export function dayOf(year: number, month: number, date: number): number {
  return Math.round(Date.UTC(year, month, date) / DAY_MS);
}

/** The day `date` falls on where the visitor is. */
export function localDay(date: Date): number {
  return dayOf(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Midnight at the start of `day` where the visitor is. */
export function localDate(day: number): Date {
  const date = dateOf(day);
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

export function dateOf(day: number): Date {
  return new Date(day * DAY_MS);
}

/** The Sunday-first week `day` falls in, counted from the first. */
export function weekOf(day: number): number {
  return Math.floor((day + EPOCH_WEEKDAY) / WEEK);
}

export function firstDayOf(week: number): number {
  return week * WEEK - EPOCH_WEEKDAY;
}

/** The first day of the month `months` on from the one `day` is in. */
export function monthStart(day: number, months = 0): number {
  const date = dateOf(day);
  return dayOf(date.getUTCFullYear(), date.getUTCMonth() + months, 1);
}

/** The same date as `day` in the month that starts on `month`, or that month's last when it is shorter. */
export function sameDateIn(month: number, day: number): number {
  return Math.min(month + day - monthStart(day), monthStart(month, 1) - 1);
}

/** The same date `months` on, or that month's last when it is shorter. */
export function sameDate(day: number, months: number): number {
  return sameDateIn(monthStart(day, months), day);
}

/** The range from one day to another, whichever comes first. */
export const between = (a: number, b: number): Range => ({ start: Math.min(a, b), end: Math.max(a, b) });

/**
 * A selection being made. `anchor` is the day that stays put while the other end follows. `open` is a first day chosen on
 * its own by a tap, which the next tap turns into a range.
 */
export type Pick = { range: Range; anchor: number; open: boolean };

/** Pressing an end of a range picks that end up; pressing any other day starts again from there, or finishes an open range. */
export function press({ range, anchor, open }: Pick, day: number): Pick {
  if (open) return { range: between(anchor, day), anchor, open };
  if (range.start !== range.end && (day === range.start || day === range.end)) {
    return { range, anchor: day === range.start ? range.end : range.start, open };
  }
  return { range: { start: day, end: day }, anchor: day, open };
}

export function drag(pick: Pick, day: number): Pick {
  return { ...pick, range: between(pick.anchor, day) };
}

/** Letting go on a single day leaves the range open, unless it was open already. */
export function release(pick: Pick): Pick {
  return { ...pick, open: !pick.open && pick.range.start === pick.range.end };
}
