import { DIGITS } from "./strokes";

/** What may stand between the parts of one number: a space of any width or a dash, but not a new line or a tab. */
const SPACE = "[^\\S\\t\\r\\n]";
const GAP = `(?:${SPACE}|[\\u2010-\\u2015-])`;
const ENDS = `(?!${GAP}?\\d)`;
/** A count of one or two digits may follow a code, as in "248061 10 minutes left". */
const ENDS_OR_COUNT = `(?=${ENDS}|${SPACE}\\d{1,2}${ENDS})`;
/** A code in one piece, in two halves or digit by digit, that is not part of a longer number such as a phone's or a card's. */
const CODE = new RegExp(
  `(?<!\\d${GAP}?)(?:(?:\\d{6}|\\d{3}${GAP}\\d{3})${ENDS_OR_COUNT}|\\d(?:${GAP}\\d){5}${ENDS})`,
  "g",
);

/** The one code in some text, or none when nothing in it is clearly a code. */
export function codeIn(text: string): string | undefined {
  const bare = text.replace(/[\s\u2010-\u2015-]/g, "");
  if (bare.length === DIGITS && digitsIn(bare) === bare) return bare;
  // Only Latin letters make a word of the digits they touch: Chinese, Japanese, Korean and Thai set a code against the text.
  const words = text.replace(/[a-z\d]+/gi, word => (digitsIn(word) === word ? word : "x"));
  const codes = new Set((words.match(CODE) ?? []).map(digitsIn));
  return codes.size === 1 ? [...codes][0] : undefined;
}

export function digitsIn(text: string): string {
  return text.replace(/\D/g, "");
}
