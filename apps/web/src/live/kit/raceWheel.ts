import { batterySize, controls, isDial, lapClock, pages, type ControlId, type RaceCar } from "./raceCar";

// A steering wheel modelled on photographs of the 2026 McLaren's. Local axes:
// a to the driver's right, b up the wheel, c towards the driver, in metres.
type V = [number, number, number];
type Px = readonly [number, number];
const { PI, cos, sin, abs, min, max, hypot, sign } = Math;
const tau = 2 * PI;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a = 0, b = 1) => min(b, max(a, x));
const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));

const photo = [1584, 990] as const;
const metres = 0.000182,
  middle = [790, 480] as const;
const flat = ([x, y]: Px): [number, number] => [(x - middle[0]) * metres, (middle[1] - y) * metres];
const planar = (a: number, b: number): [number, number] => [
  (a / metres + middle[0]) / photo[0],
  (middle[1] - b / metres) / photo[1],
];
const mirrored = ([x, y]: Px): Px => [2 * middle[0] - x, y];

// The artwork shares the photograph's frame. Its unused corners hold plain
// colours, and the strip below the wheel holds the thumb dials' digits.
const colours = {
  shell: "#131416",
  grip: "#17181a",
  purple: "#5b3aa8",
  white: "#e9eaec",
  knob: "#1a1a1c",
  red: "#e2402f",
  yellow: "#e6df2c",
  green: "#38b24a",
  blue: "#2c43c4",
  grey: "#b9bdc2",
  amber: "#efae2a",
  steel: "#8d9299",
} as const;
type Colour = keyof typeof colours;
const swatches = Object.keys(colours) as Colour[];
const swatch = (name: Colour): [number, number] => [(20 + 40 * swatches.indexOf(name)) / photo[0], 20 / photo[1]];
const thumbs = [
  { id: "entry", colour: "yellow", upright: true, radius: 0.0088, width: 0.0115 },
  { id: "mid", colour: "blue", upright: true, radius: 0.0088, width: 0.0115 },
  { id: "balance", colour: "red", upright: false, radius: 0.0128, width: 0.0088 },
  { id: "exit", colour: "green", upright: false, radius: 0.0112, width: 0.0088 },
  { id: "migration", colour: "grey", upright: false, radius: 0.0092, width: 0.0088 },
  { id: "engineBrake", colour: "amber", upright: false, radius: 0.0092, width: 0.0088 },
] as const;
const stripTop = 824,
  stripHeight = 27;
const knobs = { charge: "purple", strategy: "knob", harvest: "white" } as const;
const caps: Partial<Record<ControlId, [fill: string, text: string, ink: string, size: number]>> = {
  boost: ["#eef02f", "B", "#1b1b1b", 34],
  anti: ["#f0513c", "ANTI", "#5a120a", 17],
  mark: ["#161719", "X", "#f4f5f6", 36],
  neutral: ["#1f9f45", "N", "#06270f", 34],
  limiter: ["#eceef0", "PLS", "#202124", 24],
  cancel: ["#6a40b8", "CANCEL", "#f1ecfa", 13],
  recharge: ["#f3873d", "FORCE", "#6b2d08", 16],
  confirm: ["#35b3e6", "C", "#0b2f45", 38],
};
const spec = (id: ControlId) => controls.find(c => c.id === id)!;
// Dial numbers run clockwise from the bottom.
const clockAngle = (n: number) => ((n - 0.7) * tau) / 14;

