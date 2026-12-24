import { DIGITS } from "./strokes";

/** The code in some pasted text: its only number with as many digits as a code, which spaces or hyphens may break up. */
export function codeIn(text: string): string | undefined {
  const numbers = (text.match(/\d+(?:[ -]\d+)*/g) ?? []).map(digitsIn).filter(number => number.length === DIGITS);
  return numbers.length === 1 ? numbers[0] : undefined;
}

export function digitsIn(text: string): string {
  return text.replace(/\D/g, "");
}
