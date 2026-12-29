import { blackHole } from "./BlackHole/scene";
import type { Scene } from "./startBox";

type Box = {
  name: string;
  /** The box's side, written at the middle of an edge as a drawing gives a length. */
  side: string;
  label: string;
  hint: string;
  /** The class that sets its ground, its inks, and the still shown where the browser cannot draw it. */
  look: "space" | "studio" | "dusk" | "sea";
  /** The same function every time, for one box to be told from another. */
  load(): Promise<() => Scene>;
};

const TURN = "Drag or use the arrow keys to turn it. Tap, or press Space,";

/** The black hole ships with the card. Each other box is a chunk of its own, downloaded when someone picks it or points at its name. */
export const boxes: readonly [Box, ...Box[]] = [
  {
    name: "Black Hole",
    side: "60 AU",
    label: `A black hole in a measured box, 60 astronomical units on each side. ${TURN} to drop in a star.`,
    hint: "Tap to drop in a star",
    look: "space",
    load: () => Promise.resolve(blackHole),
  },
  {
    name: "Ferrofluid",
    side: "5 cm",
    label: `A drop of magnetic liquid afloat with no weight in a measured box, 5 centimetres on each side, at half speed. ${TURN} to send in a magnet, and again to send it out.`,
    hint: "Tap to send a magnet in or out",
    look: "studio",
    load: () => import("./Ferrofluid/scene").then(module => module.ferrofluid),
  },
  {
    name: "Starlings",
    side: "200 m",
    label: `A flock of starlings at dusk in a measured box, 200 metres on each side, each drawn three times life size. ${TURN} to send a falcon through.`,
    hint: "Tap to send a falcon through",
    look: "dusk",
    load: () => import("./Murmuration/scene").then(module => module.murmuration),
  },
  {
    name: "Iceberg",
    side: "1 km",
    label: `An iceberg afloat in a measured box of sea, 1 kilometre on each side, eight times faster than life. ${TURN} to break off a piece.`,
    hint: "Tap to break off a piece",
    look: "sea",
    load: () => import("./Iceberg/scene").then(module => module.iceberg),
  },
];