export function wheelArt() {
  const page = document.createElement("canvas");
  page.width = 2048;
  page.height = 1280;
  const ctx = page.getContext("2d")!;
  ctx.scale(page.width / photo[0], page.height / photo[1]);
  ctx.fillStyle = "#0c0d0e";
  ctx.fillRect(0, 0, ...photo);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  swatches.forEach((name, i) => {
    ctx.fillStyle = colours[name];
    ctx.fillRect(40 * i, 0, 40, 40);
  });
  const text = (value: string, x: number, y: number, size: number, ink: string, weight = 600) => {
    ctx.fillStyle = ink;
    ctx.font = `${weight} ${size}px "Eurostile Extended","Bank Gothic","Arial Narrow",Arial,sans-serif`;
    ctx.fillText(value, x, y + size * 0.04);
  };
  for (const control of controls) {
    const { id } = control,
      [x, y] = control.at;
    const cap = caps[id];
    if (cap) {
      const [fill, label, ink, size] = cap;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(x, y, 34, 0, tau);
      ctx.fill();
      if (id === "anti" || id === "recharge") {
        // These two carry their name in an arc over a small lamp.
        for (let i = 0; i < label.length; i++) {
          ctx.save();
          ctx.translate(x, y);
          ctx.rotate((i - (label.length - 1) / 2) * 0.56);
          text(label[i]!, 0, -17, size, ink, 700);
          ctx.restore();
        }
        ctx.fillStyle = ink;
        ctx.beginPath();
        ctx.arc(x, y + 3, 5, 0, tau);
        ctx.fill();
      } else text(label, x, y, size, ink);
    }
    if (id === "minus" || id === "plus") {
      ctx.fillStyle = "#eceaf3";
      ctx.beginPath();
      ctx.arc(x, y, 36, 0, tau);
      ctx.fill();
      ctx.fillStyle = "#5f3bb0";
      ctx.beginPath();
      ctx.arc(x, y, 36, PI, tau);
      ctx.fill();
      text(id === "minus" ? "+10" : "+1", x, y - 13, 20, "#f5f2fb", 700);
      text(id === "minus" ? "−" : "+", x, y + 13, 30, "#17181a", 700);
    }
  }
  // Strategy bands: charge, neutral, race and qualifying.
  const [sx, sy] = spec("strategy").at;
  const band = (from: number, to: number, fill: string, inner = 60, outer = 101) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(sx, sy, outer, clockAngle(from) + PI / 2, clockAngle(to) + PI / 2);
    ctx.arc(sx, sy, inner, clockAngle(to) + PI / 2, clockAngle(from) + PI / 2, true);
    ctx.fill();
  };
  band(1.5, 3.5, "#eef0f1", 40);
  band(3.5, 4.5, "#f08a3c", 40);
  band(4.5, 7.6, "#3a45c8", 40);
  band(8.6, 11.5, "#4cc552", 40);
  ctx.strokeStyle = "#d9c23a";
  ctx.lineWidth = 2;
  for (const n of [0.55, 1.45]) {
    const a = clockAngle(n) + PI / 2;
    ctx.beginPath();
    ctx.moveTo(sx + 74 * cos(a), sy + 74 * sin(a));
    ctx.lineTo(sx + 122 * cos(a), sy + 122 * sin(a));
    ctx.stroke();
  }
  for (const id of ["charge", "strategy", "harvest"] as const) {
    const [x, y] = spec(id).at,
      ring = id === "strategy" ? 80 : 66;
    for (let n = id === "strategy" ? 1 : 2; n <= 14; n++) {
      const a = clockAngle(n) + PI / 2;
      const px = x + ring * cos(a),
        py = y + ring * sin(a);
      const dark = id === "strategy" && ((n > 1.5 && n < 5) || (n > 8 && n < 12));
      if (id !== "strategy" && n === 2) {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(0.62);
        ctx.fillStyle = id === "charge" ? "#5b3aa8" : "#e9eaec";
        ctx.fillRect(-14, -8, 28, 16);
        text("DEF", 0, 0, 13, id === "charge" ? "#fff" : "#17181a", 700);
        ctx.restore();
      } else text(String(n), px, py, id === "strategy" ? 21 : 16, dark ? "#101214" : "#e8eaec");
    }
  }
  text("C", spec("charge").at[0], 726, 52, "#f1f2f3", 500);
  text("H", spec("harvest").at[0], 726, 52, "#f1f2f3", 500);
  thumbs.forEach(({ colour, upright }, row) => {
    const y = stripTop + row * stripHeight,
      cell = photo[0] / 12;
    ctx.fillStyle = "#0d0e10";
    ctx.fillRect(0, y, photo[0], stripHeight);
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = colours[colour];
      ctx.fillRect((i + 0.16) * cell, y, 0.68 * cell, stripHeight);
      ctx.save();
      ctx.translate((i + 0.5) * cell, y + stripHeight / 2);
      // The strip is far longer than it is tall, so undo its stretch on the drum.
      const across = upright ? 0.0115 / stripHeight : 0.0088 / stripHeight;
      const along = (tau * thumbs[row]!.radius) / photo[0];
      ctx.scale(across / along, 1);
      if (!upright) ctx.rotate(PI / 2);
      text(String(upright ? i + 1 : 12 - i), 0, 0, 17, colour === "blue" || colour === "red" ? "#fff" : "#141516", 700);
      ctx.restore();
    }
  });
  return page;
}

// The live display, with one lamp swatch per LED in the row beneath it.
const display = [1024, 704] as const;
const lamps = 21;
const lampAt = (i: number): [number, number] => [(24 + 48 * i) / display[0], 680 / display[1]];

