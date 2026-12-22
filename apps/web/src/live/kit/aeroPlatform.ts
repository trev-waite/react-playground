// Sprung platform and axle loads for the F1 aero models. Positions are in
// metres with the rear axle at x = 0 and positive x downstream. Ride
// heights are in mm.

const gravity = 9.81;
// 2026 minimum mass including the driver (768 kg) plus a mid-race fuel load.
const mass = 800;
// Heave wheel rate per corner. Teams do not publish theirs. From 55 mm
// static, this estimate lowers the throat about 16 mm at 240 km/h.
const wheelRate = 450e3;
// The MCL40 runs about 150 mm inside the 3.4 m limit.
export const wheelbase = 3.25;
// Skid blocks centre on the plank, about 1.5 m ahead of the rear axle.
const plankX = -1.5;
// Titanium skid blocks on asphalt.
const plankFriction = 0.4;

// Four corners, each a spring in series with a tyre whose rate follows
// from the static deflection under a quarter of the car's weight.
export function heaveStiffness(tyreDeflection: number) {
  const tyre = (mass * gravity) / 4 / tyreDeflection;
  return 4 / (1 / wheelRate + 1 / tyre);
}

// Illinois false position on a bracket where f(lo) > 0 > f(hi).
function root<T>(lo: number, hi: number, f: (h: number) => [number, T], low: [number, T], high: [number, T]) {
  let [fLo, a] = low,
    [fHi, b] = high,
    side = 0;
  for (let i = 0; i < 32 && hi - lo > 0.002; i++) {
    const h = (lo * fHi - hi * fLo) / (fHi - fLo);
    const [value, solution] = f(h);
    if (Math.abs(value) < 0.002) return { h, solution };
    if (value > 0) {
      lo = h;
      fLo = value;
      a = solution;
      if (side === 1) fHi /= 2;
      side = 1;
    } else {
      hi = h;
      fHi = value;
      b = solution;
      if (side === -1) fLo /= 2;
      side = -1;
    }
  }
  return Math.abs(fLo) < Math.abs(fHi) ? { h: lo, solution: a } : { h: hi, solution: b };
}

type Platform = {
  // Static ride height, level front to rear.
  rest: number;
  // Clearance at the skid block when it reaches the road.
  contact: number;
  // Total vertical rate in N/m, split equally between the axles.
  stiffness: number;
  // Load centres where the floor and the front wing read their clearance.
  throat: number;
  wing: number;
};
type Axles = { front: number; rear: number };

// Each axle compresses under its own aero load, so the car heaves and
// pitches. For a given front share the clearance everywhere is linear in
// the throat clearance, which reduces each pass to one bracketed root.
// The front share is then updated from the new loads until it settles.
export function settle<T>(
  { rest, contact, stiffness, throat, wing }: Platform,
  solve: (ride: number, wingRide: number) => T,
  axles: (solution: T) => Axles,
) {
  const k = stiffness / 2;
  const reach = (x: number) => -x / wheelbase;
  const lever = reach(plankX);
  const line = (front: number, rear: number, x: number) => rear + (front - rear) * reach(x);
  const sum = (solution: T) => {
    const { front, rear } = axles(solution);
    return front + rear;
  };
  const axleRides = (loads: Axles, plank: number) => {
    const sprung = tyreLoads(loads, plank);
    return { front: rest - (1000 * sprung.front) / k, rear: rest - (1000 * sprung.rear) / k };
  };
  let share = 0.42,
    guess = rest,
    grounded = false;
  let result: { front: number; rear: number; solution: T; plank: number } | undefined;
  // Every pass places the static car identically, so solve it once.
  const resting = solve(rest, rest);
  for (let pass = 0; pass < 6; pass++) {
    const per = (x: number) => 1 - share + (2 * share - 1) * reach(x);
    const at = (h: number, x: number) => rest - (per(x) / per(throat)) * (rest - h);
    const f = (h: number): [number, T] => {
      const solution = solve(h, at(h, wing));
      return [rest - h - (1000 * sum(solution) * per(throat)) / k, solution];
    };
    // Throat clearance at which the skid block reaches the road.
    const touch = rest - ((rest - contact) * per(throat)) / per(plankX);
    let ride: number, solution: T;
    const top: [number, T] = [rest - rest - (1000 * sum(resting) * per(throat)) / k, resting];
    if (top[0] >= 0) [ride, solution] = [rest, top[1]];
    else {
      // Warm-start later passes near the previous root.
      const near = pass ? Math.max(touch, guess - 1.5) : touch;
      const low = f(near);
      if (low[0] > 0) ({ h: ride, solution } = root(near, rest, f, low, top));
      else {
        const floor = near > touch ? f(touch) : low;
        if (floor[0] <= 0) {
          grounded = true;
          break;
        }
        ({ h: ride, solution } = root(touch, near, f, floor, low));
      }
    }
    const loads = axles(solution);
    result = { ...axleRides(loads, 0), solution, plank: 0 };
    const total = loads.front + loads.rear;
    const next = total ? loads.front / total : share;
    guess = ride;
    if (Math.abs(next - share) < 5e-4) break;
    share = next;
  }
  if (grounded) {
    // The car pivots on the skid block until the springs and the plank
    // reaction carry the load with the block touching the road.
    let front = contact,
      rear = contact;
    for (let i = 0; i < 24; i++) {
      const solution = solve(line(front, rear, throat), line(front, rear, wing));
      const loads = axles(solution);
      const plank = Math.max(
        0,
        ((1 - lever) * loads.rear + lever * loads.front - (stiffness / 2000) * (rest - contact)) /
          ((1 - lever) ** 2 + lever ** 2),
      );
      const next = axleRides(loads, plank);
      const moved = Math.max(Math.abs(next.front - front), Math.abs(next.rear - rear));
      front = mix(front, next.front, 0.7);
      rear = mix(rear, next.rear, 0.7);
      result = { front, rear, solution, plank };
      if (moved < 0.005) break;
    }
  }
  const { front, rear, solution, plank } = result!;
  return {
    ride: line(front, rear, throat),
    wing: line(front, rear, wing),
    skid: line(front, rear, plankX),
    front,
    rear,
    solution,
    plank,
    // Rear-high rake as a slope, in metres per metre.
    rake: (rear - front) / (1000 * wheelbase),
    plankDrag: plankFriction * plank,
  };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

type Lift = { force: number; x: number };
type Drag = { force: number; height: number };
// Moments about the rear contact patch. Drag acting above the road pitches
// the nose up and moves load from the front axle to the rear.
export function axleLoads(lifts: Lift[], drags: Drag[]) {
  let total = 0,
    moment = 0;
  for (const { force, x } of lifts) {
    total += force;
    moment -= force * x;
  }
  for (const { force, height } of drags) moment -= force * height;
  const front = moment / wheelbase;
  return { front, rear: total - front, balance: front / total };
}

// Tyre loads from aero after the plank takes its share at the skid blocks.
export function tyreLoads({ front, rear }: Axles, plank: number) {
  const reach = -plankX / wheelbase;
  return { front: front - plank * reach, rear: rear - plank * (1 - reach) };
}
