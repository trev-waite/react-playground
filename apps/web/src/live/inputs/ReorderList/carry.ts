import { follow, settled, type Spring } from "@/live/kit/spring";
import { glide } from "@/live/kit/showcase";
import { visibleLoop } from "@/live/kit/visibleLoop";
import { landing, move, placeBeside, withinReach } from "./places";

const HAND_PULL = 42;
const LAND_PULL = 13;
const ROW_PULL = 30;
const LIFT_PULL = 24;
/** This close to its place, in rows, a landing row is down. */
const TOUCHDOWN = 0.03;
/** How much larger a lifted row is, how far it leans per pixel it is pulled aside, and how far it follows sideways. */
const LIFT_SCALE = 0.035;
const LEAN = 0.05;
const SIDEWAYS = 0.18;
/** In a grid the list reorders itself: which place to which, one after another, ending in the order it began. */
const SHOWS = [[0, 3], [2, 0], [4, 1], [3, 0], [2, 4], [1, 2]] as const;
const SHOW_REST_MS = 900;
const SHOW_LIFT_MS = 260;
const SHOW_MOVE_MS = 820;

type Row = { element: HTMLElement; place: Spring; aside: Spring; lift: Spring };

/** Moves the rows of a list. Places are counted in rows from the top, so they hold at any size. */
export function startCarry(list: HTMLElement, elements: Map<string, HTMLElement>, first: readonly string[]) {
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  let order = [...first];
  let height = 1;
  let carried: string | undefined;
  let held = false;
  let at = 0;
  let aside = 0;
  let showing = false;
  let shown = 0;
  let showClock = 0;
  const rows = new Map<string, Row>();
  for (const [id, element] of elements) {
    rows.set(id, { element, place: { at: order.indexOf(id), speed: 0 }, aside: { at: 0, speed: 0 }, lift: { at: 0, speed: 0 } });
  }

  function paint() {
    for (const { element, place, aside, lift } of rows.values()) {
      const x = aside.at;
      element.style.transform =
        `translate(${x.toFixed(2)}px, ${(place.at * height).toFixed(2)}px) rotate(${(x * LEAN).toFixed(3)}deg) scale(${(1 + lift.at * LIFT_SCALE).toFixed(4)})`;
    }
  }

  /** True while any row still moves. */
  function advance(seconds: number): boolean {
    const lead = carried === undefined ? undefined : rows.get(carried)!;
    let moving = false;
    if (lead) {
      const target = held ? withinReach(at, order.length) : at;
      follow(lead.place, target, held ? HAND_PULL : LAND_PULL, seconds);
      const landed = settled(lead.place, target, 0.001);
      if (!held && Math.abs(lead.place.at - target) < TOUCHDOWN) delete lead.element.dataset.carried;
      if (landed && !held) carried = undefined;
      moving = !landed;
    }
    let beside = 0;
    order.forEach((id, index) => {
      const row = rows.get(id)!;
      const isLead = row === lead;
      if (!isLead) {
        const place = lead ? placeBeside(beside++, lead.place.at) : index;
        follow(row.place, place, ROW_PULL, seconds);
        if (!settled(row.place, place, 0.001)) moving = true;
      }
      // A row on its way down keeps its height until it is nearly there.
      const lift = !isLead ? 0 : held ? 1 : Math.min(1, Math.abs(row.place.at - at) * 2);
      const sideways = isLead && held ? aside * SIDEWAYS : 0;
      follow(row.lift, lift, LIFT_PULL, seconds);
      follow(row.aside, sideways, LIFT_PULL, seconds);
      if (!settled(row.lift, lift, 0.002)) moving = true;
      if (!settled(row.aside, sideways, 0.05)) moving = true;
    });
    return moving;
  }

  /** One step of the grid's own reordering: rest, lift, carry, let go. Returns how long to wait, or true to go on. */
  function show(delta: number): number | true {
    const [from, to] = SHOWS[shown % SHOWS.length]!.map(place => Math.min(place, order.length - 1)) as [number, number];
    showClock += delta;
    if (showClock < SHOW_REST_MS) return SHOW_REST_MS - showClock;
    if (!held) lift(order[from]!);
    const t = (showClock - SHOW_REST_MS - SHOW_LIFT_MS) / SHOW_MOVE_MS;
    const { x, y } = glide({ x: 0, y: from }, { x: 0, y: to }, t);
    at = y;
    aside = x;
    if (t >= 1) {
      drop(0);
      showClock = 0;
      shown++;
    }
    return true;
  }

  const loop = visibleLoop(list, (_, delta) => {
    const still = reduced.matches;
    const next = showing && !still ? show(Math.min(delta, 1000)) : false;
    const moving = advance(still ? 10 : Math.min(delta, 50) / 1000);
    paint();
    return moving || next;
  });

  function lift(id: string) {
    if (carried !== undefined) delete rows.get(carried)!.element.dataset.carried;
    carried = id;
    held = true;
    at = rows.get(id)!.place.at;
    aside = 0;
    rows.get(id)!.element.dataset.carried = "";
  }

  function drop(speed: number, to = landing(at, speed, order.length)) {
    if (!held) return;
    const row = rows.get(carried!)!;
    order = move(order, order.indexOf(carried!), to);
    held = false;
    at = to;
    // Slow enough to arrive without passing its place.
    const most = Math.abs(to - row.place.at) * LAND_PULL;
    row.place.speed = Math.sign(to - row.place.at) * Math.min(most, Math.max(0, Math.sign(to - row.place.at) * speed));
  }

  const resize = new ResizeObserver(([entry]) => {
    height = entry!.contentRect.height / order.length;
    paint();
  });
  resize.observe(list);

  return {
    /** Where a row is now, in rows from the top. */
    placeOf: (id: string) => rows.get(id)!.place.at,
    lift(id: string) {
      lift(id);
      loop.wake();
    },
    carry(to: number, sideways: number) {
      at = to;
      aside = sideways;
      loop.wake();
    },
    /** Lets the row go, moving at `speed` rows a second, or sets it down at `to`, unless it is down already. Returns the new order. */
    drop(speed: number, to?: number): string[] {
      drop(speed, to);
      loop.wake();
      return order;
    },
    /** Starts or stops the grid's own reordering. Returns the order it left. */
    show(next: boolean): string[] {
      if (showing && !next && held) drop(0);
      showing = next;
      showClock = 0;
      loop.wake();
      return order;
    },
    stop() {
      resize.disconnect();
      loop.stop();
    },
  };
}
