import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { RollingNumber } from "@/live/kit/RollingNumber/RollingNumber";
import { Stage } from "@/live/kit/Stage/Stage";
import { useShowcaseSteps } from "@/live/kit/useShowcaseSteps";
import {
  WEEK,
  WEEKS_SHOWN,
  between,
  dateOf,
  drag,
  firstDayOf,
  localDate,
  localDay,
  monthStart,
  press,
  release,
  sameDate,
  sameDateIn,
  weekOf,
  type Pick,
  type Range,
} from "./dates";
import { startPour } from "./pour";
import styles from "./DayRange.module.css";

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
/** Weeks kept ready above and below the month on show, so there is something to scroll through on the way to the next. */
const SPARE_WEEKS = 6;
/** How far a finger moves before it counts as a drag, in pixels, and how long it rests before it counts as a hold. */
const SLOP = 6;
const HOLD_MS = 260;
/** What the calendar chooses for itself in a grid: months on from this one, week and weekday, then days after that. */
const SHOW_REST_MS = 2300;
const SHOWS = [
  { months: 0, week: 1, weekday: 4, days: 12 },
  { months: 0, week: 3, weekday: 1, days: 4 },
  { months: 0, week: 1, weekday: 2, days: 19 },
  { months: 1, week: 1, weekday: 5, days: 3 },
  { months: 1, week: 2, weekday: 1, days: 11 },
];

const format = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
  return (day: number) => formatter.format(dateOf(day));
};
const monthName = format({ month: "long", year: "numeric" });
const shortDate = format({ month: "short", day: "numeric" });
const fullDate = format({ weekday: "long", month: "long", day: "numeric", year: "numeric" });

function shown(thisMonth: number, index: number): { month: number; range: Range } {
  const { months, week, weekday, days } = SHOWS[index % SHOWS.length]!;
  const month = monthStart(thisMonth, months);
  const start = firstDayOf(weekOf(month) + week) + weekday;
  return { month, range: { start, end: start + days } };
}

function describe({ start, end }: Range): string {
  return start === end ? shortDate(start) : `${shortDate(start)} – ${shortDate(end)}`;
}

type Dates = { start: Date; end: Date };

type DayRangeProps = {
  /** The first and last day chosen to begin with. Without it, a stretch of this month. */
  defaultRange?: Dates;
  /** Runs with the first and last day each time a new range is finished, not while one is being drawn. */
  onChange?: (range: Dates) => void;
};

type Gesture = { id: number; x: number; y: number; day: number; touch: boolean; picking: boolean; before: Pick };

