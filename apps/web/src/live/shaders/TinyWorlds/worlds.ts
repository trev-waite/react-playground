import { halftone } from "./halftone";
import { solstice } from "./solstice";
import { onsen } from "./onsen";
import { survey } from "./survey";
import { reach } from "./reach";
import { town } from "./town";

export const worlds = [town, reach, halftone, survey, onsen, solstice] as const;
