import { describe, expect, test } from "bun:test";
import { dateOf, dayOf, drag, firstDayOf, monthStart, press, release, sameDate, sameDateIn, weekOf, type Pick } from "./dates";

const iso = (day: number) => dateOf(day).toISOString().slice(0, 10);

describe("days", () => {
  test("weeks run from Sunday to Saturday", () => {
    const sunday = dayOf(2026, 11, 20);
    expect(dateOf(sunday).getUTCDay()).toBe(0);
    expect(firstDayOf(weekOf(sunday))).toBe(sunday);
    expect(weekOf(sunday + 6)).toBe(weekOf(sunday));
    expect(weekOf(sunday + 7)).toBe(weekOf(sunday) + 1);
    expect(weekOf(sunday - 1)).toBe(weekOf(sunday) - 1);
  });

  test("months turn over the year", () => {
    expect(iso(monthStart(dayOf(2026, 11, 23), 1))).toBe("2027-01-01");
    expect(iso(monthStart(dayOf(2027, 0, 4), -1))).toBe("2026-12-01");
  });

  test("a date a shorter month lacks becomes its last", () => {
    expect(iso(sameDate(dayOf(2027, 0, 31), 1))).toBe("2027-02-28");
    expect(iso(sameDate(dayOf(2028, 0, 31), 1))).toBe("2028-02-29");
    expect(iso(sameDate(dayOf(2027, 2, 31), -1))).toBe("2027-02-28");
    expect(iso(sameDate(dayOf(2027, 0, 15), 1))).toBe("2027-02-15");
  });

  test("a day of a neighbouring month finds its date in the month on show", () => {
    expect(iso(sameDateIn(dayOf(2026, 10, 1), dayOf(2026, 9, 31)))).toBe("2026-11-30");
    expect(iso(sameDateIn(dayOf(2026, 10, 1), dayOf(2027, 0, 2)))).toBe("2026-11-02");
  });
});

describe("choosing days", () => {
  const chosen: Pick = { range: { start: 10, end: 14 }, anchor: 10, open: false };

  test("a drag runs either way from where it began", () => {
    const pressed = press(chosen, 20);
    expect(drag(pressed, 23).range).toEqual({ start: 20, end: 23 });
    expect(drag(pressed, 17).range).toEqual({ start: 17, end: 20 });
  });

  test("either end can be picked up, and carried past the other", () => {
    expect(drag(press(chosen, 14), 18).range).toEqual({ start: 10, end: 18 });
    expect(drag(press(chosen, 10), 12).range).toEqual({ start: 12, end: 14 });
    expect(drag(press(chosen, 10), 17).range).toEqual({ start: 14, end: 17 });
  });

  test("two taps choose a range, and a third starts over", () => {
    const first = release(press(chosen, 20));
    expect(first).toMatchObject({ range: { start: 20, end: 20 }, open: true });
    const second = release(press(first, 16));
    expect(second).toMatchObject({ range: { start: 16, end: 20 }, open: false });
    expect(release(press(second, 3))).toMatchObject({ range: { start: 3, end: 3 }, open: true });
  });

  test("tapping one day twice chooses that day", () => {
    const once = release(press(chosen, 20));
    expect(release(press(once, 20))).toMatchObject({ range: { start: 20, end: 20 }, open: false });
  });
});
