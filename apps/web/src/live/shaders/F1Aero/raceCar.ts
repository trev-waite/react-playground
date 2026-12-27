import { clamp } from "./maths";

// What the driver's controls do: a point-mass car with a hybrid power unit,
// driven around a short lap by hand or by an autopilot.
const ease = (from: number, to: number, dt: number, time: number) => from + (to - from) * (1 - Math.exp(-dt / time));

type Kind = "button" | "toggle" | "dial" | "thumb" | "paddle" | "lever" | "screen";
// Positions are pixels in the front-on reference photograph, 1584 wide.
export const controls = [
  { id: "minus", name: "Minus", kind: "button", at: [273, 118], size: 31, about: "Lowers the last dial you turned" },
  { id: "plus", name: "Plus", kind: "button", at: [1307, 118], size: 31, about: "Raises the last dial you turned" },
  { id: "boost", name: "Boost", kind: "button", at: [464, 317], size: 30, about: "Full electric power" },
  { id: "anti", name: "Anti-stall", kind: "button", at: [422, 446], size: 30, about: "Opens the clutch before the engine stalls" },
  { id: "mark", name: "Mark", kind: "button", at: [431, 564], size: 30, about: "Flags this moment in the data" },
  { id: "neutral", name: "Neutral", kind: "button", at: [490, 682], size: 30, about: "Selects neutral" },
  { id: "limiter", name: "Pit limiter", kind: "button", at: [1116, 317], size: 30, about: "Holds 80 km/h in the pit lane" },
  { id: "cancel", name: "Cancel", kind: "button", at: [1158, 446], size: 30, about: "Clears every active mode" },
  { id: "recharge", name: "Force recharge", kind: "button", at: [1149, 564], size: 30, about: "Charges the battery at full throttle" },
  { id: "confirm", name: "Confirm", kind: "button", at: [1090, 682], size: 30, about: "Answers the pit wall" },
  { id: "radio", name: "Radio", kind: "toggle", at: [398, 146], size: 34, about: "Talks to the pit wall" },
  { id: "launch", name: "Launch", kind: "toggle", at: [1182, 146], size: 34, about: "Arms the start. Pull a clutch paddle to go" },
  { id: "charge", name: "Lift-off charge", kind: "dial", at: [613, 605], size: 56, min: 2, max: 14, about: "Battery charging off the throttle" },
  { id: "strategy", name: "Strategy", kind: "dial", at: [790, 628], size: 66, min: 1, max: 14, about: "Electric power spent on the throttle" },
  { id: "harvest", name: "Brake harvest", kind: "dial", at: [967, 605], size: 56, min: 2, max: 14, about: "Battery charging under braking" },
  { id: "entry", name: "Entry differential", kind: "thumb", at: [150, 206], size: 44, min: 1, max: 12, about: "Rear axle locking into the corner" },
  { id: "mid", name: "Mid-corner differential", kind: "thumb", at: [1430, 206], size: 44, min: 1, max: 12, about: "Rear axle locking at the apex" },
  { id: "balance", name: "Brake balance", kind: "thumb", at: [338, 315], size: 50, min: 1, max: 12, about: "Braking share on the front axle" },
  { id: "exit", name: "Exit differential", kind: "thumb", at: [1242, 315], size: 50, min: 1, max: 12, about: "Rear axle locking out of the corner" },
  { id: "migration", name: "Brake migration", kind: "thumb", at: [300, 492], size: 42, min: 1, max: 12, about: "Moves balance rearward as you release the pedal" },
  { id: "engineBrake", name: "Engine braking", kind: "thumb", at: [1280, 492], size: 42, min: 1, max: 12, about: "Engine drag off the throttle" },
  { id: "down", name: "Downshift", kind: "paddle", at: [262, 372], size: 40, about: "One gear down" },
  { id: "up", name: "Upshift", kind: "paddle", at: [1318, 372], size: 40, about: "One gear up" },
  { id: "clutchLeft", name: "Left clutch", kind: "paddle", at: [322, 850], size: 50, about: "Opens the clutch. Pull again to close it" },
  { id: "clutchRight", name: "Right clutch", kind: "paddle", at: [1258, 850], size: 50, about: "Opens the clutch. Pull again to close it" },
  { id: "straightLeft", name: "Left straight-mode lever", kind: "lever", at: [318, 134], size: 40, about: "Opens both wings until you brake" },
  { id: "straightRight", name: "Right straight-mode lever", kind: "lever", at: [1262, 134], size: 40, about: "Opens both wings until you brake" },
  { id: "page", name: "Display page", kind: "screen", at: [790, 280], size: 226, about: "Race, tyres and energy" },
] as const satisfies readonly {
  id: string;
  name: string;
  kind: Kind;
  at: readonly [number, number];
  size: number;
  min?: number;
  max?: number;
  about: string;
}[];
export type ControlId = (typeof controls)[number]["id"];
export type DialId = Extract<(typeof controls)[number], { max: number }>["id"];
export const isDial = (id: ControlId): id is DialId => "max" in controls.find(c => c.id === id)!;
const pages = ["Race", "Tyres", "Energy"] as const;
export const pageName = (car: RaceCar) => pages[car.state.page]!;
/** How far the wheel turns either way, in radians. */
export const wheelLock = 1.2;