export function DayRange({ defaultRange, onChange }: DayRangeProps) {
  const [now] = useState(() => localDay(new Date()));
  const thisMonth = monthStart(now);
  const [turned, setTurned] = useState(1);
  const [pick, setPick] = useState<Pick>(() => {
    const range = defaultRange ? between(localDay(defaultRange.start), localDay(defaultRange.end)) : shown(thisMonth, 0).range;
    return { range, anchor: range.start, open: false };
  });
  const [month, setMonth] = useState(() => monthStart(pick.range.start));
  const [held, setHeld] = useState(false);
  const [focused, setFocused] = useState(pick.range.start);
  const latest = useRef(pick);
  /** The range a parent last knew of: the one it gave, or the last one reported to it. */
  const known = useRef(defaultRange && pick.range);
  const calendarRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLDivElement>(null);
  const pour = useRef<ReturnType<typeof startPour>>(null);
  const gesture = useRef<Gesture>(null);
  const hold = useRef<ReturnType<typeof setTimeout>>(undefined);
  const requestFocus = useRef(false);

  const [origin] = useState(() => weekOf(month));
  const firstWeek = weekOf(month);
  const { range } = pick;
  const nights = range.end - range.start;
  const nextMonth = monthStart(month, 1);

  const goal = useEffectEvent(() => ({ range, week: firstWeek, held }));
  useLayoutEffect(() => {
    const calendar = calendarRef.current;
    const ink = inkRef.current;
    if (!calendar || !ink) return;
    const tapes = Array.from(calendar.querySelectorAll<HTMLElement>(`.${styles.tape}`));
    const poured = startPour({ calendar, ink, tapes }, origin, goal());
    pour.current = poured;
    return () => {
      pour.current = null;
      poured.stop();
    };
  }, [origin]);

  useLayoutEffect(() => {
    pour.current?.show({ range, week: firstWeek, held });
  }, [range, firstWeek, held]);

  function update(next: Pick) {
    latest.current = next;
    setPick(next);
  }

  function finish(next: Pick) {
    update(next);
    const { start, end } = next.range;
    if (next.open || (start === known.current?.start && end === known.current.end)) return;
    known.current = next.range;
    onChange?.({ start: localDate(start), end: localDate(end) });
  }

  function turnTo(next: number) {
    if (next === month) return;
    setTurned(next > month ? 1 : -1);
    setMonth(next);
  }

  function turn(months: number) {
    const next = monthStart(month, months);
    turnTo(next);
    setFocused(sameDateIn(next, focused));
  }

  useShowcaseSteps(calendarRef, {
    take(step) {
      if (step) {
        const next = shown(thisMonth, step);
        turnTo(next.month);
        update({ range: next.range, anchor: next.range.start, open: false });
        setFocused(next.range.start);
      }
      return SHOW_REST_MS;
    },
  });

  function dayAt(clientX: number, clientY: number): number {
    const box = calendarRef.current!.getBoundingClientRect();
    const column = Math.floor(((clientX - box.left) / box.width) * WEEK);
    const row = Math.floor(((clientY - box.top) / box.height) * WEEKS_SHOWN);
    const clamp = (value: number, last: number) => Math.max(0, Math.min(last, value));
    return firstDayOf(firstWeek + clamp(row, WEEKS_SHOWN - 1)) + clamp(column, WEEK - 1);
  }

  function begin(day: number) {
    clearTimeout(hold.current);
    if (gesture.current) gesture.current.picking = true;
    setHeld(true);
    update(press(latest.current, day));
    setFocused(day);
  }

  function choose(day: number) {
    finish(release(press(latest.current, day)));
    setFocused(day);
  }

  function dragTo(day: number) {
    update(drag(latest.current, day));
    setFocused(day);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    const day = dayAt(event.clientX, event.clientY);
    const touch = event.pointerType === "touch";
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, day, touch, picking: false, before: latest.current };
    const onEnd = !pick.open && (day === range.start || day === range.end);
    if (!touch || onEnd) {
      event.currentTarget.setPointerCapture(event.pointerId);
      begin(day);
    } else {
      hold.current = setTimeout(() => begin(day), HOLD_MS);
    }
  }

  /** A finger moving along a week is choosing days; one moving up or down is scrolling the page. */
  const decide = useEffectEvent((x: number, y: number): boolean => {
    const current = gesture.current;
    if (!current) return false;
    if (current.picking) return true;
    const across = Math.abs(x - current.x);
    const down = Math.abs(y - current.y);
    if (Math.max(across, down) < SLOP) return false;
    if (down > across) {
      clearTimeout(hold.current);
      gesture.current = null;
      return false;
    }
    begin(current.day);
    return true;
  });

  useEffect(() => {
    const calendar = calendarRef.current;
    if (!calendar) return;
    const onTouchMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (touch && event.touches.length === 1 && decide(touch.clientX, touch.clientY)) event.preventDefault();
    };
    calendar.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      calendar.removeEventListener("touchmove", onTouchMove);
      clearTimeout(hold.current);
    };
  }, []);

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    if (!current?.picking || current.id !== event.pointerId) return;
    const day = dayAt(event.clientX, event.clientY);
    if (day !== current.day) {
      current.day = day;
      dragTo(day);
    }
  }

  function onPointerEnd(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    if (!current || current.id !== event.pointerId) return;
    clearTimeout(hold.current);
    gesture.current = null;
    setHeld(false);
    if (event.type === "pointercancel") update(current.before);
    else if (current.picking) finish(release(latest.current));
    else choose(current.day);
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const weekday = focused - firstDayOf(weekOf(focused));
    const moves: Record<string, number> = {
      ArrowLeft: focused - 1,
      ArrowRight: focused + 1,
      ArrowUp: focused - WEEK,
      ArrowDown: focused + WEEK,
      Home: focused - weekday,
      End: focused - weekday + WEEK - 1,
      PageUp: sameDate(focused, -1),
      PageDown: sameDate(focused, 1),
    };
    const day = moves[event.key];
    if (day === undefined) return;
    event.preventDefault();
    if (event.shiftKey) finish({ ...drag(latest.current, day), open: false });
    setFocused(day);
    turnTo(monthStart(day));
    requestFocus.current = day !== focused;
  }

  useEffect(() => {
    if (!requestFocus.current) return;
    requestFocus.current = false;
    calendarRef.current?.querySelector<HTMLElement>(`[data-day="${focused}"]`)?.focus({ preventScroll: true });
  }, [focused]);

  const weeks = Array.from({ length: WEEKS_SHOWN + SPARE_WEEKS * 2 }, (_, index) => firstWeek - SPARE_WEEKS + index);
  const daysOf = (week: number) => Array.from({ length: WEEK }, (_, index) => firstDayOf(week) + index);
  const outside = (day: number) => day < month || day >= nextMonth || undefined;

  return (
    <Stage>
      <div className={styles.layout}>
        <div className={styles.header}>
          <h3 className={styles.month} aria-live="polite">
            <span key={month} className={styles.turn} style={{ "--turned": turned } as CSSProperties}>{monthName(month)}</span>
          </h3>
          <button className={styles.arrow} type="button" aria-label="Previous month" onClick={() => turn(-1)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 7-5 5 5 5" /></svg>
          </button>
          <button className={styles.arrow} type="button" aria-label="Next month" onClick={() => turn(1)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 7 5 5-5 5" /></svg>
          </button>
        </div>
        <div className={styles.weekdays} aria-hidden="true">
          {WEEKDAYS.map(name => <span key={name}>{name}</span>)}
        </div>
        <div
          ref={calendarRef}
          className={styles.calendar}
          role="group"
          aria-label={`Choose days in ${monthName(month)}`}
          data-held={held || undefined}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
        >
          <div className={styles.tape}>
            {weeks.map(week => (
              <div
                key={week}
                className={styles.week}
                style={{ "--week": week - origin } as CSSProperties}
                inert={week < firstWeek || week >= firstWeek + WEEKS_SHOWN}
              >
                {daysOf(week).map(day => (
                  <button
                    key={day}
                    type="button"
                    className={styles.day}
                    data-day={day}
                    data-outside={outside(day)}
                    data-today={day === now || undefined}
                    tabIndex={day === focused ? 0 : -1}
                    aria-label={fullDate(day)}
                    aria-pressed={day >= range.start && day <= range.end}
                    aria-current={day === now ? "date" : undefined}
                    onKeyDown={onKeyDown}
                    onClick={event => {
                      if (event.detail === 0) choose(day);
                    }}
                  >
                    {dateOf(day).getUTCDate()}
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div ref={inkRef} className={styles.ink} aria-hidden="true">
            <div className={styles.tape}>
              {weeks.map(week => (
                <div key={week} className={styles.week} style={{ "--week": week - origin } as CSSProperties}>
                  {daysOf(week).map(day => (
                    <span key={day} className={styles.day} data-today={day === now || undefined} data-focused={day === focused || undefined}>
                      {dateOf(day).getUTCDate()}
                    </span>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
        <p className={styles.spoken} role="status">
          {held ? "" : `${describe(range)}, ${nights} ${nights === 1 ? "night" : "nights"}`}
        </p>
        <div className={styles.summary} aria-hidden="true">
          <span>{describe(range)}</span>
          <span className={styles.nights}>
            <RollingNumber value={nights} />
            <span>night<span data-single={nights === 1 || undefined}>s</span></span>
          </span>
        </div>
      </div>
    </Stage>
  );
}
