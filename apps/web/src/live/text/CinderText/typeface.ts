import { DISPLAY_FONT } from "@/live/kit/Stage/tone";
import { QUOTE } from "./layout";

const FACE = "Cinder Instrument Serif";
export const CINDER_FONT = `"${FACE}", ${DISPLAY_FONT}`;
const SUBSET =
  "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" +
  "GgAAAA==";

let loaded: Promise<FontFace[]> | undefined;

export function loadCinderFont(): Promise<FontFace[]> {
  if (!loaded) {
    const bytes = Uint8Array.from(atob(SUBSET), character => character.charCodeAt(0));
    const fonts = document.fonts as FontFaceSet & { add(face: FontFace): void };
    fonts.add(new FontFace(FACE, bytes));
    loaded = fonts.load(`100px ${CINDER_FONT}`, QUOTE);
  }
  return loaded;
}