// Lap distance in metres, corner speed in km/h and steering direction.
const lap = [
  [880, 0, 0],
  [90, 96, 1],
  [70, 0, 0],
  [80, 118, -1],
  [420, 0, 0],
  [170, 205, 1],
  [260, 0, 0],
  [110, 132, -1],
  [760, 0, 0],
  [80, 88, -1],
  [330, 0, 0],
  [220, 246, 1],
  [190, 0, 0],
  [130, 158, 1],
  [510, 0, 0],
  [100, 110, -1],
] as const;
function section(at: number) {
  let start = 0;
  for (const [i, [length]] of lap.entries()) {
    if (at < start + length) return { i, start };
    start += length;
  }
  return { i: 0, start: 0 };
}
// How hard the lap turns at a distance around it. Positive bends right.
function bendAt(distance: number) {
  const at = distance % lapLength,
    { i, start } = section(at),
    [length, corner, side] = lap[i]!;
  return corner && side * Math.sin((Math.PI * (at - start)) / length) * clamp(115 / Math.max(80, corner), 0.2, 1.3);
}
export const roadPoints = 10;
export const roadSpacing = 20; // m
const lapLength = lap.reduce((sum, [length]) => sum + length, 0);
export const batterySize = 4; // MJ
const fieldBase = [7.52, 4.31, 0, 2.77, 3.68];

// FIA C5.2.8, in kW and km/h: normal running, then with a car within a second ahead.
export function motorLimit(speed: number, overtaking: boolean) {
  const curve = overtaking ? 7100 - 20 * speed : speed < 340 ? 1800 - 5 * speed : 6900 - 20 * speed;
  return clamp(curve, 0, 350);
}

type Aero = { drag: number; downforce: number };
// Each shape's forces per unit of dynamic pressure, in square metres.
type Shapes = { corner: Aero; straight: Aero };

