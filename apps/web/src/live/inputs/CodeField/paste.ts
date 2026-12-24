import { DIGITS } from "./strokes";

/** Digits and what may stand between the parts of one number: a space of any width or a dash, but not a new line or a tab. */
const NUMBER = /\d+(?:(?:[^\S\t\r\n]|[\u2010-\u2015-])\d+)*/g;
/** A code in one piece, in two halves, or digit by digit. Any other split is a date or the like. */
const CODE = /^(?:\d{6}|\d{3}\D\d{3}|\d(?:\D\d){5})$/;

/** The one code in some text, or none when nothing in it is clearly a code. */
export function codeIn(text: string): string | undefined {
  const bare = text.replace(/[\s\u2010-\u2015-]/g, "");
  if (bare.length === DIGITS && digitsIn(bare) === bare) return bare;
  // Only Latin letters make a word of the digits they touch: Chinese, Japanese, Korean and Thai set a code against the text.
  const words = text.replace(/[a-z\d]+/gi, word => (digitsIn(word) === word ? word : "x"));
  const codes = new Set((words.match(NUMBER) ?? []).filter(number => CODE.test(number)).map(digitsIn));
  return codes.size === 1 ? [...codes][0] : undefined;
}

export function digitsIn(text: string): string {
  return text.replace(/\D/g, "");
}