export function wheelDisplay() {
  const page = document.createElement("canvas");
  [page.width, page.height] = display;
  const ctx = page.getContext("2d")!;
  const write = (value: string, x: number, y: number, size: number, ink = "#eef0f2", align: CanvasTextAlign = "left", weight = 500) => {
    ctx.fillStyle = ink;
    ctx.textAlign = align;
    ctx.font = `${weight} ${size}px "Helvetica Neue",Arial,sans-serif`;
    ctx.fillText(value, x, y);
  };
  const column = (x: number, y: number, w: number, h: number, cells: number, full: number, fill: string) => {
    const step = h / cells;
    for (let i = 0; i < cells; i++) {
      const level = clamp(full * cells - i),
        top = y + h - (i + 1) * step;
      ctx.fillStyle = "#17191c";
      ctx.fillRect(x, top + 1.5, w, step - 3);
      ctx.fillStyle = fill;
      ctx.fillRect(x, top + 1.5 + (step - 3) * (1 - level), w, (step - 3) * level);
    }
    ctx.strokeStyle = "#585c62";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x - 2, y - 1, w + 4, h + 2);
  };
  function tyre(x: number, y: number, w: number, h: number, value: number) {
    ctx.fillStyle = value < 82 ? "#4aa3ff" : value < 101 ? "#46c76a" : "#ff5a45";
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 9);
    ctx.fill();
  }
  function race(car: RaceCar) {
    const s = car.state;
    write(lapClock(s.lapTime), 76, 86, 58);
    write(s.rpm < 100 ? "0" : car.frontShare().toFixed(1), 78, 152, 44);
    write("+" + (0.25 * s.dials.migration).toFixed(1), 186, 152, 44);
    write(s.lapNumber + "/57", 78, 220, 44);
    write((s.delta < 0 ? "−" : "+") + abs(s.delta).toFixed(2), 900, 86, 58, s.delta <= 0 ? "#57c96a" : "#ffcf3a", "right");
    write(Math.round(s.speed * 3.6) + "", 832, 156, 52, "#eef0f2", "right");
    write("kph", 900, 156, 32, "#c9ccd0", "right");
    column(32, 360, 40, 244, 7, s.throttle, "#8a7f5c");
    const hot = s.tyres.map(t => String(Math.round(t)));
    ctx.fillStyle = "#c8654a";
    ctx.fillRect(362, 372, 300, 20);
    write(hot[0]!, 362, 452, 44);
    write(hot[1]!, 662, 452, 44, "#eef0f2", "right");
    write(hot[2]!, 362, 574, 44);
    write(hot[3]!, 662, 574, 44, "#eef0f2", "right");
    ctx.fillStyle = "#e3e5e8";
    for (const [x, y, w, h] of [
      [486, 424, 54, 22],
      [501, 440, 24, 116],
      [486, 552, 54, 22],
      [434, 536, 38, 48],
      [554, 536, 38, 48],
    ] as const) {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 6);
      ctx.fill();
    }
    const field = car.field();
    ["VER", "RUS", "", "LEC", "ANT"].forEach((name, i) => {
      const y = [352, 412, 0, 482, 542][i]!;
      if (!name) return;
      const close = i === 1 && car.overtaking();
      write(name, 712, y, 38, close ? "#57c96a" : "#eef0f2");
      write(field[i]!.toFixed(2), 900, y, 38, close ? "#57c96a" : "#eef0f2", "right");
    });
    write("PIA", 712, 602, 38);
    write("8.24", 900, 602, 38, "#eef0f2", "right");
    ctx.fillStyle = "#d5d8dc";
    ctx.fillRect(712, 431, 188, 3);
  }
  function tyres(car: RaceCar) {
    const s = car.state;
    write("TYRES", 76, 80, 44, "#a9adb3");
    write("°C", 900, 80, 44, "#a9adb3", "right");
    s.tyres.forEach((value, i) => {
      const right = i % 2,
        low = i > 1 ? 1 : 0;
      const x = right ? 716 : 212,
        y = 130 + low * 246;
      tyre(x, y, 96, 196, value);
      write(String(Math.round(value)), right ? 836 : 188, y + 118, 72, "#eef0f2", right ? "left" : "right");
    });
    write("BBAL", 512, 456, 34, "#a9adb3", "center");
    write(car.frontShare().toFixed(1), 512, 520, 62, "#eef0f2", "center");
    write(`E${s.dials.entry}  M${s.dials.mid}  X${s.dials.exit}`, 512, 588, 40, "#eef0f2", "center");
  }
  function energy(car: RaceCar) {
    const s = car.state;
    write("STRAT", 76, 74, 34, "#a9adb3");
    write(String(s.dials.strategy), 76, 146, 68);
    write("MGU-K", 900, 74, 34, "#a9adb3", "right");
    write(Math.round(s.motor) + " kW", 900, 146, 58, s.motor < 0 ? "#57c96a" : "#eef0f2", "right");
    // Eight seconds of motor power around zero.
    const zero = 470,
      width = 800 / 160;
    s.trace.forEach((value, i) => {
      ctx.fillStyle = value < 0 ? "#57c96a" : "#ff9340";
      const h = (value / 350) * 82;
      ctx.fillRect(76 + i * width, h > 0 ? zero - h : zero, width - 1, max(1.5, abs(h)));
    });
    write("OUT " + s.deployed.toFixed(2) + " MJ", 76, 606, 38, "#ff9340");
    write("IN " + s.harvested.toFixed(2) + " MJ", 900, 606, 38, "#57c96a", "right");
  }
  function draw(car: RaceCar) {
    const s = car.state;
    ctx.fillStyle = "#08090b";
    ctx.fillRect(0, 0, ...display);
    ctx.textBaseline = "alphabetic";
    [race, tyres, energy][s.page]!(car);
    // The motor bar grows right when it spends and left when it charges.
    if (s.motor) {
      ctx.fillStyle = s.motor > 0 ? "#f2f4f6" : "#7fe08f";
      const reach = (abs(s.motor) / 350) * 150;
      ctx.fillRect(s.motor > 0 ? 512 : 512 - reach, 38, reach, 20);
    }
    const gearSize = s.page ? 190 : 250;
    write(s.gear ? String(s.gear) : "N", 512, s.page ? 236 : 318, gearSize, s.gear ? "#f4f5f6" : "#57c96a", "center", 400);
    column(944, 26, 48, 588, 14, s.battery / batterySize, s.battery < 0.6 ? "#ff5a45" : "#dfe2e5");
    const mode = s.stalled
      ? "STALL"
      : s.limiter
        ? "PIT LIMITER"
        : s.boost
          ? car.overtaking() ? "OVERTAKE" : "BOOST"
          : s.recharge
            ? "RECHARGE"
            : s.straight
              ? "STRAIGHT MODE"
              : "";
    if (mode && s.page === 0) {
      const urgent = s.stalled || s.limiter;
      ctx.fillStyle = urgent ? "#f3d433" : s.recharge ? "#57c96a" : s.straight && !s.boost ? "#3fb4ea" : "#b98cff";
      ctx.fillRect(100, 252, 230, 48);
      write(mode, 215, 286, mode.length > 9 ? 27 : 32, "#08090b", "center", 700);
    }
    if (s.notice) {
      ctx.fillStyle = "#f3d433";
      ctx.fillRect(84, 208, 846, 222);
      write(s.notice.title, 507, 272, 46, "#08090b", "center", 600);
      write(s.notice.value, 507, 396, s.notice.value.length > 10 ? 86 : 118, "#08090b", "center", 700);
    }
    // Shift lights fill towards the limiter, then all flash.
    const climb = clamp((s.rpm - 9200) / 2500) * 15,
      flash = s.clock % 0.12 < 0.06;
    for (let i = 0; i < lamps; i++) {
      let lit = "#33363a";
      if (i < 15) {
        if (s.limiter) lit = (i + Math.floor(s.clock * 6)) % 2 ? "#ffd83b" : lit;
        else if (climb > 14.6 ? flash : i < climb) lit = i < 5 ? "#2fe35d" : i < 10 ? "#ff3b30" : "#5a6bff";
      } else if (s.limiter) lit = flash ? "#ffd83b" : lit;
      else if (s.motor < -20) lit = "#2fe35d";
      else if (s.boost) lit = "#b98cff";
      else if (car.overtaking()) lit = "#3fb4ea";
      ctx.fillStyle = lit;
      ctx.fillRect(48 * i, 656, 48, 48);
    }
  }
  return { page, draw };
}

