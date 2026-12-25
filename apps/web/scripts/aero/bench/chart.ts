/**
 * Draws how far off each shape's drag is against the memory it took, for the old solver's single grids, the climb and
 * a uniform grid, from what `air:bench` and `air:check` wrote.
 *
 *   bun run air:chart results.json results-climbs.json
 */
import { resolve } from "node:path";
import { flows } from "./cases";

type Dot = { flow: string; who: "old" | "new" | "even"; memory: number; off: number };
const known = (name: string) => flows.find(f => f.name === name)?.known.find(k => k.of === "Cd");
const miss = (name: string, v: number) => {
  const [lo, hi] = known(name)!.range;
  return 100 * (v < lo ? 1 - v / lo : v > hi ? v / hi - 1 : 0);
};
const dots: Dot[] = [];
for (const file of process.argv.slice(2))
  for (const r of await Bun.file(resolve(import.meta.dir, file)).json()) {
    if (!known(r.flow)) continue;
    // A climb counts once, where it ends, with the most it held at once.
    if (r.path) dots.push({ flow: r.flow, who: "new", memory: r.path.at(-1).peak, off: miss(r.flow, r.path.at(-1).value.Cd) });
    else if (!r.shift && Number.isFinite(r.found.Cd)) dots.push({ flow: r.flow, who: r.solver, memory: r.memory, off: miss(r.flow, r.found.Cd) });
  }

const W = 224,
  H = 176,
  TOP = 60;
const X = (bytes: number) => 16 + ((W - 24) * Math.log(bytes / 2 ** 20 / 2)) / Math.log(320 / 2),
  Y = (off: number) => 24 + (H - 56) * (1 - Math.min(off, TOP) / TOP);
const names = flows.filter(f => dots.some(d => d.flow === f.name));
const across = 4;
const panels = names.map((f, i) => {
  const mark = (d: Dot) => {
    const [x, y] = [X(d.memory).toFixed(1), Y(d.off).toFixed(1)];
    const tip = `<title>${{ old: "Before", new: "Now", even: "One cell size" }[d.who]}: ${d.off.toFixed(1)}% off on ${(d.memory / 2 ** 20).toFixed(0)} MB</title>`;
    if (d.who === "old") return `<circle class="old" cx="${x}" cy="${y}" r="4">${tip}</circle>`;
    if (d.who === "new") return `<rect class="new" x="${Number(x) - 4}" y="${Number(y) - 4}" width="8" height="8">${tip}</rect>`;
    return `<path class="even" d="M${x} ${Number(y) - 5}l5 9h-10z">${tip}</path>`;
  };
  const rule = (v: number) => `<line x1="16" x2="${W - 8}" y1="${Y(v)}" y2="${Y(v)}"/>${i % across ? "" : `<text x="12" y="${Y(v) + 4}" text-anchor="end">${v}%</text>`}`;
  const mb = [4, 16, 64, 256].map(m => `<text x="${X(m * 2 ** 20)}" y="${H - 16}" text-anchor="middle">${m}</text>`);
  return `<g transform="translate(${24 + (i % across) * W} ${56 + Math.floor(i / across) * H})"><rect class="band" x="16" y="${Y(5)}" width="${W - 24}" height="${Y(0) - Y(5)}"/>${[0, 20, 40, 60].map(rule).join("")}${mb.join("")}<text class="name" x="16" y="12">${f.name}${f.held ? " (held out)" : ""}</text>${dots.filter(d => d.flow === f.name).map(mark).join("")}</g>`;
});
const [wide, tall] = [32 + across * W, 72 + Math.ceil(names.length / across) * H];
const key = `<g transform="translate(40 16)"><circle class="old" cx="4" cy="0" r="4"/><text class="name" x="16" y="4">Before, one grid</text><rect class="new" x="136" y="-4" width="8" height="8"/><text class="name" x="152" y="4">Now</text><path class="even" d="M204 -5l5 9h-10z"/><text class="name" x="216" y="4">Now, cells of one size</text><rect class="band" x="376" y="-6" width="16" height="12"/><text class="name" x="400" y="4">within 5%</text></g>`;
const style = `text{font:11px system-ui,sans-serif;fill:#666}.name{font-size:12px;fill:#191919}line{stroke:#e4e4e4}.band{fill:#e6f1e8}.old,.new,.even{stroke:#fff;stroke-width:1.5}.old{fill:#257de0}.new{fill:#f47230}.even{fill:#00b894}`;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${wide} ${tall}" width="${wide}" height="${tall}" role="img" aria-label="Error in drag against memory, shape by shape"><style>${style}</style><rect width="100%" height="100%" fill="#fff"/>${key}${panels.join("")}<text x="40" y="${tall - 8}">Megabytes held, doubling twice from mark to mark. Drag further than ${TOP}% off is drawn at ${TOP}%.</text></svg>`;
await Bun.write(resolve(import.meta.dir, "../error-by-memory.svg"), svg);
