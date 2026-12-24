import type { CSSProperties } from "react";

// Each finish sets the card's ground and everything drawn on it. Real
// paints the car and lights it. The others draw it in line, on a ground that
// runs from paperTop to paperBottom. There, surfaces take their own colour,
// or follow the ground behind them to sit a small step off it. Glow is the
// falloff inside an edge, light added in the dark finishes and shade taken
// away in Paper. Base starts Paper's shading below white so bright parts keep
// their form, and depth sets how far shadows and occlusion fall. Ice marks
// suction, and ember pressure and the one warm accent, in every line finish.
export const ember = "#ff8f45";

// A diverging scale over a dark neutral: both signs brighten away from
// ambient, so strong loads stand out in either direction.
export const pressureStops = [
  [-1, "#d8f6ff"],
  [-0.62, "#38c1ff"],
  [-0.28, "#2268cf"],
  [0, "#30363f"],
  [0.35, "#a5512a"],
  [0.7, "#ff9d3c"],
  [1, "#ffe9b0"],
] as const;

export const tones = {
  real: {
    paperTop: "#181c21",
    paperBottom: "#0d1013",
    surface: "#30363f",
    ink: "#f4f5f5",
    calm: "#87a1b8",
    ice: "#36c4ff",
    sand: "#ffe441",
    glow: [0, 0, 0],
    follow: 0,
    base: 1,
    depth: 1,
    page: {
      scheme: "dark",
      fg: "#f4f5f5",
      muted: "#a3aab2",
      body: "#c9ced3",
      quiet: "#ffffffa8",
      fade: "#ffffff12",
      hair: "#ffffff26",
      hairStrong: "#ffffff63",
      rim: "#ffffff1f",
      drop: "#00000088",
      sheen: "linear-gradient(#1f242aeb,#15181deb)",
      glass: "#15181df2",
      mark: "linear-gradient(#ffffff2e,#ffffff14 70%)",
      markEdge: "#ffffff70",
      // A lit studio wall, so that the car's black parts stand out as shapes.
      stage: "radial-gradient(50% 34% at 50% 48%,#4a5661,#3d4751 24%,#262e36 52%,#14191e 78%,#0d101300)",
      cpScale: "linear-gradient(90deg,#288fff,#3cdb9f 64%,#ffe441 78%,#ff462f)",
      skinScale: `linear-gradient(90deg,${pressureStops.map(([at, hex]) => `${hex} ${50 + 50 * at}%`).join(",")})`,
      speedScale: "linear-gradient(90deg,#ff462f,#ffe441 45%,#3cdb9f 71%,#288fff)",
    },
  },
  paper: {
    paperTop: "#ffffff",
    paperBottom: "#f8f8f7",
    surface: "#fdfdfc",
    ink: "#141518",
    calm: "#777b84",
    ice: "#2b7fe0",
    sand: "#a8805f",
    glow: [-0.34, -0.34, -0.34],
    follow: 0,
    base: 0.87,
    depth: 0.6,
    page: {
      scheme: "light",
      fg: "#141518",
      muted: "#62656c",
      body: "#3a3d43",
      quiet: "#0000008c",
      fade: "#00000012",
      hair: "#0000001f",
      hairStrong: "#00000047",
      rim: "#ffffff",
      drop: "#00000024",
      sheen: "linear-gradient(#ffffffd9,#ffffff8c 60%,#ffffff66)",
      glass: "#ffffffe6",
      mark: "linear-gradient(#ffffff,#ffffffcc 70%)",
      markEdge: "#141518",
    },
  },
  ink: {
    paperTop: "#060607",
    paperBottom: "#161618",
    surface: "#1c1c1f",
    ink: "#f2f2f3",
    calm: "#6f727a",
    ice: "#bfe3ff",
    sand: "#ab9c92",
    glow: [0.86, 0.86, 0.86],
    follow: 0,
    base: 1,
    depth: 1,
    page: {
      scheme: "dark",
      fg: "#f2f2f3",
      muted: "#a1a3a9",
      body: "#cfd0d4",
      quiet: "#ffffff85",
      fade: "#ffffff12",
      hair: "#ffffff26",
      hairStrong: "#ffffff63",
      rim: "#ffffff1f",
      drop: "#000000b3",
      sheen: "linear-gradient(#ffffff1a,#ffffff05 60%,#ffffff00)",
      glass: "#18181ae6",
      mark: "linear-gradient(#ffffff26,#ffffff08 70%)",
      markEdge: "#ffffffb3",
    },
  },
  slate: {
    paperTop: "#2f3a5a",
    paperBottom: "#4e5a79",
    surface: "#4e5a79",
    ink: "#edf2ff",
    calm: "#7684a7",
    ice: "#bfe3ff",
    sand: "#ae9a98",
    glow: [0.84, 0.88, 1],
    follow: 1,
    base: 1,
    depth: 1,
    page: {
      scheme: "dark",
      fg: "#f2f4fa",
      muted: "#aeb6cd",
      body: "#d3d9e8",
      quiet: "#ffffff8a",
      fade: "#ffffff14",
      hair: "#ffffff2e",
      hairStrong: "#ffffff6b",
      rim: "#ffffff26",
      drop: "#161c2e66",
      sheen: "linear-gradient(#ffffff1f,#ffffff05 60%,#ffffff00)",
      glass: "#34405fd9",
      mark: "linear-gradient(#ffffff2b,#ffffff08 70%)",
      markEdge: "#ffffffa6",
    },
  },
};

export type Tone = keyof typeof tones;

export const toneOrder = Object.keys(tones) as Tone[];
export const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);

export const rgb = (hex: string) =>
  channels(hex)
    .map(c => c.toFixed(4))
    .join(",");

export const toneColors = ["paperTop", "paperBottom", "surface", "ink", "calm", "ice", "sand"] as const;

/** Each finish as the custom properties the page around the canvas is styled with. */
export const toneStyles = Object.fromEntries(
  toneOrder.map(name => {
    const { page, paperTop, paperBottom, surface, calm, ice, sand } = tones[name];
    const { scheme, ...colors } = page;
    const properties = Object.entries({ paperTop, paperBottom, surface, calm, ice, sand, ...colors }).map(([key, value]) => [
      `--${key.replace(/[A-Z]/g, c => "-" + c.toLowerCase())}`,
      value,
    ]);
    return [name, { colorScheme: scheme, ...Object.fromEntries(properties) }];
  }),
) as Record<Tone, CSSProperties>;
