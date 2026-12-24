import { DIGITS } from "./strokes";

/** What may stand between the parts of one number: a space of any width or a dash, but not a new line or a tab. */
const SPACE = "[^\\S\\t\\r\\n]";
const GAP = `(?:${SPACE}|[\\u2010-\\u2015-])`;
const ENDS = `(?!${GAP}?\\d)`;
/** A count and its unit may follow, as in "248061 10 minutes left". A phone's last digits have no unit. */
const ENDS_OR_COUNT = `(?=${ENDS}|${SPACE}\\d{1,4}${SPACE}?\\p{L})`;
/** A code in one piece, in two halves or digit by digit, that is not part of a longer number such as a phone's or a card's. */
const CODE = new RegExp(`(?<!\\d${GAP}?)(?:\\d{6}${ENDS_OR_COUNT}|(?:\\d{3}${GAP}\\d{3}|\\d(?:${GAP}\\d){5})${ENDS})`, "gu");

/** The one code in some text, or none when nothing in it is clearly a code. */
export function codeIn(text: string): string | undefined {
  const bare = text.replace(/[\s\u2010-\u2015-]/g, "");
  if (bare.length === DIGITS && digitsIn(bare) === bare) return bare;
  // A letter makes a word of the digits it touches only where words have spaces between them, not in Chinese or Japanese.
  const words = text.replace(/[\p{Script=Latin}\p{Script=Cyrillic}\d]+/gu, word => (digitsIn(word) === word ? word : "x"));
  const codes = new Set((words.match(CODE) ?? []).map(digitsIn));
  return codes.size === 1 ? [...codes][0] : undefined;
}

export function digitsIn(text: string): string {
  return text.replace(/\D/g, "");
}