// `ratio` is crank turns per wheel turn.
export function raceCar(ratio: (gear: number) => number, wheelRadius: number) {
  const fresh = () => ({
    auto: true,
    speed: 61,
    gear: 5,
    rpm: 10000,
    throttle: 0,
    brake: 0,
    steer: 0,
    // Where the drawn wheel points. It waits while a control is being used.
    wheel: 0,
    distance: 120,
    lapNumber: 12,
    lapTime: 2.1,
    lastLap: 78.431,
    delta: -0.05,
    battery: 2.6,
    motor: 0,
    deployed: 0,
    harvested: 0,
    trace: [] as number[],
    tyres: [86, 88, 91, 95],
    straight: false,
    flap: 0,
    boost: false,
    limiter: false,
    recharge: false,
    anti: true,
    stalled: false,
    clutch: false,
    radio: false,
    launch: false,
    page: 0,
    gap: 1.6,
    dials: {
      charge: 6,
      strategy: 6,
      harvest: 9,
      entry: 4,
      mid: 5,
      balance: 6,
      exit: 3,
      migration: 4,
      engineBrake: 8,
    } as Record<DialId, number>,
    selected: "balance" as DialId,
    notice: null as { title: string; value: string; until: number } | null,
    pressed: {} as Partial<Record<ControlId, number>>,
    clock: 0,
    // Whether the visitor has changed anything since it was last fresh.
    touched: false,
  });
  const car = fresh();
  type Car = typeof car;
  let clipping = false,
    following = 1,
    gripped = false,
    sampled = 0,
    held = 0,
    reply = 0,
    shape: Shapes = { corner: { drag: 1.25, downforce: 3.9 }, straight: { drag: 0.85, downforce: 2.4 } };
  const listeners = new Set<() => void>();
  let version = 0,
    presses = 0,
    told = 0;
  function tell() {
    version++;
    told = car.clock;
    for (const listener of listeners) listener();
  }
  const changed = (touched = true) => {
    car.touched = touched;
    presses++;
    tell();
  };
  const say = (title: string, value: string, time = 1.8) => {
    car.notice = { title, value, until: car.clock + time };
  };
  const rpmIn = (gear: number, speed = car.speed) => (speed / wheelRadius) * ratio(gear) * (60 / (2 * Math.PI));
  const overtaking = () => car.gap < 1;
  function shift(gear: number) {
    if (car.stalled && gear > 0) return say("ENGINE", "STALLED");
    if (gear < 0 || gear > 8) return;
    if (gear > 0 && rpmIn(gear) > 13200) return say("SHIFT", "REFUSED");
    car.gear = gear;
    held = car.clock + 2.2;
  }
  function restart() {
    car.stalled = false;
    car.gear = 0;
    car.rpm = 4600;
    say("ENGINE", "RESTART");
  }
  const show: Record<DialId, (n: number) => string> = {
    charge: n => (n === 2 ? "DEF" : String(n)),
    harvest: n => (n === 2 ? "DEF" : String(n)),
    strategy: String,
    entry: String,
    mid: String,
    exit: String,
    migration: String,
    engineBrake: String,
    balance: () => frontShare().toFixed(1) + "%",
  };
  const frontShare = () => 53 + 0.5 * car.dials.balance;
  function turn(id: DialId, value: number) {
    const spec = controls.find(c => c.id === id) as { min: number; max: number; name: string };
    car.dials[id] = clamp(Math.round(value), spec.min, spec.max);
    car.selected = id;
    say(spec.name.toUpperCase(), show[id](car.dials[id]));
    changed();
  }
  const onOff = (on: boolean) => (on ? "ON" : "OFF");
  const actions: Record<Exclude<ControlId, DialId>, () => void> = {
    minus: () => turn(car.selected, car.dials[car.selected] - 1),
    plus: () => turn(car.selected, car.dials[car.selected] + 1),
    boost() {
      car.boost = !car.boost;
      if (car.boost) car.recharge = false;
      say(overtaking() ? "OVERTAKE" : "BOOST", onOff(car.boost));
    },
    anti() {
      car.anti = !car.anti;
      say("ANTI-STALL", onOff(car.anti));
    },
    mark: () => say("MARK", lapClock(car.lapTime)),
    neutral() {
      if (car.stalled) return restart();
      shift(0);
      say("GEAR", "NEUTRAL");
    },
    limiter() {
      car.limiter = !car.limiter;
      say("PIT LIMITER", onOff(car.limiter));
    },
    cancel() {
      car.boost = car.recharge = car.limiter = car.radio = car.launch = car.straight = false;
      reply = 0;
      say("MODES", "CLEARED");
    },
    recharge() {
      car.recharge = !car.recharge;
      if (car.recharge) car.boost = false;
      say("RECHARGE", onOff(car.recharge));
    },
    confirm() {
      say(reply < 0 ? "BOX" : "MESSAGE", reply < 0 ? "CONFIRMED" : "RECEIVED");
      reply = 0;
    },
    radio() {
      car.radio = !car.radio;
      reply = car.radio ? car.clock + 1.6 : 0;
      say("RADIO", car.radio ? "OPEN" : "CLOSED");
    },
    launch() {
      if (!car.launch && car.speed > 3) return say("LAUNCH", "STOP FIRST");
      if (car.stalled) restart();
      car.launch = !car.launch;
      say("LAUNCH", car.launch ? "ARMED" : "OFF");
    },
    straightLeft: straight,
    straightRight: straight,
    down: () => shift(car.gear - 1),
    up: () => shift(car.gear + 1),
    clutchLeft: clutch,
    clutchRight: clutch,
    page() {
      car.page = (car.page + 1) % pages.length;
    },
  };
  function straight() {
    car.straight = !car.straight;
    say("STRAIGHT MODE", car.straight ? "OPEN" : "CLOSED", 1);
  }
  function clutch() {
    if (car.stalled) return restart();
    if (car.launch) {
      car.launch = false;
      car.gear = 1;
      car.brake = 0;
      car.throttle = 1;
      say("LAUNCH", "GO");
    } else {
      car.clutch = !car.clutch;
      say("CLUTCH", car.clutch ? "OPEN" : "CLOSED");
    }
  }
  function press(id: ControlId) {
    car.pressed[id] = car.clock;
    if (isDial(id)) {
      const spec = controls.find(c => c.id === id) as { min: number; max: number };
      turn(id, car.dials[id] >= spec.max ? spec.min : car.dials[id] + 1);
    } else actions[id]();
    changed();
  }
  // Brake for whichever corner ahead asks for it first.
  function autopilot(dt: number) {
    const at = car.distance % lapLength;
    const { i, start } = section(at);
    const [length, corner] = lap[i]!;
    let target = corner ? corner / 3.6 : 120,
      ahead = start + length - at;
    for (let k = 1; k < 5; k++) {
      const [next, speed] = lap[(i + k) % lap.length]!;
      if (speed) target = Math.min(target, Math.sqrt((speed / 3.6) ** 2 + 2 * 33 * ahead));
      ahead += next;
    }
    if (car.limiter) target = Math.min(target, 80 / 3.6);
    const error = target - car.speed;
    car.throttle = ease(car.throttle, clamp(0.35 + error * 0.32), dt, 0.09);
    car.brake = ease(car.brake, clamp(-error * 0.34 - 0.12), dt, 0.06);
    car.steer = ease(car.steer, bendAt(at), dt, 0.12);
    // The wings open on the straights and close before the brakes.
    if (!car.limiter) {
      if (car.brake > 0.05 || corner) car.straight = false;
      else if (length > 400 && at - start > 60 && car.throttle > 0.9) car.straight = true;
    }
    if (car.stalled) restart();
    if (car.clock < held || car.clutch) return;
    if (car.gear === 0) car.gear = 1;
    while (car.gear < 8 && rpmIn(car.gear) > 11900) car.gear++;
    while (car.gear > 1 && rpmIn(car.gear - 1) < (car.gear === 2 ? 7600 : 11000)) car.gear--;
  }
  function advance(dt: number) {
    car.clock += dt;
    if (car.auto) autopilot(dt);
    if (!gripped) car.wheel = ease(car.wheel, car.steer, dt, 0.05);
    following = ease(following, car.auto ? 1 : 0, dt, 0.4);
    if (car.brake > 0.05) car.straight = false;
    car.flap = Math.abs(car.flap - (car.straight ? 100 : 0)) < 0.5 ? (car.straight ? 100 : 0) : ease(car.flap, car.straight ? 100 : 0, dt, 0.09);
    const kmh = car.speed * 3.6,
      open = car.flap / 100;
    const drag = shape.corner.drag + (shape.straight.drag - shape.corner.drag) * open,
      downforce = shape.corner.downforce + (shape.straight.downforce - shape.corner.downforce) * open;
    const q = 0.5 * 1.225 * car.speed ** 2,
      mass = 800,
      grip = 1.65 * (mass * 9.81 + q * downforce);
    const driven = car.gear > 0 && !car.clutch && !car.stalled && !car.launch;
    // The clutch slips from rest until the wheels match the idle speed.
    const wheelRpm = driven ? rpmIn(car.gear) : 0;
    let throttle = car.throttle;
    if (car.limiter) throttle *= clamp((81 - kmh) / 4);
    if (wheelRpm > 12600) throttle = 0;
    if (driven && wheelRpm < 2600 && throttle < 0.08) {
      if (car.anti) {
        if (car.gear > 1) car.gear = 1;
      } else {
        car.stalled = true;
        say("ENGINE", "STALLED", 3);
      }
    }
    // Positive motor power drives the wheels. Negative power fills the battery.
    const limit = motorLimit(kmh, car.boost && overtaking());
    if (car.battery > 3.2 || throttle < 0.5) clipping = false;
    else if (car.auto && kmh > 268 && car.battery < 2.6) clipping = true;
    let motor = 0;
    if (driven && !car.stalled) {
      if (car.brake > 0.05) motor = -350 * car.brake * (car.dials.harvest / 14);
      else if (car.recharge && throttle > 0.5) motor = -250;
      else if (car.boost && throttle > 0.2) motor = limit;
        // Near the end of a straight a low battery earns more by charging than by pushing.
      else if (clipping && throttle > 0.6) motor = -200;
      else if (throttle > 0.6) motor = limit * clamp(0.1 + 0.065 * car.dials.strategy) * throttle * (car.auto ? clamp(car.battery / 1.5, 0.2) : 1);
      else if (throttle < 0.2 && kmh > 60) motor = -200 * (car.dials.charge / 14);
    }
    if (motor > 0 && car.battery <= 0) motor = 0;
    if (motor < 0 && car.battery >= batterySize) motor = 0;
    if (car.speed < 5) motor = Math.max(0, motor);
    car.motor = ease(car.motor, motor, dt, 0.05);
    if (Math.abs(car.motor) < 1) car.motor = 0;
    if (car.clock - sampled >= 0.05) {
      sampled = car.clock;
      car.trace.push(car.motor);
      if (car.trace.length > 160) car.trace.shift();
    }
    const energy = (car.motor * dt) / 1000;
    car.battery = clamp(car.battery - (energy > 0 ? energy / 0.95 : energy * 0.95), 0, batterySize);
    if (energy > 0) car.deployed += energy;
    else car.harvested -= energy;
    const engine = driven ? 400 * throttle : 0;
    const drive = Math.min(((engine + Math.max(car.motor, throttle > 0.5 ? car.motor : 0)) * 1000) / Math.max(car.speed, 9), 0.6 * grip);
    const coasting = driven && throttle < 0.05 ? 60 * car.dials.engineBrake : 0;
    const slow = q * drag + car.brake * grip + (car.speed > 0.1 ? 180 + coasting : 0);
    car.speed = Math.max(0, car.speed + ((drive - slow) / mass) * dt);
    if (car.speed < 0.15 && car.throttle < 0.02) car.speed = 0;
    const idle = car.stalled ? 0 : car.launch ? 10800 : driven ? 4200 : 4200 + 8000 * car.throttle;
    car.rpm = ease(car.rpm, driven ? Math.max(idle, wheelRpm) : idle, dt, 0.045);
    car.distance += car.speed * dt;
    car.lapTime += dt;
    if (car.distance >= lapLength) {
      car.distance -= lapLength;
      car.delta = car.lapTime - car.lastLap;
      car.lastLap = car.lapTime;
      car.lapTime = car.deployed = car.harvested = 0;
      car.lapNumber = (car.lapNumber % 57) + 1;
    }
    const share = frontShare() / 100,
      load = Math.abs(car.steer) * clamp(car.speed / 60);
    const heat = [share, share, 1 - share, 1 - share].map(
      (part, i) => 78 + 34 * car.brake * part + 26 * load * ((i % 2 === 0) === car.steer > 0 ? 1 : 0.5) + (i > 1 ? 9 * car.throttle : 0),
    );
    car.tyres = car.tyres.map((t, i) => ease(t, heat[i]!, dt, 9));
    if (reply > 0 && car.clock > reply) {
      reply = -1;
      car.radio = false;
      say("PIT WALL", "BOX BOX", 5);
    }
    if (car.notice && car.clock > car.notice.until) car.notice = null;
  }
  return {
    state: car as Readonly<Car>,
    press,
    turn,
    aero(next: Shapes) {
      shape = next;
    },
    set(next: Partial<Pick<Car, "throttle" | "brake" | "steer" | "gap" | "auto">>) {
      if ("throttle" in next || "brake" in next || "steer" in next) car.auto = false;
      Object.assign(car, next);
      if ("steer" in next) car.wheel = car.steer;
      if (next.auto) car.clutch = car.launch = false;
      changed();
    },
    reset() {
      Object.assign(car, fresh());
      held = reply = told = sampled = 0;
      clipping = false;
      changed(false);
    },
    grip(held: boolean) {
      gripped = held;
    },
    // Short fixed steps keep the clutch, brakes and motor stable at any frame rate.
    step(seconds: number) {
      let left = Math.min(seconds, 0.1);
      while (left > 1e-6) {
        const dt = Math.min(left, 1 / 120);
        advance(dt);
        left -= dt;
      }
      if (car.clock - told > 0.1) tell();
    },
    overtaking,
    frontShare,
    // The road ahead as pairs of sideways offset in metres and curvature.
    // By hand, it bends the way the driver steers.
    road() {
      const points = new Float32Array(2 * roadPoints),
        step = roadSpacing / 5;
      let heading = 0,
        offset = 0;
      for (let i = 0; i < 5 * roadPoints; i++) {
        const bend = 0.024 * (following * bendAt(car.distance + i * step) + (1 - following) * car.steer);
        if (i % 5 === 0) points.set([offset, bend], (2 * i) / 5);
        offset -= (heading + (bend * step) / 2) * step;
        heading += bend * step;
      }
      return points;
    },
    // The gaps the display lists, relative to this car.
    field: () => fieldBase.map((gap, i) => (i === 1 ? car.gap : gap + 0.12 * Math.sin(car.clock * 0.13 + i))),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    version: () => version,
    // Counts deliberate changes, which the display shows at once.
    presses: () => presses,
  };
}
export type RaceCar = ReturnType<typeof raceCar>;
export function lapClock(seconds: number) {
  const whole = Math.floor(seconds / 60);
  return whole + ":" + (seconds - whole * 60).toFixed(3).padStart(6, "0");
}