// Material numbers in the car's shaders.
const weave = 62,
  print = 60,
  screen = 61,
  alloy = 41,
  bracket = 48,
  black = 42;
type Uv = [number, number];
// Carbon lies along the wheel's own axes, so it turns with the wheel.
const cloth = (_u: number, _v: number, p: V): Uv => [p[0], p[1]];
const placed = (id: ControlId) => controls.findIndex(c => c.id === id) + 1;
// Rest points the moving parts turn about.
const front = 0.014;
const pivots: Partial<Record<ControlId, V>> = {
  down: [-0.022, -0.003, -0.026],
  up: [0.022, -0.003, -0.026],
  clutchLeft: [-0.024, -0.046, -0.03],
  clutchRight: [0.024, -0.046, -0.03],
};
for (const control of controls)
  if (control.kind === "lever") pivots[control.id] = [0.86 * flat(control.at)[0], flat(control.at)[1], -0.02];
  else if (control.kind !== "paddle") pivots[control.id] = [...flat(control.at), control.kind === "thumb" ? 0.004 : front];

export function wheelMesh(stride: number) {
  const vertices: number[] = [],
    indices: number[] = [];
  let joint = 0;
  // Vertex layout: position, normal, material, two texture coordinates and the joint.
  if (stride !== 10) throw new Error("The wheel writes ten floats per vertex");
  function sheet(material: number, rows: number, cols: number, point: (u: number, v: number) => V, uv: Uv | ((u: number, v: number, p: V) => Uv), wrap = false) {
    const offset = vertices.length / stride,
      width = cols + 1;
    const at = Array.from({ length: (rows + 1) * width }, (_, k) => point(Math.floor(k / width) / rows, (k % width) / cols));
    for (let i = 0; i <= rows; i++)
      for (let j = 0; j <= cols; j++) {
        const p = at[i * width + j]!;
        const get = (r: number, c: number) => at[r * width + c]!;
        const up = get(min(rows, i + 1), j),
          down = get(max(0, i - 1), j);
        const next = get(i, wrap ? (j + 1) % cols : min(cols, j + 1)),
          last = get(i, wrap ? (j + cols - 1) % cols : max(0, j - 1));
        const x = [0, 1, 2].map(k => up[k]! - down[k]!),
          y = [0, 1, 2].map(k => next[k]! - last[k]!);
        const n = [x[1]! * y[2]! - x[2]! * y[1]!, x[2]! * y[0]! - x[0]! * y[2]!, x[0]! * y[1]! - x[1]! * y[0]!];
        const size = hypot(...n) || 1;
        const t = typeof uv === "function" ? uv(i / rows, j / cols, p) : uv;
        vertices.push(...p, n[0]! / size, n[1]! / size, n[2]! / size, material, ...t, -1 - joint);
        if (i < rows && j < cols) {
          const a = offset + i * width + j,
            b = a + width;
          indices.push(a, b, b + 1, a, b + 1, a + 1);
        }
      }
  }
  const onArt = (_u: number, _v: number, [a, b]: V) => planar(a, b);
  // A closed smooth curve through the outline, as fractions of its length.
  function curve(outline: readonly Px[]) {
    const n = outline.length;
    return (v: number): [number, number] => {
      const t = (v % 1) * n,
        i = Math.floor(t),
        f = t - i;
      const p = [-1, 0, 1, 2].map(k => flat(outline[(i + k + n) % n]!));
      const at = (k: 0 | 1) => {
        const [p0, p1, p2, p3] = p.map(q => q[k]) as [number, number, number, number];
        return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
      };
      return [at(0), at(1)];
    };
  }
  // A plate with rounded edges, from its outline and the levels of its faces.
  function pad(material: number, outline: readonly Px[], centre: Px, back: number, face: number, round: number, uv: Uv | typeof onArt = onArt, sides = 96) {
    const edge = curve(outline),
      [ca, cb] = flat(centre);
    const reach = Math.max(...Array.from({ length: 24 }, (_, i) => hypot(edge(i / 24)[0] - ca, edge(i / 24)[1] - cb)));
    const inset = round / reach;
    const profile = [
      [0, face],
      [0.5, face],
      [1 - 1.05 * inset, face],
      [1 - inset, face],
      ...[1, 2, 3, 4].map(i => [1 - inset * (1 - sin((i * PI) / 8)), face - round * (1 - cos((i * PI) / 8))]),
      [1, back],
      [1 - 0.3 * inset, back],
      [1 - 1.4 * inset, back],
      [0, back],
    ];
    sheet(
      material,
      profile.length - 1,
      sides,
      (u, v) => {
        const [r, c] = profile[Math.round(u * (profile.length - 1))]! as [number, number];
        const [a, b] = edge(v);
        return [mix(ca, a, r), mix(cb, b, r), c];
      },
      uv,
      true,
    );
  }
  // A turned part about c, from pairs of level and radius.
  function turned(material: number, [a, b, c]: V, profile: readonly (readonly [number, number])[], uv: Uv | typeof onArt, sides = 40) {
    for (let i = 0; i + 1 < profile.length; i++)
      sheet(
        material,
        1,
        sides,
        (u, v) => {
          const r = mix(profile[i]![1], profile[i + 1]![1], u);
          return [a + r * cos(tau * v), b + r * sin(tau * v), c + mix(profile[i]![0], profile[i + 1]![0], u)];
        },
        uv,
        true,
      );
  }
  // A swept bar with a rounded-square section, wider in plan than it is deep.
  function sweep(material: number, path: readonly (readonly [number, number, number, number, number])[], from: number, to: number, uv: Uv | typeof cloth, rows = 48) {
    const n = path.length - 1;
    const at = (t: number, k: number) => {
      const s = clamp(t) * n,
        i = min(n - 1, Math.floor(s)),
        f = s - i;
      const q = (j: number) => path[clamp(j, 0, n)]![k]!;
      const [p0, p1, p2, p3] = [q(i - 1), q(i), q(i + 1), q(i + 2)];
      return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
    };
    const section = (t: number, v: number, size = 1): V => {
      const [a, b] = flat([at(t, 0), at(t, 1)]),
        [a2, b2] = flat([at(t + 0.004, 0), at(t + 0.004, 1)]),
        [a1, b1] = flat([at(t - 0.004, 0), at(t - 0.004, 1)]);
      const l = hypot(a2 - a1, b2 - b1) || 1,
        x = cos(tau * v),
        y = sin(tau * v);
      const across = size * at(t, 2) * metres * sign(x) * abs(x) ** 0.8,
        deep = size * at(t, 3) * sign(y) * abs(y) ** 0.8;
      return [a - ((b2 - b1) / l) * across, b + ((a2 - a1) / l) * across, at(t, 4) + deep];
    };
    sheet(material, rows, 28, (u, v) => section(mix(from, to, u), v), uv, true);
    for (const end of [from, to]) if (end === 0 || end === 1) sheet(material, 4, 28, (u, v) => {
      const p = section(end, v, cos((u * PI) / 2));
      p[1] -= 0.006 * sin((u * PI) / 2);
      return p;
    }, uv, true);
  }
  // Rim: photo x and y, half width in photo pixels, half depth and level in metres.
  const left = [
    [222, 952, 47, 0.0125, -0.002],
    [160, 868, 53, 0.0145, -0.002],
    [122, 770, 56, 0.0155, -0.001],
    [106, 660, 58, 0.016, 0],
    [104, 540, 59, 0.0165, 0],
    [110, 420, 60, 0.0165, 0],
    [122, 310, 62, 0.016, 0],
    [146, 212, 62, 0.0145, 0],
    [212, 134, 60, 0.013, 0.001],
    [330, 90, 54, 0.0125, 0.001],
    [520, 66, 38, 0.012, 0],
  ] as const;
  const rim = [...left, [790, 58, 34, 0.012, 0] as const, ...[...left].reverse().map(([x, ...rest]) => [2 * middle[0] - x, ...rest] as const)];
  sweep(weave, rim, 0, 0.135, cloth, 16);
  sweep(print, rim, 0.135, 0.285, swatch("grip"), 18);
  sweep(weave, rim, 0.285, 0.715, cloth, 90);
  sweep(print, rim, 0.715, 0.865, swatch("grip"), 18);
  sweep(weave, rim, 0.865, 1, cloth, 16);
  const bothSides = (half: readonly Px[]): Px[] => [...half, ...[...half].reverse().map(mirrored)];
  // Body, display surround, button pods and dial panel, front to back.
  pad(weave, bothSides([[640, 62], [450, 74], [378, 140], [380, 214], [406, 286], [398, 372], [360, 440], [348, 520], [366, 612], [408, 694], [442, 752], [520, 796], [660, 802]]), [790, 440], -0.016, front, 0.005, cloth, 160);
  pad(print, bothSides([[640, 56], [540, 60], [520, 76], [516, 110], [478, 122], [466, 142], [466, 214], [482, 238], [512, 246], [514, 330], [514, 430], [530, 466], [600, 474], [700, 474]]), [790, 270], front - 0.002, 0.0166, 0.0012, swatch("knob"), 160);
  const pod: Px[] = [[462, 258], [500, 274], [512, 320], [494, 372], [476, 430], [480, 500], [512, 566], [538, 634], [540, 700], [512, 742], [470, 742], [434, 706], [408, 642], [382, 580], [374, 504], [378, 438], [404, 380], [420, 320], [430, 276]];
  for (const outline of [pod, pod.map(mirrored)])
    pad(print, outline, outline === pod ? [452, 500] : [1128, 500], front - 0.002, 0.0172, 0.0016, swatch("shell"));
  pad(print, bothSides([[690, 516], [580, 517], [542, 528], [528, 560], [528, 640], [536, 710], [566, 752], [620, 768], [700, 778]]), [790, 640], front - 0.002, 0.0162, 0.0012, onArt, 128);
  // The display and its lamps.
  const quad = (material: number, x0: number, y0: number, x1: number, y1: number, c: number, uv: (u: number, v: number) => Uv) =>
    sheet(material, 1, 1, (u, v) => [...flat([mix(x0, x1, v), mix(y0, y1, u)]), c], uv);
  joint = placed("page");
  quad(screen, 530, 128, 1050, 453, 0.0169, (u, v) => [v, (u * 640) / display[1]]);
  joint = 0;
  for (const [x, y, w, h] of [[790, 103, 256, 19], [488, 182, 21, 56], [1092, 182, 21, 56]] as const) {
    const corner = (sx: number, sy: number): Px[] => [[x + sx * w, y + sy * h * 0.4], [x + sx * w * 0.97, y + sy * h * 0.92]];
    pad(print, [...corner(1, -1).reverse(), ...corner(1, 1), ...corner(-1, 1).reverse(), ...corner(-1, -1)], [x, y], front, 0.0171, 0.0005, swatch("shell"), 48);
  }
  for (let i = 0; i < lamps; i++) {
    const at: Px = i < 15 ? [790 + (i - 7) * 33, 103] : [i < 18 ? 488 : 1092, 148 + ((i - 15) % 3) * 34];
    turned(screen, [...flat(at), 0.0171], [[0, 0.0019], [0.0006, 0.0018], [0.001, 0.0011], [0.0011, 0]], lampAt(i), 14);
  }
  for (const [x, y] of [[414, 84], [434, 232], [1166, 84], [1146, 232]] as const)
    turned(alloy, [...flat([x, y]), front], [[0, 0.0024], [0.003, 0.0024], [0.0036, 0.0018], [0.0036, 0]], [0, 0], 18);
  for (const control of controls) {
    const { id } = control,
      [a, b, c] = pivots[id]!;
    const r = control.size * metres;
    if (control.kind === "button") {
      const thumb = id === "minus" || id === "plus";
      if (thumb) {
        const side = id === "minus" ? 1 : -1,
          [x, y] = control.at;
        const oval: Px[] = Array.from({ length: 12 }, (_, i) => {
          const t = (tau * i) / 12,
            tilt = 0.14 * side;
          return [x + 86 * cos(t) * cos(tilt) + 44 * sin(t) * sin(tilt), y - 86 * cos(t) * sin(tilt) + 44 * sin(t) * cos(tilt)];
        });
        pad(print, oval, control.at, 0.004, 0.0168, 0.004, swatch("shell"), 48);
      }
      const seat: V = [a, b, 0.0165];
      turned(black, seat, [[0, r + 0.0016], [0.0014, r + 0.0014], [0.0018, r + 0.0004], [0.0004, r + 0.0002]], [0, 0]);
      joint = placed(id);
      turned(print, seat, [[-0.001, r], [0.0028, r], [0.0034, r - 0.0004], [0.0036, r - 0.0012], [0.0036, 0]], onArt);
      joint = 0;
    } else if (control.kind === "toggle") {
      turned(black, [a, b, front], [[0, 0.0078], [0.002, 0.0074], [0.002, 0.006], [-0.004, 0.0052], [-0.004, 0]], [0, 0]);
      turned(alloy, [a, b, front - 0.004], [[0, 0.0036], [0.004, 0.0034], [0.005, 0.0022]], [0, 0], 18);
      joint = placed(id);
      turned(id === "launch" ? print : alloy, [a, b, front], [[0, 0.0015], [0.012, 0.0022], [0.0155, 0.0024], [0.017, 0.0016], [0.0172, 0]], swatch("blue"), 18);
      joint = 0;
    } else if (control.kind === "dial") {
      const wide = r * 0.92,
        fill = swatch(knobs[id as keyof typeof knobs]);
      turned(black, [a, b, 0.0162], [[0, wide], [0.0016, wide * 0.97]], [0, 0]);
      joint = placed(id);
      turned(print, [a, b, 0.0166], [[0, wide * 0.9], [0.0034, wide * 0.86], [0.0042, wide * 0.78], [0.0042, 0]], fill);
      const [x, y] = control.at,
        long = control.size * 1.32,
        half = control.size * 0.4;
      // The blade tapers to the end that points at the number.
      const blade: Px[] = [[x, y - long], [x + half * 0.62, y - long * 0.66], [x + half, y], [x + half * 0.92, y + long * 0.66], [x + half * 0.5, y + long * 0.92]];
      pad(print, [...blade, ...blade.slice(1).reverse().map(([px, py]) => [2 * x - px, py] as const)], control.at, 0.018, 0.0315, 0.0022, fill, 56);
      quad(print, x - 3, y - long * 0.86, x + 3, y - long * 0.42, 0.03165, () => swatch(id === "harvest" ? "knob" : "white"));
      joint = 0;
    } else if (control.kind === "thumb") {
      const drum = thumbs.find(t => t.id === id)!,
        row = thumbs.indexOf(drum);
      const place = (along: number, angle: number, radius: number): V =>
        drum.upright
          ? [a + radius * sin(angle), b + along, c + radius * cos(angle)]
          : [a + along, b + radius * sin(angle), c + radius * cos(angle)];
      joint = placed(id);
      sheet(
        print,
        144,
        3,
        (u, v) => {
          const rib = abs(((u * 12) % 1) - 0.5) > 0.36 ? 1.07 : 1;
          return place((v - 0.5) * drum.width, tau * u, drum.radius * rib);
        },
        (u, v) => [u, (stripTop + (row + (drum.upright ? 1 - v : v)) * stripHeight) / photo[1]],
      );
      for (const end of [-0.5, 0.5]) sheet(print, 1, 36, (u, v) => place(end * drum.width, tau * v, drum.radius * u), swatch(drum.colour), true);
      joint = 0;
      // A bracket carries each drum from the body or the grip.
      if (!drum.upright) {
        const inward = control.at[0] < middle[0] ? 1 : -1;
        const [x, y] = control.at;
        const spoke = id === "migration" || id === "engineBrake";
        const reach = spoke ? [x - inward * 32, x - inward * 176] : [x + inward * 20, x + inward * 70];
        const h = spoke ? 66 : 30;
        const from = reach[0]!,
          to = reach[1]!;
        pad(print, [[from, y - h], [mix(from, to, 0.5), y - h * 1.02], [to, y - h * 1.05], [to, y], [to, y + h * 1.05], [mix(from, to, 0.5), y + h * 1.02], [from, y + h], [from, y]], [mix(from, to, 0.5), y], -0.011, 0.009, 0.003, swatch("shell"), 48);
        if (spoke) {
          // Carbon spokes join the grips to the body behind the drums.
          sweep(weave, [[from - inward * 40, y + 10, 48, 0.006, -0.009], [x + inward * 20, y + 4, 52, 0.006, -0.009], [x + inward * 90, y, 64, 0.007, -0.006]], 0, 1, cloth, 10);
        }
      }
    }
  }
  // Behind the wheel: shift paddles above, clutch paddles below, then the quick release.
  for (const side of [-1, 1]) {
    const plate = (id: ControlId, material: number, points: V[][], thick: number) => {
      joint = placed(id);
      for (const face of [0, 1])
        sheet(material, points.length - 1, points[0]!.length - 1, (u, v) => {
          const p = points[Math.round(u * (points.length - 1))]![Math.round(v * (points[0]!.length - 1))]!;
          return [side * p[0], p[1], p[2] - face * thick];
        }, cloth);
      const border = [...points[0]!, ...points.slice(1).map(r => r.at(-1)!), ...points.at(-1)!.slice(0, -1).reverse(), ...points.slice(1, -1).reverse().map(r => r[0]!)];
      sheet(material, 1, border.length, (u, v) => {
        const p = border[Math.round(v * border.length) % border.length]!;
        return [side * p[0], p[1], p[2] - u * thick];
      }, cloth, true);
      joint = 0;
    };
    const rows = (n: number, at: (u: number, v: number) => V) => Array.from({ length: n + 1 }, (_, i) => Array.from({ length: 9 }, (_, j) => at(i / n, j / 8)));
    plate(side < 0 ? "down" : "up", weave, rows(14, (u, v) => {
      const out = clamp((u - 0.68) / 0.32);
      return [mix(0.01, 0.102, u), mix(-0.022, 0.017, v) + 0.005 * sin(PI * u) + 0.008 * out, -0.025 + 0.009 * out * out];
    }), 0.0024);
    // Each shift paddle is a pair of blades, the upper one slimmer.
    plate(side < 0 ? "down" : "up", weave, rows(14, (u, v) => {
      const out = clamp((u - 0.74) / 0.26);
      return [mix(0.01, 0.1, u), mix(0.021, 0.034, v) + 0.006 * smooth((u - 0.3) / 0.35) + 0.004 * out * (v - 0.4), -0.027 + 0.007 * out * out];
    }), 0.0024);
    plate(side < 0 ? "clutchLeft" : "clutchRight", weave, rows(14, (u, v) => {
      const out = clamp((u - 0.55) / 0.45);
      return [mix(0.02, 0.092, u), mix(-0.036, -0.058, v) - 0.024 * u - 0.016 * out * v, -0.029 + 0.012 * out * out];
    }), 0.003);
    // The black finger rest at each clutch paddle's tip.
    joint = placed(side < 0 ? "clutchLeft" : "clutchRight");
    pad(print, ([[812, 806], [868, 800], [884, 850], [874, 900], [826, 902]] as const).map(([x, y]) => [middle[0] + side * (x - 380), y] as const), [middle[0] + side * 470, 850], -0.018, -0.0125, 0.0015, swatch("grip"), 40);
    joint = 0;
  }
  // The upper carbon housing carries a lever at each end.
  pad(weave, bothSides([[640, 74], [520, 80], [448, 98], [430, 140], [452, 184], [560, 204], [640, 226], [700, 232]]), [790, 140], -0.036, -0.014, 0.006, cloth, 120);
  for (const side of [-1, 1]) {
    joint = placed(side < 0 ? "straightLeft" : "straightRight");
    sweep(print, [[790 + side * 350, 142, 13, 0.0036, -0.024], [790 + side * 410, 140, 13, 0.0036, -0.025], [790 + side * 450, 134, 22, 0.0044, -0.027], [790 + side * 502, 118, 24, 0.004, -0.029]], 0, 1, swatch("grip"), 14);
    joint = 0;
  }
  // The alloy clamp holds the paddle blades to the hub.
  pad(bracket, [[766, 330], [790, 328], [814, 330], [816, 420], [814, 512], [790, 514], [766, 512], [764, 420]], [790, 420], -0.0325, -0.027, 0.0012, [0, 0], 48);
  for (const y of [362, 470]) turned(black, [...flat([790, y]), -0.0355], [[0, 0], [0, 0.0028], [0.004, 0.003]], [0, 0], 18);
  turned(black, [0, -0.012, -0.05], [[0, 0.021], [0.022, 0.023], [0.034, 0.025]], [0, 0]);
  turned(alloy, [0, -0.012, -0.078], [[0, 0.0135], [0.028, 0.0135]], [0, 0]);
  sheet(black, 1, 40, (u, v) => [0.034 * cos(tau * v), -0.012 + 0.034 * sin(tau * v), -0.052 + 0.004 * u], [0, 0], true);
  return { vertices: new Float32Array(vertices), indices: new Uint32Array(indices) };
}

type Matrix = number[];
const multiply = (m: Matrix, n: Matrix) =>
  Array.from({ length: 16 }, (_, i) => {
    const r = i % 4,
      c = i - r;
    return m[r]! * n[c]! + m[r + 4]! * n[c + 1]! + m[r + 8]! * n[c + 2]! + m[r + 12]! * n[c + 3]!;
  });
const slide = (x: number, y: number, z: number): Matrix => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
function rotate(axis: 0 | 1 | 2, angle: number): Matrix {
  const m = slide(0, 0, 0),
    i = (axis + 1) % 3,
    j = (axis + 2) % 3;
  m[i * 4 + i] = m[j * 4 + j] = cos(angle);
  m[i * 4 + j] = sin(angle);
  m[j * 4 + i] = -sin(angle);
  return m;
}
// The column leans back towards the driver.
const lean = 0.314;
const seat: V = [-2.17, 0.526, 0];
const frame: Matrix = [0, 0, -1, 0, -sin(lean), cos(lean), 0, 0, cos(lean), sin(lean), 0, 0, ...seat, 1];
export const wheelLock = 1.2;

// Joint matrices for the wheel and every control, in the order of `controls`.
// `turned` takes the wheel off its column and shows the driver its back.
export function wheelPose(car: RaceCar | null, turned = 0) {
  const s = car?.state;
  const free = multiply(slide(0, 0.02 * turned, 0.05 * turned + 0.12 * sin(PI * turned)), multiply(rotate(0, -0.3 * turned), rotate(1, 0.87 * PI * turned)));
  const base = multiply(frame, multiply(free, rotate(2, -(s?.wheel ?? 0) * wheelLock * (1 - turned))));
  const all = [base];
  for (const control of controls) {
    const { id, kind } = control,
      p = pivots[id]!;
    const since = s ? s.clock - (s.pressed[id] ?? -9) : 9;
    const push = since < 0.05 ? since / 0.05 : clamp(1 - (since - 0.09) / 0.12);
    let move = slide(0, 0, 0);
    if (kind === "button") move = slide(0, 0, -0.0024 * push);
    else if (kind === "toggle") {
      const on = id === "radio" ? s?.radio : s?.launch;
      move = rotate(0, on ? -0.42 : 0.3);
    } else if (kind === "lever") move = rotate(1, (p[0] < 0 ? 1 : -1) * 0.2 * push);
    else if (kind === "paddle") move = rotate(1, (p[0] < 0 ? 1 : -1) * 0.12 * (id.startsWith("clutch") && s?.clutch ? 1 : push));
    else if (isDial(id) && s) {
      const n = s.dials[id];
      if (kind === "dial") move = rotate(2, PI - clockAngle(n));
      else {
        const upright = thumbs.find(t => t.id === id)!.upright;
        const angle = (((upright ? n - 1 : 12 - n) + 0.5) * tau) / 12;
        move = upright ? rotate(1, -angle) : rotate(0, angle);
      }
    }
    all.push(multiply(base, multiply(slide(...p), multiply(move, slide(-p[0], -p[1], -p[2])))));
  }
  return { joints: new Float32Array(all.flat()), base };
}

// Where each control sits in the car, the way it faces, and its size.
export function wheelTargets(base: Matrix) {
  const world = (a: number, b: number, c: number, w = 1): V =>
    [0, 1, 2].map(k => base[k]! * a + base[k + 4]! * b + base[k + 8]! * c + base[k + 12]! * w) as V;
  return controls.map(control => {
    const [a, b] = flat(control.at);
    return {
      point: world(a, b, control.kind === "paddle" || control.kind === "lever" ? -0.024 : control.kind === "dial" ? 0.026 : 0.019),
      radius: control.size * metres,
      facing: control.kind === "paddle" ? null : world(0, 0, control.kind === "lever" ? -1 : 1, 0),
    };
  });
}
export const pageName = (car: RaceCar) => pages[car.state.page]!;
